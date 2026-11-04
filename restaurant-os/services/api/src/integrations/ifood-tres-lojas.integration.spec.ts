import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  IntegrationAuthorityMode,
  IntegrationConnectionStatus,
  IntegrationEntityType,
  IntegrationMode,
  IntegrationSyncRunStatus,
  OrderOrigin,
  OrderStatus,
  ProviderCommandStatus,
  ProviderCommandType,
  StationType,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { AdapterRegistryService } from './adapter-registry.service';
import { IfoodAdapter } from './adapters/ifood.adapter';
import { ChannelAvailabilityService } from './channel-availability.service';
import { ChannelOrderReviewService } from './channel-order-review.service';
import type {
  AdapterContext,
  HttpRequest,
  HttpResponse,
  IntegrationHttpTransport,
} from './contracts/integration-adapter';
import { InMemoryIfoodOrderReadStore } from './ifood-order-read-ledger';
import { IntegrationProductLinksService } from './integration-product-links.service';
import { IntegrationSyncService } from './integration-sync.service';
import {
  goldenJson,
  ScriptedSecretResolver,
} from '../../test/provider-harness';

/**
 * TRES LOJAS DO IFOOD NA MESMA FILIAL, UMA POR MARCA, contra o Postgres real.
 *
 * O piloto (`ifood-polling-pilot.integration.spec`) prova o caminho inteiro de
 * UMA loja. Aqui o que esta em prova e o que so existe com mais de uma:
 * - cada loja le a propria fila e o pedido nasce na marca dela;
 * - evento repetido nao duplica pedido;
 * - loja com erro ou travada nao segura as outras;
 * - aceitar o pedido de uma marca so fala com a loja dela;
 * - "Todas as marcas" enxerga as tres;
 * - produto sem estoque pausa nas tres.
 *
 * O fio e dublado por um iFood de mentira que entende `x-polling-merchants`,
 * porque o transporte roteirizado do harness responde por URL e as tres lojas
 * batem na MESMA URL. Os outros dubles sao os mesmos do piloto.
 */
/** O adapter manda a confirmacao como JSON em texto, igual ao fio de verdade. */
function ackedIds(body: unknown): string[] {
  return (JSON.parse(String(body)) as Array<{ id: string }>).map(
    (entry) => entry.id,
  );
}

class FakeIfood implements IntegrationHttpTransport {
  readonly calls: HttpRequest[] = [];
  private readonly queues = new Map<string, Array<Record<string, unknown>>>();
  private readonly details = new Map<string, unknown>();
  /** Reentrega o que ja foi confirmado, como um evento atrasado do parceiro. */
  redeliver = false;
  readonly failing = new Set<string>();
  /** Pedidos cujo detalhe responde 503, com o polling de pe. */
  readonly detailFailing = new Set<string>();
  /** A proxima leitura desta loja responde 401, como token recusado. */
  readonly unauthorizedOnce = new Set<string>();
  private readonly hung = new Map<string, () => void>();
  private readonly reachedHang = new Map<string, () => void>();

  place(merchant: string, orderId: string, detail: unknown) {
    const queue = this.queues.get(merchant) ?? [];
    queue.push({
      id: `evt-${orderId}`,
      code: 'PLC',
      fullCode: 'PLACED',
      orderId,
      merchantId: merchant,
      createdAt: new Date().toISOString(),
    });
    this.queues.set(merchant, queue);
    this.details.set(orderId, detail);
  }

  /** Evento de um pedido que ja existe, como o cancelamento do cliente. */
  statusEvent(
    merchant: string,
    orderId: string,
    code: string,
    fullCode: string,
  ) {
    const queue = this.queues.get(merchant) ?? [];
    queue.push({
      id: `evt-${code}-${orderId}`,
      code,
      fullCode,
      orderId,
      merchantId: merchant,
      createdAt: new Date().toISOString(),
    });
    this.queues.set(merchant, queue);
  }

  /** A proxima leitura desta loja fica presa ate `release`. */
  hang(merchant: string) {
    let reached!: () => void;
    const started = new Promise<void>((resolve) => {
      reached = resolve;
    });
    this.reachedHang.set(merchant, reached);
    this.hung.set(merchant, () => undefined);
    return started;
  }

  release(merchant: string) {
    const release = this.hung.get(merchant);
    this.hung.delete(merchant);
    release?.();
  }

