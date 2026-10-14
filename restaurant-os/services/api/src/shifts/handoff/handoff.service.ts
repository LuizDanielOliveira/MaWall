import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type ShiftHandoff } from '@prisma/client';
import { createHash } from 'node:crypto';
import { AuditLogService } from '../../audit/audit.service';
import type { JwtPayload } from '../../auth/auth.types';
import { PrismaService } from '../../database/prisma.service';
import { IdempotencyService } from '../../domain-events/idempotency.service';
import { redactAiText } from '../../core-ai/common/ai-privacy';
import type { CreateHandoffDto } from './handoff.dto';
import {
  readHandoffSnapshot,
  unavailableHandoffSnapshot,
} from './handoff.snapshot';
import {
  HANDOFF_DOMAINS,
  HANDOFF_PERMISSIONS,
  HANDOFF_RECEIVE_TTL_MS,
  HANDOFF_RETENTION_DAYS,
  type HandoffContext,
  type HandoffNote,
  type HandoffReceipt,
  type HandoffReceiptSummary,
  type HandoffSnapshot,
} from './handoff.types';

export type HandoffActor = { user: JwtPayload; permissions: readonly string[] };
const digest = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const retentionCutoff = () =>
  new Date(Date.now() - HANDOFF_RETENTION_DAYS * 86_400_000);

@Injectable()
export class HandoffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async context(actor: HandoffActor): Promise<HandoffContext> {
    const user = this.authorize(actor);
    const [snapshot, rows] = await Promise.all([
      this.snapshot(user),
      this.prisma.shiftHandoff.findMany({
        where: {
          tenantId: user.tenantId,
          branchId: user.branchId,
          createdAt: { gt: retentionCutoff() },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: 20,
        select: {
          id: true,
          createdBy: true,
          receivedBy: true,
          receivedAt: true,
          createdAt: true,
          expiresAt: true,
        },
      }),
    ]);
    return { schemaVersion: 1, snapshot, recentReceipts: rows.map(summary) };
  }

  async get(actor: HandoffActor, id: string): Promise<HandoffReceipt> {
    const user = this.authorize(actor);
    const row = await this.load(this.prisma, user, id);
    const current = await this.snapshot(user);
    return this.view(row, current);
  }

  async create(
    actor: HandoffActor,
    key: string,
    dto: CreateHandoffDto,
  ): Promise<HandoffReceipt> {
    const user = this.authorize(actor);
    const notes = this.notes(dto);
    const result = await this.idempotency.runTransactional<{ id: string }>({
      tenantId: user.tenantId,
      branchId: user.branchId,
      actorId: user.sub,
      scope: 'shift.handoff.create',
      key,
      request: { snapshotVersion: dto.snapshotVersion, notes },
      receiptVersion: 1,
      resourceType: 'ShiftHandoff',
      expiresAt: new Date(Date.now() + HANDOFF_RETENTION_DAYS * 86_400_000),
      handler: async ({ tx }) => {
        await this.lockActiveTenant(tx, user.tenantId, user.branchId);
        const snapshot = await readHandoffSnapshot(tx, user);
        this.assertKnown(snapshot);
        if (snapshot.version !== dto.snapshotVersion)
          throw new ConflictException({
            code: 'HANDOFF_SOURCE_CHANGED',
            message:
              'As pendências mudaram. Atualize antes de registrar a passagem.',
          });
        for (const note of notes)
          if (
            note.sourceRef &&
            !snapshot.domains
              .find((domain) => domain.key === note.domain)
              ?.items.some((item) => item.sourceRef === note.sourceRef)
          )
            throw new BadRequestException(
              'A nota deve apontar para uma fonte atual da categoria escolhida.',
            );
        const count = await tx.shiftHandoff.count({
          where: {
            tenantId: user.tenantId,
            branchId: user.branchId,
            createdAt: { gte: new Date(Date.now() - 86_400_000) },
          },
        });
        if (count >= 100)
          throw new ConflictException(
            'Limite de 100 recibos por filial nas últimas 24 horas.',
          );
        const row = await tx.shiftHandoff.create({
          data: {
            tenantId: user.tenantId,
            branchId: user.branchId,
            createdBy: user.sub,
            snapshot: JSON.parse(
              JSON.stringify(snapshot),
            ) as Prisma.InputJsonValue,
            snapshotHash: snapshot.version,
            notes: JSON.parse(JSON.stringify(notes)) as Prisma.InputJsonValue,
            expiresAt: new Date(Date.now() + HANDOFF_RECEIVE_TTL_MS),
          },
        });
        await this.audit.createWithin(tx, {
          tenantId: user.tenantId,
          branchId: user.branchId,
          userId: user.sub,
          action: 'shift.handoff.created',
          entity: 'ShiftHandoff',
          entityId: row.id,
          metadata: {
            snapshotVersion: snapshot.version,
            noteCount: notes.length,
            notesDigest: digest(notes),
          },
        });
        // A replay/retention journal never stores the snapshot or human notes.
        return { id: row.id };
      },
    });
    return this.get(actor, result.id);
  }

