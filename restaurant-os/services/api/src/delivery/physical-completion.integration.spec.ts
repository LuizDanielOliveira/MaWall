import { randomUUID } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  OrderItemStatus,
  Prisma,
  StockMovementType,
  UnitOfMeasure,
} from '@prisma/client';
import type { Namespace } from 'socket.io';
import {
  AuditLogService,
  type CreateAuditLogInput,
} from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import type { TenantContextService } from '../database/tenant-context.service';
import { runCriticalPublicCommand } from '../domain-events/critical-command';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { StockService } from '../inventory/stock.service';
import { KitchenService } from '../kitchen/kitchen.service';
import { OperationalAlertsService } from '../operational-alerts/operational-alerts.service';
import { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import { purgeDeliveryRunReceiptRevisionsForTest } from '../testing/delivery-run-receipt-revisions';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { CourierLinkGuard, type CourierRunRequest } from './courier-link.guard';
import { CourierLinkPublicController } from './courier-link-public.controller';
import { CourierLinkService } from './courier-link.service';
import { DeliveryController } from './delivery.controller';
import { DeliveryRunService } from './delivery-run.service';
import { DeliveryService } from './delivery.service';

jest.setTimeout(90_000);

const ORIGIN = 'https://pedir.mawall.test';
const SEGREDO = 'segredo-de-teste-da-conclusao-fisica';
const TOTAL_CENTS = 3_000;
const ESTOQUE_INICIAL = 10;
let guardContext: TenantContextService;

/**
 * V3-PHY01 — A ENTREGA FISICA CONCLUI A OPERACAO ANTES DO RECOLHIMENTO.
 *
 * O roteiro V3 (secao 4.1) pede o teste central no momento certo: um pedido
 * do link publico, em corrida, cozinha pronta, pagamento NA PORTA e estoque
 * `ON_ITEM_DELIVERED`. So o "Entreguei" do motoboy acontece. ANTES de
 * qualquer baixa ou recolhimento, a entrega, o pedido, os itens, a comanda e
 * o estoque ja precisam estar certos — e o dinheiro, intacto: entregar nao e
 * receber.
 *
 * Ate a V3 a conclusao do pedido e a baixa de estoque da entrega moravam so
 * em `settleDeliveryWithin` (a baixa do operador ou o Recolher). Com caixa
 * fechado ou pagamento nao recebido, o pedido ficava "pronto" para sempre
 * enquanto o cliente ja via "Entregue".
 */
describe('Entreguei conclui o pedido e o estoque antes do recolhimento (integracao)', () => {
  let prisma: PrismaService;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  guardContext = harness.tenantContext;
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
        name: 'Conclusao fisica',
        slug: `conclusao-fisica-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    // O recibo da corrida (Entregas V3 6.1) e so de acrescimo e RESTRICT para
    // a corrida: sai antes dela, pelo atalho que so existe no banco descartavel.
    await purgeDeliveryRunReceiptRevisionsForTest(tenantId);
    await tenantFixture.runInTenant(async () => {
      await prisma.stockMovement.deleteMany({ where: { tenantId } });
      await prisma.operationalAlert.deleteMany({ where: { tenantId } });
      await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
      await prisma.cashRegister.deleteMany({ where: { tenantId } });
      await prisma.kitchenTicket.deleteMany({ where: { tenantId } });
      await prisma.publicOrderTicket.deleteMany({ where: { tenantId } });
      await prisma.bill.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.deliveryRun.deleteMany({ where: { tenantId } });
      await prisma.courierRunToken.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.orderItem.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.recipeItem.deleteMany({ where: { tenantId } });
      await prisma.recipe.deleteMany({ where: { tenantId } });
      await prisma.product.deleteMany({ where: { tenantId } });
      await prisma.kitchenStation.deleteMany({ where: { tenantId } });
      await prisma.ingredient.deleteMany({ where: { tenantId } });
      await prisma.auditLog.deleteMany({ where: { tenantId } });
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.eventStoreEntry.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  ti(
    'V3-PHY01: so o Entreguei do portal — entrega, pedido, itens, comanda e estoque certos; dinheiro intacto',
    async () => {
      const fixture = await seed(prisma, tenantId);
      const { links } = buildServices(prisma);
      const issued = await links.issue(actor(fixture), fixture.courierId);
      const run = await resolve(
        new CourierLinkGuard(prisma, guardContext),
        issued.href.slice(issued.href.lastIndexOf('/') + 1),
      );

      const entregueEm = new Date();
      await links.reportDelivered(run, fixture.deliveryId, entregueEm);

      // A entrega: fato fisico gravado, dinheiro nao.
      await expect(
        prisma.deliveryOrder.findFirstOrThrow({
          where: { id: fixture.deliveryId, tenantId },
        }),
      ).resolves.toMatchObject({
        status: 'DELIVERED',
        deliveredAt: entregueEm,
        settledAt: null,
        paymentStatus: 'PENDING',
      });

      // O PEDIDO E OS ITENS: concluidos pela entrega fisica, sem baixa.
      await expect(
        prisma.order.findFirstOrThrow({
          where: { id: fixture.orderId, tenantId },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: 'DELIVERED' });
      const item = await prisma.orderItem.findFirstOrThrow({
        where: { id: fixture.orderItemId, tenantId },
        select: { status: true, stockConsumedAt: true },
      });
      expect(item.status).toBe(OrderItemStatus.DELIVERED);
      expect(item.stockConsumedAt).not.toBeNull();
      await expect(
        prisma.kitchenTicket.findFirstOrThrow({
          where: { id: fixture.ticketId, tenantId },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: 'DELIVERED' });

      // O ESTOQUE: um movimento de venda por item, no timing da entrega.
      const movimentos = await prisma.stockMovement.findMany({
        where: {
          tenantId,
          type: StockMovementType.SALE_CONSUMPTION,
          referenceId: fixture.orderItemId,
        },
      });
      expect(movimentos).toHaveLength(1);
      const insumo = await prisma.ingredient.findFirstOrThrow({
        where: { id: fixture.ingredientId, tenantId },
        select: { currentStock: true },
      });
      expect(Number(insumo.currentStock)).toBe(ESTOQUE_INICIAL - 1);

      // O DINHEIRO: nenhum recebimento criado pelo gesto de entregar.
      await expect(
        prisma.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      await expect(
        prisma.bill.findFirstOrThrow({
          where: { orderId: fixture.orderId, tenantId },
          select: { status: true, paidCents: true },
        }),
      ).resolves.toEqual({ status: 'OPEN', paidCents: 0 });
    },
  );

  ti(
    'V3-PHY01 (autoria, journal e Recolher): o motoboy assina a baixa, um evento de cada, e o dinheiro so entra no Recolher — sem baixar de novo',
    async () => {
      const f = await seed(prisma, tenantId);
      const s = buildServices(prisma);
      const run = await courierRun(s.links, f);
      const entregueEm = new Date();
      await s.links.reportDelivered(run, f.deliveryId, entregueEm);

      // A AUTORIA: o movimento e do motoboy (`courier:<id>`), nunca de um
      // operador fabricado.
      const [movimento] = await prisma.stockMovement.findMany({
        where: { tenantId, type: StockMovementType.SALE_CONSUMPTION },
      });
      expect(movimento.createdBy).toBe(`courier:${f.courierId}`);

      // O JOURNAL: um evento de cada, no mesmo commit do fato.
      expect(await eventTypes(prisma, tenantId, f)).toEqual({
        order: ['order.item.delivered', 'order.status.changed'],
        delivery: ['delivery.physical_effects.applied'],
      });
      const [aplicado] = await prisma.eventStoreEntry.findMany({
        where: {
          tenantId,
          aggregateType: 'DeliveryOrder',
          aggregateId: f.deliveryId,
        },
      });
      expect(aplicado.createdBy).toBe(`courier:${f.courierId}`);
      expect(aplicado.payload).toMatchObject({
        deliveryId: f.deliveryId,
        orderId: f.orderId,
        physicalDeliveredAt: entregueEm.toISOString(),
        source: 'COURIER_LINK',
        actorKind: 'COURIER',
        concludedItemIds: [f.orderItemId],
        consumedItemIds: [f.orderItemId],
        pending: null,
      });
      // Sem dado pessoal no evento.
      expect(JSON.stringify(aplicado.payload)).not.toMatch(
        /Cliente|11999990000|Rua Um/,
      );
      // Nenhum caixa, nenhum recebimento: entregar nao e receber.
      await expect(
        prisma.cashRegister.count({ where: { tenantId } }),
      ).resolves.toBe(0);

      // O RECOLHER COM O CAIXA FECHADO: a volta registrada, o dinheiro
      // pendente — e nada de estoque de novo.
      const fechado = await s.runs.readRun(tenantId, f.branchId, f.runId);
      const pendente = await s.runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(fechado),
        actor(f),
        `recolhe-${randomUUID()}`,
        fechado.version,
      );
      expect(pendente).toMatchObject({
        settlement: 'PENDING',
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
      });
      expect(await saleMovements(prisma, tenantId)).toBe(1);
      await expect(
        prisma.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(0);

      // O CAIXA ABRE E O RECOLHER ACERTA: o dinheiro entra, a conta fecha, e
      // o estoque continua com UM movimento.
      await openCashRegister(prisma, f);
      const aberto = await s.runs.readRun(tenantId, f.branchId, f.runId);
      const acertado = await s.runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(aberto),
        actor(f),
        `recolhe-${randomUUID()}`,
        aberto.version,
      );
      expect(acertado).toMatchObject({ settlement: 'SETTLED', closed: true });
      const pagamentos = await prisma.externalPaymentRecord.findMany({
        where: { tenantId },
      });
      expect(pagamentos).toHaveLength(1);
      expect(pagamentos[0].amountCents).toBe(TOTAL_CENTS);
      await expect(
        prisma.bill.findFirstOrThrow({
          where: { orderId: f.orderId, tenantId },
          select: { status: true, paidCents: true },
        }),
      ).resolves.toEqual({ status: 'CLOSED', paidCents: TOTAL_CENTS });
      expect(await saleMovements(prisma, tenantId)).toBe(1);
      expect(await stockOf(prisma, f)).toBe(ESTOQUE_INICIAL - 1);
      // O Recolher nao conclui de novo nem regrava o evento do fato.
      expect(await eventTypes(prisma, tenantId, f)).toEqual({
        order: ['order.item.delivered', 'order.status.changed'],
        delivery: ['delivery.physical_effects.applied'],
      });
    },
  );

  ti(
    'V3-PHY02: ON_BILL_CLOSED nao e antecipado — o toque conclui, a baixa espera o fechamento financeiro',
    async () => {
      const f = await seed(prisma, tenantId, {
        items: [{ timing: 'ON_BILL_CLOSED' }],
      });
      const s = buildServices(prisma);
      const run = await courierRun(s.links, f);
      await s.links.reportDelivered(run, f.deliveryId, new Date());

      const item = await prisma.orderItem.findFirstOrThrow({
        where: { id: f.orderItemId, tenantId },
        select: { status: true, stockConsumedAt: true },
      });
      expect(item.status).toBe(OrderItemStatus.DELIVERED);
      expect(item.stockConsumedAt).toBeNull();
      expect(await saleMovements(prisma, tenantId)).toBe(0);
      expect(await stockOf(prisma, f)).toBe(ESTOQUE_INICIAL);

      // O FECHAMENTO da conta e o momento financeiro: e ai que baixa.
      await openCashRegister(prisma, f);
      await s.delivery.completeDelivery(
        tenantId,
        f.branchId,
        f.deliveryId,
        { paymentMethod: 'CASH', tenderedCents: TOTAL_CENTS },
        actor(f),
        `baixa-${randomUUID()}`,
      );
      expect(await saleMovements(prisma, tenantId)).toBe(1);
      expect(await stockOf(prisma, f)).toBe(ESTOQUE_INICIAL - 1);
    },
  );

  ti(
    'V3-PHY02: consumo ja feito no envio ou no pronto nao se repete; pedido misto baixa so o que e da entrega',
    async () => {
      const f = await seed(prisma, tenantId, {
        items: [
          { timing: 'ON_ITEM_DELIVERED' },
          { timing: 'ON_BILL_CLOSED' },
          { timing: 'ON_ORDER_SENT', consumed: true },
          { timing: 'ON_ITEM_READY', consumed: true },
        ],
      });
      const s = buildServices(prisma);
      const run = await courierRun(s.links, f);
      // Dois ja baixados na producao: dois movimentos e o saldo ja em 8.
      expect(await saleMovements(prisma, tenantId)).toBe(2);
      expect(await stockOf(prisma, f)).toBe(ESTOQUE_INICIAL - 2);

      await s.links.reportDelivered(run, f.deliveryId, new Date());

      const [entrega, fechamento, envio, pronto] = f.orderItemIds;
      const itens = await prisma.orderItem.findMany({
        where: { tenantId, orderId: f.orderId },
        select: { id: true, status: true, stockConsumedAt: true },
      });
      // Todos concluidos pela entrega fisica.
      expect(itens.every((i) => i.status === OrderItemStatus.DELIVERED)).toBe(
        true,
      );
      const porId = new Map(itens.map((i) => [i.id, i]));
      expect(porId.get(entrega)?.stockConsumedAt).not.toBeNull();
      expect(porId.get(fechamento)?.stockConsumedAt).toBeNull();
      // UM movimento novo, e so do item da entrega.
      const movimentos = await prisma.stockMovement.findMany({
        where: { tenantId, type: StockMovementType.SALE_CONSUMPTION },
        select: { referenceId: true },
      });
      expect(movimentos.map((m) => m.referenceId).sort()).toEqual(
        [entrega, envio, pronto].sort(),
      );
      expect(await stockOf(prisma, f)).toBe(ESTOQUE_INICIAL - 3);
    },
  );

  ti(
    'V3-PHY03: a mesma chave devolve o recibo sem rodar o handler; outra chave nao produz efeito novo',
    async () => {
      const f = await seed(prisma, tenantId);
      const s = buildServices(prisma);
      const run = await courierRun(s.links, f);
      const chave = `courier.delivered.${f.deliveryId}`;

      const primeiro = await s.portal.delivered(run, f.deliveryId, {}, chave);
      const depoisDoPrimeiro = await snapshot(prisma, tenantId, f);
      expect(depoisDoPrimeiro.movimentos).toBe(1);
      // O desfecho de quem executou (Entregas V3 3.1).
      expect(primeiro.command.outcome).toBe('applied');

      // A RETENTATIVA DO MESMO TOQUE: o kernel rele o recibo; o handler nao
      // roda.
      const handler = jest.spyOn(s.links, 'reportDelivered');
      const replay = await s.portal.delivered(run, f.deliveryId, {}, chave);
      expect(handler).not.toHaveBeenCalled();
      expect(await snapshot(prisma, tenantId, f)).toEqual(depoisDoPrimeiro);
      expect(replay.command.outcome).toBe('replayed');

      // OUTRA CHAVE (outro aparelho, tela recarregada): o handler roda, mas a
      // parada ja relatada nao reabre nada.
      const outra = await s.portal.delivered(
        run,
        f.deliveryId,
        {},
        `outra-${randomUUID()}`,
      );
      expect(handler).toHaveBeenCalledTimes(1);
      expect(await snapshot(prisma, tenantId, f)).toEqual(depoisDoPrimeiro);
      expect(outra.command.outcome).toBe('already-applied');
      // Nada mudou depois do primeiro toque: as tres respostas carregam a
      // MESMA revisao, lida depois de cada commit.
      expect(replay.sync.revision).toBe(primeiro.sync.revision);
      expect(outra.sync.revision).toBe(primeiro.sync.revision);
      handler.mockRestore();
    },
  );

  ti(
    'V3-PHY04: rollback do kernel depois do handler — nenhum aviso, nenhum evento, nada gravado; a retentativa emite UMA vez',
    async () => {
      const f = await seed(prisma, tenantId);
      const emits: EmitRecord[] = [];
      const realtime = new RealtimeService(prisma);
      realtime.bindNamespace(fakeNamespace(emits));
      const s = buildServices(prisma, { realtime, realAudit: true });
      const run = await courierRun(s.links, f);
      const chave = `courier.delivered.${f.deliveryId}`;
      const comando = (handler: () => Promise<unknown>) =>
        runCriticalPublicCommand(
          s.idempotency,
          { tenantId, branchId: f.branchId },
          {
            scope: 'courier-run.delivered',
            key: chave,
            request: { deliveryId: f.deliveryId, courierId: f.courierId },
            resourceType: 'CourierRunToken',
            resourceId: run.linkId,
            serializeResult: () => ({ ok: true }),
            replayResult: () => ({ ok: true }),
            handler,
          },
        );
      const antes = await snapshot(prisma, tenantId, f);

      await expect(
        comando(async () => {
          await s.links.reportDelivered(run, f.deliveryId, new Date());
          throw new Error('falha depois do handler');
        }),
      ).rejects.toThrow('falha depois do handler');
      await flush();

      // NENHUMA tela recebeu sucesso de um fato revertido.
      expect(emits).toEqual([]);
      // Nada gravado: fato, conclusao, estoque, journal de dominio, outbox,
      // alerta e trilha revertidos juntos.
      expect(await snapshot(prisma, tenantId, f)).toEqual(antes);
      await expect(
        prisma.eventStoreEntry.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      await expect(
        prisma.outboxEvent.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      await expect(
        prisma.auditLog.count({
          where: { tenantId, action: 'stock.consumed_by_order' },
        }),
      ).resolves.toBe(0);
      // O journal do comando ficou FAILED, pronto para a mesma chave.
      await expect(
        prisma.idempotencyKey.findFirstOrThrow({
          where: { tenantId, key: chave },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: 'FAILED' });

      // A RETENTATIVA COM A MESMA CHAVE: aplica, e cada aviso sai UMA vez,
      // depois do commit.
      await comando(() =>
        s.links.reportDelivered(run, f.deliveryId, new Date()),
      );
      await flush();
      const depois = await snapshot(prisma, tenantId, f);
      expect(depois).toMatchObject({
        entrega: 'DELIVERED',
        pedido: 'DELIVERED',
        item: 'DELIVERED',
        comanda: 'DELIVERED',
        movimentos: 1,
        estoque: ESTOQUE_INICIAL - 1,
      });
      const contagem = (event: string) =>
        emits.filter((emit) => emit.event === event).length;
      expect(contagem('delivery.updated')).toBe(1);
      expect(contagem('kitchen.ticket.delivered')).toBe(1);
      expect(contagem('order.updated')).toBe(1);
      expect(contagem('stock.updated')).toBe(1);
      // A cozinha recebe pela sala da FILIAL (sem `delivery.view`); o pedido
      // pela sala de `order.view`.
      expect(
        emits.find((emit) => emit.event === 'kitchen.ticket.delivered')?.rooms,
      ).toEqual([`tenant:${tenantId}:branch:${f.branchId}`]);
      expect(
        emits.find((emit) => emit.event === 'order.updated')?.rooms,
      ).toEqual([
        `tenant:${tenantId}:branch:${f.branchId}:permission:order.view`,
      ]);
      await expect(
        prisma.idempotencyKey.findFirstOrThrow({
          where: { tenantId, key: chave },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: 'COMPLETED' });
    },
  );

  ti(
    'V3-PHY05: piso de estoque depois do fato — conclui, nao baixa, pendencia e alerta; entrada + recuperacao resolvem',
    async () => {
      const f = await seed(prisma, tenantId, { stock: 0 });
      const s = buildServices(prisma, {
        settings: { allowNegativeStock: false },
      });
      const run = await courierRun(s.links, f);
      await s.portal.delivered(
        run,
        f.deliveryId,
        {},
        `courier.delivered.${f.deliveryId}`,
      );

      // O FATO FICA e a comida conclui: uma inconsistencia contabil nao
      // autoriza inventar que o cliente nao recebeu.
      expect(await snapshot(prisma, tenantId, f)).toMatchObject({
        entrega: 'DELIVERED',
        pedido: 'DELIVERED',
        item: 'DELIVERED',
        comanda: 'DELIVERED',
        movimentos: 0,
        estoque: 0,
      });
      const item = await prisma.orderItem.findFirstOrThrow({
        where: { id: f.orderItemId, tenantId },
        select: { stockConsumedAt: true },
      });
      expect(item.stockConsumedAt).toBeNull();
      // A PENDENCIA, duravel: evento e alerta, sem dado pessoal.
      expect((await eventTypes(prisma, tenantId, f)).delivery).toEqual([
        'delivery.physical_effects.pending',
      ]);
      const alerta = await prisma.operationalAlert.findFirstOrThrow({
        where: {
          tenantId,
          type: 'DELIVERY_PHYSICAL_EFFECT_PENDING',
          entityId: f.deliveryId,
        },
      });
      expect(alerta).toMatchObject({ status: 'OPEN', severity: 'CRITICAL' });
      expect(alerta.metadata).toMatchObject({
        reason: 'STOCK_FLOOR',
        shortages: [
          {
            ingredientId: f.ingredientId,
            required: '1',
            available: '0',
          },
        ],
      });
      expect(JSON.stringify(alerta)).not.toMatch(/Cliente|11999990000|Rua Um/);

      // A RECUPERACAO CANONICA: entrada do insumo e reaplicar pela Central.
      await s.stock.manualIn(actor(f), {
        ingredientId: f.ingredientId,
        quantity: 5,
      });
      const recibo = await s.central.applyPhysicalEffects(
        actor(f),
        f.deliveryId,
        `reaplicar-${randomUUID()}`,
      );
      expect(recibo).toMatchObject({
        ok: true,
        consumedItemCount: 1,
        pending: null,
      });
      expect(await saleMovements(prisma, tenantId)).toBe(1);
      expect(await stockOf(prisma, f)).toBe(4);
      await expect(
        prisma.operationalAlert.findFirstOrThrow({
          where: { id: alerta.id, tenantId },
          select: { status: true, autoResolved: true },
        }),
      ).resolves.toEqual({ status: 'RESOLVED', autoResolved: true });
      expect((await eventTypes(prisma, tenantId, f)).delivery).toEqual([
        'delivery.physical_effects.pending',
        'delivery.physical_effects.applied',
      ]);

      // Reaplicar de novo e no-op: nada novo no razao nem no journal.
      await s.central.applyPhysicalEffects(
        actor(f),
        f.deliveryId,
        `reaplicar-${randomUUID()}`,
      );
      expect(await saleMovements(prisma, tenantId)).toBe(1);
      expect((await eventTypes(prisma, tenantId, f)).delivery).toHaveLength(2);
    },
  );

  ti(
    'V3-PHY05: falha TECNICA desfaz tudo (fato inclusive) e a mesma chave aplica depois',
    async () => {
      const f = await seed(prisma, tenantId);
      const s = buildServices(prisma);
      const run = await courierRun(s.links, f);
      const chave = `courier.delivered.${f.deliveryId}`;
      const antes = await snapshot(prisma, tenantId, f);

      const falha = jest
        .spyOn(s.stock, 'consumeOrderItemsAtTiming')
        .mockRejectedValueOnce(new Error('ECONNRESET simulado no estoque'));
      await expect(
        s.portal.delivered(run, f.deliveryId, {}, chave),
      ).rejects.toThrow('ECONNRESET simulado no estoque');
      expect(await snapshot(prisma, tenantId, f)).toEqual(antes);
      await expect(
        prisma.eventStoreEntry.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      await expect(
        prisma.operationalAlert.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      await expect(
        prisma.idempotencyKey.findFirstOrThrow({
          where: { tenantId, key: chave },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: 'FAILED' });
      falha.mockRestore();

      await s.portal.delivered(run, f.deliveryId, {}, chave);
      expect(await snapshot(prisma, tenantId, f)).toMatchObject({
        entrega: 'DELIVERED',
        pedido: 'DELIVERED',
        movimentos: 1,
        estoque: ESTOQUE_INICIAL - 1,
      });
    },
  );

  ti(
    'V3-PHY07: pedido INTERNO — o toque grava so o fato, e o passe continua concluindo depois',
    async () => {
      const f = await seed(prisma, tenantId, { origin: 'INTERNAL' });
      const s = buildServices(prisma);
      const run = await courierRun(s.links, f);
      await s.links.reportDelivered(run, f.deliveryId, new Date());

      expect(await snapshot(prisma, tenantId, f)).toMatchObject({
        entrega: 'DELIVERED',
        pedido: 'READY',
        item: 'READY',
        comanda: 'READY',
        movimentos: 0,
      });
      expect(await eventTypes(prisma, tenantId, f)).toEqual({
        order: [],
        delivery: [],
      });

      // O PASSE conclui o pedido interno, como sempre concluiu.
      await s.kitchen.deliverTicket(actor(f), 'kitchen', f.ticketId, {});
      expect(await snapshot(prisma, tenantId, f)).toMatchObject({
        pedido: 'DELIVERED',
        item: 'DELIVERED',
        comanda: 'DELIVERED',
        movimentos: 1,
      });
    },
  );

  ti(
    'V3-PHY07: pedido do iFood — so o fato (a chegada e a entrega para o varredor do parceiro); nada de pedido, conta ou estoque',
    async () => {
      const f = await seed(prisma, tenantId, { origin: 'IFOOD', bill: false });
      const s = buildServices(prisma);
      const run = await courierRun(s.links, f);
      const entregueEm = new Date();
      await s.links.reportDelivered(run, f.deliveryId, entregueEm);

      await expect(
        prisma.deliveryOrder.findFirstOrThrow({
          where: { id: f.deliveryId, tenantId },
          select: { status: true, deliveredAt: true, arrivedAt: true },
        }),
      ).resolves.toEqual({
        status: 'DELIVERED',
        deliveredAt: entregueEm,
        arrivedAt: entregueEm,
      });
      expect(await snapshot(prisma, tenantId, f)).toMatchObject({
        pedido: 'READY',
        item: 'READY',
        comanda: 'READY',
        movimentos: 0,
        estoque: ESTOQUE_INICIAL,
      });
      await expect(prisma.bill.count({ where: { tenantId } })).resolves.toBe(0);
      expect(await eventTypes(prisma, tenantId, f)).toEqual({
        order: [],
        delivery: [],
      });
    },
  );

  ti(
    'R1: tirar o entregador de um toque por engano devolve pedido/itens/comanda a PRONTO — e o estoque FICA, sem baixar de novo na entrega de verdade',
    async () => {
      const f = await seed(prisma, tenantId);
      const s = buildServices(prisma);
      const run = await courierRun(s.links, f);
      await s.links.reportDelivered(run, f.deliveryId, new Date());
      expect((await snapshot(prisma, tenantId, f)).pedido).toBe('DELIVERED');

      await s.delivery.unassign(
        tenantId,
        f.branchId,
        f.deliveryId,
        'gerente-1',
      );

      expect(await snapshot(prisma, tenantId, f)).toMatchObject({
        entrega: 'PENDING',
        pedido: 'READY',
        item: 'READY',
        comanda: 'READY',
        movimentos: 1,
        estoque: ESTOQUE_INICIAL - 1,
      });
      const item = await prisma.orderItem.findFirstOrThrow({
        where: { id: f.orderItemId, tenantId },
        select: { stockConsumedAt: true, deliveredAt: true },
      });
      expect(item.stockConsumedAt).not.toBeNull();
      expect(item.deliveredAt).toBeNull();
      const retratado = await prisma.eventStoreEntry.findFirstOrThrow({
        where: {
          tenantId,
          aggregateType: 'DeliveryOrder',
          aggregateId: f.deliveryId,
          eventType: 'delivery.physical_fact.retracted',
        },
      });
      expect(retratado.createdBy).toBe('gerente-1');
      expect(retratado.payload).toMatchObject({
        reason: 'UNASSIGN',
        revertedItemIds: [f.orderItemId],
        keptConsumedItemIds: [f.orderItemId],
      });
      const status = await prisma.eventStoreEntry.findMany({
        where: {
          tenantId,
          aggregateType: 'Order',
          aggregateId: f.orderId,
          eventType: 'order.status.changed',
        },
        orderBy: { aggregateVersion: 'asc' },
      });
      expect(status.at(-1)?.payload).toMatchObject({
        fromStatus: 'DELIVERED',
        status: 'READY',
      });

      // A ENTREGA DE VERDADE, depois (a corrida refeita para o mesmo
      // entregador): conclui de novo e NAO baixa outra vez.
      await prisma.deliveryOrder.updateMany({
        where: { id: f.deliveryId, tenantId, branchId: f.branchId },
        data: {
          status: 'DISPATCHED',
          courierId: f.courierId,
          runId: f.runId,
          dispatchedAt: new Date(),
        },
      });
      await s.links.reportDelivered(run, f.deliveryId, new Date());
      expect(await snapshot(prisma, tenantId, f)).toMatchObject({
        entrega: 'DELIVERED',
        pedido: 'DELIVERED',
        item: 'DELIVERED',
        comanda: 'DELIVERED',
        movimentos: 1,
        estoque: ESTOQUE_INICIAL - 1,
      });
    },
  );
});

// ===========================================================================
// FIXTURES — a filial, o pedido, a corrida e o link do entregador.
// ===========================================================================

type Timing =
  'ON_ITEM_DELIVERED' | 'ON_BILL_CLOSED' | 'ON_ORDER_SENT' | 'ON_ITEM_READY';

type ItemSeed = {
  timing: Timing;
  /** Ja baixado numa etapa anterior (envio/pronto): movimento e carimbo. */
  consumed?: boolean;
};

type SeedOptions = {
  origin?: 'PUBLIC_LINK' | 'INTERNAL' | 'IFOOD';
  items?: ItemSeed[];
  stock?: number;
  bill?: boolean;
};

type Fixture = {
  tenantId: string;
  branchId: string;
  courierId: string;
  runId: string;
  deliveryId: string;
  orderId: string;
  orderItemId: string;
  orderItemIds: string[];
  ticketId: string;
  ingredientId: string;
};

type SettingsOverrides = {
  allowNegativeStock?: boolean;
  blockSaleWithoutStock?: boolean;
};

type EmitRecord = { event: string; rooms: string[] };

function actor(fixture: Fixture): JwtPayload {
  return {
    sub: 'operador-integration',
    tenantId: fixture.tenantId,
    branchId: fixture.branchId,
    email: 'operador@mawall.invalid',
    authVersion: 1,
  };
}

async function resolve(guard: CourierLinkGuard, token: string) {
  const request = { params: { token } } as unknown as CourierRunRequest;
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  await guard.canActivate(context);
  return request.courierRun!;
}

async function courierRun(links: CourierLinkService, f: Fixture) {
  const issued = await links.issue(actor(f), f.courierId);
  return resolve(
    new CourierLinkGuard(
      (links as unknown as { prisma: PrismaService }).prisma,
      guardContext,
    ),
    issued.href.slice(issued.href.lastIndexOf('/') + 1),
  );
}

function buildServices(
  prisma: PrismaService,
  options: {
    settings?: SettingsOverrides;
    realtime?: RealtimeService;
    realAudit?: boolean;
  } = {},
) {
  const auditMock = {
    create: jest
      .fn<Promise<undefined>, [CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
    createWithin: jest
      .fn<Promise<undefined>, [unknown, CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
  };
  const audit = options.realAudit
    ? new AuditLogService(prisma)
    : (auditMock as unknown as AuditLogService);
  const realtime =
    options.realtime ??
    ({
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
    } as unknown as RealtimeService);
  const settings = {
    ensureBranchSettings: jest.fn().mockResolvedValue({
      allowNegativeStock: true,
      blockSaleWithoutStock: false,
      autoMarkProductUnavailableWithoutStock: false,
      stockConsumptionTiming: 'ON_ITEM_DELIVERED',
      lowStockAlertEnabled: true,
      ...options.settings,
    }),
  } as unknown as SettingsService;
  const idempotency = new IdempotencyService(prisma);
  const domainEvents = new DomainEventsService(
    prisma,
    configService(process.env.DATABASE_URL ?? ''),
  );
  // O ESTOQUE DE VERDADE, no timing da entrega e no do fechamento.
  const stock = new StockService(prisma, audit, realtime, settings);
  const alerts = new OperationalAlertsService(
    prisma,
    audit,
    realtime,
    settings,
  );
  const bills = new BillsService(
    prisma,
    audit,
    realtime,
    {
      ensureBranchSettings: jest.fn().mockResolvedValue({}),
    } as unknown as SettingsService,
    stock,
    { holdWithin: jest.fn() } as unknown as CashWalletService,
    domainEvents,
    idempotency,
  );
  const delivery = new DeliveryService(
    prisma,
    { hasLiveTraffic: false, publicMapboxToken: null } as never,
    {} as never,
    {} as never,
    {} as never,
    audit,
    realtime,
    bills,
    idempotency,
    undefined,
    undefined,
    stock,
    domainEvents,
    alerts,
  );
  const links = new CourierLinkService(
    prisma,
    configService(process.env.DATABASE_URL ?? '', {
      PUBLIC_STORE_ORIGIN: ORIGIN,
      PUBLIC_STORE_TOKEN_SECRET: SEGREDO,
    }),
    audit,
    realtime,
    delivery,
  );
  const runs = new DeliveryRunService(
    prisma,
    delivery,
    audit,
    realtime,
    idempotency,
  );
  const portal = new CourierLinkPublicController(links, idempotency);
  const central = new DeliveryController(
    delivery,
    undefined,
    links,
    runs,
    idempotency,
  );
  const kitchen = new KitchenService(
    prisma,
    audit,
    realtime,
    stock,
    domainEvents,
  );
  return {
    links,
    delivery,
    stock,
    realtime,
    runs,
    portal,
    central,
    kitchen,
    idempotency,
  };
}

/**
 * Um pedido em corrida, pronto na cozinha, com pagamento em dinheiro NA
 * PORTA (conta aberta) e a receita de um insumo por item. Sem opcoes, e o
 * cenario central do roteiro: loja publica, um item `ON_ITEM_DELIVERED`.
 */
async function seed(
  prisma: PrismaService,
  tenantId: string,
  options: SeedOptions = {},
): Promise<Fixture> {
  const origin = options.origin ?? 'PUBLIC_LINK';
  const itemSeeds = options.items ?? [{ timing: 'ON_ITEM_DELIVERED' }];
  const branchId = randomUUID();
  const courierId = randomUUID();
  const runId = randomUUID();
  const orderId = randomUUID();
  const deliveryId = randomUUID();
  const ingredientId = randomUUID();
  const stationId = randomUUID();
  const productId = randomUUID();
  const recipeId = randomUUID();
  const ticketId = randomUUID();
  const consumedBefore = itemSeeds.filter((item) => item.consumed).length;
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Cantina da Conclusao',
      slug: `conclusao-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  await prisma.kitchenStation.create({
    data: { id: stationId, tenantId, branchId, name: 'Cozinha' },
  });
  await prisma.ingredient.create({
    data: {
      id: ingredientId,
      tenantId,
      branchId,
      name: 'Pao',
      unit: UnitOfMeasure.UNIT,
      currentStock: new Prisma.Decimal(
        (options.stock ?? ESTOQUE_INICIAL) - consumedBefore,
      ),
      minimumStock: new Prisma.Decimal(0),
      averageCostCents: 100,
    },
  });
  await prisma.product.create({
    data: {
      id: productId,
      tenantId,
      branchId,
      name: 'Lanche',
      priceCents: TOTAL_CENTS,
    },
  });
  await prisma.recipe.create({
    data: { id: recipeId, tenantId, branchId, productId },
  });
  await prisma.recipeItem.create({
    data: {
      tenantId,
      branchId,
      recipeId,
      ingredientId,
      quantity: new Prisma.Decimal(1),
    },
  });
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      code: `DLV-${randomUUID().slice(0, 8)}`,
      channel: 'DELIVERY',
      origin,
      status: 'READY',
      createdBy: 'integration-actor',
      subtotalCents: TOTAL_CENTS,
      totalCents: TOTAL_CENTS,
    },
  });
  const orderItemIds: string[] = [];
  for (const itemSeed of itemSeeds) {
    const orderItemId = randomUUID();
    orderItemIds.push(orderItemId);
    const consumedAt = itemSeed.consumed
      ? new Date(Date.now() - 30 * 60_000)
      : null;
    await prisma.orderItem.create({
      data: {
        id: orderItemId,
        tenantId,
        branchId,
        orderId,
        productId,
        kitchenStationId: stationId,
        quantity: 1,
        unitPriceCents: TOTAL_CENTS,
        status: OrderItemStatus.READY,
        stockTimingSnapshot: itemSeed.timing,
        stockConsumedAt: consumedAt,
        recipeSnapshot: [
          {
            ingredientId,
            ingredientName: 'Pao',
            quantityPerUnit: '1',
            unitCostCents: 100,
          },
        ],
      },
    });
    if (itemSeed.consumed) {
      // A baixa que a producao ja fez: o movimento no razao, com a chave
      // unica (insumo + tipo + referencia) que impede a segunda.
      await prisma.stockMovement.create({
        data: {
          tenantId,
          branchId,
          ingredientId,
          type: StockMovementType.SALE_CONSUMPTION,
          quantity: new Prisma.Decimal(-1),
          unitCostCents: 100,
          totalCostCents: 100,
          reason: 'Consumo de Lanche',
          referenceType: 'ORDER_ITEM',
          referenceId: orderItemId,
          createdBy: 'cozinha-integration',
        },
      });
    }
  }
  await prisma.kitchenTicket.create({
    data: {
      id: ticketId,
      tenantId,
      branchId,
      orderId,
      kitchenStationId: stationId,
      status: 'READY',
      readyAt: new Date(Date.now() - 20 * 60_000),
      items: { create: orderItemIds.map((orderItemId) => ({ orderItemId })) },
    },
  });
  if (options.bill ?? true) {
    await prisma.bill.create({
      data: {
        tenantId,
        branchId,
        orderId,
        channel: 'DELIVERY',
        status: 'OPEN',
        subtotalCents: TOTAL_CENTS,
        totalCents: TOTAL_CENTS,
        paidCents: 0,
      },
    });
  }
  if (origin === 'PUBLIC_LINK') {
    await prisma.publicOrderTicket.create({
      data: {
        tenantId,
        branchId,
        orderId,
        clientRequestId: randomUUID(),
        trackingTokenHash: randomUUID().replaceAll('-', '').repeat(2),
        channel: 'DELIVERY',
        status: 'ACCEPTED',
        customerName: 'Cliente',
        customerPhone: '11999990000',
        itemsSnapshot: [],
        subtotalCents: TOTAL_CENTS,
        totalCents: TOTAL_CENTS,
        menuEtag: 'etag',
        expiresAt: new Date(Date.now() + 60 * 60_000),
        sourceIpHash: 'hash',
        paymentIntent: 'CASH_ON_DELIVERY',
      },
    });
  }
  await prisma.courier.create({
    data: {
      id: courierId,
      tenantId,
      branchId,
      name: 'Joao da moto',
      phone: '11988880000',
      status: 'ON_ROUTE',
      isActive: true,
    },
  });
  const dispatchedAt = new Date(Date.now() - 15 * 60_000);
  await prisma.deliveryRun.create({
    data: {
      id: runId,
      tenantId,
      branchId,
      courierId,
      dispatchedAt,
      dispatchedBy: 'operador-despacho',
      changeFundCents: null,
    },
  });
  await prisma.deliveryOrder.create({
    data: {
      id: deliveryId,
      tenantId,
      branchId,
      orderId,
      code: `#D-${randomUUID().slice(0, 4)}`,
      customerName: 'Cliente',
      addressLine: 'Rua Um, 100',
      latitude: -23.52,
      longitude: -46.63,
      items: [{ name: 'Lanche', qty: 1 }],
      totalCents: TOTAL_CENTS,
      courierId,
      runId,
      routeSeq: 1,
      distanceMeters: 2_000,
      returnDistanceMeters: 2_000,
      dispatchedAt,
      status: 'DISPATCHED',
      paymentStatus: 'PENDING',
      version: 1,
    },
  });
  return {
    tenantId,
    branchId,
    courierId,
    runId,
    deliveryId,
    orderId,
    orderItemId: orderItemIds[0],
    orderItemIds,
    ticketId,
    ingredientId,
  };
}

