import { brandStillServesOrders } from './brand-open-orders';
import { Injectable, NotFoundException } from '@nestjs/common';
import { StorefrontSlugStatus } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';

export type ResolvedStore = {
  tenantId: string;
  branchId: string;
  /** A marca dona deste endereco; nulo ou ausente e a propria filial. */
  brandId?: string | null;
  /** Marca desligada que ainda tem pedido aberto: acompanha, nao vende. */
  brandClosed?: boolean;
  brandAccentColor?: string | null;
  name: string;
  slug: string;
  logoUrl: string | null;
  /**
   * IDENTIDADE QUE JA EXISTIA NO BANCO E MORRIA AQUI.
   *
   *  era resolvido e DESCARTADO: a tela de confirmacao formatava a
   * hora do pedido no fuso do APARELHO do cliente, entao quem pedia viajando
   * via um horario que nao existiu. Os outros tres nunca sairam da filial —
   * o endereco fisico com a retirada ligada por padrao ("Retirada no balcao"
   * sem nunca dizer QUAL balcao), o telefone com quatro frases mandando falar
   * com a loja sem dar como, e a capa/descricao sem as quais duas lojas
   * diferentes abrem com o mesmo cabecalho de texto.
   */
  addressLabel: string | null;
  contactPhone: string | null;
  coverUrl: string | null;
  description: string | null;
  timezone: string;
  currency: string;
  locale: string;
};

export type SlugResolution =
  | { kind: 'store'; store: ResolvedStore }
  /** Slug aposentado desta mesma filial: o link antigo continua valendo. */
  | { kind: 'moved'; slug: string };

/**
 * Traduz o slug da URL em (tenantId, branchId).
 *
 * É o ÚNICO arquivo do módulo autorizado a consultar sem tenant conhecido — por
 * definição ele consulta ANTES de saber qual é o tenant. O gate
 * `check:public-store-isolation` conhece essa exceção pelo nome do arquivo, e
 * não a estende para mais nenhum.
 *
 * Toda consulta aqui é `findUnique` sobre índice único, nunca `findFirst`.
 * `findFirst` com um `where` incompleto devolve "alguma linha que casa"; a
 * diferença entre as duas é a diferença entre entregar a loja certa e entregar
 * a loja de outro dono.
 */
