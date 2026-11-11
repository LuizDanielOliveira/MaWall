import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  KitchenTicketStatus,
  OrderChannel,
  OrderItemStatus,
  OrderStatus,
  StationType,
} from '@prisma/client';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { DocumentsService } from '../documents/documents.service';
import { DirectOrderService } from './direct-order.service';
import { OrderAmendService } from './order-amend.service';
import { OrderCustomerBookService } from './order-customer-book.service';
import { OrdersService } from './orders.service';

jest.setTimeout(60_000);

/** O gerente: acrescenta e retira. */
const PODE_TUDO = ['order.item.add', 'order.item.cancel'];
/** Cargo personalizado que so acrescenta. */
const SO_ACRESCENTA = ['order.item.add'];

/**
 * EDITAR E CANCELAR O PEDIDO JA FEITO — CONTRA O BANCO (06/11/2026).
 *
 * "O sistema decide": o que a cozinha ainda nao deixou pronto se refaz (PEDIDO
 * ALTERADO, uma comanda so); o que ja ficou pronto fica, e a diferenca sai em
 * RETIRAR e ACRESCIMO. A prova e contra o banco porque o que importa e o que
 * ficou GRAVADO: item, comanda, conta, estoque, corrida — numa transacao so.
 * E a agenda de clientes do pedido do painel, que nunca pode derrubar a venda.
 */
