import { createHash, randomUUID } from 'node:crypto';
import {
  KitchenTicketStatus,
  OrderChannel,
  OrderStatus,
  ProviderCommandStatus,
  ProviderCommandType,
  type Prisma,
} from '@prisma/client';
import {
  ScriptedSecretResolver,
  ScriptedTransport,
  goldenJson,
  type ScriptEntry,
} from '../../test/provider-harness';
import { AuditLogService } from '../audit/audit.service';
import type { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { StockService } from '../inventory/stock.service';
import { KitchenService } from '../kitchen/kitchen.service';
import { OrderReadyService } from '../kitchen/order-ready.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import {
  addMinutes,
  bandClock,
  configService,
  consumerCancellationRequested,
  createReadyClockTenant,
  purgeReadyClockWorld,
  refusalOf,
  seedOrder,
  seedProviderCommand,
  seedReadyClockWorld,
  type ReadyClockWorld,
  type ReadyWorldPartner,
  type ReadyWorldPerson,
  type SeedLinkInput,
  type SeededLink,
  type SeededOrder,
} from '../testing/ready-clock-world';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { IntegrationProviderWebhookService } from '../webhooks/integration-provider-webhook.service';
import { NinetyNineFoodWebhookService } from '../webhooks/ninetynine-food-webhook.service';
import { IfoodAdapter } from './adapters/ifood.adapter';
import { NinetyNineFoodAdapter } from './adapters/ninetynine-food.adapter';
import { ChannelOrderProgressService } from './channel-order-progress.service';
import { ChannelOrderReviewService } from './channel-order-review.service';
import type { AdapterContext } from './contracts/integration-adapter';
import { InMemoryIfoodOrderReadStore } from './ifood-order-read-ledger';
import {
  drainProviderCommands,
  IntegrationSyncService,
} from './integration-sync.service';

jest.setTimeout(180_000);

/**
 * PRONTO PELO TEMPO: OS CANAIS DEPOIS DO TOQUE, ATE O FIO (onda C4, F e M).
 *
 * O confirmar (`OrderReadyService.confirm`) decide o aviso ao parceiro na
 * MESMA transacao do pronto (`readySignalPlan`), e o resto e de quem ja
 * existia: a varredura da retirada, o "Avisar" manual e o dreno do diario. Os
 * specs do confirmar contam LINHAS no diario; este conta CHAMADAS no fio. O
 * iFood e a 99Food sao os adapters DE VERDADE sobre `ScriptedTransport`
 * (`test/provider-harness`), com o dreno de verdade
 * (`drainProviderCommands`) e o Postgres descartavel. So o fio e o segredo
 * sao roteirizados.
 *
 * Os cenarios da matriz (secao 3 do plano):
 *  - F1 retirada do iFood: o toque nao chama ninguem, a varredura avisa UMA
 *    vez, e nada sai antes do toque;
 *  - F2 salao do iFood (DINE_IN): fora do relogio, o pronto por praca do KDS
 *    e a varredura avisam;
 *  - F4 entrega com entregador do iFood: UM readyToPickup, enfileirado na
 *    transacao do toque;
 *  - F5 a mesma entrega com 4xx e 5xx do parceiro: o botao reenvia de
 *    verdade so depois da recusa definitiva;
 *  - F6 o aceite ainda pendente: MANUAL, nada no fio;
 *  - F7 retirada da 99Food: a varredura chama `/order/ready` uma vez;
 *  - F8/M4 entregador da 99Food: o toque nunca chama `/order/ready`; o
 *    "Avisar a 99Food" chama uma vez;
 *  - F13 o parceiro em RTP por fora: o toque nao avisa e a varredura nao
 *    elege;
 *  - F16 e F19 o cliente pedindo cancelamento: o toque segura (HELD), o
 *    manual recusa, a varredura nao envia, nem com o pronto vindo do KDS;
 *  - F18 PDV externo sem comanda: fora do relogio, "Avisar" permitido;
 *  - M3 cancelar o pedido aceito da 99Food: o motivo do catalogo dela chega
 *    ao fio;
 *  - M7 o webhook assinado da 99Food: assinatura errada recusa sem recibo;
 *    a certa grava o recibo duravel; nenhum dos dois toca pedido, comanda ou
 *    item (o eco do parceiro nunca e o nosso pronto).
 *
 * O eco aplicado (`orderReady` virando `externalStatus` READY no vinculo) e
 * os casos so de tela ficam com a conta de teste ([W]/[H]/[B]): processar o
 * recibo pede o detalhe do pedido da 99Food, e um detalhe inventado aqui
 * provaria o roteiro, nao o sistema.
 */
