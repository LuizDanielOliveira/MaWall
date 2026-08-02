import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { StorefrontSlugStatus } from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import {
  normalizeSlug,
  PublicStoreResolverService,
} from './public-store-resolver.service';

export type StorefrontConfig = {
  enabled: boolean;
  slug: string | null;
  retiredSlugs: string[];
  logoUrl: string | null;
  autoAccept: boolean;
  minOrderCents: number;
  prepMinutesMin: number;
  prepMinutesMax: number;
  notice: string | null;
};

/**
 * Administração do link público.
 *
 * Definir o endereço de uma loja é uma ação privilegiada e irreversível na
 * prática: o slug entra em cartão, em bio de Instagram e em conversa de
 * WhatsApp, e nunca mais é liberado para ninguém. Por isso tudo aqui é
 * auditado e exige `branch.manage`.
 */
@Injectable()
export class StorefrontAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly resolver: PublicStoreResolverService,
  ) {}

  async get(user: JwtPayload): Promise<StorefrontConfig> {
    const branchId = this.requireBranch(user);

    const branch = await this.prisma.branch.findFirst({
      where: { tenantId: user.tenantId, id: branchId },
      select: { publicOrderingEnabled: true, publicStoreLogoUrl: true },
    });
    if (!branch) throw new NotFoundException('Filial nao encontrada');

    const slugs = await this.prisma.branchStorefrontSlug.findMany({
      where: { tenantId: user.tenantId, branchId },
      select: { slug: true, status: true },
      orderBy: [{ createdAt: 'desc' }],
    });

    const settings = await this.prisma.branchSettings.findFirst({
      where: { tenantId: user.tenantId, branchId },
      select: {
        publicOrderAutoAccept: true,
        publicOrderMinTotalCents: true,
        publicStorePrepMinutesMin: true,
        publicStorePrepMinutesMax: true,
        publicStoreNotice: true,
      },
    });

    return {
      enabled: branch.publicOrderingEnabled,
      slug:
        slugs.find((item) => item.status === StorefrontSlugStatus.ACTIVE)
          ?.slug ?? null,
      retiredSlugs: slugs
        .filter((item) => item.status === StorefrontSlugStatus.RETIRED)
        .map((item) => item.slug),
      logoUrl: branch.publicStoreLogoUrl,
      autoAccept: settings?.publicOrderAutoAccept ?? false,
      minOrderCents: settings?.publicOrderMinTotalCents ?? 0,
      prepMinutesMin: settings?.publicStorePrepMinutesMin ?? 20,
      prepMinutesMax: settings?.publicStorePrepMinutesMax ?? 40,
      notice: settings?.publicStoreNotice ?? null,
    };
  }

  /**
   * Reivindica um endereço. O anterior é APOSENTADO, nunca apagado: enquanto a
   * linha existir, nenhum outro restaurante consegue reivindicá-lo, e o link
   * antigo continua redirecionando para o novo.
   */
  async claimSlug(user: JwtPayload, rawSlug: string) {
    const branchId = this.requireBranch(user);
    const slug = normalizeSlug(rawSlug);

    if (!slug) {
      throw new BadRequestException(
        'Use de 3 a 50 caracteres: letras minusculas, numeros e hifen',
      );
    }

    const reserved = await this.prisma.storefrontReservedSlug.findUnique({
      where: { slug },
      select: { slug: true },
    });
    if (reserved) {
      throw new ConflictException('Este endereco e reservado do sistema');
    }

    const current = await this.prisma.branchStorefrontSlug.findFirst({
      where: {
        tenantId: user.tenantId,
        branchId,
        status: StorefrontSlugStatus.ACTIVE,
      },
      select: { id: true, slug: true },
    });

    if (current?.slug === slug) return { slug };

    // A pergunta "alguém já tomou este endereço?" é global por natureza. Ela
    // mora no resolver, que é a única exceção de escopo sancionada do módulo.
    const owner = await this.resolver.ownerOf(slug);
    if (owner && owner.branchId !== branchId) {
      // Não diz de quem é. Um "já pertence ao Restaurante X" transformaria a
      // tela num diretório de concorrentes.
      throw new ConflictException('Este endereco ja esta em uso');
    }

    await this.prisma.$transaction(async (tx) => {
      if (current) {
        // Aposenta ANTES de criar: o índice parcial só admite um ACTIVE por
        // filial, então a ordem inversa colidiria com ela mesma.
        //
        // `updateMany` e não `update`: por chave primária o `where` não aceita
        // tenant, e uma escrita sem escopo neste módulo é justamente o que o
        // gate proíbe. Com `updateMany` o escopo entra no filtro de verdade.
        await tx.branchStorefrontSlug.updateMany({
          where: { tenantId: user.tenantId, branchId, id: current.id },
          data: {
            status: StorefrontSlugStatus.RETIRED,
            retiredAt: new Date(),
          },
        });
      }

      const reclaimable = owner?.branchId === branchId;
      if (reclaimable) {
        await tx.branchStorefrontSlug.updateMany({
          where: { tenantId: user.tenantId, branchId, slug },
          data: { status: StorefrontSlugStatus.ACTIVE, retiredAt: null },
        });
      } else {
        await tx.branchStorefrontSlug.create({
          data: {
            slug,
            tenantId: user.tenantId,
            branchId,
            createdBy: user.sub,
          },
        });
      }
    });

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.slug_changed',
      entity: 'BranchStorefrontSlug',
      entityId: slug,
      before: current ? { slug: current.slug } : undefined,
      after: { slug },
    });

    return { slug };
  }

  async update(
    user: JwtPayload,
    input: {
      enabled?: boolean;
      autoAccept?: boolean;
      minOrderCents?: number;
      prepMinutesMin?: number;
      prepMinutesMax?: number;
      notice?: string | null;
      logoUrl?: string | null;
    },
  ) {
    const branchId = this.requireBranch(user);

    if (input.enabled === true) {
      // Publicar sem endereço deixaria a loja num estado que não existe: ligada
      // e inalcançável.
      const active = await this.prisma.branchStorefrontSlug.count({
        where: {
          tenantId: user.tenantId,
          branchId,
          status: StorefrontSlugStatus.ACTIVE,
        },
      });
      if (active === 0) {
        throw new BadRequestException(
          'Defina o endereco do link antes de publicar',
        );
      }
    }

    if (input.autoAccept === true) {
      // Autoaceite + entrega é a única combinação em que um trote anônimo
      // despacha comida E entregador sem nenhum humano no caminho. Na retirada
      // o pior caso é comida parada no balcão; na entrega, alguém sai de moto
      // para um endereço onde não tem ninguém.
      const settings = await this.prisma.branchSettings.findFirst({
        where: { tenantId: user.tenantId, branchId },
        select: { publicOrderAcceptsDelivery: true },
      });
      if (settings?.publicOrderAcceptsDelivery) {
        throw new BadRequestException(
          'Aceite automatico nao pode ser ligado junto com entrega: desligue a entrega ou mantenha a conferencia humana',
        );
      }
    }

    if (
      input.prepMinutesMin !== undefined &&
      input.prepMinutesMax !== undefined &&
      input.prepMinutesMin > input.prepMinutesMax
    ) {
      throw new BadRequestException(
        'O tempo minimo nao pode ser maior que o maximo',
      );
    }

    if (input.enabled !== undefined || input.logoUrl !== undefined) {
      await this.prisma.branch.updateMany({
        where: { tenantId: user.tenantId, id: branchId },
        data: {
          ...(input.enabled !== undefined
            ? { publicOrderingEnabled: input.enabled }
            : {}),
          ...(input.logoUrl !== undefined
            ? { publicStoreLogoUrl: input.logoUrl }
            : {}),
        },
      });
    }

    const settingsPatch = {
      ...(input.autoAccept !== undefined
        ? { publicOrderAutoAccept: input.autoAccept }
        : {}),
      ...(input.minOrderCents !== undefined
        ? { publicOrderMinTotalCents: input.minOrderCents }
        : {}),
      ...(input.prepMinutesMin !== undefined
        ? { publicStorePrepMinutesMin: input.prepMinutesMin }
        : {}),
      ...(input.prepMinutesMax !== undefined
        ? { publicStorePrepMinutesMax: input.prepMinutesMax }
        : {}),
      ...(input.notice !== undefined
        ? { publicStoreNotice: input.notice }
        : {}),
    };

    if (Object.keys(settingsPatch).length > 0) {
      await this.prisma.branchSettings.updateMany({
        where: { tenantId: user.tenantId, branchId },
        data: settingsPatch,
      });
    }

    await this.audit.create({
      tenantId: user.tenantId,
      branchId,
      userId: user.sub,
      action: 'storefront.updated',
      entity: 'Branch',
      entityId: branchId,
      after: input,
    });

    return this.get(user);
  }

  private requireBranch(user: JwtPayload) {
    if (!user.branchId) throw new BadRequestException('Selecione uma filial');
    return user.branchId;
  }
}
