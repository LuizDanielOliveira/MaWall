import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import {
  BillStatus,
  KitchenTicketStatus,
  OrderItemStatus,
  OrderStatus,
  Prisma,
  ProductType,
  StationType,
  StockMovementType,
  TableSessionStatus,
  TableStatus,
  UnitOfMeasure,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import { PrismaService } from '../database/prisma.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import {
  ORDER_ITEM_RELEASE_REFERENCE,
  releaseOrderItemsWithin,
} from '../inventory/release-order-items';
import { StockService } from '../inventory/stock.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { runCriticalBranchCommand } from '../domain-events/critical-command';
import { TableSessionsService } from '../table-sessions/table-sessions.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { OrdersService } from './orders.service';

jest.setTimeout(30_000);

const ORDER_TOTAL_CENTS = 4_000;
const stockTimings = [
  'ON_ORDER_SENT',
  'ON_ITEM_READY',
  'ON_ITEM_DELIVERED',
  'ON_BILL_CLOSED',
] as const;
type StockConsumptionTiming = (typeof stockTimings)[number];
/** Saldo do ingrediente ANTES do envio baixar 2 unidades. */
const STOCK_BEFORE_SALE = 10;
const CONSUMED_PER_ORDER = 2;
const STOCK_AFTER_SALE = STOCK_BEFORE_SALE - CONSUMED_PER_ORDER;

/**
 * CANCELAR PEDIDO ENVIADO DEVOLVE O ESTOQUE BAIXADO NO ENVIO (achado CACE-02).
 *
 * `OrdersService.send` baixa estoque com ON_ORDER_SENT; ate 02/09/2026
 * `OrdersService.cancel` desfazia itens, comandas, conta e corrida — e nunca o
 * estoque. O primitivo certo (`releaseOrderItemsWithin`) existia e so o CAN do
 * iFood o chamava.
 *
 * O que esta suite prende, contra o banco real:
 *  1. cancelar devolve ao ingrediente exatamente o que a baixa congelou, como
 *     ADJUSTMENT referenciando o item;
 *  2. a devolucao e IDEMPOTENTE — repetir nao dobra o saldo;
 *  3. item que ja entrou em preparo (carimbo de tempo) derruba a transacao
 *     inteira: nem o pedido cai, nem o estoque volta;
 *  4. a ORDEM dos locks e a de `send` (conta -> ingredientes): cancelar
 *     enquanto outra conexao envia na mesma conta nao fecha ciclo;
 *  5. a comanda PRONTA e evidencia de preparo que o primitivo LE — entao ela
 *     tem de ser lida antes de o cancelamento apagar os itens dela.
 */