const IFOOD_SECRET = JSON.stringify({
  clientId: 'PRONTO-CLIENT-PLACEHOLDER',
  clientSecret: 'PRONTO-SECRET-PLACEHOLDER',
});
const NINETYNINE_APP_SECRET = 'PRONTO-APP-SECRET-PLACEHOLDER';
const NINETYNINE_SECRET = JSON.stringify({ appSecret: NINETYNINE_APP_SECRET });

const ninetyNineOk = (data: unknown = {}): ScriptEntry => ({
  status: 200,
  body: { errno: 0, errmsg: 'ok', data },
});

type Wire = {
  ifoodHttp: ScriptedTransport;
  ninetyNineHttp: ScriptedTransport;
  ifood: IfoodAdapter;
  ninetyNine: NinetyNineFoodAdapter;
};

/** Os dois parceiros falsos, cada um com o seu fio (as rotas nao se cruzam). */
function makeWire(
  script: {
    ifood?: Record<string, ScriptEntry[]>;
    ninetyNine?: Record<string, ScriptEntry[]>;
  } = {},
): Wire {
  const ifoodHttp = new ScriptedTransport({
    '/oauth/token': [
      { status: 200, body: goldenJson('ifood', 'token-ok.json') },
    ],
    '/readyToPickup': [{ status: 202 }],
    '/confirm': [{ status: 202 }],
    ...script.ifood,
  });
  const ninetyNineHttp = new ScriptedTransport({
    '/v1/auth/authtoken/get': [
      ninetyNineOk({
        auth_token: 'PRONTO-TOKEN-PLACEHOLDER',
        token_expiration_time: Math.floor(Date.now() / 1000) + 86_400,
      }),
    ],
    '/v1/order/order/ready': [ninetyNineOk()],
    '/v1/order/order/cancel': [ninetyNineOk()],
    ...script.ninetyNine,
  });
  return {
    ifoodHttp,
    ninetyNineHttp,
    ifood: new IfoodAdapter(
      new ScriptedSecretResolver(IFOOD_SECRET),
      ifoodHttp,
      undefined,
      undefined,
      new InMemoryIfoodOrderReadStore(),
    ),
    ninetyNine: new NinetyNineFoodAdapter(
      new ScriptedSecretResolver(NINETYNINE_SECRET),
      ninetyNineHttp,
    ),
  };
}

type ConnectionRow = {
  id: string;
  tenantId: string;
  branchId: string;
  secretRef: string | null;
  config: Prisma.JsonValue;
  executionRevision: number;
  adapterVersion: number;
};

function contextOf(connection: ConnectionRow): AdapterContext {
  const config =
    connection.config &&
    typeof connection.config === 'object' &&
    !Array.isArray(connection.config)
      ? (connection.config as Record<string, unknown>)
      : {};
  return {
    tenantId: connection.tenantId,
    branchId: connection.branchId,
    connectionId: connection.id,
    secretRef: connection.secretRef,
    config,
    executionRevision: connection.executionRevision,
    adapterVersion: connection.adapterVersion,
  };
}

/** Um `order_id` numerico de ate 15 digitos: a 99Food recusa outro formato. */
function numericExternalId(): string {
  return `${Date.now()}${Math.floor(Math.random() * 90 + 10)}`;
}

