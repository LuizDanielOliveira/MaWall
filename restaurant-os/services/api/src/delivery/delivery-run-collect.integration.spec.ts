import { randomUUID } from 'node:crypto';
import { HttpException, HttpStatus } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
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
import type { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import { purgeDeliveryRunReceiptRevisionsForTest } from '../testing/delivery-run-receipt-revisions';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { legacyRunKey } from './delivery-run-collect';
import {
  DeliveryRunReceiptService,
  STAFF_RECEIPT_SCOPE,
} from './delivery-run-receipt.service';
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
 * O RECOLHIMENTO DA CORRIDA CONTRA O POSTGRES DE VERDADE.
 *
 * Os dubles provam a orquestracao; o que so o banco prova e o DINHEIRO: que o
 * recebimento de cada parada entra UMA vez (o `ExternalPaymentRecord` com a
 * chave do comando na primeira parcela), que a conta fecha pelo caminho
 * canonico, que o mesmo clique repetido devolve o MESMO recibo, que a segunda
 * chave e recusada, que o caixa fechado deixa o acerto pendente sem gravar um
 * centavo e que dois recolhimentos concorrentes com chaves diferentes produzem
 * exatamente um vencedor — porque a corrida acontece entre dois snapshots do
 * Postgres, e mock nenhum a reproduz.
 */
describe('o recolhimento da corrida (integracao)', () => {
  let prisma: PrismaService;
  let prismaB: PrismaService;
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
    const config = configService(databaseUrl);
    prisma = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), prismaB.onModuleInit()]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Delivery run collect tenant',
        slug: `delivery-run-collect-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    // O recibo da corrida (6.1) e so de acrescimo e RESTRICT para a corrida:
    // sai antes dela, pelo atalho que so existe no banco descartavel.
    await purgeDeliveryRunReceiptRevisionsForTest(tenantId);
    await tenantFixture.runInTenant(async () => {
      // O razao financeiro nao e destrutivel por efeito colateral (RESTRICT em
      // recebimento -> conta, recebimento -> chave, parada -> corrida,
      // corrida -> filial). A limpeza desce a arvore na mao.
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
    await Promise.all([prisma.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  // =======================================================================
  // O CAMINHO NORMAL
  // =======================================================================

  ti(
    'um clique: duas paradas baixadas, um recebimento de 70 com nota de 100, fundo devolvido, retorno e corrida fechada',
    async () => {
      const f = await seedRun(prisma, tenantId);
      const { runs, receipts, realtime } = buildServices(prisma);

      const antes = await runs.readRun(tenantId, f.branchId, f.runId);
      expect(antes).toMatchObject({
        id: f.runId,
        legacy: false,
        version: 0,
        courierId: f.courierId,
        stopIds: [f.deliveryA, f.deliveryB],
        changeFundCents: FUNDO,
        phase: 'RETURNING',
      });
      // O exemplo obrigatorio da frente, numero a numero, lido do banco.
      expect(antes.collect).toMatchObject({
        eligible: true,
        blockers: [],
        expectedCashCents: A_TOTAL + FUNDO,
        cashSalesCents: A_TOTAL,
        changeFundCents: FUNDO,
        prepaidCents: B_TOTAL,
        electronic: [],
        unknown: [],
        alreadySettledCents: 0,
      });

      const key = `recolhe-${randomUUID()}`;
      const resultado = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes),
        actor(f),
        key,
        antes.version,
      );

      expect(resultado).toMatchObject({
        ok: true,
        runId: f.runId,
        settlement: 'SETTLED',
        settlementPendingReason: null,
        cashCollectedCents: A_TOTAL + FUNDO,
        changeFundReturnedCents: FUNDO,
        differenceCents: 0,
        closed: true,
      });
      expect(resultado.stops).toEqual([
        {
          deliveryId: f.deliveryA,
          settled: true,
          paymentStatus: 'PAID_AT_DOOR',
          receivedCents: A_TOTAL,
          changeCents: A_NOTA - A_TOTAL,
        },
        {
          deliveryId: f.deliveryB,
          settled: true,
          paymentStatus: 'PREPAID',
          receivedCents: 0,
          changeCents: 0,
        },
      ]);

      // UM recebimento, de 70, com a nota de 100 e o troco de 30 — e a chave
      // do comando na primeira (unica) parcela, senao o unique fica inerte.
      const pagamentos = await prisma.externalPaymentRecord.findMany({
        where: { tenantId, branchId: f.branchId },
      });
      expect(pagamentos).toHaveLength(1);
      expect(pagamentos[0]).toMatchObject({
        billId: f.billA,
        method: 'CASH',
        amountCents: A_TOTAL,
        tenderedCents: A_NOTA,
        changeCents: A_NOTA - A_TOTAL,
        cashRegisterId: f.cashRegisterId,
        idempotencyKeyId: resultado.receiptId,
      });
      expect(pagamentos[0].note).toContain(resultado.receiptId);

      // As duas contas fechadas pelo caminho canonico.
      const contas = await prisma.bill.findMany({
        where: { tenantId, id: { in: [f.billA, f.billB] } },
        orderBy: { totalCents: 'desc' },
      });
      expect(contas.map((c) => [c.status, c.paidCents])).toEqual([
        ['CLOSED', A_TOTAL],
        ['CLOSED', B_TOTAL],
      ]);

      // As duas paradas acertadas E retornadas; o entregador livre.
      const paradas = await prisma.deliveryOrder.findMany({
        where: { tenantId, runId: f.runId },
        orderBy: { routeSeq: 'asc' },
      });
      for (const parada of paradas) {
        expect(parada.status).toBe('DELIVERED');
        expect(parada.settledAt).not.toBeNull();
        expect(parada.returnedAt).not.toBeNull();
      }
      expect(paradas[0].paymentStatus).toBe('PAID_AT_DOOR');
      expect(paradas[0].amountReceivedCents).toBe(A_TOTAL);
      expect(paradas[0].changeCents).toBe(A_NOTA - A_TOTAL);
      expect(paradas[0].settlementPaymentId).toBe(pagamentos[0].id);
      expect(paradas[1].paymentStatus).toBe('PREPAID');
      const courier = await prisma.courier.findFirstOrThrow({
        where: { id: f.courierId, tenantId },
      });
      expect(courier.status).toBe('AVAILABLE');

      // A corrida: recolhida, retornada por COLLECT, fechada, versao 1.
      const run = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: f.runId, tenantId },
      });
      expect(run).toMatchObject({
        version: 1,
        collectedBy: 'operador-integration',
        collectedCashCents: A_TOTAL + FUNDO,
        collectionReceiptId: resultado.receiptId,
        returnedBy: 'operador-integration',
        returnSource: 'COLLECT',
        settlementPendingReason: null,
      });
      expect(run.collectedAt).not.toBeNull();
      expect(run.returnedAt).not.toBeNull();
      expect(run.closedAt).not.toBeNull();

      // A leitura depois reflete tudo, e o recibo e reconstruivel.
      const depois = await runs.readRun(tenantId, f.branchId, f.runId);
      expect(depois.phase).toBe('CLOSED');
      expect(depois.collect.eligible).toBe(false);
      const recibo = await receipts.receipt(
        tenantId,
        f.branchId,
        f.runId,
        STAFF_RECEIPT_SCOPE,
      );
      expect(recibo.receiptId).toBe(resultado.receiptId);
      expect(recibo.summary).toMatchObject({
        schema: 1,
        expectedCashCents: A_TOTAL + FUNDO,
        cashSalesCents: A_TOTAL,
      });

      // O aviso da corrida e o de cada parada, depois do commit.
      expect(realtime.emitToBranch).toHaveBeenCalledWith(
        tenantId,
        f.branchId,
        'delivery.run.updated',
        { runId: f.runId, version: 1 },
      );
    },
  );

  ti(
    'o duplo clique com a MESMA chave devolve o mesmo recibo e grava UM recebimento; outra chave e 409',
    async () => {
      const f = await seedRun(prisma, tenantId);
      const { runs } = buildServices(prisma);
      const antes = await runs.readRun(tenantId, f.branchId, f.runId);
      const key = `recolhe-${randomUUID()}`;

      const primeiro = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes),
        actor(f),
        key,
        0,
      );
      const replay = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes),
        actor(f),
        key,
        0,
      );
      expect(replay).toEqual(primeiro);
      await expect(
        prisma.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(1);

      // Outra chave, mesmo corpo: a corrida ja foi recolhida. A TELA VELHA
      // (versao e resumo de antes) tambem ouve "ja recolhida, eis o recibo" —
      // ate 26/09/2026 a versao era checada antes do estado terminal e ela
      // recebia VERSION_CONFLICT, um convite a conferir o que nao existe mais.
      const velha = await recusa(
        runs.collect(
          tenantId,
          f.branchId,
          f.runId,
          corpo(antes),
          actor(f),
          `outra-${randomUUID()}`,
          0,
        ),
      );
      expect(velha.status).toBe(HttpStatus.CONFLICT);
      expect(velha.body).toMatchObject({
        code: 'DELIVERY_RUN_ALREADY_COLLECTED',
        receiptId: primeiro.receiptId,
      });

      const atual = await runs.readRun(tenantId, f.branchId, f.runId);
      const repetida = await recusa(
        runs.collect(
          tenantId,
          f.branchId,
          f.runId,
          corpo(atual),
          actor(f),
          `outra-${randomUUID()}`,
          atual.version,
        ),
      );
      expect(repetida.status).toBe(HttpStatus.CONFLICT);
      expect(repetida.body).toMatchObject({
        code: 'DELIVERY_RUN_ALREADY_COLLECTED',
        receiptId: primeiro.receiptId,
      });
      await expect(
        prisma.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(1);
    },
  );

  // =======================================================================
  // AS EXCECOES
  // =======================================================================

  ti(
    'caixa fechado: 200 PENDENTE com retorno registrado e zero pagamento; a segunda chamada com o caixa aberto acerta e fecha',
    async () => {
      const f = await seedRun(prisma, tenantId, { cashRegister: false });
      const { runs, delivery } = buildServices(prisma);
      const antes = await runs.readRun(tenantId, f.branchId, f.runId);

      const pendente = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes),
        actor(f),
        `recolhe-${randomUUID()}`,
        0,
      );
      expect(pendente).toMatchObject({
        settlement: 'PENDING',
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
        closed: false,
        cashCollectedCents: A_TOTAL + FUNDO,
      });
      expect(pendente.stops.every((s) => s.settled === false)).toBe(true);
      await expect(
        prisma.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      const paradas = await prisma.deliveryOrder.findMany({
        where: { tenantId, runId: f.runId },
      });
      for (const parada of paradas) {
        // Presenca registrada; dinheiro NAO — nulo continua nulo.
        expect(parada.returnedAt).not.toBeNull();
        expect(parada.settledAt).toBeNull();
      }
      const run1 = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: f.runId, tenantId },
      });
      expect(run1.closedAt).toBeNull();
      expect(run1.collectedAt).not.toBeNull();
      expect(run1.settlementPendingReason).toBe('CASH_REGISTER_CLOSED');
      expect(run1.version).toBe(1);
      // O entregador esta livre: a presenca dele nao depende do caixa.
      const courier = await prisma.courier.findFirstOrThrow({
        where: { id: f.courierId, tenantId },
      });
      expect(courier.status).toBe('AVAILABLE');

      /*
       * A CORRIDA PENDENTE NAO SOME DO PAINEL (26/09/2026). Toda parada
       * retornou, o acerto ficou pendente: o mapa a excluia de `runs[]` (nao
       * estava "na rua") e mandava as paradas para o historico. O contador
       * dizia "acerto pendente" e nao havia cartao para "Acertar agora".
       */
      const painel = await delivery.mapSnapshot(tenantId, f.branchId, false);
      const corrida = painel.runs.find((run) => run.id === f.runId);
      expect(corrida).toMatchObject({
        phase: 'AT_STORE',
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
        closedAt: null,
        stopIds: [f.deliveryA, f.deliveryB],
      });
      expect(corrida?.collect.eligible).toBe(true);
      expect(painel.deliveries.map((d) => d.id)).toEqual(
        expect.arrayContaining([f.deliveryA, f.deliveryB]),
      );
      // Cada parada UMA vez em `deliveries`, e os totais do dia iguais aos do
      // instantaneo com historico (onde nao ha dupla projecao): a parada
      // pendente entregue hoje nao e contada duas vezes.
      expect(new Set(painel.deliveries.map((d) => d.id)).size).toBe(
        painel.deliveries.length,
      );
      const comHistorico = await delivery.mapSnapshot(
        tenantId,
        f.branchId,
        true,
      );
      expect(comHistorico.stats).toEqual(painel.stats);
      expect(painel.stats.awaitingSettlement).toBe(2);
      // O `overview` legado diz o mesmo.
      const legado = await delivery.overview(tenantId, f.branchId);
      expect(legado.runs.find((run) => run.id === f.runId)).toMatchObject({
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
        phase: 'AT_STORE',
      });

      // Abre o caixa. A leitura continua elegivel (pendencia explicita).
      await openCashRegister(prisma, tenantId, f.branchId);
      const meio = await runs.readRun(tenantId, f.branchId, f.runId);
      expect(meio.collect.eligible).toBe(true);
      expect(meio.phase).toBe('AT_STORE');

      const acertado = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(meio),
        actor(f),
        `recolhe-${randomUUID()}`,
        meio.version,
      );
      expect(acertado).toMatchObject({
        settlement: 'SETTLED',
        settlementPendingReason: null,
        closed: true,
      });
      await expect(
        prisma.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(1);
      const run2 = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: f.runId, tenantId },
      });
      expect(run2.closedAt).not.toBeNull();
      expect(run2.settlementPendingReason).toBeNull();
      expect(run2.collectionReceiptId).toBe(acertado.receiptId);
      expect(run2.version).toBe(2);
      // O retorno da primeira chamada e preservado: first-write-wins.
      expect(run2.returnedAt?.getTime()).toBe(run1.returnedAt?.getTime());
      expect(run2.collectionSummary).toMatchObject({
        previousReceiptIds: [pendente.receiptId],
      });
    },
  );

  ti(
    'contagem curta no caixa fechado: o acerto de depois mantem o CONTADO, a diferenca e o recibo anterior (26/09/2026)',
    async () => {
      const f = await seedRun(prisma, tenantId, { cashRegister: false });
      const { runs } = buildServices(prisma);
      const antes = await runs.readRun(tenantId, f.branchId, f.runId);

      // O motoboy voltou com 90 dos 100 esperados; o operador anotou o motivo.
      const primeiro = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes, {
          receivedCashCents: 9_000,
          note: 'Faltou uma nota de 10',
        }),
        actor(f),
        `recolhe-${randomUUID()}`,
        0,
      );
      expect(primeiro).toMatchObject({
        settlement: 'PENDING',
        cashCollectedCents: 9_000,
        differenceCents: -1_000,
        // A falta cai na custodia do fundo: 90 - 70 de receita = 20 de fundo.
        changeFundReturnedCents: 2_000,
      });

      // Caixa aberto no dia seguinte; "Acertar agora" sem digitar valor.
      await openCashRegister(prisma, tenantId, f.branchId);
      const meio = await runs.readRun(tenantId, f.branchId, f.runId);
      const acertado = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(meio),
        actor(f),
        `recolhe-${randomUUID()}`,
        meio.version,
      );

      // Ate aqui o default era o ESPERADO: 100 contados, diferenca zero, e o
      // segundo recibo dizia que bateu. O contado e um fato fisico da volta.
      expect(acertado).toMatchObject({
        settlement: 'SETTLED',
        closed: true,
        cashCollectedCents: 9_000,
        differenceCents: -1_000,
        changeFundReturnedCents: 2_000,
        // First-write-wins: a hora em que o motoboy foi recebido.
        collectedAt: primeiro.collectedAt,
      });
      const run = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: f.runId, tenantId },
      });
      expect(run.collectedAt?.toISOString()).toBe(primeiro.collectedAt);
      expect(run.collectedCashCents).toBe(9_000);
      expect(run.closedAt).not.toBeNull();
      expect(run.collectionSummary).toMatchObject({
        receiptId: acertado.receiptId,
        receivedCashCents: 9_000,
        differenceCents: -1_000,
        note: 'Faltou uma nota de 10',
        previousReceiptIds: [primeiro.receiptId],
        previousCollections: [
          {
            receiptId: primeiro.receiptId,
            collectedAt: primeiro.collectedAt,
            expectedCashCents: 10_000,
            receivedCashCents: 9_000,
            differenceCents: -1_000,
            note: 'Faltou uma nota de 10',
            settlementPendingReason: 'CASH_REGISTER_CLOSED',
          },
        ],
      });
      // A receita gravada e a das paradas, intacta: 70 com nota de 100.
      const pagamentos = await prisma.externalPaymentRecord.findMany({
        where: { tenantId },
      });
      expect(pagamentos).toHaveLength(1);
      expect(pagamentos[0]).toMatchObject({
        amountCents: A_TOTAL,
        tenderedCents: A_NOTA,
      });
    },
  );

  ti(
    'pix online nao confirmado: "nao recebido" deixa a parada devendo, a corrida PENDENTE por ela, e o recibo le o fechamento da LINHA (26/09/2026)',
    async () => {
      const f = await seedRun(prisma, tenantId, { onlineUnconfirmed: true });
      const { runs, receipts, delivery } = buildServices(prisma);

      // O painel ve a parada B como desconhecida, com a razao.
      const antes = await runs.readRun(tenantId, f.branchId, f.runId);
      expect(antes.collect.expectedCashCents).toBeNull();
      expect(antes.collect.unknown).toEqual([
        {
          deliveryId: f.deliveryB,
          remainingCents: B_TOTAL,
          reason: 'ONLINE_NOT_CONFIRMED',
          declaredTenderedCents: null,
        },
      ]);

      // Sem resolucao: recusa nomeando a parada.
      const semResolucao = await recusa(
        runs.collect(
          tenantId,
          f.branchId,
          f.runId,
          corpo(antes),
          actor(f),
          `recolhe-${randomUUID()}`,
          0,
        ),
      );
      expect(semResolucao.body).toMatchObject({
        code: 'DELIVERY_RUN_PAYMENT_UNKNOWN',
        deliveryIds: [f.deliveryB],
      });

      // "Nao recebido": a resolucao que nomeia a parada e nao traz forma.
      const recolhido = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes, { resolutions: [{ deliveryId: f.deliveryB }] }),
        actor(f),
        `recolhe-${randomUUID()}`,
        0,
      );
      expect(recolhido).toMatchObject({
        settlement: 'PENDING',
        settlementPendingReason: 'STOP_NOT_RECEIVED',
        closed: false,
        cashCollectedCents: A_TOTAL + FUNDO,
        differenceCents: 0,
      });
      expect(recolhido.stops).toEqual([
        expect.objectContaining({
          deliveryId: f.deliveryA,
          settled: true,
          paymentStatus: 'PAID_AT_DOOR',
        }),
        expect.objectContaining({
          deliveryId: f.deliveryB,
          settled: false,
          receivedCents: null,
        }),
      ]);
      // A entrou (um recebimento, o de A); B continua ENTREGUE e DEVENDO —
      // sem `settledAt`, sem pagamento, conta em aberto.
      const pagamentos = await prisma.externalPaymentRecord.findMany({
        where: { tenantId },
      });
      expect(pagamentos).toHaveLength(1);
      expect(pagamentos[0].billId).toBe(f.billA);
      const b = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: f.deliveryB, tenantId },
      });
      expect(b.status).toBe('DELIVERED');
      expect(b.settledAt).toBeNull();
      expect(b.returnedAt).not.toBeNull();
      const contaB = await prisma.bill.findFirstOrThrow({
        where: { id: f.billB, tenantId },
      });
      expect(contaB.paidCents).toBe(0);
      const run1 = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: f.runId, tenantId },
      });
      expect(run1.closedAt).toBeNull();
      expect(run1.settlementPendingReason).toBe('STOP_NOT_RECEIVED');
      expect(run1.collectionSummary).toMatchObject({
        settlement: 'PENDING',
        settlementPendingReason: 'STOP_NOT_RECEIVED',
        closed: false,
        notReceived: [{ deliveryId: f.deliveryB, remainingCents: B_TOTAL }],
      });
      // A corrida continua no painel, em "Recolher", com a parada visivel.
      const painel = await delivery.mapSnapshot(tenantId, f.branchId, false);
      expect(painel.runs.find((run) => run.id === f.runId)).toMatchObject({
        settlementPendingReason: 'STOP_NOT_RECEIVED',
        closedAt: null,
      });
      expect(painel.deliveries.map((d) => d.id)).toEqual(
        expect.arrayContaining([f.deliveryB]),
      );

      // O cliente aparece e paga no balcao: a baixa UNITARIA de B fecha a
      // corrida (`refreshRunClosureWithin`) sem reescrever o recibo gravado.
      await delivery.completeDelivery(
        tenantId,
        f.branchId,
        f.deliveryB,
        { paymentMethod: 'PIX_EXTERNAL' },
        actor(f),
      );
      const run2 = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: f.runId, tenantId },
      });
      expect(run2.closedAt).not.toBeNull();
      expect(run2.settlementPendingReason).toBeNull();
      // O JSON gravado continua dizendo PENDENTE (e o retrato do que foi
      // contado); o recibo le o fechamento da linha.
      expect(run2.collectionSummary).toMatchObject({
        settlement: 'PENDING',
        closed: false,
      });
      const recibo = await receipts.receipt(
        tenantId,
        f.branchId,
        f.runId,
        STAFF_RECEIPT_SCOPE,
      );
      expect(recibo).toMatchObject({
        receiptId: recolhido.receiptId,
        closedAt: run2.closedAt?.toISOString(),
        settlementPendingReason: null,
        summary: {
          closed: true,
          settlement: 'SETTLED',
          settlementPendingReason: null,
          notReceived: [{ deliveryId: f.deliveryB, remainingCents: B_TOTAL }],
        },
      });
      const depois = await runs.readRun(tenantId, f.branchId, f.runId);
      expect(depois.phase).toBe('CLOSED');
    },
  );

  ti('parada ainda em rota -> 409 STOPS_PENDING, e nada muda', async () => {
    const f = await seedRun(prisma, tenantId, { statusA: 'DISPATCHED' });
    const { runs } = buildServices(prisma);
    const antes = await runs.readRun(tenantId, f.branchId, f.runId);
    expect(antes.phase).toBe('ON_ROUTE');
    expect(antes.collect.eligible).toBe(false);

    const r = await recusa(
      runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes),
        actor(f),
        `recolhe-${randomUUID()}`,
        0,
      ),
    );
    expect(r.status).toBe(HttpStatus.CONFLICT);
    expect(r.body).toMatchObject({
      code: 'DELIVERY_RUN_STOPS_PENDING',
      deliveryIds: [f.deliveryA],
    });
    const run = await prisma.deliveryRun.findFirstOrThrow({
      where: { id: f.runId, tenantId },
    });
    expect(run.version).toBe(0);
    expect(run.collectedAt).toBeNull();
    await expect(
      prisma.externalPaymentRecord.count({ where: { tenantId } }),
    ).resolves.toBe(0);
  });

  ti('If-Match velho -> 409 VERSION_CONFLICT com a corrida atual', async () => {
    const f = await seedRun(prisma, tenantId);
    await prisma.deliveryRun.updateMany({
      where: { id: f.runId, tenantId },
      data: { version: 2 },
    });
    const { runs } = buildServices(prisma);
    const antes = await runs.readRun(tenantId, f.branchId, f.runId);

    const r = await recusa(
      runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes),
        actor(f),
        `recolhe-${randomUUID()}`,
        1,
      ),
    );
    expect(r.status).toBe(HttpStatus.CONFLICT);
    expect(r.body.code).toBe('DELIVERY_RUN_VERSION_CONFLICT');
    expect(r.body.current).toMatchObject({ id: f.runId, version: 2 });
    await expect(
      prisma.externalPaymentRecord.count({ where: { tenantId } }),
    ).resolves.toBe(0);
  });

  ti(
    'pagamento parcial na conta durante a viagem reduz o esperado, e o resumo velho e recusado',
    async () => {
      const f = await seedRun(prisma, tenantId);
      const { runs } = buildServices(prisma);
      const velho = await runs.readRun(tenantId, f.branchId, f.runId);
      expect(velho.collect.expectedCashCents).toBe(A_TOTAL + FUNDO);

      // O cliente pagou R$ 30 da conta pelo link enquanto a moto estava na rua.
      await prisma.bill.updateMany({
        where: { id: f.billA, tenantId },
        data: { paidCents: 3_000, status: 'PARTIALLY_PAID' },
      });

      const desatualizado = await recusa(
        runs.collect(
          tenantId,
          f.branchId,
          f.runId,
          corpo(velho),
          actor(f),
          `recolhe-${randomUUID()}`,
          0,
        ),
      );
      expect(desatualizado.status).toBe(HttpStatus.CONFLICT);
      expect(desatualizado.body.code).toBe('DELIVERY_RUN_SUMMARY_CHANGED');
      const atual = (desatualizado.body as { current: typeof velho }).current;
      expect(atual.collect.expectedCashCents).toBe(A_TOTAL - 3_000 + FUNDO);
      expect(atual.collect.cashSalesCents).toBe(A_TOTAL - 3_000);

      const resultado = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(atual),
        actor(f),
        `recolhe-${randomUUID()}`,
        0,
      );
      expect(resultado.cashCollectedCents).toBe(A_TOTAL - 3_000 + FUNDO);
      const pagamentos = await prisma.externalPaymentRecord.findMany({
        where: { tenantId },
      });
      expect(pagamentos).toHaveLength(1);
      // Recebe o que FALTA (40) com a nota combinada (100): troco de 60.
      expect(pagamentos[0]).toMatchObject({
        amountCents: A_TOTAL - 3_000,
        tenderedCents: A_NOTA,
        changeCents: A_NOTA - (A_TOTAL - 3_000),
      });
    },
  );

  // =======================================================================
  // O LEGADO E AS OUTRAS CORRIDAS
  // =======================================================================

  ti(
    'o grupo legado (runId nulo) e lido pela chave `legacy:`, materializado e recolhido',
    async () => {
      const f = await seedRun(prisma, tenantId, { legacy: true });
      const { runs } = buildServices(prisma);
      const chave = legacyRunKey(f.courierId, f.dispatchedAt);

      const antes = await runs.readRun(tenantId, f.branchId, chave);
      expect(antes).toMatchObject({
        id: chave,
        legacy: true,
        version: 0,
        stopIds: [f.deliveryA, f.deliveryB],
        // Sem linha nao ha fundo registrado: nulo, e o resumo soma zero.
        changeFundCents: null,
      });
      expect(antes.collect.expectedCashCents).toBe(A_TOTAL);
      expect(antes.collect.changeFundCents).toBe(0);

      const resultado = await runs.collect(
        tenantId,
        f.branchId,
        chave,
        corpo(antes),
        actor(f),
        `recolhe-${randomUUID()}`,
        0,
      );
      expect(resultado.settlement).toBe('SETTLED');
      expect(resultado.closed).toBe(true);
      expect(resultado.runId).not.toBe(chave);

      const runsCriadas = await prisma.deliveryRun.findMany({
        where: { tenantId, branchId: f.branchId },
      });
      expect(runsCriadas).toHaveLength(1);
      expect(runsCriadas[0]).toMatchObject({
        id: resultado.runId,
        courierId: f.courierId,
        dispatchedAt: f.dispatchedAt,
        dispatchedBy: null,
        changeFundCents: null,
        returnSource: 'COLLECT',
      });
      const paradas = await prisma.deliveryOrder.findMany({
        where: { tenantId, id: { in: [f.deliveryA, f.deliveryB] } },
      });
      expect(paradas.every((p) => p.runId === resultado.runId)).toBe(true);
      expect(paradas.every((p) => p.settledAt && p.returnedAt)).toBe(true);
      expect(resultado.cashCollectedCents).toBe(A_TOTAL);

      // A chave legada continua abrindo a MESMA ficha, agora persistida.
      const depois = await runs.readRun(tenantId, f.branchId, chave);
      expect(depois.id).toBe(resultado.runId);
      expect(depois.legacy).toBe(false);
      expect(depois.phase).toBe('CLOSED');
    },
  );

  ti(
    'duas corridas do mesmo motoboy: recolher uma nao toca a outra, e ele continua na rua',
    async () => {
      const f = await seedRun(prisma, tenantId);
      const outra = await seedSecondRun(prisma, tenantId, f);
      const { runs } = buildServices(prisma);
      const antes = await runs.readRun(tenantId, f.branchId, f.runId);

      const resultado = await runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(antes),
        actor(f),
        `recolhe-${randomUUID()}`,
        0,
      );
      expect(resultado.closed).toBe(true);

      const intocada = await prisma.deliveryOrder.findFirstOrThrow({
        where: { id: outra.deliveryId, tenantId },
      });
      expect(intocada.status).toBe('DISPATCHED');
      expect(intocada.settledAt).toBeNull();
      expect(intocada.returnedAt).toBeNull();
      const runOutra = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: outra.runId, tenantId },
      });
      expect(runOutra.collectedAt).toBeNull();
      expect(runOutra.returnedAt).toBeNull();
      expect(runOutra.version).toBe(0);
      // Ha uma corrida dele ainda na rua: o entregador NAO e liberado.
      const courier = await prisma.courier.findFirstOrThrow({
        where: { id: f.courierId, tenantId },
      });
      expect(courier.status).toBe('ON_ROUTE');
      // E o mapa lista as duas corridas, uma fechada e uma na rua.
      const { delivery } = buildServices(prisma);
      const snapshot = await delivery.mapSnapshot(tenantId, f.branchId, true);
      const ids = snapshot.runs.map((run) => run.id);
      expect(ids).toContain(outra.runId);
      expect(snapshot.runs.find((run) => run.id === outra.runId)?.phase).toBe(
        'ON_ROUTE',
      );
    },
  );

  // =======================================================================
  // CONCORRENCIA
  // =======================================================================

  ti(
    'dois recolhimentos concorrentes com chaves diferentes: exatamente um vence e um recebimento',
    async () => {
      const f = await seedRun(prisma, tenantId);
      const gate = createGate();
      const vencedor = buildServices(
        prisma,
        gatedPrisma(prisma, gate, 'externalPaymentRecord', 'create'),
      );
      const perdedor = buildServices(prismaB);
      const antes = await vencedor.runs.readRun(tenantId, f.branchId, f.runId);

      // A entra na transacao e congela um instante antes de gravar o dinheiro.
      const ladoA = swallow(
        vencedor.runs.collect(
          tenantId,
          f.branchId,
          f.runId,
          corpo(antes),
          actor(f),
          `a-${randomUUID()}`,
          0,
        ),
      );
      await gate.hit;
      // B e o segundo clique: outra tela, outra chave. Ele para na trava da
      // conta ate A commitar — e ai rele a corrida com a versao nova.
      const ladoB = swallow(
        perdedor.runs.collect(
          tenantId,
          f.branchId,
          f.runId,
          corpo(antes),
          actor(f),
          `b-${randomUUID()}`,
          0,
        ),
      );
      await settledWithin(ladoB, 800);
      gate.release();
      const resultadoA = await ladoA;
      const resultadoB = await ladoB;

      if (resultadoA instanceof Error) throw resultadoA;
      expect(resultadoA.settlement).toBe('SETTLED');
      expect(resultadoB).toBeInstanceOf(HttpException);
      expect((resultadoB as HttpException).getStatus()).toBe(
        HttpStatus.CONFLICT,
      );

      const pagamentos = await prisma.externalPaymentRecord.findMany({
        where: { tenantId },
      });
      expect(pagamentos).toHaveLength(1);
      expect(pagamentos[0].amountCents).toBe(A_TOTAL);
      const run = await prisma.deliveryRun.findFirstOrThrow({
        where: { id: f.runId, tenantId },
      });
      expect(run.version).toBe(1);
      expect(run.collectionReceiptId).toBe(resultadoA.receiptId);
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

async function recusa(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpException) {
      return {
        status: error.getStatus(),
        body: error.getResponse() as Record<string, unknown>,
      };
    }
    throw error;
  }
  throw new Error('esperava recusa');
}

function buildServices(
  prisma: PrismaService,
  runPrisma: PrismaService = prisma,
) {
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
    // Fechamento canonico REAL sobre a transacao do recolhimento — so o
    // estoque e o outbox sao dublados. Quem fecha a conta continua sendo
    // quem sempre fechou.
    billsService(prisma),
    new IdempotencyService(prisma),
  );
  const runs = new DeliveryRunService(
    runPrisma,
    delivery,
    audit as unknown as AuditLogService,
    realtime as unknown as RealtimeService,
    new IdempotencyService(runPrisma),
  );
  // A leitura do recibo (Entregas V3 6.2): a unica, a mesma das rotas.
  const receipts = new DeliveryRunReceiptService(runPrisma, delivery);
  return { delivery, runs, receipts, audit, realtime };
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
 * A corrida de duas paradas ENTREGUES pelo motoboy (relato pelo portal, sem
 * acerto): A em dinheiro com nota de 100 combinada, B paga online. Fundo de
 * troco de 30 na `DeliveryRun`. Com `legacy`, as paradas nascem SEM `runId` e
 * a corrida nao tem linha — o par entregador + saida e a unica associacao.
 * Com `onlineUnconfirmed`, o Pix online de B NAO se confirmou: a conta segue
 * com saldo e a parada sem `PREPAID`.
 */
async function seedRun(
  prisma: PrismaService,
  tenantId: string,
  options: {
    cashRegister?: boolean;
    statusA?: 'DELIVERED' | 'DISPATCHED';
    legacy?: boolean;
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
      name: 'Cantina do Recolhimento',
      slug: `run-collect-branch-${randomUUID()}`,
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
  if (!options.legacy) {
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
  }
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
    runId: options.legacy ? null : runId,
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
      options.statusA === 'DISPATCHED'
        ? {
            status: 'DISPATCHED',
            arrivedAt: null,
            deliveredAt: null,
            courierReportedDeliveredAt: null,
          }
        : {},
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

/** Uma SEGUNDA corrida do mesmo entregador, ainda na rua (parada DISPATCHED). */
async function seedSecondRun(
  prisma: PrismaService,
  tenantId: string,
  f: Fixture,
) {
  const runId = randomUUID();
  const deliveryId = randomUUID();
  const dispatchedAt = new Date(f.dispatchedAt.getTime() + 30 * 60_000);
  await prisma.deliveryRun.create({
    data: {
      id: runId,
      tenantId,
      branchId: f.branchId,
      courierId: f.courierId,
      dispatchedAt,
      dispatchedBy: 'operador-despacho',
      changeFundCents: null,
    },
  });
  await prisma.deliveryOrder.create({
    data: {
      id: deliveryId,
      tenantId,
      branchId: f.branchId,
      code: `#D-${randomUUID().slice(0, 4)}`,
      customerName: 'Cliente Tres',
      addressLine: 'Rua Tres, 300',
      latitude: -23.5,
      longitude: -46.6,
      totalCents: 2_000,
      courierId: f.courierId,
      runId,
      routeSeq: 1,
      dispatchedAt,
      status: 'DISPATCHED',
      paymentMethod: 'CASH',
    },
  });
  return { runId, deliveryId };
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

// ---------------------------------------------------------------------------
// Gate de um lado so: A congela, B roda ou espera pela trava. O mesmo molde de
// `delivery-settlement-concurrency.integration.spec.ts`.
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
  const hit = new Promise<void>((resolve) => (resolveHit = resolve));
  const released = new Promise<void>((resolve) => (resolveRelease = resolve));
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

async function settledWithin(promise: Promise<unknown>, ms: number) {
  await Promise.race([
    promise,
    new Promise((resolve) => setTimeout(resolve, ms)),
  ]);
}
