import { randomUUID } from 'node:crypto';
import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import {
  OrderItemStatus,
  PaymentMethod,
  Prisma,
  StockMovementType,
  UnitOfMeasure,
} from '@prisma/client';
import type {
  AuditLogService,
  CreateAuditLogInput,
} from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import type { TenantContextService } from '../database/tenant-context.service';
import { runCriticalPublicCommand } from '../domain-events/critical-command';
import {
  DomainEventsService,
  NOOP_DOMAIN_EVENTS,
} from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import { purgeDeliveryRunReceiptRevisionsForTest } from '../testing/delivery-run-receipt-revisions';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { CourierLinkGuard, type CourierRunRequest } from './courier-link.guard';
import { CourierLinkService } from './courier-link.service';
import { DeliveryRunService } from './delivery-run.service';
import { DeliveryService } from './delivery.service';

jest.setTimeout(90_000);

const ESTOQUE_INICIAL = 20;
const PRECO = 3_000;
let guardContext: TenantContextService;

/**
 * V3-PHY06 — A CONCLUSAO FISICA CONCORRENDO COM TODO O RESTO, NO POSTGRES DE
 * VERDADE.
 *
 * Desde a V3 o "Entreguei" trava conta -> entrega -> insumos (pre-trava do
 * superconjunto, em ordem global) -> comandas -> itens -> pedido. Cada caso
 * abaixo congela UM lado na primeira escrita de movimento de estoque — quando
 * ele ja segura tudo o que vai segurar — e dispara o outro por OUTRO pool,
 * que precisa esperar ou passar; entao solta. A prova, em todos: nenhum
 * 40P01 (deadlock), os dois lados terminam, e cada item baixa UMA vez.
 *
 * O ultimo caso e o comportamento de RETENTATIVA: o mesmo toque reenviado com
 * a mesma chave enquanto o primeiro ainda segura as travas passa pelo kernel
 * de idempotencia de verdade — espera, devolve o recibo e nao reexecuta.
 *
 * O gate e o proxy sao os de `delivery-run-stock-lock.integration.spec.ts`.
 */
