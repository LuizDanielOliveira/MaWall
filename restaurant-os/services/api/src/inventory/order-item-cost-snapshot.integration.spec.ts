import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  OrderItemStatus,
  OrderStatus,
  Prisma,
  StockMovementType,
  UnitOfMeasure,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { resolveOrderItemCogs } from '../costing/cogs';
import { PrismaService } from '../database/prisma.service';
import { OrdersService } from '../orders/orders.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import { TableSessionsService } from '../table-sessions/table-sessions.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { StockService } from './stock.service';

jest.setTimeout(30_000);

/**
 * CONGELAR RECEITA, TIMING E CUSTO NO PEDIDO (P0-05, itens 8 e 9) — JORNADA.
 *
 * A jornada exata do veredito: envia um item, troca a receita/timing no meio
 * do turno, fecha a conta, e confere O QUE SAIU DO ESTOQUE e A QUE CUSTO.
 *
 * Contra a implementação anterior (receita e timing lidos VIVOS na baixa):
 *
 *   * o item enviado com carne baixava FRANGO, porque a ficha técnica mudou;
 *   * o ingrediente removido da receita nunca saía do estoque, e o saldo
 *     ficava para sempre acima do real;
 *   * o item vendido sob ON_ORDER_SENT era baixado DE NOVO no fechamento
 *     depois de o dono mudar o momento da baixa;
 *   * o CMV do razão usava a média móvel de HOJE, enquanto a margem por
 *     produto usava outro número — a divergência do item 8.
 *
 * Banco real de propósito: o congelamento é uma coluna, e o que se prova aqui
 * é que a coluna sobrevive à mudança de cadastro dentro da mesma transação de
 * venda.
 */
