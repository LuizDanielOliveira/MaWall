/**
 * O CODIGO ANTERIOR A V3 SOBRE O SCHEMA DA V3, COM FATOS DA V3 JA GRAVADOS
 * (Entregas V3, incremento 9, V3-MIG04).
 *
 * ESTE ARQUIVO NAO RODA NA ARVORE ATUAL. `scripts/drill-delivery-v3-code-
 * rollback.mjs` extrai a arvore do alvo do rollback (por padrao `93616ec7`, a
 * `main` antes da V3), instala e gera o Prisma DELA, sobrepoe as migracoes da
 * V3 (o schema N) e copia este arquivo para `services/api/src/delivery/` de
 * la, registrado como spec de integracao. Ele e escrito contra as APIs do
 * codigo N-1 — por isso mora fora de `services/api`, do lint e do tsc desta
 * arvore; quem o compila e o jest do N-1.
 *
 * O ESTADO SEMEADO E O QUE O CENSO APROVA (`delivery:rollback-census` = GO):
 * uma corrida da V3 em andamento na PRIMEIRA tentativa de cada parada, uma
 * parada que a V3 ja concluiu fisicamente com a declaracao de uma forma so, e
 * a historia da V3 ja fechada (tentativa 2 entregue e acertada, ocorrencia
 * resolvida com a comida de volta, recibo recolhido e corrigido, plano
 * aplicado). O que o N-1 nao entende — parada reenviada na rua, comida
 * voltando, ocorrencia aberta, declaracao de varias formas — o censo barra, e
 * a V3 drena antes de voltar o codigo.
 *
 * O que ele prova, no Postgres descartavel da suite de integracao do N-1:
 *
 *   - LEITOR COMPATIVEL: o portal (`readRun`), o instantaneo da Central, a
 *     leitura da corrida e o recibo do N-1 funcionam sobre linhas da V3;
 *   - FLUXO COMPATIVEL: o "Entreguei" e o Recolher do N-1 atendem a corrida
 *     que a V3 despachou;
 *   - RAZAO PRESERVADA: a parada que a V3 ja concluiu (estoque baixado no
 *     "Entreguei") NAO e baixada de novo pelo acerto do N-1; o dinheiro entra
 *     uma vez por conta; o horario fisico nao muda;
 *   - NADA E APAGADO: declaracao, ocorrencia e o fio dela, revisoes do plano e
 *     do recibo continuam la, id por id, e a tentativa gravada tambem; o
 *     recibo e append-only NO BANCO;
 *   - OS GATILHOS DA V3 SEGUEM DE PE: as escritas do N-1 sobem a revisao do
 *     portal, e o roll-forward le um contador coerente.
 */
import { randomUUID } from "node:crypto";
import type { ExecutionContext } from "@nestjs/common";
import type { ConfigService } from "@nestjs/config";
import { OrderItemStatus, Prisma, UnitOfMeasure } from "@prisma/client";
import type { AuditLogService } from "../audit/audit.service";
import type { JwtPayload } from "../auth/auth.types";
import { BillsService } from "../bills/bills.service";
import type { CashWalletService } from "../cash-registers/cash-wallet.service";
import type { PrismaService } from "../database/prisma.service";
import type { TenantContextService } from "../database/tenant-context.service";
import { NOOP_DOMAIN_EVENTS } from "../domain-events/domain-events.service";
import { IdempotencyService } from "../domain-events/idempotency.service";
import { StockService } from "../inventory/stock.service";
import type { RealtimeService } from "../realtime/realtime.service";
import type { SettingsService } from "../settings/settings.service";
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from "../testing/tenant-integration-harness";
import { CourierLinkGuard, type CourierRunRequest } from "./courier-link.guard";
import { CourierLinkService } from "./courier-link.service";
import { DeliveryRunService } from "./delivery-run.service";
import { DeliveryService } from "./delivery.service";

jest.setTimeout(120_000);

const TOTAL = 4_000;
const ESTOQUE_INICIAL = 10;

