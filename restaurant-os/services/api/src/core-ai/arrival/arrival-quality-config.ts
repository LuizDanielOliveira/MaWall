import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { AuditLogService } from '../../audit/audit.service';
import { PrismaService } from '../../database/prisma.service';
import { RealtimeService } from '../../realtime/realtime.service';
import {
  QUALITY_LIMIT_MINUTES_RANGE,
  QUALITY_TAGS_MAX,
  normalizeQualityTag,
  type QualityTargetType,
} from './arrival-quality-profile';

/**
 * PERFIS DE EMBALAGEM E REGRAS DE QUALIDADE DA FILIAL (Entregas V3 8.5,
 * V3-AI05). O cadastro que o retrato le a cada calculo (`loadQuality`): nada
 * aqui e formulario que nunca chega ao planejador.
 *
 * Regras de escrita:
 *  - permissao `delivery.config.manage` (a mesma da configuracao da Sinapse);
 *  - criar e POST; mudar (inclusive desativar) e PUT com `If-Match` da
 *    revisao da linha (428 sem ele, 412 revisao velha). Nao ha DELETE:
 *    desativar e o caminho, e a embalagem nao some debaixo de uma regra (FK
 *    RESTRICT);
 *  - o alvo da regra (produto ou categoria) precisa existir NA MESMA filial;
 *    a embalagem da regra tambem, e ativa;
 *  - marcas normalizadas (sem acento, maiuscula, `_`), ate 8, ate 24
 *    caracteres; uma embalagem nao e incompativel com a propria marca;
 *  - trilha de auditoria na MESMA transacao; aviso realtime so depois do
 *    commit, sem valores (cada tela rele).
 *
 * O limite e REGRA OPERACIONAL declarada pela loja ("aguenta ate N minutos
 * depois de pronto"): nao mede temperatura e nao afirma seguranca sanitaria.
 */

export const SINAPSE_QUALITY_CHANGED_EVENT = 'delivery.sinapse.quality.changed';
export const SINAPSE_PACKAGING_AUDIT_ACTION =
  'sinapse.quality.packaging.changed';
export const SINAPSE_QUALITY_RULE_AUDIT_ACTION = 'sinapse.quality.rule.changed';

export const SINAPSE_QUALITY_STALE = 'SINAPSE_QUALITY_STALE';
export const SINAPSE_QUALITY_TAG_INVALID = 'SINAPSE_QUALITY_TAG_INVALID';
export const SINAPSE_QUALITY_TAG_CONFLICT = 'SINAPSE_QUALITY_TAG_CONFLICT';
export const SINAPSE_PACKAGING_NAME_TAKEN = 'SINAPSE_PACKAGING_NAME_TAKEN';
export const SINAPSE_PACKAGING_NOT_FOUND = 'SINAPSE_PACKAGING_NOT_FOUND';
export const SINAPSE_PACKAGING_INACTIVE = 'SINAPSE_PACKAGING_INACTIVE';
export const SINAPSE_QUALITY_TARGET_NOT_FOUND =
  'SINAPSE_QUALITY_TARGET_NOT_FOUND';
export const SINAPSE_QUALITY_RULE_EXISTS = 'SINAPSE_QUALITY_RULE_EXISTS';
export const SINAPSE_QUALITY_RULE_EMPTY = 'SINAPSE_QUALITY_RULE_EMPTY';

const NAME_MAX = 60;
const ID_MAX = 64;
/** Teto defensivo da lista de alvos devolvida ao painel. */
export const QUALITY_TARGETS_MAX = 2000;

export class CreateSinapsePackagingDto {
  @IsString()
  @MaxLength(NAME_MAX)
  name!: string;

  /** `null` ou ausente = sem limite de tempo nesta embalagem. */
  @IsOptional()
  @IsInt()
  @Min(QUALITY_LIMIT_MINUTES_RANGE[0])
  @Max(QUALITY_LIMIT_MINUTES_RANGE[1])
  maxMinutesAfterReady?: number | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(QUALITY_TAGS_MAX)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(QUALITY_TAGS_MAX)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  incompatibleTags?: string[];
}

export class UpdateSinapsePackagingDto {
  @IsOptional()
  @IsString()
  @MaxLength(NAME_MAX)
  name?: string;

