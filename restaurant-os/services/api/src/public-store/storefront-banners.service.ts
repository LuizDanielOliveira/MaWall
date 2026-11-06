import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import type {
  CreateStorefrontBannerDto,
  UpdateStorefrontBannerDto,
} from './dto/storefront-vitrine-item.dto';
import { normalizeImageUrlInput } from './storefront-image-url';
import {
  BANNER_TARGET_KINDS,
  MAX_BANNERS_PER_BRANCH,
} from './storefront-vitrine';
import {
  assertVitrineArt,
  assertVitrineBrand,
  assertVitrineEmoji,
  normalizeVitrineText,
  parseVitrineWindow,
  keepsSavedTarget,
  resolveVitrineTarget,
} from './storefront-vitrine-admin';

/** As colunas que a tela do dono le. Uma lista so, usada em toda consulta. */
const BANNER_FIELDS = {
  id: true,
  brandId: true,
  eyebrow: true,
  title: true,
  subtitle: true,
  imageUrl: true,
  focalX: true,
  focalY: true,
  gradientKey: true,
  emoji: true,
  targetKind: true,
  targetRef: true,
  active: true,
  startsAt: true,
  endsAt: true,
  sortOrder: true,
  createdAt: true,
  updatedAt: true,
} as const;

/**
 * OS BANNERS DA VITRINE (Loja App v5, §2.3) — lado do dono.
 *
 * Ate 6 por filial, com imagem OU gradiente+emoji, um destino fechado (nunca
 * URL — D27) e uma janela opcional. Toda mutacao e AUDITADA e exige
 * `Idempotency-Key` (o controller inteiro esta sob
 * `@RequireTransactionalMutations`): um duplo clique no formulario nao pode
 * virar dois banners iguais no carrossel.
 *
 * Nenhuma escrita usa `update` por chave primaria: `updateMany`/`deleteMany`
 * com tenant e filial no filtro, pela razao escrita em `claimSlug` — por `id`
 * o `where` nao aceita tenant, e escrita sem escopo e o que o gate proibe.
 */