describe("ROLLBACK: codigo N-1 sobre o schema N com fatos da V3 (integracao)", () => {
  let prisma: PrismaService;
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);
  /**
   * As tabelas da V3 nao tem modelo no Prisma do N-1: quem as escreve aqui e
   * SQL cru, e o guard de tenant do N-1 so aceita SQL cru de dados com
   * predicado `tenantId = <escopo>` — um INSERT nao tem. A fixture entra pelo
   * escopo de sistema allowlistado do harness, e SO para as linhas que a V3
   * gravaria. Todo o codigo N-1 exercitado roda no escopo do tenant.
   */
  const comoAV3 = <T>(callback: () => Promise<T>) =>
    harness.tenantContext.runWithSystemScope(
      {
        name: "test-fixture",
        owner: "TenantIsolationTestHarness",
        reason: "Gravar e ler as linhas que a V3 grava (sem modelo no N-1)",
      },
      callback,
    );

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    const disposableDb = process.env.TEST_DATABASE_NAME;
    if (
      !databaseUrl ||
      !disposableDb ||
      !/^mawall_test_[a-z0-9_]+$/i.test(disposableDb)
    ) {
      throw new Error("Disposable test database context is required");
    }
    prisma = harness.createPrisma(configService(databaseUrl));
    await prisma.onModuleInit();
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: "Rollback com fatos da V3",
        slug: `rollback-v3-${randomUUID()}`,
      },
    });
  });

  afterAll(async () => {
    await prisma.onModuleDestroy();
  });

  ti(
    "o N-1 le, entrega e recolhe a corrida da V3 — sem baixar de novo o que a V3 baixou, um recebimento por conta, e nenhum fato da V3 apagado",
    async () => {
      const w = await seedWorld(prisma, tenantId);
      const s = build(prisma);

      // ---- os fatos que a V3 gravou, antes do rollback -------------------
      // A historia fechada: corrida recolhida e corrigida, com a parada C que
      // saiu DUAS vezes (a primeira voltou com a comida) e foi acertada.
      const r0 = await seedCollectedRun(prisma, w, comoAV3);
      const c = await seedClosedSecondAttempt(prisma, w, r0.runId);
      await comoAV3(() =>
        prisma.$executeRaw(Prisma.sql`
          UPDATE "DeliveryOrder" SET "attemptNo" = 2
          WHERE "tenantId" = ${tenantId} AND "branchId" = ${w.branchId}
            AND id = ${c}`),
      );
      const incidentId = randomUUID();
      const entryId = randomUUID();
      await comoAV3(async () => {
        await prisma.$executeRaw(Prisma.sql`
          INSERT INTO "DeliveryIncident" (
            id, "tenantId", "branchId", "deliveryId", "runId", "attemptNo",
            "courierId", kind, source, "reportedBy", "intentId", status,
            severity, resolution, "resolvedAt", "resolvedBy", "goodsCustody",
            "updatedAt")
          VALUES (
            ${incidentId}, ${tenantId}, ${w.branchId}, ${c}, ${r0.runId}, 1,
            ${w.courierId}, 'CUSTOMER_ABSENT', 'COURIER',
            ${`courier:${w.courierId}`}, ${`gesto-${randomUUID()}`},
            'RESOLVED', 'WARNING', 'RETURN_TO_STORE', now(),
            'user:operador-v3', 'RETURNED_TO_STORE', now())`);
        await prisma.$executeRaw(Prisma.sql`
          INSERT INTO "DeliveryIncidentEntry" (
            id, "tenantId", "branchId", "incidentId", seq, type, actor, body)
          VALUES (${entryId}, ${tenantId}, ${w.branchId}, ${incidentId}, 1,
            'INSTRUCTION', 'user:operador-v3', 'Volte para a loja')`);
      });

      // A corrida EM ANDAMENTO que a V3 despachou: plano aplicado (rev. 1),
      // A ja concluida fisicamente no "Entreguei", B na rua.
      const runId = randomUUID();
      await prisma.deliveryRun.create({
        data: {
          id: runId,
          tenantId,
          branchId: w.branchId,
          courierId: w.courierId,
          dispatchedAt: new Date(Date.now() - 40 * 60_000),
          dispatchedBy: "operador-v3",
        },
      });
      const planId = randomUUID();
      await comoAV3(() =>
        prisma.$executeRaw(Prisma.sql`
          INSERT INTO "DeliveryRunPlanRevision" (
            id, "tenantId", "branchId", "runId", "courierId", revision,
            "baseRevision", state, reason, "startPoint", sequence, legs,
            "appliedAt")
          VALUES (${planId}, ${tenantId}, ${w.branchId}, ${runId},
            ${w.courierId}, 1, 0, 'APPLIED', 'DISPATCH',
            '{"kind":"STORE"}'::jsonb, '[]'::jsonb, '[]'::jsonb, now())`),
      );
      const a = await seedStop(prisma, w, runId, 1, "CONCLUIDA_PELA_V3");
      const b = await seedStop(prisma, w, runId, 2, "NA_RUA");
      // Cada saida da V3 soma uma tentativa: as duas estao na primeira.
      await comoAV3(() =>
        prisma.$executeRaw(Prisma.sql`
          UPDATE "DeliveryOrder" SET "attemptNo" = 1
          WHERE "tenantId" = ${tenantId} AND "branchId" = ${w.branchId}
            AND "runId" = ${runId}`),
      );
      // A declaracao da porta de A, na tabela da V3 (uma forma, dinheiro,
      // recebido, revisao 1), e a projecao de compatibilidade nas colunas
      // antigas — exatamente o par que a V3 grava nesse caso.
      const declarationId = randomUUID();
      await comoAV3(() =>
        prisma.$executeRaw(Prisma.sql`
          INSERT INTO "DeliveryDoorDeclaration" (
            id, "tenantId", "branchId", "deliveryId", "runId", "attemptNo",
            "courierId", revision, source, actor, "intentId", outcome, parts,
            "receivedCents", "cashAmountCents", "changeCents", "basisDueCents",
            "basisState", "dueAtAcceptCents")
          VALUES (
            ${declarationId}, ${tenantId}, ${w.branchId}, ${a.deliveryId},
            ${runId}, 1, ${w.courierId}, 1, 'COURIER',
            ${`courier:${w.courierId}`}, ${`gesto-${randomUUID()}`},
            'RECEIVED',
            ${JSON.stringify([{ method: "CASH", amountCents: TOTAL }])}::jsonb,
            ${TOTAL}, ${TOTAL}, 0, ${TOTAL}, 'DUE', ${TOTAL})`),
      );
      await prisma.deliveryOrder.updateMany({
        where: { id: a.deliveryId, tenantId, branchId: w.branchId },
        data: {
          courierDeclaredPaymentMethod: "CASH",
          courierDeclaredAt: a.deliveredAt,
        },
      });

      const antes = await comoAV3(() => v3Facts(prisma, tenantId));
      expect(antes).toMatchObject({
        declarations: [declarationId],
        incidents: [incidentId],
        entries: [entryId],
        plans: [planId],
      });
      expect(antes.receipts).toHaveLength(2);
      const revisaoAntes = await comoAV3(() => portalRevision(prisma, w));
      // A baixa que a V3 fez em A ja esta no estoque.
      expect(await stock(prisma, w)).toBe(ESTOQUE_INICIAL - 1);

      // ---- o codigo N-1 --------------------------------------------------
      // 1. O PORTAL do N-1 abre (o link dele, a porta dele) e le a corrida.
      const issued = await s.links.issue(actor(w), w.courierId);
      const token = issued.href.slice(issued.href.lastIndexOf("/") + 1);
      const run = await guard(prisma, harness.tenantContext, token);
      const vista = await s.links.readRun(run);
      expect(
        vista.run.stops
          .map((stop) => `${stop.deliveryId}:${stop.status}`)
          .sort(),
      ).toEqual(
        [`${a.deliveryId}:DELIVERED`, `${b.deliveryId}:DISPATCHED`].sort(),
      );
      // 2. A CENTRAL do N-1 abre o instantaneo com a corrida na rua.
      const snapshot = await s.delivery.mapSnapshot(
        tenantId,
        w.branchId,
        false,
      );
      expect(snapshot.runs.map((row) => row.id)).toContain(runId);
      expect(snapshot.deliveries.map((row) => row.id)).toEqual(
        expect.arrayContaining([a.deliveryId, b.deliveryId]),
      );
      // 3. O RECIBO da corrida recolhida (e corrigida) pela V3: o N-1 le o
      // espelho v1 — a contagem ORIGINAL. A correcao continua na tabela de
      // revisoes e volta a valer no roll-forward; e a limitacao documentada
      // do leitor antigo, nao uma perda.
      const reciboAntigo = await s.runs.receipt(tenantId, w.branchId, r0.runId);
      expect(reciboAntigo).toMatchObject({
        receiptId: r0.receiptIds[0],
        runId: r0.runId,
        summary: {
          schema: 1,
          receivedCashCents: 990,
          differenceCents: -10,
          closed: true,
          custody: [],
        },
      });
      expect((await s.runs.readRun(tenantId, w.branchId, r0.runId)).phase).toBe(
        "CLOSED",
      );
      // 4. O "Entreguei" do portal N-1 em B (ele nao conhece tentativa).
      await s.links.reportDelivered(run, b.deliveryId, new Date());
      // 5. O RECOLHER do N-1.
      const visto = await s.runs.readRun(tenantId, w.branchId, runId);
      expect(visto.collect).toMatchObject({
        eligible: true,
        expectedCashCents: 2 * TOTAL,
      });
      const recolhido = await s.runs.collect(
        tenantId,
        w.branchId,
        runId,
        {
          summaryVersion: visto.collect.summaryVersion,
          expectedCashCents: visto.collect.expectedCashCents,
        },
        actor(w),
        `rollback-collect-${randomUUID()}`,
        visto.version,
      );
      expect(recolhido).toMatchObject({
        ok: true,
        runId,
        settlement: "SETTLED",
        closed: true,
      });

      // ---- o razao -------------------------------------------------------
      // A baixa de A NAO se repete: um movimento por item. O de B e o do
      // acerto, o momento da geracao N-1.
      expect(await consumptions(prisma, w, a.itemId)).toBe(1);
      expect(await consumptions(prisma, w, b.itemId)).toBe(1);
      expect(await stock(prisma, w)).toBe(ESTOQUE_INICIAL - 2);
      // O dinheiro: um recebimento por conta, as duas fechadas.
      for (const stop of [a, b]) {
        expect(
          await prisma.externalPaymentRecord.count({
            where: { tenantId, branchId: w.branchId, billId: stop.billId },
          }),
        ).toBe(1);
        const bill = await prisma.bill.findFirstOrThrow({
          where: { tenantId, branchId: w.branchId, id: stop.billId },
          select: { status: true, paidCents: true },
        });
        expect(bill).toEqual({ status: "CLOSED", paidCents: TOTAL });
      }
      // O horario fisico que a V3 aceitou em A continua o mesmo, e o pedido
      // de B foi concluido pelo acerto do N-1.
      const aDepois = await prisma.deliveryOrder.findFirstOrThrow({
        where: { tenantId, branchId: w.branchId, id: a.deliveryId },
        select: { deliveredAt: true },
      });
      expect(aDepois.deliveredAt?.toISOString()).toBe(
        a.deliveredAt?.toISOString(),
      );
      const pedidoB = await prisma.order.findFirstOrThrow({
        where: { tenantId, branchId: w.branchId, id: b.orderId },
        select: { status: true },
      });
      expect(pedidoB.status).toBe("DELIVERED");

      // ---- nada da V3 foi apagado ----------------------------------------
      const depois = await comoAV3(() => v3Facts(prisma, tenantId));
      expect(depois).toEqual(antes);
      const tentativas = await comoAV3(() =>
        prisma.$queryRaw<Array<{ id: string; attemptNo: number }>>(
          Prisma.sql`SELECT id, "attemptNo" FROM "DeliveryOrder"
            WHERE "tenantId" = ${tenantId} AND "branchId" = ${w.branchId}
            ORDER BY id`,
        ),
      );
      expect(
        Object.fromEntries(tentativas.map((row) => [row.id, row.attemptNo])),
      ).toEqual({ [a.deliveryId]: 1, [b.deliveryId]: 1, [c]: 2 });
      // O recibo e append-only NO BANCO: nem um codigo que tentasse apagaria.
      await expect(
        comoAV3(() =>
          prisma.$executeRaw(Prisma.sql`
            DELETE FROM "DeliveryRunReceiptRevision"
            WHERE "tenantId" = ${tenantId} AND id = ${r0.receiptIds[0]}`),
        ),
      ).rejects.toThrow(/append-only/);

      // ---- os gatilhos da V3 seguem de pe sob as escritas do N-1 ---------
      expect(await comoAV3(() => portalRevision(prisma, w))).toBeGreaterThan(
        revisaoAntes,
      );
    },
  );
});