  @IsOptional()
  @IsInt()
  @Min(QUALITY_LIMIT_MINUTES_RANGE[0])
  @Max(QUALITY_LIMIT_MINUTES_RANGE[1])
  maxMinutesAfterReady?: number | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(QUALITY_TAGS_MAX)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(QUALITY_TAGS_MAX)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  incompatibleTags?: string[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateSinapseQualityRuleDto {
  @IsIn(['CATEGORY', 'PRODUCT'])
  targetType!: QualityTargetType;

  @IsString()
  @MaxLength(ID_MAX)
  targetId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(ID_MAX)
  packagingProfileId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(QUALITY_LIMIT_MINUTES_RANGE[0])
  @Max(QUALITY_LIMIT_MINUTES_RANGE[1])
  maxMinutesAfterReady?: number | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(QUALITY_TAGS_MAX)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];
}

/** O alvo da regra nao muda: outra categoria ou produto e outra regra. */
export class UpdateSinapseQualityRuleDto {
  @IsOptional()
  @IsString()
  @MaxLength(ID_MAX)
  packagingProfileId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(QUALITY_LIMIT_MINUTES_RANGE[0])
  @Max(QUALITY_LIMIT_MINUTES_RANGE[1])
  maxMinutesAfterReady?: number | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(QUALITY_TAGS_MAX)
  @IsString({ each: true })
  @MaxLength(40, { each: true })
  tags?: string[];

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export interface SinapsePackagingDto {
  id: string;
  name: string;
  maxMinutesAfterReady: number | null;
  tags: string[];
  incompatibleTags: string[];
  isActive: boolean;
  revision: number;
  updatedAt: string;
}

export interface SinapseQualityRuleDto {
  id: string;
  targetType: QualityTargetType;
  targetId: string;
  /** Nome do produto ou categoria; `null` quando o alvo nao existe mais. */
  targetName: string | null;
  targetMissing: boolean;
  packagingProfileId: string | null;
  maxMinutesAfterReady: number | null;
  tags: string[];
  isActive: boolean;
  revision: number;
  updatedAt: string;
}

export interface SinapseQualityConfigDto {
  packaging: SinapsePackagingDto[];
  rules: SinapseQualityRuleDto[];
  /** Categorias e produtos da filial, para escolher o alvo de uma regra. */
  targets: {
    categories: Array<{ id: string; name: string }>;
    products: Array<{ id: string; name: string; categoryId: string | null }>;
    truncated: boolean;
  };
}

export interface SinapseQualityWriteResponse<T> {
  item: T;
  changed: boolean;
}

const PACKAGING_SELECT = {
  id: true,
  name: true,
  maxMinutesAfterReady: true,
  tags: true,
  incompatibleTags: true,
  isActive: true,
  revision: true,
  updatedAt: true,
} satisfies Prisma.SinapsePackagingProfileSelect;

const RULE_SELECT = {
  id: true,
  targetType: true,
  targetId: true,
  packagingProfileId: true,
  maxMinutesAfterReady: true,
  tags: true,
  isActive: true,
  revision: true,
  updatedAt: true,
} satisfies Prisma.SinapseQualityRuleSelect;

type PackagingRow = Prisma.SinapsePackagingProfileGetPayload<{
  select: typeof PACKAGING_SELECT;
}>;
type RuleRow = Prisma.SinapseQualityRuleGetPayload<{
  select: typeof RULE_SELECT;
}>;

/** As marcas na forma unica, ou 400 nomeando a que nao serve. */
export function normalizeTags(raw: readonly string[] | undefined): string[] {
  const out = new Set<string>();
  for (const value of raw ?? []) {
    const tag = normalizeQualityTag(value);
    if (!tag) {
      throw new BadRequestException({
        code: SINAPSE_QUALITY_TAG_INVALID,
        message: `Marca invalida: "${value}". Use letras, numeros e _ (ate 24).`,
        tag: value,
      });
    }
    out.add(tag);
  }
  if (out.size > QUALITY_TAGS_MAX) {
    throw new BadRequestException({
      code: SINAPSE_QUALITY_TAG_INVALID,
      message: `No maximo ${QUALITY_TAGS_MAX} marcas.`,
    });
  }
  return [...out].sort();
}

function staleError(currentRevision: number | null): HttpException {
  return new HttpException(
    {
      code: SINAPSE_QUALITY_STALE,
      message:
        'Este cadastro mudou desde que voce o abriu. Recarregue e confira antes de salvar.',
      currentRevision,
    },
    HttpStatus.PRECONDITION_FAILED,
  );
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}

function packagingDto(row: PackagingRow): SinapsePackagingDto {
  return {
    id: row.id,
    name: row.name,
    maxMinutesAfterReady: row.maxMinutesAfterReady,
    tags: [...row.tags],
    incompatibleTags: [...row.incompatibleTags],
    isActive: row.isActive,
    revision: row.revision,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function packagingAuditState(row: PackagingRow) {
  return {
    revision: row.revision,
    maxMinutesAfterReady: row.maxMinutesAfterReady,
    tags: [...row.tags],
    incompatibleTags: [...row.incompatibleTags],
    isActive: row.isActive,
  };
}

function ruleAuditState(row: RuleRow) {
  return {
    revision: row.revision,
    targetType: row.targetType,
    targetId: row.targetId,
    packagingProfileId: row.packagingProfileId,
    maxMinutesAfterReady: row.maxMinutesAfterReady,
    tags: [...row.tags],
    isActive: row.isActive,
  };
}

function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

@Injectable()
export class ArrivalQualityConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    @Optional() private readonly realtime?: RealtimeService,
  ) {}

  async read(
    tenantId: string,
    branchId: string,
  ): Promise<SinapseQualityConfigDto> {
    await this.assertBranch(tenantId, branchId);
    const [packaging, rules, categories, products] = await Promise.all([
      this.prisma.sinapsePackagingProfile.findMany({
        where: { tenantId, branchId },
        select: PACKAGING_SELECT,
        orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
      }),
      this.prisma.sinapseQualityRule.findMany({
        where: { tenantId, branchId },
        select: RULE_SELECT,
        orderBy: [{ isActive: 'desc' }, { targetType: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.category.findMany({
        where: { tenantId, branchId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
        take: QUALITY_TARGETS_MAX + 1,
      }),
      this.prisma.product.findMany({
        where: { tenantId, branchId },
        select: { id: true, name: true, categoryId: true },
        orderBy: { name: 'asc' },
        take: QUALITY_TARGETS_MAX + 1,
      }),
    ]);
    // O nome do alvo de cada regra, mesmo fora da lista truncada.
    const names = await this.targetNames(tenantId, branchId, rules);
    return {
      packaging: packaging.map(packagingDto),
      rules: rules.map((row) => {
        const name = names.get(`${row.targetType}:${row.targetId}`) ?? null;
        return {
          ...ruleDto(row),
          targetName: name,
          targetMissing: name === null,
        };
      }),
      targets: {
        categories: categories.slice(0, QUALITY_TARGETS_MAX),
        products: products.slice(0, QUALITY_TARGETS_MAX),
        truncated:
          categories.length > QUALITY_TARGETS_MAX ||
          products.length > QUALITY_TARGETS_MAX,
      },
    };
  }

  async createPackaging(
    tenantId: string,
    branchId: string,
    dto: CreateSinapsePackagingDto,
    userId: string,
  ): Promise<SinapseQualityWriteResponse<SinapsePackagingDto>> {
    await this.assertBranch(tenantId, branchId);
    const name = this.cleanName(dto.name);
    const tags = normalizeTags(dto.tags);
    const incompatibleTags = normalizeTags(dto.incompatibleTags);
    this.assertNoSelfConflict(tags, incompatibleTags);
    const row = await this.writeUnique(SINAPSE_PACKAGING_NAME_TAKEN, () =>
      this.prisma.$transaction(async (tx) => {
        const created = await tx.sinapsePackagingProfile.create({
          data: {
            tenantId,
            branchId,
            name,
            maxMinutesAfterReady: dto.maxMinutesAfterReady ?? null,
            tags,
            incompatibleTags,
            updatedBy: userId,
          },
          select: PACKAGING_SELECT,
        });
        await this.audit.createWithin(tx, {
          tenantId,
          branchId,
          userId,
          action: SINAPSE_PACKAGING_AUDIT_ACTION,
          entity: 'SinapsePackagingProfile',
          entityId: created.id,
          before: undefined,
          after: packagingAuditState(created),
          metadata: { changed: ['created'] },
        });
        return created;
      }),
    );
    this.emit(tenantId, branchId, 'PACKAGING', row.id, row.revision);
    return { item: packagingDto(row), changed: true };
  }

  async updatePackaging(
    tenantId: string,
    branchId: string,
    id: string,
    expectedRevision: number,
    dto: UpdateSinapsePackagingDto,
    userId: string,
  ): Promise<SinapseQualityWriteResponse<SinapsePackagingDto>> {
    await this.assertBranch(tenantId, branchId);
    const result = await this.writeUnique(SINAPSE_PACKAGING_NAME_TAKEN, () =>
      this.prisma.$transaction(async (tx) => {
        const current = await tx.sinapsePackagingProfile.findFirst({
          where: { tenantId, branchId, id },
          select: PACKAGING_SELECT,
        });
        if (!current) {
          throw new NotFoundException({
            code: SINAPSE_PACKAGING_NOT_FOUND,
            message: 'Embalagem nao encontrada nesta filial.',
          });
        }
        if (current.revision !== expectedRevision) {
          throw staleError(current.revision);
        }
        const next = {
          name:
            dto.name === undefined ? current.name : this.cleanName(dto.name),
          maxMinutesAfterReady:
            dto.maxMinutesAfterReady === undefined
              ? current.maxMinutesAfterReady
              : dto.maxMinutesAfterReady,
          tags:
            dto.tags === undefined
              ? [...current.tags]
              : normalizeTags(dto.tags),
          incompatibleTags:
            dto.incompatibleTags === undefined
              ? [...current.incompatibleTags]
              : normalizeTags(dto.incompatibleTags),
          isActive: dto.isActive ?? current.isActive,
        };
        this.assertNoSelfConflict(next.tags, next.incompatibleTags);
        const changed: string[] = [];
        if (next.name !== current.name) changed.push('name');
        if (next.maxMinutesAfterReady !== current.maxMinutesAfterReady)
          changed.push('maxMinutesAfterReady');
        if (!sameList(next.tags, current.tags)) changed.push('tags');
        if (!sameList(next.incompatibleTags, current.incompatibleTags))
          changed.push('incompatibleTags');
        if (next.isActive !== current.isActive) changed.push('isActive');
        if (changed.length === 0) return { row: current, changed: false };
        const updated = await tx.sinapsePackagingProfile.updateMany({
          where: { tenantId, branchId, id, revision: current.revision },
          data: {
            ...next,
            updatedBy: userId,
            revision: { increment: 1 },
          },
        });
        if (updated.count !== 1) throw staleError(null);
        const row = (await tx.sinapsePackagingProfile.findFirst({
          where: { tenantId, branchId, id },
          select: PACKAGING_SELECT,
        }))!;
        await this.audit.createWithin(tx, {
          tenantId,
          branchId,
          userId,
          action: SINAPSE_PACKAGING_AUDIT_ACTION,
          entity: 'SinapsePackagingProfile',
          entityId: id,
          before: packagingAuditState(current),
          after: packagingAuditState(row),
          metadata: { changed },
        });
        return { row, changed: true };
      }),
    );
    if (result.changed) {
      this.emit(tenantId, branchId, 'PACKAGING', id, result.row.revision);
    }
    return { item: packagingDto(result.row), changed: result.changed };
  }

  async createRule(
    tenantId: string,
    branchId: string,
    dto: CreateSinapseQualityRuleDto,
    userId: string,
  ): Promise<SinapseQualityWriteResponse<SinapseQualityRuleDto>> {
    await this.assertBranch(tenantId, branchId);
    const tags = normalizeTags(dto.tags);
    const packagingProfileId = dto.packagingProfileId ?? null;
    const maxMinutesAfterReady = dto.maxMinutesAfterReady ?? null;
    this.assertRuleSaysSomething(
      packagingProfileId,
      maxMinutesAfterReady,
      tags,
    );
    const targetName = await this.assertTarget(
      tenantId,
      branchId,
      dto.targetType,
      dto.targetId,
    );
    const row = await this.writeUnique(SINAPSE_QUALITY_RULE_EXISTS, () =>
      this.prisma.$transaction(async (tx) => {
        if (packagingProfileId) {
          await this.assertPackaging(
            tx,
            tenantId,
            branchId,
            packagingProfileId,
          );
        }
        const created = await tx.sinapseQualityRule.create({
          data: {
            tenantId,
            branchId,
            targetType: dto.targetType,
            targetId: dto.targetId,
            packagingProfileId,
            maxMinutesAfterReady,
            tags,
            updatedBy: userId,
          },
          select: RULE_SELECT,
        });
        await this.audit.createWithin(tx, {
          tenantId,
          branchId,
          userId,
          action: SINAPSE_QUALITY_RULE_AUDIT_ACTION,
          entity: 'SinapseQualityRule',
          entityId: created.id,
          before: undefined,
          after: ruleAuditState(created),
          metadata: { changed: ['created'] },
        });
        return created;
      }),
    );
    this.emit(tenantId, branchId, 'RULE', row.id, row.revision);
    return {
      item: { ...ruleDto(row), targetName, targetMissing: false },
      changed: true,
    };
  }

  async updateRule(
    tenantId: string,
    branchId: string,
    id: string,
    expectedRevision: number,
    dto: UpdateSinapseQualityRuleDto,
    userId: string,
  ): Promise<SinapseQualityWriteResponse<SinapseQualityRuleDto>> {
    await this.assertBranch(tenantId, branchId);
    const result = await this.prisma.$transaction(async (tx) => {
      const current = await tx.sinapseQualityRule.findFirst({
        where: { tenantId, branchId, id },
        select: RULE_SELECT,
      });
      if (!current) {
        throw new NotFoundException(
          'Regra de qualidade nao encontrada nesta filial.',
        );
      }
      if (current.revision !== expectedRevision) {
        throw staleError(current.revision);
      }
      const next = {
        packagingProfileId:
          dto.packagingProfileId === undefined
            ? current.packagingProfileId
            : dto.packagingProfileId,
        maxMinutesAfterReady:
          dto.maxMinutesAfterReady === undefined
            ? current.maxMinutesAfterReady
            : dto.maxMinutesAfterReady,
        tags:
          dto.tags === undefined ? [...current.tags] : normalizeTags(dto.tags),
        isActive: dto.isActive ?? current.isActive,
      };
      this.assertRuleSaysSomething(
        next.packagingProfileId,
        next.maxMinutesAfterReady,
        next.tags,
      );
      const changed: string[] = [];
      if (next.packagingProfileId !== current.packagingProfileId)
        changed.push('packagingProfileId');
      if (next.maxMinutesAfterReady !== current.maxMinutesAfterReady)
        changed.push('maxMinutesAfterReady');
      if (!sameList(next.tags, current.tags)) changed.push('tags');
      if (next.isActive !== current.isActive) changed.push('isActive');
      if (changed.length === 0) return { row: current, changed: false };
      if (
        next.packagingProfileId &&
        next.packagingProfileId !== current.packagingProfileId
      ) {
        await this.assertPackaging(
          tx,
          tenantId,
          branchId,
          next.packagingProfileId,
        );
      }
      const updated = await tx.sinapseQualityRule.updateMany({
        where: { tenantId, branchId, id, revision: current.revision },
        data: { ...next, updatedBy: userId, revision: { increment: 1 } },
      });
      if (updated.count !== 1) throw staleError(null);
      const row = (await tx.sinapseQualityRule.findFirst({
        where: { tenantId, branchId, id },
        select: RULE_SELECT,
      }))!;
      await this.audit.createWithin(tx, {
        tenantId,
        branchId,
        userId,
        action: SINAPSE_QUALITY_RULE_AUDIT_ACTION,
        entity: 'SinapseQualityRule',
        entityId: id,
        before: ruleAuditState(current),
        after: ruleAuditState(row),
        metadata: { changed },
      });
      return { row, changed: true };
    });
    if (result.changed) {
      this.emit(tenantId, branchId, 'RULE', id, result.row.revision);
    }
    const names = await this.targetNames(tenantId, branchId, [result.row]);
    const targetName =
      names.get(`${result.row.targetType}:${result.row.targetId}`) ?? null;
    return {
      item: {
        ...ruleDto(result.row),
        targetName,
        targetMissing: targetName === null,
      },
      changed: result.changed,
    };
  }

  // ------------------------------------------------------------- validacao

  private cleanName(raw: string): string {
    const name = raw.trim().replace(/\s+/gu, ' ');
    if (name.length < 1 || name.length > NAME_MAX) {
      throw new BadRequestException(
        `O nome da embalagem precisa ter de 1 a ${NAME_MAX} caracteres.`,
      );
    }
    return name;
  }

  private assertNoSelfConflict(
    tags: readonly string[],
    incompatibleTags: readonly string[],
  ): void {
    const both = tags.filter((tag) => incompatibleTags.includes(tag));
    if (both.length > 0) {
      throw new BadRequestException({
        code: SINAPSE_QUALITY_TAG_CONFLICT,
        message: `Uma embalagem nao e incompativel com a propria marca: ${both.join(', ')}.`,
        tags: both,
      });
    }
  }

  private assertRuleSaysSomething(
    packagingProfileId: string | null,
    maxMinutesAfterReady: number | null,
    tags: readonly string[],
  ): void {
    if (
      packagingProfileId === null &&
      maxMinutesAfterReady === null &&
      tags.length === 0
    ) {
      throw new BadRequestException({
        code: SINAPSE_QUALITY_RULE_EMPTY,
        message:
          'A regra precisa de um limite de minutos, uma embalagem ou uma marca.',
      });
    }
  }

  private async assertTarget(
    tenantId: string,
    branchId: string,
    targetType: QualityTargetType,
    targetId: string,
  ): Promise<string> {
    const found =
      targetType === 'PRODUCT'
        ? await this.prisma.product.findFirst({
            where: { tenantId, branchId, id: targetId },
            select: { name: true },
          })
        : await this.prisma.category.findFirst({
            where: { tenantId, branchId, id: targetId },
            select: { name: true },
          });
    if (!found) {
      throw new BadRequestException({
        code: SINAPSE_QUALITY_TARGET_NOT_FOUND,
        message:
          targetType === 'PRODUCT'
            ? 'Produto nao encontrado nesta filial.'
            : 'Categoria nao encontrada nesta filial.',
      });
    }
    return found.name;
  }

  private async assertPackaging(
    tx: Prisma.TransactionClient,
    tenantId: string,
    branchId: string,
    id: string,
  ): Promise<void> {
    const pack = await tx.sinapsePackagingProfile.findFirst({
      where: { tenantId, branchId, id },
      select: { isActive: true },
    });
    if (!pack) {
      throw new BadRequestException({
        code: SINAPSE_PACKAGING_NOT_FOUND,
        message: 'Embalagem nao encontrada nesta filial.',
      });
    }
    if (!pack.isActive) {
      throw new BadRequestException({
        code: SINAPSE_PACKAGING_INACTIVE,
        message: 'Esta embalagem esta desativada. Reative-a antes de usar.',
      });
    }
  }

  private async targetNames(
    tenantId: string,
    branchId: string,
    rules: ReadonlyArray<Pick<RuleRow, 'targetType' | 'targetId'>>,
  ): Promise<Map<string, string>> {
    const productIds = rules
      .filter((r) => r.targetType === 'PRODUCT')
      .map((r) => r.targetId);
    const categoryIds = rules
      .filter((r) => r.targetType === 'CATEGORY')
      .map((r) => r.targetId);
    const [products, categories] = await Promise.all([
      productIds.length > 0
        ? this.prisma.product.findMany({
            where: { tenantId, branchId, id: { in: productIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([] as Array<{ id: string; name: string }>),
      categoryIds.length > 0
        ? this.prisma.category.findMany({
            where: { tenantId, branchId, id: { in: categoryIds } },
            select: { id: true, name: true },
          })
        : Promise.resolve([] as Array<{ id: string; name: string }>),
    ]);
    return new Map([
      ...products.map((p) => [`PRODUCT:${p.id}`, p.name] as const),
      ...categories.map((c) => [`CATEGORY:${c.id}`, c.name] as const),
    ]);
  }

  /** Nome repetido (embalagem) ou alvo repetido (regra): 409 nomeado. */
  private async writeUnique<T>(
    code: string,
    write: () => Promise<T>,
  ): Promise<T> {
    try {
      return await write();
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      throw new ConflictException({
        code,
        message:
          code === SINAPSE_PACKAGING_NAME_TAKEN
            ? 'Ja existe uma embalagem com este nome nesta filial.'
            : 'Ja existe uma regra para este alvo nesta filial. Edite a existente.',
      });
    }
  }

  private emit(
    tenantId: string,
    branchId: string,
    kind: 'PACKAGING' | 'RULE',
    id: string,
    revision: number,
  ): void {
    // Depois do commit, so ids e revisao: cada tela rele o proprio cadastro.
    this.realtime?.emitToBranch(
      tenantId,
      branchId,
      SINAPSE_QUALITY_CHANGED_EVENT,
      { kind, id, revision },
    );
  }

  private async assertBranch(tenantId: string, branchId: string) {
    const branch = await this.prisma.branch.findFirst({
      where: { tenantId, id: branchId },
      select: { id: true },
    });
    if (!branch) throw new NotFoundException('Filial nao encontrada');
  }
}

function ruleDto(
  row: RuleRow,
): Omit<SinapseQualityRuleDto, 'targetName' | 'targetMissing'> {
  return {
    id: row.id,
    targetType: row.targetType,
    targetId: row.targetId,
    packagingProfileId: row.packagingProfileId,
    maxMinutesAfterReady: row.maxMinutesAfterReady,
    tags: [...row.tags],
    isActive: row.isActive,
    revision: row.revision,
    updatedAt: row.updatedAt.toISOString(),
  };
}
