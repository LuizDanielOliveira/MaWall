import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  IntegrationAuthorityMode,
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationMode,
  IntegrationReconciliationStatus,
  IntegrationSyncRunStatus,
  KitchenTicketStatus,
  OrderChannel,
  OrderItemStatus,
  OrderOrigin,
  OrderStatus,
  ProductType,
  ProviderCommandStatus,
  ProviderCommandType,
  StationType,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { departureEligibility } from '../delivery/delivery-kitchen-schedule';
import { KitchenService } from '../kitchen/kitchen.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { AdapterRegistryService } from './adapter-registry.service';
import { IfoodAdapter } from './adapters/ifood.adapter';
import {
  CHANNEL_ORDER_STATION_DIVERTED_ISSUE,
  CHANNEL_ORDER_WITHOUT_STATION_ISSUE,
  raiseChannelStationIssue,
  STRANDED_OUT_OF_WINDOW_NOTE,
} from './channel-item-station';
import { ChannelScheduledOrdersService } from './channel-scheduled-orders.service';
import { ChannelOrderProgressService } from './channel-order-progress.service';
import { ChannelOrderReviewService } from './channel-order-review.service';
import type { AdapterContext } from './contracts/integration-adapter';
import { InMemoryIfoodOrderReadStore } from './ifood-order-read-ledger';
import { IntegrationProductLinksService } from './integration-product-links.service';
import { resolveAuthority } from './integration-authority';
import {
  applyPartnerOrderStatus,
  CHANNEL_ORDER_MATERIALIZATION_FAILED_ISSUE,
  IntegrationSyncService,
  linkChannelOrders,
  loadProductMappings,
} from './integration-sync.service';
import { AUTO_PRODUCTS_CATEGORY_NAME } from './channel-auto-products';
import {
  ScriptedSecretResolver,
  ScriptedTransport,
  goldenJson,
  type ScriptEntry,
} from '../../test/provider-harness';

/**
 * O CAMINHO INTEIRO do pedido do iFood por polling, contra o Postgres real.
 *
 * Cada trecho deste caminho ja tem prova propria: o adapter contra o
 * transporte roteirizado (ifood.adapter.spec), a materializacao contra o
 * banco (integration-replay-reconciliation), o aceite (channel-order-review
 * .integration.spec), o vinculo de produto (integration-product-links
 * .integration.spec) e o escoamento do diario (integration-provider-command
 * -replay). O que NENHUMA delas prova e que as pecas se encaixam: que o
 * registro canonico que o adapter produz a partir do payload REAL do parceiro
 * e o registro que o materializador sabe ler, que o vinculo gravado pela tela
 * de produtos e o que a leitura seguinte encontra, e que o aceite humano sobre
 * o pedido materializado pelo polling e o que abre comanda e enfileira o
 * comando que o drain manda ao parceiro.
 *
 * O que e de PRODUCAO aqui: adapter, registro, scheduler, materializador,
 * revisao, progresso, diario e o toque de PRONTO da cozinha
 * (`KitchenService.readyTicket`, o mesmo do KDS), sobre o banco descartavel.
 * O que e DUBLE, dito por inteiro (ver `buildPilot`):
 * - o FIO: `ScriptedTransport` responde no lugar do iFood com os goldens
 *   versionados (`events-placed.json`, `order-detail.json`, `token-ok.json`);
 * - o servico de conexoes: `findScoped` e `context` leem a linha real do
 *   banco, mas `assertConnectionSecretScope` e
 *   `assertConnectionExecutionPolicy` sao no-op — a politica de execucao
 *   (modo, escopo do segredo) NAO esta em prova aqui;
 * - entitlements (sempre habilitado), realtime (`emitToBranch` capturado),
 *   baixa de estoque e geocodificador (ambos vazios), e os eventos de
 *   dominio da cozinha (no-op, o padrao do construtor do `KitchenService`);
 * - somente a eleicao global de `drainDueConnections`: a fixture a troca
 *   pelo `drainConnectionNow` REAL da conexao capturada neste piloto.
 *
 * O que fica FORA, dito por inteiro:
 * - o ack do polling NAO passa pelo diario fora de producao (o registro
 *   `ACKNOWLEDGE_EVENTS` so existe com autorizacao de producao vigente); aqui
 *   ele e provado NO FIO, pelo POST /events/acknowledgment;
 * - a transicao da Central de Rotas que carimba `dispatchedAt` tem suite
 *   propria (delivery/*); aqui o carimbo e escrito a mao e o que se prova e a
 *   varredura que o le e o comando que sai dele. O carimbo so entra DEPOIS de
 *   a cozinha marcar o pedido pronto, porque a Central recusa a saida de
 *   pedido que nao esta pronto (`ORDER_NOT_READY`);
 * - o piso de 30 s entre pollings (P1-5) e provado em integration-sync
 *   .service.spec; aqui a segunda leitura e adiantada a mao para o teste nao
 *   dormir;
 * - a varredura cross-tenant `drainDueConnections` (eleicao de TODAS as
 *   conexoes vivas do banco) e provada em integration-sync.service.spec; aqui
 *   o escoamento sai por `drainConnectionNow`, mesma eleicao, mesmas guardas e
 *   mesmo `drainProviderCommands`, restrito a conexao deste tenant, porque o
 *   banco descartavel e compartilhado com as outras suites e a contagem da
 *   varredura dependeria da ordem de execucao;
 * - a ordem preparo -> despacho (passos 4 e 5) e a do drain de producao:
 *   `createdAt` ascendente com desempate por `sequence` (BIGSERIAL, a ordem
 *   de chegada no banco). No caminho principal o preparo nasce num tick
 *   anterior ao pronto; quando a cozinha e a Central andam entre dois ticks,
 *   os dois upserts saem de transacoes separadas no MESMO tick e podem cair
 *   no MESMO milissegundo de `createdAt`; ate
 *   26/09/2026 a ordem ficava indefinida nesse caso. `commands()` le com a
 *   mesma chave dupla que o drain, e o caso do mesmo milissegundo tem prova
 *   propria abaixo: o par "mesmo milissegundo" (a segunda chave decide) e
 *   "controle com as sequencias trocadas" (prova que e ELA que decide).
 */
let marcaId: string;