// ---------------------------------------------------------------------------

type World = {
  tenantId: string;
  branchId: string;
  courierId: string;
  stationId: string;
  productId: string;
  ingredientId: string;
};

type Stop = {
  deliveryId: string;
  orderId: string;
  itemId: string;
  billId: string;
  deliveredAt: Date | null;
};

type AsV3 = <T>(callback: () => Promise<T>) => Promise<T>;

async function seedWorld(
  prisma: PrismaService,
  tenantId: string,
): Promise<World> {
  const branchId = randomUUID();
  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: "Cantina do Rollback",
      slug: `rollback-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  const courierId = randomUUID();
  await prisma.courier.create({
    data: {
      id: courierId,
      tenantId,
      branchId,
      name: "Joao da moto",
      status: "ON_ROUTE",
      isActive: true,
    },
  });
  const stationId = randomUUID();
  await prisma.kitchenStation.create({
    data: { id: stationId, tenantId, branchId, name: "Cozinha" },
  });
  const ingredientId = randomUUID();
  await prisma.ingredient.create({
    data: {
      id: ingredientId,
      tenantId,
      branchId,
      name: "Pao",
      unit: UnitOfMeasure.UNIT,
      // A baixa que a V3 ja fez em A (o movimento semeado em `seedStop`).
      currentStock: new Prisma.Decimal(ESTOQUE_INICIAL - 1),
      minimumStock: new Prisma.Decimal(0),
      averageCostCents: 100,
    },
  });
  const productId = randomUUID();
  await prisma.product.create({
    data: {
      id: productId,
      tenantId,
      branchId,
      name: "Lanche",
      priceCents: TOTAL,
    },
  });
  const recipeId = randomUUID();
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
  await prisma.cashRegister.create({
    data: {
      tenantId,
      branchId,
      name: "Caixa 1",
      status: "OPEN",
      openedAt: new Date(),
      openedBy: "operador-v3",
    },
  });
  return { tenantId, branchId, courierId, stationId, productId, ingredientId };
}

/**
 * Uma parada do link publico, em dinheiro. `CONCLUIDA_PELA_V3`: o
 * "Entreguei" da V3 ja aplicou os efeitos fisicos — pedido, comanda e item
 * DELIVERED, `stockConsumedAt` no item e o movimento `SALE_CONSUMPTION` dele
 * (o estoque do mundo ja nasce descontado). O dinheiro NAO: a conta espera o
 * recolhimento, como na V3.
 */
async function seedStop(
  prisma: PrismaService,
  w: World,
  runId: string,
  seq: number,
  shape: "CONCLUIDA_PELA_V3" | "NA_RUA",
): Promise<Stop> {
  const concluded = shape === "CONCLUIDA_PELA_V3";
  const deliveredAt = concluded ? new Date(Date.now() - 12 * 60_000) : null;
  const orderId = randomUUID();
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId: w.tenantId,
      branchId: w.branchId,
      code: `DLV-${orderId.slice(0, 8)}`,
      channel: "DELIVERY",
      origin: "PUBLIC_LINK",
      status: concluded ? "DELIVERED" : "READY",
      createdBy: "rollback-fixture",
      subtotalCents: TOTAL,
      totalCents: TOTAL,
    },
  });
  const itemId = randomUUID();
  await prisma.orderItem.create({
    data: {
      id: itemId,
      tenantId: w.tenantId,
      branchId: w.branchId,
      orderId,
      productId: w.productId,
      kitchenStationId: w.stationId,
      quantity: 1,
      unitPriceCents: TOTAL,
      status: concluded ? OrderItemStatus.DELIVERED : OrderItemStatus.READY,
      deliveredAt,
      stockConsumedAt: deliveredAt,
      stockTimingSnapshot: "ON_ITEM_DELIVERED",
      recipeSnapshot: [
        {
          ingredientId: w.ingredientId,
          ingredientName: "Pao",
          quantityPerUnit: "1",
          unitCostCents: 100,
        },
      ],
    },
  });
  await prisma.kitchenTicket.create({
    data: {
      tenantId: w.tenantId,
      branchId: w.branchId,
      orderId,
      kitchenStationId: w.stationId,
      status: concluded ? "DELIVERED" : "READY",
      readyAt: new Date(Date.now() - 45 * 60_000),
      deliveredAt,
      items: { create: [{ orderItemId: itemId }] },
    },
  });
  if (concluded) {
    await prisma.stockMovement.create({
      data: {
        tenantId: w.tenantId,
        branchId: w.branchId,
        ingredientId: w.ingredientId,
        type: "SALE_CONSUMPTION",
        quantity: new Prisma.Decimal(-1),
        unitCostCents: 100,
        totalCostCents: 100,
        reason: "Consumo de Lanche",
        referenceType: "ORDER_ITEM",
        referenceId: itemId,
        createdBy: `courier:${w.courierId}`,
      },
    });
  }
  const bill = await prisma.bill.create({
    data: {
      tenantId: w.tenantId,
      branchId: w.branchId,
      orderId,
      channel: "DELIVERY",
      status: "PAYMENT_REQUESTED",
      subtotalCents: TOTAL,
      totalCents: TOTAL,
      paidCents: 0,
    },
    select: { id: true },
  });
  await prisma.publicOrderTicket.create({
    data: {
      tenantId: w.tenantId,
      branchId: w.branchId,
      orderId,
      clientRequestId: randomUUID(),
      trackingTokenHash: randomUUID().replaceAll("-", "").repeat(2),
      channel: "DELIVERY",
      status: "ACCEPTED",
      customerName: "Cliente",
      customerPhone: "11999990000",
      itemsSnapshot: [],
      subtotalCents: TOTAL,
      totalCents: TOTAL,
      menuEtag: "etag",
      expiresAt: new Date(Date.now() + 60 * 60_000),
      sourceIpHash: "hash",
      paymentIntent: "CASH_ON_DELIVERY",
      cashTenderedCents: TOTAL,
      cashChangeCents: 0,
    },
  });
  const deliveryId = randomUUID();
  await prisma.deliveryOrder.create({
    data: {
      id: deliveryId,
      tenantId: w.tenantId,
      branchId: w.branchId,
      orderId,
      code: `#D-${deliveryId.slice(0, 4)}`,
      customerName: "Cliente",
      addressLine: `Rua ${seq}, ${seq}00`,
      latitude: -23.52 + seq * 0.001,
      longitude: -46.63,
      items: [{ name: "Lanche", qty: 1 }],
      totalCents: TOTAL,
      courierId: w.courierId,
      runId,
      routeSeq: seq,
      distanceMeters: 2_000,
      returnDistanceMeters: 2_000,
      dispatchedAt: new Date(Date.now() - 40 * 60_000),
      paymentMethod: "CASH",
      version: 1,
      status: concluded ? "DELIVERED" : "DISPATCHED",
      arrivedAt: deliveredAt,
      deliveredAt,
      courierReportedDeliveredAt: deliveredAt,
    },
  });
  return { deliveryId, orderId, itemId, billId: bill.id, deliveredAt };
}