describe('OrdersService.cancel devolve o estoque baixado no envio', () => {
  let prisma: PrismaService;
  let orders: OrdersService;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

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

    prisma = harness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();

    const audit = {
      create: jest.fn().mockResolvedValue(undefined),
      createWithin: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService;
    const realtime = {
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
    } as unknown as RealtimeService;
    const settings = {
      ensureBranchSettings: jest.fn().mockResolvedValue({
        requireCancelReason: false,
        allowCancelSentOrderBeforePreparation: true,
      }),
    } as unknown as SettingsService;
    // So o envio passa pelo servico de estoque; a devolucao e o primitivo
    // chamado direto no `tx`, e e ele que este arquivo mede.
    const stock = {
      consumeOrderItemsAtTiming: jest.fn().mockResolvedValue(undefined),
    } as unknown as StockService;

    orders = new OrdersService(
      prisma,
      audit,
      realtime,
      settings,
      stock,
      NOOP_DOMAIN_EVENTS,
    );
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Orders stock release tenant',
        slug: `orders-stock-release-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      // Movimento -> ingrediente e RESTRICT: apaga na ordem certa antes do
      // cascade do tenant.
      await prisma.stockMovement.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.ingredient.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  ti(
    'cancelar pedido enviado devolve ao ingrediente o que a baixa congelou',
    async () => {
      const fixture = await seedSentOrderWithConsumedStock(prisma, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);

      const before = await prisma.ingredient.findUniqueOrThrow({
        where: { id: fixture.ingredientId },
      });
      expect(Number(before.currentStock)).toBe(STOCK_AFTER_SALE);

      const cancelled = await orders.cancel(user, fixture.orderId, {
        reason: 'Cliente desistiu antes do preparo',
      });
      expect(cancelled.status).toBe(OrderStatus.CANCELLED);

      const [ingredient, releases, item] = await Promise.all([
        prisma.ingredient.findUniqueOrThrow({
          where: { id: fixture.ingredientId },
        }),
        prisma.stockMovement.findMany({
          where: {
            tenantId,
            ingredientId: fixture.ingredientId,
            type: StockMovementType.ADJUSTMENT,
            referenceType: ORDER_ITEM_RELEASE_REFERENCE,
          },
        }),
        prisma.orderItem.findUniqueOrThrow({
          where: { id: fixture.orderItemId },
        }),
      ]);

      // O saldo voltou ao que era antes da venda.
      expect(Number(ingredient.currentStock)).toBe(STOCK_BEFORE_SALE);
      // E voltou por um movimento LEGIVEL: o inverso da baixa, apontando para
      // o item — nunca um SALE_CONSUMPTION positivo que inflaria o CMV.
      expect(releases).toHaveLength(1);
      expect(releases[0].referenceId).toBe(fixture.orderItemId);
      expect(Number(releases[0].quantity)).toBe(CONSUMED_PER_ORDER);
      expect(releases[0].unitCostCents).toBe(fixture.unitCostCents);
      expect(releases[0].reason).toContain('Cliente desistiu');
      // O razao sabe QUEM devolveu: e o mesmo ator da auditoria do
      // cancelamento, e nao um `null` que so o CAN do parceiro justifica.
      expect(releases[0].createdBy).toBe('integration-actor');
      // A baixa continua registrada: devolver e outro fato, nao reescrever.
      expect(item.status).toBe(OrderItemStatus.CANCELLED);
      expect(item.stockConsumedAt).not.toBeNull();
    },
  );

  ti('a devolucao e idempotente: repetir nao dobra o saldo', async () => {
    const fixture = await seedSentOrderWithConsumedStock(prisma, tenantId);
    const user = actor(fixture.tenantId, fixture.branchId);

    await orders.cancel(user, fixture.orderId, { reason: 'Cliente desistiu' });

    // Um segundo cancelamento e recusado pelo CAS de status...
    await expect(
      orders.cancel(user, fixture.orderId, { reason: 'De novo' }),
    ).rejects.toThrow('já cancelado');

    // ...e mesmo chamando o primitivo de novo, direto, ele reconhece o ajuste
    // ja gravado e nao devolve outra vez.
    const repeated = await prisma.$transaction((tx) =>
      releaseOrderItemsWithin(
        tx,
        {
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          orderId: fixture.orderId,
        },
        [fixture.orderItemId],
        'Segunda chamada, de proposito',
      ),
    );
    expect(repeated).toEqual({
      outcome: 'RELEASED',
      lines: [],
      alreadyReleased: [fixture.orderItemId],
    });

    const [ingredient, releases] = await Promise.all([
      prisma.ingredient.findUniqueOrThrow({
        where: { id: fixture.ingredientId },
      }),
      prisma.stockMovement.count({
        where: {
          tenantId,
          ingredientId: fixture.ingredientId,
          type: StockMovementType.ADJUSTMENT,
          referenceType: ORDER_ITEM_RELEASE_REFERENCE,
        },
      }),
    ]);
    expect(Number(ingredient.currentStock)).toBe(STOCK_BEFORE_SALE);
    expect(releases).toBe(1);
  });

  ti(
    'item que ja entrou em preparo derruba o cancelamento inteiro: nada volta ao estoque',
    async () => {
      const fixture = await seedSentOrderWithConsumedStock(prisma, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);

      // O status ainda diz SENT (a guarda de status la em cima deixa passar),
      // mas o carimbo diz que a chapa foi acesa — e e o carimbo que o
      // primitivo le.
      await prisma.orderItem.update({
        where: { id: fixture.orderItemId },
        data: { startedAt: new Date() },
      });

      await expect(
        orders.cancel(user, fixture.orderId, { reason: 'Cliente desistiu' }),
      ).rejects.toThrow('já entrou em preparo');

      const [order, ingredient, releases] = await Promise.all([
        prisma.order.findUniqueOrThrow({
          where: { id: fixture.orderId },
          include: { items: true },
        }),
        prisma.ingredient.findUniqueOrThrow({
          where: { id: fixture.ingredientId },
        }),
        prisma.stockMovement.count({
          where: {
            tenantId,
            type: StockMovementType.ADJUSTMENT,
            referenceType: ORDER_ITEM_RELEASE_REFERENCE,
          },
        }),
      ]);
      // A transacao reverteu por inteiro: o pedido segue vivo e o item nao
      // virou CANCELLED — nao existe "cancelado sem devolver".
      expect(order.status).toBe(OrderStatus.SENT);
      expect(order.items[0].status).toBe(OrderItemStatus.SENT);
      expect(Number(ingredient.currentStock)).toBe(STOCK_AFTER_SALE);
      expect(releases).toBe(0);
    },
  );

  ti(
    'comanda ja PRONTA e evidencia de preparo mesmo com o item SENT: a devolucao le a comanda antes de ela ser apagada',
    async () => {
      const fixture = await seedSentOrderWithConsumedStock(prisma, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);

      /*
       * O item ainda diz SENT e nao tem carimbo (a guarda de status deixa
       * passar), mas a COMANDA esta READY — a segunda fonte de evidencia que
       * `preparationStartedItemIds` le por `kitchenTicket.items`. Ate
       * 02/09/2026 o cancelamento apagava os `kitchenTicketItem` ANTES de
       * chamar a devolucao: a comanda chegava vazia ao primitivo, a evidencia
       * sumia com ela e o estoque de um prato ja pronto voltava a prateleira.
       */
      await seedReadyTicket(prisma, fixture);

      await expect(
        orders.cancel(user, fixture.orderId, { reason: 'Cliente desistiu' }),
      ).rejects.toThrow('já entrou em preparo');

      const [order, ingredient, releases, ticketItems] = await Promise.all([
        prisma.order.findUniqueOrThrow({
          where: { id: fixture.orderId },
          include: { items: true },
        }),
        prisma.ingredient.findUniqueOrThrow({
          where: { id: fixture.ingredientId },
        }),
        prisma.stockMovement.count({
          where: {
            tenantId,
            type: StockMovementType.ADJUSTMENT,
            referenceType: ORDER_ITEM_RELEASE_REFERENCE,
          },
        }),
        prisma.kitchenTicketItem.count({
          where: { orderItemId: fixture.orderItemId },
        }),
      ]);
      expect(order.status).toBe(OrderStatus.SENT);
      expect(order.items[0].status).toBe(OrderItemStatus.SENT);
      expect(Number(ingredient.currentStock)).toBe(STOCK_AFTER_SALE);
      expect(releases).toBe(0);
      // A comanda continua inteira: a recusa veio antes de qualquer apagamento.
      expect(ticketItems).toBe(1);
    },
  );

  ti(
    'a conta e travada ANTES do estoque: cancelar enquanto um envio segura a conta nao fecha ciclo',
    async () => {
      const fixture = await seedSentOrderWithConsumedStock(prisma, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);

      /*
       * O "envio" do pedido B — mesma conta, mesmo ingrediente — em conexao
       * PROPRIA e fora do Prisma, na ordem exata de `OrdersService.send`:
       * trava a conta na primeira linha da transacao e so depois baixa o
       * ingrediente (`consumeIfAvailable`). Entre os dois passos ele espera o
       * cancelamento ficar bloqueado atras dele: `pg_blocking_pids` diz quem
       * esta preso por ESTA conexao, entao a espera nao depende de tempo nem
       * de outros specs no mesmo banco.
       *
       * Com o cancelamento tomando os ingredientes antes da conta (a primeira
       * versao de 02/09/2026), a baixa do envio fechava o ciclo e o Postgres
       * abortava um dos dois lados (40P01 -> P2034, sem retry: HTTP 500 para o
       * garcom). Com a conta antes, o cancelamento espera o envio commitar e
       * os dois efeitos aterrissam.
       */
      const envio = await conectarComoOutroOperador();
      try {
        await envio.query('BEGIN');
        await envio.query(
          'SELECT "id" FROM "Bill" WHERE "id" = $1 AND "tenantId" = $2 FOR UPDATE',
          [fixture.billId, fixture.tenantId],
        );
        const cancelamento = orders
          .cancel(user, fixture.orderId, {
            reason: 'Cliente desistiu antes do preparo',
          })
          .then(
            () => 'ok' as const,
            (error: unknown) => error,
          );
        await esperarAlguemBloqueadoPor(envio);
        const baixaDoEnvio = await envio
          .query(
            'UPDATE "Ingredient" SET "currentStock" = "currentStock" - 1 WHERE "id" = $1 AND "tenantId" = $2',
            [fixture.ingredientId, fixture.tenantId],
          )
          .then(
            () => 'ok' as const,
            (error: unknown) => error,
          );
        await envio.query('COMMIT');
        const resultadoDoCancel = await cancelamento;

        // Nenhum dos lados foi abortado pelo Postgres: o envio baixou e o
        // cancelamento devolveu, cada um na sua vez.
        expect(baixaDoEnvio).toBe('ok');
        expect(resultadoDoCancel).toBe('ok');
      } finally {
        await envio.end();
      }

      const [order, ingredient, releases] = await Promise.all([
        prisma.order.findUniqueOrThrow({ where: { id: fixture.orderId } }),
        prisma.ingredient.findUniqueOrThrow({
          where: { id: fixture.ingredientId },
        }),
        prisma.stockMovement.count({
          where: {
            tenantId,
            ingredientId: fixture.ingredientId,
            type: StockMovementType.ADJUSTMENT,
            referenceType: ORDER_ITEM_RELEASE_REFERENCE,
          },
        }),
      ]);
      expect(order.status).toBe(OrderStatus.CANCELLED);
      // A baixa do envio (-1) e a devolucao do cancelamento (+2) aterrissaram
      // as duas sobre o mesmo saldo.
      expect(Number(ingredient.currentStock)).toBe(
        STOCK_AFTER_SALE - 1 + CONSUMED_PER_ORDER,
      );
      expect(releases).toBe(1);
    },
  );
});

describe('OrdersService: cancel/send concorrentes e servico entregue no envio', () => {
  const harness = new TenantIntegrationHarness();
  let prisma: PrismaService;
  let other: PrismaService;
  let tenantId: string;
  const ti = defineTenantIntegrationTest(() => ({
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  }));

  beforeAll(async () => {
    if (
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    ) {
      throw new Error('Disposable test database context is required');
    }
    const config = configService(process.env.DATABASE_URL ?? '');
    prisma = harness.createPrisma(config);
    other = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), other.onModuleInit()]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Order race',
        slug: `order-race-${tenantId}`,
      },
    });
  });

  afterEach(async () => {
    await harness.runInTenant(tenantId, async () => {
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.stockMovement.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.recipeItem.deleteMany({ where: { tenantId } });
      await prisma.ingredient.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([prisma.onModuleDestroy(), other.onModuleDestroy()]);
  });

  function services(
    client: PrismaService,
    timing: StockConsumptionTiming = 'ON_ORDER_SENT',
    pause?: { reached: () => void; release: Promise<void> },
  ) {
    const settings = {
      ensureBranchSettings: jest.fn().mockImplementation(async () => {
        if (pause) {
          const once = pause;
          pause = undefined;
          once.reached();
          await once.release;
        }
        return {
          requireCancelReason: true,
          allowCancelSentOrderBeforePreparation: false,
          blockSaleWithoutStock: false,
          allowNewOrdersAfterBillRequested: true,
          allowNegativeStock: false,
          stockConsumptionTiming: timing,
        };
      }),
    } as unknown as SettingsService;
    const audit = { create: jest.fn(), createWithin: jest.fn() };
    const realtime = {
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
      emitToKitchen: jest.fn(),
      emitToBar: jest.fn(),
    } as unknown as RealtimeService;
    const stock = new StockService(client, audit as never, realtime, settings);
    const orders = new OrdersService(
      client,
      audit as never,
      realtime,
      settings,
      stock,
      NOOP_DOMAIN_EVENTS,
    );
    const idempotency = new IdempotencyService(client);
    return { orders, stock, audit, realtime, idempotency };
  }

  function command<T>(
    service: ReturnType<typeof services>,
    user: JwtPayload,
    orderId: string,
    scope: string,
    handler: () => Promise<T>,
    key = randomUUID(),
  ) {
    return runCriticalBranchCommand(service.idempotency, user, {
      scope,
      key,
      resourceType: 'Order',
      resourceId: orderId,
      request: { orderId },
      handler,
    });
  }

  ti(
    'send commita depois do preflight de cancel: 409 sem cancelar itens, conta ou estoque',
    async () => {
      const fixture = await seedDraftOrder(prisma, tenantId);
      const user = actor(tenantId, fixture.branchId);
      const barrier = orderBarrier();
      const cancel = services(prisma, 'ON_ORDER_SENT', barrier);
      const send = services(other);
      const pending = command(
        cancel,
        user,
        fixture.orderId,
        'order.cancel',
        () =>
          cancel.orders.cancel(user, fixture.orderId, { reason: 'Desistiu' }),
      ).then(
        () => null,
        (error: unknown) => error,
      );
      try {
        await barrier.waiting;
        await command(send, user, fixture.orderId, 'order.send', () =>
          send.orders.send(user, fixture.orderId, {}),
        );
      } finally {
        barrier.resume();
      }
      expect(await pending).toMatchObject({
        status: 409,
        response: { code: 'ORDER_CHANGED' },
      });
      const order = await prisma.order.findUniqueOrThrow({
        where: { id: fixture.orderId },
        include: { items: true, kitchenTickets: true },
      });
      expect(order.status).toBe(OrderStatus.IN_PREPARATION);
      expect(order.items[0].status).toBe(OrderItemStatus.IN_PREPARATION);
      expect(order.kitchenTickets[0].status).toBe(
        KitchenTicketStatus.IN_PREPARATION,
      );
      expect(
        await prisma.billItem.count({ where: { billId: fixture.billId } }),
      ).toBe(1);
      expect(
        (await prisma.bill.findUniqueOrThrow({ where: { id: fixture.billId } }))
          .totalCents,
      ).toBe(ORDER_TOTAL_CENTS);
      expect(
        Number(
          (
            await prisma.ingredient.findUniqueOrThrow({
              where: { id: fixture.ingredientId },
            })
          ).currentStock,
        ),
      ).toBe(STOCK_AFTER_SALE);
      expect(
        await prisma.tableSessionEvent.count({
          where: { tenantId, type: 'order.cancelled' },
        }),
      ).toBe(0);
      expect(cancel.audit.create).not.toHaveBeenCalled();
    },
  );

  ti(
    'cancel vence send pausado e replay da chave vencedora continua com um unico efeito',
    async () => {
      const fixture = await seedDraftOrder(prisma, tenantId);
      // Faz o envio aguardar em ensureOrderingAllowed, ainda no preflight.
      // A filial permite retomar consumo apos a solicitacao da conta.
      await prisma.bill.update({
        where: { id: fixture.billId },
        data: { status: BillStatus.PAYMENT_REQUESTED },
      });
      const user = actor(tenantId, fixture.branchId);
      const barrier = orderBarrier();
      const send = services(prisma, 'ON_ORDER_SENT', barrier);
      const cancel = services(other);
      const pending = command(send, user, fixture.orderId, 'order.send', () =>
        send.orders.send(user, fixture.orderId, {}),
      ).then(
        () => null,
        (error: unknown) => error,
      );
      const cancelKey = randomUUID();
      const cancelOnce = () =>
        command(
          cancel,
          user,
          fixture.orderId,
          'order.cancel',
          () =>
            cancel.orders.cancel(user, fixture.orderId, { reason: 'Desistiu' }),
          cancelKey,
        );
      try {
        await barrier.waiting;
        await cancelOnce();
      } finally {
        barrier.resume();
      }
      expect(await pending).toMatchObject({ status: 409 });
      await cancelOnce();
      expect(cancel.audit.create).toHaveBeenCalledTimes(1);
      expect(
        await prisma.tableSessionEvent.count({
          where: { tenantId, type: 'order.cancelled' },
        }),
      ).toBe(1);
      expect(await prisma.kitchenTicket.count({ where: { tenantId } })).toBe(0);
      expect(
        await prisma.billItem.count({ where: { billId: fixture.billId } }),
      ).toBe(0);
      expect(await prisma.stockMovement.count({ where: { tenantId } })).toBe(0);
      expect(
        (
          await prisma.order.findUniqueOrThrow({
            where: { id: fixture.orderId },
          })
        ).status,
      ).toBe(OrderStatus.CANCELLED);
      expect(
        Number(
          (
            await prisma.ingredient.findUniqueOrThrow({
              where: { id: fixture.ingredientId },
            })
          ).currentStock,
        ),
      ).toBe(STOCK_BEFORE_SALE);
    },
  );

  ti(
    'addItem commita enquanto cancel espera: cancela tambem o item novo e audita o snapshot atual',
    async () => {
      const fixture = await seedDraftOrder(prisma, tenantId);
      const user = actor(tenantId, fixture.branchId);
      const barrier = orderBarrier();
      const cancel = services(prisma, 'ON_ORDER_SENT', barrier);
      const add = services(other);
      const pending = command(
        cancel,
        user,
        fixture.orderId,
        'order.cancel',
        () =>
          cancel.orders.cancel(user, fixture.orderId, { reason: 'Desistiu' }),
      );
      try {
        await barrier.waiting;
        await command(add, user, fixture.orderId, 'order.item.add', () =>
          add.orders.addItem(user, fixture.orderId, {
            productId: fixture.productId,
            quantity: 1,
          }),
        );
      } finally {
        barrier.resume();
      }
      await pending;
      const items = await prisma.orderItem.findMany({
        where: { orderId: fixture.orderId },
      });
      expect(items).toHaveLength(2);
      expect(
        items.every((item) => item.status === OrderItemStatus.CANCELLED),
      ).toBe(true);
      const expectedItems: unknown = expect.arrayContaining(
        items.map((item): unknown => expect.objectContaining({ id: item.id })),
      );
      const expectedBefore: unknown = expect.objectContaining({
        items: expectedItems,
      });
      expect(cancel.audit.create).toHaveBeenCalledWith(
        expect.objectContaining({
          before: expectedBefore,
        }),
      );
      expect(await prisma.stockMovement.count({ where: { tenantId } })).toBe(0);
    },
  );

  ti(
    'merge real move o pedido antes de cancel adquirir locks: recusa sem tocar a sessao vencedora',
    async () => {
      const fixture = await seedDraftOrder(prisma, tenantId);
      const targetTable = await prisma.restaurantTable.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          code: `target-${randomUUID()}`,
          capacity: 4,
          status: TableStatus.OCCUPIED,
        },
      });
      const target = await prisma.tableSession.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          tableId: targetTable.id,
          openedBy: 'integration-actor',
          status: TableSessionStatus.OPEN,
        },
      });
      await prisma.restaurantTable.update({
        where: { id: targetTable.id },
        data: { currentSessionId: target.id },
      });
      const targetBill = await prisma.bill.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          tableSessionId: target.id,
          status: BillStatus.OPEN,
        },
      });
      const user = actor(tenantId, fixture.branchId);
      const barrier = orderBarrier();
      const cancel = services(prisma, 'ON_ORDER_SENT', barrier);
      const mergeServices = services(other);
      const sessions = new TableSessionsService(
        other,
        mergeServices.audit as never,
        mergeServices.realtime,
        NOOP_DOMAIN_EVENTS,
        new BillsService(
          other,
          mergeServices.audit as never,
          mergeServices.realtime,
          {
            ensureBranchSettings: jest
              .fn()
              .mockResolvedValue({ serviceFeePercent: 0 }),
          } as never,
          mergeServices.stock,
          {} as never,
        ),
      );
      const pending = command(
        cancel,
        user,
        fixture.orderId,
        'order.cancel',
        () =>
          cancel.orders.cancel(user, fixture.orderId, { reason: 'Desistiu' }),
      ).then(
        () => null,
        (error: unknown) => error,
      );
      try {
        await barrier.waiting;
        await sessions.merge(user, fixture.tableSessionId, {
          targetSessionId: target.id,
        });
      } finally {
        barrier.resume();
      }
      expect(await pending).toMatchObject({
        status: 409,
        response: { code: 'ORDER_CHANGED' },
      });
      const order = await prisma.order.findUniqueOrThrow({
        where: { id: fixture.orderId },
        include: { items: true },
      });
      expect(order.tableSessionId).toBe(target.id);
      expect(order.status).toBe(OrderStatus.DRAFT);
      expect(order.items[0].status).toBe(OrderItemStatus.DRAFT);
      expect(
        (await prisma.bill.findUniqueOrThrow({ where: { id: targetBill.id } }))
          .status,
      ).toBe(BillStatus.OPEN);
      expect(
        await prisma.tableSessionEvent.count({
          where: { tenantId, type: 'order.cancelled' },
        }),
      ).toBe(0);
    },
  );

  for (const timing of stockTimings) {
    ti(
      `SERVICE com receita respeita ${timing} e baixa uma vez no replay`,
      async () => {
        const fixture = await seedDraftOrder(prisma, tenantId, true);
        const user = actor(tenantId, fixture.branchId);
        const service = services(prisma, timing);
        const key = randomUUID();
        const send = () =>
          command(
            service,
            user,
            fixture.orderId,
            'order.send',
            () => service.orders.send(user, fixture.orderId, {}),
            key,
          );
        await send();
        await send();
        const item = await prisma.orderItem.findUniqueOrThrow({
          where: { id: fixture.orderItemId },
        });
        expect(item.status).toBe(OrderItemStatus.DELIVERED);
        expect(item.stockTimingSnapshot).toBe(timing);
        const deferred = timing === 'ON_BILL_CLOSED';
        expect(
          await prisma.stockMovement.count({
            where: { tenantId, type: StockMovementType.SALE_CONSUMPTION },
          }),
        ).toBe(deferred ? 0 : 1);
        expect(
          Number(
            (
              await prisma.ingredient.findUniqueOrThrow({
                where: { id: fixture.ingredientId },
              })
            ).currentStock,
          ),
        ).toBe(deferred ? STOCK_BEFORE_SALE : STOCK_AFTER_SALE);
        // O fechamento entrega o unico milestone ainda pendente. Repeti-lo,
        // inclusive para os outros regimes, nao pode baixar uma segunda vez.
        for (let replay = 0; replay < 2; replay += 1) {
          await prisma.$transaction((tx) =>
            service.stock.consumeOrderItemsAtTiming(
              tx,
              user,
              [fixture.orderItemId],
              'ON_BILL_CLOSED',
            ),
          );
        }
        expect(
          await prisma.stockMovement.count({
            where: { tenantId, type: StockMovementType.SALE_CONSUMPTION },
          }),
        ).toBe(1);
        expect(
          Number(
            (
              await prisma.ingredient.findUniqueOrThrow({
                where: { id: fixture.ingredientId },
              })
            ).currentStock,
          ),
        ).toBe(STOCK_AFTER_SALE);
        expect(await prisma.kitchenTicket.count({ where: { tenantId } })).toBe(
          0,
        );
        expect(
          await prisma.billItem.count({ where: { billId: fixture.billId } }),
        ).toBe(1);
      },
    );
  }

  ti(
    'SERVICE sem receita entrega sem criar movimentos de ingrediente',
    async () => {
      const fixture = await seedDraftOrder(prisma, tenantId, true);
      await prisma.recipeItem.deleteMany({ where: { tenantId } });
      const user = actor(tenantId, fixture.branchId);
      await services(prisma, 'ON_ITEM_READY').orders.send(
        user,
        fixture.orderId,
        {},
      );
      expect(await prisma.stockMovement.count({ where: { tenantId } })).toBe(0);
      expect(
        (
          await prisma.orderItem.findUniqueOrThrow({
            where: { id: fixture.orderItemId },
          })
        ).status,
      ).toBe(OrderItemStatus.DELIVERED);
    },
  );

  ti(
    'SERVICE entrega e baixa sem antecipar o milestone do item de cozinha no pedido misto',
    async () => {
      const fixture = await seedDraftOrder(prisma, tenantId);
      const serviceProduct = await prisma.product.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          name: 'Servico',
          type: ProductType.SERVICE,
          priceCents: 100,
          recipe: {
            create: {
              tenantId,
              branchId: fixture.branchId,
              items: {
                create: {
                  tenantId,
                  branchId: fixture.branchId,
                  ingredientId: fixture.ingredientId,
                  quantity: 1,
                },
              },
            },
          },
        },
      });
      const serviceItem = await prisma.orderItem.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          orderId: fixture.orderId,
          productId: serviceProduct.id,
          quantity: 1,
          unitPriceCents: 100,
          status: OrderItemStatus.DRAFT,
        },
      });
      const user = actor(tenantId, fixture.branchId);
      await services(prisma, 'ON_ITEM_READY').orders.send(
        user,
        fixture.orderId,
        {},
      );
      const movements = await prisma.stockMovement.findMany({
        where: { tenantId },
      });
      expect(movements).toHaveLength(1);
      expect(movements[0].referenceId).toBe(serviceItem.id);
      expect(
        (
          await prisma.orderItem.findUniqueOrThrow({
            where: { id: fixture.orderItemId },
          })
        ).status,
      ).toBe(OrderItemStatus.IN_PREPARATION);
      expect(await prisma.kitchenTicket.count({ where: { tenantId } })).toBe(1);
    },
  );

  ti(
    'estoque insuficiente no milestone SERVICE reverte envio, conta e snapshot',
    async () => {
      const fixture = await seedDraftOrder(prisma, tenantId, true);
      await prisma.ingredient.update({
        where: { id: fixture.ingredientId },
        data: { currentStock: 1 },
      });
      const user = actor(tenantId, fixture.branchId);
      await expect(
        services(prisma, 'ON_ITEM_DELIVERED').orders.send(
          user,
          fixture.orderId,
          {},
        ),
      ).rejects.toThrow('Estoque insuficiente');
      const item = await prisma.orderItem.findUniqueOrThrow({
        where: { id: fixture.orderItemId },
      });
      expect(item.status).toBe(OrderItemStatus.DRAFT);
      expect(item.costFrozenAt).toBeNull();
      expect(
        await prisma.billItem.count({ where: { billId: fixture.billId } }),
      ).toBe(0);
      expect(await prisma.stockMovement.count({ where: { tenantId } })).toBe(0);
      expect(
        (
          await prisma.order.findUniqueOrThrow({
            where: { id: fixture.orderId },
          })
        ).status,
      ).toBe(OrderStatus.DRAFT);
      expect(
        Number(
          (
            await prisma.ingredient.findUniqueOrThrow({
              where: { id: fixture.ingredientId },
            })
          ).currentStock,
        ),
      ).toBe(1);
    },
  );
});

function orderBarrier() {
  let reached!: () => void;
  let resume!: () => void;
  const waiting = new Promise<void>((resolve) => {
    reached = resolve;
  });
  const release = new Promise<void>((resolve) => {
    resume = resolve;
  });
  return { waiting, release, reached, resume };
}

async function seedDraftOrder(
  prisma: PrismaService,
  tenantId: string,
  service = false,
) {
  const fixture = await seedSentOrderWithConsumedStock(prisma, tenantId);
  await prisma.stockMovement.deleteMany({ where: { tenantId } });
  await prisma.billItem.deleteMany({ where: { billId: fixture.billId } });
  await prisma.bill.update({
    where: { id: fixture.billId },
    data: { subtotalCents: 0, totalCents: 0 },
  });
  await prisma.ingredient.update({
    where: { id: fixture.ingredientId },
    data: { currentStock: STOCK_BEFORE_SALE },
  });
  const station = service
    ? null
    : await prisma.kitchenStation.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          name: 'Cozinha',
          type: StationType.KITCHEN,
        },
      });
  await prisma.product.update({
    where: { id: fixture.productId },
    data: {
      type: service ? ProductType.SERVICE : ProductType.SIMPLE,
      kitchenStationId: station?.id ?? null,
      recipe: {
        create: {
          tenantId,
          branchId: fixture.branchId,
          items: {
            create: {
              tenantId,
              branchId: fixture.branchId,
              ingredientId: fixture.ingredientId,
              quantity: CONSUMED_PER_ORDER,
            },
          },
        },
      },
    },
  });
  await prisma.order.update({
    where: { id: fixture.orderId },
    data: { status: OrderStatus.DRAFT, sentAt: null },
  });
  await prisma.orderItem.update({
    where: { id: fixture.orderItemId },
    data: {
      status: OrderItemStatus.DRAFT,
      kitchenStationId: station?.id ?? null,
      sentAt: null,
      stockConsumedAt: null,
    },
  });
  return fixture;
}

/**
 * Pedido ENVIADO cuja baixa de estoque ja aconteceu, como `send` a deixaria
 * sob ON_ORDER_SENT: `stockConsumedAt` no item e um SALE_CONSUMPTION negativo
 * por ingrediente referenciando o item — a foto congelada que a devolucao
 * inverte.
 */
async function seedSentOrderWithConsumedStock(
  prisma: PrismaService,
  tenantId: string,
) {
  const branchId = randomUUID();
  const tableId = randomUUID();
  const tableSessionId = randomUUID();
  const productId = randomUUID();
  const ingredientId = randomUUID();
  const orderId = randomUUID();
  const orderItemId = randomUUID();
  const billId = randomUUID();
  const unitCostCents = 350;
  const sentAt = new Date();

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `order-cancel-stock-branch-${randomUUID()}`,
    },
  });
  await prisma.restaurantTable.create({
    data: {
      id: tableId,
      tenantId,
      branchId,
      code: `M-${randomUUID().slice(0, 8)}`,
      capacity: 4,
      status: TableStatus.OCCUPIED,
    },
  });
  await prisma.tableSession.create({
    data: {
      id: tableSessionId,
      tenantId,
      branchId,
      tableId,
      status: TableSessionStatus.OPEN,
      openedBy: 'integration-actor',
    },
  });
  await prisma.restaurantTable.update({
    where: { id: tableId },
    data: { currentSessionId: tableSessionId },
  });
  await prisma.ingredient.create({
    data: {
      id: ingredientId,
      tenantId,
      branchId,
      name: 'Pao',
      unit: UnitOfMeasure.UNIT,
      currentStock: new Prisma.Decimal(STOCK_AFTER_SALE),
      averageCostCents: unitCostCents,
    },
  });
  await prisma.product.create({
    data: {
      id: productId,
      tenantId,
      branchId,
      name: 'Item enviado',
      priceCents: ORDER_TOTAL_CENTS,
    },
  });
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      tableSessionId,
      status: OrderStatus.SENT,
      subtotalCents: ORDER_TOTAL_CENTS,
      totalCents: ORDER_TOTAL_CENTS,
      sentAt,
      createdBy: 'integration-actor',
    },
  });
  await prisma.orderItem.create({
    data: {
      id: orderItemId,
      tenantId,
      branchId,
      orderId,
      productId,
      quantity: 1,
      unitPriceCents: ORDER_TOTAL_CENTS,
      status: OrderItemStatus.SENT,
      sentAt,
      stockConsumedAt: sentAt,
    },
  });
  await prisma.stockMovement.create({
    data: {
      tenantId,
      branchId,
      ingredientId,
      type: StockMovementType.SALE_CONSUMPTION,
      quantity: new Prisma.Decimal(-CONSUMED_PER_ORDER),
      unitCostCents,
      totalCostCents: unitCostCents * CONSUMED_PER_ORDER,
      referenceType: 'ORDER_ITEM',
      referenceId: orderItemId,
    },
  });
  await prisma.bill.create({
    data: {
      id: billId,
      tenantId,
      branchId,
      tableSessionId,
      status: BillStatus.OPEN,
      subtotalCents: ORDER_TOTAL_CENTS,
      totalCents: ORDER_TOTAL_CENTS,
    },
  });
  await prisma.billItem.create({
    data: {
      tenantId,
      branchId,
      billId,
      orderItemId,
      nameSnapshot: 'Item enviado',
      quantity: 1,
      unitPriceCents: ORDER_TOTAL_CENTS,
      totalCents: ORDER_TOTAL_CENTS,
    },
  });

  return {
    tenantId,
    branchId,
    orderId,
    orderItemId,
    ingredientId,
    billId,
    unitCostCents,
    tableId,
    tableSessionId,
    productId,
  };
}

/**
 * Comanda PRONTA para o item do pedido — o estado que o KDS grava em
 * `readyTicket`, com o item ainda SENT (o que acontece quando a comanda avanca
 * e o item, por qualquer razao, nao acompanhou).
 */
async function seedReadyTicket(
  prisma: PrismaService,
  fixture: {
    tenantId: string;
    branchId: string;
    orderId: string;
    orderItemId: string;
  },
) {
  const station = await prisma.kitchenStation.create({
    data: {
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      name: 'Cozinha',
      type: StationType.KITCHEN,
    },
    select: { id: true },
  });
  const now = new Date();
  await prisma.kitchenTicket.create({
    data: {
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      orderId: fixture.orderId,
      kitchenStationId: station.id,
      status: KitchenTicketStatus.READY,
      startedAt: now,
      readyAt: now,
      items: { create: { orderItemId: fixture.orderItemId } },
    },
  });
}

/**
 * Conexao PROPRIA, fora do Prisma e do pool do servico: e o "outro operador"
 * de verdade, e nao uma segunda transacao do mesmo client. O `pg` nao entende
 * o `schema` da URL, entao ele sai da query string e vira o search_path.
 */
async function conectarComoOutroOperador(): Promise<Client> {
  const url = new URL(process.env.DATABASE_URL ?? '');
  const schema = url.searchParams.get('schema');
  url.searchParams.delete('schema');
  const client = new Client({ connectionString: url.toString() });
  await client.connect();
  if (schema) {
    await client.query('SELECT set_config($1, $2, false)', [
      'search_path',
      schema,
    ]);
  }
  return client;
}

/** Espera ate alguma outra conexao estar presa num lock que ESTA segura. */
async function esperarAlguemBloqueadoPor(holder: Client) {
  for (let attempt = 0; attempt < 150; attempt += 1) {
    const result = await holder.query<{ blocked: boolean }>(`
      SELECT EXISTS (
        SELECT 1
        FROM pg_stat_activity AS waiting
        WHERE waiting.datname = current_database()
          AND waiting.pid <> pg_backend_pid()
          AND pg_backend_pid() = ANY (pg_blocking_pids(waiting.pid))
      ) AS "blocked"
    `);
    if (result.rows[0]?.blocked) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(
    'O cancelamento nao chegou a esperar pela conta travada pelo envio',
  );
}

function actor(tenantId: string, branchId: string): JwtPayload {
  return {
    sub: 'integration-actor',
    tenantId,
    branchId,
    email: 'caixa@mawall.invalid',
    authVersion: 1,
  };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 2;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
