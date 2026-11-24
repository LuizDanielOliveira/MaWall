import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import {
  IntegrationConnectionStatus,
  OrderStatus,
  type Prisma,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { CHANNEL_LEFT_KITCHEN_STATUSES } from '../integrations/channel-left-kitchen';
import {
  ChannelMerchantService,
  type MerchantInterruptionsResult,
  type MerchantStatusResult,
} from '../integrations/channel-merchant.service';
import {
  channelSyncIntervalSeconds,
  eventDeliveryMode,
  webhookFallbackIntervalSeconds,
} from '../integrations/channel-polling-cadence';
import {
  ifoodGrantBand,
  ifoodGrantDaysLeft,
} from '../integrations/ifood-production-grant-expiry';
import type {
  StoresOverviewQueryDto,
  StoresPauseDto,
  StoresSummaryQueryDto,
} from './dto/stores.dto';
import {
  StorefrontBrandsService,
  type BrandPartnerStoreResult,
} from './storefront-brands.service';

/** Pedidos nao cancelados contam no dia; `CAN` e `CANCELLED` sao os dois jeitos de o vinculo dizer isso. */
const CANCELLED_STATUSES = ['CANCELLED', 'CAN'];
/** Piso do silencio que derruba "recebendo"; o teto segue a cadencia configurada (2x o intervalo). */
const RECEIVING_MIN_SILENCE_MS = 3 * 60_000;
/** Avaliacao sem resposta deixa de cobrar depois disto: a janela de resposta do parceiro. */
const REVIEW_WINDOW_DAYS = 30;
/** Retido (vinculo sem pedido) so cobra enquanto e recente: o espelho antigo nao vai progredir. */
const HELD_WINDOW_MS = 48 * 60 * 60_000;
const DAY_MS = 86_400_000;
/** Lojas que podem estar vendendo: so para elas vale a pena perguntar ao parceiro. */
const LIVE_STATUSES: IntegrationConnectionStatus[] = [
  IntegrationConnectionStatus.ACTIVE,
  IntegrationConnectionStatus.DEGRADED,
];

type Scope = { tenantId: string; branchId: string };

export type StorePartnerState = {
  state: 'OPEN' | 'CLOSED' | 'PAUSED' | 'UNKNOWN';
  pausedUntil: string | null;
  pauseDescription: string | null;
  /** Por que nao se sabe (`UNKNOWN`) ou por que esta fechada, quando o parceiro diz. */
  reason: string | null;
};

/**
 * `STALE` = vivo, mas de outra versao do adapter ou revisao da conexao: o
 * agendador recusa ler com ele, como no console. `NONE` = nenhum grant vivo.
 * A impressao digital da credencial nao entra nesta comparacao (ver limites).
 */
export type StoreGrantState =
  'VALID' | 'EXPIRING' | 'EXPIRED' | 'STALE' | 'NONE';

export type StoreCard = {
  connection: {
    publicId: string;
    provider: string;
    displayName: string;
    status: IntegrationConnectionStatus;
    brandId: string | null;
    brandName: string | null;
    lastSuccessfulSyncAt: string | null;
    lastErrorCode: string | null;
  };
  /** Ligada, autorizada e lida ha pouco (2x a cadencia): pedido novo cai aqui. */
  receiving: boolean;
  partner: StorePartnerState;
  publicStore: {
    /** A pausa que vale para esta loja (filial, marca ou principal), a que acaba mais tarde. */
    pausedUntil: string | null;
    /** A pausa da FILIAL inteira, quando viva: reabrir so esta loja nao a desfaz. */
    branchPausedUntil: string | null;
    live: boolean;
  };
  /** `grossCents` so sai com `report.view`; sem ele, nulo. */
  today: { orders: number; grossCents: number | null };
  awaiting: number;
  held: number;
  disputes: number;
  reviewsUnanswered: number;
  grant: { state: StoreGrantState; daysLeft: number; expiresAt: string | null };
};

/**
 * A marca da filial como a lente e o app do dono a desenham, com ou sem loja
 * no parceiro (o cartao e por CONEXAO; marca sem conexao so aparece aqui).
 * Logo, capa e cor saem crus, como em `GET /v1/storefront/brands`. A pausa sai
 * so quando VALE agora: vencida vira nula, com o motivo junto.
 */
export type StoreBrand = {
  id: string;
  name: string;
  logoUrl: string | null;
  coverUrl: string | null;
  accentColor: string | null;
  /** Desligada vem marcada, nao some: a tela mostra "fora do ar". */
  isActive: boolean;
  publicPausedUntil: string | null;
  publicPauseReason: string | null;
};

type GrantRow = {
  connectionId: string;
  expiresAt: Date;
  adapterVersion: number;
  executionRevision: number;
};

/**
 * A CENTRAL POR LOJA: uma leitura so para a tela de Integracoes, com um cartao
 * por conexao viva da filial, recortavel pela lente de marca.
 *
 * Tudo o que e NOSSO vem do banco numa rodada de consultas agrupadas (pedidos
 * do dia, esperando aceite, retidos, disputas, avaliacoes, autorizacao). O que
 * e do PARCEIRO (loja aberta, pausa) passa pelo `ChannelMerchantService`, que
 * tem cache e escopo, so para as lojas que podem estar vendendo e com
 * `allSettled`: uma loja fora do ar vira `UNKNOWN` no cartao dela, nunca
 * derruba as outras.
 *
 * "Hoje" e o dia da FILIAL (fuso dela), como o cartao do Inicio: do inicio do
 * dia local ao inicio do dia seguinte, os dois calculados no proprio fuso.
 */
@Injectable()
export class StorefrontStoresService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly brands: StorefrontBrandsService,
    private readonly audit: AuditLogService,
    // OPCIONAL: o processo sem o modulo de integracoes (worker) ainda monta este
    // modulo; sem ele, todo parceiro e `UNKNOWN`.
    @Optional() private readonly merchant?: ChannelMerchantService,
  ) {}

  async overview(
    user: JwtPayload,
    query: StoresOverviewQueryDto,
    options: { seesMoney: boolean },
  ) {
    const scope = this.scope(user);
    const now = new Date();
    const seesMoney = options.seesMoney;
    const [branch, settings, brands, connections] = await Promise.all([
      this.prisma.branch.findUnique({
        where: {
          tenantId_id: { tenantId: scope.tenantId, id: scope.branchId },
        },
        select: { timezone: true, name: true },
      }),
      this.prisma.branchSettings.findFirst({
        where: { tenantId: scope.tenantId, branchId: scope.branchId },
        select: {
          publicStorePausedUntil: true,
          mainStorePausedUntil: true,
          mainStorePauseReason: true,
        },
      }),
      // A MESMA consulta de sempre, so com mais colunas: as marcas saem tambem
      // em `brands`, para quem so tem `settings.view` (a rota de marcas pede
      // `branch.manage`). A ordem e a de `GET /v1/storefront/brands`.
      this.prisma.brand.findMany({
        where: { tenantId: scope.tenantId, branchId: scope.branchId },
        select: {
          id: true,
          name: true,
          logoUrl: true,
          coverUrl: true,
          accentColor: true,
          isActive: true,
          publicPausedUntil: true,
          publicPauseReason: true,
        },
        orderBy: [{ createdAt: 'asc' }],
      }),
      this.prisma.integrationConnection.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: { not: IntegrationConnectionStatus.DISCONNECTED },
          ...brandFilter(query.brandId),
        },
        select: {
          id: true,
          publicId: true,
          provider: true,
          displayName: true,
          status: true,
          brandId: true,
          lastSuccessfulSyncAt: true,
          lastErrorCode: true,
          adapterVersion: true,
          executionRevision: true,
          config: true,
        },
        orderBy: [{ createdAt: 'asc' }],
      }),
    ]);
    if (!branch) throw new BadRequestException('Filial não encontrada');
    const window = branchDayWindow(branch.timezone, now);
    const ids = connections.map((connection) => connection.id);
    const since = new Date(now.getTime() - REVIEW_WINDOW_DAYS * DAY_MS);
    const heldSince = new Date(now.getTime() - HELD_WINDOW_MS);
    const [today, awaiting, held, disputes, reviews, grants] =
      ids.length === 0
        ? [[], [], [], [], [], [] as GrantRow[]]
        : await Promise.all([
            this.prisma.channelOrderLink.groupBy({
              by: ['connectionId'],
              where: {
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                connectionId: { in: ids },
                // O dia e o do parceiro quando ele diz; o nosso quando nao.
                OR: [
                  { partnerCreatedAt: { gte: window.start, lt: window.end } },
                  {
                    partnerCreatedAt: null,
                    createdAt: { gte: window.start, lt: window.end },
                  },
                ],
                externalStatus: { notIn: CANCELLED_STATUSES },
              },
              _count: { _all: true },
              _sum: { grossCents: true },
            }),
            // Esperando aceite: a MESMA regra da fila de aceite (pedido em rascunho).
            this.prisma.channelOrderLink.groupBy({
              by: ['connectionId'],
              where: {
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                connectionId: { in: ids },
                order: { status: OrderStatus.DRAFT },
              },
              _count: { _all: true },
            }),
            // Retido: o parceiro mandou, nos lemos, e nenhum pedido nasceu (item
            // sem vinculo, autorizacao). So o recente: o espelho antigo nao progride.
            this.prisma.channelOrderLink.groupBy({
              by: ['connectionId'],
              where: {
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                connectionId: { in: ids },
                orderId: null,
                lastSeenAt: { gte: heldSince },
                externalStatus: { notIn: [...CHANNEL_LEFT_KITCHEN_STATUSES] },
              },
              _count: { _all: true },
            }),
            this.prisma.channelOrderDispute.groupBy({
              by: ['connectionId'],
              where: {
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                connectionId: { in: ids },
                status: 'OPEN',
              },
              _count: { _all: true },
            }),
            this.prisma.channelReview.groupBy({
              by: ['connectionId'],
              where: {
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                connectionId: { in: ids },
                answered: false,
                ...reviewWindow(since),
              },
              _count: { _all: true },
            }),
            this.prisma.integrationProductionGrant.findMany({
              where: {
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                connectionId: { in: ids },
                module: 'ORDERS',
                revokedAt: null,
              },
              select: {
                connectionId: true,
                expiresAt: true,
                adapterVersion: true,
                executionRevision: true,
              },
              orderBy: [{ expiresAt: 'desc' }],
            }),
          ]);
    const count = (
      rows: Array<{ connectionId: string; _count: { _all: number } }>,
    ) => new Map(rows.map((row) => [row.connectionId, row._count._all]));
    const todayBy = new Map(
      today.map((row) => [
        row.connectionId,
        { orders: row._count._all, grossCents: row._sum.grossCents ?? 0 },
      ]),
    );
    const awaitingBy = count(awaiting);
    const heldBy = count(held);
    const disputesBy = count(disputes);
    const reviewsBy = count(reviews);
    const grantBy = new Map<string, GrantRow>();
    for (const grant of grants) {
      // Ordenado do que vence mais tarde: o primeiro de cada conexao e o vivo.
      if (!grantBy.has(grant.connectionId)) {
        grantBy.set(grant.connectionId, grant);
      }
    }
    const brandBy = new Map(brands.map((brand) => [brand.id, brand]));
    const partners = await Promise.allSettled(
      connections.map((connection) =>
        LIVE_STATUSES.includes(connection.status)
          ? this.partnerState(user, connection.publicId)
          : Promise.resolve<StorePartnerState>({
              state: 'UNKNOWN',
              pausedUntil: null,
              pauseDescription: null,
              reason: 'CONNECTION_NOT_LIVE',
            }),
      ),
    );
    const branchPausedUntil = futureOrNull(
      settings?.publicStorePausedUntil ?? null,
      now,
    );

    const stores: StoreCard[] = connections.map((connection, index) => {
      const brand = connection.brandId ? brandBy.get(connection.brandId) : null;
      const grant = grantBy.get(connection.id) ?? null;
      const grantState = grantStateOf(grant, connection, now);
      const settled = partners[index];
      const partner: StorePartnerState =
        settled.status === 'fulfilled'
          ? settled.value
          : {
              state: 'UNKNOWN',
              pausedUntil: null,
              pauseDescription: null,
              reason: errorCode(settled.reason),
            };
      const readRecently =
        connection.lastSuccessfulSyncAt !== null &&
        now.getTime() - connection.lastSuccessfulSyncAt.getTime() <=
          silenceLimitMs(connection.config);
      const live = LIVE_STATUSES.includes(connection.status);
      const ownPause = brand
        ? (brand.publicPausedUntil ?? null)
        : (settings?.mainStorePausedUntil ?? null);
      const publicPausedUntil = futureOrNull(
        laterOf(settings?.publicStorePausedUntil ?? null, ownPause),
        now,
      );
      return {
        connection: {
          publicId: connection.publicId,
          provider: connection.provider,
          displayName: connection.displayName,
          status: connection.status,
          brandId: connection.brandId ?? null,
          brandName: brand?.name ?? null,
          lastSuccessfulSyncAt:
            connection.lastSuccessfulSyncAt?.toISOString() ?? null,
          lastErrorCode: connection.lastErrorCode ?? null,
        },
        receiving:
          live &&
          (grantState === 'VALID' || grantState === 'EXPIRING') &&
          readRecently,
        partner,
        publicStore: {
          pausedUntil: publicPausedUntil?.toISOString() ?? null,
          branchPausedUntil: branchPausedUntil?.toISOString() ?? null,
          live: brand ? brand.isActive : true,
        },
        today: {
          orders: todayBy.get(connection.id)?.orders ?? 0,
          grossCents: seesMoney
            ? (todayBy.get(connection.id)?.grossCents ?? 0)
            : null,
        },
        awaiting: awaitingBy.get(connection.id) ?? 0,
        held: heldBy.get(connection.id) ?? 0,
        disputes: disputesBy.get(connection.id) ?? 0,
        reviewsUnanswered: reviewsBy.get(connection.id) ?? 0,
        grant: {
          state: grantState,
          daysLeft: grant ? ifoodGrantDaysLeft(grant.expiresAt, now) : 0,
          expiresAt: grant?.expiresAt.toISOString() ?? null,
        },
      };
    });
    return {
      generatedAt: now.toISOString(),
      day: window.day,
      branchName: branch.name,
      branchPausedUntil: branchPausedUntil?.toISOString() ?? null,
      stores,
      totals: {
        stores: stores.length,
        receiving: stores.filter((store) => store.receiving).length,
        // Pausada no parceiro OU no link: as duas tiram a loja de venda.
        paused: stores.filter(
          (store) =>
            store.partner.state === 'PAUSED' ||
            store.publicStore.pausedUntil !== null,
        ).length,
        orders: stores.reduce((sum, store) => sum + store.today.orders, 0),
        grossCents: seesMoney
          ? stores.reduce(
              (sum, store) => sum + (store.today.grossCents ?? 0),
              0,
            )
          : null,
        awaiting: stores.reduce((sum, store) => sum + store.awaiting, 0),
        held: stores.reduce((sum, store) => sum + store.held, 0),
        disputes: stores.reduce((sum, store) => sum + store.disputes, 0),
        reviewsUnanswered: stores.reduce(
          (sum, store) => sum + store.reviewsUnanswered,
          0,
        ),
      },
      brands: lensBrands(brands, query.brandId).map((brand) =>
        storeBrandOf(brand, now),
      ),
      // A pausa SO da loja principal (o link sem marca), viva agora; a da
      // filial inteira continua em `branchPausedUntil`.
      mainStore: livePause(
        settings?.mainStorePausedUntil ?? null,
        settings?.mainStorePauseReason ?? null,
        now,
      ),
    };
  }

  /**
   * "Pausar todas" (e "reabrir todas", com `minutes: 0`): cada marca pela sua
   * pausa (loja publica dela + iFood dela) e a loja principal pela pausa SO
   * dela + as conexoes sem marca. A pausa da FILIAL inteira (a da aba Loja
   * publica) nao e tocada: e ela que impediria reabrir uma loja sozinha.
   *
   * Uma loja por vez, sem desfazer nada: a marca que falhou (apagada em outra
   * aba, erro de banco) aparece na linha dela e as seguintes continuam.
   */
  async pauseAll(user: JwtPayload, dto: StoresPauseDto) {
    const scope = this.scope(user);
    const publicStore = dto.publicStore !== false;
    // `partner: false` e so o link: nenhuma loja do parceiro e pausada nem
    // despausada (nem a das marcas, nem as conexoes sem marca).
    const partner = dto.partner !== false;
    // `target: 'main'` e so a loja principal: link dela + conexoes sem marca.
    const brands =
      dto.target === 'main'
        ? []
        : await this.prisma.brand.findMany({
            where: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              isActive: true,
            },
            select: { id: true, name: true },
            orderBy: [{ createdAt: 'asc' }],
          });
    const results: Array<{
      brandId: string | null;
      name: string | null;
      pausedUntil: string | null;
      partnerStores: BrandPartnerStoreResult[];
      error: string | null;
    }> = [];
    for (const brand of brands) {
      try {
        const outcome = await this.brands.pauseBrand(user, brand.id, {
          minutes: dto.minutes,
          reason: dto.reason,
          partner,
          publicStore,
        });
        results.push({
          brandId: brand.id,
          name: brand.name,
          pausedUntil: outcome.pausedUntil,
          partnerStores: outcome.partnerStores,
          error: null,
        });
      } catch (error) {
        results.push({
          brandId: brand.id,
          name: brand.name,
          pausedUntil: null,
          partnerStores: [],
          error: errorMessage(error),
        });
      }
    }
    const main = partner
      ? await this.brands.pauseMainStorePartners(user, dto.minutes, dto.reason)
      : [];
    const mainPausedUntil = publicStore
      ? await this.pauseMainStore(user, scope, dto.minutes, dto.reason)
      : null;
    results.unshift({
      brandId: null,
      name: null,
      pausedUntil: mainPausedUntil,
      partnerStores: main,
      error: null,
    });
    return {
      minutes: dto.minutes,
      publicStore,
      partner,
      target: dto.target ?? 'all',
      stores: results,
    };
  }

  /**
   * A pausa SO da loja principal ("volto em 40 min" no link sem marca), por
   * cima da pausa da filial; `minutes: 0` e o despausar. Expira sozinha, como
   * as outras.
   */
  private async pauseMainStore(
    user: JwtPayload,
    scope: Scope,
    minutes: number,
    reason?: string,
  ) {
    const until = minutes > 0 ? new Date(Date.now() + minutes * 60_000) : null;
    const patch = {
      mainStorePausedUntil: until,
      mainStorePauseReason: until
        ? (reason?.trim().slice(0, 140) ?? null)
        : null,
    };
    await this.prisma.branchSettings.upsert({
      where: {
        tenantId_branchId: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
        },
      },
      create: { tenantId: scope.tenantId, branchId: scope.branchId, ...patch },
      update: patch,
    });
    await this.audit.create({
      ...scope,
      userId: user.sub,
      action: until
        ? 'storefront.main_store_paused'
        : 'storefront.main_store_resumed',
      entity: 'Branch',
      entityId: scope.branchId,
      after: { until: until?.toISOString() ?? null, minutes },
    });
    return until?.toISOString() ?? null;
  }

  /** Avaliacoes somadas por loja, do espelho local (sem chamar o parceiro). */
  async reviewsSummary(user: JwtPayload, query: StoresSummaryQueryDto) {
    const scope = this.scope(user);
    const days = query.days ?? REVIEW_WINDOW_DAYS;
    const since = new Date(Date.now() - days * DAY_MS);
    const connections = await this.connections(scope, query.brandId);
    const ids = connections.map((connection) => connection.id);
    const [all, unanswered] =
      ids.length === 0
        ? [[], []]
        : await Promise.all([
            this.prisma.channelReview.groupBy({
              by: ['connectionId'],
              where: {
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                connectionId: { in: ids },
                ...reviewWindow(since),
              },
              // `rating` nulo (so comentario) nao entra na media nem no peso.
              _count: { _all: true, rating: true },
              _avg: { rating: true },
            }),
            this.prisma.channelReview.groupBy({
              by: ['connectionId'],
              where: {
                tenantId: scope.tenantId,
                branchId: scope.branchId,
                connectionId: { in: ids },
                ...reviewWindow(since),
                answered: false,
              },
              _count: { _all: true },
            }),
          ]);
    const allBy = new Map(all.map((row) => [row.connectionId, row]));
    const unansweredBy = new Map(
      unanswered.map((row) => [row.connectionId, row._count._all]),
    );
    const stores = connections.map((connection) => {
      const row = allBy.get(connection.id);
      return {
        ...connection.head,
        reviews: row?._count._all ?? 0,
        rated: row?._count.rating ?? 0,
        averageRating: row?._avg.rating ?? null,
        unanswered: unansweredBy.get(connection.id) ?? 0,
      };
    });
    const rated = stores.reduce((sum, store) => sum + store.rated, 0);
    const weighted = stores.reduce(
      (sum, store) => sum + (store.averageRating ?? 0) * store.rated,
      0,
    );
    return {
      days,
      stores,
      totals: {
        reviews: stores.reduce((sum, store) => sum + store.reviews, 0),
        averageRating: rated > 0 ? weighted / rated : null,
        unanswered: stores.reduce((sum, store) => sum + store.unanswered, 0),
      },
    };
  }

  /**
   * Repasse somado por loja, do que o vinculo guardou de cada pedido (bruto,
   * comissao, taxa de pagamento, liquido): o extrato do parceiro continua na
   * aba Financeiro de cada conexao; aqui e a soma que a lente pede. E o
   * espelho do parceiro: um pedido retido conta ate o parceiro cancela-lo.
   */
  async financeSummary(user: JwtPayload, query: StoresSummaryQueryDto) {
    const scope = this.scope(user);
    const days = query.days ?? REVIEW_WINDOW_DAYS;
    const since = new Date(Date.now() - days * DAY_MS);
    const connections = await this.connections(scope, query.brandId);
    const ids = connections.map((connection) => connection.id);
    const rows =
      ids.length === 0
        ? []
        : await this.prisma.channelOrderLink.groupBy({
            by: ['connectionId'],
            where: {
              tenantId: scope.tenantId,
              branchId: scope.branchId,
              connectionId: { in: ids },
              OR: [
                { partnerCreatedAt: { gte: since } },
                { partnerCreatedAt: null, createdAt: { gte: since } },
              ],
              externalStatus: { notIn: CANCELLED_STATUSES },
            },
            _count: { _all: true },
            _sum: {
              grossCents: true,
              deliveryFeeCents: true,
              commissionCents: true,
              paymentFeeCents: true,
              netCents: true,
            },
          });
    const by = new Map(rows.map((row) => [row.connectionId, row]));
    const stores = connections.map((connection) => {
      const row = by.get(connection.id);
      return {
        ...connection.head,
        orders: row?._count._all ?? 0,
        grossCents: row?._sum.grossCents ?? 0,
        deliveryFeeCents: row?._sum.deliveryFeeCents ?? 0,
        commissionCents: row?._sum.commissionCents ?? 0,
        paymentFeeCents: row?._sum.paymentFeeCents ?? 0,
        netCents: row?._sum.netCents ?? 0,
      };
    });
    const total = (key: keyof (typeof stores)[number]) =>
      stores.reduce((sum, store) => sum + Number(store[key] ?? 0), 0);
    return {
      days,
      stores,
      totals: {
        orders: total('orders'),
        grossCents: total('grossCents'),
        deliveryFeeCents: total('deliveryFeeCents'),
        commissionCents: total('commissionCents'),
        paymentFeeCents: total('paymentFeeCents'),
        netCents: total('netCents'),
      },
    };
  }

  private async partnerState(
    user: JwtPayload,
    publicId: string,
  ): Promise<StorePartnerState> {
    if (!this.merchant) {
      return {
        state: 'UNKNOWN',
        pausedUntil: null,
        pauseDescription: null,
        reason: 'INTEGRATIONS_UNAVAILABLE',
      };
    }
    const [status, interruptions] = await Promise.all([
      this.merchant.status(user, publicId),
      this.merchant.listInterruptions(user, publicId),
    ]);
    return partnerStateOf(status, interruptions, Date.now());
  }

  /** As conexoes vivas da lente, com a marca cruzada em memoria (sem relacao no select). */
  private async connections(scope: Scope, brandId?: string) {
    const [connections, brands] = await Promise.all([
      this.prisma.integrationConnection.findMany({
        where: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          status: { not: IntegrationConnectionStatus.DISCONNECTED },
          ...brandFilter(brandId),
        },
        select: {
          id: true,
          publicId: true,
          provider: true,
          displayName: true,
          brandId: true,
        },
        orderBy: [{ createdAt: 'asc' }],
      }),
      this.prisma.brand.findMany({
        where: { tenantId: scope.tenantId, branchId: scope.branchId },
        select: { id: true, name: true },
      }),
    ]);
    const nameOf = new Map(brands.map((brand) => [brand.id, brand.name]));
    return connections.map((connection) => ({
      id: connection.id,
      head: {
        publicId: connection.publicId,
        provider: connection.provider,
        displayName: connection.displayName,
        brandId: connection.brandId,
        brandName: connection.brandId
          ? (nameOf.get(connection.brandId) ?? null)
          : null,
      },
    }));
  }

  private scope(user: JwtPayload): Scope {
    if (!user.branchId) {
      throw new BadRequestException('Usuário sem filial ativa');
    }
    return { tenantId: user.tenantId, branchId: user.branchId };
  }
}