/**
 * Uma corrida ANTERIOR, recolhida pela V3, com o recibo e a correcao da
 * contagem gravados como revisoes (6.2 / 6.5) — e o espelho v1 nas colunas
 * antigas, que o N-1 le.
 */
async function seedCollectedRun(prisma: PrismaService, w: World, asV3: AsV3) {
  const runId = randomUUID();
  const receiptIds = [randomUUID(), randomUUID()];
  const collectedAt = new Date(Date.now() - 2 * 60 * 60_000);
  await prisma.deliveryRun.create({
    data: {
      id: runId,
      tenantId: w.tenantId,
      branchId: w.branchId,
      courierId: w.courierId,
      dispatchedAt: new Date(Date.now() - 3 * 60 * 60_000),
      dispatchedBy: "operador-v3",
      returnedAt: collectedAt,
      returnedBy: "operador-v3",
      returnSource: "COLLECT",
      collectedAt,
      collectedBy: "operador-v3",
      collectedCashCents: 990,
      collectionReceiptId: receiptIds[0],
      // O espelho v1 EXATAMENTE na forma que a V3 grava (o passo g do
      // Recolher em `delivery-run.service.ts`): schema 1, com as chaves que a
      // V3 acrescentou (parcial, mercadoria devolvida, custodia).
      collectionSummary: {
        schema: 1,
        receiptId: receiptIds[0],
        previousReceiptIds: [],
        previousCollections: [],
        runId,
        collectedAt: collectedAt.toISOString(),
        collectedBy: "operador-v3",
        returnedAt: collectedAt.toISOString(),
        settlement: "SETTLED",
        settlementPendingReason: null,
        summaryVersion: "v3-fixture",
        expectedCashCents: 1_000,
        receivedCashCents: 990,
        differenceCents: -10,
        note: "faltou uma nota",
        cashSalesCents: 1_000,
        changeFundCents: 0,
        prepaidCents: 0,
        alreadySettledCents: 0,
        electronic: [],
        notReceived: [],
        partial: [],
        goodsReturned: [],
        custodyCents: 0,
        custody: [],
        stops: [],
        closed: true,
        legacyMaterialized: false,
      },
      closedAt: collectedAt,
    },
  });
  const insert = (id: string, patch: Record<string, unknown>) => {
    const row: Record<string, unknown> = {
      id,
      commandId: id,
      tenantId: w.tenantId,
      branchId: w.branchId,
      runId,
      seq: 1,
      kind: "COLLECT",
      supersedesId: null,
      actorId: "operador-v3",
      settlement: "SETTLED",
      settlementPendingReason: null,
      expectedCashCents: 1_000,
      countKind: "COUNTED",
      countedCashCents: 990,
      differenceCents: -10,
      countReason: "faltou uma nota",
      cashSalesCents: 1_000,
      changeFundCents: 0,
      prepaidCents: 0,
      electronicCents: 0,
      notReceivedCents: 0,
      body: JSON.stringify({ schema: 2 }),
      ...patch,
    };
    const names = Object.keys(row);
    return prisma.$executeRawUnsafe(
      `INSERT INTO "DeliveryRunReceiptRevision" (${names
        .map((name) => `"${name}"`)
        .join(", ")}) VALUES (${names
        .map((name, index) =>
          name === "body" ? `$${index + 1}::jsonb` : `$${index + 1}`,
        )
        .join(", ")})`,
      ...names.map((name) => row[name]),
    );
  };
  await asV3(async () => {
    await insert(receiptIds[0], {});
    await insert(receiptIds[1], {
      seq: 2,
      kind: "COUNT_CORRECTION",
      supersedesId: receiptIds[0],
      countKind: "CORRECTED",
      countedCashCents: 1_000,
      differenceCents: 0,
      countReason: "a nota estava no bolso",
    });
    // O contador da corrida acompanha o recibo, como a V3 grava.
    await prisma.$executeRaw(Prisma.sql`
      UPDATE "DeliveryRun" SET "receiptSeq" = 2
      WHERE "tenantId" = ${w.tenantId} AND "branchId" = ${w.branchId}
        AND id = ${runId}`);
  });
  return { runId, receiptIds };
}