  async acknowledge(
    actor: HandoffActor,
    key: string,
    id: string,
  ): Promise<HandoffReceipt> {
    const user = this.authorize(actor);
    const result = await this.idempotency.runTransactional<{ id: string }>({
      tenantId: user.tenantId,
      branchId: user.branchId,
      actorId: user.sub,
      scope: 'shift.handoff.acknowledge',
      key,
      request: { id },
      receiptVersion: 1,
      resourceType: 'ShiftHandoff',
      resourceId: id,
      expiresAt: new Date(Date.now() + HANDOFF_RETENTION_DAYS * 86_400_000),
      handler: async ({ tx }) => {
        await this.lockActiveTenant(tx, user.tenantId, user.branchId);
        await tx.$queryRaw`SELECT "id" FROM "ShiftHandoff" WHERE "id" = ${id} AND "tenantId" = ${user.tenantId} AND "branchId" = ${user.branchId} FOR UPDATE`;
        const row = await this.load(tx, user, id);
        if (row.receivedBy === user.sub) return { id: row.id };
        if (row.receivedBy)
          throw new ConflictException(
            'Outra pessoa já registrou o recebimento desta passagem.',
          );
        const original = row.snapshot as unknown as HandoffSnapshot;
        if (
          row.expiresAt.getTime() <= Date.now() ||
          Date.parse(original.freshUntil) <= Date.now()
        )
          throw new ConflictException({
            code: 'HANDOFF_STALE',
            message: 'A passagem ficou desatualizada. Prepare um novo recibo.',
          });
        const current = await readHandoffSnapshot(tx, user);
        this.assertKnown(current);
        if (current.version !== row.snapshotHash)
          throw new ConflictException({
            code: 'HANDOFF_SOURCE_CHANGED',
            message:
              'As pendências mudaram. Prepare uma nova passagem antes de receber.',
          });
        await tx.shiftHandoff.updateMany({
          where: {
            id,
            tenantId: user.tenantId,
            branchId: user.branchId,
            receivedAt: null,
          },
          data: { receivedBy: user.sub, receivedAt: new Date() },
        });
        await this.audit.createWithin(tx, {
          tenantId: user.tenantId,
          branchId: user.branchId,
          userId: user.sub,
          action: 'shift.handoff.received',
          entity: 'ShiftHandoff',
          entityId: id,
          metadata: { snapshotVersion: row.snapshotHash },
        });
        return { id };
      },
    });
    return this.get(actor, result.id);
  }

  private authorize(actor: HandoffActor): JwtPayload & { branchId: string } {
    if (!actor.user.branchId)
      throw new BadRequestException('Selecione uma filial.');
    if (
      HANDOFF_PERMISSIONS.some(
        (permission) => !actor.permissions.includes(permission),
      )
    )
      throw new ForbiddenException(
        'Permissões insuficientes para a passagem completa de turno.',
      );
    return { ...actor.user, branchId: actor.user.branchId };
  }

