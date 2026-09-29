import { randomUUID } from 'node:crypto';
import { PaymentMethod } from '@prisma/client';
import { lockCashRegisterForUpdate } from '../database/transaction-locks';
import type { PrismaService } from '../database/prisma.service';
import { purgeDeliveryRunReceiptRevisionsForTest } from '../testing/delivery-run-receipt-revisions';
import {
  actor,
  buildServices,
  configService,
  corpo,
  courierRun,
  createGate,
  expectNoFailure,
  FUNDO,
  gatedPrisma,
  identity,
  newIntent,
  openCashRegister,
  purgeDoorIncidentWorld,
  refusalOf,
  seedStop,
  seedWorld,
  stopOf,
  swallow,
  TOTAL,
  v2Key,
  type SeededStop,
  type World,
} from '../testing/door-incident-world';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import type { IncidentNotice } from './delivery-incident-write';
import {
  findDoorPaymentConflicts,
  openDoorConflictWithin,
} from './door-payment-conflicts';

jest.setTimeout(120_000);

/**
 * V3-PAY07 — DINHEIRO RECEBIDO NA PORTA E PAGAMENTO ONLINE POSTERIOR
 * (Entregas V3 4.4), no Postgres de verdade.
 *
 * "Ambos os fatos preservados; conciliacao/estorno pelo dominio correto, sem
 * apagar evidencia." O que se prova, com o portal e o recolhimento reais:
 *
 *   - (a) o Pix liquida DEPOIS da porta e ANTES do recolhimento: a varredura
 *     abre `PAYMENT_CONFLICT` e o encaminha ao financeiro; o recolhimento
 *     planeja `DOUBLE_PAID`, grava a CUSTODIA (`CashMovement` IN que nao e
 *     receita) com o id da ocorrencia, a venda em dinheiro fica zero, o
 *     esperado inclui a custodia, e o recebimento PIX_ONLINE continua intacto;
 *   - (a') o online paga SO PARTE no meio: a conta e baixada com a porta e so a
 *     sobra vai para a custodia;
 *   - (b) o Pix liquida DEPOIS do recolhimento: a conta ja fechou, o
 *     pagamento e recusado e a cobranca fica presa (`SETTLE_BLOCKED`); a
 *     varredura liga a cobranca a uma `PAYMENT_CONFLICT` pelo id, uma vez so,
 *     e nada e apagado;
 *   - "Ja recebi do cliente" (§1.7): a porta que ja estava paga aceita o
 *     dinheiro declarado como CONFLITO, nunca como venda;
 *   - concorrencia: dois recolhimentos com custodia e um fechamento de caixa
 *     ao mesmo tempo terminam sem 40P01 — a custodia nunca sobe a trava do
 *     caixa de SHARE para UPDATE.
 */