/** C: saiu duas vezes pela V3; a segunda entregou, voltou e foi acertada. */
async function seedClosedSecondAttempt(
  prisma: PrismaService,
  w: World,
  runId: string,
) {
  const id = randomUUID();
  const entregue = new Date(Date.now() - 150 * 60_000);
  await prisma.deliveryOrder.create({
    data: {
      id,
      tenantId: w.tenantId,
      branchId: w.branchId,
      code: `#D-${id.slice(0, 4)}`,
      customerName: "Cliente",
      addressLine: "Rua Tres, 300",
      latitude: -23.5,
      longitude: -46.6,
      totalCents: 1_000,
      courierId: w.courierId,
      runId,
      routeSeq: 1,
      dispatchedAt: new Date(Date.now() - 170 * 60_000),
      status: "DELIVERED",
      paymentStatus: "PAID_AT_DOOR",
      paymentMethod: "CASH",
      arrivedAt: entregue,
      deliveredAt: entregue,
      courierReportedDeliveredAt: entregue,
      settledAt: new Date(Date.now() - 2 * 60 * 60_000),
      returnedAt: new Date(Date.now() - 2 * 60 * 60_000),
    },
  });
  return id;
}

/** Os ids de cada fato da V3 do tenant, para "nada apagado". */
async function v3Facts(prisma: PrismaService, tenantId: string) {
  const ids = async (table: string) =>
    (
      await prisma.$queryRawUnsafe<Array<{ id: string }>>(
        `SELECT id FROM "${table}" WHERE "tenantId" = $1 ORDER BY id`,
        tenantId,
      )
    ).map((row) => row.id);
  return {
    declarations: await ids("DeliveryDoorDeclaration"),
    incidents: await ids("DeliveryIncident"),
    entries: await ids("DeliveryIncidentEntry"),
    plans: await ids("DeliveryRunPlanRevision"),
    receipts: await ids("DeliveryRunReceiptRevision"),
  };
}

