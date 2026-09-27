import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { Client } from 'pg';
import type {
  AuditLogService,
  CreateAuditLogInput,
} from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import { MONEY_COMMAND_SCOPES } from '../domain-events/money-command-scopes';
import type { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import { purgeDeliveryRunReceiptRevisionsForTest } from '../testing/delivery-run-receipt-revisions';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import {
  readRevisionBody,
  type ReceiptRevisionBody,
} from './delivery-run-receipt';
import { DeliveryRunService } from './delivery-run.service';
import type { CollectDeliveryRunDto } from './delivery.dto';
import { DeliveryService } from './delivery.service';

jest.setTimeout(60_000);

/** A: conta de R$ 70 em dinheiro, nota de R$ 100 combinada no pedido publico. */
const A_TOTAL = 7_000;
const A_NOTA = 10_000;
/** B: R$ 50 pagos online, comprovados pela conta sem saldo. */
const B_TOTAL = 5_000;
/** O fundo de troco que saiu com o motoboy. */
const FUNDO = 3_000;

/**
 * O RECIBO DA CORRIDA, REVISAO A REVISAO, CONTRA O POSTGRES DE VERDADE
 * (Entregas V3, subpasso 6.1).
 *
 * Ate aqui o recibo morava num JSON que cada recolhimento REESCREVIA
 * (`DeliveryRun.collectionSummary`): o segundo recolhimento de uma corrida
 * pendente apagava as paradas, os eletronicos e os pagamentos do primeiro, e o
 * id do primeiro recibo deixava de ser encontravel — inclusive pela
 * recuperacao do proprio comando que o criou (B03).
 */
describe('o recibo da corrida, revisao a revisao (integracao)', () => {
  let prisma: PrismaService;
  let client: Client;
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
    const pgUrl = new URL(databaseUrl);
    pgUrl.searchParams.delete('schema');
    client = new Client({ connectionString: pgUrl.toString() });
    await client.connect();
    await client.query(`SET search_path TO public`);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Delivery run receipt tenant',
        slug: `delivery-run-receipt-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    // O recibo e so de acrescimo e RESTRICT para a corrida e o tenant: sai
    // primeiro, pelo atalho que so existe no banco descartavel.
    await purgeDeliveryRunReceiptRevisionsForTest(tenantId);
    await tenantFixture.runInTenant(async () => {
      await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.deliveryRun.deleteMany({ where: { tenantId } });
      await prisma.cashRegister.deleteMany({ where: { tenantId } });
      await prisma.idempotencyKey.deleteMany({ where: { tenantId } });
      await prisma.publicOrderTicket.deleteMany({ where: { tenantId } });
      await prisma.bill.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      await prisma.order.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    if (client) await client.end();
    if (prisma) await prisma.onModuleDestroy();
  });

  // =======================================================================
  // B03 / FIN03e — A RECUPERACAO DEVOLVE O RECIBO DO PROPRIO GESTO
  // =======================================================================

  ti(
    'B03: a chave K1 sem resposta gravada, depois de R2, devolve R1 — e nao reescreve nada',
    async () => {
      const f = await seedRun(prisma, tenantId, { cashRegister: false });
      const { runs } = buildServices(prisma);
      const antes = await runs.readRun(tenantId, f.branchId, f.runId);

      // R1: caixa fechado, 90 contados de 100, com motivo.
      const k1 = `k1-${randomUUID()}`;
      const corpoK1 = corpo(antes, {
        receivedCashCents: 9_000,
        note: 'Faltou uma nota de 10',
      });
      const r1 = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpoK1,
        actor(f),
        k1,
        0,
      );
      expect(r1).toMatchObject({
        settlement: 'PENDING',
        cashCollectedCents: 9_000,
        differenceCents: -1_000,
      });

      // R2: caixa aberto, "Acertar agora" sem digitar valor.
      await openCashRegister(prisma, tenantId, f.branchId);
      const meio = await runs.readRun(tenantId, f.branchId, f.runId);
      const r2 = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(meio),
        actor(f),
        `k2-${randomUUID()}`,
        meio.version,
      );
      expect(r2.settlement).toBe('SETTLED');
      expect(r2.receiptId).not.toBe(r1.receiptId);

      // A resposta de K1 "se perdeu": o journal volta a nao ter resposta,
      // como depois de um commit cuja resposta nao chegou a ser gravada.
      const perdidas = await prisma.idempotencyKey.updateMany({
        where: {
          tenantId,
          scope: MONEY_COMMAND_SCOPES.collectDeliveryRun,
          key: k1,
        },
        data: {
          status: 'IN_PROGRESS',
          response: Prisma.DbNull,
          completedAt: null,
        },
      });
      expect(perdidas.count).toBe(1);

      const antesDoRetry = await checksums(client, tenantId, f.runId);
      const retry = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpoK1,
        actor(f),
        k1,
        0,
      );

      // O recibo DO GESTO K1 — nao o de K2, nem uma recusa.
      expect(retry).toEqual(r1);
      // E a recuperacao nao escreveu dinheiro, conta, parada, corrida nem
      // revisao.
      expect(await checksums(client, tenantId, f.runId)).toEqual(antesDoRetry);
    },
  );

  // =======================================================================
  // FIN03a — O ACERTO NAO REESCREVE A PRIMEIRA CONTAGEM
  // =======================================================================

  ti(
    'FIN03a: caixa fechado da R1 PENDENTE com 9000/10000 e motivo; o acerto da R2 SETTLEMENT CARRIED com o mesmo motivo, e a linha de R1 nao muda',
    async () => {
      const f = await seedRun(prisma, tenantId, { cashRegister: false });
      const { runs } = buildServices(prisma);
      const antes = await runs.readRun(tenantId, f.branchId, f.runId);

      const r1 = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes, {
          receivedCashCents: 9_000,
          note: 'Faltou uma nota de 10',
        }),
        actor(f),
        `k1-${randomUUID()}`,
        0,
      );
      const [rev1] = await revisoes(prisma, tenantId, f.runId);
      expect(rev1).toMatchObject({
        id: r1.receiptId,
        commandId: r1.receiptId,
        seq: 1,
        kind: 'COLLECT',
        supersedesId: null,
        actorId: 'operador-integration',
        settlement: 'PENDING',
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
        expectedCashCents: A_TOTAL + FUNDO,
        countKind: 'COUNTED',
        countedCashCents: 9_000,
        differenceCents: -1_000,
        countReason: 'Faltou uma nota de 10',
        cashSalesCents: A_TOTAL,
        changeFundCents: FUNDO,
        prepaidCents: B_TOTAL,
        electronicCents: 0,
        notReceivedCents: 0,
        // Caixa fechado: nenhum pagamento, nenhum caixa.
        cashRegisterIds: [],
      });
      expect(rev1.body).toMatchObject({
        schema: 2,
        collectedAt: r1.collectedAt,
        returnedAt: r1.returnedAt,
        stopsChanged: [],
        stops: [
          {
            deliveryId: f.deliveryA,
            kind: 'CASH',
            settled: false,
            paymentIds: [],
          },
          {
            deliveryId: f.deliveryB,
            kind: 'PREPAID',
            settled: false,
            paymentIds: [],
          },
        ],
      });
      const r1Antes = await rowChecksum(client, rev1.id);

      const registerId = await openCashRegister(prisma, tenantId, f.branchId);
      const meio = await runs.readRun(tenantId, f.branchId, f.runId);
      const r2 = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(meio),
        actor(f),
        `k2-${randomUUID()}`,
        meio.version,
      );
      expect(r2).toMatchObject({
        settlement: 'SETTLED',
        cashCollectedCents: 9_000,
        differenceCents: -1_000,
      });

      const lidas = await revisoes(prisma, tenantId, f.runId);
      expect(lidas).toHaveLength(2);
      const [, rev2] = lidas;
      const pagamentoA = await prisma.externalPaymentRecord.findFirstOrThrow({
        where: { tenantId, branchId: f.branchId, billId: f.billA },
      });
      expect(rev2).toMatchObject({
        id: r2.receiptId,
        commandId: r2.receiptId,
        seq: 2,
        kind: 'SETTLEMENT',
        supersedesId: rev1.id,
        settlement: 'SETTLED',
        settlementPendingReason: null,
        expectedCashCents: A_TOTAL + FUNDO,
        // Sem valor no corpo: o CONTADO da volta, e nao o esperado.
        countKind: 'CARRIED',
        countedCashCents: 9_000,
        differenceCents: -1_000,
        countReason: 'Faltou uma nota de 10',
        cashRegisterIds: [registerId],
      });
      expect(rev2.body).toMatchObject({
        schema: 2,
        // First-write-wins: a hora em que o motoboy foi RECEBIDO e a de R1.
        collectedAt: r1.collectedAt,
        resolvedPendingReason: 'CASH_REGISTER_CLOSED',
        stopsChanged: [f.deliveryA, f.deliveryB],
        stops: [
          {
            deliveryId: f.deliveryA,
            settled: true,
            paymentStatus: 'PAID_AT_DOOR',
            paymentIds: [pagamentoA.id],
            cashRegisterId: registerId,
          },
          {
            deliveryId: f.deliveryB,
            settled: true,
            paymentStatus: 'PREPAID',
            paymentIds: [],
          },
        ],
      });

      // R1 continua EXATAMENTE como foi escrita.
      expect(await rowChecksum(client, rev1.id)).toBe(r1Antes);

      // A corrida aponta para a ultima revisao, e o v1 continua escrito (P1).
      const run = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: f.runId, tenantId },
      });
      expect(run.receiptSeq).toBe(2);
      expect(run.collectionReceiptId).toBe(r2.receiptId);
      expect(run.collectionSummary).toMatchObject({
        schema: 1,
        receiptId: r2.receiptId,
        receivedCashCents: 9_000,
        note: 'Faltou uma nota de 10',
        previousReceiptIds: [r1.receiptId],
      });
    },
  );

  // =======================================================================
  // FIN03c — SO DE ACRESCIMO DE VERDADE
  // =======================================================================

  ti(
    'FIN03c: UPDATE, DELETE e TRUNCATE crus nas revisoes falham com 55000; CHECK recusa revisao incoerente',
    async () => {
      const f = await seedRun(prisma, tenantId);
      const { runs } = buildServices(prisma);
      const antes = await runs.readRun(tenantId, f.branchId, f.runId);
      await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes),
        actor(f),
        `k1-${randomUUID()}`,
        0,
      );
      const [rev] = await revisoes(prisma, tenantId, f.runId);
      const assinatura = await rowChecksum(client, rev.id);

      await expect(
        client.query(
          `UPDATE "DeliveryRunReceiptRevision" SET "countedCashCents" = 1 WHERE "tenantId" = $1`,
          [tenantId],
        ),
      ).rejects.toMatchObject({ code: '55000' });
      await expect(
        client.query(
          `DELETE FROM "DeliveryRunReceiptRevision" WHERE "tenantId" = $1`,
          [tenantId],
        ),
      ).rejects.toMatchObject({ code: '55000' });
      await expect(
        client.query(`TRUNCATE TABLE "DeliveryRunReceiptRevision"`),
      ).rejects.toMatchObject({ code: '55000' });

      // Uma revisao que diz "contado" sem numero nao entra (23514).
      await expect(
        client.query(
          `INSERT INTO "DeliveryRunReceiptRevision"
             ("id", "tenantId", "branchId", "runId", "seq", "kind", "supersedesId",
              "settlement", "countKind", "countedCashCents", "expectedCashCents",
              "cashSalesCents", "prepaidCents", "electronicCents", "notReceivedCents", "body")
           VALUES ($1, $2, $3, $4, 2, 'STOP_SETTLEMENT', $5,
              'SETTLED', 'COUNTED', NULL, 100, 0, 0, 0, 0, '{"schema":2}'::jsonb)`,
          [randomUUID(), tenantId, f.branchId, f.runId, rev.id],
        ),
      ).rejects.toMatchObject({ code: '23514' });

      expect(await rowChecksum(client, rev.id)).toBe(assinatura);
      await expect(
        prisma.deliveryRunReceiptRevision.count({
          where: { tenantId, branchId: f.branchId },
        }),
      ).resolves.toBe(1);
    },
  );

  // =======================================================================
  // D-C — O FECHAMENTO PELO CAMINHO UNITARIO DEIXA RECIBO
  // =======================================================================

  ti(
    'D-C: a parada nao recebida acertada na unidade fecha a corrida com STOP_SETTLEMENT — contagem mantida, referencias exatas',
    async () => {
      const f = await seedRun(prisma, tenantId, { onlineUnconfirmed: true });
      const { runs, delivery } = buildServices(prisma);
      const antes = await runs.readRun(tenantId, f.branchId, f.runId);
      const r1 = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes, { resolutions: [{ deliveryId: f.deliveryB }] }),
        actor(f),
        `k1-${randomUUID()}`,
        0,
      );
      expect(r1.settlementPendingReason).toBe('STOP_NOT_RECEIVED');
      const [rev1] = await revisoes(prisma, tenantId, f.runId);
      expect(rev1).toMatchObject({
        kind: 'COLLECT',
        settlement: 'PENDING',
        settlementPendingReason: 'STOP_NOT_RECEIVED',
        countKind: 'CONFIRMED_EXPECTED',
        countedCashCents: A_TOTAL + FUNDO,
        differenceCents: 0,
        notReceivedCents: B_TOTAL,
      });
      const r1Antes = await rowChecksum(client, rev1.id);
      const pagamentosAntes = await paymentsChecksum(client, tenantId);

      // O cliente paga B no balcao, pela baixa UNITARIA, com chave.
      const chave = `baixa-${randomUUID()}`;
      await delivery.completeDelivery(
        tenantId,
        f.branchId,
        f.deliveryB,
        { paymentMethod: 'PIX_EXTERNAL' },
        actor(f),
        chave,
      );
      const journal = await prisma.idempotencyKey.findFirstOrThrow({
        where: { tenantId, key: chave },
      });
      const pagamentoB = await prisma.externalPaymentRecord.findFirstOrThrow({
        where: { tenantId, branchId: f.branchId, billId: f.billB },
      });

      const lidas = await revisoes(prisma, tenantId, f.runId);
      expect(lidas).toHaveLength(2);
      const [, rev2] = lidas;
      expect(rev2).toMatchObject({
        seq: 2,
        kind: 'STOP_SETTLEMENT',
        supersedesId: rev1.id,
        // O journal da baixa unitaria, e nao um id inventado.
        commandId: journal.id,
        actorId: 'operador-integration',
        settlement: 'SETTLED',
        settlementPendingReason: null,
        // A custodia e a contagem sao as da volta (R1).
        expectedCashCents: A_TOTAL + FUNDO,
        countKind: 'CARRIED',
        countedCashCents: A_TOTAL + FUNDO,
        differenceCents: 0,
        cashSalesCents: A_TOTAL,
        notReceivedCents: 0,
        cashRegisterIds: [f.cashRegisterId],
      });
      expect(rev2.body).toMatchObject({
        resolvedPendingReason: 'STOP_NOT_RECEIVED',
        closedByStopId: f.deliveryB,
        stopsChanged: [f.deliveryB],
        notReceived: [],
        stops: [
          { deliveryId: f.deliveryA, settled: true },
          {
            deliveryId: f.deliveryB,
            settled: true,
            paymentStatus: 'PAID_AT_DOOR',
            paymentIds: [pagamentoB.id],
            cashRegisterId: f.cashRegisterId,
            parts: [
              {
                method: 'PIX_EXTERNAL',
                amountCents: B_TOTAL,
                tenderedCents: B_TOTAL,
                changeCents: 0,
              },
            ],
          },
        ],
      });

      // R1 intacta; o pagamento de A (de antes) intacto.
      expect(await rowChecksum(client, rev1.id)).toBe(r1Antes);
      expect(await paymentsChecksum(client, tenantId, [pagamentoB.id])).toBe(
        pagamentosAntes,
      );
      const run = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: f.runId, tenantId },
      });
      expect(run.closedAt).not.toBeNull();
      expect(run.receiptSeq).toBe(2);
      // O recibo v1 continua sendo o do recolhimento (JSON intacto).
      expect(run.collectionReceiptId).toBe(r1.receiptId);
    },
  );

  ti(
    'D-C: a corrida NUNCA recolhida, fechada por retornos e baixas unitarias, ganha STOP_CLOSURE sem contagem',
    async () => {
      const f = await seedRun(prisma, tenantId);
      const { delivery } = buildServices(prisma);

      // Retornos unitarios primeiro: presenca promovida, dinheiro ainda nao.
      await delivery.confirmReturn(
        tenantId,
        f.branchId,
        f.deliveryA,
        {},
        'operador-integration',
      );
      await delivery.confirmReturn(
        tenantId,
        f.branchId,
        f.deliveryB,
        {},
        'operador-integration',
      );
      await delivery.completeDelivery(
        tenantId,
        f.branchId,
        f.deliveryA,
        { paymentMethod: 'CASH', tenderedCents: A_NOTA },
        actor(f),
        `baixa-a-${randomUUID()}`,
      );
      await expect(revisoes(prisma, tenantId, f.runId)).resolves.toEqual([]);

      const chaveB = `baixa-b-${randomUUID()}`;
      await delivery.completeDelivery(
        tenantId,
        f.branchId,
        f.deliveryB,
        {},
        actor(f),
        chaveB,
      );
      const journalB = await prisma.idempotencyKey.findFirstOrThrow({
        where: { tenantId, key: chaveB },
      });
      const pagamentoA = await prisma.externalPaymentRecord.findFirstOrThrow({
        where: { tenantId, branchId: f.branchId, billId: f.billA },
      });

      const lidas = await revisoes(prisma, tenantId, f.runId);
      expect(lidas).toHaveLength(1);
      expect(lidas[0]).toMatchObject({
        seq: 1,
        kind: 'STOP_CLOSURE',
        supersedesId: null,
        commandId: journalB.id,
        settlement: 'SETTLED',
        settlementPendingReason: null,
        countKind: 'NONE',
        countedCashCents: null,
        differenceCents: null,
        countReason: null,
        expectedCashCents: A_TOTAL + FUNDO,
        cashSalesCents: A_TOTAL,
        changeFundCents: FUNDO,
        prepaidCents: B_TOTAL,
        electronicCents: 0,
        notReceivedCents: 0,
        cashRegisterIds: [f.cashRegisterId],
      });
      expect(lidas[0].body).toMatchObject({
        schema: 2,
        collectedAt: null,
        closedByStopId: f.deliveryB,
        stopsChanged: [f.deliveryA, f.deliveryB],
        stops: [
          {
            deliveryId: f.deliveryA,
            kind: 'CASH',
            settled: true,
            paymentIds: [pagamentoA.id],
            cashRegisterId: f.cashRegisterId,
            parts: [
              {
                method: 'CASH',
                amountCents: A_TOTAL,
                tenderedCents: A_NOTA,
                changeCents: A_NOTA - A_TOTAL,
              },
            ],
          },
          { deliveryId: f.deliveryB, kind: 'PREPAID', settled: true },
        ],
      });
      const run = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: f.runId, tenantId },
      });
      expect(run.closedAt).not.toBeNull();
      expect(run.collectedAt).toBeNull();
      expect(run.receiptSeq).toBe(1);
    },
  );

  // =======================================================================
  // D-D — O PAGAMENTO DIVIDIDO GUARDA TODAS AS REFERENCIAS
  // =======================================================================

  ti(
    'D-D: parada paga metade em especie e metade em Pix leva as DUAS referencias no recibo',
    async () => {
      const f = await seedRun(prisma, tenantId, { onlineUnconfirmed: true });
      const { runs } = buildServices(prisma);
      const antes = await runs.readRun(tenantId, f.branchId, f.runId);
      expect(antes.collect.expectedCashCents).toBeNull();

      const resultado = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes, {
          // O numero que o botao mostra: A 70 + B 20 em especie + fundo 30.
          expectedCashCents: A_TOTAL + 2_000 + FUNDO,
          resolutions: [
            {
              deliveryId: f.deliveryB,
              payments: [
                { method: 'CASH', amountCents: 2_000, tenderedCents: 2_000 },
                { method: 'PIX_EXTERNAL', amountCents: 3_000 },
              ],
            },
          ],
        }),
        actor(f),
        `k1-${randomUUID()}`,
        0,
      );
      expect(resultado.settlement).toBe('SETTLED');

      const pagamentosB = await prisma.externalPaymentRecord.findMany({
        where: { tenantId, branchId: f.branchId, billId: f.billB },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      expect(pagamentosB).toHaveLength(2);

      const [rev] = await revisoes(prisma, tenantId, f.runId);
      expect(rev).toMatchObject({
        countKind: 'CONFIRMED_EXPECTED',
        expectedCashCents: A_TOTAL + 2_000 + FUNDO,
        cashSalesCents: A_TOTAL + 2_000,
        electronicCents: 3_000,
        cashRegisterIds: [f.cashRegisterId],
      });
      const paradaB = corpoDa(rev).stops.find(
        (stop) => stop.deliveryId === f.deliveryB,
      );
      expect(paradaB).toMatchObject({ kind: 'ELECTRONIC', settled: true });
      expect([...(paradaB?.paymentIds ?? [])].sort()).toEqual(
        pagamentosB.map((p) => p.id).sort(),
      );
      // O v1 so guarda a primeira: e o defeito D-D que a revisao corrige.
      const run = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: f.runId, tenantId },
      });
      const v1 = run.collectionSummary as {
        stops: Array<{ deliveryId: string; paymentId: string | null }>;
      };
      expect(
        v1.stops.find((s) => s.deliveryId === f.deliveryB)?.paymentId,
      ).toBe(paradaB?.paymentIds[0]);
    },
  );

  // =======================================================================
  // A REVISAO DESCREVE; NAO MOVE DINHEIRO
  // =======================================================================

  ti(
    'a escrita da revisao nao muda pagamento, conta, parada, settledAt nem closedAt (medido dentro da transacao)',
    async () => {
      const f = await seedRun(prisma, tenantId, { cashRegister: false });
      const medidas: Medida[] = [];
      const { runs } = buildServices(spyingPrisma(prisma, tenantId, medidas));

      // COLLECT (pendente) e SETTLEMENT (acerto).
      const antes = await runs.readRun(tenantId, f.branchId, f.runId);
      await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes, { receivedCashCents: 9_000, note: 'Faltou 10' }),
        actor(f),
        `k1-${randomUUID()}`,
        0,
      );
      await openCashRegister(prisma, tenantId, f.branchId);
      const meio = await runs.readRun(tenantId, f.branchId, f.runId);
      await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(meio),
        actor(f),
        `k2-${randomUUID()}`,
        meio.version,
      );

      // STOP_CLOSURE: outra corrida, fechada pelo caminho unitario.
      const g = await seedRun(prisma, tenantId);
      const unitario = buildServices(spyingPrisma(prisma, tenantId, medidas));
      await unitario.delivery.confirmReturn(
        tenantId,
        g.branchId,
        g.deliveryA,
        {},
      );
      await unitario.delivery.confirmReturn(
        tenantId,
        g.branchId,
        g.deliveryB,
        {},
      );
      await unitario.delivery.completeDelivery(
        tenantId,
        g.branchId,
        g.deliveryA,
        { paymentMethod: 'CASH', tenderedCents: A_NOTA },
        actor(g),
      );
      await unitario.delivery.completeDelivery(
        tenantId,
        g.branchId,
        g.deliveryB,
        {},
        actor(g),
      );

      expect(medidas.map((m) => m.kind)).toEqual([
        'COLLECT',
        'SETTLEMENT',
        'STOP_CLOSURE',
      ]);
      for (const medida of medidas) {
        expect(medida.after).toEqual(medida.before);
      }
      await expect(
        prisma.deliveryRunReceiptRevision.count({ where: { tenantId } }),
      ).resolves.toBe(3);
    },
  );
});

// ===========================================================================
// Apoio
// ===========================================================================

type Fixture = {
  tenantId: string;
  branchId: string;
  courierId: string;
  runId: string;
  dispatchedAt: Date;
  deliveryA: string;
  deliveryB: string;
  billA: string;
  billB: string;
  cashRegisterId: string | null;
};

/**
 * A impressao digital do que o recibo NAO pode tocar: pagamentos, contas,
 * paradas (com `settledAt`) e a corrida (com `closedAt`). md5 da linha inteira,
 * ordenada por id — qualquer coluna que mude muda o texto.
 */
async function checksums(client: Client, tenantId: string, runId: string) {
  const digest = async (sql: string, params: unknown[]) => {
    const result = await client.query<{ digest: string | null }>(sql, params);
    return result.rows[0]?.digest ?? null;
  };
  return {
    payments: await digest(
      `SELECT md5(coalesce(string_agg(row_to_json(t)::text, '|' ORDER BY t."id"), '')) AS digest
         FROM "ExternalPaymentRecord" t WHERE t."tenantId" = $1`,
      [tenantId],
    ),
    bills: await digest(
      `SELECT md5(coalesce(string_agg(row_to_json(t)::text, '|' ORDER BY t."id"), '')) AS digest
         FROM "Bill" t WHERE t."tenantId" = $1`,
      [tenantId],
    ),
    stops: await digest(
      `SELECT md5(coalesce(string_agg(row_to_json(t)::text, '|' ORDER BY t."id"), '')) AS digest
         FROM "DeliveryOrder" t WHERE t."tenantId" = $1`,
      [tenantId],
    ),
    settledAt: await digest(
      `SELECT md5(coalesce(string_agg(coalesce(t."settledAt"::text, '~'), '|' ORDER BY t."id"), '')) AS digest
         FROM "DeliveryOrder" t WHERE t."tenantId" = $1`,
      [tenantId],
    ),
    run: await digest(
      `SELECT md5(row_to_json(t)::text) AS digest
         FROM "DeliveryRun" t WHERE t."tenantId" = $1 AND t."id" = $2`,
      [tenantId, runId],
    ),
    closedAt: await digest(
      `SELECT coalesce(t."closedAt"::text, '~') AS digest
         FROM "DeliveryRun" t WHERE t."tenantId" = $1 AND t."id" = $2`,
      [tenantId, runId],
    ),
    revisions: await digest(
      `SELECT md5(coalesce(string_agg(row_to_json(t)::text, '|' ORDER BY t."id"), '')) AS digest
         FROM "DeliveryRunReceiptRevision" t WHERE t."tenantId" = $1`,
      [tenantId],
    ),
  };
}

/** md5 da linha inteira de UMA revisao. */
async function rowChecksum(client: Client, id: string): Promise<string> {
  const result = await client.query<{ digest: string }>(
    `SELECT md5(row_to_json(t)::text) AS digest
       FROM "DeliveryRunReceiptRevision" t WHERE t."id" = $1`,
    [id],
  );
  if (result.rows.length !== 1) throw new Error(`revisao ${id} ausente`);
  return result.rows[0].digest;
}

/** md5 dos pagamentos do tenant, menos os ids informados. */
async function paymentsChecksum(
  client: Client,
  tenantId: string,
  exceptIds: string[] = [],
): Promise<string> {
  const result = await client.query<{ digest: string }>(
    `SELECT md5(coalesce(string_agg(row_to_json(t)::text, '|' ORDER BY t."id"), '')) AS digest
       FROM "ExternalPaymentRecord" t
      WHERE t."tenantId" = $1 AND NOT (t."id" = ANY($2::text[]))`,
    [tenantId, exceptIds],
  );
  return result.rows[0].digest;
}

/** As revisoes da corrida, na ordem. */
function revisoes(prisma: PrismaService, tenantId: string, runId: string) {
  return prisma.deliveryRunReceiptRevision.findMany({
    where: { tenantId, runId },
    orderBy: { seq: 'asc' },
  });
}

/** O corpo gravado, lido pelo MESMO leitor da recuperacao. */
function corpoDa(revision: { body: Prisma.JsonValue }): ReceiptRevisionBody {
  const body = readRevisionBody(revision.body);
  if (!body) throw new Error('corpo da revisao ilegivel');
  return body;
}

type Digests = Record<string, string | null>;
type Medida = { kind: string; before: Digests; after: Digests };

/**
 * O que a revisao NAO pode tocar, medido pela PROPRIA transacao do fato (ela
 * ve as proprias escritas ainda nao confirmadas): pagamentos, contas, paradas
 * (com `settledAt`) e corridas (com `closedAt`).
 */
async function txChecksums(
  tx: Prisma.TransactionClient,
  tenantId: string,
): Promise<Digests> {
  const one = async (sql: Prisma.Sql) => {
    const rows = await tx.$queryRaw<Array<{ digest: string | null }>>(sql);
    return rows[0]?.digest ?? null;
  };
  return {
    payments: await one(
      Prisma.sql`SELECT md5(coalesce(string_agg(row_to_json(t)::text, '|' ORDER BY t."id"), '')) AS digest FROM "ExternalPaymentRecord" t WHERE t."tenantId" = ${tenantId}`,
    ),
    bills: await one(
      Prisma.sql`SELECT md5(coalesce(string_agg(row_to_json(t)::text, '|' ORDER BY t."id"), '')) AS digest FROM "Bill" t WHERE t."tenantId" = ${tenantId}`,
    ),
    stops: await one(
      Prisma.sql`SELECT md5(coalesce(string_agg(row_to_json(t)::text, '|' ORDER BY t."id"), '')) AS digest FROM "DeliveryOrder" t WHERE t."tenantId" = ${tenantId}`,
    ),
    settledAt: await one(
      Prisma.sql`SELECT md5(coalesce(string_agg(coalesce(t."settledAt"::text, '~'), '|' ORDER BY t."id"), '')) AS digest FROM "DeliveryOrder" t WHERE t."tenantId" = ${tenantId}`,
    ),
    runs: await one(
      Prisma.sql`SELECT md5(coalesce(string_agg(row_to_json(t)::text, '|' ORDER BY t."id"), '')) AS digest FROM "DeliveryRun" t WHERE t."tenantId" = ${tenantId}`,
    ),
    closedAt: await one(
      Prisma.sql`SELECT md5(coalesce(string_agg(coalesce(t."closedAt"::text, '~'), '|' ORDER BY t."id"), '')) AS digest FROM "DeliveryRun" t WHERE t."tenantId" = ${tenantId}`,
    ),
  };
}

type TransactionHandler = (tx: Prisma.TransactionClient) => Promise<unknown>;
type TransactionOptions = Parameters<PrismaService['$transaction']>[1];

/**
 * Um Prisma que mede, dentro de cada transacao, o antes e o depois de TODA
 * escrita de revisao do recibo — e nada mais muda no caminho.
 */
function spyingPrisma(
  prisma: PrismaService,
  tenantId: string,
  medidas: Medida[],
): PrismaService {
  const spyTx = (tx: Prisma.TransactionClient): Prisma.TransactionClient =>
    new Proxy(tx, {
      get(target, property) {
        if (property !== 'deliveryRunReceiptRevision') {
          return Reflect.get(target, property, target) as unknown;
        }
        const delegate = target.deliveryRunReceiptRevision;
        return new Proxy(delegate, {
          get(inner, innerProperty) {
            if (innerProperty !== 'create') {
              return Reflect.get(inner, innerProperty, inner) as unknown;
            }
            return async (
              args: Prisma.DeliveryRunReceiptRevisionCreateArgs,
            ) => {
              const before = await txChecksums(target, tenantId);
              const created = await inner.create(args);
              const after = await txChecksums(target, tenantId);
              medidas.push({ kind: String(args.data.kind), before, after });
              return created;
            };
          },
        });
      },
    });
  return new Proxy(prisma, {
    get(target, property) {
      if (property !== '$transaction') {
        return Reflect.get(target, property, target) as unknown;
      }
      return (handler: TransactionHandler, options?: TransactionOptions) =>
        target.$transaction((tx) => handler(spyTx(tx)), options);
    },
  });
}

function actor(f: Fixture): JwtPayload {
  return {
    sub: 'operador-integration',
    tenantId: f.tenantId,
    branchId: f.branchId,
    email: 'operador@mawall.invalid',
    authVersion: 1,
  };
}

function corpo(
  visto: {
    collect: { summaryVersion: string; expectedCashCents: number | null };
  },
  extra: Partial<CollectDeliveryRunDto> = {},
): CollectDeliveryRunDto {
  return {
    summaryVersion: visto.collect.summaryVersion,
    expectedCashCents: visto.collect.expectedCashCents,
    ...extra,
  };
}

function buildServices(prisma: PrismaService) {
  const audit = {
    create: jest
      .fn<Promise<undefined>, [CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
    createWithin: jest
      .fn<Promise<undefined>, [unknown, CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
  };
  const realtime = { emitToBranch: jest.fn(), emitToSession: jest.fn() };
  const delivery = new DeliveryService(
    prisma,
    { hasLiveTraffic: false, publicMapboxToken: null } as never,
    {} as never,
    {} as never,
    {} as never,
    audit as unknown as AuditLogService,
    realtime as unknown as RealtimeService,
    billsService(prisma),
    new IdempotencyService(prisma),
  );
  const runs = new DeliveryRunService(
    prisma,
    delivery,
    audit as unknown as AuditLogService,
    realtime as unknown as RealtimeService,
    new IdempotencyService(prisma),
  );
  return { delivery, runs, audit, realtime };
}

function billsService(prisma: PrismaService) {
  const stock = {
    consumeOrderItemsAtTiming: jest.fn().mockResolvedValue([]),
  } as unknown as StockService;
  return new BillsService(
    prisma,
    {
      create: jest.fn().mockResolvedValue(undefined),
      createWithin: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService,
    {
      emitToBranch: jest.fn(),
      emitToSession: jest.fn(),
    } as unknown as RealtimeService,
    {
      ensureBranchSettings: jest.fn().mockResolvedValue({}),
    } as unknown as SettingsService,
    stock,
    { holdWithin: jest.fn() } as unknown as CashWalletService,
    NOOP_DOMAIN_EVENTS,
    new IdempotencyService(prisma),
  );
}

async function openCashRegister(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
) {
  const id = randomUUID();
  await prisma.cashRegister.create({
    data: {
      id,
      tenantId,
      branchId,
      name: 'Caixa 1',
      status: 'OPEN',
      openedAt: new Date(),
      openedBy: 'integration-actor',
    },
  });
  return id;
}

/**
 * A corrida de duas paradas ENTREGUES pelo motoboy: A em dinheiro com nota de
 * 100 combinada, B paga online. Fundo de troco de 30. Com `onlineUnconfirmed`
 * o Pix online de B NAO se confirmou (conta com saldo, parada sem PREPAID).
 * Com `returned: false` (padrao: nao retornadas) as paradas ficam sem
 * `returnedAt` — o caminho unitario precisa confirmar a volta.
 */
async function seedRun(
  prisma: PrismaService,
  tenantId: string,
  options: {
    cashRegister?: boolean;
    onlineUnconfirmed?: boolean;
  } = {},
): Promise<Fixture> {
  const branchId = randomUUID();
  const courierId = randomUUID();
  const runId = randomUUID();
  const dispatchedAt = new Date(Date.now() - 45 * 60_000);
  const deliveryA = randomUUID();
  const deliveryB = randomUUID();
  const orderA = randomUUID();
  const orderB = randomUUID();
  const billA = randomUUID();
  const billB = randomUUID();

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Cantina do Recibo',
      slug: `run-receipt-branch-${randomUUID()}`,
      latitude: -23.55,
      longitude: -46.63,
    },
  });
  await prisma.courier.create({
    data: {
      id: courierId,
      tenantId,
      branchId,
      name: 'Joao da moto',
      status: 'ON_ROUTE',
      isActive: true,
    },
  });
  for (const [orderId, total] of [
    [orderA, A_TOTAL],
    [orderB, B_TOTAL],
  ] as const) {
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
  }
  await prisma.bill.create({
    data: {
      id: billA,
      tenantId,
      branchId,
      orderId: orderA,
      channel: 'DELIVERY',
      status: 'PAYMENT_REQUESTED',
      subtotalCents: A_TOTAL,
      totalCents: A_TOTAL,
      paidCents: 0,
    },
  });
  await prisma.bill.create({
    data: {
      id: billB,
      tenantId,
      branchId,
      orderId: orderB,
      channel: 'DELIVERY',
      status: options.onlineUnconfirmed ? 'PAYMENT_REQUESTED' : 'PAID',
      subtotalCents: B_TOTAL,
      totalCents: B_TOTAL,
      paidCents: options.onlineUnconfirmed ? 0 : B_TOTAL,
    },
  });
  const ticket = (orderId: string, extra: Record<string, unknown>) => ({
    tenantId,
    branchId,
    orderId,
    clientRequestId: randomUUID(),
    trackingTokenHash: randomUUID().replaceAll('-', '').repeat(2),
    channel: 'DELIVERY' as const,
    status: 'ACCEPTED' as const,
    customerName: 'Cliente',
    customerPhone: '11999990000',
    itemsSnapshot: [],
    subtotalCents: A_TOTAL,
    totalCents: A_TOTAL,
    menuEtag: 'etag',
    expiresAt: new Date(Date.now() + 60 * 60_000),
    sourceIpHash: 'hash',
    ...extra,
  });
  await prisma.publicOrderTicket.create({
    data: ticket(orderA, {
      paymentIntent: 'CASH_ON_DELIVERY',
      cashTenderedCents: A_NOTA,
      cashChangeCents: A_NOTA - A_TOTAL,
    }),
  });
  await prisma.publicOrderTicket.create({
    data: ticket(orderB, {
      paymentIntent: 'PIX_ONLINE',
      subtotalCents: B_TOTAL,
      totalCents: B_TOTAL,
    }),
  });
  const cashRegisterId =
    options.cashRegister === false
      ? null
      : await openCashRegister(prisma, tenantId, branchId);
  await prisma.deliveryRun.create({
    data: {
      id: runId,
      tenantId,
      branchId,
      courierId,
      dispatchedAt,
      dispatchedBy: 'operador-despacho',
      changeFundCents: FUNDO,
    },
  });
  const entregue = new Date(dispatchedAt.getTime() + 20 * 60_000);
  const stop = (
    id: string,
    orderId: string,
    seq: number,
    total: number,
    extra: Record<string, unknown>,
  ) => ({
    id,
    tenantId,
    branchId,
    orderId,
    code: `#D-${randomUUID().slice(0, 4)}`,
    customerName: `Cliente ${seq}`,
    phone: `1199999000${seq}`,
    addressLine: `Rua ${seq}, ${seq}00`,
    neighborhood: 'Centro',
    latitude: -23.52,
    longitude: -46.63,
    items: [{ name: 'Prato', qty: 1 }],
    totalCents: total,
    courierId,
    runId,
    routeSeq: seq,
    distanceMeters: 2_100,
    returnDistanceMeters: seq === 2 ? 2_100 : 0,
    totalTravelMeters: seq === 2 ? 4_200 : null,
    dispatchedAt,
    status: 'DELIVERED' as const,
    arrivedAt: entregue,
    deliveredAt: entregue,
    courierReportedDeliveredAt: entregue,
    version: 1,
    ...extra,
  });
  await prisma.deliveryOrder.create({
    data: stop(deliveryA, orderA, 1, A_TOTAL, {}),
  });
  await prisma.deliveryOrder.create({
    data: stop(
      deliveryB,
      orderB,
      2,
      B_TOTAL,
      options.onlineUnconfirmed ? {} : { paymentStatus: 'PREPAID' },
    ),
  });

  return {
    tenantId,
    branchId,
    courierId,
    runId,
    dispatchedAt,
    deliveryA,
    deliveryB,
    billA,
    billB,
    cashRegisterId,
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