  private async snapshot(
    user: JwtPayload & { branchId: string },
  ): Promise<HandoffSnapshot> {
    try {
      return await this.prisma.$transaction(
        (tx) => readHandoffSnapshot(tx, user),
        {
          isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
          timeout: 10_000,
        },
      );
    } catch {
      return unavailableHandoffSnapshot();
    }
  }
  private assertKnown(snapshot: HandoffSnapshot) {
    if (snapshot.domains.some((domain) => domain.status !== 'known'))
      throw new ConflictException({
        code: 'HANDOFF_SOURCE_UNKNOWN',
        message:
          'Não foi possível consultar todas as pendências. Confira as fontes antes de registrar a passagem.',
      });
  }
  private async lockActiveTenant(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
  ) {
    // Lifecycle writers lock/update Tenant before erasure. Drain admitted
    // handoffs first, and make later commands observe the committed lifecycle.
    // Keep Tenant -> handoff ordering shared with tenant anonymization.
    const rows = await tx.$queryRaw<{ lifecycleStatus: string }[]>`
      SELECT t."lifecycleStatus" FROM "Tenant" t
      JOIN "Branch" b ON b."tenantId" = t."id"
      WHERE b."tenantId" = ${tenantId} AND b."id" = ${branchId}
      FOR SHARE OF t, b`;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`shift-handoff:${tenantId}`}, 0)) IS NULL AS "locked"`;
    if (rows[0]?.lifecycleStatus !== 'ACTIVE')
      throw new ForbiddenException(
        'A conta não está ativa para registrar a passagem.',
      );
  }
  private async load(
    tx: Prisma.TransactionClient,
    user: JwtPayload & { branchId: string },
    id: string,
  ) {
    const row = await tx.shiftHandoff.findFirst({
      where: {
        id,
        tenantId: user.tenantId,
        branchId: user.branchId,
        createdAt: { gt: retentionCutoff() },
      },
    });
    if (!row)
      throw new NotFoundException(
        'Passagem não encontrada ou fora do prazo de retenção.',
      );
    return row;
  }
  private view(row: ShiftHandoff, current: HandoffSnapshot): HandoffReceipt {
    const snapshot = row.snapshot as unknown as HandoffSnapshot;
    return {
      ...summary(row),
      schemaVersion: 1,
      snapshot,
      notes: row.notes as unknown as HandoffNote[],
      currentVersion: current.version,
      changedSinceSnapshot: row.snapshotHash !== current.version,
      snapshotFresh: Date.parse(snapshot.freshUntil) > Date.now(),
      retentionUntil: new Date(
        row.createdAt.getTime() + HANDOFF_RETENTION_DAYS * 86_400_000,
      ).toISOString(),
    };
  }
  private notes(dto: CreateHandoffDto): HandoffNote[] {
    if (
      !/^[a-f0-9]{64}$/.test(dto.snapshotVersion) ||
      !Array.isArray(dto.notes) ||
      dto.notes.length > 6
    )
      throw new BadRequestException('Recibo inválido.');
    return dto.notes.map((note) => {
      if (
        !note ||
        !HANDOFF_DOMAINS.includes(note.domain) ||
        typeof note.text !== 'string' ||
        !note.text.trim() ||
        note.text.length > 500 ||
        Array.from(note.text).some(
          (character) =>
            character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127,
        )
      )
        throw new BadRequestException(
          'Use até seis notas, com até 500 caracteres em uma linha por nota.',
        );
      if (redactAiText(note.text) !== note.text)
        throw new BadRequestException(
          'Evite dados pessoais e credenciais nas notas de passagem.',
        );
      if (
        note.sourceRef !== undefined &&
        (typeof note.sourceRef !== 'string' || note.sourceRef.length > 100)
      )
        throw new BadRequestException('Fonte de nota inválida.');
      return {
        domain: note.domain,
        text: note.text.trim(),
        ...(note.sourceRef ? { sourceRef: note.sourceRef } : {}),
      };
    });
  }
}

function summary(
  row: Pick<
    ShiftHandoff,
    'id' | 'createdBy' | 'receivedBy' | 'receivedAt' | 'createdAt' | 'expiresAt'
  >,
): HandoffReceiptSummary {
  return {
    id: row.id,
    createdBy: row.createdBy,
    receivedBy: row.receivedBy,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    receivedAt: row.receivedAt?.toISOString() ?? null,
    status: row.receivedAt
      ? 'received'
      : row.expiresAt.getTime() <= Date.now()
        ? 'expired'
        : 'pending',
  };
}