async function portalRevision(prisma: PrismaService, w: World) {
  const rows = await prisma.$queryRaw<Array<{ revision: number }>>(
    Prisma.sql`SELECT revision FROM "CourierPortalRevision"
      WHERE "tenantId" = ${w.tenantId} AND "branchId" = ${w.branchId}
        AND "courierId" = ${w.courierId}`,
  );
  return rows[0]?.revision ?? 0;
}

async function stock(prisma: PrismaService, w: World) {
  const row = await prisma.ingredient.findFirstOrThrow({
    where: { tenantId: w.tenantId, branchId: w.branchId, id: w.ingredientId },
    select: { currentStock: true },
  });
  return Number(row.currentStock);
}

function consumptions(prisma: PrismaService, w: World, itemId: string) {
  return prisma.stockMovement.count({
    where: {
      tenantId: w.tenantId,
      branchId: w.branchId,
      type: "SALE_CONSUMPTION",
      referenceType: "ORDER_ITEM",
      referenceId: itemId,
    },
  });
}

function actor(w: World): JwtPayload {
  return {
    sub: "operador-rollback",
    tenantId: w.tenantId,
    branchId: w.branchId,
    email: "operador@mawall.invalid",
    authVersion: 1,
  };
}

/** A porta do portal do N-1, com o contexto de tenant REAL do harness. */
async function guard(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  token: string,
) {
  const request = { params: { token } } as unknown as CourierRunRequest;
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  await new CourierLinkGuard(prisma, tenantContext).canActivate(context);
  return request.courierRun!;
}

