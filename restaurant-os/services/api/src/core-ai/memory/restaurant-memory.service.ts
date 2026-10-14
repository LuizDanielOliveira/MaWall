import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AiRestaurantMemory, Prisma } from '@prisma/client';
import { AuditLogService } from '../../audit/audit.service';
import { PrismaService } from '../../database/prisma.service';
import { IdempotencyService } from '../../domain-events/idempotency.service';
import { redactAiText } from '../common/ai-privacy';
import {
  RESTAURANT_MEMORY_KINDS,
  RESTAURANT_MEMORY_SCOPES,
  type CreateRestaurantMemoryDto,
  type RestaurantMemoryKind,
  type RestaurantMemoryScope,
} from './restaurant-memory.dto';

export const RESTAURANT_MEMORY_LIMIT = 40;
export const RESTAURANT_MEMORY_VALID_DAYS = 90;
export type MemoryValidity =
  'active' | 'expired' | 'source_changed' | 'source_missing' | 'source_revoked';
export type RestaurantMemoryNote = Readonly<{
  id: string;
  scope: RestaurantMemoryScope;
  kind: RestaurantMemoryKind;
  texto: string;
  sourceConversationId: string | null;
  createdAt: string;
  updatedAt: string;
  validUntil: string | null;
  validity: MemoryValidity;
  requiredPermissions: string[];
}>;
export type RestaurantMemoryContext = {
  tenantId: string;
  branchId: string;
  subjectId: string;
  permissions: readonly string[];
};
type MutationContext = RestaurantMemoryContext & { idempotencyKey: string };
export type RestaurantMemoryProposal = Readonly<{
  type: 'memory';
  texto: string;
  scope: RestaurantMemoryScope;
  kind: RestaurantMemoryKind;
}>;

// Human labels are rejected even when the general prompt redactor does not
// recognize the role. Operational notes must not become a personnel register.
const PERSON_ROLE =
  /\b(?:[Gg]erente|[Gg]ar[cç]om|[Gg]ar[cç]onete|[Cc]ozinheir[oa]|[Ff]uncion[aá]ri[oa]|[Cc]olaborador[ao]?|[Ee]ntregador|[Mm]otoboy|[Pp]ropriet[aá]ri[oa]|[Dd]ono|[Dd]ona|[Cc]hef|[Mm]anager|[Ee]mployee|[Ww]aiter|[Oo]wner)\s*(?::|=|-|\b(?:[eé]|chamad[oa])\b)?\s+\p{Lu}\p{Ll}+/u;
const NAME_ROLE =
  /\b\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}+){0,3}\s*(?:[,:(-]|\b[eé]\b)\s*(?:o\s+|a\s+)?(?:gerente|gar[cç]om|gar[cç]onete|cozinheir[oa]|funcion[aá]ri[oa]|entregador|motoboy|propriet[aá]ri[oa]|dono|dona|chef|manager|employee|waiter|owner)\b/iu;
const PRIVATE_LABEL =
  /\b(?:nome|cliente|contato|telefone|celular|whatsapp|cpf|cnpj|e-?mail|endere[cç]o|cep)\s*[:=]\s*\S/iu;
const REDACTED_MARKER =
  /\[(?:pessoa|email|telefone|documento|endereco|coordenadas|dado pessoal) removid[oa]s?\]/iu;

export function validateRestaurantMemoryText(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length > 280 ||
    !value.trim() ||
    [...value].some(
      (character) =>
        character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
    )
  ) {
    throw new BadRequestException({
      code: 'AI_MEMORY_INVALID_TEXT',
      message: 'Escreva uma nota de até 280 caracteres em uma linha.',
    });
  }
  if (
    redactAiText(value) !== value ||
    PERSON_ROLE.test(value) ||
    NAME_ROLE.test(value) ||
    PRIVATE_LABEL.test(value) ||
    REDACTED_MARKER.test(value)
  ) {
    throw new BadRequestException({
      code: 'AI_MEMORY_PERSONAL_DATA',
      message:
        'Guarde apenas metas, regras e preferências do restaurante, sem dados de pessoas.',
    });
  }
  return value.trim();
}