/** A lente: `none` e a loja principal (conexao sem marca); uuid e a marca; vazio, todas. */
function brandFilter(brandId?: string) {
  if (!brandId) return {};
  return brandId === 'none' ? { brandId: null } : { brandId };
}

type BrandRow = {
  id: string;
  name: string;
  logoUrl?: string | null;
  coverUrl?: string | null;
  accentColor?: string | null;
  isActive: boolean;
  publicPausedUntil?: Date | null;
  publicPauseReason?: string | null;
};

/**
 * A mesma lente das conexoes, aplicada as marcas JA lidas (nada de consulta
 * nova): uuid e so aquela marca; `none` e a loja principal, que nao e marca,
 * entao nenhuma; vazio, todas, inclusive as desligadas.
 */
function lensBrands<T extends { id: string }>(rows: T[], brandId?: string) {
  if (!brandId) return rows;
  if (brandId === 'none') return [];
  return rows.filter((row) => row.id === brandId);
}

function storeBrandOf(brand: BrandRow, now: Date): StoreBrand {
  const pause = livePause(
    brand.publicPausedUntil ?? null,
    brand.publicPauseReason ?? null,
    now,
  );
  return {
    id: brand.id,
    name: brand.name,
    logoUrl: brand.logoUrl ?? null,
    coverUrl: brand.coverUrl ?? null,
    accentColor: brand.accentColor ?? null,
    isActive: brand.isActive,
    publicPausedUntil: pause.pausedUntil,
    publicPauseReason: pause.pauseReason,
  };
}