@Injectable()
export class StorefrontBannersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  async list(user: JwtPayload) {
    const branchId = this.requireBranch(user);
    return this.prisma.storefrontBanner.findMany({
      where: { tenantId: user.tenantId, branchId },
      select: BANNER_FIELDS,
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async create(user: JwtPayload, dto: CreateStorefrontBannerDto) {
    const branchId = this.requireBranch(user);
    const scope = { tenantId: user.tenantId, branchId };

    await assertVitrineBrand(this.prisma, scope, dto.brandId);

    // O teto e por loja: uma marca lotada nao tira o espaco da outra.
    const existing = await this.prisma.storefrontBanner.count({
      where: {
        tenantId: user.tenantId,
        branchId,
        brandId: dto.brandId ?? null,
      },
    });
    if (existing >= MAX_BANNERS_PER_BRANCH) {
      throw new BadRequestException(
        `A vitrine aceita ate ${MAX_BANNERS_PER_BRANCH} banners. Apague um antes de criar outro.`,
      );
    }

    const imageUrl =
      normalizeImageUrlInput(
        dto.imageUrl,
        'A imagem do banner',
        this.config?.get<string>('MEDIA_PUBLIC_BASE_URL'),
      ) ?? null;
    const gradientKey = dto.gradientKey ?? null;
    const emoji = normalizeVitrineText(dto.emoji) ?? null;
    assertVitrineArt({ imageUrl, gradientKey, emoji });
    assertVitrineEmoji(emoji);

    const targetKind = dto.targetKind ?? 'NONE';
    const targetRef = await resolveVitrineTarget(this.prisma, scope, {
      targetKind,
      targetRef: dto.targetRef ?? null,
      allowed: BANNER_TARGET_KINDS,
      brandId: dto.brandId ?? null,
    });
    const window = parseVitrineWindow({
      startsAt: dto.startsAt,
      endsAt: dto.endsAt,
      currentStartsAt: null,
      currentEndsAt: null,
    });

    // Novo entra no FIM por padrao: `sortOrder` ausente vira "depois do maior".
    const last = await this.prisma.storefrontBanner.findFirst({
      where: { tenantId: user.tenantId, branchId },
      select: { sortOrder: true },
      orderBy: { sortOrder: 'desc' },
    });

    const created = await this.prisma.storefrontBanner.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        brandId: dto.brandId ?? null,
        eyebrow: normalizeVitrineText(dto.eyebrow) ?? null,
        title: dto.title.trim(),
        subtitle: normalizeVitrineText(dto.subtitle) ?? null,
        imageUrl,
        focalX: imageUrl ? (dto.focalX ?? 0.5) : null,
        focalY: imageUrl ? (dto.focalY ?? 0.5) : null,
        gradientKey,
        emoji,
        targetKind,
        targetRef,
        active: dto.active ?? true,
        startsAt: window.startsAt,
        endsAt: window.endsAt,
        sortOrder: dto.sortOrder ?? (last ? last.sortOrder + 1 : 0),
      },
      select: BANNER_FIELDS,
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.banner_created',
      entity: 'StorefrontBanner',
      entityId: created.id,
      after: auditShape(created),
    });
    return created;
  }

  async update(user: JwtPayload, id: string, dto: UpdateStorefrontBannerDto) {
    const branchId = this.requireBranch(user);
    const scope = { tenantId: user.tenantId, branchId };
    const current = await this.require(user, branchId, id);

    // O ESTADO FINAL e o que se valida: o que ja esta gravado, mais o que o
    // corpo muda. Um DTO so enxerga o corpo.
    const imageUrl =
      dto.imageUrl === undefined
        ? current.imageUrl
        : (normalizeImageUrlInput(
            dto.imageUrl,
            'A imagem do banner',
            this.config?.get<string>('MEDIA_PUBLIC_BASE_URL'),
          ) ?? null);
    const gradientKey =
      dto.gradientKey === undefined ? current.gradientKey : dto.gradientKey;
    const emoji =
      dto.emoji === undefined
        ? current.emoji
        : (normalizeVitrineText(dto.emoji) ?? null);
    assertVitrineArt({ imageUrl, gradientKey, emoji });
    assertVitrineEmoji(emoji);

    await assertVitrineBrand(this.prisma, scope, dto.brandId);
    if (
      dto.brandId !== undefined &&
      (dto.brandId ?? null) !== current.brandId
    ) {
      const there = await this.prisma.storefrontBanner.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          brandId: dto.brandId ?? null,
        },
      });
      if (there >= MAX_BANNERS_PER_BRANCH) {
        throw new BadRequestException(
          `A vitrine aceita ate ${MAX_BANNERS_PER_BRANCH} banners. Apague um antes de mover outro.`,
        );
      }
    }

    const targetKind = dto.targetKind ?? current.targetKind;
    const targetRefInput =
      dto.targetRef === undefined
        ? // Trocar o TIPO sem trocar a referencia nao pode herdar a antiga:
          // o id de um produto nao e o id de uma categoria.
          dto.targetKind !== undefined && dto.targetKind !== current.targetKind
          ? null
          : current.targetRef
        : dto.targetRef;
    const brandId =
      dto.brandId === undefined ? current.brandId : (dto.brandId ?? null);
    const targetRef = keepsSavedTarget({
      finalActive: dto.active ?? current.active,
      current,
      next: { targetKind, targetRef: targetRefInput, brandId },
    })
      ? current.targetRef
      : await resolveVitrineTarget(this.prisma, scope, {
          targetKind,
          targetRef: targetRefInput,
          allowed: BANNER_TARGET_KINDS,
          brandId,
        });
    const window = parseVitrineWindow({
      startsAt: dto.startsAt,
      endsAt: dto.endsAt,
      currentStartsAt: current.startsAt,
      currentEndsAt: current.endsAt,
    });

    await this.prisma.storefrontBanner.updateMany({
      where: { tenantId: user.tenantId, branchId, id },
      data: {
        ...(dto.brandId === undefined ? {} : { brandId: dto.brandId }),
        ...(dto.eyebrow !== undefined
          ? { eyebrow: normalizeVitrineText(dto.eyebrow) ?? null }
          : {}),
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.subtitle !== undefined
          ? { subtitle: normalizeVitrineText(dto.subtitle) ?? null }
          : {}),
        imageUrl,
        // Foco so faz sentido com imagem; sem ela os dois voltam a `null`.
        focalX: imageUrl ? (dto.focalX ?? current.focalX ?? 0.5) : null,
        focalY: imageUrl ? (dto.focalY ?? current.focalY ?? 0.5) : null,
        gradientKey,
        emoji,
        targetKind,
        targetRef,
        ...(dto.active !== undefined ? { active: dto.active } : {}),
        startsAt: window.startsAt,
        endsAt: window.endsAt,
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
      },
    });

    const updated = await this.require(user, branchId, id);
    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.banner_updated',
      entity: 'StorefrontBanner',
      entityId: id,
      before: auditShape(current),
      after: auditShape(updated),
    });
    return updated;
  }

  async remove(user: JwtPayload, id: string) {
    const branchId = this.requireBranch(user);
    const current = await this.require(user, branchId, id);

    await this.prisma.storefrontBanner.deleteMany({
      where: { tenantId: user.tenantId, branchId, id },
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.banner_deleted',
      entity: 'StorefrontBanner',
      entityId: id,
      before: auditShape(current),
    });
    return { id };
  }

  /**
   * A ORDEM INTEIRA numa transacao. A lista precisa ser EXATAMENTE o conjunto
   * de banners da filial — faltando ou sobrando, recusa: meia lista renumerada
   * no ar e um carrossel que embaralha sozinho.
   */
  async reorder(user: JwtPayload, ids: string[]) {
    const branchId = this.requireBranch(user);
    const rows = await this.prisma.storefrontBanner.findMany({
      where: { tenantId: user.tenantId, branchId },
      select: { id: true },
    });
    const known = new Set(rows.map((row) => row.id));
    const unique = new Set(ids);
    if (
      unique.size !== ids.length ||
      unique.size !== known.size ||
      ids.some((id) => !known.has(id))
    ) {
      throw new BadRequestException(
        'A nova ordem precisa listar exatamente os banners desta filial, cada um uma vez',
      );
    }

    await this.prisma.$transaction(
      ids.map((id, index) =>
        this.prisma.storefrontBanner.updateMany({
          where: { tenantId: user.tenantId, branchId, id },
          data: { sortOrder: index },
        }),
      ),
    );

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.banners_reordered',
      entity: 'StorefrontBanner',
      entityId: branchId,
      after: { ids },
    });
    return this.list(user);
  }

  /** O banner desta filial, ou 404 — nunca "existe, mas nao e seu". */
  private async require(user: JwtPayload, branchId: string, id: string) {
    const banner = await this.prisma.storefrontBanner.findFirst({
      where: { tenantId: user.tenantId, branchId, id },
      select: BANNER_FIELDS,
    });
    if (!banner) throw new NotFoundException('Banner nao encontrado');
    return banner;
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId) throw new BadRequestException('Selecione uma filial');
    return user.branchId;
  }
}

/** O retrato da trilha: o que MUDOU no destaque, sem carimbos de tempo. */
function auditShape(row: {
  brandId: string | null;
  eyebrow: string | null;
  title: string;
  subtitle: string | null;
  imageUrl: string | null;
  gradientKey: string | null;
  emoji: string | null;
  targetKind: string;
  targetRef: string | null;
  active: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  sortOrder: number;
}) {
  return {
    brandId: row.brandId,
    eyebrow: row.eyebrow,
    title: row.title,
    subtitle: row.subtitle,
    imageUrl: row.imageUrl,
    gradientKey: row.gradientKey,
    emoji: row.emoji,
    targetKind: row.targetKind,
    targetRef: row.targetRef,
    active: row.active,
    startsAt: row.startsAt?.toISOString() ?? null,
    endsAt: row.endsAt?.toISOString() ?? null,
    sortOrder: row.sortOrder,
  };
}