@Injectable()
export class RestaurantMemoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly config: ConfigService,
    private readonly idempotency: IdempotencyService,
  ) {}

  enabled(): boolean {
    return this.config.get<string>('AI_CHAT_MEMORY', 'on') === 'on';
  }

  async list(input: RestaurantMemoryContext): Promise<{
    enabled: boolean;
    limit: number;
    notes: RestaurantMemoryNote[];
  }> {
    this.requirePermission(input, 'report.view');
    if (!this.enabled())
      return { enabled: false, limit: RESTAURANT_MEMORY_LIMIT, notes: [] };
    const notes = await this.visibleNotes(input);
    return {
      enabled: true,
      limit: RESTAURANT_MEMORY_LIMIT,
      notes,
    };
  }

  /** Stable bytes, no PII, and no availability dependency for answering. */
  async context(input: RestaurantMemoryContext): Promise<{
    line: string;
    notes: RestaurantMemoryNote[];
    requiredPermissions: string[];
  } | null> {
    if (!this.enabled()) return null;
    try {
      const notes = (await this.visibleNotes(input)).filter((row) => {
        try {
          validateRestaurantMemoryText(row.texto);
          return row.validity === 'active';
        } catch {
          return false;
        }
      });
      if (notes.length === 0) return null;
      return {
        line: JSON.stringify({
          ref: 'memory:notas',
          natureza:
            'Declarações aprovadas por uma pessoa; não são observações atuais da operação.',
          notas: notes.map((note) => ({
            ref: `memory:${note.id}`,
            texto: note.texto,
            aprovadaEm: note.createdAt,
            validaAte: note.validUntil,
            origem: note.sourceConversationId
              ? 'conversa_aprovada'
              : 'nota_manual',
          })),
        }),
        notes,
        requiredPermissions: [
          ...new Set(notes.flatMap((note) => note.requiredPermissions)),
        ],
      };
    } catch {
      return null;
    }
  }

  /** Revalidate dependencies after provider work and before reply persistence. */
  async assertCurrent(
    input: RestaurantMemoryContext,
    used: readonly RestaurantMemoryNote[],
  ): Promise<void> {
    const current = await this.visibleNotes(input);
    if (
      used.some(
        (note) =>
          !current.some(
            (candidate) =>
              candidate.id === note.id &&
              candidate.validity === 'active' &&
              candidate.updatedAt === note.updatedAt &&
              candidate.validUntil === note.validUntil,
          ),
      )
    ) {
      throw new ConflictException({
        code: 'AI_MEMORY_CONTEXT_CHANGED',
        message:
          'Uma memória ou sua origem mudou durante a resposta. Pergunte novamente para usar os dados atuais.',
      });
    }
  }

  /** Provider tool: returning this proposal never writes to the database. */
  propose(input: unknown): RestaurantMemoryProposal {
    this.requireEnabled();
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw new BadRequestException('Proposta de memória inválida.');
    const data = input as Record<string, unknown>;
    const texto = validateRestaurantMemoryText(data.texto);
    const scope = data.escopo ?? 'BRANCH';
    const kind = data.kind ?? 'PREFERENCIA';
    validateScopeAndKind(scope, kind);
    return {
      type: 'memory',
      texto,
      scope: scope as RestaurantMemoryScope,
      kind: kind as RestaurantMemoryKind,
    };
  }

  async create(
    input: MutationContext,
    dto: CreateRestaurantMemoryDto,
  ): Promise<RestaurantMemoryNote> {
    this.requirePermission(input, 'settings.manage');
    this.requireEnabled();
    const texto = validateRestaurantMemoryText(dto.texto);
    const scope = dto.scope ?? 'BRANCH';
    const kind = dto.kind ?? 'PREFERENCIA';
    validateScopeAndKind(scope, kind);
    const validUntil = dto.validUntil ? new Date(dto.validUntil) : null;
    if (
      validUntil &&
      (!Number.isFinite(validUntil.getTime()) ||
        validUntil.getTime() <= Date.now() ||
        validUntil.getTime() > Date.now() + 365 * 86_400_000)
    )
      throw new BadRequestException(
        'A validade deve estar no futuro, em até um ano.',
      );
    if (dto.sourceConversationId && scope === 'TENANT')
      throw new BadRequestException(
        'Notas derivadas de conversa permanecem na filial de origem.',
      );
    // The journal stores only the id. Hard deletion must not leave a copy of
    // the note in a durable idempotency response or in the audit trail.
    const receipt = await this.idempotency.runTransactional<{ id: string }>({
      tenantId: input.tenantId,
      branchId: input.branchId,
      actorId: input.subjectId,
      scope: 'assistant.memory.create',
      key: input.idempotencyKey,
      request: {
        texto,
        scope,
        kind,
        sourceConversationId: dto.sourceConversationId ?? null,
        validUntil: dto.validUntil ?? null,
      },
      receiptVersion: 1,
      resourceType: 'AiRestaurantMemory',
      handler: async ({ tx }) => {
        await this.lockTenant(tx, input.tenantId);
        const tenant = await tx.tenant.findFirst({
          where: { id: input.tenantId, lifecycleStatus: 'ACTIVE' },
          select: { id: true },
        });
        if (!tenant)
          throw new ForbiddenException(
            'A conta não está ativa para salvar memórias.',
          );
        await this.assertCapacity(tx, input, scope);
        let sourceUpdatedAt: Date | null = null;
        let sourceMessageId: string | null = null;
        let requiredPermissions = ['report.view'];
        if (dto.sourceConversationId) {
          const conversation = await tx.aiChatConversation.findFirst({
            where: {
              tenantId: input.tenantId,
              branchId: input.branchId,
              id: dto.sourceConversationId,
              createdByUserId: input.subjectId,
            },
            select: { id: true, requiredPermissions: true, updatedAt: true },
          });
          if (
            !conversation ||
            !conversation.requiredPermissions.every((permission) =>
              input.permissions.includes(permission),
            )
          )
            throw new NotFoundException('Conversa de origem não encontrada.');
          sourceUpdatedAt = conversation.updatedAt;
          const sourceMessage = await tx.aiChatMessage.findFirst({
            where: {
              tenantId: input.tenantId,
              branchId: input.branchId,
              conversationId: conversation.id,
              role: 'ASSISTANT',
            },
            select: { id: true, updatedAt: true },
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          });
          if (sourceMessage) {
            sourceMessageId = sourceMessage.id;
            sourceUpdatedAt = sourceMessage.updatedAt;
          }
          requiredPermissions = [
            ...new Set(['report.view', ...conversation.requiredPermissions]),
          ];
        }
        const row = await tx.aiRestaurantMemory.create({
          data: {
            tenantId: input.tenantId,
            branchId: scope === 'BRANCH' ? input.branchId : null,
            scope,
            kind,
            texto,
            createdByUserId: input.subjectId,
            sourceConversationId: dto.sourceConversationId ?? null,
            sourceUpdatedAt,
            sourceMessageId,
            requiredPermissions,
            validUntil:
              validUntil ??
              new Date(Date.now() + RESTAURANT_MEMORY_VALID_DAYS * 86_400_000),
          },
        });
        await this.audit.createWithin(tx, {
          tenantId: input.tenantId,
          branchId: row.branchId,
          userId: input.subjectId,
          action: 'assistant.memory.created',
          entity: 'AiRestaurantMemory',
          entityId: row.id,
          metadata: { scope, kind },
        });
        return { id: row.id };
      },
    });
    const row = await this.prisma.aiRestaurantMemory.findFirst({
      where: {
        tenantId: input.tenantId,
        id: receipt.id,
        OR: [
          { scope: 'BRANCH', branchId: input.branchId },
          { scope: 'TENANT', branchId: null },
        ],
      },
    });
    if (!row)
      throw new NotFoundException({
        code: 'AI_MEMORY_DELETED',
        message: 'Esta memória já foi apagada.',
      });
    return noteView(row);
  }

  async remove(input: MutationContext, id: string): Promise<{ deleted: true }> {
    this.requirePermission(input, 'settings.manage');
    this.requireEnabled();
    return this.idempotency.runTransactional({
      tenantId: input.tenantId,
      branchId: input.branchId,
      actorId: input.subjectId,
      scope: 'assistant.memory.delete',
      key: input.idempotencyKey,
      request: { id },
      receiptVersion: 1,
      resourceType: 'AiRestaurantMemory',
      resourceId: id,
      handler: async ({ tx }) => {
        const row = await tx.aiRestaurantMemory.findFirst({
          where: {
            tenantId: input.tenantId,
            id,
            OR: [
              { scope: 'BRANCH', branchId: input.branchId },
              { scope: 'TENANT', branchId: null },
            ],
          },
          select: { id: true, branchId: true, scope: true, kind: true },
        });
        if (!row) throw new NotFoundException('Memória não encontrada.');
        await tx.aiRestaurantMemory.deleteMany({
          where: {
            tenantId: input.tenantId,
            branchId: row.branchId,
            id: row.id,
          },
        });
        await this.audit.createWithin(tx, {
          tenantId: input.tenantId,
          branchId: row.branchId,
          userId: input.subjectId,
          action: 'assistant.memory.deleted',
          entity: 'AiRestaurantMemory',
          entityId: row.id,
          metadata: { scope: row.scope, kind: row.kind },
        });
        return { deleted: true as const };
      },
    });
  }

  private readVisible(input: { tenantId: string; branchId: string }) {
    return this.prisma.aiRestaurantMemory.findMany({
      where: {
        tenantId: input.tenantId,
        OR: [
          { scope: 'BRANCH' as const, branchId: input.branchId },
          { scope: 'TENANT' as const, branchId: null },
        ],
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: RESTAURANT_MEMORY_LIMIT,
    });
  }

  private async visibleNotes(
    input: RestaurantMemoryContext,
  ): Promise<RestaurantMemoryNote[]> {
    const rows = await this.readVisible(input);
    const sourceIds = rows.flatMap((row) =>
      row.sourceConversationId ? [row.sourceConversationId] : [],
    );
    // At most forty sources, one scoped query. No N+1 context cost.
    const sources = sourceIds.length
      ? await this.prisma.aiChatConversation.findMany({
          where: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            id: { in: sourceIds },
          },
          select: { id: true, updatedAt: true, requiredPermissions: true },
        })
      : [];
    const byId = new Map(sources.map((source) => [source.id, source]));
    const messageIds = rows.flatMap((row) =>
      row.sourceMessageId ? [row.sourceMessageId] : [],
    );
    const messages = messageIds.length
      ? await this.prisma.aiChatMessage.findMany({
          where: {
            tenantId: input.tenantId,
            branchId: input.branchId,
            id: { in: messageIds },
            role: 'ASSISTANT',
          },
          select: { id: true, conversationId: true, updatedAt: true },
        })
      : [];
    const byMessage = new Map(messages.map((message) => [message.id, message]));
    return rows
      .filter(
        (row) =>
          row.requiredPermissions.includes('report.view') &&
          row.requiredPermissions.every((permission) =>
            input.permissions.includes(permission),
          ),
      )
      .map((row) => {
        let validity: MemoryValidity =
          row.validUntil && row.validUntil.getTime() > Date.now()
            ? 'active'
            : 'expired';
        if (row.sourceConversationId) {
          const source = byId.get(row.sourceConversationId);
          const message = row.sourceMessageId
            ? byMessage.get(row.sourceMessageId)
            : null;
          const revision = row.sourceMessageId
            ? message?.updatedAt
            : source?.updatedAt;
          if (
            !source ||
            (row.sourceMessageId &&
              (!message || message.conversationId !== row.sourceConversationId))
          )
            validity = 'source_missing';
          else if (
            !source.requiredPermissions.every((permission) =>
              input.permissions.includes(permission),
            )
          )
            validity = 'source_revoked';
          else if (
            !row.sourceUpdatedAt ||
            revision?.getTime() !== row.sourceUpdatedAt.getTime() ||
            [...new Set(source.requiredPermissions)].sort().join('|') !==
              [...new Set(row.requiredPermissions)].sort().join('|')
          )
            validity = 'source_changed';
        }
        return { ...noteView(row), validity };
      })
      .filter((note) => note.validity !== 'source_revoked');
  }

  private async lockTenant(tx: Prisma.TransactionClient, tenantId: string) {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`ai-restaurant-memory:${tenantId}`}, 0)) IS NULL AS "locked"`;
  }

  private async assertCapacity(
    tx: Prisma.TransactionClient,
    input: RestaurantMemoryContext,
    scope: RestaurantMemoryScope,
  ) {
    const groups = await tx.aiRestaurantMemory.groupBy({
      by: ['branchId'],
      where: {
        tenantId: input.tenantId,
        ...(scope === 'BRANCH'
          ? { OR: [{ branchId: input.branchId }, { branchId: null }] }
          : {}),
      },
      _count: { _all: true },
    });
    const shared =
      groups.find((group) => group.branchId === null)?._count._all ?? 0;
    const branchMaximum = Math.max(
      0,
      ...groups
        .filter((group) => group.branchId !== null)
        .map((group) => group._count._all),
    );
    if (shared + branchMaximum >= RESTAURANT_MEMORY_LIMIT)
      throw new ConflictException({
        code: 'AI_MEMORY_LIMIT',
        message:
          'A filial já tem 40 memórias. Apague uma nota antes de salvar outra.',
      });
  }

  private requirePermission(
    input: RestaurantMemoryContext,
    permission: string,
  ) {
    if (!input.permissions.includes(permission))
      throw new ForbiddenException({
        code: 'AI_MEMORY_PERMISSION',
        message: 'Você não tem permissão para esta ação.',
      });
  }

  private requireEnabled() {
    if (!this.enabled())
      throw new NotFoundException({
        code: 'AI_MEMORY_DISABLED',
        message: 'A memória da Sinapse está desativada.',
      });
  }
}

function validateScopeAndKind(scope: unknown, kind: unknown) {
  if (
    !RESTAURANT_MEMORY_SCOPES.includes(scope as RestaurantMemoryScope) ||
    !RESTAURANT_MEMORY_KINDS.includes(kind as RestaurantMemoryKind)
  )
    throw new BadRequestException('Escopo ou tipo de memória inválido.');
}

function noteView(row: AiRestaurantMemory): RestaurantMemoryNote {
  return {
    id: row.id,
    scope: row.scope,
    kind: row.kind,
    texto: row.texto,
    sourceConversationId: row.sourceConversationId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    validUntil: row.validUntil?.toISOString() ?? null,
    validity:
      row.validUntil && row.validUntil.getTime() > Date.now()
        ? 'active'
        : 'expired',
    requiredPermissions: row.requiredPermissions,
  };
}