describe('piloto do iFood por polling (banco real)', () => {
  const MERCHANT_REF = 'MERCHANT-ID-PLACEHOLDER';
  const IFOOD_CREDENTIALS = JSON.stringify({
    clientId: 'IFOOD-CLIENT-ID-PLACEHOLDER',
    clientSecret: 'IFOOD-CLIENT-SECRET-PLACEHOLDER',
  });
  const SECRET_REF = 'secret://ifood/piloto-placeholder';
  const REASON = 'Cardapio do iFood conferido com o dono da loja.';
  /** A revisao NAO e a default (1): so assim o vinculo revisao->conexao e visivel. */
  const EXECUTION_REVISION = 2;
  /** Trecho do nome do UNICO caso com o produto criado sozinho ligado. */
  const AUTO_CREATE_CASE = 'o produto nasce sozinho';

  const fixture = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;
  let connectionId: string;
  let publicId: string;
  let userId: string;
  let kitchenStationId: string;
  let barStationId: string;
  let comboId: string;
  let refriId: string;

  const user = (): JwtPayload => ({
    sub: userId,
    tenantId,
    branchId,
    email: 'op@test.local',
  });

  beforeAll(async () => {
    const connectionString = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !connectionString ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    prisma = fixture.createPrisma(configService(connectionString));
    await prisma.onModuleInit();
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    connectionId = randomUUID();
    marcaId = randomUUID();
    publicId = randomUUID();
    userId = randomUUID();
    kitchenStationId = randomUUID();
    barStationId = randomUUID();
    comboId = randomUUID();
    refriId = randomUUID();

    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Piloto iFood por polling',
        slug: `piloto-ifood-${randomUUID()}`,
      },
    });
    await tenantFixture.runInTenant(async () => {
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Principal',
          slug: `principal-${randomUUID()}`,
        },
      });
      await prisma.user.create({
        data: {
          id: userId,
          tenantId,
          branchId,
          email: `op-${randomUUID()}@test.local`,
          name: 'Operador',
          passwordHash: 'x',
        },
      });
      await prisma.kitchenStation.createMany({
        data: [
          {
            id: kitchenStationId,
            tenantId,
            branchId,
            name: 'Cozinha',
            type: StationType.KITCHEN,
          },
          {
            id: barStationId,
            tenantId,
            branchId,
            name: 'Bar',
            type: StationType.BAR,
          },
        ],
      });
      const category = await prisma.category.create({
        data: { tenantId, branchId, name: 'Geral', sortOrder: 1 },
      });
      // Dois produtos em DUAS estacoes: e o que torna "uma comanda por
      // estacao" uma afirmacao, e nao uma coincidencia de um item so.
      await prisma.product.createMany({
        data: [
          {
            id: comboId,
            tenantId,
            branchId,
            categoryId: category.id,
            name: 'Combo',
            priceCents: 2995,
            kitchenStationId,
          },
          {
            id: refriId,
            tenantId,
            branchId,
            categoryId: category.id,
            name: 'Refrigerante',
            priceCents: 700,
            kitchenStationId: barStationId,
          },
        ],
      });
      // A loja do iFood pertence a uma marca: o pedido tem de nascer com ela.
      await prisma.brand.create({
        data: { id: marcaId, tenantId, branchId, name: 'Marca piloto' },
      });
      await prisma.integrationConnection.create({
        data: {
          id: connectionId,
          brandId: marcaId,
          publicId,
          tenantId,
          branchId,
          provider: 'ifood',
          adapterVersion: 1,
          displayName: 'Loja piloto',
          // O adapter do iFood declara `mode = 'READ_ONLY'`. Em producao a
          // politica de execucao da conexao exige o modo correspondente; neste
          // spec esse guarda e no-op (ver `buildPilot`), a linha so espelha o
          // que a producao gravaria.
          mode: IntegrationMode.READ_ONLY,
          status: IntegrationConnectionStatus.ACTIVE,
          executionRevision: EXECUTION_REVISION,
          externalAccountRef: MERCHANT_REF,
          secretRef: SECRET_REF,
          // Produto criado sozinho DESLIGADO neste arquivo: os casos daqui
          // provam o pedido retido e o vinculo manual. O caminho ligado (o
          // padrao em producao) tem caso proprio, marcado pelo nome. A chave
          // nasce aqui, e nao num update do caso: mudar `config` avanca a
          // revisao da conexao e a devolve para DRAFT (gatilho do banco).
          config: {
            merchantId: MERCHANT_REF,
            ...(expect.getState().currentTestName?.includes(AUTO_CREATE_CASE)
              ? {}
              : { autoCreateUnmappedProducts: false }),
          },
        },
      });
      // Matriz de autoridade: sem esta linha o kill switch nega materializar,
      // abrir comanda e comandar o provedor, e o caminho inteiro passaria por
      // vacuidade (espelho puro, sem pedido, sem comando).
      await prisma.integrationAuthorityPolicy.create({
        data: {
          tenantId,
          branchId,
          connectionId,
          entityType: IntegrationEntityType.ORDER,
          authorityMode: IntegrationAuthorityMode.RESTAURANT_OS_SOR,
          ownsOrderLifecycle: true,
          ownsStockEffects: true,
          ownsKitchenTickets: true,
          reason: 'piloto de canal no ambiente de teste',
        },
      });
    });
  });

  /**
   * O detalhe do pedido como o parceiro o devolve, a partir do golden
   * versionado. Sobre o golden entram so o que este caminho precisa exercitar
   * e o golden nao traz: um segundo item (para a segunda estacao) e a entrega
   * com frota PROPRIA e endereco (para a Central de Rotas e o despacho).
   */
  function orderDetail() {
    const detail = goldenJson<{
      total: Record<string, number>;
      items: Array<Record<string, unknown>>;
      delivery?: Record<string, unknown>;
    }>('ifood', 'order-detail.json');
    detail.items.push({
      id: 'item-2',
      externalCode: 'SKU-REFRI',
      name: 'Refrigerante',
      quantity: 1,
      unitPrice: 7.0,
      totalPrice: 7.0,
    });
    detail.total.orderAmount = 66.9;
    detail.delivery = {
      deliveredBy: 'MERCHANT',
      deliveryAddress: {
        formattedAddress: 'Av. Central, 1000',
        neighborhood: 'Jardim',
        coordinates: { latitude: -23.561, longitude: -46.655 },
      },
    };
    return detail;
  }

  /**
   * O roteiro do fio. Rotas mais especificas ANTES das genericas (a regra do
   * transporte e "primeiro fragmento contido na URL"): `/orders/order-1/
   * confirm` antes de `/orders/order-1`. A ultima entrada de cada fila repete
   * para sempre — e o que deixa a SEGUNDA leitura encontrar o polling vazio.
   */
  function script(
    overrides: Partial<Record<string, ScriptEntry[]>> = {},
  ): Record<string, ScriptEntry[]> {
    return {
      '/oauth/token': [
        { status: 200, body: goldenJson('ifood', 'token-ok.json') },
      ],
      'events:polling': [
        { status: 200, body: goldenJson('ifood', 'events-placed.json') },
        { status: 204 },
      ],
      'events/acknowledgment': [{ status: 202 }],
      '/order/v1.0/orders/order-1/confirm': [{ status: 202 }],
      '/order/v1.0/orders/order-1/startPreparation': [{ status: 202 }],
      '/order/v1.0/orders/order-1/dispatch': [{ status: 202 }],
      '/order/v1.0/orders/order-1': [{ status: 200, body: orderDetail() }],
      ...overrides,
    };
  }

  /**
   * As pecas de producao sobre o fio roteirizado. Os dubles alem do
   * transporte, todos listados no cabecalho: o servico de conexoes
   * (`findScoped` le a linha real do banco e `context` monta o contexto do
   * adapter a partir dela — sem selar segredo, porque o resolvedor de segredo
   * do harness ja responde pela credencial; os dois `assert*` sao no-op),
   * entitlements, realtime, baixa de estoque e geocodificador.
   */
  function buildPilot(overrides: Partial<Record<string, ScriptEntry[]>> = {}) {
    const transport = new ScriptedTransport(script(overrides));
    const adapter = new IfoodAdapter(
      new ScriptedSecretResolver(IFOOD_CREDENTIALS),
      transport,
      undefined,
      undefined,
      new InMemoryIfoodOrderReadStore(),
    );
    const registry = new AdapterRegistryService([adapter]);
    const connections = {
      findScoped: (tenant: string, branch: string, id: string) =>
        prisma.integrationConnection.findFirstOrThrow({
          where: { tenantId: tenant, branchId: branch, publicId: id },
        }),
      assertConnectionSecretScope: jest.fn(),
      assertConnectionExecutionPolicy: jest.fn(),
      context: (connection: {
        id: string;
        tenantId: string;
        branchId: string;
        adapterVersion: number;
        executionRevision?: number;
        secretRef: string | null;
        config: unknown;
      }): AdapterContext => ({
        tenantId: connection.tenantId,
        branchId: connection.branchId,
        connectionId: connection.id,
        adapterVersion: connection.adapterVersion,
        executionRevision: connection.executionRevision,
        secretRef: connection.secretRef,
        config: (connection.config ?? {}) as Record<string, unknown>,
      }),
    };
    const entitlements = {
      resolveMany: jest
        .fn()
        .mockResolvedValue([
          { capability: 'integrations.connections.max', enabled: true },
        ]),
    };
    const realtime = { emitToBranch: jest.fn() };
    const progress = new ChannelOrderProgressService(prisma);
    const sync = new IntegrationSyncService(
      prisma,
      connections as never,
      registry,
      entitlements as never,
      realtime as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      // O satelite que enfileira START_PREPARATION e DISPATCH_ORDER no tick.
      progress,
    );
    // O scheduler continua drenando de verdade, mas nao pode consumir os
    // comandos de fixtures alheias quando sua janela de 5 s vencer.
    const scopedConnectionId = connectionId;
    const scopedTenantId = tenantId;
    const scopedSweep = jest
      .spyOn(sync, 'drainDueConnections')
      .mockImplementation(async (nowValue) => {
        const drained = await sync.drainConnectionNow(
          scopedConnectionId,
          scopedTenantId,
          nowValue,
        );
        return { drained: drained ? 1 : 0, connections: 1 };
      });
    // StockService e geocodificador dublados pelo MESMO motivo do spec de
    // revisao: a baixa de estoque exige ficha tecnica e tem suite propria;
    // rede nao entra em teste de banco. O endereco vem do espelho.
    const stock = {
      consumeOrderItemsAtTiming: jest.fn(() => Promise.resolve([])),
    };
    const addressSearch = { search: jest.fn(() => Promise.resolve([])) };
    const audit = new AuditLogService(prisma);
    const review = new ChannelOrderReviewService(
      prisma,
      realtime as never,
      audit,
      stock as never,
      addressSearch as never,
    );
    // A cozinha REAL: e o toque de pronto do KDS (`readyTicket`) que leva o
    // pedido a READY pelo recalculo do proprio servico. Mesmo realtime, mesma
    // baixa de estoque dublada e mesma trilha de auditoria da revisao.
    const kitchen = new KitchenService(
      prisma,
      audit,
      realtime as never,
      stock as never,
    );
    const productLinks = new IntegrationProductLinksService(
      prisma,
      connections as never,
    );
    return {
      transport,
      sync,
      scopedSweep,
      review,
      kitchen,
      progress,
      productLinks,
      realtime,
      stock,
    };
  }

  /**
   * Jobs de PLATAFORMA (scheduler e varredura de escoamento) rodam em escopo
   * de sistema, como o BackgroundJobProcessor os roda em producao — e nao no
   * escopo do tenant do teste.
   */
  function scheduler<T>(callback: () => Promise<T>) {
    return fixture.tenantContext.runWithSystemScope(
      {
        name: 'background-job-execution',
        owner: 'BackgroundJobProcessor.process',
        subject: 'integration.sync',
        reason: 'Executar o scheduler global de sincronizacao no piloto',
      },
      callback,
    );
  }

  function startPolling(sync: IntegrationSyncService) {
    return sync.start({
      tenantId,
      branchId,
      publicId,
      stream: 'orders',
      trigger: 'piloto-polling',
    });
  }

  function linkProducts(
    productLinks: IntegrationProductLinksService,
    links: Array<{
      productId: string;
      partnerName: string;
      partnerCode: string;
    }>,
    issueId?: string,
  ) {
    return productLinks.save(user(), publicId, {
      links,
      reason: REASON,
      issueId,
    });
  }

  function commands() {
    return prisma.providerCommandJournal.findMany({
      where: { connectionId },
      // A MESMA chave dupla do drain (`drainProviderCommands`): o diario e
      // lido aqui como o escoamento o le, senao o `toEqual` de ordem dos
      // passos 4 e 5 provaria a ordem do teste, nao a da producao.
      orderBy: [{ createdAt: 'asc' }, { sequence: 'asc' }],
      select: {
        type: true,
        status: true,
        externalId: true,
        merchantRef: true,
        executionRevision: true,
        providerRef: true,
      },
    });
  }

  /** As chamadas cuja URL TERMINA no fragmento — `/orders/order-1` sem `/confirm`. */
  function callsEndingWith(transport: ScriptedTransport, suffix: string) {
    return transport.calls.filter((call) => call.url.endsWith(suffix));
  }

  /** As acoes POSTadas em `/orders/order-1/<acao>`, na ordem em que sairam no fio. */
  function orderActions(transport: ScriptedTransport) {
    return transport.calls
      .filter((call) => call.method === 'POST')
      .map((call) => call.url.split('/order/v1.0/orders/order-1/')[1])
      .filter((action): action is string => Boolean(action));
  }

  /**
   * A praca marca a sua comanda PRONTA pelo servico real da cozinha — o mesmo
   * `readyTicket` do toque de pronto no KDS, na tela que a estacao abre (bar
   * ou cozinha). O status do pedido sai do recalculo do proprio servico;
   * nada e escrito a mao.
   */
  async function readyAtStation(
    pilot: ReturnType<typeof buildPilot>,
    orderId: string,
    stationId: string,
  ) {
    const ticket = await prisma.kitchenTicket.findFirstOrThrow({
      where: { orderId, kitchenStationId: stationId },
      select: { id: true },
    });
    const scope = stationId === barStationId ? 'bar' : 'kitchen';
    await pilot.kitchen.readyTicket(user(), scope, ticket.id, {});
  }

  async function orderStatus(orderId: string) {
    const { status } = await prisma.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { status: true },
    });
    return status;
  }

  /** Quantos DISPATCH_ORDER esta conexao tem no diario, em qualquer estado. */
  function dispatchCommandCount() {
    return prisma.providerCommandJournal.count({
      where: { connectionId, type: ProviderCommandType.DISPATCH_ORDER },
    });
  }

  ti(
    'pedido do polling vira Order; o aceite abre comanda por estacao; confirm, ack, startPreparation e dispatch chegam ao parceiro',
    async () => {
      const pilot = buildPilot();
      await linkProducts(pilot.productLinks, [
        { productId: comboId, partnerName: 'Combo', partnerCode: 'SKU-COMBO' },
        {
          productId: refriId,
          partnerName: 'Refrigerante',
          partnerCode: 'SKU-REFRI',
        },
      ]);

      // ===== 1. Polling: adapter -> espelho -> vinculo -> pedido =====
      const pending = await startPolling(pilot.sync);
      expect(pending).toMatchObject({
        status: IntegrationSyncRunStatus.PENDING,
        executionRevision: EXECUTION_REVISION,
      });
      const [run] = await scheduler(() => pilot.sync.processPending(1));
      expect(run).toMatchObject({
        id: pending.id,
        status: IntegrationSyncRunStatus.SUCCEEDED,
        received: 1,
        persisted: 1,
        executionRevision: EXECUTION_REVISION,
      });
      expect(pilot.scopedSweep).toHaveBeenCalledTimes(1);

      // O fio: token, polling com o merchant no header dedicado, UMA leitura
      // do detalhe e o ack do evento DEPOIS do commit.
      expect(pilot.transport.callsTo('/oauth/token')).toHaveLength(1);
      const polls = pilot.transport.callsTo('events:polling');
      expect(polls).toHaveLength(1);
      expect(polls[0].headers).toMatchObject({
        'x-polling-merchants': MERCHANT_REF,
      });
      expect(callsEndingWith(pilot.transport, '/orders/order-1')).toHaveLength(
        1,
      );
      const acks = pilot.transport.callsTo('events/acknowledgment');
      expect(acks).toHaveLength(1);
      expect(JSON.parse(acks[0].body as string)).toEqual([{ id: 'evt-1' }]);
      // Fora de producao o ack NAO passa pelo diario: a linha
      // ACKNOWLEDGE_EVENTS so existe com autorizacao de producao vigente.
      await expect(
        prisma.providerCommandJournal.count({
          where: { connectionId, type: ProviderCommandType.ACKNOWLEDGE_EVENTS },
        }),
      ).resolves.toBe(0);

      // O espelho, commitado e amarrado a revisao da conexao.
      const mirror = await prisma.integrationExternalRecord.findFirstOrThrow({
        where: {
          connectionId,
          entityType: IntegrationEntityType.ORDER,
          externalId: 'order-1',
        },
      });
      expect(mirror.committedAt).toBeInstanceOf(Date);
      expect(mirror).toMatchObject({
        executionRevision: EXECUTION_REVISION,
        syncRunId: run.id,
      });
      expect(mirror.payload).toMatchObject({
        status: 'PLACED',
        displayId: '7352',
        deliveredBy: 'MERCHANT',
        totalCents: 6690,
        itemCount: 2,
      });

      // O vinculo materializou: a chave e (conexao, merchant, pedido externo).
      const link = await prisma.channelOrderLink.findUniqueOrThrow({
        where: {
          connectionId_merchantRef_externalId: {
            connectionId,
            merchantRef: MERCHANT_REF,
            externalId: 'order-1',
          },
        },
      });
      expect(link).toMatchObject({
        externalStatus: 'PLACED',
        authorityMode: IntegrationAuthorityMode.RESTAURANT_OS_SOR,
        deliveredBy: 'MERCHANT',
      });
      expect(link.orderId).not.toBeNull();
      expect(link.materializedAt).toBeInstanceOf(Date);
      const orderId = link.orderId!;

      // O pedido canonico: DRAFT aguardando o aceite humano, com os dois
      // itens resolvidos pelo vinculo de produto e cada um na sua estacao.
      const order = await prisma.order.findUniqueOrThrow({
        where: { id: orderId },
        include: { items: { orderBy: { unitPriceCents: 'desc' } } },
      });
      expect(order).toMatchObject({
        status: OrderStatus.DRAFT,
        origin: OrderOrigin.IFOOD,
        originRef: 'order-1',
        channel: OrderChannel.DELIVERY,
        brandId: marcaId,
        code: '7352',
        createdBy: `integration:${connectionId}`,
        totalCents: 6690,
      });
      expect(order.items).toHaveLength(2);
      expect(order.items[0]).toMatchObject({
        productId: comboId,
        kitchenStationId,
        quantity: 2,
        unitPriceCents: 2995,
      });
      expect(order.items[1]).toMatchObject({
        productId: refriId,
        kitchenStationId: barStationId,
        quantity: 1,
        unitPriceCents: 700,
      });
      // Aguardando aceite: nenhuma comanda antes da decisao humana.
      expect(await prisma.kitchenTicket.count({ where: { orderId } })).toBe(0);
      // O salao ficou sabendo sem recarregar a tela.
      expect(pilot.realtime.emitToBranch).toHaveBeenCalledWith(
        tenantId,
        branchId,
        'order.created',
        expect.anything(),
      );
      await expect(
        prisma.integrationSyncCursor.findUniqueOrThrow({
          where: { connectionId_stream: { connectionId, stream: 'orders' } },
        }),
      ).resolves.toMatchObject({ version: 1 });

      // ===== 2. Aceite humano: comanda por estacao + ACCEPT_ORDER =====
      const awaiting = await pilot.review.listAwaiting(user());
      expect(awaiting.map(({ id }) => id)).toEqual([orderId]);

      await pilot.review.accept(user(), orderId);

      await expect(
        prisma.order.findUniqueOrThrow({
          where: { id: orderId },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: OrderStatus.SENT });
      const tickets = await prisma.kitchenTicket.findMany({
        where: { orderId },
        select: { kitchenStationId: true, items: { select: { id: true } } },
      });
      expect(tickets.map((t) => t.kitchenStationId).sort()).toEqual(
        [kitchenStationId, barStationId].sort(),
      );
      expect(tickets.flatMap((t) => t.items)).toHaveLength(2);
      // A politica lida do banco concedeu estoque: a baixa foi chamada com os
      // dois itens do pedido materializado pelo polling.
      expect(pilot.stock.consumeOrderItemsAtTiming).toHaveBeenCalledTimes(1);
      // Frota propria com endereco no espelho: a corrida entra na Central.
      await expect(
        prisma.deliveryOrder.findUniqueOrThrow({ where: { orderId } }),
      ).resolves.toMatchObject({
        addressLine: 'Av. Central, 1000',
        neighborhood: 'Jardim',
        latitude: -23.561,
        longitude: -46.655,
        deliveryFeeCents: 800,
        status: 'PENDING',
      });
      // O comando de aceite nasce PENDING e amarrado a revisao do espelho de
      // origem — a trigger `ProviderCommandJournal_bind_revision` so aceita a
      // linha porque essa revisao e a da conexao.
      expect(await commands()).toEqual([
        {
          type: ProviderCommandType.ACCEPT_ORDER,
          status: ProviderCommandStatus.PENDING,
          externalId: 'order-1',
          merchantRef: MERCHANT_REF,
          executionRevision: EXECUTION_REVISION,
          providerRef: null,
        },
      ]);

      // ===== 3. Escoamento: o confirm chega ao parceiro =====
      // A varredura (`drainDueConnections`) e um job de PLATAFORMA, cross-
      // tenant de proposito: no banco descartavel, que a suite inteira
      // compartilha, ela escoaria tambem as conexoes vivas das outras suites
      // e a contagem dependeria da ordem em que o jest as rodou (sozinha,
      // 1 conexao; na suite, quantas sobraram). `drainConnectionNow` usa a
      // MESMA eleicao (`DRAINABLE_CONNECTION_WHERE`), as mesmas guardas e o
      // mesmo `drainProviderCommands`; so troca a varredura pela conexao deste
      // tenant. `true` = a conexao esta viva e foi escoada.
      await expect(
        scheduler(() => pilot.sync.drainConnectionNow(connectionId, tenantId)),
      ).resolves.toBe(true);
      const confirms = pilot.transport.callsTo('/orders/order-1/confirm');
      expect(confirms).toHaveLength(1);
      expect(confirms[0]).toMatchObject({ method: 'POST' });
      expect(confirms[0].headers).toMatchObject({
        Authorization: 'Bearer harness-token',
      });
      expect(await commands()).toEqual([
        expect.objectContaining({
          type: ProviderCommandType.ACCEPT_ORDER,
          status: ProviderCommandStatus.SUCCEEDED,
          providerRef: 'confirm:order-1',
        }),
      ]);

      // ===== 4. Preparo, pronto e saiu para entrega =====
      // O tick enfileira o START_PREPARATION assim que ve a comanda. Em
      // producao ele roda a cada poucos segundos e a cozinha leva minutos: o
      // preparo e anunciado com o pedido ainda no fogo, bem antes do pronto.
      // Satelite real, sem o dreno: preparo e despacho escoam juntos no passo
      // 5. PENDING so e um contrato antes do escoamento: processPending pode
      // drenar no mesmo tick quando a janela de 5 s vencer.
      // As varreduras sao cross-tenant e o banco e partilhado: ate 27/09/2026
      // a eleicao era "os 50 vinculos mais velhos da plataforma", e as 300
      // entregas do caso C10 da logistica reversa, quando aquela suite rodava
      // antes desta, ocupavam as vagas desta rodada. Com a eleicao justa por
      // conexao (`channel-order-progress.service.ts`), o vinculo desta
      // conexao e o primeiro dela e entra na rodada, qualquer que seja o
      // acumulo das outras.
      await scheduler(() =>
        pilot.progress.startPreparationForProducingOrders(),
      );
      expect(await commands()).toEqual([
        expect.objectContaining({
          type: ProviderCommandType.ACCEPT_ORDER,
          status: ProviderCommandStatus.SUCCEEDED,
        }),
        expect.objectContaining({
          type: ProviderCommandType.START_PREPARATION,
          status: ProviderCommandStatus.PENDING,
        }),
      ]);

      // SO SAI O QUE ESTA PRONTO (14/11/2026). O pedido 6124 do iFood foi
      // despachado ainda em preparo e a comanda sumiu do passe. Aqui o pedido
      // esta em producao: aceito (SENT) e com as duas comandas no fogo. A
      // porta MANUAL ("saiu para entrega" sem a Central) recusa com 409 e
      // nao escreve nada no diario.
      await expect(orderStatus(orderId)).resolves.toBe(OrderStatus.SENT);
      await expect(
        prisma.kitchenTicket.findMany({
          where: { orderId },
          select: { status: true },
        }),
      ).resolves.toEqual([
        { status: KitchenTicketStatus.IN_PREPARATION },
        { status: KitchenTicketStatus.IN_PREPARATION },
      ]);
      // A TELA tambem nao oferece o botao: e `dispatchReady` da logistica que
      // decide se o "Saiu para entrega" aparece no painel, e foi esse botao
      // que despachou o 6124. Ele le a mesma regra que a porta usa.
      await expect(
        pilot.review.logistics(user(), orderId),
      ).resolves.toMatchObject({ dispatchReady: false });
      await expect(
        pilot.review.notifyDispatched(user(), orderId),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'CHANNEL_DISPATCH_NOT_READY' },
      });
      await expect(dispatchCommandCount()).resolves.toBe(0);

      // O bar termina primeiro e o pedido vira PARTIALLY_READY. Metade
      // pronta ainda e pedido em producao: sem botao na tela, e a recusa e a
      // mesma.
      await readyAtStation(pilot, orderId, barStationId);
      await expect(orderStatus(orderId)).resolves.toBe(
        OrderStatus.PARTIALLY_READY,
      );
      await expect(
        pilot.review.logistics(user(), orderId),
      ).resolves.toMatchObject({ dispatchReady: false });
      await expect(
        pilot.review.notifyDispatched(user(), orderId),
      ).rejects.toMatchObject({
        status: 409,
        response: { code: 'CHANNEL_DISPATCH_NOT_READY' },
      });
      await expect(dispatchCommandCount()).resolves.toBe(0);

      // A cozinha termina: o recalculo do proprio servico leva o pedido a
      // READY, e so agora a tela passa a oferecer o "Saiu para entrega".
      await readyAtStation(pilot, orderId, kitchenStationId);
      await expect(orderStatus(orderId)).resolves.toBe(OrderStatus.READY);
      await expect(
        pilot.review.logistics(user(), orderId),
      ).resolves.toMatchObject({ dispatchReady: true });

      // A Central de Rotas despacha o pedido PRONTO (o que nao esta ela
      // recusa: `ORDER_NOT_READY`). A transicao dela tem suite propria; aqui
      // o carimbo e escrito a mao e o que esta em prova e a varredura que o
      // le.
      await prisma.deliveryOrder.update({
        where: { orderId },
        data: { status: 'DISPATCHED', dispatchedAt: new Date() },
      });
      // O tick inteiro, na ordem do scheduler e sem o dreno: o preparo nao
      // nasce de novo (o diario e a memoria) e o despacho nasce agora.
      await scheduler(async () => {
        await pilot.progress.startPreparationForProducingOrders();
        await pilot.progress.dispatchDepartedOrders();
      });
      expect(orderActions(pilot.transport)).toEqual(['confirm']);
      expect(await commands()).toEqual([
        expect.objectContaining({ type: ProviderCommandType.ACCEPT_ORDER }),
        expect.objectContaining({
          type: ProviderCommandType.START_PREPARATION,
          status: ProviderCommandStatus.PENDING,
        }),
        expect.objectContaining({
          type: ProviderCommandType.DISPATCH_ORDER,
          status: ProviderCommandStatus.PENDING,
        }),
      ]);

      // A porta MANUAL, agora com o pedido pronto, passa pela trava e calcula
      // a MESMA chave: nao produz um segundo DISPATCH_ORDER.
      await expect(
        pilot.review.notifyDispatched(user(), orderId),
      ).resolves.toEqual({ enqueued: true });
      await expect(dispatchCommandCount()).resolves.toBe(1);

      // ===== 5. Escoamento: startPreparation e dispatch, nesta ordem =====
      // O ciclo completo pode escoar agora; o dreno explicito cobre tambem
      // o caminho em que a janela ainda nao venceu. Nenhuma afirmacao abaixo
      // depende de qual deles enviou os comandos.
      await expect(
        scheduler(() => pilot.sync.processPending(1)),
      ).resolves.toEqual([]);
      await expect(
        scheduler(() => pilot.sync.drainConnectionNow(connectionId, tenantId)),
      ).resolves.toBe(true);
      expect(orderActions(pilot.transport)).toEqual([
        'confirm',
        'startPreparation',
        'dispatch',
      ]);
      const dispatches = pilot.transport.callsTo('/orders/order-1/dispatch');
      expect(JSON.parse(dispatches[0].body as string)).toEqual({
        deliveredBy: 'MERCHANT',
      });
      expect(await commands()).toEqual([
        expect.objectContaining({
          type: ProviderCommandType.ACCEPT_ORDER,
          status: ProviderCommandStatus.SUCCEEDED,
        }),
        expect.objectContaining({
          type: ProviderCommandType.START_PREPARATION,
          status: ProviderCommandStatus.SUCCEEDED,
          providerRef: 'startPreparation:order-1',
        }),
        expect.objectContaining({
          type: ProviderCommandType.DISPATCH_ORDER,
          status: ProviderCommandStatus.SUCCEEDED,
          providerRef: 'dispatch:order-1',
        }),
      ]);
      // Escoar de novo nao reenvia nada: os tres estao terminais.
      await expect(
        scheduler(() => pilot.sync.drainConnectionNow(connectionId, tenantId)),
      ).resolves.toBe(true);
      expect(pilot.transport.callsTo('/orders/order-1/dispatch')).toHaveLength(
        1,
      );
    },
    30_000,
  );

  ti(
    'item sem vinculo retem o pedido (MAPPING_REQUIRED) e, vinculado, ele entra na leitura seguinte',
    async () => {
      const pilot = buildPilot();
      // So o Combo esta vinculado; o Refrigerante chega sem par local.
      await linkProducts(pilot.productLinks, [
        { productId: comboId, partnerName: 'Combo', partnerCode: 'SKU-COMBO' },
      ]);

      // ===== 1. A leitura entra, o evento e confirmado, o pedido fica retido =====
      await startPolling(pilot.sync);
      const [run] = await scheduler(() => pilot.sync.processPending(1));
      expect(run).toMatchObject({
        status: IntegrationSyncRunStatus.SUCCEEDED,
        received: 1,
        persisted: 1,
      });
      // O evento FOI confirmado: o espelho guarda o pedido, e a reentrega nao
      // e o caminho de volta — a segunda passada da proxima leitura e.
      expect(pilot.transport.callsTo('events/acknowledgment')).toHaveLength(1);

      const link = await prisma.channelOrderLink.findUniqueOrThrow({
        where: {
          connectionId_merchantRef_externalId: {
            connectionId,
            merchantRef: MERCHANT_REF,
            externalId: 'order-1',
          },
        },
      });
      expect(link).toMatchObject({
        externalStatus: 'PLACED',
        orderId: null,
        materializedAt: null,
      });
      await expect(
        prisma.order.count({ where: { tenantId, originRef: 'order-1' } }),
      ).resolves.toBe(0);

      // A pendencia e do PRODUTO (chave sem o pedido), na revisao da conexao,
      // com o pedido que a revelou como evidencia.
      const issue =
        await prisma.integrationReconciliationIssue.findUniqueOrThrow({
          where: {
            connectionId_executionRevision_issueKey: {
              connectionId,
              executionRevision: EXECUTION_REVISION,
              issueKey: 'PRODUCT_MAPPING_MISSING:SKU-REFRI',
            },
          },
        });
      expect(issue).toMatchObject({
        issueType: 'MAPPING_MISSING',
        status: IntegrationReconciliationStatus.OPEN,
        entityType: IntegrationEntityType.PRODUCT,
        externalId: 'SKU-REFRI',
        expected: { productName: 'Refrigerante', mappableByReference: true },
        actual: { externalOrderId: 'order-1', quantity: 1 },
      });
      // ...e e o que a tela de vinculos lista como retido.
      const before = await pilot.productLinks.list(user(), publicId);
      expect(before.held).toHaveLength(1);
      expect(before.held[0]).toMatchObject({
        issueId: issue.id,
        partnerName: 'Refrigerante',
        partnerCode: 'SKU-REFRI',
        externalOrderId: 'order-1',
      });

      // ===== 2. O operador vincula o item a partir da pendencia =====
      await expect(
        linkProducts(
          pilot.productLinks,
          [
            {
              productId: refriId,
              partnerName: 'Refrigerante',
              partnerCode: 'SKU-REFRI',
            },
          ],
          issue.id,
        ),
      ).resolves.toMatchObject({ resolvedIssues: 1 });
      await expect(
        pilot.productLinks.list(user(), publicId),
      ).resolves.toMatchObject({ held: [] });

      // ===== 3. A leitura seguinte materializa o pedido retido =====
      const next = await startPolling(pilot.sync);
      // O piso de 30 s entre pollings vale: a execucao nasce agendada para
      // depois do ultimo GET. Adiantada a mao aqui — o piso tem prova propria
      // e este teste nao dorme 30 s para chegar ao que quer provar.
      expect(next.availableAt.getTime()).toBeGreaterThan(Date.now());
      await prisma.integrationSyncRun.update({
        where: { id: next.id },
        data: { availableAt: new Date() },
      });
      const [second] = await scheduler(() => pilot.sync.processPending(1));
      // Polling vazio (204): nenhum registro novo. O pedido vem da SEGUNDA
      // PASSADA, sobre o espelho que a primeira leitura guardou.
      expect(second).toMatchObject({
        id: next.id,
        status: IntegrationSyncRunStatus.SUCCEEDED,
        received: 0,
        persisted: 0,
      });
      expect(pilot.transport.callsTo('events:polling')).toHaveLength(2);
      // Nenhuma releitura do detalhe: o espelho bastou.
      expect(callsEndingWith(pilot.transport, '/orders/order-1')).toHaveLength(
        1,
      );

      const materialized = await prisma.channelOrderLink.findUniqueOrThrow({
        where: {
          connectionId_merchantRef_externalId: {
            connectionId,
            merchantRef: MERCHANT_REF,
            externalId: 'order-1',
          },
        },
      });
      expect(materialized.orderId).not.toBeNull();
      expect(materialized.materializedAt).toBeInstanceOf(Date);
      const order = await prisma.order.findUniqueOrThrow({
        where: { id: materialized.orderId! },
        include: { items: true },
      });
      expect(order).toMatchObject({
        status: OrderStatus.DRAFT,
        origin: OrderOrigin.IFOOD,
        originRef: 'order-1',
      });
      expect(order.items.map(({ productId }) => productId).sort()).toEqual(
        [comboId, refriId].sort(),
      );
      // E ele ja aguarda o aceite, pelo mesmo caminho do caso anterior.
      const awaiting = await pilot.review.listAwaiting(user());
      expect(awaiting.map(({ id }) => id)).toEqual([order.id]);
    },
    30_000,
  );

  ti(
    `item sem vinculo com a chave ligada: ${AUTO_CREATE_CASE} e o pedido entra na mesma leitura`,
    async () => {
      const pilot = buildPilot();
      // So o Combo esta vinculado; o Refrigerante chega sem par local.
      await linkProducts(pilot.productLinks, [
        { productId: comboId, partnerName: 'Combo', partnerCode: 'SKU-COMBO' },
      ]);

      await startPolling(pilot.sync);
      const [run] = await scheduler(() => pilot.sync.processPending(1));
      expect(run).toMatchObject({
        status: IntegrationSyncRunStatus.SUCCEEDED,
        received: 1,
        persisted: 1,
      });

      const link = await prisma.channelOrderLink.findUniqueOrThrow({
        where: {
          connectionId_merchantRef_externalId: {
            connectionId,
            merchantRef: MERCHANT_REF,
            externalId: 'order-1',
          },
        },
      });
      expect(link.orderId).not.toBeNull();

      // O produto novo: nome e preco do iFood, na categoria escondida.
      const auto = await prisma.product.findFirstOrThrow({
        where: {
          tenantId,
          branchId,
          name: 'Refrigerante',
          id: { not: refriId },
        },
        include: { category: true },
      });
      expect(auto.category).toMatchObject({
        name: AUTO_PRODUCTS_CATEGORY_NAME,
        isActive: false,
        mainStoreHidden: true,
      });
      // O vinculo e achado pela MESMA leitura da sincronizacao.
      const mappings = await loadProductMappings(prisma, {
        id: connectionId,
        tenantId,
        branchId,
      });
      expect(mappings.get('SKU-REFRI')).toBe(auto.id);
      expect(mappings.get('nome:refrigerante')).toBe(auto.id);

      // O pedido entrou inteiro e aguarda o aceite; nada ficou retido.
      const order = await prisma.order.findUniqueOrThrow({
        where: { id: link.orderId! },
        include: { items: true },
      });
      expect(order.items.map(({ productId }) => productId).sort()).toEqual(
        [comboId, auto.id].sort(),
      );
      await expect(
        pilot.productLinks.list(user(), publicId),
      ).resolves.toMatchObject({ held: [] });
      await expect(
        prisma.integrationReconciliationIssue.count({
          where: { connectionId, issueType: 'MAPPING_MISSING' },
        }),
      ).resolves.toBe(0);
      const awaiting = await pilot.review.listAwaiting(user());
      expect(awaiting.map(({ id }) => id)).toEqual([order.id]);
    },
    30_000,
  );

  ti(
    'execucao criada para outra revisao da conexao falha antes de tocar o fio',
    async () => {
      const pilot = buildPilot();
      const stale = await startPolling(pilot.sync);
      expect(stale.executionRevision).toBe(EXECUTION_REVISION);
      // A configuracao/credencial mudou depois de a execucao nascer.
      await prisma.integrationConnection.update({
        where: { id: connectionId },
        data: { executionRevision: EXECUTION_REVISION + 1 },
      });

      const [run] = await scheduler(() => pilot.sync.processPending(1));

      expect(run).toMatchObject({
        id: stale.id,
        status: IntegrationSyncRunStatus.FAILED,
        errorCode: 'INTEGRATION_CONNECTION_REVISION_MISMATCH',
      });
      // Nem token, nem polling: a recusa e anterior a qualquer chamada.
      expect(pilot.transport.calls).toHaveLength(0);
      await expect(
        prisma.channelOrderLink.count({ where: { connectionId } }),
      ).resolves.toBe(0);
    },
  );

  /**
   * Passos 1-4 do caminho principal sem as afirmacoes intermediarias (elas ja
   * tem prova acima), com o tick rodando UMA vez so, depois do pronto e do
   * carimbo da Central — e o caso em que preparo e despacho nascem no mesmo
   * tick em producao: a cozinha e a Central andaram entre dois ticks. E com
   * a colisao FORCADA: preparo e despacho recebem o MESMO `createdAt`, ate o
   * milissegundo. Em producao ela acontece por sorte do relogio, nas duas
   * transacoes do tick; aqui, por decreto, depois que as linhas nascem —
   * `sequence` ja foi atribuida na insercao e nao muda.
   * Devolve as duas linhas com `sequence`, que e o que os dois casos leem.
   */
  async function enqueueLifecycleAtSameInstant(
    pilot: ReturnType<typeof buildPilot>,
  ) {
    const lifecyclePair = [
      ProviderCommandType.START_PREPARATION,
      ProviderCommandType.DISPATCH_ORDER,
    ];
    await linkProducts(pilot.productLinks, [
      { productId: comboId, partnerName: 'Combo', partnerCode: 'SKU-COMBO' },
      {
        productId: refriId,
        partnerName: 'Refrigerante',
        partnerCode: 'SKU-REFRI',
      },
    ]);
    await startPolling(pilot.sync);
    await scheduler(() => pilot.sync.processPending(1));
    const link = await prisma.channelOrderLink.findUniqueOrThrow({
      where: {
        connectionId_merchantRef_externalId: {
          connectionId,
          merchantRef: MERCHANT_REF,
          externalId: 'order-1',
        },
      },
      select: { orderId: true },
    });
    if (!link.orderId) throw new Error('pedido nao materializado pelo polling');
    await pilot.review.accept(user(), link.orderId);
    // O confirm sai ANTES do par em prova: sobra so preparo + despacho.
    await expect(
      scheduler(() => pilot.sync.drainConnectionNow(connectionId, tenantId)),
    ).resolves.toBe(true);
    // A Central so despacha pedido PRONTO: o bar e a cozinha marcam pronto
    // pelo servico real antes do carimbo.
    await readyAtStation(pilot, link.orderId, barStationId);
    await readyAtStation(pilot, link.orderId, kitchenStationId);
    await expect(orderStatus(link.orderId)).resolves.toBe(OrderStatus.READY);
    await prisma.deliveryOrder.update({
      where: { orderId: link.orderId },
      data: { status: 'DISPATCHED', dispatchedAt: new Date() },
    });
    // Nao roda processPending aqui: seu dreno poderia enviar o par antes
    // de a fixture impor a colisao de timestamps e trocar as sequencias.
    await scheduler(async () => {
      await pilot.progress.startPreparationForProducingOrders();
      await pilot.progress.dispatchDepartedOrders();
    });

    const rows = await prisma.providerCommandJournal.findMany({
      where: { connectionId, type: { in: lifecyclePair } },
      select: {
        id: true,
        type: true,
        status: true,
        createdAt: true,
        sequence: true,
      },
    });
    expect(rows.map(({ status }) => status)).toEqual([
      ProviderCommandStatus.PENDING,
      ProviderCommandStatus.PENDING,
    ]);
    expect(orderActions(pilot.transport)).toEqual(['confirm']);
    const byType = (type: ProviderCommandType) => {
      const row = rows.find((candidate) => candidate.type === type);
      if (!row) throw new Error(`${type} nao foi enfileirado pelo tick`);
      return row;
    };
    const preparation = byType(ProviderCommandType.START_PREPARATION);
    const dispatch = byType(ProviderCommandType.DISPATCH_ORDER);
    // O instante do PREPARO (o primeiro a nascer) vira o dos dois: o
    // ACCEPT_ORDER, anterior, continua na frente por `createdAt`.
    await expect(
      prisma.providerCommandJournal.updateMany({
        where: { connectionId, type: { in: lifecyclePair } },
        data: { createdAt: preparation.createdAt },
      }),
    ).resolves.toEqual({ count: 2 });
    // A colisao esta armada: `createdAt` identico ate o milissegundo.
    await expect(
      prisma.providerCommandJournal.count({
        where: {
          connectionId,
          type: { in: lifecyclePair },
          createdAt: preparation.createdAt,
        },
      }),
    ).resolves.toBe(2);
    return { preparation, dispatch };
  }

  ti(
    'preparo e despacho no MESMO milissegundo escoam na ordem de chegada',
    async () => {
      const pilot = buildPilot();
      const { preparation, dispatch } =
        await enqueueLifecycleAtSameInstant(pilot);
      // A ordem de chegada no banco e a do ciclo de vida: o satelite enfileira
      // preparo antes de despacho, e `sequence` guardou isso onde `createdAt`
      // ja nao distingue nada.
      expect(preparation.sequence < dispatch.sequence).toBe(true);

      await expect(
        scheduler(() => pilot.sync.drainConnectionNow(connectionId, tenantId)),
      ).resolves.toBe(true);
      expect(orderActions(pilot.transport)).toEqual([
        'confirm',
        'startPreparation',
        'dispatch',
      ]);
      await expect(
        prisma.providerCommandJournal.count({
          where: { connectionId, type: ProviderCommandType.DISPATCH_ORDER },
        }),
      ).resolves.toBe(1);
      expect(await commands()).toEqual([
        expect.objectContaining({
          type: ProviderCommandType.ACCEPT_ORDER,
          status: ProviderCommandStatus.SUCCEEDED,
        }),
        expect.objectContaining({
          type: ProviderCommandType.START_PREPARATION,
          status: ProviderCommandStatus.SUCCEEDED,
          providerRef: 'startPreparation:order-1',
        }),
        expect.objectContaining({
          type: ProviderCommandType.DISPATCH_ORDER,
          status: ProviderCommandStatus.SUCCEEDED,
          providerRef: 'dispatch:order-1',
        }),
      ]);
    },
    30_000,
  );

  ti(
    'controle: com as sequencias trocadas, o mesmo milissegundo escoa despacho antes de preparo',
    async () => {
      const pilot = buildPilot();
      const { preparation, dispatch } =
        await enqueueLifecycleAtSameInstant(pilot);
      // Troca SO a segunda chave. Se o drain ordenasse por `createdAt`
      // sozinho, este caso (e o anterior) seria sorteio do planejador; com o
      // desempate, o resultado e o inverso do anterior, determinado por
      // `sequence` e por nada mais. E prova do desempate, nao do ciclo de
      // vida: o fio roteirizado aceita as duas acoes em qualquer ordem.
      await prisma.providerCommandJournal.update({
        where: { id: preparation.id },
        data: { sequence: dispatch.sequence },
      });
      await prisma.providerCommandJournal.update({
        where: { id: dispatch.id },
        data: { sequence: preparation.sequence },
      });

      await expect(
        scheduler(() => pilot.sync.drainConnectionNow(connectionId, tenantId)),
      ).resolves.toBe(true);
      expect(orderActions(pilot.transport)).toEqual([
        'confirm',
        'dispatch',
        'startPreparation',
      ]);
      // E `commands()` le na ordem em que o fio recebeu: a chave dupla e a
      // mesma dos dois lados.
      expect((await commands()).map(({ type }) => type)).toEqual([
        ProviderCommandType.ACCEPT_ORDER,
        ProviderCommandType.DISPATCH_ORDER,
        ProviderCommandType.START_PREPARATION,
      ]);
    },
    30_000,
  );

  /*
   * A PRACA DO PEDIDO DO IFOOD (04/11/2026). Ele nunca e recusado: ja existe no
   * parceiro. Ate aqui o item sem praca entrava sem comanda, e a cozinha nao
   * ficava sabendo. Cada caso anda o caminho real: polling, materializacao e
   * aceite humano.
   */
  describe('a praca do pedido do iFood', () => {
    async function materializeAndAccept() {
      const { pilot, orderId } = await materialize();
      await pilot.review.accept(user(), orderId);
      return orderId;
    }

    async function materialize() {
      const pilot = buildPilot();
      await linkProducts(pilot.productLinks, [
        { productId: comboId, partnerName: 'Combo', partnerCode: 'SKU-COMBO' },
        {
          productId: refriId,
          partnerName: 'Refrigerante',
          partnerCode: 'SKU-REFRI',
        },
      ]);
      await startPolling(pilot.sync);
      await scheduler(() => pilot.sync.processPending(1));
      const link = await prisma.channelOrderLink.findUniqueOrThrow({
        where: {
          connectionId_merchantRef_externalId: {
            connectionId,
            merchantRef: MERCHANT_REF,
            externalId: 'order-1',
          },
        },
      });
      return { pilot, orderId: link.orderId! };
    }

    async function itemStations(orderId: string) {
      const items = await prisma.orderItem.findMany({
        where: { orderId },
        select: { productId: true, kitchenStationId: true },
      });
      return new Map(
        items.map((item) => [item.productId, item.kitchenStationId]),
      );
    }

    async function ticketStations(orderId: string) {
      const tickets = await prisma.kitchenTicket.findMany({
        where: { orderId },
        select: { kitchenStationId: true },
      });
      return tickets.map((ticket) => ticket.kitchenStationId).sort();
    }

    const stationIssues = () =>
      prisma.integrationReconciliationIssue.findMany({
        where: {
          connectionId,
          issueType: {
            in: [
              CHANNEL_ORDER_STATION_DIVERTED_ISSUE,
              CHANNEL_ORDER_WITHOUT_STATION_ISSUE,
            ],
          },
        },
        select: {
          issueType: true,
          severity: true,
          actual: true,
          status: true,
        },
      });

    const openStationIssues = async () =>
      (await stationIssues()).filter((issue) => issue.status === 'OPEN');

    const scheduledService = () =>
      new ChannelScheduledOrdersService(prisma, {
        emitToBranch: jest.fn(),
      } as never);

    const sweep = () => {
      const service = scheduledService();
      return scheduler(() => service.openStrandedPreparations());
    };

    const withoutStationIssue = () =>
      prisma.integrationReconciliationIssue.findFirstOrThrow({
        where: {
          tenantId,
          branchId,
          connectionId,
          issueType: CHANNEL_ORDER_WITHOUT_STATION_ISSUE,
        },
        select: { status: true, resolutionNote: true },
      });

    const partnerStatus = (orderId: string, externalStatus: string) =>
      prisma.$transaction(async (tx) => {
        const policy = await tx.integrationAuthorityPolicy.findFirst({
          where: { tenantId, branchId, connectionId, entityType: 'ORDER' },
        });
        await applyPartnerOrderStatus(
          tx,
          { id: connectionId, tenantId, branchId },
          {
            existing: { orderId, externalStatus: 'CONFIRMED' },
            externalId: 'order-1',
            externalStatus,
            merchantRef: MERCHANT_REF,
            decision: resolveAuthority(policy),
            executionRevision: EXECUTION_REVISION,
            cancellation: null,
            now: new Date(),
          },
        );
      });

    const allStationsOff = async () => {
      await prisma.product.updateMany({
        where: { tenantId, branchId, id: refriId },
        data: { kitchenStationId: null },
      });
      await prisma.kitchenStation.updateMany({
        where: { tenantId, branchId },
        data: { isActive: false },
      });
    };

    const turnOn = (id: string) =>
      prisma.kitchenStation.updateMany({
        where: { tenantId, branchId, id },
        data: { isActive: true },
      });

    ti(
      'produto sem praca abre comanda na cozinha padrao, sem pendencia',
      async () => {
        await prisma.product.updateMany({
          where: { tenantId, branchId, id: refriId },
          data: { kitchenStationId: null },
        });

        const orderId = await materializeAndAccept();

        expect((await itemStations(orderId)).get(refriId)).toBe(
          kitchenStationId,
        );
        // Combo e Refrigerante cairam na mesma praca: UMA comanda, nao duas.
        expect(await ticketStations(orderId)).toEqual([kitchenStationId]);
        expect(await stationIssues()).toEqual([]);
      },
      30_000,
    );

    ti(
      'praca inativa nao recusa: desvia para a padrao e deixa pendencia para o dono',
      async () => {
        await prisma.kitchenStation.updateMany({
          where: { tenantId, branchId, id: barStationId },
          data: { isActive: false },
        });

        const orderId = await materializeAndAccept();

        expect((await itemStations(orderId)).get(refriId)).toBe(
          kitchenStationId,
        );
        expect(await ticketStations(orderId)).toEqual([kitchenStationId]);
        expect(await openStationIssues()).toEqual([
          expect.objectContaining({
            issueType: CHANNEL_ORDER_STATION_DIVERTED_ISSUE,
            severity: 'WARNING',
            actual: expect.objectContaining({
              orderId,
              items: [
                expect.objectContaining({
                  productName: 'Refrigerante',
                  kind: 'DIVERTED',
                  fromStationId: barStationId,
                  fromStationName: 'Bar',
                  toStationId: kitchenStationId,
                  toStationName: 'Cozinha',
                }),
              ],
            }) as unknown,
          }),
        ]);
      },
      30_000,
    );

    ti(
      'a praca desligada DEPOIS da chegada tambem desvia: a decisao e na hora do aceite',
      async () => {
        const pilot = buildPilot();
        await linkProducts(pilot.productLinks, [
          {
            productId: comboId,
            partnerName: 'Combo',
            partnerCode: 'SKU-COMBO',
          },
          {
            productId: refriId,
            partnerName: 'Refrigerante',
            partnerCode: 'SKU-REFRI',
          },
        ]);
        await startPolling(pilot.sync);
        await scheduler(() => pilot.sync.processPending(1));
        const link = await prisma.channelOrderLink.findFirstOrThrow({
          where: { connectionId, externalId: 'order-1' },
        });
        const orderId = link.orderId!;
        expect(await stationIssues()).toEqual([]);

        await prisma.kitchenStation.updateMany({
          where: { tenantId, branchId, id: barStationId },
          data: { isActive: false },
        });
        await pilot.review.accept(user(), orderId);

        expect(await ticketStations(orderId)).toEqual([kitchenStationId]);
        expect(await openStationIssues()).toHaveLength(1);
      },
      30_000,
    );

    /*
     * A PENDENCIA QUE FICA VELHA. Ela nasce na chegada, e ate o aceite o dono pode
     * ter resolvido. Sem isto ela ficava aberta para sempre, dizendo uma coisa que
     * deixou de ser verdade.
     */
    ti(
      'a praca religada antes do aceite: a comanda volta para ela e a pendencia fecha',
      async () => {
        await prisma.kitchenStation.updateMany({
          where: { tenantId, branchId, id: barStationId },
          data: { isActive: false },
        });
        const pilot = buildPilot();
        await linkProducts(pilot.productLinks, [
          {
            productId: comboId,
            partnerName: 'Combo',
            partnerCode: 'SKU-COMBO',
          },
          {
            productId: refriId,
            partnerName: 'Refrigerante',
            partnerCode: 'SKU-REFRI',
          },
        ]);
        await startPolling(pilot.sync);
        await scheduler(() => pilot.sync.processPending(1));
        const link = await prisma.channelOrderLink.findFirstOrThrow({
          where: { connectionId, externalId: 'order-1' },
        });
        const orderId = link.orderId!;
        // Chegou desviado para a Cozinha, com a pendencia aberta.
        expect((await itemStations(orderId)).get(refriId)).toBe(
          kitchenStationId,
        );
        expect(await openStationIssues()).toHaveLength(1);

        await turnOn(barStationId);
        await pilot.review.accept(user(), orderId);

        // O cadastro vence o desvio que o item guardou: sem comanda aberta, o
        // Refrigerante ainda pode sair do Bar.
        expect((await itemStations(orderId)).get(refriId)).toBe(barStationId);
        expect(await ticketStations(orderId)).toEqual(
          [kitchenStationId, barStationId].sort(),
        );
        expect(await openStationIssues()).toEqual([]);
        expect(await stationIssues()).toEqual([
          expect.objectContaining({ status: 'RESOLVED' }),
        ]);
      },
      30_000,
    );

    ti(
      'o cadastro corrigido antes do aceite tambem vence a padrao',
      async () => {
        await prisma.product.updateMany({
          where: { tenantId, branchId, id: refriId },
          data: { kitchenStationId: null },
        });
        const pilot = buildPilot();
        await linkProducts(pilot.productLinks, [
          {
            productId: comboId,
            partnerName: 'Combo',
            partnerCode: 'SKU-COMBO',
          },
          {
            productId: refriId,
            partnerName: 'Refrigerante',
            partnerCode: 'SKU-REFRI',
          },
        ]);
        await startPolling(pilot.sync);
        await scheduler(() => pilot.sync.processPending(1));
        const link = await prisma.channelOrderLink.findFirstOrThrow({
          where: { connectionId, externalId: 'order-1' },
        });
        const orderId = link.orderId!;
        expect((await itemStations(orderId)).get(refriId)).toBe(
          kitchenStationId,
        );

        await prisma.product.updateMany({
          where: { tenantId, branchId, id: refriId },
          data: { kitchenStationId: barStationId },
        });
        await pilot.review.accept(user(), orderId);

        expect((await itemStations(orderId)).get(refriId)).toBe(barStationId);
        expect(await ticketStations(orderId)).toEqual(
          [kitchenStationId, barStationId].sort(),
        );
      },
      30_000,
    );

    ti(
      'pedido recusado fecha a pendencia que ele sustentava',
      async () => {
        await prisma.kitchenStation.updateMany({
          where: { tenantId, branchId, id: barStationId },
          data: { isActive: false },
        });
        const pilot = buildPilot();
        await linkProducts(pilot.productLinks, [
          {
            productId: comboId,
            partnerName: 'Combo',
            partnerCode: 'SKU-COMBO',
          },
          {
            productId: refriId,
            partnerName: 'Refrigerante',
            partnerCode: 'SKU-REFRI',
          },
        ]);
        await startPolling(pilot.sync);
        await scheduler(() => pilot.sync.processPending(1));
        const link = await prisma.channelOrderLink.findFirstOrThrow({
          where: { connectionId, externalId: 'order-1' },
        });
        expect(await openStationIssues()).toHaveLength(1);

        await pilot.review.reject(user(), link.orderId!, 'Sem o item', '501');

        expect(await openStationIssues()).toEqual([]);
      },
      30_000,
    );

    ti(
      'filial sem nenhuma praca ativa: o pedido entra assim mesmo, com pendencia critica',
      async () => {
        await prisma.product.updateMany({
          where: { tenantId, branchId, id: refriId },
          data: { kitchenStationId: null },
        });
        await prisma.kitchenStation.updateMany({
          where: { tenantId, branchId },
          data: { isActive: false },
        });

        const orderId = await materializeAndAccept();

        // Item sem praca nao tem comanda possivel; o que tem praca (mesmo
        // inativa) abre nela, porque o KDS nao filtra por praca ativa.
        const stations = await itemStations(orderId);
        expect(stations.get(refriId)).toBeNull();
        expect(stations.get(comboId)).toBe(kitchenStationId);
        expect(await ticketStations(orderId)).toEqual([kitchenStationId]);
        await expect(
          prisma.order.findUniqueOrThrow({
            where: { id: orderId },
            select: { status: true },
          }),
        ).resolves.toEqual({ status: OrderStatus.SENT });
        const abertas = await openStationIssues();
        expect(abertas.map((issue) => issue.issueType).sort()).toEqual(
          [
            CHANNEL_ORDER_STATION_DIVERTED_ISSUE,
            CHANNEL_ORDER_WITHOUT_STATION_ISSUE,
          ].sort(),
        );
        expect(
          abertas.find(
            (issue) => issue.issueType === CHANNEL_ORDER_WITHOUT_STATION_ISSUE,
          ),
        ).toMatchObject({
          severity: 'CRITICAL',
          actual: { items: [{ productName: 'Refrigerante' }] },
        });
      },
      30_000,
    );

    /*
     * CON NAO FECHA O QUE AINDA VALE: a praca segue desligada, e o item segue a
     * venda no parceiro. So o cancelamento tira a evidencia da pendencia.
     */
    for (const [nome, externalStatus, abertas] of [
      ['concluido (CON) mantem', 'CONCLUDED', 1],
      ['cancelado (CAN) fecha', 'CANCELLED', 0],
    ] as const) {
      ti(
        `pedido ${nome} a pendencia de desvio`,
        async () => {
          await prisma.kitchenStation.updateMany({
            where: { tenantId, branchId, id: barStationId },
            data: { isActive: false },
          });
          const orderId = await materializeAndAccept();
          expect(await openStationIssues()).toHaveLength(1);

          await partnerStatus(orderId, externalStatus);

          expect(await openStationIssues()).toHaveLength(abertas);
        },
        30_000,
      );
    }

    /*
     * O AGENDADO QUE ESPEROU. Chega com tudo desligado, a praca liga, a varredura
     * fecha a pendencia (agendado futuro nao conta), tudo desliga de novo, e a hora
     * do preparo chega. O tick reabre a pendencia e da o vinculo como tratado: ela
     * nao pode fechar na mesma transacao, senao nada volta a esse pedido.
     */
    for (const [nome, horasDesdeOAceite, minutosDeAtraso] of [
      ['aceito hoje', 2, 1],
      ['aceito com mais de 24 h, e tick atrasado', 30, 40],
    ] as const) {
      ti(
        `agendado ${nome}: desligar e religar nao perde a comanda`,
        async () => {
          await prisma.product.updateMany({
            where: { tenantId, branchId },
            data: { kitchenStationId: null },
          });
          await prisma.kitchenStation.updateMany({
            where: { tenantId, branchId },
            data: { isActive: false },
          });
          const { pilot, orderId } = await materialize();
          const scope = { tenantId, branchId, connectionId };
          await prisma.channelOrderLink.updateMany({
            where: scope,
            data: {
              orderTiming: 'SCHEDULED',
              preparationStartAt: new Date(Date.now() + 60 * 60_000),
            },
          });
          await pilot.review.accept(user(), orderId);
          expect(await ticketStations(orderId)).toEqual([]);

          await turnOn(kitchenStationId);
          await sweep();
          expect((await withoutStationIssue()).status).toBe('RESOLVED');
          expect(await ticketStations(orderId)).toEqual([]);

          await prisma.kitchenStation.updateMany({
            where: { tenantId, branchId },
            data: { isActive: false },
          });
          await prisma.channelOrderLink.updateMany({
            where: scope,
            data: {
              preparationStartAt: new Date(
                Date.now() - minutosDeAtraso * 60_000,
              ),
            },
          });
          await prisma.order.updateMany({
            where: { tenantId, branchId, id: orderId },
            data: {
              sentAt: new Date(Date.now() - horasDesdeOAceite * 60 * 60_000),
            },
          });
          const tick = scheduledService();
          await scheduler(() => tick.openDuePreparations());

          const link = await prisma.channelOrderLink.findFirstOrThrow({
            where: scope,
            select: { preparationHandledAt: true },
          });
          expect(link.preparationHandledAt).toBeInstanceOf(Date);
          expect(await ticketStations(orderId)).toEqual([]);
          expect((await withoutStationIssue()).status).toBe('OPEN');

          // Tudo ainda desligado: fica como esta, e a pendencia continua dizendo.
          await sweep();
          expect((await withoutStationIssue()).status).toBe('OPEN');

          await turnOn(kitchenStationId);
          await sweep();
          expect(await ticketStations(orderId)).toEqual([kitchenStationId]);
          expect(await withoutStationIssue()).toEqual({
            status: 'RESOLVED',
            resolutionNote: 'Nenhum pedido esperando comanda.',
          });
        },
        30_000,
      );
    }

    ti(
      'pedido comum com mais de 24 h nao abre, e a pendencia fecha dizendo que ele ficou sem comanda',
      async () => {
        await allStationsOff();
        const orderId = await materializeAndAccept();
        await prisma.channelOrderLink.updateMany({
          where: { tenantId, branchId, connectionId },
          data: { preparationStartAt: null },
        });
        await prisma.order.updateMany({
          where: { tenantId, branchId, id: orderId },
          data: { sentAt: new Date(Date.now() - 25 * 60 * 60_000) },
        });

        await turnOn(kitchenStationId);
        await sweep();

        expect((await itemStations(orderId)).get(refriId)).toBeNull();
        expect(await withoutStationIssue()).toEqual({
          status: 'RESOLVED',
          resolutionNote: STRANDED_OUT_OF_WINDOW_NOTE,
        });
      },
      30_000,
    );

    ti(
      'pedido despachado nao ganha comanda: a comida ja foi embora',
      async () => {
        await allStationsOff();
        const orderId = await materializeAndAccept();
        await prisma.channelOrderLink.updateMany({
          where: { tenantId, branchId, connectionId },
          data: { externalStatus: 'DISPATCHED' },
        });

        await turnOn(kitchenStationId);
        await sweep();

        expect((await itemStations(orderId)).get(refriId)).toBeNull();
        expect(await ticketStations(orderId)).toEqual([kitchenStationId]);
        expect((await withoutStationIssue()).status).toBe('RESOLVED');
      },
      30_000,
    );

    /*
     * A eleicao e leitura solta: outra replica pode ter aberto a comanda entre ela e a
     * trava. A pendencia continua aberta e o pedido foi eleito, entao a repeticao
     * CHEGA ao pedido, e so a trava mais a conta de itens sem comanda seguram.
     */
    ti(
      'chegando ao pedido que ja tem comanda, com a pendencia aberta, nao duplica',
      async () => {
        await allStationsOff();
        const orderId = await materializeAndAccept();
        await turnOn(barStationId);
        await sweep();
        const comandas = await ticketStations(orderId);
        expect(comandas).toEqual([kitchenStationId, barStationId].sort());

        await prisma.integrationReconciliationIssue.updateMany({
          where: {
            tenantId,
            branchId,
            connectionId,
            issueType: CHANNEL_ORDER_WITHOUT_STATION_ISSUE,
          },
          data: { status: 'OPEN', resolvedAt: null },
        });
        let transacoes = 0;
        const eleicaoVelha = new Proxy(prisma, {
          get(target, key) {
            if (key === 'order') {
              return {
                findMany: (args: { where: { tenantId: string } }) =>
                  Promise.resolve(
                    args.where.tenantId === tenantId
                      ? [
                          {
                            id: orderId,
                            channelLink: { externalId: 'order-1' },
                          },
                        ]
                      : [],
                  ),
              };
            }
            const value: unknown = Reflect.get(target, key);
            if (key === '$transaction') {
              return (...args: unknown[]) => {
                transacoes += 1;
                return (value as (...inner: unknown[]) => unknown).apply(
                  target,
                  args,
                );
              };
            }
            return typeof value === 'function'
              ? (value.bind(target) as unknown)
              : value;
          },
        });
        const replica = new ChannelScheduledOrdersService(eleicaoVelha, {
          emitToBranch: jest.fn(),
        } as never);

        const { opened } = await scheduler(() =>
          replica.openStrandedPreparations(),
        );

        expect(transacoes).toBeGreaterThan(0);
        expect(opened).toBe(0);
        expect(await ticketStations(orderId)).toEqual(comandas);
        await expect(
          prisma.kitchenTicketItem.count({
            where: { orderItem: { orderId } },
          }),
        ).resolves.toBe(2);
      },
      30_000,
    );

    /*
     * A LISTA DA CENTRAL TEM `LIMIT 200` COM CRITICAL PRIMEIRO. Uma pendencia por
     * pedido, num dia de filial desligada, tiraria `MAPPING_MISSING` da tela.
     */
    ti(
      'duzentos pedidos com desvio nao criam duzentas pendencias',
      async () => {
        const detour = (productId: string, kind: 'DIVERTED' | 'UNROUTED') => ({
          productId,
          productName: productId,
          kind,
          fromStationId: null,
          fromStationName: null,
          toStationId: null,
          toStationName: null,
        });
        for (const pedido of ['a', 'b', 'c', 'd']) {
          await prisma.$transaction((tx) =>
            raiseChannelStationIssue(
              tx,
              { id: connectionId, tenantId, branchId },
              {
                externalId: `pedido-${pedido}`,
                orderId: randomUUID(),
                executionRevision: EXECUTION_REVISION,
                detours: [
                  detour(comboId, 'DIVERTED'),
                  detour(refriId, 'DIVERTED'),
                  detour(`sem-praca-${pedido}`, 'UNROUTED'),
                ],
              },
            ),
          );
        }

        const abertas = await openStationIssues();
        expect(
          abertas.filter(
            (issue) => issue.issueType === CHANNEL_ORDER_STATION_DIVERTED_ISSUE,
          ),
        ).toHaveLength(2);
        const semComanda = abertas.filter(
          (issue) => issue.issueType === CHANNEL_ORDER_WITHOUT_STATION_ISSUE,
        );
        expect(semComanda).toHaveLength(1);
        // A evidencia acumula sem crescer a lista: os ultimos ficam na frente.
        expect(semComanda[0].actual).toMatchObject({
          orders: ['pedido-d', 'pedido-c', 'pedido-b', 'pedido-a'],
        });
      },
      30_000,
    );

    /*
     * RELIGAR A PRACA ABRE A COMANDA. Sem a varredura o pedido ficava sem comanda
     * para sempre, e a cozinha nao ficava sabendo.
     */
    ti(
      'a varredura abre a comanda quando a praca volta, uma vez so, e fecha a pendencia',
      async () => {
        await allStationsOff();
        const orderId = await materializeAndAccept();
        const semComanda = await prisma.orderItem.findMany({
          where: { orderId, productId: refriId },
          select: { kitchenStationId: true },
        });
        expect(semComanda).toEqual([{ kitchenStationId: null }]);

        // Tudo desligado: a varredura nao tem o que fazer. O banco descartavel e
        // da suite inteira, entao a prova olha este pedido, e nao a contagem.
        await sweep();
        expect((await itemStations(orderId)).get(refriId)).toBeNull();
        expect(await ticketStations(orderId)).toEqual([kitchenStationId]);
        expect(await openStationIssues()).toHaveLength(2);

        await turnOn(barStationId);
        const { opened } = await sweep();
        expect(opened).toBeGreaterThanOrEqual(1);
        expect((await itemStations(orderId)).get(refriId)).toBe(barStationId);
        expect(await ticketStations(orderId)).toEqual(
          [kitchenStationId, barStationId].sort(),
        );
        expect(
          (await openStationIssues()).map((issue) => issue.issueType),
        ).not.toContain(CHANNEL_ORDER_WITHOUT_STATION_ISSUE);

        // Repetir nao duplica: a pendencia fechou, e nada deste pedido e eleito.
        await sweep();
        expect(await ticketStations(orderId)).toEqual(
          [kitchenStationId, barStationId].sort(),
        );
        const tickets = await prisma.kitchenTicketItem.count({
          where: { orderItem: { orderId } },
        });
        expect(tickets).toBe(2);
      },
      30_000,
    );

    for (const [nome, status] of [
      ['cancelado', OrderStatus.CANCELLED],
      ['concluido', OrderStatus.DELIVERED],
    ] as const) {
      ti(
        `a varredura nao toca em pedido ${nome}`,
        async () => {
          await allStationsOff();
          const orderId = await materializeAndAccept();
          await prisma.order.updateMany({
            where: { tenantId, branchId, id: orderId },
            data: { status },
          });

          await turnOn(kitchenStationId);
          await sweep();

          expect((await itemStations(orderId)).get(refriId)).toBeNull();
          // So a comanda que ja existia, do item que tinha praca.
          expect(await ticketStations(orderId)).toEqual([kitchenStationId]);
          // Sem pedido preso, a pendencia da conexao fecha assim mesmo.
          expect(
            (await openStationIssues()).map((issue) => issue.issueType),
          ).not.toContain(CHANNEL_ORDER_WITHOUT_STATION_ISSUE);
        },
        30_000,
      );
    }

    ti(
      'servico sem praca continua sem comanda',
      async () => {
        await prisma.product.updateMany({
          where: { tenantId, branchId, id: refriId },
          data: { kitchenStationId: null, type: ProductType.SERVICE },
        });

        const orderId = await materializeAndAccept();

        expect((await itemStations(orderId)).get(refriId)).toBeNull();
        expect(await ticketStations(orderId)).toEqual([kitchenStationId]);
        expect(await stationIssues()).toEqual([]);
      },
      30_000,
    );

    /*
     * "SAIU PARA ENTREGA": A COZINHA AINDA TEM ALGO A FAZER? (14-15/11/2026).
     * A regra unica do despacho do canal (`channelDispatchReady`) solta o
     * pedido PRONTO, o pedido cuja cozinha roda no PDV externo (a conexao nao
     * abre comanda aqui) e o pedido em que nada passa pela cozinha; e segura
     * o que a cozinha ainda vai fazer. A tela (`dispatchReady` da logistica)
     * e a porta (`notifyDispatched`) leem a mesma regra, e as duas ficam em
     * prova contra o banco: o PDV externo, o pedido encalhado, o pedido misto
     * e o agendado que ainda nao abriu a comanda.
     */
    describe('"Saiu para entrega": a cozinha ainda tem algo a fazer?', () => {
      /** Quantos itens deste pedido estao numa praca. */
      const itemsWithStation = (orderId: string) =>
        prisma.orderItem.count({
          where: { orderId, kitchenStationId: { not: null } },
        });

      /**
       * A resposta da Central de Rotas para a saida deste pedido: o predicado
       * UNICO do despacho (`departureEligibility`), com o status e o vinculo
       * lidos do banco. `notBefore: null` porque o pedido e imediato.
       */
      async function departureOf(orderId: string) {
        const order = await prisma.order.findUniqueOrThrow({
          where: { id: orderId },
          select: {
            status: true,
            channelLink: { select: { deliveredBy: true } },
          },
        });
        return departureEligibility(
          {
            orderId,
            orderStatus: order.status,
            channelLink: order.channelLink,
            notBefore: null,
          },
          new Date(),
        );
      }

      ti(
        'a conexao nao abre comanda aqui: a tela oferece o botao e o despacho sai uma vez so',
        async () => {
          // A cozinha deste canal roda no PDV externo: a linha ORDER da
          // matriz nega comanda e o aceite nao abre nenhuma. Os itens seguem
          // com praca, entao quem solta o pedido e a matriz, nao o cadastro.
          await prisma.integrationAuthorityPolicy.updateMany({
            where: {
              tenantId,
              branchId,
              connectionId,
              entityType: IntegrationEntityType.ORDER,
            },
            data: { ownsKitchenTickets: false },
          });
          const { pilot, orderId } = await materialize();
          await pilot.review.accept(user(), orderId);

          // Aceito, entrega de frota propria, e sem comanda nenhuma aqui.
          await expect(orderStatus(orderId)).resolves.toBe(OrderStatus.SENT);
          await expect(
            prisma.channelOrderLink.findFirstOrThrow({
              where: { connectionId, orderId },
              select: { deliveredBy: true },
            }),
          ).resolves.toEqual({ deliveredBy: 'MERCHANT' });
          expect(await ticketStations(orderId)).toEqual([]);
          await expect(itemsWithStation(orderId)).resolves.toBe(2);

          // O pedido nunca vira READY aqui: sem a excecao ele nao teria como
          // avisar o parceiro. A tela oferece o botao e a porta aceita.
          await expect(
            pilot.review.logistics(user(), orderId),
          ).resolves.toMatchObject({ dispatchReady: true });
          await expect(
            pilot.review.notifyDispatched(user(), orderId),
          ).resolves.toEqual({ enqueued: true });
          await expect(dispatchCommandCount()).resolves.toBe(1);
          // O segundo clique calcula a MESMA chave: nada de segundo comando.
          await expect(
            pilot.review.notifyDispatched(user(), orderId),
          ).resolves.toEqual({ enqueued: true });
          await expect(dispatchCommandCount()).resolves.toBe(1);
        },
        30_000,
      );

      ti(
        'pedido encalhado (filial sem praca ativa): nao sai, espera a praca voltar e a cozinha marcar pronto',
        async () => {
          // Nenhum produto tem praca e nenhuma praca esta ativa: a conexao
          // abre comanda, mas nao ha praca onde abrir (UNROUTED). Esse
          // pedido NAO e "sem etapa de preparo": a varredura abre a comanda
          // quando uma praca volta, e despachado antes a cozinha nunca o
          // receberia.
          await prisma.product.updateMany({
            where: { tenantId, branchId },
            data: { kitchenStationId: null },
          });
          await prisma.kitchenStation.updateMany({
            where: { tenantId, branchId },
            data: { isActive: false },
          });
          const { pilot, orderId } = await materialize();
          await pilot.review.accept(user(), orderId);

          await expect(orderStatus(orderId)).resolves.toBe(OrderStatus.SENT);
          expect(await ticketStations(orderId)).toEqual([]);
          await expect(itemsWithStation(orderId)).resolves.toBe(0);
          expect(await openStationIssues()).toContainEqual(
            expect.objectContaining({
              issueType: CHANNEL_ORDER_WITHOUT_STATION_ISSUE,
              severity: 'CRITICAL',
            }),
          );

          // Sem botao na tela, e a porta recusa: nada vai ao parceiro.
          await expect(
            pilot.review.logistics(user(), orderId),
          ).resolves.toMatchObject({ dispatchReady: false });
          await expect(
            pilot.review.notifyDispatched(user(), orderId),
          ).rejects.toMatchObject({
            status: 409,
            response: { code: 'CHANNEL_DISPATCH_NOT_READY' },
          });
          await expect(dispatchCommandCount()).resolves.toBe(0);

          // A praca volta e a varredura abre a comanda: o pedido chega a
          // cozinha e continua sem sair ate o pronto.
          await turnOn(kitchenStationId);
          await sweep();
          expect(await ticketStations(orderId)).toEqual([kitchenStationId]);
          await expect(
            pilot.review.logistics(user(), orderId),
          ).resolves.toMatchObject({ dispatchReady: false });

          await readyAtStation(pilot, orderId, kitchenStationId);
          await expect(orderStatus(orderId)).resolves.toBe(OrderStatus.READY);
          await expect(
            pilot.review.logistics(user(), orderId),
          ).resolves.toMatchObject({ dispatchReady: true });
          await expect(
            pilot.review.notifyDispatched(user(), orderId),
          ).resolves.toEqual({ enqueued: true });
          await expect(dispatchCommandCount()).resolves.toBe(1);
        },
        30_000,
      );

      ti(
        'pedido misto (servico sem praca e combo na Cozinha): a cozinha marca pronto, o pedido fica PRONTO e sai',
        async () => {
          // O refrigerante vira SERVICO sem praca: nunca tem comanda, e o
          // item de canal nasce SENT. Ate 15/11/2026 o pedido ficava
          // PARTIALLY_READY para sempre depois do pronto da Cozinha.
          await prisma.product.updateMany({
            where: { tenantId, branchId, id: refriId },
            data: { kitchenStationId: null, type: ProductType.SERVICE },
          });
          const { pilot, orderId } = await materialize();
          await pilot.review.accept(user(), orderId);

          expect((await itemStations(orderId)).get(refriId)).toBeNull();
          expect(await ticketStations(orderId)).toEqual([kitchenStationId]);

          // Comanda em preparo: nao sai, nem pela porta nem pela Central.
          await expect(
            pilot.review.logistics(user(), orderId),
          ).resolves.toMatchObject({ dispatchReady: false });
          await expect(
            pilot.review.notifyDispatched(user(), orderId),
          ).rejects.toMatchObject({
            status: 409,
            response: { code: 'CHANNEL_DISPATCH_NOT_READY' },
          });
          await expect(departureOf(orderId)).resolves.toBe('ORDER_NOT_READY');

          // O pronto da cozinha pelo servico REAL do KDS.
          await readyAtStation(pilot, orderId, kitchenStationId);

          // Nenhum status de item foi inventado: o servico segue SENT. O
          // pedido fica PRONTO pelo recalculo da propria cozinha.
          const items = await prisma.orderItem.findMany({
            where: { orderId },
            select: { productId: true, status: true },
          });
          expect(
            new Map(items.map((item) => [item.productId, item.status])),
          ).toEqual(
            new Map([
              [comboId, OrderItemStatus.READY],
              [refriId, OrderItemStatus.SENT],
            ]),
          );
          await expect(orderStatus(orderId)).resolves.toBe(OrderStatus.READY);

          // A Central libera a saida, a tela oferece o botao e a porta aceita.
          await expect(departureOf(orderId)).resolves.toBeNull();
          await expect(
            pilot.review.logistics(user(), orderId),
          ).resolves.toMatchObject({ dispatchReady: true });
          await expect(
            pilot.review.notifyDispatched(user(), orderId),
          ).resolves.toEqual({ enqueued: true });
          await expect(dispatchCommandCount()).resolves.toBe(1);
        },
        30_000,
      );

      ti(
        'contra-caso: item com praca e conexao que abre comanda, ainda sem comanda, espera a cozinha',
        async () => {
          const { pilot, orderId } = await materialize();
          // AGENDADO: o aceite assume o compromisso e a comanda so abre na
          // hora do preparo (tick de agendados). Ate la o pedido existe sem
          // comanda, com os dois itens na praca e a conexao abrindo comanda:
          // ele TEM etapa de preparo aqui, so ainda nao comecou.
          await prisma.channelOrderLink.updateMany({
            where: { tenantId, branchId, connectionId },
            data: {
              orderTiming: 'SCHEDULED',
              preparationStartAt: new Date(Date.now() + 60 * 60_000),
            },
          });
          await pilot.review.accept(user(), orderId);

          await expect(orderStatus(orderId)).resolves.toBe(OrderStatus.SENT);
          expect(await ticketStations(orderId)).toEqual([]);
          await expect(itemsWithStation(orderId)).resolves.toBe(2);

          // Sem botao na tela, e a porta recusa pela regra do pronto, que vem
          // antes da guarda do agendado: o codigo e o mesmo do 6124.
          await expect(
            pilot.review.logistics(user(), orderId),
          ).resolves.toMatchObject({ dispatchReady: false });
          await expect(
            pilot.review.notifyDispatched(user(), orderId),
          ).rejects.toMatchObject({
            status: 409,
            response: { code: 'CHANNEL_DISPATCH_NOT_READY' },
          });
          await expect(dispatchCommandCount()).resolves.toBe(0);
        },
        30_000,
      );
    });
  });

  /*
   * H-1 (16/11/2026): o pedido de SALAO do iFood nunca virava venda e derrubava
   * a sincronizacao da loja inteira — a conta nascia DINE_IN sem mesa e o
   * Postgres a recusava por `Bill_origin_check`. Aqui contra a CHECK de
   * verdade, e nao contra uma copia dela num duble.
   */
  describe('H-1: salao do iFood e falha isolada por pedido', () => {
    /** Concede o faturamento: sem ele a conta (onde a CHECK mora) nao nasce. */
    async function grantBilling() {
      await prisma.integrationAuthorityPolicy.updateMany({
        where: {
          tenantId,
          connectionId,
          entityType: IntegrationEntityType.ORDER,
        },
        data: { ownsBilling: true },
      });
    }

    ti(
      'pedido de salao (INDOOR) do polling vira pedido, comanda e conta sem mesa; a corrida termina e o evento recebe ack',
      async () => {
        await grantBilling();
        const detail = orderDetail();
        (detail as Record<string, unknown>).orderType = 'INDOOR';
        delete detail.delivery;
        const pilot = buildPilot({
          '/order/v1.0/orders/order-1': [{ status: 200, body: detail }],
        });
        await linkProducts(pilot.productLinks, [
          {
            productId: comboId,
            partnerName: 'Combo',
            partnerCode: 'SKU-COMBO',
          },
          {
            productId: refriId,
            partnerName: 'Refrigerante',
            partnerCode: 'SKU-REFRI',
          },
        ]);

        await startPolling(pilot.sync);
        const [run] = await scheduler(() => pilot.sync.processPending(1));

        // Antes: FAILED com "violates check constraint Bill_origin_check",
        // sem ack, repetindo a cada ~32 s.
        expect(run).toMatchObject({
          status: IntegrationSyncRunStatus.SUCCEEDED,
          errorCode: null,
        });
        expect(pilot.transport.callsTo('events/acknowledgment')).toHaveLength(
          1,
        );
        const link = await prisma.channelOrderLink.findUniqueOrThrow({
          where: {
            connectionId_merchantRef_externalId: {
              connectionId,
              merchantRef: MERCHANT_REF,
              externalId: 'order-1',
            },
          },
        });
        expect(link.orderId).not.toBeNull();
        const orderId = link.orderId!;

        // O PEDIDO e de salao, nasce confirmado e vai para a cozinha.
        const order = await prisma.order.findUniqueOrThrow({
          where: { id: orderId },
          select: { channel: true, status: true, tableSessionId: true },
        });
        expect(order).toEqual({
          channel: OrderChannel.DINE_IN,
          status: OrderStatus.SENT,
          tableSessionId: null,
        });
        expect(
          await prisma.kitchenTicket.count({ where: { orderId } }),
        ).toBeGreaterThan(0);

        // A CONTA nasce do pedido, sem mesa, como BALCAO, ja paga no app.
        const bill = await prisma.bill.findUniqueOrThrow({
          where: { orderId },
          select: {
            channel: true,
            tableSessionId: true,
            status: true,
            totalCents: true,
            paidCents: true,
          },
        });
        expect(bill).toEqual({
          channel: OrderChannel.COUNTER,
          tableSessionId: null,
          status: 'PAID',
          totalCents: 6690,
          paidCents: 6690,
        });
        const connection = await prisma.integrationConnection.findUniqueOrThrow(
          {
            where: { id: connectionId },
            select: { status: true, lastErrorCode: true },
          },
        );
        expect(connection).toEqual({
          status: IntegrationConnectionStatus.ACTIVE,
          lastErrorCode: null,
        });
      },
      30_000,
    );

    ti(
      'um pedido que quebra no banco volta ao SAVEPOINT sem deixar nada pela metade, e o seguinte vira venda',
      async () => {
        // Um vinculo para produto que DEIXOU de existir: o banco so confere o
        // alvo ao gravar o vinculo, entao o produto nasce, e vinculado e e
        // apagado. O pedido grava; o item quebra na FK de `OrderItem`.
        const fantasma = randomUUID();
        const category = await prisma.category.findFirstOrThrow({
          where: { tenantId, branchId },
          select: { id: true },
        });
        await prisma.product.create({
          data: {
            id: fantasma,
            tenantId,
            branchId,
            categoryId: category.id,
            name: 'Fantasma',
            priceCents: 2995,
          },
        });
        await prisma.integrationMapping.createMany({
          data: [
            {
              tenantId,
              branchId,
              connectionId,
              executionRevision: EXECUTION_REVISION,
              externalEntityType: IntegrationEntityType.PRODUCT,
              externalId: 'SKU-FANTASMA',
              localEntityType: 'Product',
              localEntityId: fantasma,
            },
            {
              tenantId,
              branchId,
              connectionId,
              executionRevision: EXECUTION_REVISION,
              externalEntityType: IntegrationEntityType.PRODUCT,
              externalId: 'SKU-COMBO',
              localEntityType: 'Product',
              localEntityId: comboId,
            },
          ],
        });
        await prisma.product.delete({ where: { id: fantasma } });
        const record = (externalId: string, sku: string) => ({
          record: {
            entityType: 'ORDER',
            externalId,
            reference: externalId,
            operation: 'UPSERT',
            schemaVersion: 1,
            payload: {
              status: 'CFM',
              orderType: 'TAKEOUT',
              items: [
                {
                  externalRef: sku,
                  name: sku,
                  quantity: 1,
                  unitPriceCents: 2995,
                },
              ],
              totalCents: 2995,
            },
          },
          checksum: `sum-${externalId}`,
        });
        const connection = {
          id: connectionId,
          tenantId,
          branchId,
          brandId: marcaId,
        };
        const linkOf = (externalId: string) =>
          prisma.channelOrderLink.findUniqueOrThrow({
            where: {
              connectionId_merchantRef_externalId: {
                connectionId,
                merchantRef: MERCHANT_REF,
                externalId,
              },
            },
            select: { orderId: true },
          });
        const failedIssue = () =>
          prisma.integrationReconciliationIssue.findFirstOrThrow({
            where: {
              connectionId,
              issueKey: `${CHANNEL_ORDER_MATERIALIZATION_FAILED_ISSUE}:ext-quebra`,
            },
            select: { status: true, severity: true, actual: true },
          });

        await prisma.$transaction((tx) =>
          linkChannelOrders(
            tx,
            connection,
            [
              record('ext-quebra', 'SKU-FANTASMA'),
              record('ext-ok', 'SKU-COMBO'),
            ] as never,
            EXECUTION_REVISION,
          ),
        );

        // O que quebrou nao deixou pedido, item nem comanda: o SAVEPOINT
        // desfez o `order.create` que tinha dado certo antes do item.
        await expect(
          prisma.order.count({ where: { tenantId, originRef: 'ext-quebra' } }),
        ).resolves.toBe(0);
        await expect(linkOf('ext-quebra')).resolves.toEqual({ orderId: null });
        const issue = await failedIssue();
        expect(issue).toMatchObject({
          status: IntegrationReconciliationStatus.OPEN,
          severity: 'CRITICAL',
        });
        expect((issue.actual as Record<string, unknown>).errorCode).toBe(
          'P2003',
        );
        // E o pedido SEGUINTE do mesmo merchant virou venda, com item.
        const ok = await linkOf('ext-ok');
        expect(ok.orderId).not.toBeNull();
        await expect(
          prisma.orderItem.count({ where: { orderId: ok.orderId! } }),
        ).resolves.toBe(1);

        // O produto volta a existir: o mesmo pedido vira venda e a pendencia
        // fecha sozinha.
        await prisma.product.create({
          data: {
            id: fantasma,
            tenantId,
            branchId,
            categoryId: category.id,
            name: 'Fantasma',
            priceCents: 2995,
          },
        });
        await prisma.$transaction((tx) =>
          linkChannelOrders(
            tx,
            connection,
            [record('ext-quebra', 'SKU-FANTASMA')] as never,
            EXECUTION_REVISION,
          ),
        );
        expect((await linkOf('ext-quebra')).orderId).not.toBeNull();
        await expect(failedIssue()).resolves.toMatchObject({
          status: IntegrationReconciliationStatus.RESOLVED,
        });
      },
      30_000,
    );
  });
});

function configService(connectionString: string): ConfigService {
  return {
    getOrThrow: <T>(key: string) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      throw new Error(`Missing test config: ${key}`);
    },
    get: <T>(key: string, fallback?: T) => {
      if (key === 'DATABASE_URL') return connectionString as T;
      if (key === 'NODE_ENV') return 'test' as T;
      return fallback as T;
    },
  } as ConfigService;
}
