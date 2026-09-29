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
import { OpaqueCursorCodec } from '../common/pagination/cursor-page';
import {
  readRevisionBody,
  type ReceiptRevisionBody,
} from './delivery-run-receipt';
import {
  DeliveryRunReceiptService,
  STAFF_RECEIPT_SCOPE,
} from './delivery-run-receipt.service';
import { DeliveryRunService } from './delivery-run.service';
import { DeliveryController } from './delivery.controller';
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
      // As ocorrencias (Entregas V3 4.5) apontam para a entrega com chave
      // RESTRICT: o fio e a ocorrencia saem antes dela.
      await prisma.deliveryIncidentEntry.deleteMany({ where: { tenantId } });
      await prisma.deliveryIncident.deleteMany({ where: { tenantId } });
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

      /*
       * NULL NAO PASSA (logica de tres valores: uma CHECK que da NULL seria
       * aceita). Cada forma abaixo e recusada pela CHECK que a nomeia:
       * recolhimento, acerto e correcao sem o id do comando; contagem com
       * esperado e contado, mas sem diferenca; corpo objeto sem `schema`.
       */
      const invalida = (patch: {
        kind?: string;
        commandId?: null;
        countKind?: string;
        differenceCents?: null;
        body?: string;
      }) => {
        const id = randomUUID();
        return client.query(
          `INSERT INTO "DeliveryRunReceiptRevision"
             ("id", "tenantId", "branchId", "runId", "seq", "kind", "supersedesId",
              "commandId", "settlement", "countKind", "countedCashCents",
              "expectedCashCents", "differenceCents", "cashSalesCents",
              "prepaidCents", "electronicCents", "notReceivedCents", "body")
           VALUES ($1, $2, $3, $4, 2, $5, $6, $7, 'SETTLED', $8, 9000, 10000, $9,
              0, 0, 0, 0, $10::jsonb)`,
          [
            id,
            tenantId,
            f.branchId,
            f.runId,
            patch.kind ?? 'SETTLEMENT',
            rev.id,
            patch.commandId === null ? null : id,
            patch.countKind ?? 'CARRIED',
            patch.differenceCents === null ? null : -1_000,
            patch.body ?? '{"schema":2}',
          ],
        );
      };
      for (const kind of ['COLLECT', 'SETTLEMENT', 'COUNT_CORRECTION']) {
        await expect(
          invalida({
            kind,
            commandId: null,
            countKind: kind === 'COUNT_CORRECTION' ? 'CORRECTED' : 'CARRIED',
          }),
        ).rejects.toMatchObject({
          code: '23514',
          constraint: 'DeliveryRunReceiptRevision_kind_check',
        });
      }
      await expect(invalida({ differenceCents: null })).rejects.toMatchObject({
        code: '23514',
        constraint: 'DeliveryRunReceiptRevision_count_check',
      });
      await expect(invalida({ body: '{}' })).rejects.toMatchObject({
        code: '23514',
        constraint: 'DeliveryRunReceiptRevision_body_check',
      });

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
      const { runs, delivery, realtime } = buildServices(prisma);
      const avisosDoCaixa = () =>
        (realtime.emitToBranch.mock.calls as unknown[][]).filter(
          (call) => call[2] === 'cash_register.delivery_run.updated',
        );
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
      // 6.4: o caixa soube da R1, depois do commit, so com ids.
      expect(avisosDoCaixa()).toEqual([
        [
          tenantId,
          f.branchId,
          'cash_register.delivery_run.updated',
          { runId: f.runId, receiptId: r1.receiptId, seq: 1 },
        ],
      ]);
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
      // 6.4: o fechamento pela baixa unitaria avisou o caixa da R2.
      expect(avisosDoCaixa()).toHaveLength(2);
      expect(avisosDoCaixa()[1]).toEqual([
        tenantId,
        f.branchId,
        'cash_register.delivery_run.updated',
        { runId: f.runId, receiptId: rev2.id, seq: 2 },
      ]);
    },
  );

  ti(
    'D-C: a corrida NUNCA recolhida, fechada por retornos e baixas unitarias, ganha STOP_CLOSURE sem contagem',
    async () => {
      const f = await seedRun(prisma, tenantId);
      const { delivery, realtime } = buildServices(prisma);
      const avisosDoCaixa = () =>
        (realtime.emitToBranch.mock.calls as unknown[][]).filter(
          (call) => call[2] === 'cash_register.delivery_run.updated',
        );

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
      // Sem revisao, sem aviso ao caixa.
      expect(avisosDoCaixa()).toEqual([]);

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
      // 6.4: a baixa que fechou a corrida avisou o caixa da STOP_CLOSURE.
      expect(avisosDoCaixa()).toEqual([
        [
          tenantId,
          f.branchId,
          'cash_register.delivery_run.updated',
          { runId: f.runId, receiptId: lidas[0].id, seq: 1 },
        ],
      ]);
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

  // =======================================================================
  // 6.2 — O RECIBO CANONICO E O HISTORICO: A LEITURA
  // =======================================================================

  ti(
    'FIN02: fechada, a corrida sai do mapa e o recibo fica — doca e caixa leem o MESMO objeto, com o nome do operador, e o historico traz os mesmos numeros',
    async () => {
      const f = await seedRun(prisma, tenantId);
      const services = buildServices(prisma);
      const { runs, delivery } = services;
      const operador = await seedOperator(prisma, f, 'Operadora Ana');
      const antes = await runs.readRun(tenantId, f.branchId, f.runId);
      const recolhido = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes),
        operador,
        `k1-${randomUUID()}`,
        0,
      );
      expect(recolhido.settlement).toBe('SETTLED');

      // O mapa so tem corridas abertas — nem com o historico do dia ela volta.
      const mapa = await delivery.mapSnapshot(tenantId, f.branchId, true);
      expect(mapa.runs.map((run) => run.id)).not.toContain(f.runId);

      // A doca (`delivery.view`) e o caixa (`cash_register.view`): o MESMO.
      const controller = controllerOf(services);
      const doca = await controller.runReceipt(operador, f.runId);
      const caixa = await controller.financeRunReceipt(operador, f.runId);
      expect(caixa).toEqual(doca);

      const pagamentoA = await prisma.externalPaymentRecord.findFirstOrThrow({
        where: { tenantId, branchId: f.branchId, billId: f.billA },
      });
      expect(doca).toMatchObject({
        schema: 2,
        scope: 'STAFF',
        legacy: false,
        run: {
          id: f.runId,
          phase: 'CLOSED',
          stopCount: 2,
          courier: { id: f.courierId, name: 'Joao da moto' },
        },
        times: {
          returnSource: 'COLLECT',
          collectedAt: recolhido.collectedAt,
          collectedBy: {
            kind: 'USER',
            id: operador.sub,
            name: 'Operadora Ana',
          },
          returnedBy: { kind: 'USER', id: operador.sub, name: 'Operadora Ana' },
        },
        state: {
          financial: 'SETTLED',
          settlement: 'SETTLED',
          pendingReason: null,
        },
        current: {
          source: 'REVISION',
          receiptId: recolhido.receiptId,
          seq: 1,
          custody: {
            expectedCashCents: A_TOTAL + FUNDO,
            cashSalesCents: A_TOTAL,
            changeFundCents: FUNDO,
            changeFundReturnedCents: FUNDO,
            count: {
              kind: 'CONFIRMED_EXPECTED',
              countedCashCents: A_TOTAL + FUNDO,
              differenceCents: 0,
              hasReason: false,
            },
          },
          prepaid: [
            {
              deliveryId: f.deliveryB,
              cents: B_TOTAL,
              proof: 'BILL_ZERO_BALANCE',
            },
          ],
          ledgerRefs: {
            paymentIds: [pagamentoA.id],
            cashRegisterIds: [f.cashRegisterId],
            commandId: recolhido.receiptId,
          },
        },
        remuneration: { state: 'UNAVAILABLE', paid: 'NOT_TRACKED' },
        // Os campos v1 que a doca de hoje le (P1).
        receiptId: recolhido.receiptId,
        runId: f.runId,
        collectedAt: recolhido.collectedAt,
        collectedBy: operador.sub,
        settlementPendingReason: null,
        summary: {
          schema: 1,
          receiptId: recolhido.receiptId,
          expectedCashCents: A_TOTAL + FUNDO,
          cashSalesCents: A_TOTAL,
          closed: true,
          settlement: 'SETTLED',
        },
      });

      // O historico, pagina 1, pelas duas portas: os MESMOS numeros.
      const operacao = await controller.listRuns(operador, {});
      const financeiro = await controller.listFinanceRuns(operador, {
        cashRegisterId: f.cashRegisterId ?? undefined,
      });
      expect(financeiro.items).toEqual(operacao.items);
      const linha = operacao.items.find((item) => item.runId === f.runId);
      expect(linha).toEqual({
        runId: f.runId,
        code: doca.run.code,
        courier: { id: f.courierId, name: 'Joao da moto' },
        dispatchedAt: doca.run.dispatchedAt,
        returnedAt: doca.times.returnedAt,
        collectedAt: doca.times.collectedAt,
        closedAt: doca.times.closedAt,
        stopCount: 2,
        financialState: doca.state.financial,
        pendingReason: null,
        expectedCashCents: doca.current.custody.expectedCashCents,
        countedCashCents: doca.current.custody.count?.countedCashCents,
        differenceCents: doca.current.custody.count?.differenceCents,
        revisionCount: doca.revisions.length,
        latestReceiptId: doca.current.receiptId,
        legacy: false,
      });
      expect(operacao).toMatchObject({ hasMore: false, pendingCount: 0 });
      // A linha nao carrega parada nem dado de cliente.
      const texto = JSON.stringify(operacao);
      for (const proibido of ['#D-', 'Cliente', 'Rua ', '1199999']) {
        expect({ proibido, achado: texto.includes(proibido) }).toEqual({
          proibido,
          achado: false,
        });
      }
      // A busca pelo codigo da parada e pelo codigo do recibo acha a corrida.
      const paradaA = await prisma.deliveryOrder.findFirstOrThrow({
        where: { tenantId, branchId: f.branchId, id: f.deliveryA },
        select: { code: true },
      });
      for (const q of [
        paradaA.code,
        doca.current.receiptCode ?? '',
        doca.run.code,
      ]) {
        const achou = await controller.listRuns(operador, { q });
        expect({ q, runs: achou.items.map((item) => item.runId) }).toEqual({
          q,
          runs: [f.runId],
        });
      }
      // Outro caixa: nada.
      const outroCaixa = await controller.listFinanceRuns(operador, {
        cashRegisterId: randomUUID(),
      });
      expect(outroCaixa.items).toEqual([]);
    },
  );

  ti(
    'FIN06 (6.6): o portal le a MESMA projecao — antes do recolhimento o esperado de GET runs/:id, depois o contado da equipe; a corrida de outro entregador e 404 e fica fora da lista dele',
    async () => {
      const f = await seedRun(prisma, tenantId, { cashRegister: false });
      const { runs, receipts } = buildServices(prisma);

      // ANTES: o bloco `collect` da doca (`GET /delivery/runs/:id`) e o
      // recibo do portal sao a mesma conta.
      const antes = await runs.readRun(tenantId, f.branchId, f.runId);
      const portalAntes = await receipts.courierReceipt(
        tenantId,
        f.branchId,
        f.courierId,
        f.runId,
      );
      expect(portalAntes.current.source).toBe('LIVE');
      expect(portalAntes.state.financial).toBe('NOT_COLLECTED');
      expect(portalAntes.current.custody.expectedCashCents).toBe(
        antes.collect.expectedCashCents,
      );
      expect(portalAntes.current.custody.cashSalesCents).toBe(
        antes.collect.cashSalesCents,
      );
      expect(portalAntes.current.custody.changeFundCents).toBe(FUNDO);
      expect(portalAntes.current.custody.count).toBeNull();

      // DEPOIS: caixa fechado, 90 contados de 100, com motivo.
      await runs.collect(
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
      const equipe = await receipts.receipt(
        tenantId,
        f.branchId,
        f.runId,
        STAFF_RECEIPT_SCOPE,
      );
      const portal = await receipts.courierReceipt(
        tenantId,
        f.branchId,
        f.courierId,
        f.runId,
      );
      expect(portal.current.source).toBe('REVISION');
      expect(portal.state).toEqual(equipe.state);
      expect(portal.current.custody).toEqual({
        expectedCashCents: equipe.current.custody.expectedCashCents,
        cashSalesCents: equipe.current.custody.cashSalesCents,
        changeFundCents: equipe.current.custody.changeFundCents,
        changeFundReturnedCents: equipe.current.custody.changeFundReturnedCents,
        count: {
          kind: equipe.current.custody.count?.kind,
          countedCashCents: 9_000,
          differenceCents: -1_000,
          hasReason: true,
          fromSeq: equipe.current.custody.count?.fromSeq,
          fromReceiptId: equipe.current.custody.count?.fromReceiptId,
        },
      });
      // O ganho e irmao da custodia, e e o mesmo da equipe.
      expect(portal.remuneration).toEqual(equipe.remuneration);
      expect(JSON.stringify(portal)).not.toContain('Faltou uma nota de 10');

      // A corrida de outro entregador nao existe para ele.
      await expect(
        receipts.courierReceipt(tenantId, f.branchId, randomUUID(), f.runId),
      ).rejects.toThrow('Corrida não encontrada');
      const minhas = await receipts.courierRuns(
        tenantId,
        f.branchId,
        f.courierId,
        undefined,
      );
      expect(minhas.items).toEqual([
        expect.objectContaining({
          runId: f.runId,
          financialState: 'PENDING_REGISTER_CLOSED',
          expectedCashCents: equipe.current.custody.expectedCashCents,
          countedCashCents: 9_000,
          differenceCents: -1_000,
        }),
      ]);
      expect(minhas.items[0]).not.toHaveProperty('courier');
      const alheias = await receipts.courierRuns(
        tenantId,
        f.branchId,
        randomUUID(),
        undefined,
      );
      expect(alheias.items).toEqual([]);
    },
  );

  ti(
    'FIN02: a corrida recolhida ANTES da tabela (so o JSON v1) e lida pelo adaptador — legacy, revisoes parciais, no recibo e no historico',
    async () => {
      const f = await seedRun(prisma, tenantId);
      const { receipts } = buildServices(prisma);
      const recolhidaEm = new Date(f.dispatchedAt.getTime() + 30 * 60_000);
      const fechadaEm = new Date(f.dispatchedAt.getTime() + 60 * 60_000);
      const legado = randomUUID();
      await prisma.deliveryRun.create({
        data: {
          id: legado,
          tenantId,
          branchId: f.branchId,
          courierId: f.courierId,
          dispatchedAt: new Date(f.dispatchedAt.getTime() - 60 * 60_000),
          changeFundCents: FUNDO,
          returnedAt: recolhidaEm,
          returnSource: 'COLLECT',
          collectedAt: recolhidaEm,
          collectedBy: 'operador-antigo',
          collectedCashCents: 9_000,
          collectionReceiptId: 'legado-r2',
          closedAt: fechadaEm,
          collectionSummary: {
            schema: 1,
            receiptId: 'legado-r2',
            previousReceiptIds: ['legado-r1'],
            previousCollections: [
              {
                receiptId: 'legado-r1',
                collectedAt: recolhidaEm.toISOString(),
                collectedBy: 'operador-antigo',
                expectedCashCents: A_TOTAL + FUNDO,
                receivedCashCents: 9_000,
                differenceCents: 9_000 - (A_TOTAL + FUNDO),
                note: 'Faltou 10',
                settlementPendingReason: 'CASH_REGISTER_CLOSED',
              },
            ],
            runId: legado,
            collectedAt: recolhidaEm.toISOString(),
            collectedBy: 'operador-antigo',
            returnedAt: recolhidaEm.toISOString(),
            settlement: 'SETTLED',
            settlementPendingReason: null,
            summaryVersion: 'x'.repeat(64),
            expectedCashCents: A_TOTAL + FUNDO,
            receivedCashCents: 9_000,
            differenceCents: 9_000 - (A_TOTAL + FUNDO),
            note: 'Faltou 10',
            cashSalesCents: A_TOTAL,
            changeFundCents: FUNDO,
            prepaidCents: 0,
            alreadySettledCents: 0,
            electronic: [],
            notReceived: [],
            stops: [],
            closed: true,
            legacyMaterialized: false,
          },
        },
      });

      const recibo = await receipts.receipt(
        tenantId,
        f.branchId,
        legado,
        STAFF_RECEIPT_SCOPE,
      );
      expect(recibo.legacy).toBe(true);
      expect(
        recibo.revisions.map((r) => [r.receiptId, r.seq, r.partial, r.legacy]),
      ).toEqual([
        ['legado-r1', null, true, true],
        ['legado-r2', null, false, true],
      ]);
      expect(recibo.revisions[0]).toMatchObject({
        kind: 'COLLECT',
        settlement: 'PENDING',
        pendingReason: 'CASH_REGISTER_CLOSED',
        custody: {
          expectedCashCents: A_TOTAL + FUNDO,
          cashSalesCents: null,
          count: { kind: 'COUNTED', countedCashCents: 9_000 },
        },
      });
      expect(recibo.current).toMatchObject({
        receiptId: 'legado-r2',
        custody: {
          count: {
            kind: 'CARRIED',
            countedCashCents: 9_000,
            differenceCents: -1_000,
            fromReceiptId: 'legado-r1',
          },
        },
      });
      expect(recibo.state.financial).toBe('SETTLED');
      // v1 continua o de sempre.
      expect(recibo).toMatchObject({
        receiptId: 'legado-r2',
        summary: { schema: 1, closed: true, settlement: 'SETTLED' },
      });

      const pagina = await receipts.list(tenantId, f.branchId, {});
      const linha = pagina.items.find((item) => item.runId === legado);
      expect(linha).toMatchObject({
        legacy: true,
        revisionCount: 2,
        latestReceiptId: 'legado-r2',
        financialState: 'SETTLED',
        expectedCashCents: A_TOTAL + FUNDO,
        countedCashCents: 9_000,
        differenceCents: -1_000,
        stopCount: 0,
      });
    },
  );

  ti(
    'FIN04: tudo pre-pago e nenhum caixa aberto — 200, SETTLED_NOTHING_TO_RECEIVE, nenhum pagamento novo, NOT_APPLICABLE (nunca "contado R$ 0,00")',
    async () => {
      const f = await seedRun(prisma, tenantId, {
        cashRegister: false,
        allPrepaid: true,
        changeFundCents: null,
      });
      const { runs, receipts } = buildServices(prisma);
      const pagamentosAntes = await paymentsChecksum(client, tenantId);
      const antes = await runs.readRun(tenantId, f.branchId, f.runId);
      expect(antes.collect.expectedCashCents).toBe(0);
      const recolhido = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes),
        actor(f),
        `k1-${randomUUID()}`,
        0,
      );
      expect(recolhido).toMatchObject({ settlement: 'SETTLED', closed: true });
      expect(await paymentsChecksum(client, tenantId)).toBe(pagamentosAntes);

      const recibo = await receipts.receipt(
        tenantId,
        f.branchId,
        f.runId,
        STAFF_RECEIPT_SCOPE,
      );
      expect(recibo.state.financial).toBe('SETTLED_NOTHING_TO_RECEIVE');
      expect(recibo.current.custody).toEqual({
        expectedCashCents: 0,
        cashSalesCents: 0,
        changeFundCents: null,
        changeFundReturnedCents: null,
        count: {
          kind: 'NOT_APPLICABLE',
          countedCashCents: null,
          differenceCents: null,
          reason: null,
          hasReason: false,
          fromSeq: null,
          fromReceiptId: null,
        },
      });
      expect(
        recibo.current.prepaid.map((p) => [p.deliveryId, p.cents]),
      ).toEqual([
        [f.deliveryA, A_TOTAL],
        [f.deliveryB, B_TOTAL],
      ]);
      expect(recibo.current.ledgerRefs).toMatchObject({
        paymentIds: [],
        cashRegisterIds: [],
      });
      const pagina = await receipts.list(tenantId, f.branchId, {
        state: 'CLOSED',
      });
      expect(pagina.items).toEqual([
        expect.objectContaining({
          runId: f.runId,
          financialState: 'SETTLED_NOTHING_TO_RECEIVE',
          countedCashCents: null,
          differenceCents: null,
        }),
      ]);
    },
  );

  ti(
    'FIN04 com fundo de 30: o esperado 3000 e so custodia — confirmado, fundo devolvido 3000, vendas 0, nada a receber na porta',
    async () => {
      const f = await seedRun(prisma, tenantId, {
        cashRegister: false,
        allPrepaid: true,
      });
      const { runs, receipts } = buildServices(prisma);
      const antes = await runs.readRun(tenantId, f.branchId, f.runId);
      expect(antes.collect.expectedCashCents).toBe(FUNDO);
      const recolhido = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes),
        actor(f),
        `k1-${randomUUID()}`,
        0,
      );
      expect(recolhido).toMatchObject({
        settlement: 'SETTLED',
        changeFundReturnedCents: FUNDO,
      });
      const recibo = await receipts.receipt(
        tenantId,
        f.branchId,
        f.runId,
        STAFF_RECEIPT_SCOPE,
      );
      expect(recibo.state.financial).toBe('SETTLED_NOTHING_TO_RECEIVE');
      expect(recibo.current.custody).toMatchObject({
        expectedCashCents: FUNDO,
        cashSalesCents: 0,
        changeFundCents: FUNDO,
        changeFundReturnedCents: FUNDO,
        count: {
          kind: 'CONFIRMED_EXPECTED',
          countedCashCents: FUNDO,
          differenceCents: 0,
        },
      });
      await expect(
        prisma.externalPaymentRecord.count({
          where: { tenantId, createdAt: { gte: f.dispatchedAt } },
        }),
      ).resolves.toBe(0);
    },
  );

  ti(
    'FIN05 + FIN06 (equipe) + P6: caixa fechado — PENDING_REGISTER_CLOSED em toda superficie, nenhum SETTLED; o esperado do mapa = GET runs/:id = custodia do recibo; ganho CALCULADO = relatorio; depois o acerto vira SETTLED em R2',
    async () => {
      const f = await seedRun(prisma, tenantId, { cashRegister: false });
      await prisma.courier.updateMany({
        where: { tenantId, id: f.courierId },
        data: { payModel: 'FIXED_PER_DELIVERY', payFixedCents: 600 },
      });
      const services = buildServices(prisma);
      const { runs, delivery, receipts, audit } = services;

      // FIN06 antes: o mapa e a ficha dizem o mesmo numero e a mesma versao.
      const antes = await runs.readRun(tenantId, f.branchId, f.runId);
      const mapaAntes = await delivery.mapSnapshot(tenantId, f.branchId, false);
      const noMapaAntes = mapaAntes.runs.find((run) => run.id === f.runId);
      expect(noMapaAntes?.collect.expectedCashCents).toBe(
        antes.collect.expectedCashCents,
      );
      expect(noMapaAntes?.collect.summaryVersion).toBe(
        antes.collect.summaryVersion,
      );
      expect(antes.collect.expectedCashCents).toBe(A_TOTAL + FUNDO);

      const recolhido = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes),
        actor(f),
        `k1-${randomUUID()}`,
        0,
      );

      // Secao 7: o retorno registrado, nada de dinheiro gravado.
      const corrida = await prisma.deliveryRun.findFirstOrThrow({
        where: { tenantId, id: f.runId },
      });
      expect(corrida).toMatchObject({
        returnSource: 'COLLECT',
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
        closedAt: null,
      });
      expect(corrida.returnedAt).not.toBeNull();
      await expect(
        prisma.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      const contaA = await prisma.bill.findFirstOrThrow({
        where: { tenantId, id: f.billA },
      });
      expect(contaA.status).toBe('PAYMENT_REQUESTED');
      const paradas = await prisma.deliveryOrder.findMany({
        where: { tenantId, runId: f.runId },
        select: { settledAt: true },
      });
      expect(paradas.map((p) => p.settledAt)).toEqual([null, null]);
      // O entregador esta livre (P9).
      const entregador = await prisma.courier.findFirstOrThrow({
        where: { tenantId, id: f.courierId },
      });
      expect(entregador.status).toBe('AVAILABLE');

      const recibo = await receipts.receipt(
        tenantId,
        f.branchId,
        f.runId,
        STAFF_RECEIPT_SCOPE,
      );
      expect(recibo.state).toEqual({
        financial: 'PENDING_REGISTER_CLOSED',
        settlement: 'PENDING',
        pendingReason: 'CASH_REGISTER_CLOSED',
      });
      expect(recibo.revisions.map((r) => [r.seq, r.settlement])).toEqual([
        [1, 'PENDING'],
      ]);

      // A corrida continua no mapa e na lista de pendentes do caixa.
      const mapa = await delivery.mapSnapshot(tenantId, f.branchId, false);
      const noMapa = mapa.runs.find((run) => run.id === f.runId);
      expect(noMapa).toBeDefined();
      const controller = controllerOf(services);
      const pendentes = await controller.listFinanceRuns(actor(f), {
        state: 'PENDING',
      });
      expect(pendentes.items.map((item) => item.runId)).toEqual([f.runId]);
      expect(pendentes.pendingCount).toBe(1);
      expect(pendentes.items[0]).toMatchObject({
        financialState: 'PENDING_REGISTER_CLOSED',
        pendingReason: 'CASH_REGISTER_CLOSED',
        closedAt: null,
      });
      // O relatorio da equipe conta as paradas como aguardando acerto.
      const periodo = {
        from: new Date(f.dispatchedAt.getTime() - 60 * 60_000).toISOString(),
        to: new Date().toISOString(),
      };
      const relatorio = await delivery.courierSummary(
        tenantId,
        f.branchId,
        periodo,
      );
      const linhaDoEntregador = relatorio.rows.find(
        (linha) => linha.courier.id === f.courierId,
      );
      expect(linhaDoEntregador?.awaitingSettlement).toBe(2);

      // NENHUMA superficie diz SETTLED: o recibo (v2 e v1), a resposta do
      // recolhimento, a trilha e a linha do historico.
      const trilha = audit.createWithin.mock.calls
        .map(([, entry]) => entry)
        .filter((entry) => entry.action === 'delivery.run.collected')
        .map((entry) => entry.metadata);
      expect(trilha).toEqual([
        expect.objectContaining({ settlement: 'PENDING', closed: false }),
      ]);
      expect({
        recibo: falseSettled(recibo),
        recolhimento: falseSettled(recolhido),
        trilha: falseSettled(trilha),
        historico: falseSettled(pendentes),
      }).toEqual({ recibo: [], recolhimento: [], trilha: [], historico: [] });

      // FIN06 (equipe): o mapa, a ficha e o recibo dizem o MESMO esperado; o
      // contado e a diferenca do recibo sao os da resposta do recolhimento.
      const ficha = await runs.readRun(tenantId, f.branchId, f.runId);
      expect(noMapa?.collect.expectedCashCents).toBe(
        ficha.collect.expectedCashCents,
      );
      expect(noMapa?.collect.summaryVersion).toBe(ficha.collect.summaryVersion);
      expect(recibo.current.custody.expectedCashCents).toBe(
        ficha.collect.expectedCashCents,
      );
      expect(recibo.current.custody.count).toMatchObject({
        countedCashCents: recolhido.cashCollectedCents,
        differenceCents: recolhido.differenceCents,
      });

      // P6/FIN07: com o acerto pendente, o ganho ja e CALCULADO — e e o mesmo
      // numero do relatorio da equipe (a mesma funcao, as mesmas paradas).
      expect(recibo.remuneration).toMatchObject({
        state: 'CALCULATED',
        cents: 1_200,
        paid: 'NOT_TRACKED',
      });
      expect(linhaDoEntregador?.pay).toMatchObject({
        estado: 'completo',
        cents: recibo.remuneration.cents,
      });

      // O acerto com o caixa aberto: R2 SETTLED, R1 como estava.
      await openCashRegister(prisma, tenantId, f.branchId);
      const meio = await runs.readRun(tenantId, f.branchId, f.runId);
      const acerto = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(meio),
        actor(f),
        `k2-${randomUUID()}`,
        meio.version,
      );
      expect(acerto.settlement).toBe('SETTLED');
      const depois = await receipts.receipt(
        tenantId,
        f.branchId,
        f.runId,
        STAFF_RECEIPT_SCOPE,
      );
      expect(depois.state.financial).toBe('SETTLED');
      expect(
        depois.revisions.map((r) => [r.seq, r.kind, r.settlement]),
      ).toEqual([
        [1, 'COLLECT', 'PENDING'],
        [2, 'SETTLEMENT', 'SETTLED'],
      ]);
      expect(depois.revisions[0]).toEqual(recibo.revisions[0]);
      const fechadas = await receipts.list(tenantId, f.branchId, {
        state: 'PENDING',
      });
      expect(fechadas.items).toEqual([]);
      expect(fechadas.pendingCount).toBe(0);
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
  // A leitura do recibo e do historico (6.2), com o cursor assinado de verdade.
  const receipts = new DeliveryRunReceiptService(
    prisma,
    delivery,
    new OpaqueCursorCodec({
      getOrThrow: () => 'segredo-do-cursor-da-integracao-do-recibo',
    } as unknown as ConfigService),
  );
  return { delivery, runs, receipts, audit, realtime };
}