  polls(merchant: string) {
    return this.calls.filter(
      (call) =>
        call.url.includes('events:polling') &&
        call.headers?.['x-polling-merchants'] === merchant,
    );
  }

  callsTo(fragment: string) {
    return this.calls.filter((call) => call.url.includes(fragment));
  }

  async request(input: HttpRequest): Promise<HttpResponse> {
    this.calls.push(input);
    const { url } = input;
    if (url.includes('/oauth/token'))
      return this.reply(200, goldenJson('ifood', 'token-ok.json'));
    if (url.includes('events:polling')) {
      const merchant = input.headers?.['x-polling-merchants'] ?? '';
      if (this.hung.has(merchant)) {
        await new Promise<void>((resolve) => {
          this.hung.set(merchant, resolve);
          this.reachedHang.get(merchant)?.();
        });
      }
      if (this.failing.has(merchant)) return this.reply(500);
      if (this.unauthorizedOnce.delete(merchant)) return this.reply(401);
      const queue = this.queues.get(merchant) ?? [];
      return queue.length ? this.reply(200, queue) : this.reply(204);
    }
    if (url.includes('events/acknowledgment')) {
      const acked = new Set(ackedIds(input.body));
      if (!this.redeliver) {
        for (const [merchant, queue] of this.queues) {
          this.queues.set(
            merchant,
            queue.filter((event) => !acked.has(event.id as string)),
          );
        }
      }
      return this.reply(202);
    }
    if (input.method === 'POST' && url.includes('/order/v1.0/orders/'))
      return this.reply(202);
    const orderId = url.split('/order/v1.0/orders/')[1];
    if (orderId && this.detailFailing.has(orderId)) return this.reply(503);
    if (orderId && this.details.has(orderId))
      return this.reply(200, this.details.get(orderId));
    throw new Error(`Chamada fora do roteiro: ${input.method} ${url}`);
  }

  private reply(status: number, body?: unknown): HttpResponse {
    return { status, headers: {}, body };
  }
}

