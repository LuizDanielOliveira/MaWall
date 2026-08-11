import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  OrderChannel,
  PaymentReversalKind,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { BillsService } from '../bills/bills.service';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { NOOP_DOMAIN_EVENTS } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import {
  FakePagSeguroTransport,
  pagseguroGoldenReplies,
  pagseguroWebhookPaidBody,
  type FakePagSeguroScript,
} from '../../test/provider-harness';
import { PagSeguroWebhookController } from './pagseguro-webhook.controller';
import { PagSeguroClient } from './pagseguro.client';
import { PaymentChargesService } from './payment-charges.service';

jest.setTimeout(60_000);

const BILL_TOTAL_CENTS = 5_000;
const ORDER_ID = 'ORDE_FAKE0001-0000-4000-8000-000000000001';
const PAID_CHARGE_ID = 'CHAR_FAKE0001-0000-4000-8000-000000000001';
const FAKE_TOKEN = 'token-fake-local-nunca-rede';

/**
 * PAY-PIX-PILOT-001 — ciclo de vida REAL da cobranca Pix contra o banco:
 * webhook perdido/duplicado/concorrente, timeout pos-criacao, estorno via
 * PaymentReversal e reconciler de stuck-paid. O provedor e o
 * FakePagSeguroTransport do harness (goldens versionados) — nenhuma rede,
 * nenhuma credencial; a parte externa segue bloqueada por BLK-PIX-001.
 */