/**
 * Os servicos do N-1, montados como nos specs de integracao DELE
 * (`delivery-run-stock-lock`): o estoque de verdade na baixa da entrega, o
 * fechamento canonico de verdade nas contas (com o estoque dela inerte — os
 * itens baixam na entrega, nao no fechamento) e o kernel de idempotencia.
 */
function build(prisma: PrismaService) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  const stockService = new StockService(prisma, audit, realtime, {
    ensureBranchSettings: jest.fn().mockResolvedValue({
      allowNegativeStock: true,
      autoMarkProductUnavailableWithoutStock: false,
      stockConsumptionTiming: "ON_ITEM_DELIVERED",
    }),
  } as unknown as SettingsService);
  const bills = new BillsService(
    prisma,
    audit,
    realtime,
    {
      ensureBranchSettings: jest.fn().mockResolvedValue({}),
    } as unknown as SettingsService,
    {
      consumeOrderItemsAtTiming: jest.fn().mockResolvedValue([]),
    } as unknown as StockService,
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
    stockService,
    NOOP_DOMAIN_EVENTS,
  );
  const links = new CourierLinkService(
    prisma,
    configService(process.env.DATABASE_URL ?? "", {
      PUBLIC_STORE_ORIGIN: "https://pedir.mawall.test",
      PUBLIC_STORE_TOKEN_SECRET: "segredo-do-ensaio-de-rollback",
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
    new IdempotencyService(prisma),
  );
  return { delivery, links, runs };
}

function configService(
  databaseUrl: string,
  extra: Record<string, string> = {},
): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === "DATABASE_URL") return databaseUrl;
      if (key === "DATABASE_POOL_SIZE") return 4;
      if (key === "NODE_ENV") return "test";
      if (key in extra) return extra[key];
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === "DATABASE_URL") return databaseUrl;
      if (key in extra) return extra[key];
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