describe('pronto pelo tempo: os canais depois do toque, ate o fio (banco real)', () => {
  const harness = new TenantIntegrationHarness();
  let prisma: PrismaService;
  let tenantId: string;
  let world: ReadyClockWorld;
  let wire: Wire;
  let kitchen: KitchenService;
  let orderReady: OrderReadyService;
  let review: ChannelOrderReviewService;
  let webhooks: NinetyNineFoodWebhookService;

  const inTenant = <T>(callback: () => T) =>
    harness.runInTenant(tenantId, callback);
  /** As varreduras rodam no escopo de sistema, como o scheduler as roda. */
  const system = <T>(callback: () => T) =>
    harness.tenantContext.runWithSystemScope(
      {
        name: 'test-fixture',
        owner: 'TenantIsolationTestHarness',
        reason: 'Rodar a varredura da retirada como o scheduler a roda',
      },
      callback,
    );

  /** O registro e as conexoes que os servicos de canal consultam. */
  const registry = {
    get: (provider: string) =>
      provider === 'ifood' ? wire.ifood : wire.ninetyNine,
  };
  const connections = {
    context: (connection: ConnectionRow) => contextOf(connection),
    findScoped: (tenant: string, branchId: string, publicId: string) =>
      prisma.integrationConnection.findFirstOrThrow({
        where: { tenantId: tenant, branchId, publicId },
      }),
    assertConnectionSecretScope: () => undefined,
    assertConnectionExecutionPolicy: () => undefined,
  };

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME ?? '';
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error('Disposable test database context is required');
    }
    const config = configService(databaseUrl, {
      NINETYNINE_FOOD_WEBHOOK_ENABLED: 'true',
    });
    prisma = harness.createPrisma(config);
    await prisma.onModuleInit();
    const audit = new AuditLogService(prisma);
    const realtime = {
      emitToBranch: jest.fn(),
      emitToTenant: jest.fn(),
      emitToKitchen: jest.fn(),
      emitToBar: jest.fn(),
      emitToUser: jest.fn(),
      emitToSession: jest.fn(),
    } as unknown as RealtimeService;
    const settings = new SettingsService(prisma, audit, realtime);
    const stock = new StockService(prisma, audit, realtime, settings);
    kitchen = new KitchenService(
      prisma,
      audit,
      realtime,
      stock,
      new DomainEventsService(prisma, config),
    );
    orderReady = new OrderReadyService(prisma, kitchen, audit, realtime);
    review = new ChannelOrderReviewService(
      prisma,
      realtime,
      audit,
      stock,
      { search: jest.fn(() => Promise.resolve([])) } as never,
      connections as never,
      registry as never,
    );
    const sync = new IntegrationSyncService(
      prisma,
      connections as never,
      registry as never,
      {
        resolveMany: () =>
          Promise.resolve([
            { capability: 'integrations.connections.max', enabled: true },
          ]),
      } as never,
      realtime,
    );
    webhooks = new NinetyNineFoodWebhookService(
      config,
      registry as never,
      connections as never,
      sync,
      harness.tenantContext,
      new IntegrationProviderWebhookService(
        prisma,
        config,
        {} as never,
        sync,
        audit,
        harness.tenantContext,
      ),
    );
  });

  beforeEach(async () => {
    wire = makeWire();
    tenantId = await createReadyClockTenant(harness, prisma);
    world = await inTenant(() => seedReadyClockWorld(prisma, tenantId));
  });

  afterEach(async () => {
    await inTenant(async () => {
      // O que o mundo nao limpa sozinho: o recibo do webhook e a pendencia
      // que o dreno abre numa recusa do parceiro.
      await prisma.integrationWebhookReceipt.deleteMany({
        where: { tenantId },
      });
      await prisma.integrationReconciliationIssue.deleteMany({
        where: { tenantId },
      });
      await purgeReadyClockWorld(prisma, tenantId);
    });
  });

  afterAll(async () => {
    if (prisma) await prisma.onModuleDestroy();
  });

  // ---- sementes ------------------------------------------------------------

  /**
   * Um pedido de canal com a comanda da cozinha VIVA ha 45 min: o "deve
   * estar pronta" (40) ja passou e o prazo da loja (60) nao. `clock: false`
   * = comanda fora do relogio (salao do canal).
   */
  function seedLive(input: {
    channel: OrderChannel;
    link: SeedLinkInput;
    clock?: boolean;
  }): Promise<SeededOrder> {
    const now = new Date();
    const startedAt = addMinutes(now, -(world.main.clock.prepMin + 5));
    return seedOrder(prisma, world, {
      channel: input.channel,
      now,
      createdAt: startedAt,
      tickets: [
        {
          station: 'kitchen',
          startedAt,
          clock:
            input.clock === false ? null : bandClock(world.main, startedAt),
          items: [{ product: 'prato' }],
        },
      ],
      link: input.link,
    });
  }

  function linkOf(order: SeededOrder): SeededLink {
    if (!order.link) throw new Error('pedido sem vinculo de canal');
    return order.link;
  }

  // ---- acoes ---------------------------------------------------------------

  /** O toque da Tela de Tudo: confirmar o pronto do pedido inteiro. */
  function confirm(person: ReadyWorldPerson, order: SeededOrder) {
    return orderReady.confirm(
      person.payload,
      person.permissions,
      order.orderId,
      {
        ticketIds:
          order.ticketIds.length > 0 ? [...order.ticketIds] : [randomUUID()],
        intent: 'DUE',
        via: 'card',
      },
    );
  }

  /** O dreno do diario de UMA conexao, com o adapter de verdade no fio falso. */
  async function drain(partner: ReadyWorldPartner) {
    const connectionId =
      partner === 'IFOOD'
        ? world.ifood.connectionId
        : world.ninetyNine.connectionId;
    const connection = await prisma.integrationConnection.findFirstOrThrow({
      where: { id: connectionId, tenantId },
    });
    await drainProviderCommands(
      prisma,
      partner === 'IFOOD' ? wire.ifood : wire.ninetyNine,
      contextOf(connection),
      { id: connection.id, tenantId },
      new Date(),
    );
  }

  /**
   * A varredura da retirada, como o scheduler: com vinculos de outras suites
   * no banco, a eleicao justa pode precisar de mais de uma rodada.
   */
  async function sweepPickup(order: SeededOrder) {
    const progress = new ChannelOrderProgressService(prisma);
    for (let round = 0; round < 5; round += 1) {
      await system(() => progress.notifyReadyForPickupOrders(new Date()));
      const rows = await inTenant(() => readyRows(order));
      if (rows.length > 0) break;
    }
  }

  // ---- leituras ------------------------------------------------------------

  function readyRows(order: SeededOrder) {
    const link = linkOf(order);
    return prisma.providerCommandJournal.findMany({
      where: {
        tenantId,
        connectionId: link.connectionId,
        externalId: link.externalId,
        type: ProviderCommandType.READY_TO_PICKUP,
      },
      orderBy: [{ createdAt: 'asc' }, { sequence: 'asc' }],
      select: {
        status: true,
        requestedBy: true,
        idempotencyKey: true,
        attempts: true,
      },
    });
  }

  /** As chamadas de readyToPickup do iFood para ESTE pedido. */
  function ifoodReadyCalls(order: SeededOrder) {
    const path = `/orders/${encodeURIComponent(linkOf(order).externalId)}/readyToPickup`;
    return wire.ifoodHttp
      .callsTo('/readyToPickup')
      .filter((call) => call.url.includes(path));
  }

  /** As chamadas de `/order/ready` da 99Food para ESTE pedido. */
  function ninetyNineReadyCalls(order: SeededOrder) {
    const externalId = linkOf(order).externalId;
    return wire.ninetyNineHttp
      .callsTo('/v1/order/order/ready')
      .filter((call) => `${call.url} ${call.body ?? ''}`.includes(externalId));
  }

  /** Pedido, comandas e itens com TODAS as colunas (inclusive `updatedAt`). */
  async function photo(orderId: string) {
    const branchId = world.main.branchId;
    const order = await prisma.order.findFirstOrThrow({
      where: { id: orderId, tenantId, branchId },
    });
    const tickets = await prisma.kitchenTicket.findMany({
      where: { orderId, tenantId, branchId },
      orderBy: { id: 'asc' },
    });
    const items = await prisma.orderItem.findMany({
      where: { orderId, tenantId, branchId },
      orderBy: { id: 'asc' },
    });
    return { order, tickets, items };
  }

  // ---- F: iFood ------------------------------------------------------------

  it('F1 retirada do iFood: nada sai antes do toque; o toque nao chama ninguem; a varredura avisa UMA vez', async () => {
    const order = await inTenant(() =>
      seedLive({ channel: OrderChannel.TAKEAWAY, link: { partner: 'IFOOD' } }),
    );

    // Antes do toque, com o "deve estar pronta" vencido: nada.
    await sweepPickup(order);
    await inTenant(() => drain('IFOOD'));
    expect(ifoodReadyCalls(order)).toHaveLength(0);

    const result = await inTenant(() =>
      confirm(world.main.people.cozinha, order),
    );
    expect(result).toMatchObject({
      outcome: 'CONFIRMED',
      orderStatus: OrderStatus.READY,
      channelNotice: 'PARTNER_SWEEP',
    });
    expect(result.tickets.map((ticket) => ticket.readyHow)).toEqual([
      'TIME_CONFIRMED',
    ]);
    // A retirada nao enfileira no toque: quem avisa e a varredura.
    expect(await inTenant(() => readyRows(order))).toEqual([]);
    expect(ifoodReadyCalls(order)).toHaveLength(0);

    await sweepPickup(order);
    await inTenant(() => drain('IFOOD'));
    // Mais uma rodada inteira: o aviso nunca sai duas vezes.
    await sweepPickup(order);
    await inTenant(() => drain('IFOOD'));

    expect(ifoodReadyCalls(order)).toHaveLength(1);
    expect(await inTenant(() => readyRows(order))).toEqual([
      expect.objectContaining({
        status: ProviderCommandStatus.SUCCEEDED,
        requestedBy: 'producao-concluida',
      }),
    ]);
  });

  it('F2 salao do iFood (DINE_IN): fora do relogio; o pronto por praca do KDS e a varredura avisam', async () => {
    const order = await inTenant(() =>
      seedLive({
        channel: OrderChannel.DINE_IN,
        link: { partner: 'IFOOD' },
        clock: false,
      }),
    );

    const refusal = await inTenant(() =>
      refusalOf(confirm(world.main.people.cozinha, order)),
    );
    expect(refusal.status).toBe(409);
    expect(refusal.body).toMatchObject({ code: 'ORDER_READY_OFF_CLOCK' });

    await inTenant(() =>
      kitchen.readyTicket(
        world.main.people.cozinha.payload,
        'kitchen',
        order.ticketIds[0],
        {},
      ),
    );
    await sweepPickup(order);
    await inTenant(() => drain('IFOOD'));

    const { order: row, tickets } = await inTenant(() => photo(order.orderId));
    expect(row.status).toBe(OrderStatus.READY);
    expect(tickets.map((ticket) => ticket.readyHow)).toEqual(['KITCHEN']);
    expect(ifoodReadyCalls(order)).toHaveLength(1);
  });

  it('F4 entrega com entregador do iFood: UM readyToPickup, enfileirado na transacao do toque', async () => {
    const order = await inTenant(() =>
      seedLive({ channel: OrderChannel.DELIVERY, link: { partner: 'IFOOD' } }),
    );

    const result = await inTenant(() =>
      confirm(world.main.people.cozinha, order),
    );
    expect(result).toMatchObject({
      outcome: 'CONFIRMED',
      channelNotice: 'IFOOD_COURIER_QUEUED',
    });
    // A linha ja existe quando o confirmar responde: nasceu no toque.
    expect(await inTenant(() => readyRows(order))).toEqual([
      expect.objectContaining({
        status: ProviderCommandStatus.PENDING,
        requestedBy: 'pronto-confirmado',
      }),
    ]);
    expect(ifoodReadyCalls(order)).toHaveLength(0);

    await inTenant(() => drain('IFOOD'));
    await inTenant(() => drain('IFOOD'));

    expect(ifoodReadyCalls(order)).toHaveLength(1);
    expect(await inTenant(() => readyRows(order))).toEqual([
      expect.objectContaining({ status: ProviderCommandStatus.SUCCEEDED }),
    ]);
  });

  it('F5 recusa definitiva (4xx) do iFood: o "Avisar o iFood" cria a linha nova com outro epoch', async () => {
    wire = makeWire({
      ifood: {
        '/readyToPickup': [
          { status: 400, body: { code: 'BadRequest', message: 'recusado' } },
          { status: 202 },
        ],
      },
    });
    const order = await inTenant(() =>
      seedLive({ channel: OrderChannel.DELIVERY, link: { partner: 'IFOOD' } }),
    );
    await inTenant(() => confirm(world.main.people.cozinha, order));
    await inTenant(() => drain('IFOOD'));
    const refused = await inTenant(() => readyRows(order));
    expect(refused).toEqual([
      expect.objectContaining({ status: ProviderCommandStatus.REJECTED }),
    ]);

    const resend = await inTenant(() =>
      review.notifyReady(world.main.people.cozinha.payload, order.orderId),
    );

    expect(resend).toEqual({ enqueued: true, resent: true });
    const rows = await inTenant(() => readyRows(order));
    expect(rows.map((row) => row.status)).toEqual([
      ProviderCommandStatus.REJECTED,
      ProviderCommandStatus.PENDING,
    ]);
    // Chave nova: o upsert antigo com `update: {}` devolvia a linha recusada
    // e dizia "enfileirado" sem enfileirar nada (0.3 item 3 do plano).
    expect(rows[1].idempotencyKey).not.toBe(rows[0].idempotencyKey);
  });

  it('F5 recusa definitiva (4xx) do iFood: o reenvio chega ao fio', async () => {
    // O dreno segura comando de progresso atras de predecessor do MESMO
    // pedido que nao terminou SUCCEEDED (`drainProviderCommands`, consulta
    // `eligibleProgress`). Se a linha REJECTED do epoch 0 segurar a do epoch
    // 1, o botao "reenvia" so no diario e o parceiro nunca ouve: e o mesmo
    // falso sucesso de antes, um andar abaixo. Este caso prova o fio.
    wire = makeWire({
      ifood: {
        '/readyToPickup': [
          { status: 400, body: { code: 'BadRequest', message: 'recusado' } },
          { status: 202 },
        ],
      },
    });
    const order = await inTenant(() =>
      seedLive({ channel: OrderChannel.DELIVERY, link: { partner: 'IFOOD' } }),
    );
    await inTenant(() => confirm(world.main.people.cozinha, order));
    await inTenant(() => drain('IFOOD'));
    await inTenant(() =>
      review.notifyReady(world.main.people.cozinha.payload, order.orderId),
    );

    await inTenant(() => drain('IFOOD'));

    expect(ifoodReadyCalls(order)).toHaveLength(2);
    expect(
      (await inTenant(() => readyRows(order))).map((row) => row.status),
    ).toEqual([
      ProviderCommandStatus.REJECTED,
      ProviderCommandStatus.SUCCEEDED,
    ]);
  });

  it('F5 falha transitoria (5xx) do iFood: a linha segue na fila e o botao nao duplica', async () => {
    wire = makeWire({ ifood: { '/readyToPickup': [{ status: 503 }] } });
    const order = await inTenant(() =>
      seedLive({ channel: OrderChannel.DELIVERY, link: { partner: 'IFOOD' } }),
    );
    await inTenant(() => confirm(world.main.people.cozinha, order));
    await inTenant(() => drain('IFOOD'));
    expect(await inTenant(() => readyRows(order))).toEqual([
      expect.objectContaining({
        status: ProviderCommandStatus.PENDING,
        attempts: 1,
      }),
    ]);

    const again = await inTenant(() =>
      review.notifyReady(world.main.people.cozinha.payload, order.orderId),
    );

    expect(again).toEqual({ enqueued: true, resent: false });
    expect(await inTenant(() => readyRows(order))).toHaveLength(1);
    expect(ifoodReadyCalls(order)).toHaveLength(1);
  });

  it('F6 o aceite do iFood ainda pendente: o toque fica MANUAL e nada de pronto vai ao fio', async () => {
    const order = await inTenant(() =>
      seedLive({ channel: OrderChannel.DELIVERY, link: { partner: 'IFOOD' } }),
    );
    await inTenant(() =>
      seedProviderCommand(prisma, linkOf(order), {
        type: ProviderCommandType.ACCEPT_ORDER,
        status: ProviderCommandStatus.PENDING,
      }),
    );

    const result = await inTenant(() =>
      confirm(world.main.people.cozinha, order),
    );

    expect(result).toMatchObject({
      outcome: 'CONFIRMED',
      channelNotice: 'MANUAL',
    });
    expect(await inTenant(() => readyRows(order))).toEqual([]);
    await inTenant(() => drain('IFOOD'));
    expect(ifoodReadyCalls(order)).toHaveLength(0);
  });

  it('F13 o parceiro ja em RTP por fora: o toque nao avisa, a varredura nao elege e o fio fica mudo', async () => {
    const order = await inTenant(() =>
      seedLive({
        channel: OrderChannel.TAKEAWAY,
        link: { partner: 'IFOOD', externalStatus: 'RTP' },
      }),
    );

    await sweepPickup(order);
    const result = await inTenant(() =>
      confirm(world.main.people.cozinha, order),
    );
    await sweepPickup(order);
    await inTenant(() => drain('IFOOD'));

    expect(result).toMatchObject({
      outcome: 'CONFIRMED',
      orderStatus: OrderStatus.READY,
      channelNotice: 'NONE',
    });
    expect(result.tickets.map((ticket) => ticket.readyHow)).toEqual([
      'TIME_CONFIRMED',
    ]);
    expect(await inTenant(() => readyRows(order))).toEqual([]);
    expect(ifoodReadyCalls(order)).toHaveLength(0);
  });

  it('F16 cliente pedindo cancelamento: o toque segura (HELD), o manual recusa e a varredura nao envia', async () => {
    const order = await inTenant(() =>
      seedLive({
        channel: OrderChannel.TAKEAWAY,
        link: {
          partner: 'IFOOD',
          logisticsEvents: [
            consumerCancellationRequested(addMinutes(new Date(), -2)),
          ],
        },
      }),
    );

    const result = await inTenant(() =>
      confirm(world.main.people.cozinha, order),
    );
    expect(result).toMatchObject({
      outcome: 'CONFIRMED',
      orderStatus: OrderStatus.READY,
      channelNotice: 'HELD',
    });

    const refusal = await inTenant(() =>
      refusalOf(
        review.notifyReady(world.main.people.cozinha.payload, order.orderId),
      ),
    );
    expect(refusal.status).toBe(409);
    expect(refusal.body).toMatchObject({
      code: 'CHANNEL_READY_CANCEL_PENDING',
    });

    await sweepPickup(order);
    await inTenant(() => drain('IFOOD'));
    expect(await inTenant(() => readyRows(order))).toEqual([]);
    expect(ifoodReadyCalls(order)).toHaveLength(0);
  });

  it('F19 cliente pedindo cancelamento e o pronto vindo do KDS: a varredura nao envia', async () => {
    const order = await inTenant(() =>
      seedLive({
        channel: OrderChannel.TAKEAWAY,
        link: {
          partner: 'IFOOD',
          logisticsEvents: [
            consumerCancellationRequested(addMinutes(new Date(), -2)),
          ],
        },
      }),
    );
    await inTenant(() =>
      kitchen.readyTicket(
        world.main.people.cozinha.payload,
        'kitchen',
        order.ticketIds[0],
        {},
      ),
    );
    expect((await inTenant(() => photo(order.orderId))).order.status).toBe(
      OrderStatus.READY,
    );

    await sweepPickup(order);
    await inTenant(() => drain('IFOOD'));

    expect(await inTenant(() => readyRows(order))).toEqual([]);
    expect(ifoodReadyCalls(order)).toHaveLength(0);
  });

  it('F18 PDV externo sem comanda: fora do relogio, o toque nao grava nada e o "Avisar" vai ao fio', async () => {
    await inTenant(() =>
      prisma.integrationAuthorityPolicy.updateMany({
        where: { tenantId, connectionId: world.ifood.connectionId },
        data: { ownsKitchenTickets: false },
      }),
    );
    const order = await inTenant(() =>
      seedOrder(prisma, world, {
        channel: OrderChannel.TAKEAWAY,
        status: OrderStatus.SENT,
        items: [{ product: 'prato' }],
        link: { partner: 'IFOOD' },
      }),
    );
    expect(order.ticketIds).toEqual([]);
    const before = await inTenant(() => photo(order.orderId));

    const result = await inTenant(() =>
      confirm(world.main.people.cozinha, order),
    );
    expect(result).toMatchObject({
      outcome: 'ALREADY_READY',
      orderStatus: OrderStatus.SENT,
      channelNotice: 'NONE',
    });
    expect(await inTenant(() => photo(order.orderId))).toEqual(before);

    const notice = await inTenant(() =>
      review.notifyReady(world.main.people.cozinha.payload, order.orderId),
    );
    expect(notice).toEqual({ enqueued: true, resent: false });
    await inTenant(() => drain('IFOOD'));
    expect(ifoodReadyCalls(order)).toHaveLength(1);
  });

  // ---- F/M: 99Food ---------------------------------------------------------

  it('F8/M4 entregador da 99Food: o toque nunca chama /order/ready; o "Avisar a 99Food" chama uma vez', async () => {
    const order = await inTenant(() =>
      seedLive({
        channel: OrderChannel.DELIVERY,
        link: { partner: 'NINETYNINE_FOOD', externalId: numericExternalId() },
      }),
    );

    const result = await inTenant(() =>
      confirm(world.main.people.cozinha, order),
    );
    expect(result).toMatchObject({
      outcome: 'CONFIRMED',
      orderStatus: OrderStatus.READY,
      channelNotice: 'MANUAL',
    });
    expect(await inTenant(() => readyRows(order))).toEqual([]);
    await inTenant(() => drain('NINETYNINE_FOOD'));
    expect(ninetyNineReadyCalls(order)).toHaveLength(0);

    const notice = await inTenant(() =>
      review.notifyReady(world.main.people.cozinha.payload, order.orderId),
    );
    expect(notice).toEqual({ enqueued: true, resent: false });
    await inTenant(() => drain('NINETYNINE_FOOD'));
    await inTenant(() => drain('NINETYNINE_FOOD'));

    expect(ninetyNineReadyCalls(order)).toHaveLength(1);
    expect(await inTenant(() => readyRows(order))).toEqual([
      expect.objectContaining({ status: ProviderCommandStatus.SUCCEEDED }),
    ]);
    // Nenhuma chamada da 99Food passou pelo fio do iFood.
    expect(wire.ifoodHttp.calls).toHaveLength(0);
  });

  it('F7 retirada da 99Food: o toque deixa para a varredura, que chama /order/ready uma vez', async () => {
    const order = await inTenant(() =>
      seedLive({
        channel: OrderChannel.TAKEAWAY,
        link: { partner: 'NINETYNINE_FOOD', externalId: numericExternalId() },
      }),
    );

    const result = await inTenant(() =>
      confirm(world.main.people.cozinha, order),
    );
    expect(result).toMatchObject({
      outcome: 'CONFIRMED',
      orderStatus: OrderStatus.READY,
      channelNotice: 'PARTNER_SWEEP',
    });
    expect(await inTenant(() => readyRows(order))).toEqual([]);

    await sweepPickup(order);
    await inTenant(() => drain('NINETYNINE_FOOD'));
    await sweepPickup(order);
    await inTenant(() => drain('NINETYNINE_FOOD'));

    expect(ninetyNineReadyCalls(order)).toHaveLength(1);
    expect(await inTenant(() => readyRows(order))).toEqual([
      expect.objectContaining({
        status: ProviderCommandStatus.SUCCEEDED,
        requestedBy: 'producao-concluida',
      }),
    ]);
    expect(wire.ifoodHttp.calls).toHaveLength(0);
  });

  it('M3 cancelar o pedido aceito da 99Food: o motivo do catalogo dela chega ao fio', async () => {
    const order = await inTenant(() =>
      seedLive({
        channel: OrderChannel.DELIVERY,
        link: { partner: 'NINETYNINE_FOOD', externalId: numericExternalId() },
      }),
    );

    await inTenant(() =>
      review.cancelAccepted(world.main.people.gerente.payload, order.orderId, {
        reason: 'Loja sem condicao de preparar agora',
        cancellationCode: '1030',
      }),
    );
    const link = linkOf(order);
    const rows = await inTenant(() =>
      prisma.providerCommandJournal.findMany({
        where: {
          tenantId,
          connectionId: link.connectionId,
          externalId: link.externalId,
          type: ProviderCommandType.REQUEST_CANCELLATION,
        },
        select: { status: true },
      }),
    );
    expect(rows).toEqual([{ status: ProviderCommandStatus.PENDING }]);
    const { order: row, tickets } = await inTenant(() => photo(order.orderId));
    expect(row.status).toBe(OrderStatus.CANCELLED);
    expect(tickets.map((ticket) => ticket.status)).toEqual([
      KitchenTicketStatus.CANCELLED,
    ]);

    await inTenant(() => drain('NINETYNINE_FOOD'));

    const calls = wire.ninetyNineHttp
      .callsTo('/v1/order/order/cancel')
      .filter((call) => (call.body ?? '').includes(link.externalId));
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toContain('"reason_id":1030');
    expect(
      await inTenant(() =>
        prisma.providerCommandJournal.findMany({
          where: {
            tenantId,
            connectionId: link.connectionId,
            externalId: link.externalId,
            type: ProviderCommandType.REQUEST_CANCELLATION,
          },
          select: { status: true },
        }),
      ),
    ).toEqual([{ status: ProviderCommandStatus.SUCCEEDED }]);
    expect(ninetyNineReadyCalls(order)).toHaveLength(0);
  });

  it('M7 webhook da 99Food: assinatura errada recusa sem recibo; a certa grava o recibo; nenhum dos dois toca o pedido', async () => {
    const externalId = numericExternalId();
    const order = await inTenant(() =>
      seedLive({
        channel: OrderChannel.TAKEAWAY,
        link: { partner: 'NINETYNINE_FOOD', externalId },
      }),
    );
    const before = await inTenant(() => photo(order.orderId));
    const rawBody = Buffer.from(
      `{"app_id":990001,"app_shop_id":"${world.ninetyNine.merchantRef}","timestamp":${Math.floor(
        Date.now() / 1000,
      )},"type":"orderReady","data":{"order_id":${externalId}}}`,
      'utf8',
    );
    const signature = createHash('md5')
      .update(rawBody)
      .update(NINETYNINE_APP_SECRET, 'utf8')
      .digest('hex');
    const receipts = () =>
      inTenant(() =>
        prisma.integrationWebhookReceipt.findMany({
          where: { tenantId, connectionId: world.ninetyNine.connectionId },
          select: { status: true, source: true, providerEventId: true },
        }),
      );

    const refused = await refusalOf(
      webhooks.receive({ signature: '0'.repeat(32), headers: {}, rawBody }),
    );
    expect(refused.status).toBe(401);
    expect(await receipts()).toEqual([]);

    const ack = await webhooks.receive({ signature, headers: {}, rawBody });
    const replay = await webhooks.receive({ signature, headers: {}, rawBody });

    expect(ack).toEqual({ errno: 0, errmsg: 'ok' });
    expect(replay).toEqual({ errno: 0, errmsg: 'ok' });
    // Um recibo so: a reentrega do mesmo corpo colide na chave do evento.
    const stored = await receipts();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      status: 'PROCESSING',
      source: 'PARTNER',
    });
    expect(stored[0].providerEventId).toMatch(
      new RegExp(`^orderReady:${externalId}:`),
    );
    // O pronto do parceiro nunca e o nosso: pedido, comanda e itens intactos.
    expect(await inTenant(() => photo(order.orderId))).toEqual(before);
  });
});