describe('Pix charge lifecycle (PagSeguro fake) — exactly-once por centavo', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let bills: BillsService;
  const tenantIds = new Set<string>();
  const settingsState = {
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
  };
  const walletState = { failCompensationOnce: false };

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
    const config = databaseConfigService(databaseUrl);
    prisma = new PrismaService(config);
    prismaControl = new PrismaService(config);
    await Promise.all([prisma.onModuleInit(), prismaControl.onModuleInit()]);
    bills = billsService(prisma, settingsState, walletState);
  });

  beforeEach(() => {
    settingsState.requireOpenCashRegisterForPayments = false;
    walletState.failCompensationOnce = false;
  });

  afterEach(async () => {
    if (tenantIds.size === 0) return;
    const tenantId = { in: [...tenantIds] };
    // FKs RESTRICT ditam a ordem: reversal -> pagamento -> cobranca -> ticket
    // -> chave. O ticket entra DEPOIS da cobranca porque
    // `PaymentCharge_publicTicket_scope_fkey` tambem e RESTRICT: o jornal do
    // dinheiro nunca some por efeito colateral de limpar o pedido.
    await prismaControl.paymentReversal.deleteMany({ where: { tenantId } });
    await prismaControl.externalPaymentRecord.deleteMany({
      where: { tenantId },
    });
    await prismaControl.paymentCharge.deleteMany({ where: { tenantId } });
    await prismaControl.publicOrderTicket.deleteMany({ where: { tenantId } });
    await prismaControl.idempotencyKey.deleteMany({ where: { tenantId } });
    await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    tenantIds.clear();
  });

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  function pixHarness(script: FakePagSeguroScript) {
    const transport = new FakePagSeguroTransport(script);
    const client = new PagSeguroClient(
      new ConfigService({ PAGSEGURO_TOKEN: FAKE_TOKEN }),
      transport,
    );
    const charges = new PaymentChargesService(prisma, client, bills);
    const webhook = new PagSeguroWebhookController(charges);
    return { transport, charges, webhook };
  }

  async function seedRequestedBill() {
    const fixture = await seedOccupiedTable(prismaControl);
    tenantIds.add(fixture.tenantId);
    const user = actor(fixture.tenantId, fixture.branchId);
    const requested = await bills.requestPayment(user, fixture.billId, {});
    expect(requested.status).toBe(BillStatus.PAYMENT_REQUESTED);
    return { ...fixture, user };
  }

  function paymentsOf(tenantId: string, billId: string) {
    return prismaControl.externalPaymentRecord.findMany({
      where: { tenantId, billId },
    });
  }

  it('webhook perdido, duplicado e concorrente: UMA alocacao por centavo', async () => {
    const fixture = await seedRequestedBill();
    const { transport, charges, webhook } = pixHarness({
      createOrder: [pagseguroGoldenReplies.orderCreated()],
      consultOrder: [pagseguroGoldenReplies.orderPaid()],
    });

    const charge = await charges.createPixCharge(fixture.user, fixture.billId, {
      amountCents: BILL_TOTAL_CENTS,
    });
    expect(charge.providerChargeId).toBe(ORDER_ID);
    expect(charge.qrText).toContain('br.gov.bcb.pix');

    // Rajada CONCORRENTE enquanto PENDING: webhook + dois polls da UI.
    const webhookBody = pagseguroWebhookPaidBody(charge.id);
    await Promise.all([
      webhook.receive(webhookBody),
      charges.refreshAndSettle(fixture.user, charge.id),
      charges.refreshAndSettle(fixture.user, charge.id),
    ]);

    // Entrega DUPLICADA depois de liquidado: curto-circuito sem re-consulta.
    const consultsBefore = transport.consultOrderCalls().length;
    await webhook.receive(pagseguroWebhookPaidBody(charge.id));
    expect(transport.consultOrderCalls().length).toBe(consultsBefore);

    const payments = await paymentsOf(fixture.tenantId, fixture.billId);
    expect(payments).toHaveLength(1);
    expect(payments[0].amountCents).toBe(BILL_TOTAL_CENTS);
    expect(payments[0].method).toBe('PIX_EXTERNAL');

    const settled = await charges.getCharge(fixture.user, charge.id);
    expect(settled.status).toBe('SETTLED');

    const bill = await bills.findOne(fixture.user, fixture.billId);
    expect(bill.paidCents).toBe(BILL_TOTAL_CENTS);
    expect(bill.status).toBe(BillStatus.PAID);
  });

  it('timeout pos-criacao: UNKNOWN reusa a MESMA intencao e chave — nunca segundo QR', async () => {
    const fixture = await seedRequestedBill();
    const { transport, charges } = pixHarness({
      createOrder: [
        { kind: 'connection-drop' },
        pagseguroGoldenReplies.orderCreated(),
      ],
    });

    await expect(
      charges.createPixCharge(fixture.user, fixture.billId, {
        amountCents: BILL_TOTAL_CENTS,
      }),
    ).rejects.toThrow('conexao cortada');

    const pendingRows = await prismaControl.paymentCharge.findMany({
      where: { tenantId: fixture.tenantId, billId: fixture.billId },
    });
    expect(pendingRows).toHaveLength(1);
    expect(pendingRows[0].status).toBe('PENDING');
    expect(pendingRows[0].providerChargeId).toBeNull();

    const retried = await charges.createPixCharge(
      fixture.user,
      fixture.billId,
      {
        amountCents: BILL_TOTAL_CENTS,
      },
    );
    expect(retried.id).toBe(pendingRows[0].id);
    expect(retried.providerChargeId).toBe(ORDER_ID);

    const providerCalls = transport.createOrderCalls();
    expect(providerCalls).toHaveLength(2);
    const keys = providerCalls.map(
      (call) => call.headers?.['x-idempotency-key'],
    );
    expect(keys[0]).toBe(pendingRows[0].id);
    expect(keys[1]).toBe(pendingRows[0].id);

    const allRows = await prismaControl.paymentCharge.findMany({
      where: { tenantId: fixture.tenantId, billId: fixture.billId },
    });
    expect(allRows).toHaveLength(1);
  });

  it('estorno amarrado ao PaymentReversal existente, idempotente de ponta a ponta', async () => {
    const fixture = await seedRequestedBill();
    const { transport, charges } = pixHarness({
      createOrder: [pagseguroGoldenReplies.orderCreated()],
      consultOrder: [pagseguroGoldenReplies.orderPaid()],
      refundCharge: [pagseguroGoldenReplies.refundAccepted()],
    });

    const charge = await charges.createPixCharge(fixture.user, fixture.billId, {
      amountCents: BILL_TOTAL_CENTS,
    });
    await charges.refreshAndSettle(fixture.user, charge.id);

    const refunded = await charges.refundSettledCharge(
      fixture.user,
      charge.id,
      { reason: 'Cliente desistiu do pedido' },
    );
    expect(refunded.replayed).toBe(false);

    const reversals = await prismaControl.paymentReversal.findMany({
      where: { tenantId: fixture.tenantId, billId: fixture.billId },
    });
    expect(reversals).toHaveLength(1);
    expect(reversals[0].kind).toBe(PaymentReversalKind.REFUND);
    expect(reversals[0].amountCents).toBe(BILL_TOTAL_CENTS);
    expect(reversals[0].providerReference).toBe(PAID_CHARGE_ID);

    const bill = await bills.findOne(fixture.user, fixture.billId);
    expect(bill.paidCents).toBe(0);

    // Replay: nem um segundo cancel no provedor, nem um segundo reversal.
    const replay = await charges.refundSettledCharge(fixture.user, charge.id, {
      reason: 'Cliente desistiu do pedido',
    });
    expect(replay.replayed).toBe(true);
    expect(transport.refundCalls()).toHaveLength(1);
    expect(
      await prismaControl.paymentReversal.count({
        where: { tenantId: fixture.tenantId, billId: fixture.billId },
      }),
    ).toBe(1);

    // Um segundo estorno com OUTRO valor e recusado (escopo do piloto).
    await expect(
      charges.refundSettledCharge(fixture.user, charge.id, {
        amountCents: 100,
        reason: 'Tentativa de segundo estorno',
      }),
    ).rejects.toThrow('outro valor');

    // Crash entre a compensacao e a limpeza do marcador: o reversal existe,
    // entao o replay termina a convergencia limpando o marcador — e sem
    // nenhum cancel adicional no provedor.
    await prismaControl.paymentCharge.update({
      where: {
        tenantId_branchId_id: {
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          id: charge.id,
        },
      },
      data: {
        settleError: `REFUND_UNSETTLED:${BILL_TOTAL_CENTS}:${PAID_CHARGE_ID}`,
      },
    });
    const cleanup = await charges.refundSettledCharge(fixture.user, charge.id, {
      reason: 'Cliente desistiu do pedido',
    });
    expect(cleanup.replayed).toBe(true);
    expect(cleanup.charge.settleError).toBeNull();
    expect(transport.refundCalls()).toHaveLength(1);
  });

  it('crash entre o cancel do provedor e a compensacao converge SEM segundo cancel', async () => {
    const fixture = await seedRequestedBill();
    const { transport, charges } = pixHarness({
      createOrder: [pagseguroGoldenReplies.orderCreated()],
      consultOrder: [pagseguroGoldenReplies.orderPaid()],
      refundCharge: [pagseguroGoldenReplies.refundAccepted()],
    });

    const charge = await charges.createPixCharge(fixture.user, fixture.billId, {
      amountCents: BILL_TOTAL_CENTS,
    });
    await charges.refreshAndSettle(fixture.user, charge.id);

    // A compensacao local falha DEPOIS de o provedor devolver o dinheiro.
    walletState.failCompensationOnce = true;
    await expect(
      charges.refundSettledCharge(fixture.user, charge.id, {
        reason: 'Cliente desistiu do pedido',
      }),
    ).rejects.toThrow('carteira indisponivel');

    const marked = await charges.getCharge(fixture.user, charge.id);
    expect(marked.settleError).toBe(
      `REFUND_UNSETTLED:${BILL_TOTAL_CENTS}:${PAID_CHARGE_ID}`,
    );
    expect(transport.refundCalls()).toHaveLength(1);
    expect(
      await prismaControl.paymentReversal.count({
        where: { tenantId: fixture.tenantId, billId: fixture.billId },
      }),
    ).toBe(0);

    // Retentativa: le o marcador, pula o provedor e refaz SO a compensacao.
    const converged = await charges.refundSettledCharge(
      fixture.user,
      charge.id,
      { reason: 'Cliente desistiu do pedido' },
    );
    expect(converged.replayed).toBe(false);
    expect(transport.refundCalls()).toHaveLength(1);
    expect(
      await prismaControl.paymentReversal.count({
        where: { tenantId: fixture.tenantId, billId: fixture.billId },
      }),
    ).toBe(1);
    const cleared = await charges.getCharge(fixture.user, charge.id);
    expect(cleared.settleError).toBeNull();
  });

  it('estorno parcial com desfecho desconhecido: retentativa com OUTRO valor e barrada e o razao so copia o comprovante', async () => {
    const fixture = await seedRequestedBill();
    // Resposta CACHEADA da x-idempotency-key no provedor: o cancel de 2000 da
    // 1a tentativa (comprovante CANCELED com refunded=2000). E o que uma
    // retentativa com a MESMA chave recebe de volta, qualquer que seja o
    // valor pedido no corpo.
    const cachedPartialCancel = pagseguroGoldenReplies.refundAccepted();
    if ('body' in cachedPartialCancel && cachedPartialCancel.body) {
      const amount = (cachedPartialCancel.body as Record<string, unknown>)
        .amount as Record<string, unknown>;
      (amount.summary as Record<string, unknown>).refunded = 2000;
    }
    const { transport, charges } = pixHarness({
      createOrder: [pagseguroGoldenReplies.orderCreated()],
      consultOrder: [pagseguroGoldenReplies.orderPaid()],
      refundCharge: [{ kind: 'connection-drop' }, cachedPartialCancel],
    });

    const charge = await charges.createPixCharge(fixture.user, fixture.billId, {
      amountCents: BILL_TOTAL_CENTS,
    });
    await charges.refreshAndSettle(fixture.user, charge.id);

    // 1a tentativa: estorno PARCIAL de 2000 alcanca o fio e a resposta se
    // perde — o provedor PODE ter cancelado 2000.
    await expect(
      charges.refundSettledCharge(fixture.user, charge.id, {
        amountCents: 2000,
        reason: 'Item devolvido',
      }),
    ).rejects.toThrow('conexao cortada');
    const marked = await charges.getCharge(fixture.user, charge.id);
    expect(marked.settleError).toBe('REFUND_ATTEMPT:2000');

    // Retentativa SEM valor (default = total 5000): barrada ANTES de qualquer
    // chamada ao provedor — o valor da 1a tentativa sobreviveu ao crash.
    const refundCallsAfterDrop = transport.refundCalls().length;
    await expect(
      charges.refundSettledCharge(fixture.user, charge.id, {
        reason: 'Cliente desistiu do pedido',
      }),
    ).rejects.toThrow('2000');
    expect(transport.refundCalls()).toHaveLength(refundCallsAfterDrop);
    expect(
      await prismaControl.paymentReversal.count({
        where: { tenantId: fixture.tenantId, billId: fixture.billId },
      }),
    ).toBe(0);

    // Retentativa com o MESMO valor: o dedupe do provedor devolve o
    // comprovante de 2000 e o razao grava EXATAMENTE o comprovante.
    const converged = await charges.refundSettledCharge(
      fixture.user,
      charge.id,
      { amountCents: 2000, reason: 'Item devolvido' },
    );
    expect(converged.replayed).toBe(false);
    const reversals = await prismaControl.paymentReversal.findMany({
      where: { tenantId: fixture.tenantId, billId: fixture.billId },
    });
    expect(reversals).toHaveLength(1);
    expect(reversals[0].amountCents).toBe(2000);
    const bill = await bills.findOne(fixture.user, fixture.billId);
    expect(bill.paidCents).toBe(BILL_TOTAL_CENTS - 2000);
    const cleared = await charges.getCharge(fixture.user, charge.id);
    expect(cleared.settleError).toBeNull();
  });

  it('estorno TOTAL com resposta perdida: retentativa converge pela consulta (charge CANCELED), sem segundo cancel', async () => {
    const fixture = await seedRequestedBill();
    const { transport, charges } = pixHarness({
      createOrder: [pagseguroGoldenReplies.orderCreated()],
      consultOrder: [
        pagseguroGoldenReplies.orderPaid(), // settle
        pagseguroGoldenReplies.orderPaid(), // consult pre-estorno (1a tentativa)
        pagseguroGoldenReplies.orderRefunded(), // retentativa: ja CANCELED
      ],
      refundCharge: [{ kind: 'connection-drop' }],
    });

    const charge = await charges.createPixCharge(fixture.user, fixture.billId, {
      amountCents: BILL_TOTAL_CENTS,
    });
    await charges.refreshAndSettle(fixture.user, charge.id);

    // O provedor processou o cancel; a resposta se perdeu.
    await expect(
      charges.refundSettledCharge(fixture.user, charge.id, {
        reason: 'Cliente desistiu do pedido',
      }),
    ).rejects.toThrow('conexao cortada');
    const marked = await charges.getCharge(fixture.user, charge.id);
    expect(marked.settleError).toBe(`REFUND_ATTEMPT:${BILL_TOTAL_CENTS}`);

    // O caso NAO e invisivel: a varredura de conciliacao lista o estorno
    // interrompido como requiresManual (charge SETTLED com marcador).
    const sweep = await charges.reconcileStuckCharges({
      scope: { tenantId: fixture.tenantId, branchId: fixture.branchId },
      now: new Date(Date.now() + 10_000),
      graceMs: 0,
    });
    expect(sweep).toMatchObject({ scanned: 1, requiresManual: 1 });

    // Antes do fix este caminho morria em 409 'nao confirma o pagamento'
    // para sempre (a charge ja esta CANCELED no provedor). Agora a consulta
    // CANCELED + summary.refunded no valor tentado E o comprovante — a
    // compensacao local roda sem um segundo cancel.
    const converged = await charges.refundSettledCharge(
      fixture.user,
      charge.id,
      { reason: 'Cliente desistiu do pedido' },
    );
    expect(converged.replayed).toBe(false);
    expect(transport.refundCalls()).toHaveLength(1);
    const reversals = await prismaControl.paymentReversal.findMany({
      where: { tenantId: fixture.tenantId, billId: fixture.billId },
    });
    expect(reversals).toHaveLength(1);
    expect(reversals[0].amountCents).toBe(BILL_TOTAL_CENTS);
    expect(reversals[0].providerReference).toBe(PAID_CHARGE_ID);
    const bill = await bills.findOne(fixture.user, fixture.billId);
    expect(bill.paidCents).toBe(0);
    const cleared = await charges.getCharge(fixture.user, charge.id);
    expect(cleared.settleError).toBeNull();
  });

  it('reconciler: PAID no provedor e pendente local converge exatamente uma vez', async () => {
    const fixture = await seedRequestedBill();
    const { charges } = pixHarness({
      createOrder: [pagseguroGoldenReplies.orderCreated()],
      consultOrder: [pagseguroGoldenReplies.orderPaid()],
    });

    // Cobranca criada e paga no provedor — e o webhook NUNCA chega.
    const charge = await charges.createPixCharge(fixture.user, fixture.billId, {
      amountCents: BILL_TOTAL_CENTS,
    });

    const scope = { tenantId: fixture.tenantId, branchId: fixture.branchId };
    const first = await charges.reconcileStuckCharges({
      scope,
      now: new Date(Date.now() + 10_000),
      graceMs: 0,
    });
    expect(first).toMatchObject({ scanned: 1, settled: 1, failed: 0 });

    const second = await charges.reconcileStuckCharges({
      scope,
      now: new Date(Date.now() + 20_000),
      graceMs: 0,
    });
    expect(second.scanned).toBe(0);

    const payments = await paymentsOf(fixture.tenantId, fixture.billId);
    expect(payments).toHaveLength(1);
    expect(payments[0].amountCents).toBe(BILL_TOTAL_CENTS);
    const settled = await charges.getCharge(fixture.user, charge.id);
    expect(settled.status).toBe('SETTLED');
  });

  it('reconciler: crash entre o PAID local e o registro tambem converge', async () => {
    const fixture = await seedRequestedBill();
    const { charges } = pixHarness({
      createOrder: [pagseguroGoldenReplies.orderCreated()],
      consultOrder: [pagseguroGoldenReplies.orderPaid()],
    });
    const charge = await charges.createPixCharge(fixture.user, fixture.billId, {
      amountCents: BILL_TOTAL_CENTS,
    });
    // Simula o crash: o processo caiu depois de marcar PAID e antes de
    // registrar o pagamento no dominio.
    await prismaControl.paymentCharge.update({
      where: {
        tenantId_branchId_id: {
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          id: charge.id,
        },
      },
      data: { status: 'PAID', paidAt: new Date() },
    });

    const summary = await charges.reconcileStuckCharges({
      scope: { tenantId: fixture.tenantId, branchId: fixture.branchId },
      now: new Date(Date.now() + 10_000),
      graceMs: 0,
    });
    expect(summary).toMatchObject({ scanned: 1, settled: 1 });
    expect(await paymentsOf(fixture.tenantId, fixture.billId)).toHaveLength(1);
  });

  it('reconciler: recusa do dominio vira requiresManual e NUNCA duplica dinheiro', async () => {
    const fixture = await seedRequestedBill();
    const { charges } = pixHarness({
      createOrder: [pagseguroGoldenReplies.orderCreated()],
      consultOrder: [pagseguroGoldenReplies.orderPaid()],
    });
    const charge = await charges.createPixCharge(fixture.user, fixture.billId, {
      amountCents: BILL_TOTAL_CENTS,
    });

    // A filial exige caixa aberto: o dominio recusa o registro do dinheiro.
    settingsState.requireOpenCashRegisterForPayments = true;
    const scope = { tenantId: fixture.tenantId, branchId: fixture.branchId };
    const refused = await charges.reconcileStuckCharges({
      scope,
      now: new Date(Date.now() + 10_000),
      graceMs: 0,
    });
    expect(refused).toMatchObject({ scanned: 1, requiresManual: 1 });
    const stuck = await charges.getCharge(fixture.user, charge.id);
    expect(stuck.status).toBe('PAID');
    expect(stuck.settleError).toBeTruthy();
    expect(await paymentsOf(fixture.tenantId, fixture.billId)).toHaveLength(0);

    // Mesmo depois de liberar o caixa, o journal de idempotencia mantem o
    // desfecho ambiguo TRANCADO: a varredura reporta (requiresManual) e vai
    // para o runbook de conciliacao — jamais reexecuta por conta propria.
    settingsState.requireOpenCashRegisterForPayments = false;
    const swept = await charges.reconcileStuckCharges({
      scope,
      now: new Date(Date.now() + 20_000),
      graceMs: 0,
    });
    expect(swept).toMatchObject({ scanned: 1, requiresManual: 1 });
    expect(await paymentsOf(fixture.tenantId, fixture.billId)).toHaveLength(0);
    const ambiguousKey = await prismaControl.idempotencyKey.findFirst({
      where: {
        tenantId: fixture.tenantId,
        scope: 'bill.register-payment',
        key: `payment-charge:${charge.id}`,
      },
    });
    expect(ambiguousKey?.status).toBe('IN_PROGRESS');
  });

  /*
   * PG1/PG2 CONTRA O BANCO DE VERDADE.
   *
   * O que so o Postgres pode provar (e por isso mora aqui e nao no spec de
   * unidade): a invariante `PaymentCharge_exactly_one_target`. Ela e um CHECK,
   * nao uma regra do servico — a diferenca importa porque a proxima rota que
   * esquecer da regra NAO vai quebrar o compilador, vai gravar errado em
   * silencio. Um mock que reimplementasse o CHECK provaria o mock.
   */
  async function seedPendingTicket(
    tenantId: string,
    branchId: string,
    totalCents = BILL_TOTAL_CENTS,
  ) {
    return prismaControl.publicOrderTicket.create({
      data: {
        tenantId,
        branchId,
        clientRequestId: randomUUID(),
        trackingTokenHash: randomUUID(),
        status: PublicOrderTicketStatus.PENDING_REVIEW,
        channel: OrderChannel.DELIVERY,
        customerName: 'Cliente do link',
        customerPhone: '11999990000',
        paymentIntent: PublicOrderPaymentIntent.PIX_ONLINE,
        itemsSnapshot: [
          { productId: randomUUID(), name: 'Rodada unica', quantity: 1 },
        ],
        subtotalCents: totalCents,
        totalCents,
        menuEtag: 'etag-fake',
        expiresAt: new Date(Date.now() + 6 * 3_600_000),
        sourceIpHash: 'hash-fake',
      },
      select: { id: true },
    });
  }

  it('invariante do BANCO: cobranca com os dois alvos (ou com nenhum) e recusada', async () => {
    const fixture = await seedRequestedBill();
    const ticket = await seedPendingTicket(fixture.tenantId, fixture.branchId);
    const { charges } = pixHarness({
      createOrder: [pagseguroGoldenReplies.orderCreated()],
    });

    const cobranca = await charges.createTicketPixCharge({
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      ticketId: ticket.id,
      amountCents: BILL_TOTAL_CENTS,
    });
    expect(cobranca.publicOrderTicketId).toBe(ticket.id);
    expect(cobranca.billId).toBeNull();

    const chave = {
      tenantId_branchId_id: {
        tenantId: fixture.tenantId,
        branchId: fixture.branchId,
        id: cobranca.id,
      },
    };

    // DOIS alvos: seria a mesma cobranca contada duas vezes no fechamento —
    // uma vez pela conta e outra pelo pedido do link.
    await expect(
      prismaControl.paymentCharge.update({
        where: chave,
        data: { billId: fixture.billId },
      }),
    ).rejects.toThrow(/PaymentCharge_exactly_one_target/);

    // NENHUM alvo: dinheiro sem dono, invisivel para os dois lados.
    await expect(
      prismaControl.paymentCharge.update({
        where: chave,
        data: { publicOrderTicketId: null },
      }),
    ).rejects.toThrow(/PaymentCharge_exactly_one_target/);

    // A troca SIMULTANEA — que e o que o aceite faz — passa.
    const migrada = await prismaControl.paymentCharge.update({
      where: chave,
      data: { billId: fixture.billId, publicOrderTicketId: null },
    });
    expect(migrada.billId).toBe(fixture.billId);
    expect(migrada.publicOrderTicketId).toBeNull();
  });

  it('PG1: ticket pago antes do aceite entra no caixa quando a conta nasce, uma unica vez', async () => {
    const fixture = await seedRequestedBill();
    const ticket = await seedPendingTicket(fixture.tenantId, fixture.branchId);
    const { charges } = pixHarness({
      createOrder: [pagseguroGoldenReplies.orderCreated()],
      consultOrder: [pagseguroGoldenReplies.orderPaid()],
    });

    const cobranca = await charges.createTicketPixCharge({
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      ticketId: ticket.id,
      amountCents: BILL_TOTAL_CENTS,
    });
    await charges.refreshAndSettle(fixture.user, cobranca.id);

    // Enquanto o pedido nao foi aceito o dinheiro NAO esta na conta de
    // ninguem: e reconhecido no jornal da cobranca e mais nada.
    const parada = await charges.getCharge(fixture.user, cobranca.id);
    expect(parada.status).toBe('PAID');
    expect(await paymentsOf(fixture.tenantId, fixture.billId)).toHaveLength(0);

    // O ACEITE migra o alvo dentro da propria transacao. Aqui reproduzimos so
    // esse efeito — o aceite completo e do spec do inbox.
    await prismaControl.paymentCharge.updateMany({
      where: {
        tenantId: fixture.tenantId,
        branchId: fixture.branchId,
        publicOrderTicketId: ticket.id,
      },
      data: { billId: fixture.billId, publicOrderTicketId: null },
    });

    // Duas vezes de proposito: o aceite e o reconciliador podem correr juntos.
    await charges.settleMigratedCharges(
      fixture.tenantId,
      fixture.branchId,
      fixture.billId,
    );
    await charges.settleMigratedCharges(
      fixture.tenantId,
      fixture.branchId,
      fixture.billId,
    );

    const payments = await paymentsOf(fixture.tenantId, fixture.billId);
    expect(payments).toHaveLength(1);
    expect(payments[0].amountCents).toBe(BILL_TOTAL_CENTS);
    expect(payments[0].method).toBe('PIX_EXTERNAL');

    const liquidada = await charges.getCharge(fixture.user, cobranca.id);
    expect(liquidada.status).toBe('SETTLED');
    expect(liquidada.billId).toBe(fixture.billId);
    expect(liquidada.publicOrderTicketId).toBeNull();

    const bill = await bills.findOne(fixture.user, fixture.billId);
    expect(bill.paidCents).toBe(BILL_TOTAL_CENTS);
    expect(bill.status).toBe(BillStatus.PAID);
  });

  it('PG2: recusar o pedido pago devolve o dinheiro sem tocar no razao — e repetir nao repete o cancel', async () => {
    const fixture = await seedRequestedBill();
    const ticket = await seedPendingTicket(fixture.tenantId, fixture.branchId);
    const { transport, charges } = pixHarness({
      createOrder: [pagseguroGoldenReplies.orderCreated()],
      consultOrder: [pagseguroGoldenReplies.orderPaid()],
      refundCharge: [pagseguroGoldenReplies.refundAccepted()],
    });

    const cobranca = await charges.createTicketPixCharge({
      tenantId: fixture.tenantId,
      branchId: fixture.branchId,
      ticketId: ticket.id,
      amountCents: BILL_TOTAL_CENTS,
    });
    await charges.refreshAndSettle(fixture.user, cobranca.id);

    const estornada = await charges.refundSettledCharge(
      fixture.user,
      cobranca.id,
      { reason: 'Loja fechada — pedido recusado' },
    );
    expect(estornada.replayed).toBe(false);
    expect(estornada.charge.status).toBe('CANCELLED');
    expect(transport.refundCalls()).toHaveLength(1);
    expect(transport.refundCalls()[0]?.headers).toMatchObject({
      'x-idempotency-key': `refund:${cobranca.id}`,
    });

    // Nao ha lancamento no razao para reverter: nunca houve pagamento numa
    // conta. Um `PaymentReversal` aqui seria estorno de algo que nao existiu.
    expect(
      await prismaControl.paymentReversal.count({
        where: { tenantId: fixture.tenantId },
      }),
    ).toBe(0);
    expect(await paymentsOf(fixture.tenantId, fixture.billId)).toHaveLength(0);

    const replay = await charges.refundSettledCharge(
      fixture.user,
      cobranca.id,
      { reason: 'Loja fechada — pedido recusado' },
    );
    expect(replay.replayed).toBe(true);
    expect(transport.refundCalls()).toHaveLength(1);
  });

  it('reconciler: sem token e no-op absoluto — nenhuma varredura, nenhuma rede', async () => {
    const fixture = await seedRequestedBill();
    const transport = new FakePagSeguroTransport({});
    const disabledClient = new PagSeguroClient(
      new ConfigService({ PAGSEGURO_TOKEN: '' }),
      transport,
    );
    const charges = new PaymentChargesService(prisma, disabledClient, bills);
    const summary = await charges.reconcileStuckCharges({
      scope: { tenantId: fixture.tenantId, branchId: fixture.branchId },
    });
    expect(summary.scanned).toBe(0);
    expect(transport.calls).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Fixture e stubs — mesmo padrao do bill-split-resume.integration.spec.ts.
// ---------------------------------------------------------------------------

async function seedOccupiedTable(prisma: PrismaService) {
  const tenantId = randomUUID();
  const branchId = randomUUID();
  const tableId = randomUUID();
  const tableSessionId = randomUUID();
  const billId = randomUUID();

  await prisma.tenant.create({
    data: {
      id: tenantId,
      name: 'Pix lifecycle tenant',
      slug: `pix-lifecycle-${randomUUID()}`,
      branches: {
        create: {
          id: branchId,
          name: 'Principal',
          slug: `pix-lifecycle-branch-${randomUUID()}`,
        },
      },
    },
  });
  await prisma.restaurantTable.create({
    data: {
      id: tableId,
      tenantId,
      branchId,
      code: `M-${randomUUID().slice(0, 8)}`,
      capacity: 4,
      status: TableStatus.OCCUPIED,
    },
  });
  await prisma.tableSession.create({
    data: {
      id: tableSessionId,
      tenantId,
      branchId,
      tableId,
      status: TableSessionStatus.OPEN,
      openedBy: 'integration-actor',
    },
  });
  await prisma.restaurantTable.update({
    where: { id: tableId },
    data: { currentSessionId: tableSessionId },
  });
  await prisma.bill.create({
    data: {
      id: billId,
      tenantId,
      branchId,
      tableSessionId,
      status: BillStatus.OPEN,
      subtotalCents: BILL_TOTAL_CENTS,
      totalCents: BILL_TOTAL_CENTS,
    },
  });
  await prisma.billItem.create({
    data: {
      tenantId,
      branchId,
      billId,
      nameSnapshot: 'Rodada unica',
      quantity: 1,
      unitPriceCents: BILL_TOTAL_CENTS,
      totalCents: BILL_TOTAL_CENTS,
    },
  });

  return { tenantId, branchId, tableId, tableSessionId, billId };
}

function billsService(
  prisma: PrismaService,
  settingsState: Record<string, unknown>,
  walletState: { failCompensationOnce: boolean },
) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  const settings = {
    ensureBranchSettings: jest
      .fn()
      .mockImplementation(() => Promise.resolve({ ...settingsState })),
  } as unknown as SettingsService;
  const stock = {
    consumeOrderItemsAtTiming: jest.fn().mockResolvedValue(undefined),
  } as unknown as StockService;
  const wallet = {
    holdWithin: jest.fn().mockResolvedValue(undefined),
    lockEntryForCompensation: jest.fn().mockImplementation(() => {
      if (walletState.failCompensationOnce) {
        walletState.failCompensationOnce = false;
        return Promise.reject(new Error('carteira indisponivel'));
      }
      return Promise.resolve(undefined);
    }),
  } as unknown as CashWalletService;

  return new BillsService(
    prisma,
    audit,
    realtime,
    settings,
    stock,
    wallet,
    NOOP_DOMAIN_EVENTS,
    new IdempotencyService(prisma),
  );
}

function actor(tenantId: string, branchId: string): JwtPayload {
  return {
    sub: 'integration-actor',
    tenantId,
    branchId,
    email: 'garcom@mawall.invalid',
    authVersion: 1,
  };
}

function databaseConfigService(databaseUrl: string): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      if (key === 'DATABASE_POOL_SIZE') return 6;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