@Injectable()
export class PublicStoreResolverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService = new TenantContextService(),
  ) {}

  async resolve(rawSlug: string): Promise<SlugResolution> {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'tenant-discovery',
        owner: 'PublicStoreResolverService.resolve',
        reason: 'Resolver slug público global antes de conhecer o tenant',
      },
      () => this.resolveWithinSystemScope(rawSlug),
    );
  }

  private async resolveWithinSystemScope(
    rawSlug: string,
  ): Promise<SlugResolution> {
    const slug = normalizeSlug(rawSlug);
    if (!slug) throw this.notFound();

    const record = await this.prisma.branchStorefrontSlug.findUnique({
      where: { slug },
      select: {
        tenantId: true,
        branchId: true,
        brandId: true,
        status: true,
        brand: {
          select: {
            name: true,
            logoUrl: true,
            coverUrl: true,
            description: true,
            accentColor: true,
            isActive: true,
          },
        },
      },
    });

    if (!record) throw this.notFound();
    // Marca desligada sai do ar, mas quem pediu acompanha por este endereco:
    // enquanto houver a quem responder, ele fica como loja pausada (`brandClosed`).
    const brandClosed = Boolean(record.brand && !record.brand.isActive);
    if (
      brandClosed &&
      !(await brandStillServesOrders(this.prisma, {
        tenantId: record.tenantId,
        branchId: record.branchId,
        brandId: record.brandId as string,
      }))
    ) {
      throw this.notFound();
    }

    if (record.status === StorefrontSlugStatus.RETIRED) {
      // O restaurante trocou de nome. Perder a base de clientes por causa
      // disso seria um bug de produto: todo link já impresso, já postado no
      // Instagram e já encaminhado no WhatsApp aponta para o slug antigo.
      // `findFirst` aqui é correto e determinístico, ao contrário da busca por
      // slug acima: o `where` está COMPLETO (tenant + filial + status) e o
      // índice parcial `BranchStorefrontSlug_active_branch_key` garante no
      // máximo uma linha ACTIVE por filial. Não dá para usar `findUnique`
      // porque o Prisma não modela índice parcial — declarar
      // `@@unique([tenantId, branchId, status])` no schema seria pior: impediria
      // a filial de ter mais de um slug aposentado, que é justamente o
      // histórico que precisamos guardar para sempre.
      const current = await this.prisma.branchStorefrontSlug.findFirst({
        where: {
          tenantId: record.tenantId,
          branchId: record.branchId,
          brandId: record.brandId,
          status: StorefrontSlugStatus.ACTIVE,
        },
        select: { slug: true },
      });
      if (!current) throw this.notFound();
      return { kind: 'moved', slug: current.slug };
    }

    const branch = await this.prisma.branch.findUnique({
      where: {
        tenantId_id: { tenantId: record.tenantId, id: record.branchId },
      },
      select: {
        id: true,
        tenantId: true,
        name: true,
        timezone: true,
        currency: true,
        locale: true,
        publicStoreLogoUrl: true,
        publicStoreCoverUrl: true,
        publicStoreDescription: true,
        addressLabel: true,
        publicStoreContactPhone: true,
        publicOrderingEnabled: true,
      },
    });

    // O DADO é o portão. Um slug pode existir e a loja estar despublicada; a
    // checagem vive aqui e não num decorator, para sobreviver a alguém
    // esquecer o decorator.
    if (!branch?.publicOrderingEnabled) throw this.notFound();

    return {
      kind: 'store',
      store: {
        tenantId: branch.tenantId,
        branchId: branch.id,
        brandId: record.brandId,
        ...(brandClosed ? { brandClosed: true } : {}),
        brandAccentColor: record.brand?.accentColor ?? null,
        name: record.brand?.name ?? branch.name,
        slug,
        logoUrl: record.brand
          ? record.brand.logoUrl
          : branch.publicStoreLogoUrl,
        coverUrl: record.brand
          ? record.brand.coverUrl
          : branch.publicStoreCoverUrl,
        description: record.brand
          ? record.brand.description
          : branch.publicStoreDescription,
        addressLabel: branch.addressLabel,
        contactPhone: branch.publicStoreContactPhone,
        timezone: branch.timezone,
        currency: branch.currency,
        locale: branch.locale,
      },
    };
  }

  /**
   * De quem é este slug, em toda a plataforma.
   *
   * É uma consulta DELIBERADAMENTE cross-tenant — é a pergunta "alguém já tomou
   * este endereço?", e restringi-la ao tenant que pergunta destruiria o
   * namespace global que impede um restaurante de reivindicar o slug que outro
   * aposentou.
   *
   * Mora aqui, e não na tela de administração, para que a única exceção de
   * escopo do módulo continue sendo um arquivo só. Devolve apenas o dono, nunca
   * o nome do restaurante: a tela de configuração não pode virar um diretório
   * de concorrentes.
   */
  async ownerOf(slug: string) {
    return this.tenantContext.runWithSystemScope(
      {
        name: 'tenant-discovery',
        owner: 'PublicStoreResolverService.resolve',
        reason: 'Validar dono global de slug antes de reservar namespace',
      },
      () =>
        this.prisma.branchStorefrontSlug.findUnique({
          where: { slug },
          select: {
            tenantId: true,
            branchId: true,
            brandId: true,
            status: true,
          },
        }),
    );
  }

  /**
   * Slug inexistente, slug de loja despublicada e slug aposentado sem sucessor
   * devolvem EXATAMENTE a mesma resposta.
   *
   * Distinguir os casos transformaria o endpoint num oráculo: daria para
   * varrer a plataforma inteira descobrindo quais restaurantes existem, quais
   * desligaram o link e quando. Um consumidor legítimo nunca precisa saber a
   * diferença — ele digitou o endereço errado de qualquer forma.
   */
  private notFound() {
    return new NotFoundException('Loja não encontrada');
  }
}

/**
 * Normaliza para a forma canônica ANTES de consultar. Sem isso, `Ze-Burger` e
 * `ze-burger` seriam endereços diferentes e um deles ficaria livre para outro
 * dono reivindicar.
 */
export function normalizeSlug(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const slug = value.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(slug) ? slug : null;
}