/**
 * A pausa como vale AGORA: a coluna guarda o fim mesmo depois de vencer (a
 * pausa expira sozinha, ninguem limpa), entao vencida sai nula, e o motivo
 * velho some junto para a tela nunca dizer "pausada: lotados" de ontem.
 */
function livePause(until: Date | null, reason: string | null, now: Date) {
  const live = futureOrNull(until, now);
  return {
    pausedUntil: live?.toISOString() ?? null,
    pauseReason: live ? reason : null,
  };
}

/** Avaliacao sem `publishedAt` (o schema permite) conta pela data em que chegou. */
function reviewWindow(since: Date) {
  return {
    OR: [
      { publishedAt: { gte: since } },
      { publishedAt: null, createdAt: { gte: since } },
    ],
  };
}

/**
 * Silencio que derruba "recebendo": 2x a cadencia configurada desta conexao
 * (polling ou retorno do webhook), nunca menos que 3 min, para nao virar
 * alarme falso toda madrugada numa cadencia lenta, como no motor de alertas.
 */
function silenceLimitMs(config: Prisma.JsonValue | null) {
  const intervalSeconds =
    eventDeliveryMode(config) === 'WEBHOOK'
      ? webhookFallbackIntervalSeconds()
      : channelSyncIntervalSeconds();
  return Math.max(RECEIVING_MIN_SILENCE_MS, 2 * intervalSeconds * 1_000);
}