/** As rotas de verdade (sem HTTP): doca e caixa, o mesmo servico. */
function controllerOf(services: ReturnType<typeof buildServices>) {
  return new DeliveryController(
    services.delivery,
    undefined,
    undefined,
    services.runs,
    undefined,
    services.receipts,
  );
}

/** Um operador de verdade no banco, para o recibo dizer o NOME dele. */
async function seedOperator(
  prisma: PrismaService,
  f: Fixture,
  name: string,
): Promise<JwtPayload> {
  const id = randomUUID();
  await prisma.user.create({
    data: {
      id,
      tenantId: f.tenantId,
      branchId: f.branchId,
      name,
      email: `operador-${id}@mawall.invalid`,
      passwordHash: 'sem-login-nesta-suite',
    },
  });
  return { ...actor(f), sub: id };
}

/**
 * O "SETTLED" FALSO (secao 7, FIN05): nenhum texto diz que a corrida pendente
 * foi acertada, nenhum relogio de acerto/fechamento esta preenchido, nenhuma
 * parada aparece acertada e nenhum `closed` e verdadeiro.
 */
function falseSettled(value: unknown, path = '$'): string[] {
  if (typeof value === 'string') {
    return value === 'SETTLED' || value.startsWith('SETTLED_')
      ? [`${path}=${value}`]
      : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      falseSettled(item, `${path}[${index}]`),
    );
  }
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, item]) => {
      const at = `${path}.${key}`;
      const own: string[] = [];
      if ((key === 'closed' || key === 'settled') && item === true) {
        own.push(`${at}=true`);
      }
      if ((key === 'closedAt' || key === 'settledAt') && item != null) {
        own.push(`${at}=${String(item)}`);
      }
      if (key === 'phase' && item === 'CLOSED') own.push(`${at}=CLOSED`);
      return [...own, ...falseSettled(item, at)];
    });
  }
  return [];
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
    /**
     * Entregas V3 6.2 (FIN04): A tambem pre-paga — a conta paga ANTES da
     * saida por um pagamento online gravado (`PIX_EXTERNAL`, sem caixa).
     */
    allPrepaid?: boolean;
    /** O fundo de troco da saida; padrao `FUNDO`. */
    changeFundCents?: number | null;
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
      status: options.allPrepaid ? 'PAID' : 'PAYMENT_REQUESTED',
      subtotalCents: A_TOTAL,
      totalCents: A_TOTAL,
      paidCents: options.allPrepaid ? A_TOTAL : 0,
    },
  });
  if (options.allPrepaid) {
    // Pago online antes da saida: nao e dinheiro da porta.
    await prisma.externalPaymentRecord.create({
      data: {
        tenantId,
        branchId,
        billId: billA,
        method: 'PIX_EXTERNAL',
        amountCents: A_TOTAL,
        tenderedCents: A_TOTAL,
        createdBy: 'integration-actor',
        createdAt: new Date(dispatchedAt.getTime() - 10 * 60_000),
      },
    });
  }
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
    data: ticket(
      orderA,
      options.allPrepaid
        ? { paymentIntent: 'PIX_ONLINE' }
        : {
            paymentIntent: 'CASH_ON_DELIVERY',
            cashTenderedCents: A_NOTA,
            cashChangeCents: A_NOTA - A_TOTAL,
          },
    ),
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
      changeFundCents:
        options.changeFundCents === undefined ? FUNDO : options.changeFundCents,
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
    data: stop(
      deliveryA,
      orderA,
      1,
      A_TOTAL,
      options.allPrepaid ? { paymentStatus: 'PREPAID' } : {},
    ),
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
