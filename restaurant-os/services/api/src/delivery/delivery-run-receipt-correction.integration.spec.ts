import { randomUUID } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { Client } from 'pg';
import {
  AUDIT_REDACTED,
  redactAuditPayload,
} from '../audit/audit-personal-data-redaction';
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
import { DeliveryRunReceiptCorrectionService } from './delivery-run-receipt-correction.service';
import {
  DeliveryRunReceiptService,
  STAFF_RECEIPT_SCOPE,
} from './delivery-run-receipt.service';
import { DeliveryRunService } from './delivery-run.service';
import type { CollectDeliveryRunDto, CorrectRunCountDto } from './delivery.dto';
import { DeliveryService } from './delivery.service';

jest.setTimeout(90_000);

/** A: conta de R$ 70 em dinheiro, nota de R$ 100 combinada no pedido publico. */
const A_TOTAL = 7_000;
const A_NOTA = 10_000;
/** B: R$ 50 pagos online, comprovados pela conta sem saldo. */
const B_TOTAL = 5_000;
/** O fundo de troco que saiu com o motoboy. */
const FUNDO = 3_000;
const ESPERADO = A_TOTAL + FUNDO;

/**
 * A CORRECAO DA CONTAGEM DO RECIBO, CONTRA O POSTGRES DE VERDADE (Entregas V3
 * 6.5, FIN03).
 *
 * A contagem do Recolher e um fato fisico e nao se reescreve: corrigi-la e
 * OUTRO fato — uma revisao `COUNT_CORRECTION` so de acrescimo, sob a trava da
 * corrida, que nao toca pagamento, conta, parada nem caixa. O que so o banco
 * prova esta aqui: a linha anterior intacta (md5), os fatos de dinheiro
 * intactos, o acerto seguinte carregando o CORRIGIDO, a resposta perdida
 * recuperada pela revisao do proprio gesto e — com dois pools — a correcao
 * disputando a corrida com o "Acertar agora": um vence, o outro recebe 409,
 * a sequencia nao tem buraco e ninguem morre em deadlock (40P01).
 */