/**
 * A faixa do grant vivo mais recente, como o console: vencido e `EXPIRED`;
 * vivo mas de outra versao do adapter ou revisao da conexao e `STALE` (o
 * agendador recusa ler com ele); sem grant, `NONE`.
 */
export function grantStateOf(
  grant: {
    expiresAt: Date;
    adapterVersion: number;
    executionRevision: number;
  } | null,
  connection: { adapterVersion: number; executionRevision: number },
  now: Date,
): StoreGrantState {
  if (!grant) return 'NONE';
  if (grant.expiresAt.getTime() <= now.getTime()) return 'EXPIRED';
  if (
    grant.adapterVersion !== connection.adapterVersion ||
    grant.executionRevision !== connection.executionRevision
  ) {
    return 'STALE';
  }
  return ifoodGrantBand(grant, now);
}

/**
 * O estado da loja no parceiro, a partir do que ele responde. A pausa VENCE o
 * status (a lista de operacoes continua dizendo OK por um tempo depois de
 * pausar); pausa AGENDADA (comeca depois) nao e pausa agora; sem resposta
 * legivel de QUALQUER um dos dois e `UNKNOWN`, nunca "aberta" de brinde.
 */
export function partnerStateOf(
  status: MerchantStatusResult,
  interruptions: MerchantInterruptionsResult,
  nowMs: number,
): StorePartnerState {
  if (!Array.isArray(status)) {
    return {
      state: 'UNKNOWN',
      pausedUntil: null,
      pauseDescription: null,
      reason: status.reason,
    };
  }
  if (!Array.isArray(interruptions)) {
    return {
      state: 'UNKNOWN',
      pausedUntil: null,
      pauseDescription: null,
      reason: interruptions.reason,
    };
  }
  const live = interruptions
    .filter((pause) => {
      const start = pause.start ? Date.parse(pause.start) : NaN;
      return !Number.isFinite(start) || start <= nowMs;
    })
    .sort(
      (a, b) =>
        (b.end ? Date.parse(b.end) : Infinity) -
        (a.end ? Date.parse(a.end) : Infinity),
    );
  const pause = live[0] ?? null;
  if (pause) {
    return {
      state: 'PAUSED',
      pausedUntil: pause.end,
      pauseDescription: pause.description,
      reason: null,
    };
  }
  if (status.length === 0) {
    return {
      state: 'UNKNOWN',
      pausedUntil: null,
      pauseDescription: null,
      reason: 'MERCHANT_STATUS_EMPTY',
    };
  }
  const open = status.some(
    (operation) =>
      operation.available === true ||
      (operation.available === null && operation.state === 'OK'),
  );
  return {
    state: open ? 'OPEN' : 'CLOSED',
    pausedUntil: null,
    pauseDescription: null,
    reason: open ? null : (status[0]?.state ?? null),
  };
}