describe('editar e cancelar o pedido do painel contra o banco', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let direct: DirectOrderService;
  let amend: OrderAmendService;
  let book: OrderCustomerBookService;
  let documents: DocumentsService;
  let tenantId: string;
  let branchId: string;
  let cozinha: string;
  let bar: string;
  let calabresa: string;
  let portuguesa: string;
  let calzone: string;
  let coca: string;
  let guarana: string;
  let mussarela: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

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
    const config = configService(databaseUrl);
    prisma = harness.createPrisma(config);
    prismaControl = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), prismaControl.onModuleInit()]);
    const audit = new AuditLogService(prisma);
    const realtime = {
      emitToBranch: jest.fn(),
      emitToKitchen: jest.fn(),
      emitToBar: jest.fn(),
      emitToSession: jest.fn(),
    } as unknown as RealtimeService;
    const settings = new SettingsService(prisma, audit, realtime);
    const stock = new StockService(prisma, audit, realtime, settings);
    const events = new DomainEventsService(prisma, config);
    book = new OrderCustomerBookService(prisma, audit, realtime);
    direct = new DirectOrderService(
      prisma,
      stock,
      settings,
      events,
      realtime,
      audit,
      book,
    );
    const orders = new OrdersService(
      prisma,
      audit,
      realtime,
      settings,
      stock,
      events,
    );
    documents = new DocumentsService(prisma, audit, {} as never);
    amend = new OrderAmendService(
      prisma,
      direct,
      orders,
      stock,
      events,
      realtime,
      audit,
    );
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    branchId = randomUUID();
    cozinha = randomUUID();
    bar = randomUUID();
    calabresa = randomUUID();
    portuguesa = randomUUID();
    calzone = randomUUID();
    coca = randomUUID();
    guarana = randomUUID();
    mussarela = randomUUID();
    await harness.createTenant(prismaControl, {
      data: { id: tenantId, name: 'Rede', slug: `rede-${randomUUID()}` },
    });
    await tenantFixture.runInTenant(async () => {
      const scope = { tenantId, branchId };
      await prismaControl.branch.create({
        data: {
          id: branchId,
          tenantId,
          name: 'Caserita',
          slug: `caserita-${randomUUID()}`,
        },
      });
      // Baixa no envio: e o momento em que editar mexe no estoque na hora.
      await prismaControl.branchSettings.create({
        data: { ...scope, stockConsumptionTiming: 'ON_ORDER_SENT' },
      });
      await prismaControl.kitchenStation.createMany({
        data: [
          { ...scope, id: cozinha, name: 'Cozinha', type: StationType.KITCHEN },
          { ...scope, id: bar, name: 'Bar', type: StationType.BAR },
        ],
      });
      await prismaControl.product.createMany({
        data: [
          {
            ...scope,
            id: calabresa,
            kitchenStationId: cozinha,
            name: 'Calabresa',
            priceCents: 4_500,
          },
          {
            ...scope,
            id: portuguesa,
            kitchenStationId: cozinha,
            name: 'Portuguesa',
            priceCents: 5_000,
          },
          {
            ...scope,
            id: calzone,
            kitchenStationId: cozinha,
            name: 'Calzone',
            priceCents: 3_000,
          },
          {
            ...scope,
            id: coca,
            kitchenStationId: bar,
            name: 'Coca-Cola',
            priceCents: 1_000,
          },
          {
            ...scope,
            id: guarana,
            kitchenStationId: bar,
            name: 'Guaraná',
            priceCents: 900,
          },
        ],
      });
      await prismaControl.ingredient.create({
        data: {
          ...scope,
          id: mussarela,
          name: 'Mussarela',
          unit: 'UNIT',
          currentStock: 10,
        },
      });
      const recipe = await prismaControl.recipe.create({
        data: { ...scope, productId: calabresa },
      });
      await prismaControl.recipeItem.create({
        data: {
          ...scope,
          recipeId: recipe.id,
          ingredientId: mussarela,
          quantity: 1,
        },
      });
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      const dono = { tenantId };
      await prismaControl.outboxEvent.deleteMany({ where: dono });
      await prismaControl.eventStoreEntry.deleteMany({ where: dono });
      await prismaControl.stockMovement.deleteMany({ where: dono });
      await prismaControl.deliveryOrder.deleteMany({ where: dono });
      await prismaControl.publicOrderTicket.deleteMany({ where: dono });
      await prismaControl.coupon.deleteMany({ where: dono });
      await prismaControl.order.deleteMany({ where: dono });
      await prismaControl.customer.deleteMany({ where: dono });
      await prismaControl.recipeItem.deleteMany({ where: dono });
      await prismaControl.recipe.deleteMany({ where: dono });
      await prismaControl.product.deleteMany({ where: dono });
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  const operador = (): JwtPayload => ({
    sub: randomUUID(),
    tenantId,
    branchId,
    email: 'gerente@caserita.tld',
  });

  const vender = async (
    items: Array<{ productId: string; quantity: number }>,
    extra: Partial<Parameters<DirectOrderService['create']>[1]> = {},
  ) => {
    const { order } = await direct.create(operador(), {
      channel: OrderChannel.TAKEAWAY,
      customerName: 'Mariana',
      items,
      ...extra,
    });
    return order!.id;
  };

  const lido = (orderId: string) =>
    tenantFixture.runInTenant(() =>
      prismaControl.order.findFirstOrThrow({
        where: { tenantId, branchId, id: orderId },
        include: {
          items: { orderBy: { createdAt: 'asc' } },
          kitchenTickets: {
            include: { items: true },
            orderBy: { createdAt: 'asc' },
          },
          bill: { include: { items: true } },
        },
      }),
    );

  const estoque = () =>
    tenantFixture.runInTenant(async () =>
      Number(
        (
          await prismaControl.ingredient.findFirstOrThrow({
            where: { tenantId, branchId, id: mussarela },
          })
        ).currentStock,
      ),
    );

  ti(
    'troca sem nada pronto: PEDIDO ALTERADO na cozinha, bar intocado, conta e estoque acompanham',
    async () => {
      const orderId = await vender([
        { productId: calabresa, quantity: 1 },
        { productId: coca, quantity: 1 },
      ]);
      expect(await estoque()).toBe(9);

      const preview = await amend.preview(
        operador(),
        orderId,
        {
          items: [
            { productId: portuguesa, quantity: 1 },
            { productId: coca, quantity: 1 },
          ],
        },
        PODE_TUDO,
      );
      expect(preview).toMatchObject({
        unchanged: false,
        beforeCents: 5_500,
        afterCents: 6_000,
        papers: [
          {
            stationName: 'Cozinha',
            kind: 'REPLACEMENT',
            lines: [{ name: 'Portuguesa', quantity: 1 }],
          },
        ],
      });

      await amend.amend(
        operador(),
        orderId,
        {
          items: [
            { productId: portuguesa, quantity: 1 },
            { productId: coca, quantity: 1 },
          ],
        },
        PODE_TUDO,
      );

      const order = await lido(orderId);
      const ativos = order.items.filter(
        (item) => item.status !== OrderItemStatus.CANCELLED,
      );
      expect(ativos.map((item) => item.productId).sort()).toEqual(
        [coca, portuguesa].sort(),
      );
      const cozinhaTickets = order.kitchenTickets.filter(
        (ticket) => ticket.kitchenStationId === cozinha,
      );
      expect(
        cozinhaTickets.map((ticket) => [ticket.status, ticket.changeKind]),
      ).toEqual([
        [KitchenTicketStatus.CANCELLED, null],
        [KitchenTicketStatus.IN_PREPARATION, 'REPLACEMENT'],
      ]);
      const barTickets = order.kitchenTickets.filter(
        (ticket) => ticket.kitchenStationId === bar,
      );
      expect(barTickets).toHaveLength(1);
      expect(barTickets[0].changeKind).toBeNull();
      expect(order.bill!.totalCents).toBe(6_000);
      expect(order.bill!.items.map((line) => line.nameSnapshot).sort()).toEqual(
        ['Coca-Cola', 'Portuguesa'],
      );
      expect(order.totalCents).toBe(6_000);
      expect(order.subtotalCents).toBe(6_000);
      // A calabresa nao virou prato: a mussarela volta.
      expect(await estoque()).toBe(10);
    },
  );

  ti(
    'com prato pronto: RETIRAR e ACRESCIMO separados, o pronto fica',
    async () => {
      const orderId = await vender([
        { productId: calabresa, quantity: 1 },
        { productId: calzone, quantity: 1 },
      ]);
      await tenantFixture.runInTenant(() =>
        prismaControl.orderItem.updateMany({
          where: { tenantId, branchId, orderId, productId: calzone },
          data: { status: OrderItemStatus.READY, readyAt: new Date() },
        }),
      );

      await amend.amend(
        operador(),
        orderId,
        {
          items: [
            { productId: calzone, quantity: 1 },
            { productId: portuguesa, quantity: 1 },
          ],
        },
        PODE_TUDO,
      );

      const order = await lido(orderId);
      // O lote da alteracao nasce no MESMO instante: a ordem entre o aviso e o
      // acrescimo nao e fixa, entao a prova compara por tipo.
      const byKind = new Map(
        order.kitchenTickets.map((ticket) => [ticket.changeKind, ticket]),
      );
      const original = byKind.get(null)!;
      const aviso = byKind.get('REMOVAL')!;
      const acrescimo = byKind.get('ADDITION')!;
      expect(order.kitchenTickets).toHaveLength(3);
      // A comanda original segue com o calzone pronto.
      expect([original.status, original.items.length]).toEqual([
        KitchenTicketStatus.IN_PREPARATION,
        1,
      ]);
      // RETIRAR: nasce cancelado (nunca na fila), com a calabresa.
      expect([aviso.status, aviso.items.length]).toEqual([
        KitchenTicketStatus.CANCELLED,
        1,
      ]);
      expect([acrescimo.status, acrescimo.items.length]).toEqual([
        KitchenTicketStatus.IN_PREPARATION,
        1,
      ]);
      expect(aviso.createdAt.getTime()).toBe(acrescimo.createdAt.getTime());
      expect(order.status).toBe(OrderStatus.PARTIALLY_READY);
      expect(await estoque()).toBe(10);

      // O primeiro papel da alteracao (o ACRESCIMO) leva o total NOVO; o aviso
      // RETIRAR do mesmo lote sai sem valor.
      const papelAcrescimo = await tenantFixture.runInTenant(() =>
        documents.ticket(operador(), acrescimo.id, 'KITCHEN'),
      );
      expect(papelAcrescimo.data.change).toMatchObject({
        kind: 'ADDITION',
        replaces: null,
        title: 'ACRÉSCIMO',
      });
      expect(papelAcrescimo.data.charge).toMatchObject({
        kind: 'FULL',
        totalCents: 8_000,
      });
      const papelAviso = await tenantFixture.runInTenant(() =>
        documents.ticket(operador(), aviso.id, 'KITCHEN'),
      );
      expect(papelAviso.data.change?.kind).toBe('REMOVAL');
      expect(papelAviso.data.items.map((item) => item.name)).toEqual([
        'Calabresa',
      ]);
      expect(papelAviso.data.charge).toBeUndefined();
    },
  );

  ti(
    'cancelar o pedido enviado: aviso CANCELADO por praca, conta e estoque voltam',
    async () => {
      const orderId = await vender([
        { productId: calabresa, quantity: 2 },
        { productId: guarana, quantity: 1 },
      ]);
      expect(await estoque()).toBe(8);

      await amend.cancel(operador(), orderId, { reason: 'Cliente desistiu' });

      const order = await lido(orderId);
      expect(order.status).toBe(OrderStatus.CANCELLED);
      expect(order.bill!.status).toBe('CANCELLED');
      expect(
        order.items.every((item) => item.status === OrderItemStatus.CANCELLED),
      ).toBe(true);
      const avisos = order.kitchenTickets.filter(
        (ticket) => ticket.changeKind === 'CANCELLATION',
      );
      expect(avisos.map((ticket) => ticket.kitchenStationId).sort()).toEqual(
        [bar, cozinha].sort(),
      );
      expect(
        order.kitchenTickets.every(
          (ticket) => ticket.status === KitchenTicketStatus.CANCELLED,
        ),
      ).toBe(true);
      expect(await estoque()).toBe(10);
    },
  );

  ti(
    'entrega ja cancelada pela Central de Rotas: editar recusa, cancelar fecha pedido, conta e praca',
    async () => {
      // 10/11/2026: cancelar SO a corrida deixava o pedido em preparo, a conta
      // aberta e a comanda na praca — e o cancelamento do pedido recusava com
      // ORDER_EDIT_DELIVERY_LEFT. Nao sobrava caminho: o pedido ficava preso.
      const orderId = await vender([{ productId: calabresa, quantity: 1 }], {
        channel: OrderChannel.DELIVERY,
        extraFeeCents: 500,
      });
      const deliveryId = randomUUID();
      await tenantFixture.runInTenant(() =>
        prismaControl.deliveryOrder.create({
          data: {
            id: deliveryId,
            tenantId,
            branchId,
            orderId,
            code: '#D-CANCEL',
            customerName: 'Ranier',
            addressLine: 'Rua B, 2',
            latitude: -23.5,
            longitude: -47.4,
            items: [{ name: 'Calabresa', qty: 1 }],
            totalCents: 4_500,
            status: 'CANCELLED',
            cancelledAt: new Date(),
            cancelReason: 'Relancado com a taxa certa',
          },
        }),
      );
      expect(await estoque()).toBe(9);

      await expect(
        amend.amend(
          operador(),
          orderId,
          { items: [{ productId: calabresa, quantity: 2 }] },
          PODE_TUDO,
        ),
      ).rejects.toMatchObject({
        response: { code: 'ORDER_EDIT_DELIVERY_LEFT' },
      });

      await amend.cancel(operador(), orderId, {
        reason: 'Relancado com a taxa certa',
      });

      const order = await lido(orderId);
      expect(order.status).toBe(OrderStatus.CANCELLED);
      expect(order.bill!.status).toBe('CANCELLED');
      expect(
        order.items.every((item) => item.status === OrderItemStatus.CANCELLED),
      ).toBe(true);
      expect(
        order.kitchenTickets.some(
          (ticket) => ticket.changeKind === 'CANCELLATION',
        ),
      ).toBe(true);
      expect(
        order.kitchenTickets.every(
          (ticket) => ticket.status === KitchenTicketStatus.CANCELLED,
        ),
      ).toBe(true);
      expect(await estoque()).toBe(10);
      // A corrida ja estava cancelada: segue como estava, sem novo carimbo.
      const corrida = await tenantFixture.runInTenant(() =>
        prismaControl.deliveryOrder.findFirstOrThrow({
          where: { tenantId, branchId, id: deliveryId },
        }),
      );
      expect([corrida.status, corrida.cancelReason]).toEqual([
        'CANCELLED',
        'Relancado com a taxa certa',
      ]);
    },
  );

  ti(
    'entrega pendente: a corrida acompanha itens e total; saida recusa',
    async () => {
      const orderId = await vender([{ productId: coca, quantity: 1 }], {
        channel: OrderChannel.DELIVERY,
        extraFeeCents: 500,
      });
      const deliveryId = randomUUID();
      await tenantFixture.runInTenant(() =>
        prismaControl.deliveryOrder.create({
          data: {
            id: deliveryId,
            tenantId,
            branchId,
            orderId,
            code: '#D-TESTE',
            customerName: 'Mariana',
            addressLine: 'Rua A, 1',
            latitude: -23.5,
            longitude: -47.4,
            items: [{ name: 'Coca-Cola', qty: 1 }],
            totalCents: 1_500,
            status: 'PENDING',
          },
        }),
      );

      await amend.amend(
        operador(),
        orderId,
        {
          items: [
            { productId: coca, quantity: 1 },
            { productId: guarana, quantity: 2 },
          ],
        },
        PODE_TUDO,
      );
      const corrida = await tenantFixture.runInTenant(() =>
        prismaControl.deliveryOrder.findFirstOrThrow({
          where: { tenantId, branchId, id: deliveryId },
        }),
      );
      // Taxa de entrega continua na conta: 1.000 + 1.800 + 500.
      expect(corrida.totalCents).toBe(3_300);
      expect(corrida.items).toEqual([
        { name: 'Coca-Cola', qty: 1 },
        { name: 'Guaraná', qty: 2 },
      ]);
      // A via do entregador sai DE NOVO no acrescimo, com o total novo: a da
      // primeira comanda ficou com o numero velho.
      const acrescimo = await tenantFixture.runInTenant(() =>
        prismaControl.kitchenTicket.findFirstOrThrow({
          where: { tenantId, branchId, orderId, changeKind: 'ADDITION' },
        }),
      );
      const papel = await tenantFixture.runInTenant(() =>
        documents.ticket(operador(), acrescimo.id, 'BAR'),
      );
      expect(papel.data.charge).toMatchObject({
        kind: 'FULL',
        totalCents: 3_300,
      });
      expect(papel.data.courier?.payment.totalCents).toBe(3_300);

      await tenantFixture.runInTenant(() =>
        prismaControl.deliveryOrder.updateMany({
          where: { tenantId, branchId, id: deliveryId },
          data: { status: 'DISPATCHED' },
        }),
      );
      await expect(
        amend.amend(
          operador(),
          orderId,
          {
            items: [{ productId: coca, quantity: 1 }],
          },
          PODE_TUDO,
        ),
      ).rejects.toMatchObject({
        response: { code: 'ORDER_EDIT_DELIVERY_LEFT' },
      });
    },
  );

  ti(
    'conta com pagamento e item entregue recusam sem gravar nada',
    async () => {
      const orderId = await vender([
        { productId: calabresa, quantity: 1 },
        { productId: coca, quantity: 1 },
      ]);
      await tenantFixture.runInTenant(() =>
        prismaControl.orderItem.updateMany({
          where: { tenantId, branchId, orderId, productId: coca },
          data: { status: OrderItemStatus.DELIVERED, deliveredAt: new Date() },
        }),
      );
      await expect(
        amend.amend(
          operador(),
          orderId,
          {
            items: [{ productId: calabresa, quantity: 1 }],
          },
          PODE_TUDO,
        ),
      ).rejects.toMatchObject({
        response: { code: 'ORDER_EDIT_ITEM_DELIVERED' },
      });

      const before = await lido(orderId);
      await tenantFixture.runInTenant(() =>
        prismaControl.bill.updateMany({
          where: { tenantId, branchId, id: before.bill!.id },
          data: { paidCents: 100 },
        }),
      );
      await expect(
        amend.amend(
          operador(),
          orderId,
          {
            items: [
              { productId: calabresa, quantity: 1 },
              { productId: coca, quantity: 1 },
              { productId: guarana, quantity: 1 },
            ],
          },
          PODE_TUDO,
        ),
      ).rejects.toMatchObject({ response: { code: 'BILL_HAS_PAYMENT' } });
      const after = await lido(orderId);
      expect(after.items).toHaveLength(2);
      expect(after.kitchenTickets).toHaveLength(before.kitchenTickets.length);
    },
  );

  ti(
    'produto do pedido desligado depois: o que fica nao e revalidado, o que entra e',
    async () => {
      const orderId = await vender([{ productId: calabresa, quantity: 2 }]);
      // O dono desliga a copia orfa e muda o preco depois do pedido.
      await tenantFixture.runInTenant(() =>
        prismaControl.product.updateMany({
          where: { tenantId, branchId, id: calabresa },
          data: { isActive: false, priceCents: 9_999 },
        }),
      );

      const preview = await amend.preview(
        operador(),
        orderId,
        {
          items: [
            { productId: calabresa, quantity: 2 },
            { productId: coca, quantity: 1 },
          ],
        },
        PODE_TUDO,
      );
      expect(preview).toMatchObject({
        beforeCents: 9_000,
        afterCents: 10_000,
        papers: [
          {
            stationName: 'Bar',
            kind: 'ADDITION',
            lines: [{ name: 'Coca-Cola', quantity: 1 }],
          },
        ],
      });
      await amend.amend(
        operador(),
        orderId,
        {
          items: [
            { productId: calabresa, quantity: 2 },
            { productId: coca, quantity: 1 },
          ],
        },
        PODE_TUDO,
      );
      const order = await lido(orderId);
      const calabresas = order.items.filter(
        (item) => item.productId === calabresa,
      );
      // A calabresa fica com o preco gravado, sem refazer comanda.
      expect(
        calabresas.map((item) => [item.status, item.unitPriceCents]),
      ).toEqual([[OrderItemStatus.IN_PREPARATION, 4_500]]);
      expect(order.bill!.totalCents).toBe(10_000);
      expect(
        order.kitchenTickets.filter(
          (ticket) => ticket.kitchenStationId === cozinha,
        ),
      ).toHaveLength(1);

      // Mais uma unidade da calabresa desligada e venda nova: recusa.
      await expect(
        amend.amend(
          operador(),
          orderId,
          {
            items: [
              { productId: calabresa, quantity: 3 },
              { productId: coca, quantity: 1 },
            ],
          },
          PODE_TUDO,
        ),
      ).rejects.toThrow(/não existem/);
      const depois = await lido(orderId);
      expect(depois.items).toHaveLength(order.items.length);
    },
  );

  ti('cargo que so acrescenta: pode por item, nao pode tirar', async () => {
    const orderId = await vender([
      { productId: calabresa, quantity: 1 },
      { productId: coca, quantity: 1 },
    ]);
    const before = await lido(orderId);
    await expect(
      amend.preview(
        operador(),
        orderId,
        { items: [{ productId: calabresa, quantity: 1 }] },
        SO_ACRESCENTA,
      ),
    ).rejects.toMatchObject({
      response: { code: 'ORDER_EDIT_NEEDS_CANCEL' },
    });
    await expect(
      amend.amend(
        operador(),
        orderId,
        {
          items: [
            { productId: calabresa, quantity: 1 },
            { productId: guarana, quantity: 1 },
          ],
        },
        SO_ACRESCENTA,
      ),
    ).rejects.toMatchObject({
      response: { code: 'ORDER_EDIT_NEEDS_CANCEL' },
    });
    const intacto = await lido(orderId);
    expect(intacto.items).toHaveLength(before.items.length);
    expect(intacto.kitchenTickets).toHaveLength(before.kitchenTickets.length);

    // So acrescentar passa com `order.item.add`.
    await amend.amend(
      operador(),
      orderId,
      {
        items: [
          { productId: calabresa, quantity: 1 },
          { productId: coca, quantity: 1 },
          { productId: guarana, quantity: 1 },
        ],
      },
      SO_ACRESCENTA,
    );
    const depois = await lido(orderId);
    expect(depois.bill!.totalCents).toBe(6_400);
  });

  ti(
    'cupom percentual do link acompanha a sacola; abaixo do piso recusa',
    async () => {
      const cupom = randomUUID();
      await tenantFixture.runInTenant(() =>
        prismaControl.coupon.create({
          data: {
            id: cupom,
            tenantId,
            branchId,
            code: 'BEMVINDO10',
            type: 'PERCENT',
            percentOff: 10,
            minSubtotalCents: 5_000,
          },
        }),
      );
      // Pedido do link: 45,00 + 50,00 = 95,00, com 10% = 9,50 de desconto.
      const orderId = await vender(
        [
          { productId: calabresa, quantity: 1 },
          { productId: portuguesa, quantity: 1 },
        ],
        { origin: 'PUBLIC_LINK', discountCents: 950 },
      );
      const ticketId = randomUUID();
      await tenantFixture.runInTenant(() =>
        prismaControl.publicOrderTicket.create({
          data: {
            id: ticketId,
            tenantId,
            branchId,
            clientRequestId: randomUUID(),
            trackingTokenHash: randomUUID(),
            channel: OrderChannel.TAKEAWAY,
            customerName: 'Mariana',
            customerPhone: '5515998123344',
            paymentIntent: 'CASH_ON_DELIVERY',
            itemsSnapshot: [],
            subtotalCents: 9_500,
            discountCents: 950,
            couponId: cupom,
            totalCents: 8_550,
            menuEtag: 'teste',
            sourceIpHash: 'teste',
            expiresAt: new Date(Date.now() + 3_600_000),
            status: 'ACCEPTED',
            orderId,
          },
        }),
      );
      const before = await lido(orderId);
      expect(before.bill!.totalCents).toBe(8_550);

      // Acrescentar: 95,00 + 9,00 = 104,00, e o desconto vira 10,40.
      const preview = await amend.preview(
        operador(),
        orderId,
        {
          items: [
            { productId: calabresa, quantity: 1 },
            { productId: portuguesa, quantity: 1 },
            { productId: guarana, quantity: 1 },
          ],
        },
        PODE_TUDO,
      );
      expect(preview).toMatchObject({ beforeCents: 8_550, afterCents: 9_360 });
      await amend.amend(
        operador(),
        orderId,
        {
          items: [
            { productId: calabresa, quantity: 1 },
            { productId: portuguesa, quantity: 1 },
            { productId: guarana, quantity: 1 },
          ],
        },
        PODE_TUDO,
      );
      const ticket = () =>
        tenantFixture.runInTenant(() =>
          prismaControl.publicOrderTicket.findFirstOrThrow({
            where: { tenantId, branchId, id: ticketId },
          }),
        );
      let order = await lido(orderId);
      expect([order.bill!.discountCents, order.bill!.totalCents]).toEqual([
        1_040, 9_360,
      ]);
      expect(await ticket()).toMatchObject({
        subtotalCents: 10_400,
        discountCents: 1_040,
        totalCents: 9_360,
      });

      // Tirar a portuguesa e por um calzone: 45 + 9 + 30 = 84,00 -> 8,40.
      await amend.amend(
        operador(),
        orderId,
        {
          items: [
            { productId: calabresa, quantity: 1 },
            { productId: guarana, quantity: 1 },
            { productId: calzone, quantity: 1 },
          ],
        },
        PODE_TUDO,
      );
      order = await lido(orderId);
      expect([order.bill!.discountCents, order.bill!.totalCents]).toEqual([
        840, 7_560,
      ]);
      expect(order.totalCents).toBe(7_560);
      expect(await ticket()).toMatchObject({
        discountCents: 840,
        totalCents: 7_560,
      });

      // So a calabresa (45,00) fica abaixo do piso de 50,00: recusa, nada muda.
      await expect(
        amend.amend(
          operador(),
          orderId,
          { items: [{ productId: calabresa, quantity: 1 }] },
          PODE_TUDO,
        ),
      ).rejects.toMatchObject({
        response: {
          code: 'ORDER_EDIT_COUPON',
          message:
            'O cupom BEMVINDO10 vale a partir de R$ 50,00: o pedido ficaria em R$ 45,00.',
        },
      });
      const intacto = await lido(orderId);
      expect(intacto.bill!.totalCents).toBe(7_560);
      expect((await ticket()).discountCents).toBe(840);
    },
  );

  /** Pedido do link com cupom: o ticket como o aceite deixa. */
  const pedidoDoLink = async (
    items: Array<{ productId: string; quantity: number }>,
    money: { subtotalCents: number; discountCents: number },
  ) => {
    const couponId = randomUUID();
    await tenantFixture.runInTenant(() =>
      prismaControl.coupon.create({
        data: {
          id: couponId,
          tenantId,
          branchId,
          code: 'BEMVINDO10',
          type: 'PERCENT',
          percentOff: 10,
          minSubtotalCents: 5_000,
        },
      }),
    );
    const orderId = await vender(items, {
      origin: 'PUBLIC_LINK',
      discountCents: money.discountCents,
    });
    const ticketId = randomUUID();
    await tenantFixture.runInTenant(() =>
      prismaControl.publicOrderTicket.create({
        data: {
          id: ticketId,
          tenantId,
          branchId,
          clientRequestId: randomUUID(),
          trackingTokenHash: randomUUID(),
          channel: OrderChannel.TAKEAWAY,
          customerName: 'Mariana',
          customerPhone: '5515998123344',
          paymentIntent: 'CASH_ON_DELIVERY',
          itemsSnapshot: [],
          subtotalCents: money.subtotalCents,
          discountCents: money.discountCents,
          couponId,
          totalCents: money.subtotalCents - money.discountCents,
          menuEtag: 'teste',
          sourceIpHash: 'teste',
          expiresAt: new Date(Date.now() + 3_600_000),
          status: 'ACCEPTED',
          orderId,
        },
      }),
    );
    const ticket = () =>
      tenantFixture.runInTenant(() =>
        prismaControl.publicOrderTicket.findFirstOrThrow({
          where: { tenantId, branchId, id: ticketId },
        }),
      );
    return { orderId, couponId, ticket };
  };

  ti(
    'diminuir produto desligado: a unidade que fica usa o item gravado',
    async () => {
      const orderId = await vender([
        { productId: calabresa, quantity: 2 },
        { productId: coca, quantity: 1 },
      ]);
      expect(await estoque()).toBe(8);
      await tenantFixture.runInTenant(() =>
        prismaControl.product.updateMany({
          where: { tenantId, branchId, id: calabresa },
          data: { isActive: false, priceCents: 9_999 },
        }),
      );
      const sacola = {
        items: [
          { productId: calabresa, quantity: 1 },
          { productId: coca, quantity: 1 },
        ],
      };

      const preview = await amend.preview(
        operador(),
        orderId,
        sacola,
        PODE_TUDO,
      );
      expect(preview).toMatchObject({
        beforeCents: 10_000,
        afterCents: 5_500,
        papers: [
          {
            stationName: 'Cozinha',
            kind: 'REPLACEMENT',
            lines: [{ name: 'Calabresa', quantity: 1 }],
          },
        ],
      });
      await amend.amend(operador(), orderId, sacola, PODE_TUDO);

      const order = await lido(orderId);
      const calabresas = order.items.filter(
        (item) =>
          item.productId === calabresa &&
          item.status !== OrderItemStatus.CANCELLED,
      );
      // 1 calabresa, pelo preco que o cliente viu (45,00), nao pelo novo.
      expect(
        calabresas.map((item) => [item.quantity, item.unitPriceCents]),
      ).toEqual([[1, 4_500]]);
      expect(order.bill!.totalCents).toBe(5_500);
      // As 2 voltam ao estoque e 1 sai de novo.
      expect(await estoque()).toBe(9);
    },
  );

  ti('duas linhas iguais de produto novo viram um acrescimo so', async () => {
    const orderId = await vender([{ productId: calabresa, quantity: 1 }]);
    await amend.amend(
      operador(),
      orderId,
      {
        items: [
          { productId: calabresa, quantity: 1 },
          { productId: coca, quantity: 1 },
          { productId: coca, quantity: 1 },
        ],
      },
      PODE_TUDO,
    );
    const order = await lido(orderId);
    const cocas = order.items.filter(
      (item) =>
        item.productId === coca && item.status !== OrderItemStatus.CANCELLED,
    );
    expect(cocas.map((item) => item.quantity)).toEqual([2]);
    expect(order.bill!.totalCents).toBe(6_500);
  });

  ti(
    'cupom mudado depois do pedido: o desconto fica congelado e nao recusa',
    async () => {
      const link = await pedidoDoLink(
        [
          { productId: calabresa, quantity: 1 },
          { productId: portuguesa, quantity: 1 },
        ],
        { subtotalCents: 9_500, discountCents: 950 },
      );
      // O dono muda a promocao depois: 20% e piso de R$ 200,00.
      await tenantFixture.runInTenant(() =>
        prismaControl.coupon.updateMany({
          where: { tenantId, branchId, id: link.couponId },
          data: { percentOff: 20, minSubtotalCents: 20_000 },
        }),
      );

      // Por um guarana: o desconto continua 9,50 (nao 20,80).
      await amend.amend(
        operador(),
        link.orderId,
        {
          items: [
            { productId: calabresa, quantity: 1 },
            { productId: portuguesa, quantity: 1 },
            { productId: guarana, quantity: 1 },
          ],
        },
        PODE_TUDO,
      );
      let order = await lido(link.orderId);
      expect([order.bill!.discountCents, order.bill!.totalCents]).toEqual([
        950, 9_450,
      ]);
      expect(await link.ticket()).toMatchObject({
        subtotalCents: 10_400,
        discountCents: 950,
        totalCents: 9_450,
      });

      // Tirar a portuguesa: 54,00, abaixo do piso NOVO, e mesmo assim passa.
      await amend.amend(
        operador(),
        link.orderId,
        {
          items: [
            { productId: calabresa, quantity: 1 },
            { productId: guarana, quantity: 1 },
          ],
        },
        PODE_TUDO,
      );
      order = await lido(link.orderId);
      expect(order.bill!.totalCents).toBe(4_450);
      expect((await link.ticket()).discountCents).toBe(950);
    },
  );

  ti(
    'desconto do caixa trocou o do cupom: a previa bate com a conta gravada',
    async () => {
      const link = await pedidoDoLink(
        [
          { productId: calabresa, quantity: 1 },
          { productId: portuguesa, quantity: 1 },
        ],
        { subtotalCents: 9_500, discountCents: 950 },
      );
      // O caixa zerou o desconto da conta (`applyDiscount` substitui o valor).
      const before = await lido(link.orderId);
      await tenantFixture.runInTenant(() =>
        prismaControl.bill.updateMany({
          where: { tenantId, branchId, id: before.bill!.id },
          data: { discountCents: 0, totalCents: 9_500 },
        }),
      );
      const sacola = {
        items: [
          { productId: calabresa, quantity: 1 },
          { productId: portuguesa, quantity: 1 },
          { productId: guarana, quantity: 1 },
        ],
      };
      const preview = await amend.preview(
        operador(),
        link.orderId,
        sacola,
        PODE_TUDO,
      );
      await amend.amend(operador(), link.orderId, sacola, PODE_TUDO);
      const order = await lido(link.orderId);
      // A conta nao ganha desconto que o caixa tirou; o ticket segue o cupom.
      expect([order.bill!.discountCents, order.bill!.totalCents]).toEqual([
        0, 10_400,
      ]);
      expect(preview.afterCents).toBe(order.bill!.totalCents);
      expect((await link.ticket()).discountCents).toBe(1_040);
    },
  );

  ti(
    'outro operador mexeu no pedido: a sacola velha para antes da permissao',
    async () => {
      const orderId = await vender([{ productId: calabresa, quantity: 1 }]);
      const base = (await lido(orderId)).items.map((item) => item.id);
      // O gerente poe uma Coca.
      await amend.amend(
        operador(),
        orderId,
        {
          items: [
            { productId: calabresa, quantity: 1 },
            { productId: coca, quantity: 1 },
          ],
          baseItemIds: base,
        },
        PODE_TUDO,
      );
      // A outra tela, com a sacola de antes, poe um guarana: a Coca nao vira
      // retirada, e o operador nao ouve "pede permissao de cancelar".
      const velha = {
        items: [
          { productId: calabresa, quantity: 1 },
          { productId: guarana, quantity: 1 },
        ],
        baseItemIds: base,
      };
      await expect(
        amend.preview(operador(), orderId, velha, SO_ACRESCENTA),
      ).rejects.toMatchObject({ response: { code: 'ORDER_EDIT_STALE' } });
      await expect(
        amend.amend(operador(), orderId, velha, PODE_TUDO),
      ).rejects.toMatchObject({ response: { code: 'ORDER_EDIT_STALE' } });
      const order = await lido(orderId);
      expect(
        order.items
          .filter((item) => item.status !== OrderItemStatus.CANCELLED)
          .map((item) => item.productId)
          .sort(),
      ).toEqual([calabresa, coca].sort());
    },
  );

  ti('mesma sacola nao grava nada', async () => {
    const orderId = await vender([{ productId: calabresa, quantity: 1 }]);
    const before = await lido(orderId);
    await amend.amend(
      operador(),
      orderId,
      {
        items: [{ productId: calabresa, quantity: 1 }],
      },
      PODE_TUDO,
    );
    const after = await lido(orderId);
    expect(after.kitchenTickets).toHaveLength(before.kitchenTickets.length);
    expect(after.items).toHaveLength(1);
  });

  ti(
    'o pedido do painel salva o cliente uma vez e lembra o endereco da entrega',
    async () => {
      await vender([{ productId: coca, quantity: 1 }], {
        customerName: 'Mariana Lopes',
        customerPhone: '(15) 99812-3344',
      });
      // Mesmo numero com o 55 do pais: o mesmo cliente, nao um segundo.
      await vender([{ productId: coca, quantity: 1 }], {
        channel: OrderChannel.DELIVERY,
        customerName: 'Mariana',
        customerPhone: '+55 15 99812-3344',
        customerAddress: {
          label: 'Rua Humberto de Campos, 210',
          lat: -23.49,
          lng: -47.45,
        },
      });
      // Sem telefone nao ha cadastro.
      await vender([{ productId: coca, quantity: 1 }], {
        customerName: 'Joao',
      });

      const clientes = await tenantFixture.runInTenant(() =>
        prismaControl.customer.findMany({ where: { tenantId, branchId } }),
      );
      expect(clientes).toHaveLength(1);
      expect(clientes[0]).toMatchObject({
        name: 'Mariana Lopes',
        phone: '(15) 99812-3344',
      });

      const porTelefone = await tenantFixture.runInTenant(() =>
        book.suggest(operador(), branchId, '99812'),
      );
      expect(porTelefone).toEqual([
        expect.objectContaining({
          name: 'Mariana Lopes',
          lastDelivery: expect.objectContaining({
            label: 'Rua Humberto de Campos, 210',
            lat: -23.49,
            lng: -47.45,
          }) as unknown,
        }),
      ]);
      const porNome = await tenantFixture.runInTenant(() =>
        book.suggest(operador(), branchId, 'marIAna lo'),
      );
      expect(porNome.map((row) => row.name)).toEqual(['Mariana Lopes']);
    },
  );

  ti(
    'desconto SEM motivo (tela antiga da Conta) tambem nao passa dos itens ao editar',
    async () => {
      // 4500 + 1000 = 5500 de itens; desconto de 1100 gravado sem motivo.
      const orderId = await vender([
        { productId: calabresa, quantity: 1 },
        { productId: coca, quantity: 1 },
      ]);
      await tenantFixture.runInTenant(() =>
        prismaControl.bill.updateMany({
          where: { tenantId, branchId, orderId },
          data: { discountCents: 1_100, totalCents: 4_400 },
        }),
      );
      const soCoca = { items: [{ productId: coca, quantity: 1 }] };
      const error: unknown = await amend
        .amend(operador(), orderId, soCoca, PODE_TUDO)
        .then(
          () => null,
          (caught: unknown) => caught,
        );
      expect(
        (
          error as { getResponse?: () => { code?: string } } | null
        )?.getResponse?.().code,
      ).toBe('DISCOUNT_OVER_ITEMS');
    },
  );

  ti(
    'desconto do painel: tirar item que deixa o desconto maior que os itens e recusado',
    async () => {
      // 4500 + 1000 = 5500 de itens; 20% (o teto da filial) = 1100, com motivo.
      const orderId = await vender(
        [
          { productId: calabresa, quantity: 1 },
          { productId: coca, quantity: 1 },
        ],
        {
          panelAdjustments: {
            discount: { discountCents: 1_100, reason: 'CORTESIA' },
          },
        },
      );
      const antes = await lido(orderId);
      expect(antes.bill).toMatchObject({
        discountCents: 1_100,
        discountReason: 'CORTESIA',
        totalCents: 4_400,
      });

      // So a Coca (1000) sobra: o desconto de 1100 comeria a conta inteira.
      const soCoca = { items: [{ productId: coca, quantity: 1 }] };
      const codeOf = async (promise: Promise<unknown>) => {
        const error = await promise.then(
          () => null,
          (caught: unknown) => caught,
        );
        const body = (
          error as { getResponse?: () => unknown } | null
        )?.getResponse?.() as { code?: string } | undefined;
        return body?.code ?? 'PASSOU';
      };
      expect(
        await codeOf(amend.preview(operador(), orderId, soCoca, PODE_TUDO)),
      ).toBe('DISCOUNT_OVER_ITEMS');
      expect(
        await codeOf(amend.amend(operador(), orderId, soCoca, PODE_TUDO)),
      ).toBe('DISCOUNT_OVER_ITEMS');
      const depois = await lido(orderId);
      expect(depois.bill).toMatchObject({
        discountCents: 1_100,
        totalCents: 4_400,
      });
      expect(
        depois.items.filter(
          (item) => item.status !== OrderItemStatus.CANCELLED,
        ),
      ).toHaveLength(2);

      // Trocar por algo que ainda cobre o desconto continua valendo.
      await amend.amend(
        operador(),
        orderId,
        {
          items: [
            { productId: calzone, quantity: 1 },
            { productId: coca, quantity: 1 },
          ],
        },
        PODE_TUDO,
      );
      expect((await lido(orderId)).bill).toMatchObject({
        discountCents: 1_100,
        totalCents: 4_000 - 1_100,
      });
    },
  );
});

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