describe('conclusao fisica concorrente (integracao, V3-PHY06)', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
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
    const config = configService(databaseUrl);
    // Dois pools = duas transacoes de verdade ao mesmo tempo.
    prismaA = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaB, {
      data: {
        id: tenantId,
        name: 'Conclusao concorrente',
        slug: `conclusao-concorrente-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    // O recibo da corrida (Entregas V3 6.1) e so de acrescimo e RESTRICT para
    // a corrida: sai antes dela, pelo atalho que so existe no banco descartavel.
    await purgeDeliveryRunReceiptRevisionsForTest(tenantId);
    await tenantFixture.runInTenant(async () => {
      const prisma = prismaB;
      // Os casos da retirada gravam o journal DE VERDADE (a retratacao precisa
      // ser observavel no banco).
      await prisma.outboxEvent.deleteMany({ where: { tenantId } });
      await prisma.eventStoreEntry.deleteMany({ where: { tenantId } });
      await prisma.stockMovement.deleteMany({ where: { tenantId } });
      await prisma.operationalAlert.deleteMany({ where: { tenantId } });
      await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
      await prisma.cashRegister.deleteMany({ where: { tenantId } });
      await prisma.kitchenTicket.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.deliveryRun.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.publicOrderTicket.deleteMany({ where: { tenantId } });
      await prisma.bill.deleteMany({ where: { tenantId } });
      await prisma.courierRunToken.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      await prisma.orderItem.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.recipeItem.deleteMany({ where: { tenantId } });
      await prisma.recipe.deleteMany({ where: { tenantId } });
      await prisma.product.deleteMany({ where: { tenantId } });
      await prisma.kitchenStation.deleteMany({ where: { tenantId } });
      await prisma.ingredient.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  ti(
    'Entreguei x Recolher com ingredientes cruzados: sem 40P01, cada item baixa UMA vez',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      // A corrida 1, LEGADA (relatada antes da V3, sem conclusao): parada A
      // leva Y, parada B leva X. O Recolher conclui e baixa as duas.
      const run1 = await seedRun(prismaB, w, 'legacy', [[w.y], [w.x]]);
      // A parada C, de outro entregador, leva X e Y e ainda esta na rua.
      const run2 = await seedRun(prismaB, w, 'dispatched', [[w.x, w.y]]);
      const gate = createGate();
      const coleta = buildServices(
        prismaA,
        gatedPrisma(prismaA, gate, 'stockMovement', 'create'),
      );
      const toque = buildServices(prismaB);

      const vista = await coleta.runs.readRun(tenantId, w.branchId, run1.runId);
      const ladoColeta = swallow(
        coleta.runs.collect(
          tenantId,
          w.branchId,
          run1.runId,
          {
            summaryVersion: vista.collect.summaryVersion,
            expectedCashCents: vista.collect.expectedCashCents,
          },
          actor(w),
          `recolhe-${randomUUID()}`,
          vista.version,
        ),
      );
      // O Recolher ja segura X e Y (pre-trava) e congelou antes da 1a baixa.
      await gate.hit;
      const corrida = await courierRun(toque.links, w, run2.courierId);
      const ladoToque = swallow(
        toque.links.reportDelivered(corrida, run2.stops[0].deliveryId),
      );
      // CONTENCAO DE VERDADE: o toque esta ESPERANDO a trava do Recolher.
      expect(await stillPending(ladoToque, 1_000)).toBe(true);
      gate.release();

      const [resultadoColeta, resultadoToque] = await Promise.all([
        ladoColeta,
        ladoToque,
      ]);
      expectNoFailure(resultadoColeta);
      expectNoFailure(resultadoToque);
      await expectOneMovementPerItem(prismaB, tenantId, [
        ...run1.itemIds,
        ...run2.itemIds,
      ]);
      await expectLedgerMatchesStock(prismaB, tenantId, w, 4);
    },
  );

  ti(
    'Entreguei x baixa unitaria da MESMA parada: a conta serializa, a baixa acha tudo concluido e so registra o dinheiro',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const run = await seedRun(prismaB, w, 'dispatched', [[w.x, w.y]], {
        cashOnDelivery: true,
      });
      await openCashRegister(prismaB, w);
      const gate = createGate();
      const toque = buildServices(
        gatedPrisma(prismaA, gate, 'stockMovement', 'create'),
      );
      const baixa = buildServices(prismaB);
      const corrida = await courierRun(toque.links, w, run.courierId);
      const entregueEm = new Date();

      const ladoToque = swallow(
        toque.links.reportDelivered(
          corrida,
          run.stops[0].deliveryId,
          entregueEm,
        ),
      );
      // O toque segura conta -> entrega -> insumos e congelou.
      await gate.hit;
      const ladoBaixa = swallow(
        baixa.delivery.completeDelivery(
          tenantId,
          w.branchId,
          run.stops[0].deliveryId,
          { paymentMethod: PaymentMethod.CASH, tenderedCents: PRECO * 2 },
          actor(w),
          `baixa-${randomUUID()}`,
        ),
      );
      // CONTENCAO DE VERDADE: a baixa esta ESPERANDO a conta que o toque segura.
      expect(await stillPending(ladoBaixa, 1_000)).toBe(true);
      gate.release();

      const [resultadoToque, resultadoBaixa] = await Promise.all([
        ladoToque,
        ladoBaixa,
      ]);
      expectNoFailure(resultadoToque);
      expectNoFailure(resultadoBaixa);
      await expectOneMovementPerItem(prismaB, tenantId, run.itemIds);
      // A hora da porta e a do toque; o dinheiro e da baixa.
      const entrega = await prismaB.deliveryOrder.findFirstOrThrow({
        where: { id: run.stops[0].deliveryId, tenantId },
        select: { deliveredAt: true, settledAt: true },
      });
      expect(entrega.deliveredAt).toEqual(entregueEm);
      expect(entrega.settledAt).not.toBeNull();
      await expect(
        prismaB.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(1);
      await expectLedgerMatchesStock(prismaB, tenantId, w, 2);
    },
  );

  ti(
    'dois Entreguei em paradas diferentes com ingredientes cruzados: sem 40P01, um movimento por item',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      // P leva Y e X (nessa ordem na comanda); Q leva X e Y.
      const p = await seedRun(prismaB, w, 'dispatched', [[w.y, w.x]]);
      const q = await seedRun(prismaB, w, 'dispatched', [[w.x, w.y]]);
      const gate = createGate();
      const um = buildServices(
        gatedPrisma(prismaA, gate, 'stockMovement', 'create'),
      );
      const dois = buildServices(prismaB);
      const corridaP = await courierRun(um.links, w, p.courierId);
      const corridaQ = await courierRun(dois.links, w, q.courierId);

      const ladoP = swallow(
        um.links.reportDelivered(corridaP, p.stops[0].deliveryId),
      );
      await gate.hit;
      const ladoQ = swallow(
        dois.links.reportDelivered(corridaQ, q.stops[0].deliveryId),
      );
      // CONTENCAO DE VERDADE: Q esta ESPERANDO o insumo que P ja travou.
      expect(await stillPending(ladoQ, 1_000)).toBe(true);
      gate.release();

      const [resultadoP, resultadoQ] = await Promise.all([ladoP, ladoQ]);
      expectNoFailure(resultadoP);
      expectNoFailure(resultadoQ);
      await expectOneMovementPerItem(prismaB, tenantId, [
        ...p.itemIds,
        ...q.itemIds,
      ]);
      await expectLedgerMatchesStock(prismaB, tenantId, w, 4);
    },
  );

  ti(
    'Entreguei x pagamento na conta do mesmo pedido: conta -> entrega nos dois, sem 40P01',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const run = await seedRun(prismaB, w, 'dispatched', [[w.x, w.y]], {
        cashOnDelivery: true,
        billStatus: 'PAYMENT_REQUESTED',
      });
      const gate = createGate();
      const toque = buildServices(
        gatedPrisma(prismaA, gate, 'stockMovement', 'create'),
      );
      const caixa = buildServices(prismaB);
      const corrida = await courierRun(toque.links, w, run.courierId);

      const ladoToque = swallow(
        toque.links.reportDelivered(corrida, run.stops[0].deliveryId),
      );
      await gate.hit;
      const ladoPagamento = swallow(
        caixa.bills.registerPayment(
          actor(w),
          run.stops[0].billId,
          { method: PaymentMethod.CASH, amountCents: 1_000 },
          `pagamento-${randomUUID()}`,
        ),
      );
      // CONTENCAO DE VERDADE: o pagamento esta ESPERANDO a conta do toque.
      expect(await stillPending(ladoPagamento, 1_000)).toBe(true);
      gate.release();

      const [resultadoToque, resultadoPagamento] = await Promise.all([
        ladoToque,
        ladoPagamento,
      ]);
      expectNoFailure(resultadoToque);
      expectNoFailure(resultadoPagamento);
      await expectOneMovementPerItem(prismaB, tenantId, run.itemIds);
      const conta = await prismaB.bill.findFirstOrThrow({
        where: { id: run.stops[0].billId, tenantId },
        select: { paidCents: true },
      });
      expect(conta.paidCents).toBe(1_000);
      await expectLedgerMatchesStock(prismaB, tenantId, w, 2);
    },
  );

  ti(
    'o MESMO Entreguei reenviado com o primeiro ainda segurando as travas (mesma chave, kernel real): espera, devolve o recibo, efeito unico',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const run = await seedRun(prismaB, w, 'dispatched', [[w.x, w.y]]);
      const gate = createGate();
      const um = buildServices(
        gatedPrisma(prismaA, gate, 'stockMovement', 'create'),
      );
      const dois = buildServices(prismaB);
      const corrida = await courierRun(um.links, w, run.courierId);
      const deliveryId = run.stops[0].deliveryId;
      // A chave deterministica do celular: o reenvio e o MESMO comando.
      const chave = `courier.delivered.${deliveryId}`;
      const comando = (
        kernel: IdempotencyService,
        handler: () => Promise<unknown>,
      ) =>
        runCriticalPublicCommand(
          kernel,
          { tenantId, branchId: w.branchId },
          {
            scope: 'courier-run.delivered',
            key: chave,
            request: { deliveryId, courierId: run.courierId },
            resourceType: 'CourierRunToken',
            resourceId: corrida.linkId,
            serializeResult: () => ({ ok: true }),
            replayResult: () => ({ ok: true }),
            handler,
          },
        );
      let reexecucoes = 0;
      const reenvio = () =>
        comando(new IdempotencyService(prismaB), () => {
          reexecucoes += 1;
          return dois.links.reportDelivered(corrida, deliveryId);
        });

      const primeiro = swallow(
        comando(new IdempotencyService(prismaA), () =>
          um.links.reportDelivered(corrida, deliveryId),
        ),
      );
      // O primeiro envio segura kernel -> conta -> entrega -> insumos e
      // congelou antes da primeira baixa.
      await gate.hit;
      const segundo = swallow(reenvio());
      // CONTENCAO DE VERDADE: o reenvio esta ESPERANDO a identidade do comando.
      expect(await stillPending(segundo, 1_000)).toBe(true);
      gate.release();

      const [resultadoPrimeiro, resultadoSegundo] = await Promise.all([
        primeiro,
        segundo,
      ]);
      expectNoFailure(resultadoPrimeiro);
      expectNoFailure(resultadoSegundo);
      // Os dois recebem o MESMO recibo; o handler do reenvio nunca rodou.
      expect(resultadoPrimeiro).toEqual({ ok: true });
      expect(resultadoSegundo).toEqual({ ok: true });
      expect(reexecucoes).toBe(0);
      await expectOneMovementPerItem(prismaB, tenantId, run.itemIds);
      await expectLedgerMatchesStock(prismaB, tenantId, w, 2);
      await expect(
        prismaB.idempotencyKey.findFirstOrThrow({
          where: { tenantId, key: chave },
          select: { status: true, attemptCount: true },
        }),
      ).resolves.toEqual({ status: 'COMPLETED', attemptCount: 1 });

      // A RETENTATIVA DEPOIS DO COMMIT (tela recarregada, rede voltou): recibo,
      // nada reexecuta, nada novo no razao.
      await expect(reenvio()).resolves.toEqual({ ok: true });
      expect(reexecucoes).toBe(0);
      await expectLedgerMatchesStock(prismaB, tenantId, w, 2);
    },
  );

  /*
   * R1 SOB CORRIDA: TIRAR O ENTREGADOR x "ENTREGUEI".
   *
   * O retirar lia a entrega FORA da transacao e decidia ali se havia fato a
   * desfazer. Com o toque ainda sem commit, a leitura via DISPATCHED: nada de
   * trava, nada de retratacao — e o CAS, que aceitava DELIVERED sem acerto em
   * qualquer caso, casava a linha que o toque acabara de gravar. A parada
   * voltava para a fila com `deliveredAt` apagado enquanto pedido, itens e
   * comanda ficavam ENTREGUES e o estoque baixado, sem
   * `delivery.physical_fact.retracted`: um estado que nada mais conserta.
   *
   * Os dois casos abaixo congelam um lado e disparam o outro por outro pool.
   * A invariante e uma so: parada de volta na fila NUNCA convive com pedido
   * ENTREGUE. O retirar ou e recusado, ou desfaz a conclusao com o evento.
   */
  ti(
    'tirar o entregador ENQUANTO o Entreguei segura as travas: a retirada decide sob a trava e desfaz a conclusao com o evento',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const run = await seedRun(prismaB, w, 'dispatched', [[w.x, w.y]]);
      const stop = run.stops[0];
      const gate = createGate();
      const toque = buildServices(
        gatedPrisma(prismaA, gate, 'stockMovement', 'create'),
        undefined,
        { realEvents: true },
      );
      const central = buildServices(prismaB, undefined, { realEvents: true });
      const corrida = await courierRun(toque.links, w, run.courierId);

      const ladoToque = swallow(
        toque.links.reportDelivered(corrida, stop.deliveryId),
      );
      // O toque ja gravou DELIVERED e concluiu pedido/itens/comanda, segura
      // conta -> entrega -> insumos e congelou antes da primeira baixa.
      await gate.hit;
      const ladoRetirada = swallow(
        central.delivery.unassign(
          tenantId,
          w.branchId,
          stop.deliveryId,
          'gerente-integration',
        ),
      );
      const retiradaEsperou = await stillPending(ladoRetirada, 1_000);
      gate.release();

      const [resultadoToque, resultadoRetirada] = await Promise.all([
        ladoToque,
        ladoRetirada,
      ]);
      expectNoFailure(resultadoToque);
      await expectUnassignRaceConsistent(
        prismaB,
        tenantId,
        stop,
        resultadoRetirada,
      );
      // CONTENCAO DE VERDADE: a retirada ESPEROU a conta que o toque segurava.
      expect(retiradaEsperou).toBe(true);
      // E a decisao sob a trava viu o fato: retirou E desfez a conclusao.
      expectNoFailure(resultadoRetirada);
      await expect(
        retractionEvents(prismaB, tenantId, stop.deliveryId),
      ).resolves.toBe(1);
      // A baixa do toque FICA (nao se baixa de novo na proxima entrega).
      await expect(
        prismaB.stockMovement.count({
          where: {
            tenantId,
            type: StockMovementType.SALE_CONSUMPTION,
            referenceId: { in: run.itemIds },
          },
        }),
      ).resolves.toBe(run.itemIds.length);
      await expectLedgerMatchesStock(prismaB, tenantId, w, 2);
    },
  );

  ti(
    'Entreguei ENQUANTO a retirada segura as travas: o toque espera, perde a parada e nao conclui nada',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const run = await seedRun(prismaB, w, 'dispatched', [[w.x, w.y]]);
      const stop = run.stops[0];
      const gate = createGate();
      // A retirada congela no CAS de liberacao, com o que ja tiver travado.
      const central = buildServices(
        gatedPrisma(prismaA, gate, 'deliveryOrder', 'updateMany'),
        undefined,
        { realEvents: true },
      );
      const toque = buildServices(prismaB, undefined, { realEvents: true });
      const corrida = await courierRun(toque.links, w, run.courierId);

      const ladoRetirada = swallow(
        central.delivery.unassign(
          tenantId,
          w.branchId,
          stop.deliveryId,
          'gerente-integration',
        ),
      );
      await gate.hit;
      const ladoToque = swallow(
        toque.links.reportDelivered(corrida, stop.deliveryId),
      );
      const toqueEsperou = await stillPending(ladoToque, 1_000);
      gate.release();

      const [resultadoRetirada, resultadoToque] = await Promise.all([
        ladoRetirada,
        ladoToque,
      ]);
      await expectUnassignRaceConsistent(
        prismaB,
        tenantId,
        stop,
        resultadoRetirada,
      );
      // CONTENCAO DE VERDADE: o toque ESPEROU a conta que a retirada segurava.
      expect(toqueEsperou).toBe(true);
      expectNoFailure(resultadoRetirada);
      // O toque chegou depois: a parada ja nao e dele (o mesmo 404 da
      // inexistente), e nada foi concluido nem baixado.
      expect(resultadoToque).toBeInstanceOf(Error);
      expect((resultadoToque as Error).name).toBe('NotFoundException');
      await expect(
        prismaB.stockMovement.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      await expect(
        retractionEvents(prismaB, tenantId, stop.deliveryId),
      ).resolves.toBe(0);
    },
  );
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

type World = {
  tenantId: string;
  branchId: string;
  stationId: string;
  x: Dish;
  y: Dish;
};

type Dish = { productId: string; ingredientId: string; name: string };

type SeededRun = {
  runId: string;
  courierId: string;
  itemIds: string[];
  stops: Array<{ deliveryId: string; orderId: string; billId: string }>;
};

function actor(w: World): JwtPayload {
  return {
    sub: 'operador-integration',
    tenantId: w.tenantId,
    branchId: w.branchId,
    email: 'operador@mawall.invalid',
    authVersion: 1,
  };
}

async function seedWorld(
  prisma: PrismaService,
  tenantId: string,
): Promise<World> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Cantina Concorrente',
      slug: `concorrente-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  const stationId = randomUUID();
  await prisma.kitchenStation.create({
    data: { id: stationId, tenantId, branchId, name: 'Cozinha' },
  });
  // X antes de Y na ordem global do estoque.
  const [ingredientX, ingredientY] = [randomUUID(), randomUUID()].sort();
  const dish = async (ingredientId: string, name: string): Promise<Dish> => {
    await prisma.ingredient.create({
      data: {
        id: ingredientId,
        tenantId,
        branchId,
        name: `Insumo ${name}`,
        unit: UnitOfMeasure.UNIT,
        currentStock: new Prisma.Decimal(ESTOQUE_INICIAL),
        minimumStock: new Prisma.Decimal(0),
        averageCostCents: 100,
      },
    });
    const productId = randomUUID();
    const recipeId = randomUUID();
    await prisma.product.create({
      data: { id: productId, tenantId, branchId, name, priceCents: PRECO },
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
    return { productId, ingredientId, name };
  };
  return {
    tenantId,
    branchId,
    stationId,
    x: await dish(ingredientX, 'Prato de X'),
    y: await dish(ingredientY, 'Prato de Y'),
  };
}

/**
 * Uma corrida de um entregador, com uma parada por lista de pratos. `legacy`
 * = relatada ANTES da V3 (DELIVERED, sem conclusao nem baixa) e paga online;
 * `dispatched` = ainda na rua.
 */
async function seedRun(
  prisma: PrismaService,
  w: World,
  kind: 'legacy' | 'dispatched',
  stops: Dish[][],
  options: {
    cashOnDelivery?: boolean;
    billStatus?: 'OPEN' | 'PAID' | 'PAYMENT_REQUESTED';
  } = {},
): Promise<SeededRun> {
  const { tenantId, branchId } = w;
  const courierId = randomUUID();
  const runId = randomUUID();
  await prisma.courier.create({
    data: {
      id: courierId,
      tenantId,
      branchId,
      name: `Entregador ${runId.slice(0, 4)}`,
      status: 'ON_ROUTE',
      isActive: true,
    },
  });
  const dispatchedAt = new Date(Date.now() - 40 * 60_000);
  const reportedAt = new Date(dispatchedAt.getTime() + 15 * 60_000);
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
  const itemIds: string[] = [];
  const seeded: SeededRun['stops'] = [];
  for (const [index, dishes] of stops.entries()) {
    const orderId = randomUUID();
    const total = PRECO * dishes.length;
    await prisma.order.create({
      data: {
        id: orderId,
        tenantId,
        branchId,
        code: `DLV-${randomUUID().slice(0, 8)}`,
        channel: 'DELIVERY',
        origin: 'PUBLIC_LINK',
        status: 'READY',
        createdBy: 'integration-actor',
        subtotalCents: total,
        totalCents: total,
      },
    });
    const orderItemIds: string[] = [];
    for (const dish of dishes) {
      const orderItemId = randomUUID();
      orderItemIds.push(orderItemId);
      await prisma.orderItem.create({
        data: {
          id: orderItemId,
          tenantId,
          branchId,
          orderId,
          productId: dish.productId,
          kitchenStationId: w.stationId,
          quantity: 1,
          unitPriceCents: PRECO,
          status: OrderItemStatus.READY,
          stockTimingSnapshot: 'ON_ITEM_DELIVERED',
          recipeSnapshot: [
            {
              ingredientId: dish.ingredientId,
              ingredientName: dish.name,
              quantityPerUnit: '1',
              unitCostCents: 100,
            },
          ],
        },
      });
    }
    itemIds.push(...orderItemIds);
    await prisma.kitchenTicket.create({
      data: {
        tenantId,
        branchId,
        orderId,
        kitchenStationId: w.stationId,
        status: 'READY',
        readyAt: new Date(dispatchedAt.getTime() - 5 * 60_000),
        items: { create: orderItemIds.map((orderItemId) => ({ orderItemId })) },
      },
    });
    const cash = options.cashOnDelivery ?? false;
    const billStatus = options.billStatus ?? (cash ? 'OPEN' : 'PAID');
    const bill = await prisma.bill.create({
      data: {
        tenantId,
        branchId,
        orderId,
        channel: 'DELIVERY',
        status: billStatus,
        subtotalCents: total,
        totalCents: total,
        paidCents: billStatus === 'PAID' ? total : 0,
      },
      select: { id: true },
    });
    // As linhas da conta: e delas que o recalculo do pagamento soma.
    await prisma.billItem.createMany({
      data: dishes.map((dish, position) => ({
        tenantId,
        branchId,
        billId: bill.id,
        orderItemId: orderItemIds[position],
        nameSnapshot: dish.name,
        quantity: 1,
        unitPriceCents: PRECO,
        totalCents: PRECO,
      })),
    });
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
        subtotalCents: total,
        totalCents: total,
        menuEtag: 'etag',
        expiresAt: new Date(Date.now() + 60 * 60_000),
        sourceIpHash: 'hash',
        paymentIntent: cash ? 'CASH_ON_DELIVERY' : 'PIX_ONLINE',
      },
    });
    const deliveryId = randomUUID();
    await prisma.deliveryOrder.create({
      data: {
        id: deliveryId,
        tenantId,
        branchId,
        orderId,
        code: `#D-${randomUUID().slice(0, 4)}`,
        customerName: `Cliente ${index + 1}`,
        addressLine: `Rua ${index + 1}, 100`,
        latitude: -23.52,
        longitude: -46.63,
        items: dishes.map((dish) => ({ name: dish.name, qty: 1 })),
        totalCents: total,
        courierId,
        runId,
        routeSeq: index + 1,
        distanceMeters: 2_000,
        returnDistanceMeters: index === stops.length - 1 ? 2_000 : 0,
        dispatchedAt,
        status: kind === 'legacy' ? 'DELIVERED' : 'DISPATCHED',
        paymentStatus: cash ? 'PENDING' : 'PREPAID',
        ...(kind === 'legacy'
          ? {
              arrivedAt: reportedAt,
              deliveredAt: reportedAt,
              courierReportedDeliveredAt: reportedAt,
            }
          : {}),
        version: 1,
      },
    });
    seeded.push({ deliveryId, orderId, billId: bill.id });
  }
  return { runId, courierId, itemIds, stops: seeded };
}

async function openCashRegister(prisma: PrismaService, w: World) {
  await prisma.cashRegister.create({
    data: {
      id: randomUUID(),
      tenantId: w.tenantId,
      branchId: w.branchId,
      name: 'Caixa 1',
      status: 'OPEN',
      openedAt: new Date(),
      openedBy: 'integration-actor',
    },
  });
}

async function resolve(guard: CourierLinkGuard, token: string) {
  const request = { params: { token } } as unknown as CourierRunRequest;
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  await guard.canActivate(context);
  return request.courierRun!;
}

async function courierRun(
  links: CourierLinkService,
  w: World,
  courierId: string,
) {
  const issued = await links.issue(actor(w), courierId);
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
  runPrisma: PrismaService = prisma,
  options: {
    /** Journal de verdade (`EventStoreEntry`/outbox) em vez do no-op. */
    realEvents?: boolean;
  } = {},
) {
  const audit = {
    create: jest
      .fn<Promise<undefined>, [CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
    createWithin: jest
      .fn<Promise<undefined>, [unknown, CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  const settings = {
    ensureBranchSettings: jest.fn().mockResolvedValue({
      allowNegativeStock: true,
      blockSaleWithoutStock: false,
      autoMarkProductUnavailableWithoutStock: false,
      stockConsumptionTiming: 'ON_ITEM_DELIVERED',
      lowStockAlertEnabled: true,
      // O que o registro de pagamento le.
      blockBillRequestWithPendingProduction: false,
      allowCourtesy: false,
      requireCourtesyReason: true,
      requireOpenCashRegisterForPayments: false,
      allowPartialPayments: true,
      allowOverpayment: false,
      allowDiscounts: true,
      requireDiscountReason: false,
      defaultDiscountLimitPercent: 100,
      serviceFeePercent: 0,
    }),
  } as unknown as SettingsService;
  const stock = new StockService(prisma, audit, realtime, settings);
  const bills = new BillsService(
    prisma,
    audit,
    realtime,
    settings,
    stock,
    { holdWithin: jest.fn() } as unknown as CashWalletService,
    NOOP_DOMAIN_EVENTS,
    new IdempotencyService(prisma),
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
    new IdempotencyService(prisma),
    undefined,
    undefined,
    stock,
    options.realEvents
      ? new DomainEventsService(prisma, configService(''))
      : NOOP_DOMAIN_EVENTS,
  );
  const links = new CourierLinkService(
    prisma,
    configService(process.env.DATABASE_URL ?? '', {
      PUBLIC_STORE_ORIGIN: 'https://pedir.mawall.test',
      PUBLIC_STORE_TOKEN_SECRET: 'segredo-da-concorrencia-fisica',
    }),
    audit,
    realtime,
    delivery,
  );
  const runs = new DeliveryRunService(
    runPrisma,
    delivery,
    audit,
    realtime,
    new IdempotencyService(prisma),
  );
  return { delivery, links, runs, bills, stock };
}

async function expectOneMovementPerItem(
  prisma: PrismaService,
  tenantId: string,
  itemIds: string[],
) {
  const movimentos = await prisma.stockMovement.findMany({
    where: {
      tenantId,
      type: StockMovementType.SALE_CONSUMPTION,
      referenceId: { in: itemIds },
    },
    select: { referenceId: true },
  });
  expect(movimentos.map((m) => m.referenceId).sort()).toEqual(
    [...itemIds].sort(),
  );
  const itens = await prisma.orderItem.findMany({
    where: { tenantId, id: { in: itemIds } },
    select: { status: true, stockConsumedAt: true },
  });
  expect(itens).toHaveLength(itemIds.length);
  for (const item of itens) {
    expect(item.status).toBe(OrderItemStatus.DELIVERED);
    expect(item.stockConsumedAt).not.toBeNull();
  }
}

function retractionEvents(
  prisma: PrismaService,
  tenantId: string,
  deliveryId: string,
) {
  return prisma.eventStoreEntry.count({
    where: {
      tenantId,
      aggregateType: 'DeliveryOrder',
      aggregateId: deliveryId,
      eventType: 'delivery.physical_fact.retracted',
    },
  });
}

/**
 * A INVARIANTE DO R1 depois da corrida retirar x toque: a parada de volta na
 * fila nunca convive com pedido, itens ou comanda ENTREGUES. Ou a retirada foi
 * RECUSADA (409, e o fato do toque fica inteiro), ou ela passou e nada do que
 * o toque concluiu ficou de pe.
 */
async function expectUnassignRaceConsistent(
  prisma: PrismaService,
  tenantId: string,
  stop: SeededRun['stops'][number],
  retirada: unknown,
) {
  const [entrega, pedido, itens, comandas] = await Promise.all([
    prisma.deliveryOrder.findFirstOrThrow({
      where: { id: stop.deliveryId, tenantId },
      select: { status: true, courierId: true, deliveredAt: true },
    }),
    prisma.order.findFirstOrThrow({
      where: { id: stop.orderId, tenantId },
      select: { status: true },
    }),
    prisma.orderItem.findMany({
      where: { tenantId, orderId: stop.orderId },
      select: { status: true },
    }),
    prisma.kitchenTicket.findMany({
      where: { tenantId, orderId: stop.orderId },
      select: { status: true },
    }),
  ]);
  const retrato = {
    parada: entrega.status,
    pedido: pedido.status,
    itens: [...new Set(itens.map((item) => item.status))],
    comandas: [...new Set(comandas.map((comanda) => comanda.status))],
  };
  if (retirada instanceof Error) {
    expect(retirada.name).toBe('ConflictException');
    expect(retrato).toEqual({
      parada: 'DELIVERED',
      pedido: 'DELIVERED',
      itens: ['DELIVERED'],
      comandas: ['DELIVERED'],
    });
    return;
  }
  expect(retrato).toEqual({
    parada: 'PENDING',
    pedido: 'READY',
    itens: ['READY'],
    comandas: ['READY'],
  });
  expect(entrega.courierId).toBeNull();
  expect(entrega.deliveredAt).toBeNull();
}

/** O saldo e o razao contam a mesma historia (nenhuma baixa perdida/dobrada). */
async function expectLedgerMatchesStock(
  prisma: PrismaService,
  tenantId: string,
  w: World,
  totalMovements: number,
) {
  await expect(
    prisma.stockMovement.count({
      where: { tenantId, type: StockMovementType.SALE_CONSUMPTION },
    }),
  ).resolves.toBe(totalMovements);
  for (const ingredientId of [w.x.ingredientId, w.y.ingredientId]) {
    const [ingrediente, movimentos] = await Promise.all([
      prisma.ingredient.findFirstOrThrow({
        where: { id: ingredientId, tenantId },
        select: { currentStock: true },
      }),
      prisma.stockMovement.findMany({
        where: { tenantId, ingredientId },
        select: { quantity: true },
      }),
    ]);
    const razao = movimentos.reduce((soma, m) => soma + Number(m.quantity), 0);
    expect(Number(ingrediente.currentStock)).toBe(ESTOQUE_INICIAL + razao);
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

// ---------------------------------------------------------------------------
// Gate de um lado so (o molde de `delivery-run-stock-lock.integration.spec.ts`):
// A congela na primeira chamada do metodo escolhido; B roda ou espera pela
// trava; A nunca espera por B.
// ---------------------------------------------------------------------------

type Gate = {
  hit: Promise<void>;
  waitIfArmed: () => Promise<void>;
  release: () => void;
};

function createGate(): Gate {
  let armed = true;
  let resolveHit!: () => void;
  let resolveRelease!: () => void;
  const hit = new Promise<void>((done) => (resolveHit = done));
  const released = new Promise<void>((done) => (resolveRelease = done));
  return {
    hit,
    async waitIfArmed() {
      if (!armed) return;
      armed = false;
      resolveHit();
      await released;
    },
    release: () => resolveRelease(),
  };
}

type GatedDelegate = Record<string, (args: unknown) => Promise<unknown>>;

function gatedTx(
  tx: Prisma.TransactionClient,
  gate: Gate,
  model: string,
  method: string,
) {
  return new Proxy(tx, {
    get(target, property) {
      if (property !== model) {
        return Reflect.get(target, property, target) as unknown;
      }
      const delegate = Reflect.get(target, property, target) as GatedDelegate;
      return new Proxy(delegate, {
        get(inner, innerProperty) {
          if (innerProperty !== method) {
            return Reflect.get(inner, innerProperty, inner) as unknown;
          }
          return async (args: unknown) => {
            await gate.waitIfArmed();
            return inner[method](args);
          };
        },
      });
    },
  });
}

function gatedPrisma(
  prisma: PrismaService,
  gate: Gate,
  model: string,
  method: string,
): PrismaService {
  return new Proxy(prisma, {
    get(target, property) {
      if (property !== '$transaction') {
        return Reflect.get(target, property, target) as unknown;
      }
      return (
        handler: (tx: Prisma.TransactionClient) => Promise<unknown>,
        options?: {
          maxWait?: number;
          timeout?: number;
          isolationLevel?: Prisma.TransactionIsolationLevel;
        },
      ) =>
        target.$transaction(
          (tx) => handler(gatedTx(tx, gate, model, method)),
          options,
        );
    },
  });
}

function swallow<T>(promise: Promise<T>): Promise<T | Error> {
  return promise.catch((error: unknown) =>
    error instanceof Error ? error : new Error(String(error)),
  );
}

/** Falha com a mensagem real — e grita se for o 40P01 que este spec caca. */
function expectNoFailure(result: unknown) {
  if (result instanceof Error) {
    expect(result.message).not.toMatch(/deadlock|40P01/i);
    throw result;
  }
}

/**
 * O outro lado ainda nao terminou depois de `ms`? Prova que ele esta preso na
 * trava do lado congelado — sem isto o teste poderia passar com os dois lados
 * correndo em serie, sem disputa nenhuma.
 */
async function stillPending(
  promise: Promise<unknown>,
  ms: number,
): Promise<boolean> {
  const pending = Symbol('pending');
  const result = await Promise.race([
    promise.then(
      () => 'settled',
      () => 'settled',
    ),
    new Promise<symbol>((done) => setTimeout(() => done(pending), ms)),
  ]);
  return result === pending;
}