describe('congelamento de receita, timing e custo no item do pedido', () => {
  let prisma: PrismaService;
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
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'COGS snapshot tenant',
        slug: `cogs-snapshot-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prisma.stockMovement.deleteMany({ where: { tenantId } });
      await prisma.bill.deleteMany({ where: { tenantId } });
      await prisma.orderItem.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.recipeItem.deleteMany({ where: { tenantId } });
      await prisma.recipe.deleteMany({ where: { tenantId } });
      await prisma.product.deleteMany({ where: { tenantId } });
      await prisma.operationalAlert.deleteMany({ where: { tenantId } });
      await prisma.ingredient.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  ti(
    'pedido, sessão e conta omitem receita e custo preservando preços, modificadores e comandas',
    async () => {
      const scope = await seedBranch(prisma, tenantId);
      const ingredientId = await seedIngredient(prisma, scope, {
        name: 'Ingrediente reservado',
        stock: 10,
        costCents: 3_000,
      });
      const { productId } = await seedProduct(prisma, scope, [
        { ingredientId, quantity: 0.15 },
      ]);
      const [orderItemId] = await seedOrder(prisma, scope, [
        { productId, quantity: 1 },
      ]);
      const group = await prisma.modifierGroup.create({
        data: { ...scope, name: 'Adicionais' },
      });
      const modifier = await prisma.modifier.create({
        data: {
          ...scope,
          modifierGroupId: group.id,
          name: 'Molho',
          priceCents: 250,
        },
      });
      await prisma.orderItem.update({
        where: { id: orderItemId },
        data: {
          unitPriceCents: 3_250,
          modifiers: {
            create: {
              ...scope,
              modifierId: modifier.id,
              groupNameSnapshot: 'Adicionais',
              nameSnapshot: 'Molho',
              priceCents: 250,
              quantity: 1,
            },
          },
        },
      });
      const user = actor(scope);
      const stock = stockService(prisma, {
        allowNegativeStock: true,
        blockSaleWithoutStock: false,
        autoMarkProductUnavailableWithoutStock: false,
        stockConsumptionTiming: 'ON_BILL_CLOSED',
      });
      await prisma.$transaction((tx) =>
        stock.consumeOrderItemsAtTiming(
          tx,
          user,
          [orderItemId],
          'ON_ORDER_SENT',
        ),
      );
      const frozen = await prisma.orderItem.findFirstOrThrow({
        where: { id: orderItemId },
      });
      expect(frozen.unitCostSnapshotCents).toBe(450);
      expect(frozen.recipeSnapshot).not.toBeNull();
      const station = await prisma.kitchenStation.create({
        data: { ...scope, name: 'Cozinha' },
      });
      const ticket = await prisma.kitchenTicket.create({
        data: {
          ...scope,
          orderId: frozen.orderId,
          kitchenStationId: station.id,
          items: { create: { orderItemId } },
        },
      });
      const table = await prisma.restaurantTable.create({
        data: { ...scope, code: '01', capacity: 4 },
      });
      const tableSession = await prisma.tableSession.create({
        data: { ...scope, tableId: table.id, openedBy: user.sub },
      });
      await prisma.order.update({
        where: { id: frozen.orderId },
        data: { tableSessionId: tableSession.id },
      });
      const storedBill = await prisma.bill.create({
        data: {
          ...scope,
          tableSessionId: tableSession.id,
          subtotalCents: 3_250,
          totalCents: 3_250,
        },
      });
      await prisma.billItem.create({
        data: {
          ...scope,
          billId: storedBill.id,
          orderItemId,
          nameSnapshot: 'Prato com molho',
          quantity: 1,
          unitPriceCents: 3_250,
          totalCents: 3_250,
        },
      });

      const orders = new OrdersService(
        prisma,
        {} as AuditLogService,
        {} as RealtimeService,
        {} as SettingsService,
      );
      const detail = await orders.findOne(user, frozen.orderId);
      const sessions = new TableSessionsService(
        prisma,
        {} as AuditLogService,
        {} as RealtimeService,
        undefined,
        {} as never,
      );
      const session = await sessions.findOne(user, tableSession.id);
      const bill = await sessions.findBill(user, tableSession.id);
      expect(session.bill).toBeUndefined();
      expect(bill.totalCents).toBe(3_250);
      expect(bill.items[0].totalCents).toBe(3_250);
      for (const observed of [detail, session.orders[0]]) {
        expect(observed.kitchenTickets[0]).toMatchObject({
          id: ticket.id,
          kitchenStationId: station.id,
          status: 'OPEN',
          kitchenStation: { id: station.id, name: 'Cozinha' },
        });
      }
      const operationalItems = {
        order: detail.items[0],
        orderTicket: detail.kitchenTickets[0].items[0].orderItem,
        session: session.orders[0].items[0],
        sessionTicket: session.orders[0].kitchenTickets[0].items[0].orderItem,
        bill: bill.items[0].orderItem,
      };
      const leakedFields: string[] = [];
      for (const [source, item] of Object.entries(operationalItems)) {
        if (!item) throw new Error(`Missing operational item at ${source}`);
        expect(item.id).toBe(orderItemId);
        expect(item.quantity).toBe(1);
        expect(item.unitPriceCents).toBe(3_250);
        expect(item.product?.id).toBe(productId);
        expect(item.product?.priceCents).toBe(3_000);
        expect(item.modifiers).toEqual([
          expect.objectContaining({
            modifierId: modifier.id,
            groupNameSnapshot: 'Adicionais',
            nameSnapshot: 'Molho',
            priceCents: 250,
            quantity: 1,
          }),
        ]);
        for (const field of ['recipeSnapshot', 'unitCostSnapshotCents']) {
          if (Object.hasOwn(item, field))
            leakedFields.push(`${source}.${field}`);
        }
        if (item.product && Object.hasOwn(item.product, 'costCents')) {
          leakedFields.push(`${source}.product.costCents`);
        }
      }
      expect(leakedFields).toEqual([]);
      // The read projection must not erase the server's frozen costing evidence.
      expect(
        await prisma.orderItem.findFirstOrThrow({ where: { id: orderItemId } }),
      ).toEqual(frozen);
    },
  );

  /**
   * A JORNADA DO VEREDITO. Filial baixa no FECHAMENTO DA CONTA. O item é
   * enviado com a receita A (carne + pão). Entre o envio e o fechamento a
   * cozinha reescreve a ficha técnica para a receita B (frango + pão) e o
   * frango é mais caro. O fechamento tem de baixar CARNE, ao custo de quando
   * o prato foi vendido.
   */
  ti(
    'a baixa no fechamento usa a receita e o custo do ENVIO, não os de agora',
    async () => {
      const scope = await seedBranch(prisma, tenantId);
      const carne = await seedIngredient(prisma, scope, {
        name: 'Carne',
        stock: 10,
        costCents: 3_000,
      });
      const frango = await seedIngredient(prisma, scope, {
        name: 'Frango',
        stock: 10,
        costCents: 1_800,
      });
      const pao = await seedIngredient(prisma, scope, {
        name: 'Pão',
        stock: 100,
        unit: UnitOfMeasure.UNIT,
        costCents: 50,
      });
      const { productId, recipeId } = await seedProduct(prisma, scope, [
        { ingredientId: carne, quantity: 0.15 },
        { ingredientId: pao, quantity: 1 },
      ]);
      const [orderItemId] = await seedOrder(prisma, scope, [
        { productId, quantity: 2 },
      ]);
      const user = actor(scope);
      const service = stockService(prisma, {
        allowNegativeStock: true,
        blockSaleWithoutStock: false,
        autoMarkProductUnavailableWithoutStock: false,
        stockConsumptionTiming: 'ON_BILL_CLOSED',
      });

      // ---- ENVIO: nada baixa (a filial baixa no fechamento), mas CONGELA ----
      await prisma.$transaction(async (tx) => {
        const changes = await service.consumeOrderItemsAtTiming(
          tx,
          user,
          [orderItemId],
          'ON_ORDER_SENT',
        );
        expect(changes).toEqual([]);
      });

      const frozen = await prisma.orderItem.findFirstOrThrow({
        where: { id: orderItemId },
      });
      expect(frozen.costFrozenAt).not.toBeNull();
      expect(frozen.stockTimingSnapshot).toBe('ON_BILL_CLOSED');
      // 0,15 kg × R$ 30,00 + 1 × R$ 0,50 = R$ 5,00 por unidade.
      expect(frozen.unitCostSnapshotCents).toBe(500);
      expect(frozen.costSourceSnapshot).toBe('RECIPE');

      // ---- MEIO DO TURNO: trocam a receita e o custo dos ingredientes ------
      await prisma.recipeItem.deleteMany({
        where: { recipeId, ingredientId: carne },
      });
      await prisma.recipeItem.create({
        data: {
          tenantId: scope.tenantId,
          branchId: scope.branchId,
          recipeId,
          ingredientId: frango,
          quantity: new Prisma.Decimal(0.15),
        },
      });
      // E uma compra cara reprecificou o pão depois da venda.
      await prisma.ingredient.update({
        where: { id: pao },
        data: { averageCostCents: 400 },
      });

      // ---- FECHAMENTO DA CONTA ---------------------------------------------
      await prisma.$transaction(async (tx) => {
        await service.consumeOrderItemsAtTiming(
          tx,
          user,
          [orderItemId],
          'ON_BILL_CLOSED',
        );
      });

      const movements = await prisma.stockMovement.findMany({
        where: { referenceId: orderItemId, type: 'SALE_CONSUMPTION' },
        orderBy: { createdAt: 'asc' },
      });

      // Saiu CARNE, não frango. Este é o RED: antes saía frango.
      const porIngrediente = new Map(
        movements.map((movement) => [movement.ingredientId, movement]),
      );
      expect([...porIngrediente.keys()].sort()).toEqual([carne, pao].sort());
      expect(porIngrediente.has(frango)).toBe(false);

      expect(Number(porIngrediente.get(carne)!.quantity)).toBeCloseTo(-0.3, 6);
      expect(porIngrediente.get(carne)!.unitCostCents).toBe(3_000);
      // O pão saiu ao custo do ENVIO (R$ 0,50), não ao de agora (R$ 4,00).
      expect(porIngrediente.get(pao)!.unitCostCents).toBe(50);

      // O saldo físico bate com o que foi realmente consumido.
      const saldoCarne = await prisma.ingredient.findFirstOrThrow({
        where: { id: carne },
      });
      const saldoFrango = await prisma.ingredient.findFirstOrThrow({
        where: { id: frango },
      });
      expect(Number(saldoCarne.currentStock)).toBeCloseTo(9.7, 6);
      expect(Number(saldoFrango.currentStock)).toBe(10);

      // ---- ITEM 8: UMA BASE DE CUSTO POR UNIDADE ----------------------------
      // O custo unitário que o razão gravou (e que soma em
      // `overview.inventory.cmvCents`) é o MESMO COGS congelado que
      // `products[].costCents` usa. Era esta a divergência.
      //
      // Escopo da garantia: a BASE POR UNIDADE, não os agregados. Aqui os dois
      // fecham porque é UM item, com receita, na mesma janela. Os agregados
      // continuam diferindo por escopo e cobertura — ver o cabeçalho de
      // `src/costing/cogs.ts` e o describe "os agregados divergem" em
      // `cogs-authority.spec.ts`.
      const cmvDoRazao = movements.reduce(
        (total, movement) => total + (movement.totalCostCents ?? 0),
        0,
      );
      const item = await prisma.orderItem.findFirstOrThrow({
        where: { id: orderItemId },
        select: {
          quantity: true,
          unitCostSnapshotCents: true,
          costSourceSnapshot: true,
          product: {
            select: {
              costCents: true,
              recipe: {
                select: {
                  items: {
                    select: {
                      ingredientId: true,
                      quantity: true,
                      ingredient: {
                        select: { name: true, averageCostCents: true },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });
      const cogs = resolveOrderItemCogs(item);
      expect(cogs.source).toBe('FROZEN');
      expect(cogs.unitCostCents * item.quantity).toBe(cmvDoRazao);
      expect(cmvDoRazao).toBe(1_000);
    },
  );

  /**
   * TIMING TROCADO NO MEIO DO TURNO. Filial baixa no ENVIO; o item é enviado
   * e baixado. O dono então muda para ON_BILL_CLOSED. O fechamento NÃO pode
   * baixar de novo — antes, o gate lia a config viva e o segundo evento
   * casava.
   */
  ti(
    'trocar o momento da baixa depois do envio não rebaixa nem some com o item',
    async () => {
      const scope = await seedBranch(prisma, tenantId);
      const carne = await seedIngredient(prisma, scope, {
        name: 'Carne',
        stock: 10,
        costCents: 3_000,
      });
      const { productId } = await seedProduct(prisma, scope, [
        { ingredientId: carne, quantity: 0.2 },
      ]);
      const [orderItemId] = await seedOrder(prisma, scope, [
        { productId, quantity: 1 },
      ]);
      const user = actor(scope);

      // Turno começa baixando no ENVIO.
      const noEnvio = stockService(prisma, {
        allowNegativeStock: true,
        blockSaleWithoutStock: false,
        autoMarkProductUnavailableWithoutStock: false,
        stockConsumptionTiming: 'ON_ORDER_SENT',
      });
      await prisma.$transaction(async (tx) => {
        const changes = await noEnvio.consumeOrderItemsAtTiming(
          tx,
          user,
          [orderItemId],
          'ON_ORDER_SENT',
        );
        expect(changes).toHaveLength(1);
      });

      // Dono troca a configuração da filial no meio do turno.
      const noFechamento = stockService(prisma, {
        allowNegativeStock: true,
        blockSaleWithoutStock: false,
        autoMarkProductUnavailableWithoutStock: false,
        stockConsumptionTiming: 'ON_BILL_CLOSED',
      });
      await prisma.$transaction(async (tx) => {
        const changes = await noFechamento.consumeOrderItemsAtTiming(
          tx,
          user,
          [orderItemId],
          'ON_BILL_CLOSED',
        );
        expect(changes).toEqual([]);
      });

      const movements = await prisma.stockMovement.count({
        where: {
          referenceId: orderItemId,
          type: StockMovementType.SALE_CONSUMPTION,
        },
      });
      expect(movements).toBe(1);
      const saldo = await prisma.ingredient.findFirstOrThrow({
        where: { id: carne },
      });
      expect(Number(saldo.currentStock)).toBeCloseTo(9.8, 6);
    },
  );

  /**
   * O CAMINHO INVERSO, que era o pior: filial baixa no FECHAMENTO, o item é
   * enviado, e o dono muda para ON_ORDER_SENT antes de a conta fechar. Com o
   * gate da filial, o fechamento não casava mais e o envio já tinha passado —
   * o ingrediente nunca saía do razão. Com o timing congelado, o item continua
   * respondendo ao fechamento, que é o regime sob o qual ele foi vendido.
   */
  ti(
    'item vendido sob ON_BILL_CLOSED ainda baixa depois de a filial mudar para ON_ORDER_SENT',
    async () => {
      const scope = await seedBranch(prisma, tenantId);
      const carne = await seedIngredient(prisma, scope, {
        name: 'Carne',
        stock: 10,
        costCents: 3_000,
      });
      const { productId } = await seedProduct(prisma, scope, [
        { ingredientId: carne, quantity: 0.25 },
      ]);
      const [orderItemId] = await seedOrder(prisma, scope, [
        { productId, quantity: 1 },
      ]);
      const user = actor(scope);

      const noFechamento = stockService(prisma, {
        allowNegativeStock: true,
        blockSaleWithoutStock: false,
        autoMarkProductUnavailableWithoutStock: false,
        stockConsumptionTiming: 'ON_BILL_CLOSED',
      });
      await prisma.$transaction(async (tx) => {
        await noFechamento.consumeOrderItemsAtTiming(
          tx,
          user,
          [orderItemId],
          'ON_ORDER_SENT',
        );
      });

      const noEnvio = stockService(prisma, {
        allowNegativeStock: true,
        blockSaleWithoutStock: false,
        autoMarkProductUnavailableWithoutStock: false,
        stockConsumptionTiming: 'ON_ORDER_SENT',
      });
      await prisma.$transaction(async (tx) => {
        const changes = await noEnvio.consumeOrderItemsAtTiming(
          tx,
          user,
          [orderItemId],
          'ON_BILL_CLOSED',
        );
        expect(changes).toHaveLength(1);
      });

      const saldo = await prisma.ingredient.findFirstOrThrow({
        where: { id: carne },
      });
      expect(Number(saldo.currentStock)).toBeCloseTo(9.75, 6);
    },
  );

  /** Reenviar não recongela: o primeiro congelamento vence, sempre. */
  ti(
    'o primeiro congelamento vence — reenvio não reescreve o snapshot',
    async () => {
      const scope = await seedBranch(prisma, tenantId);
      const carne = await seedIngredient(prisma, scope, {
        name: 'Carne',
        stock: 10,
        costCents: 3_000,
      });
      const { productId } = await seedProduct(prisma, scope, [
        { ingredientId: carne, quantity: 0.1 },
      ]);
      const [orderItemId] = await seedOrder(prisma, scope, [
        { productId, quantity: 1 },
      ]);
      const user = actor(scope);
      const service = stockService(prisma, {
        allowNegativeStock: true,
        blockSaleWithoutStock: false,
        autoMarkProductUnavailableWithoutStock: false,
        stockConsumptionTiming: 'ON_BILL_CLOSED',
      });

      await prisma.$transaction((tx) =>
        service.freezeConsumptionSnapshot(tx, user, [orderItemId]),
      );
      const primeiro = await prisma.orderItem.findFirstOrThrow({
        where: { id: orderItemId },
      });

      await prisma.ingredient.update({
        where: { id: carne },
        data: { averageCostCents: 9_000 },
      });
      await prisma.$transaction((tx) =>
        service.freezeConsumptionSnapshot(tx, user, [orderItemId]),
      );

      const segundo = await prisma.orderItem.findFirstOrThrow({
        where: { id: orderItemId },
      });
      expect(segundo.unitCostSnapshotCents).toBe(
        primeiro.unitCostSnapshotCents,
      );
      expect(segundo.costFrozenAt).toEqual(primeiro.costFrozenAt);
      expect(segundo.unitCostSnapshotCents).toBe(300);
    },
  );

  /**
   * Prato sem receita e sem custo manual congela DESCONHECIDO — nunca zero.
   * Custo zero vira margem de 100% no relatório do dono.
   */
  ti('prato sem custo em nenhum degrau congela DESCONHECIDO', async () => {
    const scope = await seedBranch(prisma, tenantId);
    const productId = randomUUID();
    await prisma.product.create({
      data: {
        id: productId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        name: 'Água sem custo',
        priceCents: 800,
        costCents: 0,
      },
    });
    const [orderItemId] = await seedOrder(prisma, scope, [
      { productId, quantity: 1 },
    ]);
    const user = actor(scope);
    const service = stockService(prisma, {
      allowNegativeStock: true,
      blockSaleWithoutStock: false,
      autoMarkProductUnavailableWithoutStock: false,
      stockConsumptionTiming: 'ON_ORDER_SENT',
    });

    await prisma.$transaction((tx) =>
      service.consumeOrderItemsAtTiming(
        tx,
        user,
        [orderItemId],
        'ON_ORDER_SENT',
      ),
    );

    const item = await prisma.orderItem.findFirstOrThrow({
      where: { id: orderItemId },
    });
    expect(item.costSourceSnapshot).toBe('UNKNOWN');
    expect(item.unitCostSnapshotCents).toBeNull();
    expect(item.recipeSnapshot).toBeNull();
  });

  /**
   * RECEITA CADASTRADA, INGREDIENTES AINDA SEM PREÇO.
   *
   * O caso COMUM de quem monta a ficha técnica antes de precificar o estoque:
   * `Ingredient.averageCostCents` é `@default(0)` e `StockService.manualIn`
   * preserva o zero quando a entrada não traz preço unitário.
   *
   * O degrau RECIPE respondia `{ 0, known: true }`, atropelava o custo manual
   * válido e — como FROZEN é autoridade PERMANENTE — fossilizava o zero: nem a
   * receita corrigida amanhã alcançaria aquele item. Aqui, ponta a ponta e com
   * banco de verdade, o congelamento tem que cair para MANUAL.
   */
  ti(
    'receita com ingredientes sem preço congela o custo MANUAL, não um zero',
    async () => {
      const scope = await seedBranch(prisma, tenantId);
      const carne = await seedIngredient(prisma, scope, {
        name: 'Carne sem preço',
        stock: 10,
        costCents: 0,
      });
      const { productId } = await seedProduct(
        prisma,
        scope,
        [{ ingredientId: carne, quantity: 0.2 }],
        1_200,
      );
      const [orderItemId] = await seedOrder(prisma, scope, [
        { productId, quantity: 1 },
      ]);
      const user = actor(scope);
      const service = stockService(prisma, {
        allowNegativeStock: true,
        blockSaleWithoutStock: false,
        autoMarkProductUnavailableWithoutStock: false,
        stockConsumptionTiming: 'ON_ORDER_SENT',
      });

      await prisma.$transaction((tx) =>
        service.consumeOrderItemsAtTiming(
          tx,
          user,
          [orderItemId],
          'ON_ORDER_SENT',
        ),
      );

      const item = await prisma.orderItem.findFirstOrThrow({
        where: { id: orderItemId },
      });
      expect(item.costSourceSnapshot).toBe('MANUAL');
      expect(item.unitCostSnapshotCents).toBe(1_200);
      // As LINHAS continuam congeladas: a baixa precisa saber O QUE consumir,
      // mesmo sem saber quanto custou.
      expect(item.recipeSnapshot).not.toBeNull();
    },
  );
});

// ---------------------------------------------------------------------------

type Scope = { tenantId: string; branchId: string };

async function seedBranch(
  prisma: PrismaService,
  tenantId: string,
): Promise<Scope> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `cogs-snapshot-branch-${randomUUID()}`,
    },
  });
  return { tenantId, branchId };
}

async function seedIngredient(
  prisma: PrismaService,
  scope: Scope,
  options: {
    name: string;
    stock: number;
    costCents: number;
    unit?: UnitOfMeasure;
  },
) {
  const id = randomUUID();
  await prisma.ingredient.create({
    data: {
      id,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      name: options.name,
      unit: options.unit ?? UnitOfMeasure.KG,
      currentStock: new Prisma.Decimal(options.stock),
      minimumStock: new Prisma.Decimal(0),
      averageCostCents: options.costCents,
    },
  });
  return id;
}

async function seedProduct(
  prisma: PrismaService,
  scope: Scope,
  lines: Array<{ ingredientId: string; quantity: number }>,
  manualCostCents = 0,
) {
  const productId = randomUUID();
  const recipeId = randomUUID();
  await prisma.product.create({
    data: {
      id: productId,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      name: `Prato ${productId.slice(0, 8)}`,
      priceCents: 3_000,
      costCents: manualCostCents,
    },
  });
  await prisma.recipe.create({
    data: {
      id: recipeId,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      productId,
    },
  });
  for (const line of lines) {
    await prisma.recipeItem.create({
      data: {
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        recipeId,
        ingredientId: line.ingredientId,
        quantity: new Prisma.Decimal(line.quantity),
      },
    });
  }
  return { productId, recipeId };
}

async function seedOrder(
  prisma: PrismaService,
  scope: Scope,
  lines: Array<{ productId: string; quantity: number }>,
) {
  const orderId = randomUUID();
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId: scope.tenantId,
      branchId: scope.branchId,
      status: OrderStatus.SENT,
      createdBy: 'integration-actor',
    },
  });

  const orderItemIds: string[] = [];
  for (const line of lines) {
    const orderItemId = randomUUID();
    await prisma.orderItem.create({
      data: {
        id: orderItemId,
        tenantId: scope.tenantId,
        branchId: scope.branchId,
        orderId,
        productId: line.productId,
        quantity: line.quantity,
        unitPriceCents: 3_000,
        status: OrderItemStatus.SENT,
      },
    });
    orderItemIds.push(orderItemId);
  }
  return orderItemIds;
}

function stockService(
  prisma: PrismaService,
  branchSettings: Record<string, unknown>,
) {
  return new StockService(
    prisma,
    {
      create: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService,
    { emitToBranch: jest.fn() } as unknown as RealtimeService,
    {
      ensureBranchSettings: jest.fn().mockResolvedValue(branchSettings),
    } as unknown as SettingsService,
  );
}

function actor(scope: Scope): JwtPayload {
  return {
    sub: 'integration-actor',
    tenantId: scope.tenantId,
    branchId: scope.branchId,
    email: 'custo@mawall.invalid',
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