/** Meia-noite local de hoje e a de amanha, em instantes UTC, cada uma no proprio fuso. */
export function branchDayWindow(timeZone: string, now: Date) {
  const day = localDayOf(timeZone, now);
  const start = localMidnight(timeZone, day);
  const nextDay = localDayOf(
    timeZone,
    new Date(start.getTime() + 36 * 60 * 60_000),
  );
  const end = localMidnight(timeZone, nextDay);
  return { day, start, end };
}

function localDayOf(timeZone: string, at: Date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}

/**
 * O instante da meia-noite LOCAL do dia dado. O deslocamento do fuso muda na
 * virada do horario de verao, entao os candidatos vem de cada deslocamento
 * visto em torno daquele dia; fica o primeiro cujo relogio local marca
 * `day 00:00` ou, quando a virada engole a meia-noite (verao comecando as
 * 00:00, como no Chile), o primeiro instante que existe naquele dia.
 */
function localMidnight(timeZone: string, day: string) {
  const [year, month, dayOfMonth] = day.split('-').map(Number);
  const wall = Date.UTC(year, month - 1, dayOfMonth);
  const offsets = new Set(
    [-24, -12, 0, 12, 24].map((hours) =>
      zoneOffsetMs(timeZone, new Date(wall + hours * 3_600_000)),
    ),
  );
  const candidates = [...offsets]
    .map((offset) => wall - offset)
    .sort((a, b) => a - b);
  const sameDay = candidates.filter(
    (at) => localDayOf(timeZone, new Date(at)) === day,
  );
  const exact = sameDay.find(
    (at) => zoneOffsetMs(timeZone, new Date(at)) === wall - at,
  );
  return new Date(exact ?? sameDay[0] ?? candidates[0]);
}

function zoneOffsetMs(timeZone: string, at: Date) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - at.getTime();
}

function laterOf(a: Date | null, b: Date | null) {
  if (!a) return b;
  if (!b) return a;
  return a.getTime() >= b.getTime() ? a : b;
}

function futureOrNull(value: Date | null, now: Date) {
  return value && value.getTime() > now.getTime() ? value : null;
}

function errorCode(error: unknown) {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string') return code;
  }
  return error instanceof Error ? error.name : 'UNKNOWN';
}

/** A frase curta da recusa, como a linha da loja mostra. */
function errorMessage(error: unknown): string {
  if (error && typeof error === 'object') {
    const response = (error as { getResponse?: () => unknown }).getResponse?.();
    if (response && typeof response === 'object' && 'message' in response) {
      const message = (response as { message?: unknown }).message;
      if (typeof message === 'string') return message;
    }
    if ('message' in error && typeof (error as Error).message === 'string') {
      return (error as Error).message;
    }
  }
  return 'falhou';
}
