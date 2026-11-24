import { randomUUID } from 'node:crypto';
import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ModuleRef } from '@nestjs/core';
import {
  AlertSeverity,
  IntegrationAuthorityMode,
  IntegrationConnectionStatus,
  IntegrationMode,
  OrderChannel,
  OrderStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { AuthenticatedRequest, JwtPayload } from '../auth/auth.types';
import { MemoryQuoteQuotaStore } from '../common/quota-window.store';
import type { PrismaService } from '../database/prisma.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type { AdapterRegistryService } from '../integrations/adapter-registry.service';
import { ChannelMerchantService } from '../integrations/channel-merchant.service';
import { IntegrationConnectionsService } from '../integrations/integration-connections.service';
import { IntegrationKillSwitchService } from '../integrations/integration-kill-switch.service';
import { MetricsService } from '../observability/metrics.service';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import { ORDER_READY_OVERDUE } from '../operational-alerts/ready-overdue-alert';
import { PublicStoreResolverService } from '../public-store/public-store-resolver.service';
import { QuoteQuotaService } from '../public-store/quote-quota.service';
import { StorefrontAdminService } from '../public-store/storefront-admin.service';
import { StorefrontBrandsService } from '../public-store/storefront-brands.service';
import { StorefrontFunnelService } from '../public-store/storefront-funnel.service';
import { StorefrontStoresService } from '../public-store/storefront-stores.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { OwnerController } from './owner.controller';
import { OwnerPublicStorePort } from './owner-public-store.port';
import { OwnerReadService } from './owner-read.service';
import { OwnerStoresReader } from './owner-stores.reader';
import { NOTE } from './owner-text';
import { OwnerWriteService } from './owner-write.service';
import type {
  OwnerHome,
  OwnerStore,
  OwnerStoreChannel,
  OwnerStores,
} from './owner.types';

jest.setTimeout(120_000);

/**
 * O APP DO DONO (v2) CONTRA O POSTGRES DE VERDADE.
 *
 * A v1 passou em milhares de verificacoes simuladas e quebrou no servidor. Aqui
 * nada do banco e simulado: Prisma real (com a guarda de tenant), auditoria,
 * idempotencia, avisos, as tres escritas da loja online e o
 * `ChannelMerchantService` reais. A UNICA fronteira trocada e a rede do
 * parceiro: o `AdapterRegistryService` devolve um adaptador de memoria que
 * guarda as pausas por conexao e conta cada escrita — e por ele que se prova
 * que pausar a loja online nao toca o iFood (D1).
 *
 * O relogio do inicio e fixo (sexta, 20/11/2026, 20:30 em Sao Paulo) para os
 * numeros serem exatos; as lojas e as pausas usam o relogio real, porque as
 * escritas da loja publica gravam a partir de `Date.now()`.
 */

const TZ = 'America/Sao_Paulo';
const TODAY = '2026-11-20';
const NOW_MS = Date.parse('2026-11-20T23:30:00.000Z');
const FULL = [
  'report.view',
  'order.view',
  'product.view',
  'product.manage',
  'settings.view',
  'branch.manage',
  'settings.manage',
  'alert.view',
  'alert.manage',
];
/** As permissoes do cargo no banco: a Central le avisos pelo cargo, nao pelo JWT. */
const ROLE_KEYS = ['kitchen.queue.view', ...FULL];

/** Hora local de Sao Paulo (UTC-3, sem horario de verao). */
const at = (day: string, hhmm: string) =>
  new Date(`${day}T${hhmm}:00.000-03:00`);

type Interruption = {
  id: string;
  description: string;
  start: string;
  end: string;
};

/** O parceiro de memoria: a unica coisa que nao e de verdade nesta suite. */
class PartnerWire {
  readonly pauses = new Map<string, Interruption[]>();
  readonly created: Array<{ connectionId: string; description: string }> = [];
  readonly deleted: Array<{ connectionId: string; id: string }> = [];

  readonly adapter = {
    contractVersion: 1,
    mode: 'READ_ONLY' as const,
    fetchMerchantStatus: () =>
      Promise.resolve([
        { operation: 'DELIVERY', state: 'OK', available: true },
      ]),
    listInterruptions: (context: { connectionId: string }) =>
      Promise.resolve([...(this.pauses.get(context.connectionId) ?? [])]),
    createInterruption: (
      context: { connectionId: string },
      input: { description: string; start: string; end: string },
    ) => {
      const pause = { id: randomUUID(), ...input };
      this.pauses.set(context.connectionId, [
        ...(this.pauses.get(context.connectionId) ?? []),
        pause,
      ]);
      this.created.push({
        connectionId: context.connectionId,
        description: input.description,
      });
      return Promise.resolve({ id: pause.id });
    },
    deleteInterruption: (context: { connectionId: string }, id: string) => {
      const list = this.pauses.get(context.connectionId) ?? [];
      this.pauses.set(
        context.connectionId,
        list.filter((pause) => pause.id !== id),
      );
      this.deleted.push({ connectionId: context.connectionId, id });
      return Promise.resolve({
        removed: list.some((pause) => pause.id === id),
      });
    },
  };

  readonly registry = {
    get: () => this.adapter,
  } as unknown as AdapterRegistryService;
}

/** O que a resposta HTTP recebeu do controller. */
function fakeResponse() {
  const headers = new Map<string, string>();
  const state = { status: 200 };
  return {
    headers,
    state,
    response: {
      setHeader: (name: string, value: string) => {
        headers.set(name.toLowerCase(), value);
      },
      status: (code: number) => {
        state.status = code;
      },
    },
  };
}

function request(ifNoneMatch?: string) {
  return {
    headers: ifNoneMatch ? { 'if-none-match': ifNoneMatch } : {},
  } as unknown as AuthenticatedRequest;
}

const channel = (store: OwnerStore | undefined, key: string) =>
  store?.channels.find((item) => item.key === key);

/** Os campos que a tela le de cada canal (comparar campo a campo, nunca o objeto inteiro). */
const shape = (item: OwnerStoreChannel | undefined) =>
  item
    ? {
        key: item.key,
        state: item.state,
        until: item.until,
        since: item.since,
        byName: item.byName,
        canPause: item.canPause,
        canReopen: item.canReopen,
        note: item.note,
      }
    : null;

const storeSummary = (stores: OwnerStores) =>
  stores.stores.map((store) => ({
    id: store.id,
    channels: store.channels.map((item) => `${item.key}:${item.state}`),
  }));

describe('app do dono (owner) contra o Postgres de verdade', () => {
  const harness = new TenantIntegrationHarness();
  const wire = new PartnerWire();
  const tenants: string[] = [];
  let prisma: PrismaService;
  let reads: OwnerReadService;
  let writes: OwnerWriteService;
  let controller: OwnerController;

  /* --------------------------------------------------------- semeadura */

  let permissionIds: string[] = [];

  async function newTenant(label: string) {
    const tenantId = randomUUID();
    tenants.push(tenantId);
    await harness.createTenant(prisma, {
      data: { id: tenantId, name: label, slug: `owner-${tenantId}` },
    });
    return tenantId;
  }

  function newBranch(tenantId: string, name: string) {
    return prisma.branch.create({
      data: {
        tenantId,
        name,
        slug: `owner-${randomUUID()}`,
        timezone: TZ,
        currency: 'BRL',
        locale: 'pt-BR',
      },
    });
  }

  async function newOwner(tenantId: string, branchId: string, name: string) {
    const user = await prisma.user.create({
      data: {
        tenantId,
        branchId,
        name,
        email: `owner-${randomUUID()}@mawall.invalid`,
        passwordHash: 'fixture-sem-login',
      },
    });
    const role = await prisma.role.create({
      data: {
        tenantId,
        name: `Dono ${randomUUID()}`,
        key: `owner-${randomUUID()}`,
        permissions: {
          create: permissionIds.map((permissionId) => ({ permissionId })),
        },
      },
    });
    await prisma.userRole.create({
      data: { tenantId, userId: user.id, roleId: role.id },
    });
    return user;
  }

  const jwt = (
    tenantId: string,
    branchId: string,
    userId: string,
  ): JwtPayload => ({
    sub: userId,
    tenantId,
    branchId,
    email: `${userId}@mawall.invalid`,
  });

  async function order(input: {
    tenantId: string;
    branchId: string;
    brandId?: string | null;
    channel?: OrderChannel;
    status: OrderStatus;
    totalCents: number;
    createdAt: Date;
    items?: Array<{
      productId: string;
      quantity: number;
      unitPriceCents?: number;
      cancelled?: boolean;
    }>;
  }) {
    const created = await prisma.order.create({
      data: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        brandId: input.brandId ?? null,
        channel: input.channel ?? OrderChannel.DELIVERY,
        status: input.status,
        totalCents: input.totalCents,
        subtotalCents: input.totalCents,
        createdBy: 'owner-fixture',
        createdAt: input.createdAt,
      },
    });
    for (const item of input.items ?? []) {
      await prisma.orderItem.create({
        data: {
          tenantId: input.tenantId,
          branchId: input.branchId,
          orderId: created.id,
          productId: item.productId,
          quantity: item.quantity,
          unitPriceCents: item.unitPriceCents ?? 1000,
          cancelledAt: item.cancelled ? input.createdAt : null,
        },
      });
    }
    return created.id;
  }

  /* -------------------------------------------------------------- montagem */

  beforeAll(async () => {
    if (
      !process.env.DATABASE_URL ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    ) {
      throw new Error('Disposable test database context is required');
    }
    const config = new ConfigService({
      ...process.env,
      DATABASE_POOL_SIZE: 4,
      NODE_ENV: 'test',
      PUBLIC_STOREFRONT: 'true',
      PUBLIC_STORE_ENABLED: 'true',
      IFOOD_MANAGEMENT_ENABLED: 'true',
      INTEGRATION_SYNC_ENABLED: 'true',
    });
    prisma = harness.createPrisma(config);
    await prisma.$connect();

    permissionIds = await harness.tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Catalogo global de permissoes do dono no banco descartavel',
      },
      async () => {
        const ids: string[] = [];
        for (const key of ROLE_KEYS) {
          const row = await prisma.permission.upsert({
            where: { key },
            create: { key, name: key, module: key.split('.')[0] },
            update: {},
            select: { id: true },
          });
          ids.push(row.id);
        }
        return ids;
      },
    );

    const audit = new AuditLogService(prisma);
    const realtime = {
      emitToBranch: jest.fn(),
      emitToTenant: jest.fn(),
    } as never;
    const connections = new IntegrationConnectionsService(
      prisma,
      wire.registry,
      {} as never,
      {} as never,
      audit,
      harness.tenantContext,
      config,
    );
    const killSwitch = new IntegrationKillSwitchService(prisma);
    const merchant = new ChannelMerchantService(
      connections,
      wire.registry,
      audit,
      killSwitch,
    );
    const storefront = new StorefrontAdminService(
      prisma,
      audit,
      new PublicStoreResolverService(prisma),
      new QuoteQuotaService(new MemoryQuoteQuotaStore(), new MetricsService()),
      new StorefrontFunnelService(prisma),
      config,
    );
    // As escritas da loja online com TODAS as portas do parceiro ligadas: se
    // o app do dono esquecesse o `partner: false`, o adaptador contaria.
    const brands = new StorefrontBrandsService(
      prisma,
      audit,
      storefront,
      config,
      connections,
      wire.registry,
      killSwitch,
      merchant,
    );
    const storesService = new StorefrontStoresService(
      prisma,
      brands,
      audit,
      merchant,
    );
    const instances = new Map<unknown, unknown>([
      [StorefrontStoresService, storesService],
      [StorefrontBrandsService, brands],
      [StorefrontAdminService, storefront],
    ]);
    const moduleRef = {
      get: (token: unknown) => instances.get(token),
    } as unknown as ModuleRef;

    const alerts = new OperationalAlertsService(
      prisma,
      audit,
      realtime,
      {} as never,
    );
    const reader = new OwnerStoresReader(prisma, merchant);
    reads = new OwnerReadService(prisma, config, reader, alerts);
    writes = new OwnerWriteService(
      reader,
      reads,
      new OwnerPublicStorePort(moduleRef),
      new IdempotencyService(prisma),
      merchant,
    );
    controller = new OwnerController(reads, writes);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    if (!prisma) return;
    try {
      for (const tenantId of tenants) {
        await harness.runInTenant(tenantId, async () => {
          const scope = { tenantId };
          await prisma.operationalAlert.deleteMany({ where: scope });
          await prisma.auditLog.deleteMany({ where: scope });
          await prisma.idempotencyKey.deleteMany({ where: scope });
          await prisma.orderItem.deleteMany({ where: scope });
          await prisma.order.deleteMany({ where: scope });
          await prisma.product.deleteMany({ where: scope });
          await prisma.integrationAuthorityPolicy.deleteMany({ where: scope });
          await prisma.integrationConnection.deleteMany({ where: scope });
          await prisma.userRole.deleteMany({ where: scope });
          await prisma.role.deleteMany({ where: scope });
          await prisma.user.deleteMany({ where: scope });
          await prisma.brand.deleteMany({ where: scope });
          await prisma.branchSettings.deleteMany({ where: scope });
          await prisma.branch.deleteMany({ where: scope });
          await prisma.tenant.deleteMany({ where: { id: tenantId } });
        });
      }
    } finally {
      await prisma.onModuleDestroy();
    }
  });

  /** O inicio no relogio fixo; o cache de 5 s fica preso nesse instante. */
  async function homeAt<T>(nowMs: number, run: () => Promise<T>): Promise<T> {
    const spy = jest.spyOn(Date, 'now').mockReturnValue(nowMs);
    try {
      return await run();
    } finally {
      spy.mockRestore();
    }
  }

  /* ===================================================== inicio e vendas */

  describe('bootstrap e inicio com vendas reais', () => {
    let tenantId = '';
    let branchId = '';
    let quietBranchId = '';
    let ownerId = '';
    let pizzaId = '';
    let burgerId = '';
    let t4 = '';
    let margheritaId = '';
    const products: Record<string, string> = {};

    beforeAll(async () => {
      tenantId = await newTenant('Casa das vendas');
      await harness.runInTenant(tenantId, async () => {
        const branch = await newBranch(tenantId, 'Casa Centro');
        branchId = branch.id;
        // Marcas criadas em sequencia: o `bootstrap` devolve na ordem da casa.
        pizzaId = (
          await prisma.brand.create({
            data: {
              tenantId,
              branchId,
              name: 'Pizza da Casa',
              logoUrl: 'https://cdn.mawall.invalid/pizza.png',
            },
          })
        ).id;
        burgerId = (
          await prisma.brand.create({
            data: { tenantId, branchId, name: 'Burger da Casa' },
          })
        ).id;
        ownerId = (await newOwner(tenantId, branchId, 'Dona Rosa')).id;

        for (const [key, name, imageUrl] of [
          ['margherita', 'Margherita', 'https://cdn.mawall.invalid/m.jpg'],
          ['calabresa', 'Calabresa', null],
          ['burger', 'X-Burger', null],
          ['fries', 'Fritas', null],
          ['soda', 'Refrigerante', null],
        ] as const) {
          products[key] = (
            await prisma.product.create({
              data: { tenantId, branchId, name, priceCents: 1000, imageUrl },
            })
          ).id;
        }
        margheritaId = products.margherita;

        const base = { tenantId, branchId };
        // HOJE (sexta 20/11), vendidos:
        await order({
          ...base,
          brandId: pizzaId,
          status: OrderStatus.DELIVERED,
          totalCents: 5000,
          createdAt: at(TODAY, '18:10'),
          items: [{ productId: products.margherita, quantity: 3 }],
        });
        await order({
          ...base,
          brandId: burgerId,
          channel: OrderChannel.TAKEAWAY,
          status: OrderStatus.DELIVERED,
          totalCents: 3000,
          createdAt: at(TODAY, '18:40'),
          items: [
            { productId: products.burger, quantity: 1 },
            { productId: products.fries, quantity: 2 },
          ],
        });
        // Mesa sem total: vale pelos itens NAO cancelados (2 x 15,00).
        await order({
          ...base,
          channel: OrderChannel.DINE_IN,
          status: OrderStatus.DELIVERED,
          totalCents: 0,
          createdAt: at(TODAY, '19:15'),
          items: [
            {
              productId: products.margherita,
              quantity: 2,
              unitPriceCents: 1500,
            },
            {
              productId: products.soda,
              quantity: 5,
              unitPriceCents: 1000,
              cancelled: true,
            },
          ],
        });
        // Em andamento hoje (enviado conta como vendido E como ativo).
        t4 = await order({
          ...base,
          brandId: pizzaId,
          status: OrderStatus.SENT,
          totalCents: 4000,
          createdAt: at(TODAY, '20:05'),
          items: [{ productId: products.calabresa, quantity: 1 }],
        });
        await order({
          ...base,
          brandId: burgerId,
          status: OrderStatus.IN_PREPARATION,
          totalCents: 2500,
          createdAt: at(TODAY, '20:20'),
          items: [
            { productId: products.fries, quantity: 2 },
            { productId: products.soda, quantity: 2 },
          ],
        });
        // Cancelado hoje: conta em `cancelled`, nunca em dinheiro nem no ranking.
        await order({
          ...base,
          brandId: pizzaId,
          status: OrderStatus.CANCELLED,
          totalCents: 9999,
          createdAt: at(TODAY, '19:00'),
          items: [{ productId: products.soda, quantity: 10 }],
        });
        // Rascunho hoje: nao existe para o dono.
        await order({
          ...base,
          status: OrderStatus.DRAFT,
          totalCents: 1234,
          createdAt: at(TODAY, '19:30'),
          items: [{ productId: products.burger, quantity: 7 }],
        });
        // Ativo ANTIGO (terca): nao e "em andamento hoje".
        const stale = await order({
          ...base,
          brandId: pizzaId,
          status: OrderStatus.SENT,
          totalCents: 7777,
          createdAt: at('2026-11-17', '20:00'),
          items: [{ productId: products.burger, quantity: 20 }],
        });
        // Sexta passada (13/11): um antes do corte das 20:30, um depois.
        await order({
          ...base,
          brandId: pizzaId,
          status: OrderStatus.DELIVERED,
          totalCents: 2000,
          createdAt: at('2026-11-13', '18:30'),
          items: [{ productId: products.burger, quantity: 20 }],
        });
        await order({
          ...base,
          brandId: burgerId,
          status: OrderStatus.DELIVERED,
          totalCents: 6000,
          createdAt: at('2026-11-13', '21:00'),
        });

        // Avisos de atraso: o do pedido de hoje conta em `late`; o do antigo nao.
        await prisma.operationalAlert.create({
          data: {
            ...base,
            severity: AlertSeverity.CRITICAL,
            type: ORDER_READY_OVERDUE,
            title: 'Pronto atrasado',
            message:
              'O pedido esta pronto ha mais de 15 minutos. Chame o entregador.',
            entity: 'Order',
            entityId: t4,
          },
        });
        await prisma.operationalAlert.create({
          data: {
            ...base,
            severity: AlertSeverity.WARNING,
            type: ORDER_READY_OVERDUE,
            title: 'Pronto atrasado',
            message: 'Pedido antigo parado no pronto ha dias. Confira a fila.',
            entity: 'Order',
            entityId: stale,
          },
        });

        // OUTRA FILIAL da mesma conta, com venda hoje: nunca entra.
        const other = await newBranch(tenantId, 'Casa Bairro');
        const otherProduct = await prisma.product.create({
          data: {
            tenantId,
            branchId: other.id,
            name: 'Margherita',
            priceCents: 1000,
          },
        });
        await order({
          tenantId,
          branchId: other.id,
          status: OrderStatus.SENT,
          totalCents: 50_000,
          createdAt: at(TODAY, '19:00'),
          items: [{ productId: otherProduct.id, quantity: 99 }],
        });

        // Filial SEM venda hoje, para o "ontem".
        quietBranchId = (await newBranch(tenantId, 'Casa Quieta')).id;
        const quiet = { tenantId, branchId: quietBranchId };
        await order({
          ...quiet,
          status: OrderStatus.DELIVERED,
          totalCents: 1500,
          createdAt: at('2026-11-19', '12:00'),
        });
        await order({
          ...quiet,
          status: OrderStatus.DELIVERED,
          totalCents: 2500,
          createdAt: at('2026-11-19', '23:50'),
        });
        await order({
          ...quiet,
          status: OrderStatus.CANCELLED,
          totalCents: 4000,
          createdAt: at('2026-11-19', '13:00'),
        });
        await order({
          ...quiet,
          status: OrderStatus.DRAFT,
          totalCents: 4000,
          createdAt: at('2026-11-19', '14:00'),
        });
        // Quinta da semana anterior (12/11): a comparacao do ontem.
        await order({
          ...quiet,
          status: OrderStatus.DELIVERED,
          totalCents: 3000,
          createdAt: at('2026-11-12', '20:00'),
        });
        // Antes da meia-noite local de ontem (UTC ja e 19/11): nao e ontem.
        await order({
          ...quiet,
          status: OrderStatus.DELIVERED,
          totalCents: 8888,
          createdAt: at('2026-11-18', '23:30'),
        });
      });

      // OUTRA CONTA, com venda e aviso hoje, nunca entra.
      const foreign = await newTenant('Conta vizinha');
      await harness.runInTenant(foreign, async () => {
        const branch = await newBranch(foreign, 'Vizinha');
        const product = await prisma.product.create({
          data: {
            tenantId: foreign,
            branchId: branch.id,
            name: 'Margherita',
            priceCents: 1000,
          },
        });
        const id = await order({
          tenantId: foreign,
          branchId: branch.id,
          status: OrderStatus.SENT,
          totalCents: 100_000,
          createdAt: at(TODAY, '20:00'),
          items: [{ productId: product.id, quantity: 50 }],
        });
        await prisma.operationalAlert.create({
          data: {
            tenantId: foreign,
            branchId: branch.id,
            severity: AlertSeverity.CRITICAL,
            type: ORDER_READY_OVERDUE,
            title: 'Pronto atrasado',
            message: 'Aviso de outra conta que nunca pode aparecer aqui.',
            entity: 'Order',
            entityId: id,
          },
        });
      });
    });

    const owner = () => jwt(tenantId, branchId, ownerId);

    it('bootstrap: forma do contrato, can completo, marcas e regiao', () =>
      harness.runInTenant(tenantId, async () => {
        const body = await reads.bootstrap(
          owner(),
          { id: ownerId, name: 'Dona Rosa', email: 'rosa@mawall.invalid' },
          FULL,
        );
        expect(Object.keys(body).sort()).toEqual(
          [
            'appVersion',
            'branch',
            'brands',
            'can',
            'region',
            'serverTime',
            'user',
          ].sort(),
        );
        expect(body.user).toEqual({
          id: ownerId,
          name: 'Dona Rosa',
          email: 'rosa@mawall.invalid',
        });
        expect(body.branch).toEqual({ id: branchId, name: 'Casa Centro' });
        expect(body.region).toEqual({
          timeZone: TZ,
          currency: 'BRL',
          locale: 'pt-BR',
        });
        expect(body.can).toEqual({
          sales: true,
          orders: true,
          menu: true,
          menuEdit: true,
          stores: true,
          storesPause: true,
          partnerPause: true,
          alerts: true,
          alertsAct: true,
          settings: true,
        });
        expect(body.brands).toEqual([
          {
            id: pizzaId,
            name: 'Pizza da Casa',
            logoUrl: 'https://cdn.mawall.invalid/pizza.png',
            isActive: true,
          },
          {
            id: burgerId,
            name: 'Burger da Casa',
            logoUrl: null,
            isActive: true,
          },
        ]);
        expect(body.appVersion).toMatch(/^(dev|[0-9a-f]{7})$/);
        expect(Number.isFinite(Date.parse(body.serverTime))).toBe(true);
      }));

    it('home: vendido, pedidos, ticket, cancelados, comparacao, horas, ativos, ranking', () =>
      harness.runInTenant(tenantId, async () => {
        const home = await homeAt(NOW_MS, () => reads.home(owner(), FULL));
        expect(home.day).toBe(TODAY);
        expect(home.asOf).toBe(new Date(NOW_MS).toISOString());
        expect(home.open.state).toBe('closed');
        // 5000 + 3000 + 3000 (mesa pelos itens) + 4000 + 2500.
        expect(home.sales.revenueCents).toBe(17_500);
        expect(home.sales.orders).toBe(5);
        expect(home.sales.avgTicketCents).toBe(3_500);
        expect(home.sales.cancelled).toBe(1);
        expect(home.sales.compare).toEqual({
          label: 'sexta passada',
          untilNowCents: 2_000,
          totalCents: 8_000,
        });
        // Da hora da primeira venda (18 h, hoje ou sexta passada) ate agora (20 h).
        expect(home.sales.hours).toEqual([
          { h: '2026-11-20T21:00:00.000Z', cents: 8_000, orders: 2 },
          { h: '2026-11-20T22:00:00.000Z', cents: 3_000, orders: 1 },
          { h: '2026-11-20T23:00:00.000Z', cents: 6_500, orders: 2 },
        ]);
        expect(home.live).toEqual({ active: 2, late: 1 });
        expect(home.hot).toEqual([
          {
            productId: margheritaId,
            name: 'Margherita',
            thumbUrl: 'https://cdn.mawall.invalid/m.jpg',
            qty: 5,
          },
          {
            productId: products.fries,
            name: 'Fritas',
            thumbUrl: null,
            qty: 4,
          },
          {
            productId: products.soda,
            name: 'Refrigerante',
            thumbUrl: null,
            qty: 2,
          },
        ]);
        expect(home.yesterday).toBeNull();
        // Avisos: os dois desta filial, o critico primeiro; o da vizinha nao.
        expect(home.need.open).toBe(2);
        expect(home.need.top.map((need) => need.kind)).toEqual([
          'late_order',
          'late_order',
        ]);
        expect(home.need.top[0].severity).toBe('critical');
        expect(home.need.top[0].title).toBe('Pedido passou do prazo');
        expect(home.need.top[0].target).toEqual({ type: 'order', id: t4 });
        // Lojas: duas marcas ligadas, a loja online fora do horario.
        expect(home.stores.total).toBe(2);
        expect(home.stores.selling).toBe(0);
        expect(
          home.stores.issues.map((issue) => [issue.storeId, issue.channel]),
        ).toEqual([
          [pizzaId, 'online'],
          [burgerId, 'online'],
        ]);
      }));

    it('home por marca: so a marca, e `main` so o que nao tem marca', () =>
      harness.runInTenant(tenantId, async () => {
        const pizza = await homeAt(NOW_MS, () =>
          reads.home(owner(), FULL, pizzaId),
        );
        expect(pizza.sales.revenueCents).toBe(9_000);
        expect(pizza.sales.orders).toBe(2);
        expect(pizza.sales.avgTicketCents).toBe(4_500);
        expect(pizza.sales.cancelled).toBe(1);
        expect(pizza.sales.compare).toEqual({
          label: 'sexta passada',
          untilNowCents: 2_000,
          totalCents: 2_000,
        });
        expect(pizza.sales.hours).toEqual([
          { h: '2026-11-20T21:00:00.000Z', cents: 5_000, orders: 1 },
          { h: '2026-11-20T22:00:00.000Z', cents: 0, orders: 0 },
          { h: '2026-11-20T23:00:00.000Z', cents: 4_000, orders: 1 },
        ]);
        expect(pizza.live).toEqual({ active: 1, late: 1 });
        expect(pizza.hot.map((row) => [row.name, row.qty])).toEqual([
          ['Margherita', 3],
          ['Calabresa', 1],
        ]);
        expect(pizza.stores.total).toBe(1);
        expect(pizza.stores.issues.map((issue) => issue.storeId)).toEqual([
          pizzaId,
        ]);

        const main = await homeAt(NOW_MS, () =>
          reads.home(owner(), FULL, 'main'),
        );
        expect(main.sales.revenueCents).toBe(3_000);
        expect(main.sales.orders).toBe(1);
        expect(main.sales.cancelled).toBe(0);
        expect(main.sales.compare).toBeNull();
        expect(main.sales.hours).toEqual([
          { h: '2026-11-20T22:00:00.000Z', cents: 3_000, orders: 1 },
          { h: '2026-11-20T23:00:00.000Z', cents: 0, orders: 0 },
        ]);
        expect(main.live).toEqual({ active: 0, late: 0 });
        expect(main.hot.map((row) => [row.name, row.qty])).toEqual([
          ['Margherita', 2],
        ]);
      }));

    it('home sem venda hoje: `yesterday` e o dia de ontem inteiro, no fuso da loja', () =>
      harness.runInTenant(tenantId, async () => {
        const home = await homeAt(NOW_MS, () =>
          reads.home(jwt(tenantId, quietBranchId, ownerId), FULL),
        );
        expect(home.sales.revenueCents).toBe(0);
        expect(home.sales.orders).toBe(0);
        expect(home.sales.compare).toBeNull();
        expect(home.sales.hours).toEqual([
          { h: '2026-11-20T23:00:00.000Z', cents: 0, orders: 0 },
        ]);
        expect(home.hot).toEqual([]);
        expect(home.live).toEqual({ active: 0, late: 0 });
        expect(home.yesterday).toEqual({
          revenueCents: 4_000,
          orders: 2,
          compareCents: 3_000,
        });
      }));

    it('home com permissoes parciais: cada bloco so com a permissao dele', () =>
      harness.runInTenant(tenantId, async () => {
        const without = (key: string) => FULL.filter((item) => item !== key);
        const noMoney = await homeAt(NOW_MS, () =>
          reads.home(owner(), without('report.view')),
        );
        expect(noMoney.sales).toEqual({
          revenueCents: 0,
          orders: 0,
          avgTicketCents: 0,
          cancelled: 0,
          compare: null,
          hours: [],
        });
        expect(noMoney.hot).toEqual([]);
        expect(noMoney.yesterday).toBeNull();
        expect(noMoney.live).toEqual({ active: 2, late: 1 });

        const noOrders = await homeAt(NOW_MS, () =>
          reads.home(owner(), without('order.view')),
        );
        expect(noOrders.live).toEqual({ active: 0, late: 0 });
        expect(noOrders.sales.revenueCents).toBe(17_500);

        const noAlerts = await homeAt(NOW_MS, () =>
          reads.home(owner(), without('alert.view')),
        );
        expect(noAlerts.need).toEqual({ open: 0, top: [] });

        const noStores = await homeAt(NOW_MS, () =>
          reads.home(owner(), without('settings.view')),
        );
        expect(noStores.stores).toEqual({ selling: 0, total: 0, issues: [] });

        const quietNoMoney = await homeAt(NOW_MS, () =>
          reads.home(
            jwt(tenantId, quietBranchId, ownerId),
            without('report.view'),
          ),
        );
        expect(quietNoMoney.yesterday).toBeNull();
      }));

    it('home pelo controller: ETag forte, 304, e corpo novo quando o dado muda', () =>
      harness.runInTenant(tenantId, async () => {
        const user = owner();
        const first = fakeResponse();
        const body = await homeAt(NOW_MS, () =>
          controller.home(
            user,
            FULL,
            { brandId: burgerId },
            request(),
            first.response as never,
          ),
        );
        expect(body?.sales.revenueCents).toBe(5_500);
        const etag = first.headers.get('etag') as string;
        expect(etag).toMatch(/^"[A-Za-z0-9_-]{32}"$/);
        expect(first.headers.get('cache-control')).toBe('private, no-cache');
        expect(first.state.status).toBe(200);

        // Mesmo conteudo 6 s depois (cache vencido, `asOf` novo): 304.
        const again = fakeResponse();
        const notModified = await homeAt(NOW_MS + 6_000, () =>
          controller.home(
            user,
            FULL,
            { brandId: burgerId },
            request(etag),
            again.response as never,
          ),
        );
        expect(notModified).toBeUndefined();
        expect(again.state.status).toBe(304);
        expect(again.headers.get('etag')).toBe(etag);

        // Venda nova: outro ETag e o corpo inteiro.
        await order({
          tenantId,
          branchId,
          brandId: burgerId,
          status: OrderStatus.DELIVERED,
          totalCents: 1_000,
          createdAt: at(TODAY, '20:25'),
        });
        const changed = fakeResponse();
        const fresh = await homeAt(NOW_MS + 12_000, () =>
          controller.home(
            user,
            FULL,
            { brandId: burgerId },
            request(etag),
            changed.response as never,
          ),
        );
        expect(changed.state.status).toBe(200);
        expect(fresh?.sales.revenueCents).toBe(6_500);
        expect(changed.headers.get('etag')).not.toBe(etag);
      }));
  });

  /* ============================================================= lojas */

  describe('lojas: estado, prazo e quem pausou so com prova', () => {
    let tenantId = '';
    let branchId = '';
    let ownerId = '';
    let pizzaId = '';
    let burgerId = '';
    let oldId = '';
    let pizzaUntil: Date;
    let burgerUntil: Date;
    let auditAt: Date;

    beforeAll(async () => {
      tenantId = await newTenant('Casa das lojas');
      await harness.runInTenant(tenantId, async () => {
        branchId = (await newBranch(tenantId, 'Casa Lojas')).id;
        ownerId = (await newOwner(tenantId, branchId, 'Dona Rosa')).id;
        const now = Date.now();
        pizzaUntil = new Date(now + 30 * 60_000);
        burgerUntil = new Date(now + 20 * 60_000);
        pizzaId = (
          await prisma.brand.create({
            data: {
              tenantId,
              branchId,
              name: 'Pizza',
              publicPausedUntil: pizzaUntil,
            },
          })
        ).id;
        burgerId = (
          await prisma.brand.create({
            data: {
              tenantId,
              branchId,
              name: 'Burger',
              publicPausedUntil: burgerUntil,
            },
          })
        ).id;
        oldId = (
          await prisma.brand.create({
            data: { tenantId, branchId, name: 'Antiga', isActive: false },
          })
        ).id;
        // A prova da pausa da Pizza: quem e quando, com o MESMO prazo.
        auditAt = new Date(now - 5 * 60_000);
        await prisma.auditLog.create({
          data: {
            tenantId,
            branchId,
            userId: ownerId,
            action: 'storefront.brand_paused',
            entity: 'Brand',
            entityId: pizzaId,
            after: { until: pizzaUntil.toISOString(), minutes: 30 },
            createdAt: auditAt,
          },
        });
        // Uma pausa VELHA da Burger, com outro prazo: nao prova a atual.
        await prisma.auditLog.create({
          data: {
            tenantId,
            branchId,
            userId: ownerId,
            action: 'storefront.brand_paused',
            entity: 'Brand',
            entityId: burgerId,
            after: {
              until: new Date(now - 60 * 60_000).toISOString(),
              minutes: 10,
            },
            createdAt: new Date(now - 70 * 60_000),
          },
        });
        // A loja principal existe como loja porque tem iFood sem marca.
        await prisma.integrationConnection.create({
          data: {
            tenantId,
            branchId,
            provider: 'ifood',
            displayName: 'iFood principal',
            mode: IntegrationMode.READ_ONLY,
            status: IntegrationConnectionStatus.ACTIVE,
            config: { merchantId: randomUUID() },
          },
        });
      });
    });

    it('stores: marcas na ordem, principal, desligada; pausa com e sem prova', () =>
      harness.runInTenant(tenantId, async () => {
        const view = await reads.storesView(
          jwt(tenantId, branchId, ownerId),
          FULL,
        );
        expect(view.closesAt).toBeNull();
        expect(view.stores.map((store) => [store.id, store.name])).toEqual([
          [pizzaId, 'Pizza'],
          [burgerId, 'Burger'],
          ['main', 'Casa Lojas'],
          [oldId, 'Antiga'],
        ]);
        const [pizza, burger, main, old] = view.stores;
        expect(shape(channel(pizza, 'online'))).toEqual({
          key: 'online',
          state: 'paused',
          until: pizzaUntil.toISOString(),
          since: auditAt.toISOString(),
          byName: 'Dona Rosa',
          canPause: true,
          canReopen: true,
          note: null,
        });
        expect(shape(channel(burger, 'online'))).toEqual({
          key: 'online',
          state: 'paused',
          until: burgerUntil.toISOString(),
          since: null,
          byName: null,
          canPause: true,
          canReopen: true,
          note: null,
        });
        expect(shape(channel(main, 'online'))).toEqual({
          key: 'online',
          state: 'closed',
          until: null,
          since: null,
          byName: null,
          canPause: true,
          canReopen: false,
          note: NOTE.onlineOutsideHours,
        });
        expect(channel(main, 'ifood')?.state).toBe('open');
        expect(channel(main, 'ifood')?.canPause).toBe(true);
        expect(channel(main, 'ifood')?.canReopen).toBe(false);
        expect(pizza.channels.map((item) => item.key)).toEqual(['online']);
        expect(shape(channel(old, 'online'))).toEqual({
          key: 'online',
          state: 'offline',
          until: null,
          since: null,
          byName: null,
          canPause: false,
          canReopen: false,
          note: NOTE.onlineOff,
        });
      }));

    it('stores sem permissao de pausar: ninguem oferece pausar nem reabrir', () =>
      harness.runInTenant(tenantId, async () => {
        const view = await reads.storesView(jwt(tenantId, branchId, ownerId), [
          'settings.view',
        ]);
        for (const store of view.stores) {
          for (const item of store.channels) {
            expect([store.id, item.key, item.canPause, item.canReopen]).toEqual(
              [store.id, item.key, false, false],
            );
          }
        }
      }));

    it('stores pelo controller: ETag e 304', () =>
      harness.runInTenant(tenantId, async () => {
        const user = jwt(tenantId, branchId, ownerId);
        const first = fakeResponse();
        const body = await controller.stores(
          user,
          FULL,
          request(),
          first.response as never,
        );
        expect(body?.stores).toHaveLength(4);
        const etag = first.headers.get('etag') as string;
        expect(first.headers.get('cache-control')).toBe('private, no-cache');
        const again = fakeResponse();
        const second = await controller.stores(
          user,
          FULL,
          request(etag),
          again.response as never,
        );
        expect(second).toBeUndefined();
        expect(again.state.status).toBe(304);
      }));
  });

  /* ==================================================== pausar e reabrir */

  describe('pausar e reabrir a loja online', () => {
    let tenantId = '';
    let branchId = '';
    let ownerId = '';
    let pizzaId = '';
    let burgerId = '';
    let mainConnectionId = '';
    let pizzaConnectionId = '';

    beforeAll(async () => {
      tenantId = await newTenant('Casa das pausas');
      await harness.runInTenant(tenantId, async () => {
        branchId = (await newBranch(tenantId, 'Casa Pausas')).id;
        ownerId = (await newOwner(tenantId, branchId, 'Seu Joao')).id;
        pizzaId = (
          await prisma.brand.create({
            data: { tenantId, branchId, name: 'Pizza' },
          })
        ).id;
        burgerId = (
          await prisma.brand.create({
            data: { tenantId, branchId, name: 'Burger' },
          })
        ).id;
        // Conexoes VIVAS e com autoridade de comando: se a escrita da loja
        // online vazasse para o parceiro, ela sairia de verdade (no adaptador).
        for (const brandId of [null, pizzaId]) {
          const connection = await prisma.integrationConnection.create({
            data: {
              tenantId,
              branchId,
              brandId,
              provider: 'ifood',
              displayName: brandId ? 'iFood Pizza' : 'iFood principal',
              mode: IntegrationMode.READ_ONLY,
              status: IntegrationConnectionStatus.ACTIVE,
              config: { merchantId: randomUUID() },
            },
          });
          await prisma.integrationAuthorityPolicy.create({
            data: {
              tenantId,
              branchId,
              connectionId: connection.id,
              entityType: 'ORDER',
              authorityMode: IntegrationAuthorityMode.ASSISTED_WRITE,
              reason: 'fixture do app do dono',
            },
          });
          if (brandId) pizzaConnectionId = connection.id;
          else mainConnectionId = connection.id;
        }
      });
    });

    const owner = () => jwt(tenantId, branchId, ownerId);
    const pausedUntil = () =>
      Promise.all([
        prisma.brand.findMany({
          where: { tenantId, branchId },
          select: { id: true, publicPausedUntil: true },
        }),
        prisma.branchSettings.findFirst({
          where: { tenantId, branchId },
          select: { mainStorePausedUntil: true, publicStorePausedUntil: true },
        }),
      ]).then(([brands, settings]) => ({
        pizza: brands.find((brand) => brand.id === pizzaId)?.publicPausedUntil,
        burger: brands.find((brand) => brand.id === burgerId)
          ?.publicPausedUntil,
        main: settings?.mainStorePausedUntil ?? null,
        branch: settings?.publicStorePausedUntil ?? null,
      }));
    const interruptionAudits = () =>
      prisma.auditLog.count({
        where: {
          tenantId,
          branchId,
          action: { startsWith: 'channel_merchant.interruption' },
        },
      });

    let firstResult: Awaited<ReturnType<OwnerWriteService['pause']>>;
    let pizzaPausedAt: Date | null | undefined;

    it('pausar so a loja online da Pizza grava a pausa dela e de mais nenhuma', () =>
      harness.runInTenant(tenantId, async () => {
        const createdBefore = wire.created.length;
        const before = Date.now();
        const dto = {
          storeIds: [pizzaId],
          channels: ['online' as const],
          minutes: 30,
        };
        firstResult = await writes.pause(owner(), FULL, dto, 'pause-pizza-1');
        const after = Date.now();
        expect(firstResult.results).toHaveLength(1);
        const row = firstResult.results[0];
        expect([
          row.storeId,
          row.channel,
          row.ok,
          row.state,
          row.error,
        ]).toEqual([pizzaId, 'online', true, 'paused', null]);
        const until = Date.parse(row.until as string);
        expect(until).toBeGreaterThanOrEqual(before + 30 * 60_000);
        expect(until).toBeLessThanOrEqual(after + 30 * 60_000);

        const db = await pausedUntil();
        pizzaPausedAt = db.pizza;
        expect(db.pizza?.toISOString()).toBe(row.until);
        expect(db.burger).toBeNull();
        expect(db.main).toBeNull();
        expect(db.branch).toBeNull();
        // Nada no parceiro (D1).
        expect(wire.created.length).toBe(createdBefore);
        expect(await interruptionAudits()).toBe(0);
        const audits = await prisma.auditLog.findMany({
          where: { tenantId, branchId, action: 'storefront.brand_paused' },
          select: { entityId: true, userId: true },
        });
        expect(audits).toEqual([{ entityId: pizzaId, userId: ownerId }]);

        // A lista devolvida bate com uma releitura.
        const reread = await reads.storesView(owner(), FULL);
        expect(storeSummary(firstResult.stores)).toEqual(storeSummary(reread));
        expect(storeSummary(reread)).toEqual([
          { id: pizzaId, channels: ['online:paused', 'ifood:open'] },
          { id: burgerId, channels: ['online:closed'] },
          { id: 'main', channels: ['online:closed', 'ifood:open'] },
        ]);
        const pizzaOnline = channel(reread.stores[0], 'online');
        expect(pizzaOnline?.until).toBe(row.until);
        expect(pizzaOnline?.byName).toBe('Seu Joao');
        expect(channel(firstResult.stores.stores[0], 'online')?.until).toBe(
          row.until,
        );
      }));

    it('a mesma Idempotency-Key devolve as mesmas linhas e nao escreve de novo', () =>
      harness.runInTenant(tenantId, async () => {
        const dto = {
          storeIds: [pizzaId],
          channels: ['online' as const],
          minutes: 30,
        };
        const replay = await writes.pause(owner(), FULL, dto, 'pause-pizza-1');
        expect(replay.results).toEqual(firstResult.results);
        const db = await pausedUntil();
        expect(db.pizza?.toISOString()).toBe(pizzaPausedAt?.toISOString());
        expect(
          await prisma.auditLog.count({
            where: { tenantId, branchId, action: 'storefront.brand_paused' },
          }),
        ).toBe(1);
        expect(
          await prisma.idempotencyKey.count({
            where: { tenantId, key: 'pause-pizza-1' },
          }),
        ).toBe(1);

        // A mesma chave com outro pedido e recusada.
        await expect(
          writes.pause(owner(), FULL, { ...dto, minutes: 45 }, 'pause-pizza-1'),
        ).rejects.toBeInstanceOf(BadRequestException);
      }));

    it('pausar a loja online da principal NAO cria nada no parceiro (D1)', () =>
      harness.runInTenant(tenantId, async () => {
        const createdBefore = wire.created.length;
        const result = await writes.pause(
          owner(),
          FULL,
          { storeIds: ['main'], channels: ['online'], minutes: 15 },
          'pause-main-1',
        );
        expect(
          result.results.map((row) => [
            row.storeId,
            row.channel,
            row.ok,
            row.state,
          ]),
        ).toEqual([['main', 'online', true, 'paused']]);
        const db = await pausedUntil();
        expect(db.main?.toISOString()).toBe(result.results[0].until);
        expect(db.branch).toBeNull();
        expect(db.burger).toBeNull();
        expect(db.pizza?.toISOString()).toBe(pizzaPausedAt?.toISOString());
        expect(wire.created.length).toBe(createdBefore);
        expect(wire.pauses.get(mainConnectionId) ?? []).toEqual([]);
        expect(await interruptionAudits()).toBe(0);
        const main = result.stores.stores.find((store) => store.id === 'main');
        expect(channel(main, 'online')?.state).toBe('paused');
        expect(channel(main, 'ifood')?.state).toBe('open');
      }));

    it('ate o fechamento sem horario cadastrado: erro previsto e nada gravado', () =>
      harness.runInTenant(tenantId, async () => {
        const error = await writes
          .pause(
            owner(),
            FULL,
            { storeIds: [burgerId], channels: ['online'], untilClose: true },
            'pause-until-close',
          )
          .then(
            () => null,
            (caught: unknown) => caught,
          );
        expect(error).toBeInstanceOf(BadRequestException);
        expect(
          (error as BadRequestException).getResponse() as { code: string },
        ).toMatchObject({ code: 'OWNER_PAUSE_NO_CLOSING_TIME' });
        expect((await pausedUntil()).burger).toBeNull();
        expect(
          await prisma.idempotencyKey.count({
            where: { tenantId, key: 'pause-until-close' },
          }),
        ).toBe(0);
      }));

    it('pausar o iFood da Pizza vai so na conexao dela, e a releitura prova quem pausou', () =>
      harness.runInTenant(tenantId, async () => {
        const createdBefore = wire.created.length;
        const result = await writes.pause(
          owner(),
          FULL,
          { storeIds: [pizzaId], channels: ['ifood'], minutes: 30 },
          'pause-pizza-ifood',
        );
        const row = result.results[0];
        expect([row.storeId, row.channel, row.ok, row.state]).toEqual([
          pizzaId,
          'ifood',
          true,
          'paused',
        ]);
        expect(wire.created.slice(createdBefore)).toEqual([
          {
            connectionId: pizzaConnectionId,
            description: 'Pausa pelo MaWall',
          },
        ]);
        expect(wire.pauses.get(mainConnectionId) ?? []).toEqual([]);
        const reread = await reads.storesView(owner(), FULL);
        const ifood = channel(
          reread.stores.find((store) => store.id === pizzaId),
          'ifood',
        );
        expect(ifood?.state).toBe('paused');
        expect(ifood?.byName).toBe('Seu Joao');
        expect(ifood?.canReopen).toBe(true);
        const created = await prisma.auditLog.findFirst({
          where: {
            tenantId,
            branchId,
            action: 'channel_merchant.interruption_created',
          },
          select: { createdAt: true, entityId: true },
        });
        expect(created?.entityId).toBe(pizzaConnectionId);
        expect(ifood?.since).toBe(created?.createdAt.toISOString());
        // A loja online da Pizza continua como estava.
        expect((await pausedUntil()).pizza?.toISOString()).toBe(
          pizzaPausedAt?.toISOString(),
        );
      }));

    it('reabrir: limpa so o canal pedido; o resultado bate com a releitura', () =>
      harness.runInTenant(tenantId, async () => {
        const online = await writes.reopen(
          owner(),
          FULL,
          { storeIds: [pizzaId], channels: ['online'] },
          'reopen-pizza-online',
        );
        expect(
          online.results.map((row) => [
            row.storeId,
            row.channel,
            row.ok,
            row.state,
            row.until,
          ]),
        ).toEqual([[pizzaId, 'online', true, 'closed', null]]);
        let db = await pausedUntil();
        expect(db.pizza).toBeNull();
        expect(db.main).not.toBeNull();
        expect(wire.pauses.get(pizzaConnectionId)).toHaveLength(1);
        expect(storeSummary(online.stores)).toEqual(
          storeSummary(await reads.storesView(owner(), FULL)),
        );

        const deletedBefore = wire.deleted.length;
        const ifood = await writes.reopen(
          owner(),
          FULL,
          { storeIds: [pizzaId], channels: ['ifood'] },
          'reopen-pizza-ifood',
        );
        expect(
          ifood.results.map((row) => [
            row.storeId,
            row.channel,
            row.ok,
            row.state,
          ]),
        ).toEqual([[pizzaId, 'ifood', true, 'open']]);
        expect(
          wire.deleted.slice(deletedBefore).map((row) => row.connectionId),
        ).toEqual([pizzaConnectionId]);
        expect(wire.pauses.get(pizzaConnectionId)).toEqual([]);

        const main = await writes.reopen(
          owner(),
          FULL,
          { storeIds: ['main'], channels: ['online'] },
          'reopen-main-online',
        );
        expect(main.results.map((row) => [row.ok, row.state])).toEqual([
          [true, 'closed'],
        ]);
        db = await pausedUntil();
        expect(db.main).toBeNull();
        expect(db.pizza).toBeNull();
        expect(db.burger).toBeNull();
        const reread = await reads.storesView(owner(), FULL);
        expect(storeSummary(reread)).toEqual([
          { id: pizzaId, channels: ['online:closed', 'ifood:open'] },
          { id: burgerId, channels: ['online:closed'] },
          { id: 'main', channels: ['online:closed', 'ifood:open'] },
        ]);
        expect(storeSummary(main.stores)).toEqual(storeSummary(reread));

        // Reabrir de novo com a mesma chave: mesmas linhas, nada escrito.
        const resumedAudits = await prisma.auditLog.count({
          where: {
            tenantId,
            branchId,
            action: 'storefront.main_store_resumed',
          },
        });
        const replay = await writes.reopen(
          owner(),
          FULL,
          { storeIds: ['main'], channels: ['online'] },
          'reopen-main-online',
        );
        expect(replay.results).toEqual(main.results);
        expect(
          await prisma.auditLog.count({
            where: {
              tenantId,
              branchId,
              action: 'storefront.main_store_resumed',
            },
          }),
        ).toBe(resumedAudits);
        expect(resumedAudits).toBe(1);
      }));

    it('o inicio desta casa le as pausas de verdade (sem cache velho depois de reabrir)', () =>
      harness.runInTenant(tenantId, async () => {
        const home: OwnerHome = await reads.home(owner(), FULL);
        expect(home.stores.total).toBe(3);
        // iFood da Pizza e da principal abertos no parceiro.
        expect(home.stores.selling).toBe(2);
      }));
  });
});
