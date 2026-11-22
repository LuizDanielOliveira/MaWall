import { NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import type { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  GeocodePrecisionSource,
  StorefrontSlugStatus,
  TenantLifecycleStatus,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { CouponsService } from '../coupons/coupons.service';
import { PrismaService } from '../database/prisma.service';
import { TenantContextService } from '../database/tenant-context.service';
import type { RoutingProvider } from '../delivery/routing-provider';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { StockService } from '../inventory/stock.service';
import { DirectOrderService } from '../orders/direct-order.service';
import type { PaymentChargesService } from '../payments/payment-charges.service';
import type { PublicStorefrontSignalsService } from '../observability/public-storefront-signals.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import { MetricsService } from '../observability/metrics.service';
import {
  DeliveryQuoteService,
  quoteInputsFingerprint,
} from './delivery-quote.service';
import { PublicMenuService } from './public-menu.service';
import { PublicOrderInboxService } from './public-order-inbox.service';
import { PublicOrderService } from './public-order.service';
import type {
  GeocodeRequest,
  ResolvedLocation,
} from './public-geocoding.service';
import { readPublicStoreStatus } from './branch-opening-hours.service';
import { PublicStoreResolverService } from './public-store-resolver.service';
import { PublicStoreController } from './public-store.controller';
import { QuoteQuotaService } from './quote-quota.service';
import { MemoryQuoteQuotaStore } from '../common/quota-window.store';
import { StorefrontAdminService } from './storefront-admin.service';
import { CategoriesService } from '../categories/categories.service';
import { DocumentsService } from '../documents/documents.service';
import { OrdersService } from '../orders/orders.service';
import { ReportsService } from '../reports/reports.service';
import { connectionProductScope } from '../integrations/connection-brand';
import { CouponsAdminService } from '../coupons/coupons-admin.service';
import { StorefrontBannersService } from './storefront-banners.service';
import { StorefrontStoriesService } from './storefront-stories.service';
import { StorefrontBrandsService } from './storefront-brands.service';
import { StorefrontFunnelService } from './storefront-funnel.service';
import {
  PUBLIC_STORE_UNAVAILABLE_CODE,
  StoreAccountGate,
} from './store-account-gate';
import { EntitlementsService } from '../commercial/entitlements.service';
import { PosCoreGate } from '../commercial/pos-core.gate';
import { DEFAULT_LOYALTY_TEASER } from './storefront-loyalty-teaser';

jest.setTimeout(45_000);

const tenantIds = new Set<string>();

function httpStatus(value: unknown): number {
  if (!value || typeof value !== 'object') {
    throw new TypeError('Expected an HTTP exception object.');
  }
  const getStatus: unknown = Reflect.get(value, 'getStatus');
  if (typeof getStatus !== 'function') {
    throw new TypeError('Expected an HTTP exception status method.');
  }
  const status: unknown = Reflect.apply(getStatus, value, []);
  if (typeof status !== 'number') {
    throw new TypeError('Expected a numeric HTTP exception status.');
  }
  return status;
}

/**
 * O corpo da excecao, lido por `Reflect` pelo mesmo motivo do `httpStatus`
 * acima: `HttpException` entra neste arquivo como TIPO, entao chamar o metodo
 * direto vira um diagnostico `no-unsafe-call` — e esse teto e DELIBERADO e
 * esta em zero na catraca de lint da API.
 */
function httpBody(value: unknown): unknown {
  if (!value || typeof value !== 'object') {
    throw new TypeError('Expected an HTTP exception object.');
  }
  const getResponse: unknown = Reflect.get(value, 'getResponse');
  if (typeof getResponse !== 'function') {
    throw new TypeError('Expected an HTTP exception body method.');
  }
  return Reflect.apply(getResponse, value, []);
}

/**
 * O storefront é a primeira superfície ANÔNIMA de escrita do sistema. Estes
 * testes cobrem as duas perguntas que decidem se ele pode existir:
 *
 *   1. Um estranho consegue ver ou tocar dados de outro restaurante?
 *   2. Um estranho consegue fazer a cozinha trabalhar?
 *
 * Ambas contra banco real. Mock não prova isolamento.
 */
describe('storefront publico', () => {
  let prisma: PrismaService;
  let tenantContext: TenantContextService;
  let resolver: PublicStoreResolverService;
  let menu: PublicMenuService;
  let orders: PublicOrderService;
  let quotes: DeliveryQuoteService;
  let coupons: CouponsService;
  /**
   * Teto agregado da cotacao paga. Contagem em memoria: esta suite prova
   * isolamento entre lojas no BANCO; o teto atravessando instancias e provado
   * contra Redis real em `quote-quota.redis.integration.spec.ts`.
   */
  let quoteQuota: QuoteQuotaService;
  let inbox: PublicOrderInboxService;
  let storefront: StorefrontAdminService;
  let idempotency: IdempotencyService;
  /** O dublê dos contadores, para as rotas montadas dentro dos casos. */
  let storefrontSignals: PublicStorefrontSignalsService;
  let config: ConfigService;
  /**
   * O PORTAO DA CONTA DO RESTAURANTE, REAL e contra o MESMO Postgres.
   *
   * Ele entra aqui e nao como duble por um motivo que so o banco responde: a
   * checagem le `Tenant` (modelo GLOBAL) e chama `EntitlementsService`, que
   * consulta `TenantSubscription` e `SubscriptionOverride` — e tudo isso
   * acontece DENTRO do escopo que o `PublicStoreGuard` vincula. Um duble
   * provaria que o controller chama alguem; so o servico de verdade prova que
   * essas consultas atravessam o guard de isolamento em vez de morrerem com
   * `TenantScopeRequiredError` no primeiro pedido de producao.
   *
   * As fixtures nascem SEM assinatura nenhuma, entao o eixo comercial cai na
   * falha-aberta B do `PosCoreGate` ("nunca houve contrato para vencer") e o
   * comportamento medido aqui continua sendo o de sempre.
   */
  let storeAccountGate: StoreAccountGate;

  /** Teste de integração inteiro sob um TenantScope exclusivo. */
  function ti(name: string, callback: () => Promise<void>) {
    it(name, () => tenantContext.runWithTenant(randomUUID(), callback));
  }

  /**
   * O roteador é o único ponto que sai da máquina. Fixado em 2 km de RUA para
   * que a taxa do teste seja verificável — e para provar que o número gravado
   * é o da rota, não o da linha reta.
   */
  const routing = {
    // `mockResolvedValue` e nao `async () => x`: `async` sem `await` dentro e
    // uma violacao de `require-await`, e o orcamento de lint da casa conta cada
    // uma. O duble responde exatamente a mesma coisa pelos dois caminhos.
    route: jest.fn().mockResolvedValue({
      geometry: [] as [number, number][],
      durationSec: 720,
      distanceMeters: 2_000,
      source: 'mapbox' as const,
      liveTraffic: true,
    }),
  } as unknown as RoutingProvider;

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    tenantContext = new TenantContextService();
    prisma = new PrismaService(configService(databaseUrl), tenantContext);
    await prisma.onModuleInit();
    resolver = new PublicStoreResolverService(prisma);
    menu = new PublicMenuService(prisma);

    config = configService(databaseUrl);
    const realtime = {
      emitToBranch: jest.fn(),
      emitToTenant: jest.fn(),
      emitToKitchen: jest.fn(),
      emitToBar: jest.fn(),
      emitToUser: jest.fn(),
    } as unknown as RealtimeService;

    /*
     * OS CONTADORES DO STOREFRONT — dublê, e obrigatório.
     *
     * Este arquivo montava os serviços com a lista de dependências ANTIGA, e o
     * `ts-jest` deste repositório roda em modo `isolatedModules`: ele transpila
     * sem checar tipo, então um construtor com um argumento a menos não vira
     * erro de compilação — vira `undefined` dentro do serviço e explode na
     * primeira chamada (`Cannot read properties of undefined (reading
     * 'ticketCreated')`). Medido antes desta correção: 12 dos 34 casos
     * falhavam, incluindo os quatro que provam a costura com a Central de
     * Rotas. O arquivo parecia cobertura e era vermelho.
     */
    const signals = {
      onPressure: jest.fn(),
      quoteWithoutCartSession: jest.fn(),
      ticketCreated: jest.fn(),
      ticketAccepted: jest.fn(),
      ticketRejectedByOperator: jest.fn(),
      orderRefusedByCap: jest.fn(),
      deliveryQuoteQuotaExhausted: jest.fn(),
    } as unknown as PublicStorefrontSignalsService;

    const charges = {
      refundSettledCharge: jest.fn(),
      settleMigratedCharges: jest.fn(),
    } as unknown as PaymentChargesService;

    storefrontSignals = signals;

    // O servico de cupom e o REAL, contra o mesmo Postgres: o que esta suite
    // prova sobre desconto e a conta fechando no banco, e um duble com
    // `jest.fn()` provaria apenas que o duble devolve o que foi combinado com
    // ele.
    coupons = new CouponsService(prisma);
    quotes = new DeliveryQuoteService(prisma, routing, config, coupons);
    quoteQuota = new QuoteQuotaService(
      new MemoryQuoteQuotaStore(),
      new MetricsService(),
    );
    // O aceite é o outro lado do link, e é onde o pedido anônimo vira comida.
    // Montado com os serviços REAIS: o que interessa provar aqui é que a
    // corrida nasce na mesma transação do `Order`, e um `DirectOrderService`
    // dublê não provaria nada disso.
    const audit = new AuditLogService(prisma);
    const settings = new SettingsService(prisma, audit, realtime);
    const stock = new StockService(prisma, audit, realtime, settings);
    const events = new DomainEventsService(prisma, config);
    idempotency = new IdempotencyService(prisma);
    const directOrders = new DirectOrderService(
      prisma,
      stock,
      settings,
      events,
      realtime,
      audit,
    );
    inbox = new PublicOrderInboxService(
      prisma,
      directOrders,
      realtime,
      audit,
      // Estorno do pré-pagamento: nenhum caso deste arquivo cobra antes do
      // aceite, então o dublê basta — e um `PaymentChargesService` real
      // arrastaria o cliente do provedor para uma suíte que prova isolamento.
      charges,
      signals,
      // O MESMO roteirizador da cotacao, e nao um dublê novo: a promessa
      // congelada do aceite (§A3/F5) mede a rota pelo mesmo caminho que
      // precificou a entrega, e um segundo dublê aqui poderia devolver 2 km
      // para a taxa e outra coisa para o prazo.
      routing,
      undefined,
      config,
      undefined,
      undefined,
      // O MESMO servico de cupom da cotacao: o aceite debita o cupom dentro da
      // transacao dele, e sem o servico o aceite de pedido com cupom falha
      // fechado.
      coupons,
    );
    // O aceite automatico do link chama o MESMO caminho do aceite humano, entao
    // o servico de pedido publico recebe o inbox REAL. Um duble aqui esconderia
    // justamente a costura que este arquivo existe para provar.
    orders = new PublicOrderService(
      prisma,
      menu,
      realtime,
      config,
      quotes,
      inbox,
      signals,
      // Cobranca Pix: nenhum caso desta suite emite pre-pagamento, e o
      // parametro existe aqui para que o PROXIMO (o cupom) caia na posicao
      // certa. Omitir o do meio e como um argumento vira o de outro em
      // silencio — `isolatedModules` nao acusa.
      charges,
      coupons,
    );

    storeAccountGate = new StoreAccountGate(
      prisma,
      new PosCoreGate(new EntitlementsService(prisma), prisma),
    );

    // O lado do DONO. Entra aqui porque `publicOrderAcceptsDelivery` só existe
    // de verdade se alguém conseguir ligá-lo pela tela: enquanto os testes
    // gravavam a coluna direto no banco, o único caminho de escrita da entrega
    // ficava sem prova nenhuma.
    storefront = new StorefrontAdminService(
      prisma,
      audit,
      resolver,
      quoteQuota,
      // O funil REAL, contra o mesmo Postgres. Ele so depende do prisma, e o
      // que a tela do dono le — visitas contadas aqui, pedidos contados da
      // tabela de tickets — nasce das mesmas linhas que esta suite grava; um
      // duble devolveria o numero combinado com ele e nao provaria nada.
      new StorefrontFunnelService(prisma),
    );
  });

  afterEach(async () => {
    if (tenantIds.size > 0) {
      for (const tenantId of tenantIds) {
        await tenantContext.runWithTenant(tenantId, async () => {
          const scope = { tenantId };
          // O event store e o outbox seguram o tenant por `onDelete: Restrict` — de
          // propósito: apagar um restaurante não pode apagar o histórico do que
          // aconteceu nele. Os testes de aceite escrevem nas duas tabelas (o
          // `Order` nasce de um evento), então a limpeza tem que passar por aqui
          // antes. Sem isto, o `deleteMany` abaixo falha e vaza tenant para o
          // teste seguinte.
          await prisma.outboxEvent.deleteMany({ where: scope });
          await prisma.eventStoreEntry.deleteMany({ where: scope });
          // `OrderItem` prende o `Product` por `Restrict`: um produto vendido não
          // some do catálogo por baixo de um pedido já emitido. Apagar os pedidos
          // primeiro é o que libera a cascata do tenant.
          await prisma.order.deleteMany({ where: scope });
          // A ficha prende o ingrediente por `Restrict`, igual ao pedido e o produto.
          await prisma.recipeItem.deleteMany({ where: scope });
          await prisma.stockMovement.deleteMany({ where: scope });
          await prisma.idempotencyKey.deleteMany({ where: scope });
          await prisma.tenant.deleteMany({ where: { id: tenantId } });
        });
      }
      tenantIds.clear();
    }
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  describe('apresentação do Clube por filial', () => {
    ti(
      'grava, recarrega e restaura a apresentação sem alterar a filial vizinha',
      async () => {
        const a = await seedStore(prisma, `club-${randomUUID()}`, 'Item');
        const siblingId = randomUUID();
        await prisma.branch.create({
          data: {
            id: siblingId,
            tenantId: a.tenantId,
            name: 'Vizinha',
            slug: `vizinha-${randomUUID()}`,
          },
        });
        await prisma.branchSettings.create({
          data: { tenantId: a.tenantId, branchId: siblingId },
        });
        const preset = {
          ...DEFAULT_LOYALTY_TEASER,
          title: 'Recompensas da filial',
          showRate: false,
        };
        await storefront.update(manager(a), { loyaltyTeaser: preset });
        expect((await storefront.get(manager(a))).loyaltyTeaser).toEqual(
          preset,
        );
        expect(
          (
            await storefront.get(
              manager({ tenantId: a.tenantId, branchId: siblingId }),
            )
          ).loyaltyTeaser,
        ).toEqual(DEFAULT_LOYALTY_TEASER);
        await storefront.update(manager(a), { scheduleEnabled: false });
        expect((await storefront.get(manager(a))).loyaltyTeaser).toEqual(
          preset,
        );
        await storefront.update(manager(a), { loyaltyTeaser: null });
        const row = await prisma.branchSettings.findFirst({
          where: { tenantId: a.tenantId, branchId: a.branchId },
          select: { publicLoyaltyTeaser: true },
        });
        expect(row?.publicLoyaltyTeaser).toBeNull();
        expect((await storefront.get(manager(a))).loyaltyTeaser).toEqual(
          DEFAULT_LOYALTY_TEASER,
        );
      },
    );

    ti(
      'o FK composto impede escrever a apresentação em uma filial de outro restaurante',
      async () => {
        const a = await seedStore(prisma, `club-a-${randomUUID()}`, 'Item A');
        const b = await seedStore(prisma, `club-b-${randomUUID()}`, 'Item B');
        await tenantContext.runWithTenant(a.tenantId, async () => {
          await expect(
            storefront.update(
              manager({ tenantId: a.tenantId, branchId: b.branchId }),
              {
                loyaltyTeaser: {
                  ...DEFAULT_LOYALTY_TEASER,
                  title: 'Não deve atravessar',
                },
              },
            ),
          ).rejects.toThrow();
          expect((await storefront.get(manager(a))).loyaltyTeaser).toEqual(
            DEFAULT_LOYALTY_TEASER,
          );
        });
        await tenantContext.runWithTenant(b.tenantId, async () => {
          expect((await storefront.get(manager(b))).loyaltyTeaser).toEqual(
            DEFAULT_LOYALTY_TEASER,
          );
        });
      },
    );

    ti(
      'o banco aceita objeto/reset e recusa array na coluna de apresentação',
      async () => {
        const a = await seedStore(prisma, `club-json-${randomUUID()}`, 'Item');
        await expect(
          prisma.branchSettings.updateMany({
            where: { tenantId: a.tenantId, branchId: a.branchId },
            data: { publicLoyaltyTeaser: [] },
          }),
        ).rejects.toThrow();
        expect((await storefront.get(manager(a))).loyaltyTeaser).toEqual(
          DEFAULT_LOYALTY_TEASER,
        );
      },
    );
  });

  describe('isolamento entre restaurantes', () => {
    ti(
      'serve apenas o cardapio da loja do slug, com filiais homonimas',
      async () => {
        // Os dois restaurantes têm `Branch.slug = 'centro'`. Isso é LEGAL: o
        // unique é `[tenantId, slug]`. É exatamente por isso que o endereço
        // público não pode ser derivado de `Branch.slug`.
        const a = await seedStore(prisma, 'pizzaria-do-ze', 'Pizza da casa');
        const b = await seedStore(prisma, 'pizzaria-da-ana', 'Pizza secreta');
        tenantIds.add(a.tenantId);
        tenantIds.add(b.tenantId);

        const resolution = await resolver.resolve('pizzaria-do-ze');
        expect(resolution.kind).toBe('store');
        if (resolution.kind !== 'store') return;

        const served = await tenantContext.runWithTenant(
          resolution.store.tenantId,
          async () => {
            return menu.build(resolution.store);
          },
        );

        const names = served.categories.flatMap((category) =>
          category.items.map((item) => item.name),
        );
        expect(names).toEqual(['Pizza da casa']);
        expect(names).not.toContain('Pizza secreta');
      },
    );

    ti('mostra produto SEM categoria em vez de esconder', async () => {
      const a = await seedStore(prisma, 'loja-sem-cat', 'Item solto');
      tenantIds.add(a.tenantId);
      // O sistema permite vender produto sem categoria — a tela de Cardápio diz
      // isso com todas as letras. Escondê-lo aqui fazia o restaurante ver
      // "1 produto visível" no admin e um cardápio VAZIO no link, sem
      // explicação nenhuma. Foi exatamente o que aconteceu em produção.
      await prisma.product.update({
        where: { id: a.productId },
        data: { categoryId: null },
      });

      const resolution = await resolver.resolve('loja-sem-cat');
      if (resolution.kind !== 'store') throw new Error('loja nao resolveu');
      const served = await tenantContext.runWithTenant(a.tenantId, async () => {
        return menu.build(resolution.store);
      });

      expect(
        served.categories.flatMap((category) =>
          category.items.map((item) => item.name),
        ),
      ).toEqual(['Item solto']);
      // Sem nenhuma categoria criada, a seção sintética é a única e não pode
      // se chamar "Outros" — não há um "principal" do qual ela seja sobra.
      expect(served.categories.map((category) => category.name)).toEqual([
        'Cardápio',
      ]);
    });

    ti('nao distingue slug inexistente de loja despublicada', async () => {
      const a = await seedStore(prisma, 'loja-fechada', 'Item');
      tenantIds.add(a.tenantId);
      await prisma.branch.update({
        where: { id: a.branchId },
        data: { publicOrderingEnabled: false },
      });

      // Mensagens idênticas: senão o endpoint vira um oráculo para varrer quais
      // restaurantes existem na plataforma e quais desligaram o link.
      const despublicada = await resolver
        .resolve('loja-fechada')
        .catch((error: unknown) => error as HttpException);
      const inexistente = await resolver
        .resolve('nunca-existiu')
        .catch((error: unknown) => error as HttpException);

      expect(despublicada.status).toBe(404);
      expect(despublicada.message).toBe(inexistente.message);
    });

    ti('mantem o link antigo valido depois da troca de nome', async () => {
      const a = await seedStore(prisma, 'nome-antigo', 'Item');
      tenantIds.add(a.tenantId);
      await prisma.branchStorefrontSlug.updateMany({
        where: { branchId: a.branchId },
        data: { status: StorefrontSlugStatus.RETIRED, retiredAt: new Date() },
      });
      await prisma.branchStorefrontSlug.create({
        data: {
          slug: 'nome-novo',
          tenantId: a.tenantId,
          branchId: a.branchId,
          createdBy: 'test',
        },
      });

      // Todo link já impresso, postado no Instagram e encaminhado no WhatsApp
      // aponta para o slug antigo. Perdê-los seria perder a base de clientes.
      await expect(resolver.resolve('nome-antigo')).resolves.toEqual({
        kind: 'moved',
        slug: 'nome-novo',
      });
    });

    ti(
      'impede um restaurante de reivindicar o slug aposentado de outro',
      async () => {
        const a = await seedStore(prisma, 'slug-disputado', 'Item');
        const b = await seedStore(prisma, 'outra-loja', 'Item');
        tenantIds.add(a.tenantId);
        tenantIds.add(b.tenantId);
        await prisma.branchStorefrontSlug.updateMany({
          where: { branchId: a.branchId },
          data: { status: StorefrontSlugStatus.RETIRED, retiredAt: new Date() },
        });

        // Se isto passasse, os pedidos, telefones e endereços dos clientes de A
        // chegariam ao concorrente.
        await expect(
          tenantContext.runWithTenant(b.tenantId, () =>
            prisma.branchStorefrontSlug.create({
              data: {
                slug: 'slug-disputado',
                tenantId: b.tenantId,
                branchId: b.branchId,
                createdBy: 'invasor',
              },
            }),
          ),
        ).rejects.toThrow();
      },
    );

    ti('so permite um slug ativo por filial', async () => {
      const a = await seedStore(prisma, 'loja-unica', 'Item');
      tenantIds.add(a.tenantId);

      // Sem o índice parcial, a filial acumularia vários endereços ativos e o
      // resolvedor passaria a depender de ordenação para escolher qual vale.
      await expect(
        prisma.branchStorefrontSlug.create({
          data: {
            slug: 'loja-unica-dois',
            tenantId: a.tenantId,
            branchId: a.branchId,
            createdBy: 'test',
          },
        }),
      ).rejects.toThrow();
    });
  });

  describe('pedido anonimo', () => {
    async function place(
      store: Awaited<ReturnType<typeof seedStore>>,
      overrides: Record<string, unknown> = {},
    ) {
      const resolution = await resolver.resolve(store.slug);
      if (resolution.kind !== 'store') throw new Error('loja nao resolveu');
      return tenantContext.runWithTenant(store.tenantId, async () => {
        return orders.create(
          resolution.store,
          {
            clientRequestId: randomUUID(),
            customerName: 'Maria',
            customerPhone: '11987654321',
            items: [{ productId: store.productId, quantity: 2 }],
            // Sem default no schema: o pedido precisa dizer como paga.
            fulfillment: 'PICKUP',
            paymentIntent: 'CASH_ON_DELIVERY',
            elapsedMs: 9_000,
            ...overrides,
          } as never,
          '203.0.113.10',
        );
      });
    }

    ti('NAO cria pedido, comanda, conta nem movimento de estoque', async () => {
      const a = await seedStore(prisma, 'loja-intake', 'Hamburguer');
      tenantIds.add(a.tenantId);

      const placed = await place(a);
      expect(placed.trackingToken).toHaveLength(43);
      expect(placed.totalCents).toBe(4_580);

      // O coração do desenho. `DirectOrderService` nasce IN_PREPARATION, cria
      // comanda e consome estoque na mesma transação — e com
      // `autoMarkProductUnavailableWithoutStock` ligado marcaria o produto como
      // esgotado para o SALÃO INTEIRO. Um robô deixaria a mesa 4 sem pedir.
      const scope = { tenantId: a.tenantId, branchId: a.branchId };
      expect({
        pedidos: await prisma.order.count({ where: scope }),
        comandas: await prisma.kitchenTicket.count({ where: scope }),
        contas: await prisma.bill.count({ where: scope }),
        estoque: await prisma.stockMovement.count({ where: scope }),
        tickets: await prisma.publicOrderTicket.count({ where: scope }),
      }).toEqual({
        pedidos: 0,
        comandas: 0,
        contas: 0,
        estoque: 0,
        tickets: 1,
      });
    });

    ti('recusa produto de outro restaurante sem gravar nada', async () => {
      const a = await seedStore(prisma, 'loja-alvo', 'Item A');
      const b = await seedStore(prisma, 'loja-vizinha', 'Item B');
      tenantIds.add(a.tenantId);
      tenantIds.add(b.tenantId);

      await expect(
        place(a, { items: [{ productId: b.productId, quantity: 1 }] }),
      ).rejects.toThrow('Um item da sacola acabou. Nada foi cobrado.');

      expect(
        await prisma.publicOrderTicket.count({
          where: { tenantId: a.tenantId, branchId: a.branchId },
        }),
      ).toBe(0);
    });

    ti('a isca responde como sucesso e nao grava', async () => {
      const a = await seedStore(prisma, 'loja-isca', 'Item');
      tenantIds.add(a.tenantId);

      const placed = await place(a, { website: 'http://spam.tld' });

      // Resposta indistinguível de sucesso: recusar ensinaria o autor do robô
      // a contornar a isca.
      expect(placed.status).toBe('PENDING_REVIEW');
      expect(placed.trackingToken).toHaveLength(43);
      expect(
        await prisma.publicOrderTicket.count({
          where: { tenantId: a.tenantId, branchId: a.branchId },
        }),
      ).toBe(0);
    });

    /*
     * TRES LOJAS, UMA OPERACAO. O cliente enxerga marcas separadas; cozinha,
     * rota e estoque sao da filial. O que so o banco prova: a FK da rota aceita
     * as duas marcas juntas, as duas baixam o MESMO ingrediente, e o indice
     * parcial ainda segura um endereco ativo por marca.
     */
    describe('marcas da mesma filial', () => {
      async function seedMarcas() {
        const loja = await seedStore(prisma, 'filial-marcas', 'Sem marca', {
          kitchenStation: true,
        });
        const scope = { tenantId: loja.tenantId, branchId: loja.branchId };
        return tenantContext.runWithTenant(loja.tenantId, async () => {
          const station = await prisma.kitchenStation.findFirstOrThrow({
            where: scope,
            select: { id: true },
          });
          await prisma.branchSettings.updateMany({
            where: scope,
            data: { stockConsumptionTiming: 'ON_ORDER_SENT' },
          });
          const queijo = await prisma.ingredient.create({
            data: {
              ...scope,
              name: 'Queijo',
              unit: 'KG',
              currentStock: 10,
            },
          });
          const marca = async (name: string, slug: string, item: string) => {
            const brand = await prisma.brand.create({
              data: { ...scope, name, logoUrl: `https://cdn.tld/${slug}.png` },
            });
            await prisma.branchStorefrontSlug.create({
              data: { ...scope, slug, brandId: brand.id, createdBy: 'seed' },
            });
            const category = await prisma.category.create({
              data: { ...scope, name: `Menu ${name}` },
            });
            await prisma.categoryBrand.create({
              data: { ...scope, categoryId: category.id, brandId: brand.id },
            });
            const product = await prisma.product.create({
              data: {
                ...scope,
                categoryId: category.id,
                kitchenStationId: station.id,
                name: item,
                priceCents: 3_000,
              },
            });
            const recipe = await prisma.recipe.create({
              data: { ...scope, productId: product.id },
            });
            await prisma.recipeItem.create({
              data: {
                ...scope,
                recipeId: recipe.id,
                ingredientId: queijo.id,
                quantity: 0.2,
              },
            });
            return { brandId: brand.id, slug, productId: product.id };
          };
          return {
            loja,
            scope,
            stationId: station.id,
            queijoId: queijo.id,
            pizza: await marca('Pizza da Vila', 'pizza-da-vila', 'Calabresa'),
            burger: await marca('Burger Bom', 'burger-bom', 'Cheddar'),
          };
        });
      }

      const noMenu = async (slug: string) => {
        const resolution = await resolver.resolve(slug);
        if (resolution.kind !== 'store') throw new Error('loja nao resolveu');
        const built = await tenantContext.runWithTenant(
          resolution.store.tenantId,
          () => menu.build(resolution.store),
        );
        return {
          store: resolution.store,
          itens: built.categories.flatMap((category) =>
            category.items.map((item) => item.name),
          ),
        };
      };

      ti(
        'cada endereco mostra a propria marca e so o proprio cardapio',
        async () => {
          const { pizza, burger, loja } = await seedMarcas();

          const naPizza = await noMenu(pizza.slug);
          const noBurger = await noMenu(burger.slug);
          const naFilial = await noMenu(loja.slug);

          expect(naPizza.store).toMatchObject({
            name: 'Pizza da Vila',
            brandId: pizza.brandId,
            logoUrl: `https://cdn.tld/${pizza.slug}.png`,
            branchId: loja.branchId,
          });
          expect(naPizza.itens).toEqual(['Calabresa']);
          expect(noBurger.itens).toEqual(['Cheddar']);
          // O endereco da filial nao muda de cara e continua com o cardapio inteiro.
          expect(naFilial.store).toMatchObject({
            name: 'Centro',
            brandId: null,
          });
          expect(naFilial.itens).toEqual(
            expect.arrayContaining(['Sem marca', ...noBurger.itens]),
          );
        },
      );

      ti(
        'a mesma categoria vende em duas marcas, sem produto duplicado',
        async () => {
          const { pizza, burger, loja, scope } = await seedMarcas();
          const marcas = new StorefrontBrandsService(
            prisma,
            { create: jest.fn() } as never,
            storefront,
          );
          const dono = manager(loja);
          await tenantContext.runWithTenant(loja.tenantId, async () => {
            const bebidas = await prisma.category.create({
              data: { ...scope, name: 'Bebidas' },
            });
            await prisma.categoryBrand.createMany({
              data: [pizza.brandId, burger.brandId].map((brandId) => ({
                ...scope,
                categoryId: bebidas.id,
                brandId,
              })),
            });
            await prisma.product.create({
              data: {
                ...scope,
                categoryId: bebidas.id,
                name: 'Guarana',
                priceCents: 700,
              },
            });
          });
          expect((await noMenu(pizza.slug)).itens).toContain('Guarana');
          expect((await noMenu(burger.slug)).itens).toContain('Guarana');

          // "Mesmo cardapio": tudo o que existe hoje entra na marca nova.
          const tudo = await tenantContext.runWithTenant(loja.tenantId, () =>
            marcas.create(dono, {
              name: 'Tudo Junto',
              slug: 'tudo-junto',
              menuMode: 'ALL',
            }),
          );
          const naFilial = await tenantContext.runWithTenant(
            loja.tenantId,
            () => prisma.category.count({ where: scope }),
          );
          expect(tudo.categoryCount).toBe(naFilial);

          // Outra filial nao empresta categoria, e a recusa nao deixa marca.
          await expect(
            tenantContext.runWithTenant(loja.tenantId, () =>
              marcas.create(dono, {
                name: 'Parte Alheia',
                slug: 'parte-alheia',
                menuMode: 'SOME',
                categoryIds: [randomUUID()],
              }),
            ),
          ).rejects.toThrow('Categoria nao encontrada');
          expect(
            await tenantContext.runWithTenant(loja.tenantId, () =>
              prisma.brand.count({ where: { ...scope, name: 'Parte Alheia' } }),
            ),
          ).toBe(0);

          // "Comecar do zero" nasce sem nada.
          const zero = await tenantContext.runWithTenant(loja.tenantId, () =>
            marcas.create(dono, { name: 'Zero', slug: 'zero-marca' }),
          );
          expect(zero.categoryCount).toBe(0);
        },
      );

      ti(
        'painel filtra pedidos e relatorios pela marca, e categoria troca de marcas',
        async () => {
          const { pizza, burger, loja, scope } = await seedMarcas();
          const dono = manager(loja);
          const ordersService = new OrdersService(
            prisma,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
          );
          const reports = new ReportsService(prisma);
          const categories = new CategoriesService(prisma, {
            emitToBranch: jest.fn(),
          } as never);
          // O dono gerencia a filial: escolhe em quais lojas a categoria aparece.
          const escolheLojas = { canChooseStores: true };

          await tenantContext.runWithTenant(loja.tenantId, async () => {
            for (const [brandId, totalCents] of [
              [pizza.brandId, 5_000],
              [burger.brandId, 3_000],
              [null, 1_000],
            ] as const) {
              await prisma.order.create({
                data: {
                  ...scope,
                  brandId,
                  channel: 'COUNTER',
                  status: 'DELIVERED',
                  subtotalCents: totalCents,
                  totalCents,
                  createdBy: 'seed',
                } as never,
              });
            }

            const lista = await ordersService.findAll(dono, {
              brandId: pizza.brandId,
            });
            const pedidos = 'data' in lista ? lista.data : lista;
            expect(pedidos).toHaveLength(1);

            // `none` e a loja principal: os pedidos sem marca.
            const daPrincipal = await ordersService.findAll(dono, {
              brandId: 'none',
            });
            expect(
              'data' in daPrincipal ? daPrincipal.data : daPrincipal,
            ).toHaveLength(1);
            const vendasDaPrincipal = await reports.channels(dono, {
              brandId: 'none',
            });
            expect(vendasDaPrincipal.totals.revenueCents).toBe(1_000);

            const resumoMarca = await ordersService.summary(dono, {
              brandId: burger.brandId,
            });
            const resumoTudo = await ordersService.summary(dono, {});
            expect(resumoMarca.total).toBe(1);
            expect(resumoTudo.total).toBe(3);

            const daMarca = await reports.channels(dono, {
              brandId: pizza.brandId,
            });
            expect(daMarca.totals.revenueCents).toBe(5_000);
            expect(daMarca.byBrand.map((row) => row.brandId)).toEqual([
              pizza.brandId,
            ]);

            const inteiro = await reports.channels(dono, {});
            expect(inteiro.totals.revenueCents).toBe(9_000);
            expect(inteiro.withoutBrand).toEqual({
              orders: 1,
              totalCents: 1_000,
            });

            // A categoria entra em duas marcas, sai de uma e fica sem nenhuma.
            const criada = await categories.create(
              dono,
              {
                name: 'Compartilhada',
                brandIds: [pizza.brandId, burger.brandId],
              },
              escolheLojas,
            );
            const marcasDela = async () =>
              (
                await prisma.categoryBrand.findMany({
                  where: { ...scope, categoryId: criada.id },
                  select: { brandId: true },
                })
              )
                .map((row) => row.brandId)
                .sort();
            expect(await marcasDela()).toEqual(
              [pizza.brandId, burger.brandId].sort(),
            );
            await categories.update(
              dono,
              criada.id,
              {
                brandIds: [burger.brandId],
              },
              escolheLojas,
            );
            expect(await marcasDela()).toEqual([burger.brandId]);
            // Mexer em outro campo nao mexe nas marcas.
            await categories.update(
              dono,
              criada.id,
              { sortOrder: 3 },
              escolheLojas,
            );
            expect(await marcasDela()).toEqual([burger.brandId]);
            await categories.update(
              dono,
              criada.id,
              { brandIds: [] },
              escolheLojas,
            );
            expect(await marcasDela()).toEqual([]);
            await expect(
              categories.create(
                dono,
                {
                  name: 'Marca alheia',
                  brandIds: [randomUUID()],
                },
                escolheLojas,
              ),
            ).rejects.toThrow('Marca nao encontrada');
          });
        },
      );

      ti(
        'dono cria a marca pela API; endereco tomado nao deixa marca orfa',
        async () => {
          const { pizza, loja, scope } = await seedMarcas();
          const audit = { create: jest.fn() } as never;
          const marcas = new StorefrontBrandsService(prisma, audit, storefront);
          const dono = manager(loja);

          const criada = await tenantContext.runWithTenant(loja.tenantId, () =>
            marcas.create(dono, {
              name: 'Sushi Sul',
              slug: 'sushi-sul',
              accentColor: '#112233',
            }),
          );
          expect(criada).toMatchObject({ slug: 'sushi-sul', categoryCount: 0 });

          await expect(
            tenantContext.runWithTenant(loja.tenantId, () =>
              marcas.create(dono, { name: 'Copia', slug: pizza.slug }),
            ),
          ).rejects.toThrow('Este endereco ja esta em uso');
          expect(
            await prisma.brand.count({ where: { ...scope, name: 'Copia' } }),
          ).toBe(0);

          // Trocar o endereco aposenta o antigo, que continua redirecionando.
          await tenantContext.runWithTenant(loja.tenantId, () =>
            marcas.update(dono, criada.id, { slug: 'sushi-do-sul' }),
          );
          expect(await resolver.resolve('sushi-sul')).toEqual({
            kind: 'moved',
            slug: 'sushi-do-sul',
          });

          // Marca desligada some da internet, sem derrubar as outras.
          await tenantContext.runWithTenant(loja.tenantId, () =>
            marcas.update(dono, criada.id, { isActive: false }),
          );
          await expect(resolver.resolve('sushi-do-sul')).rejects.toThrow();
          expect((await noMenu(pizza.slug)).itens).toEqual(['Calabresa']);

          // A cor da marca fica disponivel para o cabecalho da loja.
          await tenantContext.runWithTenant(loja.tenantId, () =>
            marcas.update(dono, pizza.brandId, { accentColor: '#AA0000' }),
          );
          expect((await noMenu(pizza.slug)).store.brandAccentColor).toBe(
            '#AA0000',
          );
        },
      );

      ti(
        'logo da marca so do armazenamento da casa; filial sabe das lojas no ar',
        async () => {
          const { pizza, loja } = await seedMarcas();
          const audit = { create: jest.fn() } as never;
          const media = {
            get: (key: string) =>
              key === 'MEDIA_PUBLIC_BASE_URL'
                ? 'https://cdn.mawall.tld'
                : undefined,
          } as never;
          const marcas = new StorefrontBrandsService(
            prisma,
            audit,
            storefront,
            media,
          );
          const dono = manager(loja);

          await tenantContext.runWithTenant(loja.tenantId, () =>
            marcas.update(dono, pizza.brandId, {
              logoUrl: 'https://cdn.mawall.tld/logo.png',
            }),
          );
          expect((await noMenu(pizza.slug)).store.logoUrl).toBe(
            'https://cdn.mawall.tld/logo.png',
          );
          await expect(
            tenantContext.runWithTenant(loja.tenantId, () =>
              marcas.update(dono, pizza.brandId, {
                logoUrl: 'https://outro-site.tld/logo.png',
              }),
            ),
          ).rejects.toThrow();
          expect((await noMenu(pizza.slug)).store.logoUrl).toBe(
            'https://cdn.mawall.tld/logo.png',
          );

          const contagem = () =>
            tenantContext.runWithTenant(
              loja.tenantId,
              async () => (await storefront.get(dono)).brandStoreCount,
            );
          expect(await contagem()).toBe(2);
          await tenantContext.runWithTenant(loja.tenantId, () =>
            marcas.update(dono, pizza.brandId, { isActive: false }),
          );
          expect(await contagem()).toBe(1);
        },
      );

      ti('cupom, banner e cardapio do parceiro respeitam a marca', async () => {
        const { pizza, burger, loja, scope } = await seedMarcas();
        await tenantContext.runWithTenant(loja.tenantId, async () => {
          await prisma.coupon.create({
            data: {
              ...scope,
              brandId: pizza.brandId,
              code: 'PIZZA10',
              type: 'PERCENT',
              percentOff: 10,
              active: true,
            } as never,
          });
          const naPizza = await coupons.quoteCoupon(
            { ...scope, brandId: pizza.brandId },
            {
              code: 'PIZZA10',
              subtotalCents: 5_000,
              fulfillment: 'PICKUP',
            } as never,
          );
          const noBurger = await coupons.quoteCoupon(
            { ...scope, brandId: burger.brandId },
            {
              code: 'PIZZA10',
              subtotalCents: 5_000,
              fulfillment: 'PICKUP',
            } as never,
          );
          expect(JSON.stringify(naPizza)).toContain('PIZZA10');
          expect(JSON.stringify(noBurger)).not.toContain('"discountCents":500');

          // A loja do iFood de uma marca so enxerga o cardapio dela.
          const daMarca = await prisma.product.findMany({
            where: {
              ...scope,
              ...connectionProductScope(burger.brandId),
            },
            select: { name: true },
          });
          expect(daMarca).toEqual([{ name: 'Cheddar' }]);
          const daFilial = await prisma.product.count({
            where: { ...scope, ...connectionProductScope(null) },
          });
          expect(daFilial).toBe(3);
        });
      });

      ti(
        'relatorio conta o que a marca vendeu: garcom sem total, rascunho nao',
        async () => {
          const { pizza, burger, loja, scope } = await seedMarcas();
          const dono = manager(loja);
          const reports = new ReportsService(prisma);
          await tenantContext.runWithTenant(loja.tenantId, async () => {
            // Pedido de garcom nao grava total: o valor sai dos itens vivos.
            const garcom = await prisma.order.create({
              data: {
                ...scope,
                brandId: pizza.brandId,
                channel: 'DINE_IN',
                status: 'SENT',
                createdBy: 'seed',
              } as never,
            });
            await prisma.orderItem.createMany({
              data: [
                {
                  ...scope,
                  orderId: garcom.id,
                  productId: pizza.productId,
                  quantity: 2,
                  unitPriceCents: 3_000,
                  status: 'SENT',
                },
                {
                  ...scope,
                  orderId: garcom.id,
                  productId: pizza.productId,
                  quantity: 1,
                  unitPriceCents: 3_000,
                  status: 'CANCELLED',
                  cancelledAt: new Date(),
                },
              ],
            });
            // Rascunho ainda nao e venda de ninguem.
            await prisma.order.create({
              data: {
                ...scope,
                brandId: pizza.brandId,
                channel: 'COUNTER',
                status: 'DRAFT',
                subtotalCents: 9_000,
                totalCents: 9_000,
                createdBy: 'seed',
              } as never,
            });

            const vendas = await reports.channels(dono, {
              brandId: pizza.brandId,
            });
            expect(vendas.totals.revenueCents).toBe(6_000);
            expect(vendas.byBrand).toEqual([
              expect.objectContaining({
                brandId: pizza.brandId,
                orders: 1,
                totalCents: 6_000,
              }),
            ]);

            // O iFood nao fecha conta aqui: mesmo assim o produto foi vendido.
            const doIfood = await prisma.order.create({
              data: {
                ...scope,
                brandId: burger.brandId,
                channel: 'DELIVERY',
                origin: 'IFOOD',
                status: 'DELIVERED',
                subtotalCents: 3_000,
                totalCents: 3_000,
                createdBy: 'seed',
              } as never,
            });
            await prisma.orderItem.create({
              data: {
                ...scope,
                orderId: doIfood.id,
                productId: burger.productId,
                quantity: 1,
                unitPriceCents: 3_000,
                status: 'DELIVERED',
              },
            });
            const produtos = await reports.products(dono, {
              brandId: burger.brandId,
            });
            expect(JSON.stringify(produtos)).toContain('Cheddar');

            // Conta propria (link, balcao) entra nos produtos e na media da conta.
            const doLink = await prisma.order.create({
              data: {
                ...scope,
                brandId: pizza.brandId,
                channel: 'TAKEAWAY',
                origin: 'PUBLIC_LINK',
                status: 'DELIVERED',
                subtotalCents: 3_000,
                totalCents: 3_000,
                createdBy: 'seed',
              } as never,
            });
            await prisma.orderItem.create({
              data: {
                ...scope,
                orderId: doLink.id,
                productId: pizza.productId,
                quantity: 1,
                unitPriceCents: 3_000,
                status: 'DELIVERED',
              },
            });
            await prisma.bill.create({
              data: {
                ...scope,
                orderId: doLink.id,
                channel: 'TAKEAWAY',
                status: 'CLOSED',
                closedAt: new Date(),
                subtotalCents: 3_000,
                totalCents: 3_000,
                paidCents: 3_000,
              },
            });
            const daPizza = await reports.products(dono, {
              brandId: pizza.brandId,
            });
            expect(JSON.stringify(daPizza)).toContain('Calabresa');
            // O iFood sem conta nao infla "itens por conta".
            const geral = await reports.overview(dono, {});
            expect(JSON.stringify(geral)).toContain('"billsClosed":1');
            expect(JSON.stringify(geral)).toContain('"averageItemsPerBill":1');

            // iFood pre-pago tem conta paga e nunca fechada: continua vendido.
            const prePago = await prisma.order.create({
              data: {
                ...scope,
                brandId: burger.brandId,
                channel: 'DELIVERY',
                origin: 'IFOOD',
                status: 'DELIVERED',
                subtotalCents: 3_100,
                totalCents: 3_100,
                createdBy: 'seed',
              } as never,
            });
            await prisma.orderItem.create({
              data: {
                ...scope,
                orderId: prePago.id,
                productId: burger.productId,
                quantity: 5,
                unitPriceCents: 620,
                status: 'DELIVERED',
              },
            });
            await prisma.bill.create({
              data: {
                ...scope,
                orderId: prePago.id,
                channel: 'DELIVERY',
                status: 'PAID',
                subtotalCents: 3_100,
                totalCents: 3_100,
                paidCents: 3_100,
              },
            });
            const comPrePago = await reports.products(dono, {
              brandId: burger.brandId,
            });
            expect(JSON.stringify(comPrePago)).toContain('"quantitySold":6');

            // Cupom de 100% e total zero de verdade: nao vira preco cheio.
            const cortesia = await prisma.order.create({
              data: {
                ...scope,
                brandId: burger.brandId,
                channel: 'TAKEAWAY',
                status: 'DELIVERED',
                subtotalCents: 3_000,
                totalCents: 0,
                createdBy: 'seed',
              } as never,
            });
            await prisma.orderItem.create({
              data: {
                ...scope,
                orderId: cortesia.id,
                productId: burger.productId,
                quantity: 1,
                unitPriceCents: 3_000,
                status: 'DELIVERED',
              },
            });
            const doBurger = await reports.channels(dono, {
              brandId: burger.brandId,
            });
            expect(doBurger.totals.revenueCents).toBe(6_100);
          });
        },
      );

      ti(
        'marca com pedido aberto desliga, e o endereco so acompanha ate o fim',
        async () => {
          const { pizza, loja, scope } = await seedMarcas();
          const marcas = new StorefrontBrandsService(
            prisma,
            { create: jest.fn() } as never,
            storefront,
          );
          const dono = manager(loja);
          await tenantContext.runWithTenant(loja.tenantId, async () => {
            const aberto = await prisma.order.create({
              data: {
                ...scope,
                brandId: pizza.brandId,
                channel: 'COUNTER',
                origin: 'PUBLIC_LINK',
                status: 'SENT',
                subtotalCents: 3_000,
                totalCents: 3_000,
                createdBy: 'seed',
              } as never,
            });
            // O pedido aberto nao segura a marca: ela desliga e ele continua.
            const fechada = await marcas.update(dono, pizza.brandId, {
              isActive: false,
            });
            expect(fechada.isActive).toBe(false);
            const pedido = await prisma.order.findFirst({
              where: { ...scope, id: aberto.id },
              select: { status: true },
            });
            expect(pedido?.status).toBe('SENT');
          });

          // Enquanto ha pedido, o endereco responde como pausado, sem volta
          // prometida. E o que `POST /orders` le para recusar pedido novo.
          const resolver = new PublicStoreResolverService(prisma);
          const noAr = await resolver.resolve(pizza.slug);
          expect(noAr).toMatchObject({
            kind: 'store',
            store: { brandId: pizza.brandId, brandClosed: true },
          });
          if (noAr.kind !== 'store') throw new Error('loja esperada');
          await tenantContext.runWithTenant(loja.tenantId, async () => {
            await expect(
              readPublicStoreStatus(prisma, noAr.store),
            ).resolves.toMatchObject({
              open: false,
              reason: 'CLOSED_BY_PAUSE',
              nextOpenAt: null,
            });
            // Pedido novo nao entra, nem agendado para depois. A frase e a da pausa,
            // que so a marca desligada produz nesta loja: sem turno aberto a recusa
            // diria "Loja fechada agora".
            await expect(
              orders.create(
                noAr.store,
                {
                  clientRequestId: randomUUID(),
                  customerName: 'Maria',
                  customerPhone: '11987654321',
                  items: [{ productId: pizza.productId, quantity: 1 }],
                  fulfillment: 'PICKUP',
                  paymentIntent: 'CASH_ON_DELIVERY',
                  elapsedMs: 9_000,
                } as never,
                '203.0.113.10',
              ),
            ).rejects.toThrow('Pedidos pausados agora.');
            await prisma.order.updateMany({
              where: { ...scope, brandId: pizza.brandId },
              data: { status: 'DELIVERED' },
            });
          });

          // O ultimo pedido terminou: o cliente ainda ve o desfecho e o recibo.
          await expect(resolver.resolve(pizza.slug)).resolves.toMatchObject({
            kind: 'store',
            store: { brandClosed: true },
          });

          // Dois dias depois, o endereco sai do ar sozinho.
          const antigo = new Date(Date.now() - 49 * 60 * 60 * 1000);
          await tenantContext.runWithTenant(loja.tenantId, () =>
            prisma.order.updateMany({
              where: { ...scope, brandId: pizza.brandId },
              data: { updatedAt: antigo },
            }),
          );
          await expect(resolver.resolve(pizza.slug)).rejects.toBeInstanceOf(
            NotFoundException,
          );

          // Pedido do iFood ou do balcao nao segura o endereco: ninguem
          // acompanha por ele.
          await tenantContext.runWithTenant(loja.tenantId, () =>
            prisma.order.create({
              data: {
                ...scope,
                brandId: pizza.brandId,
                channel: 'COUNTER',
                origin: 'INTERNAL',
                status: 'SENT',
                subtotalCents: 1_000,
                totalCents: 1_000,
                createdBy: 'seed',
              } as never,
            }),
          );
          await expect(resolver.resolve(pizza.slug)).rejects.toBeInstanceOf(
            NotFoundException,
          );
        },
      );

      ti(
        'cupom e banner respeitam a loja: marca alheia, alvo de fora e teto',
        async () => {
          const { pizza, burger, loja, scope } = await seedMarcas();
          const dono = manager(loja);
          const audit = { create: jest.fn() } as never;
          const cupons = new CouponsAdminService(prisma, audit, {
            get: () => undefined,
          } as never);
          const banners = new StorefrontBannersService(prisma, audit);
          const baseCupom = {
            type: 'PERCENT',
            percentOff: 10,
            appliesToPickup: true,
            appliesToDelivery: true,
          } as const;
          await tenantContext.runWithTenant(loja.tenantId, async () => {
            await expect(
              cupons.create(dono, {
                ...baseCupom,
                code: 'ALHEIA',
                brandId: randomUUID(),
              }),
            ).rejects.toThrow('Marca nao encontrada');
            // Boas-vindas tem uma vaga por filial: nao pode ser de uma marca.
            await expect(
              cupons.create(dono, {
                ...baseCupom,
                code: 'BEMVINDO',
                headline: 'Presente',
                maxRedemptions: 100,
                endsAt: new Date(Date.now() + 86_400_000).toISOString(),
                isPublic: true,
                isWelcome: true,
                firstOrderOnly: true,
                maxRedemptionsPerPhone: 1,
                brandId: pizza.brandId,
              }),
            ).rejects.toThrow('boas-vindas');
            await cupons.create(dono, {
              ...baseCupom,
              code: 'PIZZA5',
              brandId: pizza.brandId,
            });
            // Codigo e unico na filial: quem colide precisa saber onde esta.
            await expect(
              cupons.create(dono, {
                ...baseCupom,
                code: 'PIZZA5',
                brandId: burger.brandId,
              }),
            ).rejects.toThrow('Pizza da Vila');

            // O banner da marca so aponta para o que existe na loja dela.
            await expect(
              banners.create(dono, {
                title: 'Promo',
                gradientKey: 'ember',
                emoji: '🔥',
                brandId: pizza.brandId,
                targetKind: 'PRODUCT',
                targetRef: burger.productId,
              } as never),
            ).rejects.toThrow('nao esta nesta marca');
            await expect(
              banners.create(dono, {
                title: 'Promo',
                gradientKey: 'ember',
                emoji: '🔥',
                brandId: burger.brandId,
                targetKind: 'COUPON',
                targetRef: 'PIZZA5',
              } as never),
            ).rejects.toThrow('nao vale nesta loja');
            await banners.create(dono, {
              title: 'Da pizza',
              gradientKey: 'ember',
              emoji: '🔥',
              brandId: pizza.brandId,
              targetKind: 'PRODUCT',
              targetRef: pizza.productId,
            } as never);
            // Marca alheia e recusa legivel, nao erro de chave estrangeira.
            await expect(
              banners.create(dono, {
                title: 'Alheia',
                gradientKey: 'ember',
                emoji: '🔥',
                brandId: randomUUID(),
              } as never),
            ).rejects.toThrow('Marca nao encontrada');
            // Teto por loja: encher a pizza nao tira o espaco do burger.
            for (let index = 0; index < 11; index += 1) {
              await prisma.storefrontBanner.create({
                data: {
                  ...scope,
                  brandId: pizza.brandId,
                  title: `Cheio ${index}`,
                  gradientKey: 'ember',
                  emoji: '🔥',
                  targetKind: 'NONE',
                  sortOrder: index + 1,
                } as never,
              });
            }
            await expect(
              banners.create(dono, {
                title: 'Mais um',
                gradientKey: 'ember',
                emoji: '🔥',
                brandId: pizza.brandId,
              } as never),
            ).rejects.toThrow('A vitrine aceita');
            await expect(
              banners.create(dono, {
                title: 'Do burger',
                gradientKey: 'ember',
                emoji: '🔥',
                brandId: burger.brandId,
              } as never),
            ).resolves.toBeDefined();
          });
        },
      );

      /*
       * A LOJA PRINCIPAL SO APONTA PARA O QUE ELA VENDE (06/11/2026).
       *
       * Na Caserita, depois de separar a Sabor, dois banners da principal
       * apontavam para o que so a Sabor vende: o editor oferecia as copias e a
       * categoria escondida (nulo lido como "todas as marcas") e o servidor nao
       * recortava a principal. No celular, cartao sem acao ao toque.
       */
      ti(
        'banner e historia da loja principal so apontam para o que a principal vende',
        async () => {
          const { pizza, loja, scope, stationId } = await seedMarcas();
          const dono = manager(loja);
          const audit = { create: jest.fn() } as never;
          const banners = new StorefrontBannersService(prisma, audit);
          const stories = new StorefrontStoriesService(prisma, audit);
          const art = { gradientKey: 'ember', emoji: '🔥' };
          await tenantContext.runWithTenant(loja.tenantId, async () => {
            // A marca separou o cardapio: a copia mora numa categoria tirada
            // da principal e ligada so a ela.
            const escondida = await prisma.category.create({
              data: {
                ...scope,
                name: 'Pizzas (so da Vila)',
                mainStoreHidden: true,
              },
            });
            await prisma.categoryBrand.create({
              data: {
                ...scope,
                categoryId: escondida.id,
                brandId: pizza.brandId,
              },
            });
            const copia = await prisma.product.create({
              data: {
                ...scope,
                categoryId: escondida.id,
                kitchenStationId: stationId,
                name: 'Calabresa da Vila',
                priceCents: 3_000,
                sourceProductId: pizza.productId,
              },
            });
            const semCategoria = await prisma.product.create({
              data: {
                ...scope,
                kitchenStationId: stationId,
                name: 'Brinde da casa',
                priceCents: 100,
              },
            });
            // Categoria desligada: a vitrine nao lista, e o produto ativo dela
            // some junto. Categoria sem produto: a secao vazia nao aparece.
            const desligada = await prisma.category.create({
              data: { ...scope, name: 'Desligada', isActive: false },
            });
            const fantasma = await prisma.product.create({
              data: {
                ...scope,
                categoryId: desligada.id,
                kitchenStationId: stationId,
                name: 'Fantasma',
                priceCents: 2_000,
              },
            });
            const vazia = await prisma.category.create({
              data: { ...scope, name: 'Vazia' },
            });

            // A principal nao vende a copia nem abre a categoria escondida.
            await expect(
              banners.create(dono, {
                ...art,
                title: 'teste banner',
                targetKind: 'PRODUCT',
                targetRef: copia.id,
              } as never),
            ).rejects.toThrow(
              'O destaque aponta para um produto que nao esta na loja principal ou esta inativo',
            );
            await expect(
              banners.create(dono, {
                ...art,
                title: 'Titulo teste',
                targetKind: 'CATEGORY',
                targetRef: escondida.id,
              } as never),
            ).rejects.toThrow(
              'O destaque aponta para uma categoria que nao esta na loja principal, inativa ou vazia',
            );
            await expect(
              banners.create(dono, {
                ...art,
                title: 'Fantasma',
                targetKind: 'PRODUCT',
                targetRef: fantasma.id,
              } as never),
            ).rejects.toThrow('nao esta na loja principal');
            await expect(
              banners.create(dono, {
                ...art,
                title: 'Vazia',
                targetKind: 'CATEGORY',
                targetRef: vazia.id,
              } as never),
            ).rejects.toThrow('inativa ou vazia');
            await expect(
              stories.create(dono, {
                ...art,
                label: 'Novidade',
                targetKind: 'PRODUCT',
                targetRef: copia.id,
              } as never),
            ).rejects.toThrow('nao esta na loja principal');
            expect(await prisma.storefrontBanner.count({ where: scope })).toBe(
              0,
            );

            // O que a principal vende continua valendo: o original (categoria
            // que ela divide com a marca) e o produto sem categoria.
            await expect(
              banners.create(dono, {
                ...art,
                title: 'Calabresa + Coca',
                targetKind: 'PRODUCT',
                targetRef: pizza.productId,
              } as never),
            ).resolves.toMatchObject({
              brandId: null,
              targetRef: pizza.productId,
            });
            await expect(
              banners.create(dono, {
                ...art,
                title: 'Brinde',
                targetKind: 'PRODUCT',
                targetRef: semCategoria.id,
              } as never),
            ).resolves.toMatchObject({ targetRef: semCategoria.id });

            // Dentro da marca a copia e dela. O produto sem categoria segue a
            // regra do painel e do pedido (so da principal), mais estrita que
            // a vitrine da marca, que ainda o lista em "Outros".
            const daVila = await banners.create(dono, {
              ...art,
              brandId: pizza.brandId,
              title: 'Da Vila',
              targetKind: 'PRODUCT',
              targetRef: copia.id,
            } as never);
            expect(daVila).toMatchObject({ brandId: pizza.brandId });
            // Mover o banner da marca para a principal com o mesmo destino:
            // a copia nao e da principal.
            await expect(
              banners.update(dono, daVila.id, { brandId: null }),
            ).rejects.toThrow('nao esta na loja principal');
            await expect(
              stories.create(dono, {
                ...art,
                brandId: pizza.brandId,
                label: 'Da Vila',
                targetKind: 'CATEGORY',
                targetRef: escondida.id,
              } as never),
            ).resolves.toMatchObject({ targetRef: escondida.id });
            await expect(
              banners.create(dono, {
                ...art,
                brandId: pizza.brandId,
                title: 'Brinde na Vila',
                targetKind: 'PRODUCT',
                targetRef: semCategoria.id,
              } as never),
            ).rejects.toThrow('nao esta nesta marca');

            // O banner gravado ANTES da regra, como os dois da Caserita: so
            // volta a salvar trocando o destino; apagar continua livre.
            const antigo = await prisma.storefrontBanner.create({
              data: {
                ...scope,
                ...art,
                title: 'teste banner banner teste',
                targetKind: 'PRODUCT',
                targetRef: copia.id,
                sortOrder: 99,
              } as never,
            });
            await expect(
              banners.update(dono, antigo.id, { title: 'Outro titulo' }),
            ).rejects.toThrow('nao esta na loja principal');
            // Tirar do ar nao exige destino valido. O painel manda o corpo
            // inteiro, com o mesmo destino e a mesma loja.
            await expect(
              banners.update(dono, antigo.id, {
                title: 'teste banner banner teste',
                active: false,
                targetKind: 'PRODUCT',
                targetRef: copia.id,
                brandId: null,
              } as never),
            ).resolves.toMatchObject({ active: false, targetRef: copia.id });
            // Religar confere de novo.
            await expect(
              banners.update(dono, antigo.id, { active: true }),
            ).rejects.toThrow('nao esta na loja principal');
            // A historia segue a mesma regra.
            const historiaAntiga = await prisma.storefrontStory.create({
              data: {
                ...scope,
                ...art,
                label: 'Antiga',
                targetKind: 'PRODUCT',
                targetRef: copia.id,
                sortOrder: 99,
              } as never,
            });
            await expect(
              stories.update(dono, historiaAntiga.id, { active: false }),
            ).resolves.toMatchObject({ active: false });
            await expect(
              stories.update(dono, historiaAntiga.id, { active: true }),
            ).rejects.toThrow('nao esta na loja principal');
            await expect(
              banners.update(dono, antigo.id, {
                targetKind: 'PRODUCT',
                targetRef: pizza.productId,
              } as never),
            ).resolves.toMatchObject({ targetRef: pizza.productId });
          });

          // A regra e a da VITRINE DE VERDADE: o que o servidor aceitou na
          // principal aparece no cardapio dela; o que recusou, nao.
          const principal = await noMenu(loja.slug);
          expect(principal.itens).toEqual(
            expect.arrayContaining(['Calabresa', 'Brinde da casa']),
          );
          for (const fora of ['Calabresa da Vila', 'Fantasma']) {
            expect(principal.itens).not.toContain(fora);
          }
          const vila = await noMenu(pizza.slug);
          expect(vila.itens).toContain('Calabresa da Vila');
          expect(vila.itens).not.toContain('Fantasma');
        },
      );

      ti(
        'categoria guarda a nota na lista e nome repetido diz onde esta',
        async () => {
          const { pizza, burger, loja, scope } = await seedMarcas();
          const dono = manager(loja);
          const categories = new CategoriesService(prisma, {
            emitToBranch: jest.fn(),
          } as never);
          // O dono gerencia a filial: escolhe em quais lojas a categoria aparece.
          const escolheLojas = { canChooseStores: true };
          await tenantContext.runWithTenant(loja.tenantId, async () => {
            await categories.create(
              dono,
              {
                name: 'So da pizza',
                publicNote: 'Assada na hora',
                brandIds: [pizza.brandId],
              },
              escolheLojas,
            );
            // O formulario salva o que recebeu: sem a nota aqui, editar apagaria.
            const lista = await categories.findAll(dono, {});
            expect(
              lista.find((item) => item.name === 'So da pizza')?.publicNote,
            ).toBe('Assada na hora');

            await expect(
              categories.create(
                dono,
                {
                  name: 'So da pizza',
                  brandIds: [burger.brandId],
                },
                escolheLojas,
              ),
            ).rejects.toThrow('outra loja');
            await expect(
              categories.create(
                dono,
                {
                  name: 'So da pizza',
                  brandIds: [pizza.brandId],
                },
                escolheLojas,
              ),
            ).rejects.toThrow('Já existe uma categoria');
            expect(
              await prisma.category.count({
                where: { ...scope, name: 'So da pizza' },
              }),
            ).toBe(1);
          });
        },
      );

      ti('recusa na loja de uma marca o produto de outra', async () => {
        const { pizza, burger, loja, scope } = await seedMarcas();

        await expect(
          place({ ...loja, slug: pizza.slug, productId: burger.productId }, {}),
        ).rejects.toThrow('Um item da sacola acabou. Nada foi cobrado.');
        expect(await prisma.publicOrderTicket.count({ where: scope })).toBe(0);
      });

      ti(
        'um endereco ativo por marca, e a filial segue com o dela',
        async () => {
          const { pizza, scope } = await seedMarcas();

          await expect(
            prisma.branchStorefrontSlug.create({
              data: {
                ...scope,
                slug: 'pizza-da-vila-2',
                brandId: pizza.brandId,
                createdBy: 'seed',
              },
            }),
          ).rejects.toThrow();
          await expect(
            prisma.branchStorefrontSlug.create({
              data: { ...scope, slug: 'filial-2', createdBy: 'seed' },
            }),
          ).rejects.toThrow();
        },
      );

      ti(
        'pedidos de duas marcas: mesma cozinha, mesma rota, mesmo estoque',
        async () => {
          const { pizza, burger, loja, scope, stationId, queijoId } =
            await seedMarcas();
          const operador = manager(loja);

          const aceitar = async (marca: typeof pizza) => {
            await place({
              ...loja,
              slug: marca.slug,
              productId: marca.productId,
            });
            const ticket = await prisma.publicOrderTicket.findFirstOrThrow({
              where: {
                ...scope,
                brandId: marca.brandId,
                status: 'PENDING_REVIEW',
              },
              select: { id: true },
            });
            return tenantContext.runWithTenant(loja.tenantId, () =>
              inbox.accept(operador, ticket.id),
            );
          };
          // O aviso de pedido novo diz de qual loja e.
          await place({
            ...loja,
            slug: burger.slug,
            productId: burger.productId,
          });
          const fila = await tenantContext.runWithTenant(loja.tenantId, () =>
            inbox.list(operador),
          );
          expect(
            (fila as Array<{ brandName: string | null }>).map(
              (ticket) => ticket.brandName,
            ),
          ).toEqual(['Burger Bom']);
          const pendente = await prisma.publicOrderTicket.findFirstOrThrow({
            where: { ...scope, status: 'PENDING_REVIEW' },
            select: { id: true },
          });
          await tenantContext.runWithTenant(loja.tenantId, () =>
            inbox.reject(operador, pendente.id, 'teste'),
          );

          const pedidoPizza = await aceitar(pizza);
          const pedidoBurger = await aceitar(burger);

          // Cada pedido sabe de que marca veio.
          expect(
            await prisma.order.findMany({
              where: scope,
              select: { id: true, brandId: true },
              orderBy: { createdAt: 'asc' },
            }),
          ).toEqual([
            { id: pedidoPizza.orderId, brandId: pizza.brandId },
            { id: pedidoBurger.orderId, brandId: burger.brandId },
          ]);

          // Mesma cozinha: as duas comandas caem na mesma praca da filial.
          const comandas = await prisma.kitchenTicket.findMany({
            where: scope,
            select: { kitchenStationId: true },
          });
          expect(comandas.map((comanda) => comanda.kitchenStationId)).toEqual([
            stationId,
            stationId,
          ]);

          // O papel da cozinha sai com o nome da marca no topo.
          const comanda = await prisma.kitchenTicket.findFirstOrThrow({
            where: { ...scope, orderId: pedidoBurger.orderId },
            select: { id: true },
          });
          const papel = await tenantContext.runWithTenant(loja.tenantId, () =>
            new DocumentsService(prisma, {} as never, {} as never).ticket(
              operador,
              comanda.id,
              'KITCHEN',
            ),
          );
          expect(papel.branch.name).toBe('Burger Bom');

          // Mesmo estoque: 2 x 0,2 kg por pedido, tirados do mesmo ingrediente.
          const queijo = await prisma.ingredient.findFirstOrThrow({
            where: { ...scope, id: queijoId },
            select: { currentStock: true },
          });
          expect(Number(queijo.currentStock)).toBeCloseTo(9.2);

          // Mesma rota: um entregador leva as duas marcas na mesma saida.
          const courier = await prisma.courier.create({
            data: { ...scope, name: 'Joao' },
          });
          const run = await prisma.deliveryRun.create({
            data: { ...scope, courierId: courier.id, dispatchedAt: new Date() },
          });
          for (const [index, orderId] of [
            pedidoPizza.orderId,
            pedidoBurger.orderId,
          ].entries()) {
            await prisma.deliveryOrder.create({
              data: {
                ...scope,
                orderId,
                runId: run.id,
                courierId: courier.id,
                code: `#D-${index}`,
                customerName: 'Maria',
                addressLine: 'Rua A, 1',
                latitude: -23.5,
                longitude: -46.6,
              },
            });
          }
          expect(
            await prisma.deliveryOrder.count({
              where: { ...scope, runId: run.id },
            }),
          ).toBe(2);

          // A rota prende a filial por `Restrict`; a limpeza geral nao passa por ela.
          await prisma.deliveryOrder.deleteMany({ where: scope });
          await prisma.deliveryRun.deleteMany({ where: scope });
        },
      );
    });

    ti('preenchimento rapido demais tambem cai na isca', async () => {
      const a = await seedStore(prisma, 'loja-rapida', 'Item');
      tenantIds.add(a.tenantId);

      await place(a, { elapsedMs: 400 });

      expect(
        await prisma.publicOrderTicket.count({
          where: { tenantId: a.tenantId, branchId: a.branchId },
        }),
      ).toBe(0);
    });

    ti(
      'duplo-toque em paralelo cria UM ticket, sem tocar IdempotencyKey',
      async () => {
        const a = await seedStore(prisma, 'loja-duplo', 'Item');
        tenantIds.add(a.tenantId);
        const clientRequestId = randomUUID();

        const antes = await prisma.idempotencyKey.count();
        await Promise.all(
          Array.from({ length: 5 }, () =>
            place(a, { clientRequestId }).catch(() => null),
          ),
        );

        expect({
          tickets: await prisma.publicOrderTicket.count({
            where: { tenantId: a.tenantId, branchId: a.branchId },
          }),
          // O caminho anônimo fica FORA do IdempotencyService de propósito:
          // aquele conta chaves ambíguas por tenant e, no teto, passa a recusar
          // TODO comando idempotente do tenant — inclusive pagamento.
          idempotencyKeys: (await prisma.idempotencyKey.count()) - antes,
        }).toEqual({ tickets: 1, idempotencyKeys: 0 });
      },
    );

    ti('para de aceitar ao estourar o teto por hora da filial', async () => {
      const a = await seedStore(prisma, 'loja-teto', 'Item');
      tenantIds.add(a.tenantId);
      await prisma.branchSettings.updateMany({
        where: { tenantId: a.tenantId, branchId: a.branchId },
        data: { publicOrderHourlyCap: 2 },
      });

      await place(a);
      await place(a);

      // Este teto olha a LOJA, não quem pede. O limite por IP do controller não
      // segura sozinho: CGNAT compartilha endereço entre milhares de
      // assinantes, e um /64 IPv6 dá endereços de sobra para trocar a cada
      // requisição.
      await expect(place(a)).rejects.toThrow('muitos pedidos');

      expect(
        await prisma.publicOrderTicket.count({
          where: { tenantId: a.tenantId, branchId: a.branchId },
        }),
      ).toBe(2);
    });

    ti('teto zerado significa sem limite, nao bloqueio total', async () => {
      const a = await seedStore(prisma, 'loja-sem-teto', 'Item');
      tenantIds.add(a.tenantId);
      await prisma.branchSettings.updateMany({
        where: { tenantId: a.tenantId, branchId: a.branchId },
        data: { publicOrderHourlyCap: 0 },
      });

      // Contraprova: sem ela, um `cap <= 0` interpretado como "zero pedidos"
      // trancaria a loja inteira e o teste acima continuaria verde.
      await expect(place(a)).resolves.toMatchObject({ totalCents: 4_580 });
    });

    ti('recusa pedido com a loja de turno fechado', async () => {
      const a = await seedStore(prisma, 'loja-sem-turno', 'Item', {
        openShift: false,
      });
      tenantIds.add(a.tenantId);

      // "Aberto" é turno aberto: tem gente na cozinha agora. Sem isso o link
      // produziria comida que ninguém prepara.
      await expect(place(a)).rejects.toThrow('fechada');
    });

    ti(
      'grava o troco calculado pelo servidor, nao o pedido pelo cliente',
      async () => {
        const a = await seedStore(prisma, 'loja-troco', 'Item');
        tenantIds.add(a.tenantId);
        // Retirada com troco exige a mesma permissão de excedente do caixa.
        // Esta prova mede o cálculo autoritativo numa filial que aceita troco.
        await prisma.branchSettings.updateMany({
          where: { tenantId: a.tenantId, branchId: a.branchId },
          data: { allowOverpayment: true },
        });

        await place(a, {
          paymentIntent: 'CASH_ON_DELIVERY',
          cashTenderedCents: 10_000,
          // Campo forjado: nem existe no DTO, e o `forbidNonWhitelisted` global
          // rejeitaria via HTTP. Aqui provamos que nem chamando o serviço direto
          // ele influencia o valor gravado.
          cashChangeCents: 9_500,
        });

        const ticket = await prisma.publicOrderTicket.findFirst({
          where: { tenantId: a.tenantId, branchId: a.branchId },
          select: {
            paymentIntent: true,
            cashTenderedCents: true,
            cashChangeCents: true,
          },
        });

        // 2 x R$22,90 = R$45,80. Pagando com R$100, o troco é R$54,20.
        expect(ticket).toEqual({
          paymentIntent: 'CASH_ON_DELIVERY',
          cashTenderedCents: 10_000,
          cashChangeCents: 5_420,
        });
      },
    );

    ti('nao guarda troco quando o pagamento e cartao', async () => {
      const a = await seedStore(prisma, 'loja-cartao', 'Item');
      tenantIds.add(a.tenantId);

      await place(a, {
        paymentIntent: 'CARD_ON_DELIVERY',
        cashTenderedCents: 50_000,
      });

      // Gravar troco em cartão seria um número que ninguém vai honrar.
      await expect(
        prisma.publicOrderTicket.findFirst({
          where: { tenantId: a.tenantId, branchId: a.branchId },
          select: { cashTenderedCents: true, cashChangeCents: true },
        }),
      ).resolves.toEqual({ cashTenderedCents: null, cashChangeCents: null });
    });

    ti('recusa entrega quando a filial nao entrega', async () => {
      const a = await seedStore(prisma, 'loja-so-retirada', 'Item');
      tenantIds.add(a.tenantId);

      // `publicOrderAcceptsDelivery` nasce `false`. Aceitar mesmo assim seria
      // prometer ao cliente algo que a operação não faz.
      await expect(place(a, { fulfillment: 'DELIVERY' })).rejects.toThrow(
        'Entrega indisponível agora.',
      );
    });

    /**
     * Entrega: o endereço, a taxa e a corrida.
     *
     * O `place()` acima manda `fulfillment: 'PICKUP'`, então nada aqui herda
     * cotação por acidente — cada teste de entrega pede a sua.
     */
    describe('entrega', () => {
      /**
       * Liga a entrega COMO O DONO LIGA: pela tela de Entregas (origem e
       * faixas, que são de lá) e depois pelo toggle do storefront, que passa
       * pelo serviço. Gravar a coluna direto era o que deixava o caminho de
       * escrita — o único que existe — sem cobertura.
       */
      async function enableDelivery(
        a: Awaited<ReturnType<typeof seedStore>>,
        origin = { latitude: -23.5613, longitude: -46.6565 },
      ) {
        await prisma.branch.update({
          where: { id: a.branchId },
          data: {
            latitude: origin.latitude,
            longitude: origin.longitude,
            deliveryConfig: {
              maxKm: 10,
              zones: [
                { maxKm: 3, feeCents: 500 },
                { maxKm: 6, feeCents: 800 },
                { maxKm: 10, feeCents: 1_200 },
              ],
            },
          },
        });

        return tenantContext.runWithTenant(a.tenantId, async () =>
          storefront.update(manager(a), { acceptsDelivery: true }),
        );
      }

      /** A loja como o guard a entrega ao controller depois de resolver o slug. */
      function resolvedStore(a: Awaited<ReturnType<typeof seedStore>>) {
        return {
          tenantId: a.tenantId,
          branchId: a.branchId,
          name: 'Loja',
          slug: a.slug,
          logoUrl: null,
          timezone: 'America/Sao_Paulo',
          currency: 'BRL',
        };
      }

      /**
       * A ROTA de cotação, com o geocoder dublê. A recusa que interessa aqui
       * acontece antes dele — é justamente esse o desenho: uma loja que não
       * entrega não paga a conta da Mapbox. O resto é real, inclusive a linha
       * de settings que o serviço acabou de gravar.
       */
      function quoteRoute(a: Awaited<ReturnType<typeof seedStore>>) {
        const geocoding = {
          /*
           * Entrada e retorno explícitos preservam o tipo de `quote()` quando
           * este dublê é injetado no controller.
           */
          resolve: jest.fn<Promise<ResolvedLocation>, [GeocodeRequest]>(() =>
            Promise.resolve({
              address: {
                postalCode: '01310100',
                street: 'Avenida Paulista',
                district: 'Bela Vista',
                city: 'Sao Paulo',
                state: 'SP',
              },
              coordinate: {
                latitude: -23.5551,
                longitude: -46.6521,
                source: GeocodePrecisionSource.PIN_CONFIRMED,
                meters: 10,
              },
              postalCodeStatus: 'found',
            }),
          ),
        };

        const controller = new PublicStoreController(
          menu,
          orders,
          geocoding as never,
          quotes,
          prisma,
          quoteQuota,
          storefrontSignals,
          inbox,
          config,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          undefined,
          // O portao REAL: a cotacao e uma das duas rotas que ele fecha, e e
          // aqui que a leitura de conta corre contra o banco de verdade.
          storeAccountGate,
        );

        return controller.quote(resolvedStore(a), {
          postalCode: '01310100',
          number: '1578',
        });
      }

      /** Cotação como o cliente faria: com pino confirmado, sem geocoder. */
      function quoteFor(a: Awaited<ReturnType<typeof seedStore>>) {
        return quotes.quote(resolvedStore(a), {
          address: {
            postalCode: '01310100',
            street: 'Avenida Paulista',
            district: 'Bela Vista',
            city: 'Sao Paulo',
            state: 'SP',
          },
          number: '1578',
          complement: 'apto 91',
          reference: 'portao verde',
          coordinate: {
            latitude: -23.5551,
            longitude: -46.6521,
            source: GeocodePrecisionSource.PIN_CONFIRMED,
            meters: 10,
          },
          inputsFingerprint: quoteInputsFingerprint({
            postalCode: '01310100',
            number: '1578',
            pin: { latitude: -23.5551, longitude: -46.6521 },
          }),
        });
      }

      /**
       * O interruptor. Antes dele, `publicOrderAcceptsDelivery` nascia `false`
       * e NENHUMA linha do sistema o escrevia: a cotação, o token, o mapa e a
       * corrida existiam sem que nenhuma loja pudesse chegar até eles. Estes
       * testes provam o caminho de escrita e as três recusas que ele carrega.
       */
      describe('ligar e desligar pela tela do dono', () => {
        ti('a cotacao recusa enquanto a entrega esta desligada', async () => {
          const a = await seedStore(prisma, 'loja-cota-fechada', 'Item');
          tenantIds.add(a.tenantId);

          const recusa = await quoteRoute(a).catch(
            (error: unknown) => error as HttpException,
          );

          // 409 e não 400: a sacola do cliente está certa, quem não aceita
          // entrega é a loja.
          expect(httpStatus(recusa)).toBe(409);
          expect(recusa.message).toContain('Entrega indisponível agora.');
        });

        ti(
          'a mesma cotacao passa depois que o dono liga a entrega',
          async () => {
            const a = await seedStore(prisma, 'loja-cota-aberta', 'Item');
            tenantIds.add(a.tenantId);
            await enableDelivery(a);

            // O par do teste acima, e a prova de ponta a ponta do R9: a única
            // diferença entre o 409 e este 200 é a escrita que passou a existir.
            const cotado = await quoteRoute(a);
            expect(cotado.delivery).toMatchObject({
              distanceMeters: 2_000,
              feeCents: 500,
              withinRange: true,
            });
          },
        );

        /**
         * A LOJA DE UM CLIENTE CORTADO PARA DE COTAR — contra banco real, e com
         * a coluna `Tenant.lifecycleStatus` de verdade no meio do caminho.
         *
         * E o par exato do teste acima: a filial continua com a entrega LIGADA,
         * o cardapio no lugar e o slug publicado. A unica coisa que mudou entre
         * o 200 dele e o 409 daqui foi o degrau administrativo da conta.
         *
         * O 409 tem de vir ANTES do geocoder: a plataforma nao segue pagando
         * Mapbox pela loja de um cliente que ela mesma cortou.
         */
        ti('a cotacao para quando a plataforma suspende a conta', async () => {
          const a = await seedStore(prisma, 'loja-cota-suspensa', 'Item');
          tenantIds.add(a.tenantId);
          await enableDelivery(a);

          await tenantContext.runWithSystemScope(
            {
              name: 'test-fixture',
              owner: 'TenantIsolationTestHarness',
              reason: 'Suspender a conta da fixture pelo degrau administrativo',
            },
            () =>
              prisma.tenant.update({
                where: { id: a.tenantId },
                data: { lifecycleStatus: TenantLifecycleStatus.SUSPENDED },
              }),
          );

          const recusa = await quoteRoute(a).catch(
            (error: unknown) => error as HttpException,
          );

          expect(httpStatus(recusa)).toBe(409);
          expect(JSON.stringify(httpBody(recusa))).toContain(
            PUBLIC_STORE_UNAVAILABLE_CODE,
          );
        });

        ti(
          'o toggle aparece ligado na propria tela depois de salvar',
          async () => {
            const a = await seedStore(prisma, 'loja-toggle', 'Item');
            tenantIds.add(a.tenantId);
            await enableDelivery(a);

            // Sem o campo no `get()` o toggle nasceria desligado a cada abertura
            // da tela, e o dono ligaria a entrega para sempre.
            await expect(
              tenantContext.runWithTenant(a.tenantId, async () =>
                storefront.get(manager(a)),
              ),
            ).resolves.toMatchObject({
              acceptsDelivery: true,
              acceptsPickup: true,
            });
          },
        );

        ti('recusa ligar entrega sem a filial ter coordenada', async () => {
          const a = await seedStore(prisma, 'loja-sem-pino', 'Item');
          tenantIds.add(a.tenantId);

          // Sem origem o `DeliveryQuoteService` devolve taxa estimada de R$ 0 e
          // nunca chega a avaliar o raio: a loja passaria a entregar de graça
          // para qualquer CEP do país.
          const recusa = await tenantContext
            .runWithTenant(a.tenantId, async () =>
              storefront.update(manager(a), { acceptsDelivery: true }),
            )
            .catch((error: unknown) => error as HttpException);

          expect(httpStatus(recusa)).toBe(400);
          expect(recusa.message).toContain('Marque no mapa onde a filial fica');

          await expect(
            prisma.branchSettings.findFirst({
              where: { tenantId: a.tenantId, branchId: a.branchId },
              select: { publicOrderAcceptsDelivery: true },
            }),
          ).resolves.toEqual({ publicOrderAcceptsDelivery: false });
        });

        ti(
          'liga entrega com o aceite automatico ja ligado, e a entrega nasce conferida',
          async () => {
            const a = await seedStore(prisma, 'loja-auto-antes', 'Item');
            tenantIds.add(a.tenantId);
            await prisma.branch.update({
              where: { id: a.branchId },
              data: { latitude: -23.5613, longitude: -46.6565 },
            });
            await tenantContext.runWithTenant(a.tenantId, async () =>
              storefront.update(manager(a), { autoAccept: true }),
            );

            // Até 22/11/2026 este PUT era 400 ("Aceite automatico e entrega
            // nao podem ficar ligados juntos"). Agora as duas chaves convivem,
            // e o que protege a entrega é o NÍVEL, que nasce em OFF: a loja
            // que já aceitava retirada sozinha não passa a despachar entrega
            // sem ninguém olhar só por ter ligado a modalidade.
            await tenantContext.runWithTenant(a.tenantId, async () =>
              storefront.update(manager(a), { acceptsDelivery: true }),
            );

            await expect(
              prisma.branchSettings.findFirst({
                where: { tenantId: a.tenantId, branchId: a.branchId },
                select: {
                  publicOrderAutoAccept: true,
                  publicOrderAcceptsDelivery: true,
                  publicOrderAutoAcceptDelivery: true,
                },
              }),
            ).resolves.toEqual({
              publicOrderAutoAccept: true,
              publicOrderAcceptsDelivery: true,
              publicOrderAutoAcceptDelivery: 'OFF',
            });
          },
        );

        ti(
          'grava e devolve o nivel do aceite automatico na entrega',
          async () => {
            const a = await seedStore(prisma, 'loja-auto-nivel', 'Item');
            tenantIds.add(a.tenantId);

            for (const nivel of ['PAID_ONLINE', 'ALL', 'OFF'] as const) {
              const config = await tenantContext.runWithTenant(
                a.tenantId,
                async () =>
                  storefront.update(manager(a), { autoAcceptDelivery: nivel }),
              );
              expect(config.autoAcceptDelivery).toBe(nivel);
              await expect(
                prisma.branchSettings.findFirst({
                  where: { tenantId: a.tenantId, branchId: a.branchId },
                  select: { publicOrderAutoAcceptDelivery: true },
                }),
              ).resolves.toEqual({ publicOrderAutoAcceptDelivery: nivel });
            }

            // O CHECK do banco é a última guarda: valor fora da lista não
            // entra nem por escrita direta.
            await expect(
              prisma.branchSettings.updateMany({
                where: { tenantId: a.tenantId, branchId: a.branchId },
                data: { publicOrderAutoAcceptDelivery: 'SEMPRE' },
              }),
            ).rejects.toThrow(
              'BranchSettings_publicOrderAutoAcceptDelivery_check',
            );
          },
        );

        ti('aceita aceite automatico e entrega no MESMO corpo', async () => {
          const a = await seedStore(prisma, 'loja-auto-junto', 'Item');
          tenantIds.add(a.tenantId);
          await prisma.branch.update({
            where: { id: a.branchId },
            data: { latitude: -23.5613, longitude: -46.6565 },
          });

          // Ligar os dois de uma vez deixou de ser o furo: sem o nível
          // escolhido, nenhuma entrega é aceita sozinha.
          await tenantContext.runWithTenant(a.tenantId, async () =>
            storefront.update(manager(a), {
              autoAccept: true,
              acceptsDelivery: true,
            }),
          );

          await expect(
            prisma.branchSettings.findFirst({
              where: { tenantId: a.tenantId, branchId: a.branchId },
              select: {
                publicOrderAutoAccept: true,
                publicOrderAcceptsDelivery: true,
                publicOrderAutoAcceptDelivery: true,
              },
            }),
          ).resolves.toEqual({
            publicOrderAutoAccept: true,
            publicOrderAcceptsDelivery: true,
            publicOrderAutoAcceptDelivery: 'OFF',
          });
        });

        ti('desliga a retirada quando a loja passa a so entregar', async () => {
          const a = await seedStore(prisma, 'loja-so-entrega', 'Item');
          tenantIds.add(a.tenantId);
          await enableDelivery(a);

          await tenantContext.runWithTenant(a.tenantId, async () =>
            storefront.update(manager(a), { acceptsPickup: false }),
          );

          // `publicOrderAcceptsPickup` nasce `true` e também não tinha escrita.
          // Ligar só a entrega criaria o estado inverso e igualmente preso: uma
          // loja que só entrega e não tem como voltar.
          await expect(place(a, { fulfillment: 'PICKUP' })).rejects.toThrow(
            'Retirada indisponível agora.',
          );
        });

        ti(
          'grava na filial que ainda nao tem linha de configuracao',
          async () => {
            const a = await seedStore(prisma, 'loja-sem-settings', 'Item');
            tenantIds.add(a.tenantId);
            await prisma.branchSettings.deleteMany({
              where: { tenantId: a.tenantId, branchId: a.branchId },
            });
            await prisma.branch.update({
              where: { id: a.branchId },
              data: { latitude: -23.5613, longitude: -46.6565 },
            });

            await tenantContext.runWithTenant(a.tenantId, async () =>
              storefront.update(manager(a), { acceptsDelivery: true }),
            );

            // A linha de settings nasce sob demanda, em outro serviço. Com
            // `updateMany` o toggle de uma filial recém-criada não gravava nada,
            // não reclamava, e voltava sozinho ao recarregar a tela.
            await expect(
              prisma.branchSettings.findFirst({
                where: { tenantId: a.tenantId, branchId: a.branchId },
                select: { publicOrderAcceptsDelivery: true },
              }),
            ).resolves.toEqual({ publicOrderAcceptsDelivery: true });
          },
        );

        ti('recusa desligar as duas modalidades de uma vez', async () => {
          const a = await seedStore(prisma, 'loja-sem-modo', 'Item');
          tenantIds.add(a.tenantId);

          // Com as duas desligadas o link continua no ar: o cliente monta a
          // sacola inteira e só leva a recusa no envio. Quem quer parar de
          // receber pedido despublica o link.
          const recusa = await tenantContext
            .runWithTenant(a.tenantId, async () =>
              storefront.update(manager(a), { acceptsPickup: false }),
            )
            .catch((error: unknown) => error as HttpException);

          expect(httpStatus(recusa)).toBe(400);
          expect(recusa.message).toContain('retirada ou entrega');
        });
      });

      ti(
        'grava DELIVERY quando a loja entrega — o canal nao e mais fixo',
        async () => {
          const a = await seedStore(prisma, 'loja-entrega', 'Item');
          tenantIds.add(a.tenantId);
          await enableDelivery(a);

          const quoted = await quoteFor(a);
          await place(a, {
            fulfillment: 'DELIVERY',
            quoteToken: quoted.quoteToken,
          });

          // Antes disto o canal era `TAKEAWAY` fixo: o pedido de entrega nascia
          // como retirada, sumia da Central de Rotas, e o cliente esperava em casa
          // por comida parada no balcão.
          await expect(
            prisma.publicOrderTicket.findFirst({
              where: { tenantId: a.tenantId, branchId: a.branchId },
              select: { channel: true },
            }),
          ).resolves.toEqual({ channel: 'DELIVERY' });
        },
      );

      ti('recusa entrega sem quoteToken', async () => {
        const a = await seedStore(prisma, 'loja-sem-cotacao', 'Item');
        tenantIds.add(a.tenantId);
        await enableDelivery(a);

        // Sem cotação não existe taxa, e sem taxa a única saída seria aceitar
        // uma vinda do corpo — que é o cliente escolhendo quanto paga.
        const recusa = await place(a, { fulfillment: 'DELIVERY' }).catch(
          (error: unknown) => error as HttpException,
        );

        expect(recusa.message).toContain('Confirme o endereço');

        // O CÓDIGO é contrato de tela, não detalhe. O 400 deste endpoint já quer
        // dizer "a sacola está errada" (item esgotado, abaixo do mínimo), e o
        // storefront responde a ele mandando revisar a sacola. Cotação é
        // problema de ENDEREÇO: com 400 o cliente releria uma sacola correta
        // enquanto o botão continua recusando, sem nunca chegar ao passo que
        // resolve.
        expect(httpStatus(recusa)).toBe(422);

        expect(
          await prisma.publicOrderTicket.count({
            where: { tenantId: a.tenantId, branchId: a.branchId },
          }),
        ).toBe(0);
      });

      ti('recusa cotacao de outra loja', async () => {
        const a = await seedStore(prisma, 'loja-destino', 'Item');
        const b = await seedStore(prisma, 'loja-origem', 'Item');
        tenantIds.add(a.tenantId);
        tenantIds.add(b.tenantId);
        await enableDelivery(a);
        await tenantContext.runWithTenant(b.tenantId, () => enableDelivery(b));

        const alheia = await tenantContext.runWithTenant(b.tenantId, () =>
          quoteFor(b),
        );

        // A assinatura confere — o segredo é da plataforma. O que não confere é
        // o destinatário: a cotação barata de uma loja não paga a entrega de
        // outra, e muito menos atravessa tenant.
        await expect(
          place(a, {
            fulfillment: 'DELIVERY',
            quoteToken: alheia.quoteToken,
          }),
        ).rejects.toThrow('cotação de entrega expirou');
      });

      ti(
        'grava endereco, coordenada, precisao e taxa vindos do token',
        async () => {
          const a = await seedStore(prisma, 'loja-cotada', 'Item');
          tenantIds.add(a.tenantId);
          await enableDelivery(a);

          const quoted = await quoteFor(a);
          expect(quoted.delivery).toMatchObject({
            // 2 km de RUA (o roteador dublê), não os ~820 m de linha reta entre
            // os dois pontos. A faixa de 3 km cobra R$ 5.
            distanceMeters: 2_000,
            feeCents: 500,
            withinRange: true,
            estimated: false,
          });

          const placed = await place(a, {
            fulfillment: 'DELIVERY',
            quoteToken: quoted.quoteToken,
          });

          // 2 x R$ 22,90 de comida + R$ 5,00 de entrega.
          expect(placed.totalCents).toBe(5_080);

          await expect(
            prisma.publicOrderTicket.findFirst({
              where: { tenantId: a.tenantId, branchId: a.branchId },
              select: {
                channel: true,
                addressStreet: true,
                addressNumber: true,
                addressComplement: true,
                addressDistrict: true,
                addressCity: true,
                addressState: true,
                addressPostalCode: true,
                addressReference: true,
                latitude: true,
                longitude: true,
                precisionSource: true,
                precisionMeters: true,
                distanceMeters: true,
                deliveryFeeCents: true,
                subtotalCents: true,
                totalCents: true,
              },
            }),
          ).resolves.toEqual({
            channel: 'DELIVERY',
            addressStreet: 'Avenida Paulista',
            addressNumber: '1578',
            addressComplement: 'apto 91',
            addressDistrict: 'Bela Vista',
            addressCity: 'Sao Paulo',
            addressState: 'SP',
            addressPostalCode: '01310100',
            addressReference: 'portao verde',
            latitude: -23.5551,
            longitude: -46.6521,
            precisionSource: 'PIN_CONFIRMED',
            precisionMeters: 10,
            distanceMeters: 2_000,
            deliveryFeeCents: 500,
            subtotalCents: 4_580,
            totalCents: 5_080,
          });
        },
      );

      ti('o troco sai do total COM a entrega, nao so da comida', async () => {
        const a = await seedStore(prisma, 'loja-troco-entrega', 'Item');
        tenantIds.add(a.tenantId);
        await enableDelivery(a);
        const quoted = await quoteFor(a);

        await place(a, {
          fulfillment: 'DELIVERY',
          quoteToken: quoted.quoteToken,
          paymentIntent: 'CASH_ON_DELIVERY',
          cashTenderedCents: 10_000,
        });

        // R$ 45,80 + R$ 5,00 = R$ 50,80. Troco de R$ 100 é R$ 49,20 — e não
        // R$ 54,20, que mandaria o entregador com a taxa a menos no bolso.
        await expect(
          prisma.publicOrderTicket.findFirst({
            where: { tenantId: a.tenantId, branchId: a.branchId },
            select: { cashChangeCents: true },
          }),
        ).resolves.toEqual({ cashChangeCents: 4_920 });
      });

      ti('o aceite cria a corrida na Central de Rotas', async () => {
        const a = await seedStore(prisma, 'loja-corrida', 'Item', {
          kitchenStation: true,
        });
        tenantIds.add(a.tenantId);
        await enableDelivery(a);

        const quoted = await quoteFor(a);
        await place(a, {
          fulfillment: 'DELIVERY',
          quoteToken: quoted.quoteToken,
        });

        const ticket = await prisma.publicOrderTicket.findFirstOrThrow({
          where: { tenantId: a.tenantId, branchId: a.branchId },
          select: { id: true },
        });

        const operator: JwtPayload = {
          sub: randomUUID(),
          tenantId: a.tenantId,
          branchId: a.branchId,
          email: 'gerente@loja.tld',
        };

        const accepted = await tenantContext.runWithTenant(
          a.tenantId,
          async () => inbox.accept(operator, ticket.id),
        );

        // Sem isto o pedido nascia como comida na cozinha e NADA na Central de
        // Rotas: ninguém era despachado, e o restaurante só descobria quando o
        // cliente ligava perguntando da entrega.
        const delivery = await prisma.deliveryOrder.findFirst({
          where: { tenantId: a.tenantId, branchId: a.branchId },
          select: {
            orderId: true,
            latitude: true,
            longitude: true,
            deliveryFeeCents: true,
            distanceMeters: true,
            addressLine: true,
            neighborhood: true,
            status: true,
          },
        });

        expect(delivery).toEqual({
          orderId: accepted.orderId,
          latitude: -23.5551,
          longitude: -46.6521,
          deliveryFeeCents: 500,
          distanceMeters: 2_000,
          addressLine:
            'Avenida Paulista, 1578 — apto 91 — Bela Vista — Sao Paulo/SP (ref.: portao verde)',
          neighborhood: 'Bela Vista',
          status: 'PENDING',
        });

        // A taxa entra na conta como linha própria. Sem ela o caixa fecharia o
        // dia com diferença exatamente do tamanho das entregas.
        await expect(
          prisma.order.findFirstOrThrow({
            where: { tenantId: a.tenantId, branchId: a.branchId },
            select: { totalCents: true, subtotalCents: true, channel: true },
          }),
        ).resolves.toEqual({
          channel: 'DELIVERY',
          subtotalCents: 4_580,
          totalCents: 5_080,
        });
      });

      ti('o aceite de RETIRADA nao cria corrida', async () => {
        const a = await seedStore(prisma, 'loja-balcao', 'Item', {
          kitchenStation: true,
        });
        tenantIds.add(a.tenantId);

        await place(a);
        const ticket = await prisma.publicOrderTicket.findFirstOrThrow({
          where: { tenantId: a.tenantId, branchId: a.branchId },
          select: { id: true },
        });

        await tenantContext.runWithTenant(a.tenantId, async () =>
          inbox.accept(
            {
              sub: randomUUID(),
              tenantId: a.tenantId,
              branchId: a.branchId,
              email: 'gerente@loja.tld',
            },
            ticket.id,
          ),
        );

        // Contraprova do teste acima: uma corrida criada para quem vem buscar
        // no balcão colocaria um entregador na rua sem entrega nenhuma.
        expect(
          await prisma.deliveryOrder.count({
            where: { tenantId: a.tenantId, branchId: a.branchId },
          }),
        ).toBe(0);
      });

      /**
       * O ACOMPANHAMENTO — a jornada que o cliente vê, e a fronteira que ela
       * não pode alargar.
       *
       * Mora dentro do bloco de entrega porque reusa o cenário inteiro dele
       * (filial com coordenada, zonas, cotação assinada): a jornada só tem os
       * degraus de rua quando existe uma corrida de verdade para andar.
       *
       * As duas perguntas destes casos:
       *
       *   1. o cliente vê o pedido ANDAR — antes disto a tela parava em
       *      "aceito" e ele ligava para a loja perguntando se já tinha saído;
       *   2. e não vê mais nada além disso. O link circula em grupo de
       *      família: a asserção de CONJUNTO EXATO das chaves é o que impede
       *      que endereço, telefone do entregador ou id interno entrem na
       *      resposta por conveniência de tela.
       */
      describe('acompanhamento por token', () => {
        /**
         * O controller do storefront como o Nest o monta — inclusive a caixa
         * de entrada REAL, que é quem executa o cancelamento do cliente. Um
         * dublê aqui provaria só que o controller chama alguém.
         */
        function publicController() {
          return new PublicStoreController(
            menu,
            orders,
            {} as never,
            quotes,
            prisma,
            quoteQuota,
            storefrontSignals,
            inbox,
            config,
            idempotency,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            undefined,
            storeAccountGate,
          );
        }

        /** A rota de acompanhamento, com o tenant vinculado como o guard faz. */
        function trackRoute(
          a: Awaited<ReturnType<typeof seedStore>>,
          token: string,
        ) {
          return tenantContext.runWithTenant(a.tenantId, async () => {
            return publicController().track(resolvedStore(a) as never, token);
          });
        }

        /** A rota de cancelamento, montada do mesmo jeito. */
        function cancelRoute(
          a: Awaited<ReturnType<typeof seedStore>>,
          token: string,
        ) {
          const idempotencyKey = createHash('sha256')
            .update(token)
            .digest('hex');
          return tenantContext.runWithTenant(a.tenantId, async () => {
            return publicController().cancel(
              resolvedStore(a) as never,
              token,
              `cancel:${idempotencyKey}`,
            );
          });
        }

        function operatorOf(a: { tenantId: string; branchId: string }) {
          return {
            sub: randomUUID(),
            tenantId: a.tenantId,
            branchId: a.branchId,
            email: 'gerente@loja.tld',
          } satisfies JwtPayload;
        }

        async function ticketOf(a: { tenantId: string; branchId: string }) {
          return prisma.publicOrderTicket.findFirstOrThrow({
            where: { tenantId: a.tenantId, branchId: a.branchId },
            select: { id: true },
          });
        }

        ti(
          'a resposta tem DOZE campos, e a lista é escrita à mão',
          async () => {
            const a = await seedStore(prisma, 'loja-track-chaves', 'Item');
            tenantIds.add(a.tenantId);

            const placed = await place(a);
            const body = await trackRoute(a, placed.trackingToken);

            // Conjunto EXATO. Uma chave a mais quebra este teste de propósito: é
            // o que transforma "alarguei a projeção" em erro no commit em vez de
            // vazamento em produção.
            expect(Object.keys(body)).toEqual([
              'journeyStep',
              'fulfillment',
              'promisedWindow',
              'totalCents',
              'placedAt',
              'serverNow',
              'rejectReason',
              'paymentStatus',
              'awaitingPayment',
              // 01/09: o copia-e-cola do Pix, para o pedido sobreviver ao F5 e a
              // troca de aparelho. A lista CRESCEU — nenhuma chave saiu.
              'paymentAction',
              'displayCode',
              // 29/08: a hora agendada, para o link sobreviver a ser reaberto
              // noutro aparelho. A lista CRESCEU — nenhuma chave saiu.
              'scheduledFor',
              // 19/09: o codigo da porta, so entre a saida e a baixa. A lista
              // CRESCEU — nenhuma chave saiu.
              'deliveryCode',
            ]);
            // Recem-enviado nao saiu para entrega nenhuma: presente e nulo,
            // como todo campo de janela fora da janela dele.
            expect(body.deliveryCode).toBeNull();
            // Recem-enviado nao tem pedido interno: o numero do balcao ainda
            // nao existe — presente e nulo, nunca ausente.
            expect(body.displayCode).toBeNull();
            // Pedido para agora: presente e nulo, pelo mesmo motivo. Este caso
            // nao agenda nada, entao `null` e a verdade.
            expect(body.scheduledFor).toBeNull();
            // Pedido que paga na entrega não tem cobrança: o campo existe e é
            // nulo, em vez de aparecer só às vezes — chave que some conforme o
            // caso é o que faz a tela do cliente virar `undefined`.
            expect(body.paymentStatus).toBeNull();
            /*
             * E ele TAMBEM ja chegou na loja: a filial deste caso nao exige
             * pagamento antes, e quem paga na entrega nunca e retido de
             * qualquer forma.
             *
             * A assercao vale mais do que parece: `awaitingPayment` decide a
             * frase que o cliente le depois de enviar. `true` aqui mandaria
             * quem escolheu dinheiro na porta "pagar pelo codigo abaixo", e
             * nao ha codigo nenhum abaixo.
             */
            expect(body.awaitingPayment).toBe(false);
          },
        );

        ti(
          'nao devolve endereco, telefone nem id interno em NENHUM estado',
          async () => {
            const a = await seedStore(prisma, 'loja-track-vazamento', 'Item', {
              kitchenStation: true,
            });
            tenantIds.add(a.tenantId);
            await enableDelivery(a);

            const quoted = await quoteFor(a);
            const placed = await place(a, {
              fulfillment: 'DELIVERY',
              quoteToken: quoted.quoteToken,
              customerName: 'Maria',
              customerPhone: '11987654321',
            });

            const ticket = await ticketOf(a);
            await tenantContext.runWithTenant(a.tenantId, async () =>
              inbox.accept(operatorOf(a), ticket.id),
            );

            const corpo = JSON.stringify(
              await trackRoute(a, placed.trackingToken),
            );

            // Asserção sobre o corpo SERIALIZADO, e não sobre as chaves de topo:
            // um campo aninhado (dentro da janela prometida, por exemplo) passaria
            // pela contagem de chaves e chegaria ao cliente do mesmo jeito.
            for (const proibido of [
              'Paulista',
              '11987654321',
              'Maria',
              '-23.5551',
              ticket.id,
            ]) {
              expect(corpo).not.toContain(proibido);
            }
          },
        );

        ti('a jornada anda: aceite, despacho e baixa', async () => {
          const a = await seedStore(prisma, 'loja-track-jornada', 'Item', {
            kitchenStation: true,
          });
          tenantIds.add(a.tenantId);
          await enableDelivery(a);

          const quoted = await quoteFor(a);
          const placed = await place(a, {
            fulfillment: 'DELIVERY',
            quoteToken: quoted.quoteToken,
          });

          // 1) Enviado: ninguém olhou ainda.
          await expect(
            trackRoute(a, placed.trackingToken).then(
              (body) => body.journeyStep,
            ),
          ).resolves.toBe('PENDING_REVIEW');

          const ticket = await ticketOf(a);
          await tenantContext.runWithTenant(a.tenantId, async () =>
            inbox.accept(operatorOf(a), ticket.id),
          );

          // 2) Aceito: o pedido do link nasce EM PREPARO porque tem praça de
          // produção — é o mesmo caminho do pedido de balcão.
          const aceito = await trackRoute(a, placed.trackingToken);
          expect(aceito.journeyStep).toBe('EM_PREPARO');

          /*
           * A JANELA PROMETIDA AGORA VEM DA PROMESSA CONGELADA (§A3/F5), e não
           * mais da faixa de preparo derivada na leitura.
           *
           * Enquanto `promisedDeadlineAt` não tinha escritor, o fim da janela
           * era `reviewedAt + prepMax` e este teste media 20 min de largura
           * (40 − 20). Com o aceite gravando a promessa, o fim passa a ser o
           * número que a LOJA assumiu — preparo máximo mais os 12 min de rota
           * que o roteirizador desta suíte devolve para os 2 km fixos —, e é
           * contra ele que a pontualidade vai ser medida.
           */
          const corrida = await prisma.deliveryOrder.findFirstOrThrow({
            where: { tenantId: a.tenantId, branchId: a.branchId },
            select: { promisedAt: true, promisedDeadlineAt: true },
          });
          expect(corrida.promisedDeadlineAt).not.toBeNull();
          // Pedido imediato NÃO grava `promisedAt`: naquela coluna `null`
          // significa "para agora" e um valor significa hora agendada. Repetir
          // o instante do aceite apagaria a diferença.
          expect(corrida.promisedAt).toBeNull();

          expect(aceito.promisedWindow).not.toBeNull();
          const inicio = Date.parse(aceito.promisedWindow!.from);
          const fim = Date.parse(aceito.promisedWindow!.to);
          // O fim é a promessa congelada, ao milissegundo: se a tela mostrasse
          // um número e a Central medisse outro, a pontualidade voltaria a ser
          // uma conta que ninguém consegue conferir.
          expect(fim).toBe(corrida.promisedDeadlineAt!.getTime());
          /*
           * 32 min de largura: 40 de preparo + 12 de rota, menos os 20 do piso
           * da faixa mínima da filial. Cresceu porque o prazo passou a incluir
           * a rua.
           *
           * A comparação tem folga de um minuto, e a folga é um FATO do
           * desenho, não frouxidão de teste: a promessa é congelada ANTES da
           * transação (medir rota é rede, e rede dentro da transação segura as
           * linhas do pedido), enquanto `reviewedAt` é escrito DENTRO dela.
           * Os dois instantes distam o tempo de materializar pedido, comanda,
           * conta e baixa de estoque — dezenas a centenas de milissegundos —, e
           * uma igualdade exata aqui seria um teste que reprova sozinho no
           * primeiro dia de banco lento.
           */
          expect(fim - inicio).toBeLessThanOrEqual(32 * 60_000);
          expect(fim - inicio).toBeGreaterThan(31 * 60_000);

          // 3) Despachado: quem manda no degrau é a corrida, não a cozinha —
          // a comida já não está na loja.
          await prisma.deliveryOrder.updateMany({
            where: { tenantId: a.tenantId, branchId: a.branchId },
            data: { status: 'DISPATCHED', dispatchedAt: new Date() },
          });
          await expect(
            trackRoute(a, placed.trackingToken).then(
              (body) => body.journeyStep,
            ),
          ).resolves.toBe('SAIU_PARA_ENTREGA');

          // 4) Baixado.
          await prisma.deliveryOrder.updateMany({
            where: { tenantId: a.tenantId, branchId: a.branchId },
            data: { status: 'DELIVERED', deliveredAt: new Date() },
          });
          await expect(
            trackRoute(a, placed.trackingToken).then(
              (body) => body.journeyStep,
            ),
          ).resolves.toBe('ENTREGUE');
        });

        ti(
          'a janela da retirada nao muda quando o dono mexe no preparo depois',
          async () => {
            const a = await seedStore(prisma, 'loja-retirada-congela', 'Item', {
              kitchenStation: true,
            });
            tenantIds.add(a.tenantId);

            const placed = await place(a);
            const ticket = await ticketOf(a);
            await tenantContext.runWithTenant(a.tenantId, async () =>
              inbox.accept(operatorOf(a), ticket.id),
            );

            const antes = await trackRoute(a, placed.trackingToken);
            expect(antes.promisedWindow).not.toBeNull();

            // A RETIRADA CONGELA NO PEDIDO — a entrega congela na corrida, e quem
            // retira não tem corrida nenhuma.
            const pedido = await prisma.order.findFirstOrThrow({
              where: { tenantId: a.tenantId, branchId: a.branchId },
              select: { promisedAt: true, promisedDeadlineAt: true },
            });
            expect(pedido.promisedDeadlineAt).not.toBeNull();
            // `promisedAt` NULO num pedido imediato, e isso é a asserção — não
            // uma omissão. Naquela coluna `null` significa "para agora" e um
            // valor significa hora AGENDADA, exatamente como o canal do parceiro
            // já a usa; repetir ali o instante do aceite apagaria a única forma
            // de distinguir o pedido de agora do pedido de amanhã às 20h.
            expect(pedido.promisedAt).toBeNull();
            // E o fim da janela que o cliente lê É o prazo gravado, ao
            // milissegundo: se a tela mostrasse um número e o banco guardasse
            // outro, a promessa não seria congelada coisa nenhuma.
            expect(antes.promisedWindow!.to).toBe(
              pedido.promisedDeadlineAt!.toISOString(),
            );

            /*
             * O DONO MEXE NO PREPARO DEPOIS — e é isto que a coluna existe para
             * impedir.
             *
             * Enquanto o prazo era recalculado a cada leitura contra a faixa
             * ATUAL da filial, trocar "20–40" por "20–60" às 20h reescrevia o que
             * a loja prometeu a quem pediu às 19h: o cliente abria a mesma tela do
             * mesmo pedido e lia outro horário, sem que nada tivesse acontecido
             * com a comida dele. Com o prazo congelado, mudar a configuração vale
             * do próximo pedido em diante — que é o único momento em que uma
             * política nova pode valer.
             *
             * O TETO É O QUE MUDA AQUI, e o piso fica de fora de propósito: o
             * COMEÇO da janela continua sendo derivado (`reviewedAt +
             * prepMinutesMin`), porque congelá-lo exigiria uma terceira coluna e
             * `promisedAt` já tem dono semântico. Ou seja: mexer no PISO ainda
             * move o início da janela de um pedido já aceito. Fica dito em vez de
             * escondido — e é o teto que carrega a promessa que a pontualidade
             * mede.
             */
            await prisma.branchSettings.updateMany({
              where: { tenantId: a.tenantId, branchId: a.branchId },
              data: { publicStorePrepMinutesMax: 60 },
            });

            const depois = await trackRoute(a, placed.trackingToken);
            expect(depois.promisedWindow).toEqual(antes.promisedWindow);
          },
        );

        ti(
          'a retirada termina em PRONTO PARA RETIRAR, e nao em "saiu"',
          async () => {
            const a = await seedStore(prisma, 'loja-track-balcao', 'Item', {
              kitchenStation: true,
            });
            tenantIds.add(a.tenantId);

            const placed = await place(a);
            const ticket = await ticketOf(a);
            await tenantContext.runWithTenant(a.tenantId, async () =>
              inbox.accept(operatorOf(a), ticket.id),
            );

            // A cozinha termina o pedido. Quem vem buscar precisa da palavra que
            // manda ele SAIR DE CASA — "pronto" sem mais nada não faz ninguém ir
            // ao balcão.
            await prisma.order.updateMany({
              where: { tenantId: a.tenantId, branchId: a.branchId },
              data: { status: 'READY' },
            });

            await expect(
              trackRoute(a, placed.trackingToken).then(
                (body) => body.journeyStep,
              ),
            ).resolves.toBe('PRONTO_PARA_RETIRAR');
          },
        );

        ti('o motivo da recusa chega a quem foi recusado', async () => {
          const a = await seedStore(prisma, 'loja-track-recusa', 'Item');
          tenantIds.add(a.tenantId);

          const placed = await place(a);
          const ticket = await ticketOf(a);
          await tenantContext.runWithTenant(a.tenantId, async () =>
            inbox.reject(operatorOf(a), ticket.id, 'Acabou a massa hoje'),
          );

          const body = await trackRoute(a, placed.trackingToken);
          expect(body.journeyStep).toBe('RECUSADO');
          // Gravado desde sempre e nunca projetado: o cliente ficava esperando
          // comida que ninguém ia fazer.
          expect(body.rejectReason).toBe('Acabou a massa hoje');
          // Recusado não tem promessa: uma janela aqui mandaria esperar.
          expect(body.promisedWindow).toBeNull();
        });

        ti('motivo com HTML sai sem marcacao nenhuma', async () => {
          const a = await seedStore(prisma, 'loja-track-html', 'Item');
          tenantIds.add(a.tenantId);

          const placed = await place(a);
          const ticket = await ticketOf(a);
          // O motivo é escrito por um operador autenticado e gravado CRU
          // (`trim().slice(0,280)`, sem sanitização). A saída é a única chance.
          await tenantContext.runWithTenant(a.tenantId, async () =>
            inbox.reject(
              operatorOf(a),
              ticket.id,
              'Sem <b>estoque</b> <script>alert(1)</script>',
            ),
          );

          const body = await trackRoute(a, placed.trackingToken);
          expect(body.rejectReason).not.toContain('<');
          expect(body.rejectReason).not.toContain('>');
          expect(body.rejectReason).toContain('Sem estoque');
        });

        ti('token de outra loja continua devolvendo o mesmo 404', async () => {
          const a = await seedStore(prisma, 'loja-track-a', 'Item');
          const b = await seedStore(prisma, 'loja-track-b', 'Item');
          tenantIds.add(a.tenantId);
          tenantIds.add(b.tenantId);

          const placed = await place(a);

          // A jornada nova lê DUAS tabelas a mais (pedido interno e corrida).
          // Se o escopo tivesse ficado só no ticket, o pedido de outra loja
          // apareceria pelo caminho novo — por isso o caso de isolamento é
          // repetido aqui, e não herdado do teste antigo.
          const negado = await trackRoute(b, placed.trackingToken).catch(
            (error: unknown) => error as HttpException,
          );
          expect(httpStatus(negado)).toBe(404);
        });

        /**
         * O CANCELAMENTO PELO CLIENTE (§C3a) — a sétima rota anônima.
         *
         * Mora aqui porque é a mesma porta: o token que mostra a jornada é o
         * que autoriza desistir dela. Os casos abaixo cobrem as três coisas
         * que decidem se uma escrita anônima pode existir — o que ela muda, o
         * que ela NÃO muda, e o que acontece quando alguém bate duas vezes.
         */
        describe('cancelamento pelo cliente', () => {
          /**
           * A RECUSA de uma chamada que DEVIA falhar, com o tipo certo.
           *
           * `.catch((e) => e as HttpException)` produz a união "corpo ou
           * exceção", e aí `negado.getStatus()` chama um método que metade da
           * união não tem: o compilador desiste, o valor vira `any` e o
           * orçamento de lint da casa paga a conta. Aqui o tipo é um só — e a
           * chamada que NÃO falha morre com uma frase que diz o que se
           * esperava, em vez de seguir e quebrar numa asserção adiante.
           */
          function recusaDe<T>(chamada: Promise<T>): Promise<HttpException> {
            return chamada.then(
              () => {
                throw new Error('a chamada devia ter sido recusada');
              },
              (erro: unknown) => erro as HttpException,
            );
          }

          ti(
            'desiste antes de a loja olhar, e a jornada diz CANCELADO',
            async () => {
              const a = await seedStore(prisma, 'loja-cancela', 'Item');
              tenantIds.add(a.tenantId);

              const placed = await place(a);

              await expect(
                cancelRoute(a, placed.trackingToken),
              ).resolves.toEqual({ status: 'CANCELADO' });

              const journal = await prisma.idempotencyKey.findFirstOrThrow({
                where: { tenantId: a.tenantId, branchId: a.branchId },
                select: { key: true, requestHash: true, response: true },
              });
              expect(JSON.stringify(journal)).not.toContain(
                placed.trackingToken,
              );

              const body = await trackRoute(a, placed.trackingToken);
              // CANCELADO e não RECUSADO. O enum do banco tem os dois desfechos
              // na MESMA linha (`REJECTED`), e sem a marca de autoria a tela
              // diria "a loja não pôde aceitar" para quem apertou Cancelar — o
              // sistema culpando a loja por uma decisão do cliente.
              expect(body.journeyStep).toBe('CANCELADO');
              // A frase gravada é para a fila do operador. Devolvê-la aqui faria
              // a tela do cliente explicar a ele o que ele mesmo acabou de
              // fazer, com um texto que a projeção só entrega na recusa.
              expect(body.rejectReason).toBeNull();
              expect(body.promisedWindow).toBeNull();

              // A CONSEQUÊNCIA QUE IMPORTA PARA A LOJA: o cartão sai da fila. Um
              // ticket cancelado que continua na caixa de entrada é comida sendo
              // produzida para quem já desistiu.
              const fila = await tenantContext.runWithTenant(
                a.tenantId,
                async () => inbox.list(operatorOf(a)),
              );
              expect(fila).toHaveLength(0);
            },
          );

          ti(
            'o segundo clique devolve o mesmo corpo, sem uma segunda transicao',
            async () => {
              const a = await seedStore(prisma, 'loja-cancela-2x', 'Item');
              tenantIds.add(a.tenantId);

              const placed = await place(a);

              const primeiro = await cancelRoute(a, placed.trackingToken);
              const decidido = await prisma.publicOrderTicket.findFirstOrThrow({
                where: { tenantId: a.tenantId, branchId: a.branchId },
                select: { reviewedAt: true, status: true },
              });

              const segundo = await cancelRoute(a, placed.trackingToken);
              const depois = await prisma.publicOrderTicket.findFirstOrThrow({
                where: { tenantId: a.tenantId, branchId: a.branchId },
                select: { reviewedAt: true, status: true },
              });

              // Mesmo corpo: o cliente que tocou duas vezes (ou recarregou a
              // aba) não pode ver erro na segunda.
              expect(segundo).toEqual(primeiro);
              // E UMA transição só. Sem o CAS, a segunda escrita reescreveria
              // `reviewedAt` — e o instante do cancelamento, que é o que conta no
              // teto por hora e na auditoria, passaria a ser o do último clique.
              expect(depois).toEqual(decidido);
            },
          );

          ti(
            'depois do aceite recusa com 409 e manda ligar para a loja',
            async () => {
              const a = await seedStore(prisma, 'loja-cancela-tarde', 'Item', {
                kitchenStation: true,
              });
              tenantIds.add(a.tenantId);

              const placed = await place(a);
              const ticket = await ticketOf(a);
              await tenantContext.runWithTenant(a.tenantId, async () =>
                inbox.accept(operatorOf(a), ticket.id),
              );

              const negado = await recusaDe(
                cancelRoute(a, placed.trackingToken),
              );

              // 409 e não 403: quem tem o token tem o direito de pedir; o que
              // mudou foi o estado do mundo — a comida está sendo feita.
              expect(negado.getStatus()).toBe(409);
              expect(JSON.stringify(negado.getResponse())).toContain(
                'Ligue para a loja',
              );

              // O QUE A ROTA NÃO PODE FAZER. Se ela cancelasse produção, quem
              // tem o link (que circula em grupo de família) poderia derrubar
              // comanda, conta e baixa de estoque de um pedido já aceito.
              await expect(
                prisma.order.findFirstOrThrow({
                  where: { tenantId: a.tenantId, branchId: a.branchId },
                  select: { status: true },
                }),
              ).resolves.not.toMatchObject({ status: 'CANCELLED' });
            },
          );

          ti('token de outra loja nao cancela pedido nenhum', async () => {
            const a = await seedStore(prisma, 'loja-cancela-a', 'Item');
            const b = await seedStore(prisma, 'loja-cancela-b', 'Item');
            tenantIds.add(a.tenantId);
            tenantIds.add(b.tenantId);

            const placed = await place(a);

            const negado = await recusaDe(cancelRoute(b, placed.trackingToken));
            // O MESMO 404 do token inexistente. Um 403 aqui confirmaria a
            // existência do pedido para quem tentou.
            expect(negado.getStatus()).toBe(404);

            // E o `where` não mentiu: o ticket da loja A continua de pé.
            await expect(
              prisma.publicOrderTicket.findFirstOrThrow({
                where: { tenantId: a.tenantId, branchId: a.branchId },
                select: { status: true },
              }),
            ).resolves.toEqual({ status: 'PENDING_REVIEW' });
          });

          ti(
            'o teto agregado da filial vale tambem para o cancelamento',
            async () => {
              const a = await seedStore(prisma, 'loja-cancela-teto', 'Item');
              tenantIds.add(a.tenantId);

              const primeiro = await place(a);
              const segundo = await place(a);

              // O teto é apertado DEPOIS dos envios de propósito: o mesmo número
              // governa as duas rotas, e apertá-lo antes barraria a criação em
              // vez do cancelamento — o teste ficaria verde provando outra coisa.
              await prisma.branchSettings.updateMany({
                where: { tenantId: a.tenantId, branchId: a.branchId },
                data: { publicOrderHourlyCap: 1 },
              });

              await expect(
                cancelRoute(a, primeiro.trackingToken),
              ).resolves.toEqual({ status: 'CANCELADO' });

              const negado = await recusaDe(
                cancelRoute(a, segundo.trackingToken),
              );
              // 503 e não 429 pelo mesmo motivo do envio: o problema não é a
              // taxa DESTE cliente, é a capacidade da loja.
              expect(negado.getStatus()).toBe(503);
              expect(JSON.stringify(negado.getResponse())).toContain(
                'Ligue para a loja',
              );

              // E o teto recusa sem transicionar nada: o segundo ticket segue na
              // fila, que é o único estado do qual o cliente pode tentar de novo.
              expect(
                await prisma.publicOrderTicket.count({
                  where: {
                    tenantId: a.tenantId,
                    branchId: a.branchId,
                    status: 'PENDING_REVIEW',
                  },
                }),
              ).toBe(1);
            },
          );
        });
      });
    });

    ti('ignora preco vindo do cliente', async () => {
      const a = await seedStore(prisma, 'loja-preco', 'Item');
      tenantIds.add(a.tenantId);

      const placed = await place(a, {
        items: [
          { productId: a.productId, quantity: 2, unitPriceCents: 1, note: 'x' },
        ],
      });

      // O corpo nunca informa valor. 2 x 2290 = 4580, não 2.
      expect(placed.totalCents).toBe(4_580);
    });
  });
});

/** O dono na tela de Configurações: `branch.manage` sobre a própria filial. */
function manager(a: { tenantId: string; branchId: string }): JwtPayload {
  return {
    sub: randomUUID(),
    tenantId: a.tenantId,
    branchId: a.branchId,
    email: 'dono@loja.tld',
  };
}

async function seedStore(
  prisma: PrismaService,
  slug: string,
  productName: string,
  options: { openShift?: boolean; kitchenStation?: boolean } = {},
) {
  const outerScope = new TenantContextService().current()?.scope;
  const tenantId =
    outerScope?.kind === 'tenant' && !tenantIds.has(outerScope.tenantId)
      ? outerScope.tenantId
      : randomUUID();
  const branchId = randomUUID();
  const productId = randomUUID();
  const categoryId = randomUUID();
  const kitchenStationId = randomUUID();

  tenantIds.add(tenantId);
  await new TenantContextService().runWithSystemScope(
    {
      name: 'test-fixture',
      owner: 'TenantIsolationTestHarness',
      reason: 'Criar tenant global da fixture no banco descartavel',
    },
    () =>
      prisma.tenant.create({
        data: { id: tenantId, name: 'Restaurante', slug: `t-${randomUUID()}` },
      }),
  );
  return new TenantContextService().runWithTenant(tenantId, async () => {
    await prisma.branch.create({
      // Slug de filial HOMÔNIMO entre tenants de propósito: é legal, e é a razão
      // de o endereço público morar noutra tabela.
      data: {
        id: branchId,
        tenantId,
        name: 'Centro',
        slug: 'centro',
        publicOrderingEnabled: true,
      },
    });
    await prisma.branchSettings.create({
      data: { tenantId, branchId, publicOrderAcceptsPickup: true },
    });
    await prisma.branchStorefrontSlug.create({
      data: { slug, tenantId, branchId, createdBy: 'seed' },
    });
    await prisma.category.create({
      data: { id: categoryId, tenantId, branchId, name: 'Principais' },
    });

    // A filial sempre tem praça ativa: sem nenhuma, o cardápio mostra tudo
    // esgotado e o ticket recusa. A opção diz só se o PRODUTO aponta para ela;
    // quem não aponta vai para a padrão no aceite.
    await prisma.kitchenStation.create({
      data: { id: kitchenStationId, tenantId, branchId, name: 'Cozinha' },
    });

    await prisma.product.create({
      data: {
        id: productId,
        tenantId,
        branchId,
        categoryId,
        kitchenStationId: options.kitchenStation ? kitchenStationId : null,
        name: productName,
        priceCents: 2_290,
      },
    });

    if (options.openShift !== false) {
      await prisma.shift.create({
        data: {
          tenantId,
          branchId,
          status: 'OPEN',
          openedAt: new Date(),
          openedBy: randomUUID(),
        },
      });
    }

    return { tenantId, branchId, productId, slug };
  });
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 3;
      if (key === 'NODE_ENV') return 'test';
      if (key === 'PUBLIC_STORE_ENABLED') return 'true';
      if (key === 'PUBLIC_STOREFRONT') return 'true';
      if (key === 'PUBLIC_PICKUP') return 'true';
      if (key === 'DELIVERY_ENABLED') return 'true';
      if (key === 'PUBLIC_DELIVERY') return 'true';
      if (key === 'PUBLIC_ADDRESS_MAP') return 'true';
      if (key === 'PUBLIC_PIX_ONLINE') return 'false';
      if (key === 'PUBLIC_STORE_TOKEN_SECRET') return 'ab'.repeat(32);
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