describe('a correcao da contagem do recibo da corrida (integracao, Entregas V3 6.5)', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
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
    const config = configService(databaseUrl);
    // Dois pools = duas transacoes de verdade ao mesmo tempo.
    prismaA = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
    const pgUrl = new URL(databaseUrl);
    pgUrl.searchParams.delete('schema');
    client = new Client({ connectionString: pgUrl.toString() });
    await client.connect();
    await client.query(`SET search_path TO public`);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaB, {
      data: {
        id: tenantId,
        name: 'Correcao do recibo',
        slug: `run-receipt-correction-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await purgeDeliveryRunReceiptRevisionsForTest(tenantId);
    await tenantFixture.runInTenant(async () => {
      const prisma = prismaB;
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
    await Promise.all([prismaA?.onModuleDestroy(), prismaB?.onModuleDestroy()]);
  });

  // =======================================================================
  // FIN03b — A CORRECAO E UMA REVISAO NOVA, E SO ELA
  // =======================================================================

  ti(
    'FIN03b: a R1 pendente (9000/10000) corrigida vira R2 COUNT_CORRECTION; R1, pagamentos, contas e paradas intactos; versao sobe; trilha com antes e depois; avisos so depois do commit',
    async () => {
      const f = await seedRun(prismaB, tenantId, { cashRegister: false });
      const s = buildServices(prismaB);
      const r1 = await collectR1(s, f);
      const [rev1] = await revisoes(prismaB, tenantId, f.runId);
      const r1Antes = await rowChecksum(client, rev1.id);
      const antes = await checksums(client, tenantId, f.runId);
      const corridaAntes = await runRow(prismaB, tenantId, f.runId);
      const recibo = await s.receipts.receipt(
        tenantId,
        f.branchId,
        f.runId,
        STAFF_RECEIPT_SCOPE,
      );
      expect(recibo.current.receiptId).toBe(r1.receiptId);
      s.realtime.emitToBranch.mockClear();

      const chave = `corrige-${randomUUID()}`;
      const resposta = await s.corrections.correct(
        tenantId,
        f.branchId,
        f.runId,
        correcao(
          recibo.current.receiptId!,
          9_500,
          '  Nota de 5 achada na mochila ',
        ),
        actor(f),
        chave,
        recibo.run.version,
      );
      const journal = await prismaB.idempotencyKey.findFirstOrThrow({
        where: {
          tenantId,
          scope: MONEY_COMMAND_SCOPES.correctDeliveryRunReceipt,
          key: chave,
        },
      });
      expect(resposta).toEqual({
        ok: true,
        runId: f.runId,
        // O id do recibo E o do journal: e por ele que a resposta volta.
        receiptId: journal.id,
        seq: 2,
        supersedesId: rev1.id,
        expectedCashCents: ESPERADO,
        countedCashCents: 9_500,
        differenceCents: -500,
      });

      const lidas = await revisoes(prismaB, tenantId, f.runId);
      expect(lidas.map((r) => [r.seq, r.kind])).toEqual([
        [1, 'COLLECT'],
        [2, 'COUNT_CORRECTION'],
      ]);
      const rev2 = lidas[1];
      expect(rev2).toMatchObject({
        id: journal.id,
        commandId: journal.id,
        supersedesId: rev1.id,
        actorId: 'operador-integration',
        // O acerto e o da corrida: continua PENDENTE (caixa fechado).
        settlement: 'PENDING',
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
        expectedCashCents: ESPERADO,
        countKind: 'CORRECTED',
        countedCashCents: 9_500,
        differenceCents: -500,
        countReason: 'Nota de 5 achada na mochila',
        cashSalesCents: A_TOTAL,
        changeFundCents: FUNDO,
        prepaidCents: B_TOTAL,
        cashRegisterIds: [],
      });
      expect(rev2.body).toMatchObject({
        schema: 2,
        stopsChanged: [],
        resolvedPendingReason: null,
        closedByStopId: null,
      });
      expect((rev2.body as { stops: unknown[] }).stops).toEqual(
        (rev1.body as { stops: unknown[] }).stops,
      );

      // R1 EXATAMENTE como foi gravada; nenhum fato de dinheiro mudou.
      expect(await rowChecksum(client, rev1.id)).toBe(r1Antes);
      const depois = await checksums(client, tenantId, f.runId);
      expect(depois.payments).toBe(antes.payments);
      expect(depois.bills).toBe(antes.bills);
      expect(depois.stops).toBe(antes.stops);
      expect(depois.settledAt).toBe(antes.settledAt);
      expect(depois.closedAt).toBe(antes.closedAt);

      // A corrida: versao e sequencia sobem; o contado do GESTO fica.
      const corrida = await runRow(prismaB, tenantId, f.runId);
      expect(corrida).toMatchObject({
        version: corridaAntes.version + 1,
        receiptSeq: 2,
        collectedCashCents: 9_000,
        closedAt: null,
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
        collectionReceiptId: r1.receiptId,
      });

      // A trilha: UMA linha, com o antes e o depois.
      const trilha = s.audit.createWithin.mock.calls
        .map(([, entry]) => entry)
        .filter((entry) => entry.action === 'delivery.run.receipt_corrected');
      expect(trilha).toHaveLength(1);
      expect(trilha[0]).toMatchObject({
        tenantId,
        branchId: f.branchId,
        userId: 'operador-integration',
        entity: 'DeliveryRun',
        entityId: f.runId,
        metadata: {
          receiptId: journal.id,
          seq: 2,
          supersedesId: rev1.id,
          expectedCashCents: ESPERADO,
          previousCountKind: 'COUNTED',
          previousCountedCashCents: 9_000,
          previousDifferenceCents: -1_000,
          countedCashCents: 9_500,
          differenceCents: -500,
          note: 'Nota de 5 achada na mochila',
          previousVersion: corridaAntes.version,
          version: corridaAntes.version + 1,
        },
      });
      // O motivo e texto livre (pode nomear o entregador): vai na chave que a
      // auditoria REDIGE na escrita, como a nota de `delivery.run.difference`,
      // e o texto so fica no recibo. Os numeros atravessam a redacao.
      const gravado = redactAuditPayload(trilha[0].metadata) as Record<
        string,
        unknown
      >;
      expect(gravado).toMatchObject({
        note: AUDIT_REDACTED,
        countedCashCents: 9_500,
        previousCountedCashCents: 9_000,
        differenceCents: -500,
      });
      expect(JSON.stringify(gravado)).not.toMatch(/mochila|Faltou/);

      // Os avisos, depois do commit: a doca (versao) e o caixa (revisao).
      expect(s.realtime.emitToBranch.mock.calls).toEqual([
        [
          tenantId,
          f.branchId,
          'delivery.run.updated',
          { runId: f.runId, version: corridaAntes.version + 1 },
        ],
        [
          tenantId,
          f.branchId,
          'cash_register.delivery_run.updated',
          { runId: f.runId, receiptId: journal.id, seq: 2 },
        ],
      ]);

      // O recibo le a correcao: R1 intacta na linha do tempo, R2 corrente.
      const corrigido = await s.receipts.receipt(
        tenantId,
        f.branchId,
        f.runId,
        STAFF_RECEIPT_SCOPE,
      );
      expect(corrigido.state.financial).toBe('PENDING_REGISTER_CLOSED');
      expect(corrigido.current).toMatchObject({
        receiptId: journal.id,
        seq: 2,
        custody: {
          expectedCashCents: ESPERADO,
          count: {
            kind: 'CORRECTED',
            countedCashCents: 9_500,
            differenceCents: -500,
            reason: 'Nota de 5 achada na mochila',
            fromSeq: 2,
          },
        },
      });
      expect(corrigido.revisions.map((r) => [r.seq, r.kind])).toEqual([
        [1, 'COLLECT'],
        [2, 'COUNT_CORRECTION'],
      ]);
      expect(corrigido.revisions[0].custody.count).toMatchObject({
        kind: 'COUNTED',
        countedCashCents: 9_000,
        differenceCents: -1_000,
        reason: 'Faltou uma nota de 10',
      });
    },
  );

  // =======================================================================
  // secao 6.7 — O ACERTO SEGUINTE CARREGA O CORRIGIDO; A TELA VELHA LEVA 409
  // =======================================================================

  ti(
    'FIN03 (6.7): corrigida a contagem, o "Acertar agora" da tela velha leva 409; o da tela nova carrega o CORRIGIDO na R3 SETTLEMENT',
    async () => {
      const f = await seedRun(prismaB, tenantId, { cashRegister: false });
      const s = buildServices(prismaB);
      const r1 = await collectR1(s, f);
      const registerId = await openCashRegister(prismaB, tenantId, f.branchId);
      const velha = await s.runs.readRun(tenantId, f.branchId, f.runId);

      const corrigida = await s.corrections.correct(
        tenantId,
        f.branchId,
        f.runId,
        correcao(r1.receiptId, 10_000, 'A nota de 10 estava no bolso'),
        actor(f),
        `corrige-${randomUUID()}`,
        velha.version,
      );

      // O "Acertar agora" aberto ANTES da correcao nao acerta por cima dela.
      const stale = await refusalOf(
        s.runs.collect(
          tenantId,
          f.branchId,
          f.runId,
          corpo(velha),
          actor(f),
          `acerta-velho-${randomUUID()}`,
          velha.version,
        ),
      );
      expect(stale).toMatchObject({
        status: 409,
        body: { code: 'DELIVERY_RUN_VERSION_CONFLICT' },
      });
      expect(
        await prismaB.externalPaymentRecord.count({ where: { tenantId } }),
      ).toBe(0);

      const nova = await s.runs.readRun(tenantId, f.branchId, f.runId);
      const r3 = await s.runs.collect(
        tenantId,
        f.branchId,
        f.runId,
        corpo(nova),
        actor(f),
        `acerta-${randomUUID()}`,
        nova.version,
      );
      // Sem valor no corpo: o CONTADO e o corrigido, com o motivo dele.
      expect(r3).toMatchObject({
        settlement: 'SETTLED',
        cashCollectedCents: 10_000,
        differenceCents: 0,
        closed: true,
      });
      const lidas = await revisoes(prismaB, tenantId, f.runId);
      expect(lidas.map((r) => [r.seq, r.kind])).toEqual([
        [1, 'COLLECT'],
        [2, 'COUNT_CORRECTION'],
        [3, 'SETTLEMENT'],
      ]);
      expect(lidas[2]).toMatchObject({
        id: r3.receiptId,
        supersedesId: corrigida.receiptId,
        countKind: 'CARRIED',
        countedCashCents: 10_000,
        differenceCents: 0,
        countReason: 'A nota de 10 estava no bolso',
        settlement: 'SETTLED',
        cashRegisterIds: [registerId],
      });
      const recibo = await s.receipts.receipt(
        tenantId,
        f.branchId,
        f.runId,
        STAFF_RECEIPT_SCOPE,
      );
      // O contado mantido aponta para a CORRECAO, nao para a R1.
      expect(recibo.current.custody.count).toMatchObject({
        kind: 'CARRIED',
        countedCashCents: 10_000,
        fromSeq: 2,
      });
      expect(recibo.state.financial).toBe('SETTLED');
    },
  );

  // =======================================================================
  // AS RECUSAS: 409 (ou 400) sem escrita nenhuma
  // =======================================================================

  ti(
    'recusas sem escrita: If-Match velho (409 com o recibo atual), revisao vista velha, mesmo valor, motivo em branco, corrida nunca recolhida e corrida fechada pelas baixas',
    async () => {
      const f = await seedRun(prismaB, tenantId, { cashRegister: false });
      const s = buildServices(prismaB);
      const r1 = await collectR1(s, f);
      const corrida = await runRow(prismaB, tenantId, f.runId);
      const antes = await checksums(client, tenantId, f.runId);
      s.realtime.emitToBranch.mockClear();

      const tenta = (
        body: CorrectRunCountDto,
        version = corrida.version,
        alvo: Fixture = f,
      ) =>
        refusalOf(
          s.corrections.correct(
            tenantId,
            alvo.branchId,
            alvo.runId,
            body,
            actor(alvo),
            `corrige-${randomUUID()}`,
            version,
          ),
        );

      const velha = await tenta(
        correcao(r1.receiptId, 9_500, 'Recontado'),
        corrida.version - 1,
      );
      expect(velha).toMatchObject({
        status: 409,
        body: {
          code: 'DELIVERY_RUN_VERSION_CONFLICT',
          // O recibo ATUAL, para a tela redesenhar em vez de adivinhar.
          current: {
            schema: 2,
            run: { id: f.runId, version: corrida.version },
            current: { receiptId: r1.receiptId, seq: 1 },
          },
        },
      });
      await expect(
        tenta(correcao(randomUUID(), 9_500, 'Recontado')),
      ).resolves.toMatchObject({
        status: 409,
        body: { code: 'DELIVERY_RUN_RECEIPT_REVISION_CONFLICT' },
      });
      await expect(
        tenta(correcao(r1.receiptId, 9_000, 'O mesmo valor')),
      ).resolves.toMatchObject({
        status: 409,
        body: { code: 'DELIVERY_RUN_COUNT_NO_CHANGE' },
      });
      await expect(
        tenta(correcao(r1.receiptId, 9_500, '   a  ')),
      ).resolves.toMatchObject({
        status: 400,
        body: { code: 'DELIVERY_RUN_CORRECTION_REASON_REQUIRED' },
      });

      // Nada foi escrito, nada foi avisado.
      expect(await checksums(client, tenantId, f.runId)).toEqual(antes);
      expect(s.realtime.emitToBranch).not.toHaveBeenCalled();

      // Corrida nunca recolhida: nao ha contagem, e nao ha recibo para mostrar.
      const g = await seedRun(prismaB, tenantId);
      const livre = await runRow(prismaB, tenantId, g.runId);
      await expect(
        tenta(
          correcao(randomUUID(), 1_000, 'Sem recolhimento'),
          livre.version,
          g,
        ),
      ).resolves.toMatchObject({
        status: 409,
        body: { code: 'DELIVERY_RUN_NOT_COLLECTED', current: null },
      });

      // Corrida fechada pelas baixas (STOP_CLOSURE): recibo sem contagem.
      const h = await seedRun(prismaB, tenantId);
      for (const deliveryId of [h.deliveryA, h.deliveryB]) {
        await s.delivery.confirmReturn(
          tenantId,
          h.branchId,
          deliveryId,
          {},
          'operador-integration',
        );
      }
      await s.delivery.completeDelivery(
        tenantId,
        h.branchId,
        h.deliveryA,
        { paymentMethod: 'CASH', tenderedCents: A_NOTA },
        actor(h),
        `baixa-a-${randomUUID()}`,
      );
      await s.delivery.completeDelivery(
        tenantId,
        h.branchId,
        h.deliveryB,
        {},
        actor(h),
        `baixa-b-${randomUUID()}`,
      );
      const [fechamento] = await revisoes(prismaB, tenantId, h.runId);
      expect(fechamento).toMatchObject({
        kind: 'STOP_CLOSURE',
        countKind: 'NONE',
      });
      const fechada = await runRow(prismaB, tenantId, h.runId);
      await expect(
        tenta(
          correcao(fechamento.id, 1_000, 'Sem contagem'),
          fechada.version,
          h,
        ),
      ).resolves.toMatchObject({
        status: 409,
        body: {
          code: 'DELIVERY_RUN_NOT_COLLECTED',
          current: { current: { receiptId: fechamento.id } },
        },
      });
      await expect(revisoes(prismaB, tenantId, h.runId)).resolves.toHaveLength(
        1,
      );
    },
  );

  // =======================================================================
  // A RESPOSTA PERDIDA — a mesma chave devolve a correcao DELA
  // =======================================================================

  ti(
    'a chave da correcao sem resposta gravada devolve a MESMA correcao pela revisao do gesto, sem escrever nada',
    async () => {
      const f = await seedRun(prismaB, tenantId, { cashRegister: false });
      const s = buildServices(prismaB);
      const r1 = await collectR1(s, f);
      const corrida = await runRow(prismaB, tenantId, f.runId);
      const chave = `corrige-${randomUUID()}`;
      const corpoDaCorrecao = correcao(
        r1.receiptId,
        9_500,
        'Recontado no fim do dia',
      );
      const primeira = await s.corrections.correct(
        tenantId,
        f.branchId,
        f.runId,
        corpoDaCorrecao,
        actor(f),
        chave,
        corrida.version,
      );
      // A resposta "se perdeu" depois do commit.
      const perdidas = await prismaB.idempotencyKey.updateMany({
        where: {
          tenantId,
          scope: MONEY_COMMAND_SCOPES.correctDeliveryRunReceipt,
          key: chave,
        },
        data: {
          status: 'IN_PROGRESS',
          response: Prisma.DbNull,
          completedAt: null,
        },
      });
      expect(perdidas.count).toBe(1);
      const antes = await checksums(client, tenantId, f.runId);

      const retry = await s.corrections.correct(
        tenantId,
        f.branchId,
        f.runId,
        corpoDaCorrecao,
        actor(f),
        chave,
        corrida.version,
      );
      expect(retry).toEqual(primeira);
      expect(await checksums(client, tenantId, f.runId)).toEqual(antes);
    },
  );

  // =======================================================================
  // FIN03d — A CORRECAO E O "ACERTAR AGORA" DISPUTAM A CORRIDA
  // =======================================================================

  ti(
    'FIN03d: a correcao segura a corrida e o "Acertar agora" chega no meio — a correcao vence, o acerto leva 409 sem pagamento, sem buraco no seq e sem 40P01',
    async () => {
      const f = await seedRun(prismaB, tenantId, { cashRegister: false });
      const base = buildServices(prismaB);
      const r1 = await collectR1(base, f);
      await openCashRegister(prismaB, tenantId, f.branchId);
      const visto = await base.runs.readRun(tenantId, f.branchId, f.runId);

      // A correcao pelo pool A, congelada DEPOIS de travar a corrida e subir
      // a versao (na escrita da revisao); o acerto pelo pool B.
      const gate = createGate();
      const lado = buildServices(
        gatedPrisma(prismaA, gate, 'deliveryRunReceiptRevision', 'create'),
        prismaA,
      );
      const correcaoEmVoo = swallow(
        lado.corrections.correct(
          tenantId,
          f.branchId,
          f.runId,
          correcao(r1.receiptId, 9_500, 'Recontado'),
          actor(f),
          `corrige-${randomUUID()}`,
          visto.version,
        ),
      );
      await gate.hit;
      const acerto = swallow(
        buildServices(prismaB).runs.collect(
          tenantId,
          f.branchId,
          f.runId,
          corpo(visto),
          actor(f),
          `acerta-${randomUUID()}`,
          visto.version,
        ),
      );
      // O acerto roda ate a corrida e espera por ela.
      await settledWithin(acerto, 1_000);
      gate.release();
      const [resultadoCorrecao, resultadoAcerto] = await Promise.all([
        correcaoEmVoo,
        acerto,
      ]);

      expectNoFailure(resultadoCorrecao);
      expect(resultadoCorrecao).toMatchObject({
        seq: 2,
        countedCashCents: 9_500,
      });
      expect(asRefusal(resultadoAcerto)).toMatchObject({
        status: 409,
        body: { code: 'DELIVERY_RUN_VERSION_CONFLICT' },
      });
      expect(isDeadlock(resultadoAcerto)).toBe(false);
      const lidas = await revisoes(prismaB, tenantId, f.runId);
      expect(lidas.map((r) => [r.seq, r.kind])).toEqual([
        [1, 'COLLECT'],
        [2, 'COUNT_CORRECTION'],
      ]);
      // O acerto voltou inteiro: nenhum pagamento, a corrida segue pendente.
      expect(
        await prismaB.externalPaymentRecord.count({ where: { tenantId } }),
      ).toBe(0);
      expect(await runRow(prismaB, tenantId, f.runId)).toMatchObject({
        receiptSeq: 2,
        closedAt: null,
        settlementPendingReason: 'CASH_REGISTER_CLOSED',
      });
    },
  );

  ti(
    'FIN03d (ordem inversa): o "Acertar agora" segura a corrida e a correcao chega no meio — o acerto vence, a correcao espera a trava e leva 409, sem buraco no seq e sem 40P01',
    async () => {
      const f = await seedRun(prismaB, tenantId, { cashRegister: false });
      const base = buildServices(prismaB);
      const r1 = await collectR1(base, f);
      await openCashRegister(prismaB, tenantId, f.branchId);
      const visto = await base.runs.readRun(tenantId, f.branchId, f.runId);

      // O acerto pelo pool A, congelado DEPOIS do CAS da corrida (na escrita
      // da revisao dele, com a corrida travada); a correcao pelo pool B.
      const gate = createGate();
      const lado = buildServices(
        gatedPrisma(prismaA, gate, 'deliveryRunReceiptRevision', 'create'),
        prismaA,
      );
      const acerto = swallow(
        lado.runs.collect(
          tenantId,
          f.branchId,
          f.runId,
          corpo(visto),
          actor(f),
          `acerta-${randomUUID()}`,
          visto.version,
        ),
      );
      await gate.hit;
      const correcaoEmVoo = swallow(
        buildServices(prismaB).corrections.correct(
          tenantId,
          f.branchId,
          f.runId,
          correcao(r1.receiptId, 9_500, 'Recontado'),
          actor(f),
          `corrige-${randomUUID()}`,
          visto.version,
        ),
      );
      // A correcao PRECISA estar esperando a trava da corrida.
      expect(await stillPending(correcaoEmVoo, 1_000)).toBe(true);
      gate.release();
      const [resultadoAcerto, resultadoCorrecao] = await Promise.all([
        acerto,
        correcaoEmVoo,
      ]);

      expectNoFailure(resultadoAcerto);
      expect(resultadoAcerto).toMatchObject({ settlement: 'SETTLED' });
      expect(asRefusal(resultadoCorrecao)).toMatchObject({
        status: 409,
        body: { code: 'DELIVERY_RUN_VERSION_CONFLICT' },
      });
      expect(isDeadlock(resultadoCorrecao)).toBe(false);
      const lidas = await revisoes(prismaB, tenantId, f.runId);
      expect(lidas.map((r) => [r.seq, r.kind])).toEqual([
        [1, 'COLLECT'],
        [2, 'SETTLEMENT'],
      ]);
      expect(lidas[1]).toMatchObject({
        countKind: 'CARRIED',
        countedCashCents: 9_000,
      });
    },
  );

  // =======================================================================
  // P2 — a corrida recolhida ANTES da tabela (so o JSON v1) tambem se corrige
  // =======================================================================

  ti(
    'P2: a corrida so com o recibo v1 corrige pela primeira linha da tabela (seq 1), que sucede o recibo v1; a leitura mostra o v1 e a correcao, nessa ordem',
    async () => {
      const f = await seedRun(prismaB, tenantId, { cashRegister: false });
      const s = buildServices(prismaB);
      const v1 = randomUUID();
      const collectedAt = new Date(f.dispatchedAt.getTime() + 40 * 60_000);
      await prismaB.deliveryRun.updateMany({
        where: { id: f.runId, tenantId },
        data: {
          collectedAt,
          collectedBy: 'operador-antigo',
          returnedAt: collectedAt,
          returnSource: 'COLLECT',
          collectedCashCents: 9_000,
          collectionReceiptId: v1,
          settlementPendingReason: 'CASH_REGISTER_CLOSED',
          version: 5,
          collectionSummary: {
            schema: 1,
            receiptId: v1,
            previousReceiptIds: [],
            previousCollections: [],
            runId: f.runId,
            collectedAt: collectedAt.toISOString(),
            collectedBy: 'operador-antigo',
            returnedAt: collectedAt.toISOString(),
            settlement: 'PENDING',
            settlementPendingReason: 'CASH_REGISTER_CLOSED',
            summaryVersion: 'v1',
            expectedCashCents: ESPERADO,
            receivedCashCents: 9_000,
            differenceCents: -1_000,
            note: 'faltou',
            cashSalesCents: A_TOTAL,
            changeFundCents: FUNDO,
            prepaidCents: B_TOTAL,
            alreadySettledCents: 0,
            electronic: [],
            notReceived: [],
            stops: [],
            closed: false,
            legacyMaterialized: false,
          },
        },
      });

      const resposta = await s.corrections.correct(
        tenantId,
        f.branchId,
        f.runId,
        correcao(v1, 10_000, 'Achada no caixa'),
        actor(f),
        `corrige-${randomUUID()}`,
        5,
      );
      expect(resposta).toMatchObject({
        seq: 1,
        supersedesId: null,
        countedCashCents: 10_000,
        differenceCents: 0,
      });
      const [linha] = await revisoes(prismaB, tenantId, f.runId);
      expect(linha).toMatchObject({
        kind: 'COUNT_CORRECTION',
        seq: 1,
        supersedesId: null,
        countKind: 'CORRECTED',
      });
      expect(linha.body).toMatchObject({ supersedesLegacyReceiptId: v1 });
      const recibo = await s.receipts.receipt(
        tenantId,
        f.branchId,
        f.runId,
        STAFF_RECEIPT_SCOPE,
      );
      expect(
        recibo.revisions.map((r) => [r.receiptId, r.kind, r.legacy]),
      ).toEqual([
        [v1, 'COLLECT', true],
        [resposta.receiptId, 'COUNT_CORRECTION', false],
      ]);
      expect(recibo.current.custody.count).toMatchObject({
        kind: 'CORRECTED',
        countedCashCents: 10_000,
      });
    },
  );
});

// ---------------------------------------------------------------------------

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
};

type Services = ReturnType<typeof buildServices>;

/** R1: o caixa fechado, 90 contados contra 100, com motivo. */
async function collectR1(s: Services, f: Fixture) {
  const visto = await s.runs.readRun(f.tenantId, f.branchId, f.runId);
  const r1 = await s.runs.collect(
    f.tenantId,
    f.branchId,
    f.runId,
    corpo(visto, { receivedCashCents: 9_000, note: 'Faltou uma nota de 10' }),
    actor(f),
    `k1-${randomUUID()}`,
    visto.version,
  );
  expect(r1).toMatchObject({
    settlement: 'PENDING',
    settlementPendingReason: 'CASH_REGISTER_CLOSED',
    cashCollectedCents: 9_000,
    differenceCents: -1_000,
  });
  return r1;
}

function correcao(
  baseReceiptId: string,
  countedCashCents: number,
  reason: string,
): CorrectRunCountDto {
  return { baseReceiptId, countedCashCents, reason };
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

function revisoes(prisma: PrismaService, tenantId: string, runId: string) {
  return prisma.deliveryRunReceiptRevision.findMany({
    where: { tenantId, runId },
    orderBy: { seq: 'asc' },
  });
}

function runRow(prisma: PrismaService, tenantId: string, runId: string) {
  return prisma.deliveryRun.findFirstOrThrow({
    where: { id: runId, tenantId },
  });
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

/**
 * O que a correcao NAO pode tocar (pagamentos, contas, paradas com
 * `settledAt`, `closedAt`) e o que so muda quando ela e aceita (a corrida e
 * as revisoes). md5 das linhas inteiras, ordenadas por id.
 */
async function checksums(client: Client, tenantId: string, runId: string) {
  const digest = async (sql: string, params: unknown[]) => {
    const result = await client.query<{ digest: string | null }>(sql, params);
    return result.rows[0]?.digest ?? null;
  };
  const all = (table: string) =>
    digest(
      `SELECT md5(coalesce(string_agg(row_to_json(t)::text, '|' ORDER BY t."id"), '')) AS digest
         FROM "${table}" t WHERE t."tenantId" = $1`,
      [tenantId],
    );
  return {
    payments: await all('ExternalPaymentRecord'),
    bills: await all('Bill'),
    stops: await all('DeliveryOrder'),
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
    revisions: await all('DeliveryRunReceiptRevision'),
  };
}

function buildServices(prisma: PrismaService, kernel: PrismaService = prisma) {
  const audit = {
    create: jest
      .fn<Promise<undefined>, [CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
    createWithin: jest
      .fn<Promise<undefined>, [unknown, CreateAuditLogInput]>()
      .mockResolvedValue(undefined),
  };
  const realtime = {
    emitToBranch: jest.fn<void, unknown[]>(),
    emitToSession: jest.fn(),
  };
  const delivery = new DeliveryService(
    prisma,
    { hasLiveTraffic: false, publicMapboxToken: null } as never,
    {} as never,
    {} as never,
    {} as never,
    audit as unknown as AuditLogService,
    realtime as unknown as RealtimeService,
    billsService(prisma),
    new IdempotencyService(kernel),
  );
  const runs = new DeliveryRunService(
    prisma,
    delivery,
    audit as unknown as AuditLogService,
    realtime as unknown as RealtimeService,
    new IdempotencyService(kernel),
  );
  const receipts = new DeliveryRunReceiptService(prisma, delivery);
  const corrections = new DeliveryRunReceiptCorrectionService(
    prisma,
    delivery,
    audit as unknown as AuditLogService,
    receipts,
    new IdempotencyService(kernel),
  );
  return { delivery, runs, receipts, corrections, audit, realtime };
}

function billsService(prisma: PrismaService) {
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
    {
      consumeOrderItemsAtTiming: jest.fn().mockResolvedValue([]),
    } as unknown as StockService,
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
 * 100 combinada, B paga online (conta sem saldo). Fundo de troco de 30.
 */
async function seedRun(
  prisma: PrismaService,
  tenantId: string,
  options: { cashRegister?: boolean } = {},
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
      name: 'Cantina da Correcao',
      slug: `run-receipt-correction-branch-${randomUUID()}`,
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
      status: 'PAID',
      subtotalCents: B_TOTAL,
      totalCents: B_TOTAL,
      paidCents: B_TOTAL,
    },
  });
  const ticket = (
    orderId: string,
    total: number,
    extra: Partial<Prisma.PublicOrderTicketUncheckedCreateInput>,
  ): Prisma.PublicOrderTicketUncheckedCreateInput => ({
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
    ...extra,
  });
  await prisma.publicOrderTicket.create({
    data: ticket(orderA, A_TOTAL, {
      paymentIntent: 'CASH_ON_DELIVERY',
      cashTenderedCents: A_NOTA,
      cashChangeCents: A_NOTA - A_TOTAL,
    }),
  });
  await prisma.publicOrderTicket.create({
    data: ticket(orderB, B_TOTAL, { paymentIntent: 'PIX_ONLINE' }),
  });
  if (options.cashRegister !== false) {
    await openCashRegister(prisma, tenantId, branchId);
  }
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
  for (const [id, orderId, seq, total, prepaid] of [
    [deliveryA, orderA, 1, A_TOTAL, false],
    [deliveryB, orderB, 2, B_TOTAL, true],
  ] as const) {
    await prisma.deliveryOrder.create({
      data: {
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
        dispatchedAt,
        status: 'DELIVERED',
        arrivedAt: entregue,
        deliveredAt: entregue,
        courierReportedDeliveredAt: entregue,
        version: 1,
        ...(prepaid ? { paymentStatus: 'PREPAID' as const } : {}),
      },
    });
  }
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
  };
}

function configService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 3;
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
// Recusa HTTP e o porteiro de um lado so (o molde de
// `delivery-run-stock-lock.integration.spec.ts`): A congela na primeira
// chamada do metodo escolhido; B roda ou espera pela trava; A nunca espera B.
// ---------------------------------------------------------------------------

function asRefusal(error: unknown) {
  if (error instanceof HttpException) {
    return { status: error.getStatus(), body: error.getResponse() };
  }
  throw error instanceof Error ? error : new Error(String(error));
}

async function refusalOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return asRefusal(error);
  }
  throw new Error('o comando deveria ter sido recusado');
}

/** 40P01 em qualquer camada do erro (Prisma embrulha o do driver). */
function isDeadlock(error: unknown): boolean {
  return /40P01|deadlock/i.test(
    JSON.stringify(error, Object.getOwnPropertyNames(error ?? {})),
  );
}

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

function expectNoFailure(result: unknown) {
  if (result instanceof Error) throw result;
}

async function settledWithin(promise: Promise<unknown>, ms: number) {
  await Promise.race([
    promise,
    new Promise((resolve) => setTimeout(resolve, ms)),
  ]);
}

async function stillPending(
  promise: Promise<unknown>,
  ms: number,
): Promise<boolean> {
  const marker = Symbol('pending');
  const winner = await Promise.race([
    promise.then(() => null),
    new Promise<symbol>((resolve) => setTimeout(() => resolve(marker), ms)),
  ]);
  return winner === marker;
}