async function openCashRegister(prisma: PrismaService, f: Fixture) {
  await prisma.cashRegister.create({
    data: {
      id: randomUUID(),
      tenantId: f.tenantId,
      branchId: f.branchId,
      name: 'Caixa 1',
      status: 'OPEN',
      openedAt: new Date(),
      openedBy: 'integration-actor',
    },
  });
}

function corpo(visto: {
  collect: { summaryVersion: string; expectedCashCents: number | null };
}) {
  return {
    summaryVersion: visto.collect.summaryVersion,
    expectedCashCents: visto.collect.expectedCashCents,
  };
}

async function saleMovements(prisma: PrismaService, tenantId: string) {
  return prisma.stockMovement.count({
    where: { tenantId, type: StockMovementType.SALE_CONSUMPTION },
  });
}

async function stockOf(prisma: PrismaService, f: Fixture) {
  const ingredient = await prisma.ingredient.findFirstOrThrow({
    where: { id: f.ingredientId, tenantId: f.tenantId },
    select: { currentStock: true },
  });
  return Number(ingredient.currentStock);
}

/** O retrato do que a entrega fisica pode mudar, lido do banco. */
async function snapshot(prisma: PrismaService, tenantId: string, f: Fixture) {
  const [entrega, pedido, item, comanda] = await Promise.all([
    prisma.deliveryOrder.findFirstOrThrow({
      where: { id: f.deliveryId, tenantId },
      select: {
        status: true,
        courierReportedDeliveredAt: true,
        version: true,
      },
    }),
    prisma.order.findFirstOrThrow({
      where: { id: f.orderId, tenantId },
      select: { status: true },
    }),
    prisma.orderItem.findFirstOrThrow({
      where: { id: f.orderItemId, tenantId },
      select: { status: true },
    }),
    prisma.kitchenTicket.findFirstOrThrow({
      where: { id: f.ticketId, tenantId },
      select: { status: true },
    }),
  ]);
  return {
    entrega: entrega.status,
    relato: entrega.courierReportedDeliveredAt?.toISOString() ?? null,
    versao: entrega.version,
    pedido: pedido.status,
    item: item.status,
    comanda: comanda.status,
    movimentos: await saleMovements(prisma, tenantId),
    estoque: await stockOf(prisma, f),
    alertas: await prisma.operationalAlert.count({ where: { tenantId } }),
  };
}