describe('tres lojas do iFood na mesma filial (banco real)', () => {
  const IFOOD_CREDENTIALS = JSON.stringify({
    clientId: 'IFOOD-CLIENT-ID-PLACEHOLDER',
    clientSecret: 'IFOOD-CLIENT-SECRET-PLACEHOLDER',
  });
  const SECRET_REF = 'secret://ifood/tres-lojas-placeholder';
  const REASON = 'Cardapio do iFood conferido com o dono da loja.';

  const fixture = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  type Store = {
    key: 'principal' | 'helena' | 'vitorio';
    merchant: string;
    orderRef: string;
    connectionId: string;
    publicId: string;
    brandId: string | null;
  };

  let prisma: PrismaService;
  let tenantId: string;
  let branchId: string;
  let userId: string;
  let comboId: string;
  let refriId: string;
  let stores: Store[];

  const user = (): JwtPayload => ({
    sub: userId,
    tenantId,
    branchId,
    email: 'op@test.local',
  });
  const store = (key: Store['key']) =>
    stores.find((item) => item.key === key) as Store;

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
    userId = randomUUID();
    comboId = randomUUID();
    refriId = randomUUID();
    const helenaId = randomUUID();
    const vitorioId = randomUUID();
    const kitchenStationId = randomUUID();
    const suffix = randomUUID();
    stores = [
      { key: 'principal', brandId: null },
      { key: 'helena', brandId: helenaId },
      { key: 'vitorio', brandId: vitorioId },
    ].map((row) => ({
      ...(row as Pick<Store, 'key' | 'brandId'>),
      merchant: `MERCHANT-${row.key}-${suffix}`,
      orderRef: `order-${row.key}-${suffix}`,
      connectionId: randomUUID(),
      publicId: randomUUID(),
    }));

    await fixture.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Tres lojas no iFood',
        slug: `tres-lojas-${suffix}`,
      },
    });
    await tenantFixture.runInTenant(async () => {
      await prisma.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Principal',
          slug: `principal-${suffix}`,
        },
      });
      await prisma.user.create({
        data: {
          id: userId,
          tenantId,
          branchId,
          email: `op-${suffix}@test.local`,
          name: 'Operador',
          passwordHash: 'x',
        },
      });
      await prisma.kitchenStation.create({
        data: {
          id: kitchenStationId,
          tenantId,
          branchId,
          name: 'Cozinha',
          type: StationType.KITCHEN,
        },
      });
      const category = await prisma.category.create({
        data: { tenantId, branchId, name: 'Geral', sortOrder: 1 },
      });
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
            kitchenStationId,
          },
        ],
      });
      await prisma.brand.createMany({
        data: [
          { id: helenaId, tenantId, branchId, name: 'Sabor que Vicia' },
          { id: vitorioId, tenantId, branchId, name: 'Dom Vitorio' },
        ],
      });
      await prisma.categoryBrand.createMany({
        data: [helenaId, vitorioId].map((brandId) => ({
          tenantId,
          branchId,
          brandId,
          categoryId: category.id,
        })),
      });
      for (const item of stores) {
        await prisma.integrationConnection.create({
          data: {
            id: item.connectionId,
            brandId: item.brandId,
            publicId: item.publicId,
            tenantId,
            branchId,
            provider: 'ifood',
            adapterVersion: 1,
            // O mesmo nome nas tres de proposito: e o caso que confunde.
            displayName: 'iFood Sorocaba',
            mode: IntegrationMode.READ_ONLY,
            status: IntegrationConnectionStatus.ACTIVE,
            executionRevision: 1,
            externalAccountRef: item.merchant,
            secretRef: SECRET_REF,
            config: { merchantId: item.merchant },
          },
        });
        await prisma.integrationAuthorityPolicy.create({
          data: {
            tenantId,
            branchId,
            connectionId: item.connectionId,
            entityType: IntegrationEntityType.ORDER,
            authorityMode: IntegrationAuthorityMode.RESTAURANT_OS_SOR,
            ownsOrderLifecycle: true,
            ownsStockEffects: true,
            ownsKitchenTickets: true,
            reason: 'tres lojas no ambiente de teste',
          },
        });
      }
    });
  });

  // O banco e da suite inteira: execucao que sobrou seria pega pelo agendador de
  // outro spec quando a espera de 30 s vencesse.
  afterEach(async () => {
    await tenantFixture.runInTenant(() =>
      prisma.integrationSyncRun.updateMany({
        where: {
          tenantId,
          status: {
            in: [
              IntegrationSyncRunStatus.PENDING,
              IntegrationSyncRunStatus.RUNNING,
            ],
          },
        },
        data: {
          status: IntegrationSyncRunStatus.FAILED,
          finishedAt: new Date(),
          leaseToken: null,
          leaseUntil: null,
        },
      }),
    );
  });

  function orderDetail(item: Store) {
    const detail = goldenJson<Record<string, unknown>>(
      'ifood',
      'order-detail.json',
    );
    return {
      ...detail,
      id: item.orderRef,
      merchant: { id: item.merchant },
      delivery: {
        deliveredBy: 'MERCHANT',
        deliveryAddress: {
          formattedAddress: 'Av. Central, 1000',
          neighborhood: 'Jardim',
          coordinates: { latitude: -23.561, longitude: -46.655 },
        },
      },
    };
  }

  function build() {
    const ifood = new FakeIfood();
    const adapter = new IfoodAdapter(
      new ScriptedSecretResolver(IFOOD_CREDENTIALS),
      ifood,
      undefined,
      undefined,
      new InMemoryIfoodOrderReadStore(),
    );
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
    const realtime = { emitToBranch: jest.fn() };
    const sync = new IntegrationSyncService(
      prisma,
      connections as never,
      new AdapterRegistryService([adapter]),
      {
        resolveMany: jest
          .fn()
          .mockResolvedValue([
            { capability: 'integrations.connections.max', enabled: true },
          ]),
      } as never,
      realtime as never,
    );
    // A varredura e cross-tenant e o banco e da suite inteira: o escoamento aqui
    // e chamado a mao, loja por loja, como no piloto.
    jest
      .spyOn(sync, 'drainDueConnections')
      .mockResolvedValue({ drained: 0, connections: 0 });
    const review = new ChannelOrderReviewService(
      prisma,
      realtime as never,
      new AuditLogService(prisma),
      {
        consumeOrderItemsAtTiming: jest.fn(() => Promise.resolve([])),
      } as never,
      { search: jest.fn(() => Promise.resolve([])) } as never,
    );
    const productLinks = new IntegrationProductLinksService(
      prisma,
      connections as never,
    );
    return { ifood, sync, review, productLinks, adapter };
  }

  function scheduler<T>(callback: () => Promise<T>) {
    return fixture.tenantContext.runWithSystemScope(
      {
        name: 'background-job-execution',
        owner: 'BackgroundJobProcessor.process',
        subject: 'integration.sync',
        reason: 'Executar o scheduler global de sincronizacao com tres lojas',
      },
      callback,
    );
  }

  /** O mesmo produto nas tres lojas: e o que o cardapio compartilhado produz. */
  async function linkAll(pilot: ReturnType<typeof build>) {
    for (const item of stores) {
      await pilot.productLinks.save(user(), item.publicId, {
        links: [
          {
            productId: comboId,
            partnerName: 'Combo',
            partnerCode: 'SKU-COMBO',
          },
        ],
        reason: REASON,
      });
    }
  }

  async function poll(
    pilot: ReturnType<typeof build>,
    item: Store,
    { soon = false }: { soon?: boolean } = {},
  ) {
    const run = await pilot.sync.start({
      tenantId,
      branchId,
      publicId: item.publicId,
      stream: 'orders',
      trigger: 'tres-lojas',
    });
    // A espera de 30 s entre leituras tem prova propria; aqui nao se dorme.
    if (soon) {
      await prisma.integrationSyncRun.update({
        where: { id: run.id },
        data: { availableAt: new Date() },
      });
    }
    return run;
  }

  function ordersByRef() {
    return prisma.order
      .findMany({
        where: { tenantId, branchId, origin: OrderOrigin.IFOOD },
        select: { id: true, originRef: true, brandId: true, status: true },
      })
      .then(
        (rows) =>
          new Map(rows.map((row) => [row.originRef as string, row] as const)),
      );
  }

  ti(
    'cada loja le so a propria fila, o pedido nasce na marca dela e Todas as marcas enxerga as tres',
    async () => {
      const pilot = build();
      await linkAll(pilot);
      // O agendador e global e o banco e da suite: o que outro arquivo deixou
      // em aberto sai antes, para nao entrar nas contagens do fio.
      await scheduler(() => pilot.sync.processPending(10));
      pilot.ifood.calls.length = 0;
      for (const item of stores) {
        pilot.ifood.place(item.merchant, item.orderRef, orderDetail(item));
        await poll(pilot, item);
      }

      const runs = (
        await scheduler(() => pilot.sync.processPending(10))
      ).filter((run) => run.tenantId === tenantId);
      expect(runs).toHaveLength(3);
      expect(runs.map((run) => run.status)).toEqual([
        IntegrationSyncRunStatus.SUCCEEDED,
        IntegrationSyncRunStatus.SUCCEEDED,
        IntegrationSyncRunStatus.SUCCEEDED,
      ]);

      // Uma leitura por loja, cada uma so com o proprio merchant.
      for (const item of stores) {
        expect(pilot.ifood.polls(item.merchant)).toHaveLength(1);
      }
      expect(pilot.ifood.callsTo('events:polling')).toHaveLength(3);
      // Token proprio por conexao: 401 de uma nao renova o das outras.
      expect(pilot.ifood.callsTo('/oauth/token')).toHaveLength(3);
      // Cada loja confirma so o proprio evento.
      const acks = pilot.ifood
        .callsTo('events/acknowledgment')
        .map((call) => ackedIds(call.body));
      expect(acks).toHaveLength(3);
      for (const item of stores) {
        expect(acks).toContainEqual([`evt-${item.orderRef}`]);
      }

      const orders = await ordersByRef();
      expect(orders.size).toBe(3);
      for (const item of stores) {
        expect(orders.get(item.orderRef)?.brandId).toBe(item.brandId);
        expect(orders.get(item.orderRef)?.status).toBe(OrderStatus.DRAFT);
      }

      // O vinculo do pedido aponta para a loja que o recebeu.
      const links = await prisma.channelOrderLink.findMany({
        where: { tenantId, branchId },
        select: { connectionId: true, externalId: true, merchantRef: true },
      });
      for (const item of stores) {
        expect(links).toContainEqual({
          connectionId: item.connectionId,
          externalId: item.orderRef,
          merchantRef: item.merchant,
        });
      }

      const awaiting = await pilot.review.listAwaiting(user());
      expect(awaiting.map((row) => row.brandId ?? null).sort()).toEqual(
        stores.map((item) => item.brandId).sort(),
      );
    },
  );

  ti('evento repetido nao duplica pedido em nenhuma loja', async () => {
    const pilot = build();
    await linkAll(pilot);
    pilot.ifood.redeliver = true;
    for (const item of stores) {
      pilot.ifood.place(item.merchant, item.orderRef, orderDetail(item));
      await poll(pilot, item);
    }
    await scheduler(() => pilot.sync.processPending(10));
    expect((await ordersByRef()).size).toBe(3);

    for (const item of stores) await poll(pilot, item, { soon: true });
    await scheduler(() => pilot.sync.processPending(10));

    // Contando linhas: o mapa por `originRef` esconderia justamente a duplicata.
    expect(
      await prisma.order.count({
        where: { tenantId, branchId, origin: OrderOrigin.IFOOD },
      }),
    ).toBe(3);
    const orders = await ordersByRef();
    expect(
      await prisma.channelOrderLink.count({ where: { tenantId, branchId } }),
    ).toBe(3);
    for (const item of stores) {
      expect(orders.get(item.orderRef)?.brandId).toBe(item.brandId);
    }
  });

  ti(
    'loja com erro nao atrapalha as outras e, quando volta, o pedido dela chega na marca certa',
    async () => {
      const pilot = build();
      await linkAll(pilot);
      const helena = store('helena');
      pilot.ifood.failing.add(helena.merchant);
      for (const item of stores) {
        pilot.ifood.place(item.merchant, item.orderRef, orderDetail(item));
        await poll(pilot, item);
      }

      await scheduler(() => pilot.sync.processPending(10));

      let orders = await ordersByRef();
      expect(orders.has(helena.orderRef)).toBe(false);
      expect(orders.get(store('principal').orderRef)?.brandId).toBeNull();
      expect(orders.get(store('vitorio').orderRef)?.brandId).toBe(
        store('vitorio').brandId,
      );
      const rows = await prisma.integrationConnection.findMany({
        where: { tenantId, branchId },
        select: { id: true, status: true, lastErrorCode: true },
      });
      const statusOf = (item: Store) =>
        rows.find((row) => row.id === item.connectionId);
      expect(statusOf(helena)?.lastErrorCode).toBe('IFOOD_EVENT_POLL_FAILED');
      for (const item of [store('principal'), store('vitorio')]) {
        expect(statusOf(item)).toMatchObject({
          status: IntegrationConnectionStatus.ACTIVE,
          lastErrorCode: null,
        });
      }

      pilot.ifood.failing.delete(helena.merchant);
      await prisma.integrationSyncRun.updateMany({
        where: {
          tenantId,
          connectionId: helena.connectionId,
          status: IntegrationSyncRunStatus.PENDING,
        },
        data: { availableAt: new Date() },
      });
      await scheduler(() => pilot.sync.processPending(10));

      orders = await ordersByRef();
      expect(orders.get(helena.orderRef)?.brandId).toBe(helena.brandId);
    },
  );

  ti(
    'loja travada nao segura as outras: o ciclo seguinte le o resto enquanto ela nao responde',
    async () => {
      const pilot = build();
      await linkAll(pilot);
      const helena = store('helena');
      const others = [store('principal'), store('vitorio')];
      const reachedHang = pilot.ifood.hang(helena.merchant);

      // A travada e a mais antiga da fila: e a primeira a ser pega.
      pilot.ifood.place(helena.merchant, helena.orderRef, orderDetail(helena));
      await poll(pilot, helena);
      await new Promise((resolve) => setTimeout(resolve, 5));
      for (const item of others) {
        pilot.ifood.place(item.merchant, item.orderRef, orderDetail(item));
        await poll(pilot, item);
      }

      let stuckDone = false;
      const stuckCycle = scheduler(() => pilot.sync.processPending(1)).then(
        (result) => {
          stuckDone = true;
          return result;
        },
      );
      await reachedHang;

      // Uma segunda vaga do worker, como em producao.
      const freeCycle = await scheduler(() => pilot.sync.processPending(10));

      expect(freeCycle).toHaveLength(2);
      expect(stuckDone).toBe(false);
      let orders = await ordersByRef();
      expect(orders.has(helena.orderRef)).toBe(false);
      for (const item of others) {
        expect(orders.get(item.orderRef)?.brandId).toBe(item.brandId);
      }

      pilot.ifood.release(helena.merchant);
      const [stuck] = await stuckCycle;
      expect(stuck.status).toBe(IntegrationSyncRunStatus.SUCCEEDED);
      orders = await ordersByRef();
      expect(orders.get(helena.orderRef)?.brandId).toBe(helena.brandId);
    },
  );

  ti('aceitar o pedido de uma marca so fala com a loja dela', async () => {
    const pilot = build();
    await linkAll(pilot);
    for (const item of stores) {
      pilot.ifood.place(item.merchant, item.orderRef, orderDetail(item));
      await poll(pilot, item);
    }
    await scheduler(() => pilot.sync.processPending(10));

    const vitorio = store('vitorio');
    const orderId = (await ordersByRef()).get(vitorio.orderRef)?.id as string;
    await pilot.review.accept(user(), orderId);
    for (const item of stores) {
      await scheduler(() =>
        pilot.sync.drainConnectionNow(item.connectionId, tenantId),
      );
    }

    const confirms = pilot.ifood.callsTo('/confirm');
    expect(confirms).toHaveLength(1);
    expect(confirms[0].url).toContain(`/orders/${vitorio.orderRef}/confirm`);

    const commands = await prisma.providerCommandJournal.findMany({
      where: { tenantId, branchId, type: ProviderCommandType.ACCEPT_ORDER },
      select: {
        connectionId: true,
        merchantRef: true,
        status: true,
      },
    });
    expect(commands).toEqual([
      {
        connectionId: vitorio.connectionId,
        merchantRef: vitorio.merchant,
        status: ProviderCommandStatus.SUCCEEDED,
      },
    ]);

    const orders = await ordersByRef();
    expect(orders.get(vitorio.orderRef)?.status).not.toBe(OrderStatus.DRAFT);
    expect(orders.get(store('helena').orderRef)?.status).toBe(
      OrderStatus.DRAFT,
    );
    expect(orders.get(store('principal').orderRef)?.status).toBe(
      OrderStatus.DRAFT,
    );
  });

  ti(
    'pedido que falha na leitura nao leva o outro, marca a conexao e entra quando o iFood volta',
    async () => {
      const pilot = build();
      await linkAll(pilot);
      const helena = store('helena');
      const failing = { ...helena, orderRef: `${helena.orderRef}-falha` };
      pilot.ifood.place(
        helena.merchant,
        failing.orderRef,
        orderDetail(failing),
      );
      pilot.ifood.place(helena.merchant, helena.orderRef, orderDetail(helena));
      pilot.ifood.detailFailing.add(failing.orderRef);
      await poll(pilot, helena);

      await scheduler(() => pilot.sync.processPending(10));

      let orders = await ordersByRef();
      expect(orders.get(helena.orderRef)?.brandId).toBe(helena.brandId);
      expect(orders.has(failing.orderRef)).toBe(false);
      const acks = pilot.ifood
        .callsTo('events/acknowledgment')
        .map((call) => ackedIds(call.body));
      expect(acks).toEqual([[`evt-${helena.orderRef}`]]);
      const connection = () =>
        prisma.integrationConnection.findFirstOrThrow({
          where: { tenantId, id: helena.connectionId },
          select: { status: true, lastErrorCode: true },
        });
      expect(await connection()).toEqual({
        status: IntegrationConnectionStatus.DEGRADED,
        lastErrorCode: 'IFOOD_ORDER_FETCH_FAILED',
      });

      // Voltou: passada a espera da releitura, o pedido entra na marca certa e a
      // conexao fica saudavel de novo.
      pilot.ifood.detailFailing.delete(failing.orderRef);
      await pilot.adapter.orderReads.clearMiss(
        helena.connectionId,
        failing.orderRef,
      );
      await poll(pilot, helena, { soon: true });
      await scheduler(() => pilot.sync.processPending(10));

      orders = await ordersByRef();
      expect(orders.get(failing.orderRef)?.brandId).toBe(helena.brandId);
      expect(await connection()).toEqual({
        status: IntegrationConnectionStatus.ACTIVE,
        lastErrorCode: null,
      });
    },
  );

  ti('cancelamento que chega em uma loja so mexe no pedido dela', async () => {
    const pilot = build();
    await linkAll(pilot);
    for (const item of stores) {
      pilot.ifood.place(item.merchant, item.orderRef, orderDetail(item));
      await poll(pilot, item);
    }
    await scheduler(() => pilot.sync.processPending(10));

    const helena = store('helena');
    pilot.ifood.statusEvent(
      helena.merchant,
      helena.orderRef,
      'CAN',
      'CANCELLED',
    );
    for (const item of stores) await poll(pilot, item, { soon: true });
    await scheduler(() => pilot.sync.processPending(10));

    const links = await prisma.channelOrderLink.findMany({
      where: { tenantId, branchId },
      select: { connectionId: true, externalStatus: true },
    });
    const statusOf = (item: Store) =>
      links.find((link) => link.connectionId === item.connectionId)
        ?.externalStatus;
    expect(statusOf(helena)).toBe('CANCELLED');
    expect(statusOf(store('principal'))).not.toBe('CANCELLED');
    expect(statusOf(store('vitorio'))).not.toBe('CANCELLED');

    const orders = await ordersByRef();
    expect(orders.get(helena.orderRef)?.status).toBe(OrderStatus.CANCELLED);
    expect(orders.get(store('principal').orderRef)?.status).toBe(
      OrderStatus.DRAFT,
    );
    expect(orders.get(store('vitorio').orderRef)?.status).toBe(
      OrderStatus.DRAFT,
    );
  });

  ti(
    '401 em uma loja nao derruba o token das outras e o pedido dela ainda chega',
    async () => {
      const pilot = build();
      await linkAll(pilot);
      const helena = store('helena');
      const others = stores.filter((item) => item !== helena);
      pilot.ifood.unauthorizedOnce.add(helena.merchant);
      for (const item of stores) {
        pilot.ifood.place(item.merchant, item.orderRef, orderDetail(item));
        await poll(pilot, item);
      }

      await scheduler(() => pilot.sync.processPending(10));

      let orders = await ordersByRef();
      for (const item of others) {
        expect(orders.get(item.orderRef)?.brandId).toBe(item.brandId);
        expect(pilot.ifood.polls(item.merchant)).toHaveLength(1);
      }
      // Uma leitura boa por loja para as outras, sem pedir token de novo.
      const tokensAfterFirstCycle = pilot.ifood.callsTo('/oauth/token').length;
      expect(tokensAfterFirstCycle).toBeLessThanOrEqual(4);

      // Com ou sem repeticao imediata, o pedido dela nao pode se perder.
      if (!orders.has(helena.orderRef)) {
        await prisma.integrationSyncRun.updateMany({
          where: {
            tenantId,
            connectionId: helena.connectionId,
            status: IntegrationSyncRunStatus.PENDING,
          },
          data: { availableAt: new Date() },
        });
        await scheduler(() => pilot.sync.processPending(10));
        orders = await ordersByRef();
      }
      expect(orders.get(helena.orderRef)?.brandId).toBe(helena.brandId);
      for (const item of others) {
        expect(pilot.ifood.polls(item.merchant)).toHaveLength(1);
      }
    },
  );

  ti(
    'produto que acaba pausa nas tres lojas, cada uma com o proprio merchant',
    async () => {
      for (const item of stores) {
        await prisma.integrationMapping.create({
          data: {
            tenantId,
            branchId,
            connectionId: item.connectionId,
            executionRevision: 1,
            externalEntityType: IntegrationEntityType.PRODUCT,
            // A publicacao grava o nosso id como `externalCode` no parceiro.
            externalId: refriId,
            localEntityType: 'Product',
            localEntityId: refriId,
          },
        });
      }

      const result = await new ChannelAvailabilityService(prisma).propagate(
        prisma,
        { tenantId, branchId },
        [refriId],
        false,
        { reason: 'Estoque zerado', requestedBy: 'estoque-sem-lastro' },
      );

      expect(result.enqueued).toBe(3);
      const commands = await prisma.providerCommandJournal.findMany({
        where: {
          tenantId,
          branchId,
          type: ProviderCommandType.PAUSE_CATALOG_ITEM,
        },
        select: { connectionId: true, merchantRef: true },
      });
      expect(commands).toHaveLength(3);
      for (const item of stores) {
        expect(commands).toContainEqual({
          connectionId: item.connectionId,
          merchantRef: item.merchant,
        });
      }
    },
  );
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
      return fallback;
    },
  } as ConfigService;
}
