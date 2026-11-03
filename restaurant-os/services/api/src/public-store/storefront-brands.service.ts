import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  OrderStatus,
  Prisma,
  PublicOrderTicketStatus,
  StorefrontSlugStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import type {
  CreateStorefrontBrandDto,
  UpdateStorefrontBrandDto,
} from './dto/storefront-brand.dto';
import { StorefrontAdminService } from './storefront-admin.service';
import { normalizeImageUrlInput } from './storefront-image-url';

const MAX_BRANDS_PER_BRANCH = 10;

const BRAND_FIELDS = {
  id: true,
  name: true,
  logoUrl: true,
  coverUrl: true,
  description: true,
  accentColor: true,
  isActive: true,
  createdAt: true,
} as const;

/**
 * As marcas da filial, lado do dono: varias lojas para o cliente, uma operacao
 * por dentro. O endereco de cada marca mora em `BranchStorefrontSlug`, no mesmo
 * namespace global das filiais, e passa pela mesma reivindicacao.
 */
@Injectable()
export class StorefrontBrandsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly storefront: StorefrontAdminService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  async list(user: JwtPayload) {
    const branchId = this.requireBranch(user);
    const [brands, slugs, categories] = await Promise.all([
      this.prisma.brand.findMany({
        where: { tenantId: user.tenantId, branchId },
        select: BRAND_FIELDS,
        orderBy: [{ createdAt: 'asc' }],
      }),
      this.prisma.branchStorefrontSlug.findMany({
        where: {
          tenantId: user.tenantId,
          branchId,
          brandId: { not: null },
          status: StorefrontSlugStatus.ACTIVE,
        },
        select: { brandId: true, slug: true },
      }),
      this.prisma.categoryBrand.groupBy({
        by: ['brandId'],
        where: { tenantId: user.tenantId, branchId },
        _count: { _all: true },
      }),
    ]);
    const slugOf = new Map(slugs.map((row) => [row.brandId, row.slug]));
    const countOf = new Map(
      categories.map((row) => [row.brandId, row._count._all]),
    );
    return brands.map((brand) => ({
      ...brand,
      slug: slugOf.get(brand.id) ?? null,
      categoryCount: countOf.get(brand.id) ?? 0,
    }));
  }

  async create(user: JwtPayload, dto: CreateStorefrontBrandDto) {
    const branchId = this.requireBranch(user);
    const scope = { tenantId: user.tenantId, branchId };
    const name = dto.name.trim();

    const existing = await this.prisma.brand.count({
      where: { tenantId: user.tenantId, branchId },
    });
    if (existing >= MAX_BRANDS_PER_BRANCH) {
      throw new BadRequestException(
        `Esta filial aceita ate ${MAX_BRANDS_PER_BRANCH} marcas.`,
      );
    }
    await this.assertNameFree(scope, name);
    const categoryIds = await this.menuOf(scope, dto);

    const created = await this.prisma.brand
      .create({
        data: {
          tenantId: user.tenantId,
          branchId,
          name,
          logoUrl: this.image(dto.logoUrl, 'O logo da marca'),
          coverUrl: this.image(dto.coverUrl, 'A capa da marca'),
          description: dto.description?.trim() || null,
          accentColor: dto.accentColor ?? null,
        },
        select: BRAND_FIELDS,
      })
      .catch((error: unknown) => {
        throw nameTaken(error);
      });

    // Endereco recusado nao pode deixar uma marca sem loja para tras.
    let slug: string | null = null;
    try {
      if (categoryIds.length > 0) {
        await this.prisma.categoryBrand.createMany({
          data: categoryIds.map((categoryId) => ({
            tenantId: user.tenantId,
            branchId,
            categoryId,
            brandId: created.id,
          })),
        });
      }
      if (dto.slug) {
        ({ slug } = await this.storefront.claimSlug(
          user,
          dto.slug,
          created.id,
        ));
      }
    } catch (error) {
      // Dentro da transacao do kernel uma falha de banco ja a abortou: este
      // desfazer tambem falharia e esconderia o motivo verdadeiro.
      await this.prisma.brand
        .deleteMany({
          where: { tenantId: user.tenantId, branchId, id: created.id },
        })
        .catch(() => undefined);
      throw error;
    }

    // Produto sem categoria nao entra em loja de marca: a tela avisa quantos.
    const productsWithoutCategory =
      dto.menuMode === 'ALL'
        ? await this.prisma.product.count({
            where: {
              tenantId: user.tenantId,
              branchId,
              categoryId: null,
              isActive: true,
            },
          })
        : 0;

    await this.audit.create({
      ...scope,
      userId: user.sub,
      action: 'storefront.brand_created',
      entity: 'Brand',
      entityId: created.id,
      after: {
        ...brandAudit(created),
        slug,
        categoryCount: categoryIds.length,
      },
    });
    return {
      ...created,
      slug,
      categoryCount: categoryIds.length,
      productsWithoutCategory,
    };
  }

  async update(user: JwtPayload, id: string, dto: UpdateStorefrontBrandDto) {
    const branchId = this.requireBranch(user);
    const scope = { tenantId: user.tenantId, branchId };
    const current = await this.prisma.brand.findFirst({
      where: { tenantId: user.tenantId, branchId, id },
      select: BRAND_FIELDS,
    });
    if (!current) throw new NotFoundException('Marca nao encontrada');

    const name = dto.name?.trim();
    if (name && name.toLowerCase() !== current.name.toLowerCase()) {
      await this.assertNameFree(scope, name, id);
    }
    if (dto.isActive === false && current.isActive) {
      await this.assertNoOpenOrders(scope, id);
    }

    await this.prisma.brand
      .updateMany({
        where: { tenantId: user.tenantId, branchId, id },
        data: {
          ...(name === undefined ? {} : { name }),
          ...(dto.logoUrl === undefined
            ? {}
            : { logoUrl: this.image(dto.logoUrl, 'O logo da marca') }),
          ...(dto.coverUrl === undefined
            ? {}
            : { coverUrl: this.image(dto.coverUrl, 'A capa da marca') }),
          ...(dto.description === undefined
            ? {}
            : { description: dto.description?.trim() || null }),
          ...(dto.accentColor === undefined
            ? {}
            : { accentColor: dto.accentColor }),
          ...(dto.isActive === undefined ? {} : { isActive: dto.isActive }),
        },
      })
      .catch((error: unknown) => {
        throw nameTaken(error);
      });

    if (dto.slug !== undefined) {
      await this.storefront.claimSlug(user, dto.slug, id);
    }

    const brands = await this.list(user);
    const updated = brands.find((brand) => brand.id === id)!;
    await this.audit.create({
      ...scope,
      userId: user.sub,
      action: 'storefront.brand_updated',
      entity: 'Brand',
      entityId: id,
      before: brandAudit(current),
      after: { ...brandAudit(updated), slug: updated.slug },
    });
    return updated;
  }

  /**
   * Quem pediu acompanha pelo endereco da marca. Desligar com pedido aberto
   * tiraria a pagina dele do ar: para parar de vender existe "Pausar pedidos".
   */
  private async assertNoOpenOrders(
    scope: { tenantId: string; branchId: string },
    brandId: string,
  ) {
    const [tickets, orders] = await Promise.all([
      this.prisma.publicOrderTicket.count({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          brandId,
          status: PublicOrderTicketStatus.PENDING_REVIEW,
        },
      }),
      this.prisma.order.count({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          brandId,
          status: {
            in: [
              OrderStatus.SENT,
              OrderStatus.IN_PREPARATION,
              OrderStatus.PARTIALLY_READY,
              OrderStatus.READY,
            ],
          },
        },
      }),
    ]);
    const open = tickets + orders;
    if (open > 0) {
      throw new ConflictException({
        code: 'BRAND_HAS_OPEN_ORDERS',
        message: `Esta marca tem ${open === 1 ? '1 pedido aberto' : `${open} pedidos abertos`}. Pause os pedidos e tire do ar quando terminarem.`,
        open,
      });
    }
  }

  /** Categoria de outra filial e recusa legivel, antes de criar qualquer coisa. */
  private async menuOf(
    scope: { tenantId: string; branchId: string },
    dto: CreateStorefrontBrandDto,
  ) {
    if (dto.menuMode === 'ALL') {
      const all = await this.prisma.category.findMany({
        where: { tenantId: scope.tenantId, branchId: scope.branchId },
        select: { id: true },
      });
      return all.map((category) => category.id);
    }
    if (dto.menuMode !== 'SOME' || !dto.categoryIds?.length) return [];
    const found = await this.prisma.category.count({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        id: { in: dto.categoryIds },
      },
    });
    if (found !== dto.categoryIds.length) {
      throw new BadRequestException('Categoria nao encontrada');
    }
    return dto.categoryIds;
  }

  private async assertNameFree(
    scope: { tenantId: string; branchId: string },
    name: string,
    exceptId?: string,
  ) {
    const duplicate = await this.prisma.brand.findFirst({
      where: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        name: { equals: name, mode: 'insensitive' },
        ...(exceptId ? { NOT: { id: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (duplicate) {
      throw new ConflictException('Ja existe uma marca com esse nome');
    }
  }

  private image(value: string | null | undefined, label: string) {
    return (
      normalizeImageUrlInput(
        value,
        label,
        this.config?.get<string>('MEDIA_PUBLIC_BASE_URL'),
      ) ?? null
    );
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId) {
      throw new BadRequestException('Usuario sem filial ativa');
    }
    return user.branchId;
  }
}

/** Nome repetido em duas abas chega como erro de banco: vira a mesma frase. */
function nameTaken(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
    ? new ConflictException('Ja existe uma marca com esse nome')
    : error;
}

function brandAudit(brand: {
  name: string;
  isActive: boolean;
  logoUrl: string | null;
  coverUrl: string | null;
  description: string | null;
  accentColor: string | null;
}) {
  return {
    name: brand.name,
    isActive: brand.isActive,
    logoUrl: brand.logoUrl,
    coverUrl: brand.coverUrl,
    description: brand.description,
    accentColor: brand.accentColor,
  };
}