describe('V3-PAY07: dinheiro na porta e pagamento online depois (integracao, Entregas V3 4.4)', () => {
  let prismaA: PrismaService;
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
    prismaA = harness.createPrisma(config);
    prismaB = harness.createPrisma(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaB, {
      data: {
        id: tenantId,
        name: 'Conflito da porta',
        slug: `porta-conflito-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await purgeDeliveryRunReceiptRevisionsForTest(tenantId);
    await tenantFixture.runInTenant(() =>
      purgeDoorIncidentWorld(prismaB, tenantId),
    );
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  /** O "Concluir" do portal com dinheiro 70 e nota 100, na base que a tela viu. */
  async function concluirEmDinheiro(
    services: ReturnType<typeof buildServices>,
    w: World,
    s: SeededStop,
  ) {
    const run = await courierRun(
      services.links,
      w,
      s.courierId,
      harness.tenantContext,
    );
    const porta = stopOf(await services.portal.read(run), s.deliveryId).payment;
    const intentId = newIntent();
    await services.portal.delivered(
      run,
      s.deliveryId,
      {
        ...identity(s),
        intentId,
        paymentBasis: porta.basis,
        payment: {
          outcome: 'RECEIVED',
          parts: [
            { method: 'CASH', amountCents: TOTAL, tenderedCents: 10_000 },
          ],
        },
      },
      v2Key('deliver', s, intentId),
    );
    return run;
  }

  /** O Pix online liquidando na conta (o caminho canonico do dominio de contas). */
  function pixOnline(
    services: ReturnType<typeof buildServices>,
    w: World,
    s: SeededStop,
    amountCents: number,
  ) {
    return services.bills.registerPayment(
      actor(w),
      s.billId,
      { method: PaymentMethod.PIX_ONLINE, amountCents },
      `pix-${randomUUID()}`,
    );
  }

  /** Uma passada da varredura, como o motor de alertas a faz por filial. */
  async function varrer(
    services: ReturnType<typeof buildServices>,
    w: World,
  ): Promise<IncidentNotice[]> {
    const scope = { tenantId, branchId: w.branchId };
    const notices: IncidentNotice[] = [];
    for (const candidate of await findDoorPaymentConflicts(prismaB, scope)) {
      const notice = await prismaB.$transaction((tx) =>
        openDoorConflictWithin(tx, scope, candidate, new Date()),
      );
      if (notice) notices.push(notice);
    }
    await services.incidents.emitAndStamp(scope, notices);
    return notices;
  }

  function conflitos(deliveryId: string) {
    return prismaB.deliveryIncident.findMany({
      where: { tenantId, deliveryId, kind: 'PAYMENT_CONFLICT' },
      include: { entries: { orderBy: { seq: 'asc' } } },
    });
  }

  ti(
    'V3-PAY07 (a): Pix liquida depois da porta e antes do recolhimento — conflito ao financeiro, custodia na gaveta, venda zero, o PIX_ONLINE intacto',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, { changeFundCents: FUNDO });
      const caixaId = await openCashRegister(prismaB, w);
      const services = buildServices(prismaB);
      await concluirEmDinheiro(services, w, s);
      await pixOnline(services, w, s, TOTAL);

      // A VARREDURA ve o conflito antes do recolhimento e o encaminha.
      const revisaoAntes = await prismaB.courierPortalRevision.findFirst({
        where: { tenantId, courierId: s.courierId },
        select: { revision: true },
      });
      const avisos = await varrer(services, w);
      expect(avisos).toHaveLength(1);
      const [aberto] = await conflitos(s.deliveryId);
      expect(aberto).toMatchObject({
        kind: 'PAYMENT_CONFLICT',
        source: 'SYSTEM',
        status: 'ROUTED',
        routedTo: 'BILLS',
        severity: 'CRITICAL',
        runId: s.runId,
        attemptNo: 1,
        courierId: s.courierId,
        note: null,
      });
      expect(aberto.notifiedAt).not.toBeNull();
      expect(aberto.entries.map((entry) => entry.type)).toEqual([
        'REPORTED',
        'ROUTED',
        'NOTIFIED',
      ]);
      expect(aberto.entries[0].data).toMatchObject({
        detectedBy: 'SWEEP_BEFORE_COLLECT',
        receivedCents: TOTAL,
        dueCents: 0,
      });
      // A ocorrencia sobe a revisao do portal do entregador (gatilho adiado).
      const revisaoDepois = await prismaB.courierPortalRevision.findFirst({
        where: { tenantId, courierId: s.courierId },
        select: { revision: true },
      });
      expect(revisaoDepois!.revision).toBeGreaterThan(
        revisaoAntes?.revision ?? 0,
      );
      expect(
        (services.realtime.emitToBranch as jest.Mock).mock.calls.filter(
          ([, , event]) => event === 'delivery.incident.updated',
        ),
      ).toEqual([
        [
          tenantId,
          w.branchId,
          'delivery.incident.updated',
          expect.objectContaining({
            incidentId: aberto.id,
            deliveryId: s.deliveryId,
            status: 'ROUTED',
          }),
        ],
      ]);
      // Uma segunda passada nao abre outra.
      expect(await varrer(services, w)).toEqual([]);

      // O RECOLHIMENTO: DOUBLE_PAID, custodia separada da venda.
      const visto = await services.runs.readRun(tenantId, w.branchId, s.runId);
      expect(visto.collect).toMatchObject({
        eligible: true,
        unknown: [],
        cashSalesCents: 0,
        changeFundCents: FUNDO,
        prepaidCents: TOTAL,
        custodyCents: TOTAL,
        expectedCashCents: TOTAL + FUNDO,
      });
      const recolhido = await services.runs.collect(
        tenantId,
        w.branchId,
        s.runId,
        corpo(visto),
        actor(w),
        `recolhe-${randomUUID()}`,
        visto.version,
      );
      expect(recolhido).toMatchObject({
        settlement: 'SETTLED',
        closed: true,
        cashCollectedCents: TOTAL + FUNDO,
        differenceCents: 0,
      });

      // AMBOS OS FATOS: a declaracao e o recebimento online, intocados.
      expect(
        await prismaB.externalPaymentRecord.findMany({
          where: { tenantId, billId: s.billId },
          select: { method: true, amountCents: true },
        }),
      ).toEqual([{ method: PaymentMethod.PIX_ONLINE, amountCents: TOTAL }]);
      expect(
        await prismaB.deliveryDoorDeclaration.findMany({
          where: { tenantId, deliveryId: s.deliveryId },
          select: { outcome: true, receivedCents: true, revision: true },
        }),
      ).toEqual([{ outcome: 'RECEIVED', receivedCents: TOTAL, revision: 1 }]);
      // A CUSTODIA: IN que nao e receita, com o id da ocorrencia na nota.
      const [conflito] = await conflitos(s.deliveryId);
      expect(
        await prismaB.cashMovement.findMany({
          where: { tenantId },
          select: {
            cashRegisterId: true,
            type: true,
            amountCents: true,
            reason: true,
            note: true,
          },
        }),
      ).toEqual([
        {
          cashRegisterId: caixaId,
          type: 'IN',
          amountCents: TOTAL,
          reason: 'DELIVERY_DOUBLE_PAYMENT_CUSTODY',
          note: conflito.id,
        },
      ]);
      // A MESMA ocorrencia (nao uma segunda): o recolhimento a repete.
      expect(await conflitos(s.deliveryId)).toHaveLength(1);
      expect(conflito.status).toBe('ROUTED');
      expect(conflito.entries.map((entry) => entry.type)).toContain('REPEATED');
      // A parada fecha pelo caminho do pre-pago; a conta ja estava paga.
      expect(
        await prismaB.deliveryOrder.findFirstOrThrow({
          where: { tenantId, id: s.deliveryId },
          select: { paymentStatus: true, settledAt: true },
        }),
      ).toMatchObject({
        paymentStatus: 'PREPAID',
        settledAt: expect.any(Date) as unknown,
      });
      const corrida = await prismaB.deliveryRun.findFirstOrThrow({
        where: { tenantId, id: s.runId },
        select: { collectionSummary: true, settlementPendingReason: true },
      });
      expect(corrida.settlementPendingReason).toBeNull();
      expect(corrida.collectionSummary).toMatchObject({
        cashSalesCents: 0,
        custodyCents: TOTAL,
        custody: [
          {
            deliveryId: s.deliveryId,
            incidentId: conflito.id,
            amountCents: TOTAL,
          },
        ],
      });
      const revisaoDoRecibo =
        await prismaB.deliveryRunReceiptRevision.findFirstOrThrow({
          where: { tenantId, runId: s.runId },
          select: { cashSalesCents: true, expectedCashCents: true, body: true },
        });
      expect(revisaoDoRecibo).toMatchObject({
        cashSalesCents: 0,
        expectedCashCents: TOTAL + FUNDO,
        body: {
          custody: [
            expect.objectContaining({
              deliveryId: s.deliveryId,
              incidentId: conflito.id,
              amountCents: TOTAL,
            }),
          ],
        },
      });
      // O caixa ouve a custodia depois do commit (so ids).
      expect(
        (services.realtime.emitToBranch as jest.Mock).mock.calls.filter(
          ([, , event]) => event === 'cash_register.movement_created',
        ),
      ).toEqual([
        [
          tenantId,
          w.branchId,
          'cash_register.movement_created',
          {
            cashRegisterId: caixaId,
            movementId: expect.any(String) as unknown,
          },
        ],
      ]);
    },
  );

  ti(
    "V3-PAY07 (a'): o online paga SO PARTE no meio — a conta e baixada com a porta (dinheiro, troco da nota) e so a sobra vai para a custodia",
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, { changeFundCents: FUNDO });
      await openCashRegister(prismaB, w);
      const services = buildServices(prismaB);
      await concluirEmDinheiro(services, w, s);
      await pixOnline(services, w, s, 2_000);

      const visto = await services.runs.readRun(tenantId, w.branchId, s.runId);
      expect(visto.collect).toMatchObject({
        cashSalesCents: 5_000,
        custodyCents: 2_000,
        expectedCashCents: 5_000 + FUNDO + 2_000,
      });
      await services.runs.collect(
        tenantId,
        w.branchId,
        s.runId,
        corpo(visto),
        actor(w),
        `recolhe-${randomUUID()}`,
        visto.version,
      );
      expect(
        await prismaB.externalPaymentRecord.findMany({
          where: { tenantId, billId: s.billId },
          orderBy: { amountCents: 'asc' },
          select: {
            method: true,
            amountCents: true,
            tenderedCents: true,
            changeCents: true,
          },
        }),
      ).toEqual([
        {
          method: PaymentMethod.PIX_ONLINE,
          amountCents: 2_000,
          tenderedCents: 2_000,
          changeCents: 0,
        },
        {
          method: PaymentMethod.CASH,
          amountCents: 5_000,
          tenderedCents: 8_000,
          changeCents: 3_000,
        },
      ]);
      expect(
        await prismaB.cashMovement.findMany({
          where: { tenantId },
          select: { type: true, amountCents: true, reason: true },
        }),
      ).toEqual([
        {
          type: 'IN',
          amountCents: 2_000,
          reason: 'DELIVERY_DOUBLE_PAYMENT_CUSTODY',
        },
      ]);
      expect(
        await prismaB.bill.findFirstOrThrow({
          where: { tenantId, id: s.billId },
          select: { status: true, paidCents: true },
        }),
      ).toEqual({ status: 'CLOSED', paidCents: TOTAL });
      const [conflito] = await conflitos(s.deliveryId);
      expect(conflito).toMatchObject({ status: 'ROUTED', routedTo: 'BILLS' });
    },
  );

  ti(
    'V3-PAY07 (b): Pix liquida depois do recolhimento — cobranca presa (SETTLE_BLOCKED), a varredura a liga a UMA ocorrencia pelo id e nada e apagado',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, { changeFundCents: FUNDO });
      await openCashRegister(prismaB, w);
      const services = buildServices(prismaB);
      await concluirEmDinheiro(services, w, s);
      const visto = await services.runs.readRun(tenantId, w.branchId, s.runId);
      await services.runs.collect(
        tenantId,
        w.branchId,
        s.runId,
        corpo(visto),
        actor(w),
        `recolhe-${randomUUID()}`,
        visto.version,
      );
      expect(await varrer(services, w)).toEqual([]);

      // O provedor confirma o Pix com a conta ja FECHADA pela porta: o
      // registro na conta e recusado (o caminho que `markSettleFailure`
      // registra como dinheiro preso) — nada entra no razao.
      const cobranca = await prismaB.paymentCharge.create({
        data: {
          tenantId,
          branchId: w.branchId,
          billId: s.billId,
          provider: 'mercadopago',
          providerChargeId: `mp-${randomUUID()}`,
          amountCents: TOTAL,
          status: 'PAID',
          paidAt: new Date(),
          createdBy: 'integration-actor',
        },
        select: { id: true },
      });
      const recusa = await refusalOf(pixOnline(services, w, s, TOTAL));
      expect(recusa.body).toMatchObject({ code: 'BILL_ALREADY_CLOSED' });
      await prismaB.paymentCharge.updateMany({
        where: { tenantId, id: cobranca.id },
        data: { settleError: 'BILL_ALREADY_CLOSED' },
      });

      const avisos = await varrer(services, w);
      expect(avisos).toHaveLength(1);
      const [conflito] = await conflitos(s.deliveryId);
      expect(conflito).toMatchObject({
        status: 'ROUTED',
        routedTo: 'BILLS',
        resolutionRef: { chargeId: cobranca.id },
      });
      expect(conflito.entries[0].data).toMatchObject({
        detectedBy: 'SWEEP_AFTER_COLLECT',
        chargeId: cobranca.id,
      });
      // Uma cobranca, uma ocorrencia: a passada seguinte nao repete.
      expect(await varrer(services, w)).toEqual([]);
      expect(await conflitos(s.deliveryId)).toHaveLength(1);

      // NADA APAGADO: a porta baixada, a conta fechada, a cobranca paga e
      // presa, a declaracao.
      expect(
        await prismaB.externalPaymentRecord.findMany({
          where: { tenantId, billId: s.billId },
          select: { method: true, amountCents: true },
        }),
      ).toEqual([{ method: PaymentMethod.CASH, amountCents: TOTAL }]);
      expect(
        await prismaB.paymentCharge.findFirstOrThrow({
          where: { tenantId, id: cobranca.id },
          select: { status: true, settleError: true },
        }),
      ).toEqual({ status: 'PAID', settleError: 'BILL_ALREADY_CLOSED' });
      expect(
        await prismaB.bill.findFirstOrThrow({
          where: { tenantId, id: s.billId },
          select: { status: true },
        }),
      ).toEqual({ status: 'CLOSED' });
      expect(
        await prismaB.deliveryDoorDeclaration.count({
          where: { tenantId, deliveryId: s.deliveryId },
        }),
      ).toBe(1);
      // A entrega nao estorna: nenhum RefundIntent nasceu daqui.
      expect(await prismaB.refundIntent.count({ where: { tenantId } })).toBe(0);
    },
  );

  ti(
    '"Ja recebi do cliente" (§1.7): na porta que ja estava paga online, o dinheiro declarado vira CONFLITO e custodia — nunca venda',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const s = await seedStop(prismaB, w, { changeFundCents: FUNDO });
      await openCashRegister(prismaB, w);
      const services = buildServices(prismaB);
      await pixOnline(services, w, s, TOTAL);
      const run = await courierRun(
        services.links,
        w,
        s.courierId,
        harness.tenantContext,
      );
      const porta = stopOf(
        await services.portal.read(run),
        s.deliveryId,
      ).payment;
      expect(porta.basis).toEqual({
        dueCents: null,
        state: 'PAID',
        declarationRevision: null,
      });
      const intentId = newIntent();
      await services.portal.delivered(
        run,
        s.deliveryId,
        {
          ...identity(s),
          intentId,
          paymentBasis: porta.basis,
          payment: {
            outcome: 'RECEIVED',
            parts: [
              { method: 'CASH', amountCents: TOTAL, tenderedCents: 10_000 },
            ],
          },
        },
        v2Key('deliver', s, intentId),
      );
      const [conflito] = await conflitos(s.deliveryId);
      expect(conflito).toMatchObject({
        status: 'ROUTED',
        routedTo: 'BILLS',
        attemptNo: 1,
      });
      expect(conflito.entries[0].data).toMatchObject({
        detectedBy: 'DOOR_PAID_RECEIVED',
        declarationIntentId: intentId,
      });
      expect(
        await prismaB.deliveryDoorDeclaration.findMany({
          where: { tenantId, deliveryId: s.deliveryId },
          select: { outcome: true, receivedCents: true, incidentId: true },
        }),
      ).toEqual([
        { outcome: 'RECEIVED', receivedCents: TOTAL, incidentId: conflito.id },
      ]);

      const visto = await services.runs.readRun(tenantId, w.branchId, s.runId);
      expect(visto.collect).toMatchObject({
        cashSalesCents: 0,
        custodyCents: TOTAL,
        expectedCashCents: TOTAL + FUNDO,
      });
      await services.runs.collect(
        tenantId,
        w.branchId,
        s.runId,
        corpo(visto),
        actor(w),
        `recolhe-${randomUUID()}`,
        visto.version,
      );
      expect(
        await prismaB.cashMovement.findMany({
          where: { tenantId },
          select: { amountCents: true, reason: true, note: true },
        }),
      ).toEqual([
        {
          amountCents: TOTAL,
          reason: 'DELIVERY_DOUBLE_PAYMENT_CUSTODY',
          note: conflito.id,
        },
      ]);
      expect(await conflitos(s.deliveryId)).toHaveLength(1);
    },
  );

  ti(
    'V3-PAY07 concorrencia: dois recolhimentos com custodia e um fechamento de caixa ao mesmo tempo — sem 40P01, a custodia nunca sobe a trava do caixa',
    async () => {
      const w = await seedWorld(prismaB, tenantId);
      const a = await seedStop(prismaB, w, { changeFundCents: FUNDO });
      const b = await seedStop(prismaB, w, { changeFundCents: FUNDO });
      const caixaId = await openCashRegister(prismaB, w);
      const services = buildServices(prismaB);
      await concluirEmDinheiro(services, w, a);
      await concluirEmDinheiro(services, w, b);
      await pixOnline(services, w, a, TOTAL);
      await pixOnline(services, w, b, TOTAL);
      const vistoA = await services.runs.readRun(tenantId, w.branchId, a.runId);
      const vistoB = await services.runs.readRun(tenantId, w.branchId, b.runId);

      // O recolhimento de A congela LOGO DEPOIS de gravar a custodia: o caixa
      // ja esta FOR SHARE, as entregas e a ocorrencia travadas.
      const gate = createGate();
      const ladoA = buildServices(
        gatedPrisma(prismaA, gate, 'deliveryRunReceiptRevision', 'create'),
        prismaA,
      );
      const recolheA = swallow(
        ladoA.runs.collect(
          tenantId,
          w.branchId,
          a.runId,
          corpo(vistoA),
          actor(w),
          `recolhe-a-${randomUUID()}`,
          vistoA.version,
        ),
      );
      await gate.hit;
      // O fechamento do caixa pede FOR UPDATE — o mesmo `lockCashRegisterForUpdate`
      // do fechamento de verdade — e espera o SHARE de A.
      const fecha = swallow(
        prismaB.$transaction(async (tx) => {
          await lockCashRegisterForUpdate(tx, tenantId, w.branchId, caixaId);
          await tx.cashRegister.updateMany({
            where: { tenantId, branchId: w.branchId, id: caixaId },
            data: { status: 'CLOSED', closedAt: new Date() },
          });
        }),
      );
      const recolheB = swallow(
        services.runs.collect(
          tenantId,
          w.branchId,
          b.runId,
          corpo(vistoB),
          actor(w),
          `recolhe-b-${randomUUID()}`,
          vistoB.version,
        ),
      );
      await new Promise((done) => setTimeout(done, 500));
      gate.release();
      const [resultadoA, resultadoFecha, resultadoB] = await Promise.all([
        recolheA,
        fecha,
        recolheB,
      ]);
      expectNoFailure(resultadoA);
      expectNoFailure(resultadoFecha);
      expectNoFailure(resultadoB);

      // A recolheu com o caixa aberto e guardou a custodia. B ou recolheu antes
      // do fechamento (custodia gravada) ou depois (acerto pendente, nada
      // gravado) — nunca meio a meio.
      expect(resultadoA).toMatchObject({ settlement: 'SETTLED' });
      const custodias = await prismaB.cashMovement.findMany({
        where: { tenantId, reason: 'DELIVERY_DOUBLE_PAYMENT_CUSTODY' },
        select: { amountCents: true, note: true },
      });
      const [conflitoA] = await conflitos(a.deliveryId);
      const [conflitoB] = await conflitos(b.deliveryId);
      if ((resultadoB as { settlement: string }).settlement === 'SETTLED') {
        expect(custodias.map((c) => c.note).sort()).toEqual(
          [conflitoA.id, conflitoB.id].sort(),
        );
      } else {
        expect(resultadoB).toMatchObject({
          settlementPendingReason: 'CASH_REGISTER_CLOSED',
        });
        expect(custodias).toEqual([{ amountCents: TOTAL, note: conflitoA.id }]);
      }
    },
  );
});
