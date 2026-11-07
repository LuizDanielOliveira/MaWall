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
  CreateStorefrontStoryDto,
  UpdateStorefrontStoryDto,
} from './dto/storefront-vitrine-item.dto';
import { normalizeImageUrlInput } from './storefront-image-url';
import {
  MAX_STORIES_PER_BRANCH,
  STORY_TARGET_KINDS,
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

const STORY_FIELDS = {
  id: true,
  brandId: true,
  label: true,
  imageUrl: true,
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
 * OS STORIES DA VITRINE (Loja App v5, §2.4) — os circulos abaixo do cabecalho,
 * ate 8 por filial, cada um levando a um produto ou a uma categoria (destino
 * OBRIGATORIO: um story que nao leva a lugar nenhum e um botao morto).
 *
 * Mesmas regras de posse, auditoria e idempotencia de `StorefrontBannersService`
 * — ver o cabecalho de la. Dois servicos e nao um generico porque as duas
 * tabelas tem colunas e destinos diferentes, e um "item de vitrine" abstrato
 * obrigaria cada regra a perguntar "sou banner ou story?" em toda linha.
 */
@Injectable()
export class StorefrontStoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  async list(user: JwtPayload) {
    const branchId = this.requireBranch(user);
    return this.prisma.storefrontStory.findMany({
      where: { tenantId: user.tenantId, branchId },
      select: STORY_FIELDS,
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });
  }

  async create(user: JwtPayload, dto: CreateStorefrontStoryDto) {
    const branchId = this.requireBranch(user);
    const scope = { tenantId: user.tenantId, branchId };

    await assertVitrineBrand(this.prisma, scope, dto.brandId);

    // O teto e por loja: uma marca lotada nao tira o espaco da outra.
    const existing = await this.prisma.storefrontStory.count({
      where: {
        tenantId: user.tenantId,
        branchId,
        brandId: dto.brandId ?? null,
      },
    });
    if (existing >= MAX_STORIES_PER_BRANCH) {
      throw new BadRequestException(
        `A vitrine aceita ate ${MAX_STORIES_PER_BRANCH} stories. Apague um antes de criar outro.`,
      );
    }

    const imageUrl =
      normalizeImageUrlInput(
        dto.imageUrl,
        'A imagem do story',
        this.config?.get<string>('MEDIA_PUBLIC_BASE_URL'),
      ) ?? null;
    const gradientKey = dto.gradientKey ?? null;
    const emoji = normalizeVitrineText(dto.emoji) ?? null;
    assertVitrineArt({ imageUrl, gradientKey, emoji });
    assertVitrineEmoji(emoji);

    const targetRef = await resolveVitrineTarget(this.prisma, scope, {
      targetKind: dto.targetKind,
      targetRef: dto.targetRef,
      allowed: STORY_TARGET_KINDS,
      brandId: dto.brandId ?? null,
    });
    const window = parseVitrineWindow({
      startsAt: dto.startsAt,
      endsAt: dto.endsAt,
      currentStartsAt: null,
      currentEndsAt: null,
    });

    const last = await this.prisma.storefrontStory.findFirst({
      where: { tenantId: user.tenantId, branchId },
      select: { sortOrder: true },
      orderBy: { sortOrder: 'desc' },
    });

    const created = await this.prisma.storefrontStory.create({
      data: {
        tenantId: user.tenantId,
        branchId,
        brandId: dto.brandId ?? null,
        label: dto.label.trim(),
        imageUrl,
        gradientKey,
        emoji,
        targetKind: dto.targetKind,
        // O destino e obrigatorio no story (CHECK `targetRef <> ''`), e
        // `resolveVitrineTarget` so devolve `null` para BUILDER/NONE, que nao
        // sao destinos de story — o `??` e a rede de tipo, nao um caminho real.
        targetRef: targetRef ?? dto.targetRef.trim(),
        active: dto.active ?? true,
        startsAt: window.startsAt,
        endsAt: window.endsAt,
        sortOrder: dto.sortOrder ?? (last ? last.sortOrder + 1 : 0),
      },
      select: STORY_FIELDS,
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.story_created',
      entity: 'StorefrontStory',
      entityId: created.id,
      after: auditShape(created),
    });
    return created;
  }

  async update(user: JwtPayload, id: string, dto: UpdateStorefrontStoryDto) {
    const branchId = this.requireBranch(user);
    const scope = { tenantId: user.tenantId, branchId };
    const current = await this.require(user, branchId, id);

    const imageUrl =
      dto.imageUrl === undefined
        ? current.imageUrl
        : (normalizeImageUrlInput(
            dto.imageUrl,
            'A imagem do story',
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
      const there = await this.prisma.storefrontStory.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          brandId: dto.brandId ?? null,
        },
      });
      if (there >= MAX_STORIES_PER_BRANCH) {
        throw new BadRequestException(
          `A vitrine aceita ate ${MAX_STORIES_PER_BRANCH} stories. Apague um antes de mover outro.`,
        );
      }
    }

    const targetKind = dto.targetKind ?? current.targetKind;
    const targetRefInput =
      dto.targetRef === undefined
        ? dto.targetKind !== undefined && dto.targetKind !== current.targetKind
          ? null
          : current.targetRef
        : dto.targetRef;
    const brandId =
      dto.brandId === undefined ? current.brandId : (dto.brandId ?? null);
    // Pausar com o mesmo destino e a mesma loja nao reconfere o alvo.
    const targetRef = keepsSavedTarget({
      finalActive: dto.active ?? current.active,
      current,
      next: { targetKind, targetRef: targetRefInput, brandId },
    })
      ? current.targetRef
      : await resolveVitrineTarget(this.prisma, scope, {
          targetKind,
          targetRef: targetRefInput,
          allowed: STORY_TARGET_KINDS,
          brandId,
        });
    const window = parseVitrineWindow({
      startsAt: dto.startsAt,
      endsAt: dto.endsAt,
      currentStartsAt: current.startsAt,
      currentEndsAt: current.endsAt,
    });

    await this.prisma.storefrontStory.updateMany({
      where: { tenantId: user.tenantId, branchId, id },
      data: {
        ...(dto.brandId === undefined ? {} : { brandId: dto.brandId }),
        ...(dto.label !== undefined ? { label: dto.label.trim() } : {}),
        imageUrl,
        gradientKey,
        emoji,
        targetKind,
        targetRef: targetRef ?? current.targetRef,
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
      action: 'storefront.story_updated',
      entity: 'StorefrontStory',
      entityId: id,
      before: auditShape(current),
      after: auditShape(updated),
    });
    return updated;
  }

  async remove(user: JwtPayload, id: string) {
    const branchId = this.requireBranch(user);
    const current = await this.require(user, branchId, id);

    await this.prisma.storefrontStory.deleteMany({
      where: { tenantId: user.tenantId, branchId, id },
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.story_deleted',
      entity: 'StorefrontStory',
      entityId: id,
      before: auditShape(current),
    });
    return { id };
  }

  /** Ver `StorefrontBannersService.reorder` — a mesma regra do conjunto exato. */
  async reorder(user: JwtPayload, ids: string[]) {
    const branchId = this.requireBranch(user);
    const rows = await this.prisma.storefrontStory.findMany({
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
        'A nova ordem precisa listar exatamente os stories desta filial, cada um uma vez',
      );
    }

    await this.prisma.$transaction(
      ids.map((id, index) =>
        this.prisma.storefrontStory.updateMany({
          where: { tenantId: user.tenantId, branchId, id },
          data: { sortOrder: index },
        }),
      ),
    );

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.stories_reordered',
      entity: 'StorefrontStory',
      entityId: branchId,
      after: { ids },
    });
    return this.list(user);
  }

  private async require(user: JwtPayload, branchId: string, id: string) {
    const story = await this.prisma.storefrontStory.findFirst({
      where: { tenantId: user.tenantId, branchId, id },
      select: STORY_FIELDS,
    });
    if (!story) throw new NotFoundException('Story nao encontrado');
    return story;
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId) throw new BadRequestException('Selecione uma filial');
    return user.branchId;
  }
}

function auditShape(row: {
  brandId: string | null;
  label: string;
  imageUrl: string | null;
  gradientKey: string | null;
  emoji: string | null;
  targetKind: string;
  targetRef: string;
  active: boolean;
  startsAt: Date | null;
  endsAt: Date | null;
  sortOrder: number;
}) {
  return {
    brandId: row.brandId,
    label: row.label,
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