/** Os eventos do journal do pedido e da entrega, em ordem. */
async function eventTypes(prisma: PrismaService, tenantId: string, f: Fixture) {
  const [order, delivery] = await Promise.all([
    prisma.eventStoreEntry.findMany({
      where: { tenantId, aggregateType: 'Order', aggregateId: f.orderId },
      orderBy: { aggregateVersion: 'asc' },
      select: { eventType: true },
    }),
    prisma.eventStoreEntry.findMany({
      where: {
        tenantId,
        aggregateType: 'DeliveryOrder',
        aggregateId: f.deliveryId,
      },
      orderBy: { aggregateVersion: 'asc' },
      select: { eventType: true },
    }),
  ]);
  return {
    order: order.map((event) => event.eventType),
    delivery: delivery.map((event) => event.eventType),
  };
}

/**
 * O socket de mentira: registra cada `emit` que CHEGA ao namespace — ou seja,
 * o que o `RealtimeService` de verdade deixou sair depois de decidir se
 * adiava para o pos-commit.
 */
function fakeNamespace(emits: EmitRecord[]): Namespace {
  return {
    to: (rooms: string | string[]) => ({
      emit: (event: string) => {
        emits.push({ event, rooms: [rooms].flat() });
        return true;
      },
    }),
    adapter: { rooms: new Map<string, Set<string>>() },
    server: { engine: { clientsCount: 0 } },
  } as unknown as Namespace;
}

/** Tudo o que o microtask/afterCommit pendurou tem a chance de rodar. */
async function flush() {
  for (let index = 0; index < 5; index += 1) {
    await new Promise<void>((done) => setImmediate(done));
  }
}

function configService(
  databaseUrl: string,
  extra: Record<string, string> = {},
): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 3;
      if (key === 'NODE_ENV') return 'test';
      if (key in extra) return extra[key];
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key in extra) return extra[key];
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
