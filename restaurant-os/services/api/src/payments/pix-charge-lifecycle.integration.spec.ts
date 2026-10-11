import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { ConflictException } from '@nestjs/common';
import {
  BillStatus,
  OrderChannel,
  PaymentReversalKind,
  PublicOrderPaymentIntent,
  PublicOrderTicketStatus,
  RefundIntentOutcome,
  RefundIntentStatus,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import { Client } from 'pg';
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
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import {
  FakePagSeguroTransport,
  pagseguroGoldenReplies,
  pagseguroWebhookPaidBody,
  type FakePagSeguroScript,
} from '../../test/provider-harness';
import {
  pagseguroAuthenticityToken,
  PagSeguroWebhookAuthenticityPolicy,
} from './pagseguro-webhook-authenticity';
import { PagSeguroWebhookController } from './pagseguro-webhook.controller';
import { PagSeguroClient } from './pagseguro.client';
import { PaymentChargesService } from './payment-charges.service';
import { PaymentsController } from './payments.controller';
import { RefundIntentService } from './refund-intent.service';
import { RefundPaymentVerification } from './refund-payment-verification';
import { pixRegistryDouble } from './testing/pix-registry-double';
import { PublicOrderReleaseHub } from './public-order-release.port';
import { MercadoPagoPixClient } from './mercadopago.client';
import type {
  HttpRequest,
  IntegrationHttpTransport,
} from '../integrations/contracts/integration-adapter';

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
  let tenantId: string;
  const harness = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);
  const settingsState = {
    timezone: 'America/Sao_Paulo',
    currency: 'BRL',
    locale: 'pt-BR',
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
  /*
   * A CARTEIRA DEIXOU DE SER SO UM PONTO DE FALHA — 29/08/2026.
   *
   * `holds` existe porque a liquidacao online com caixa fechado passou a MANDAR
   * dinheiro para a carteira da filial (ver o caso "caixa fechado ... CARTEIRA"
   * mais abaixo). Sem gravar a chamada, o teste so conseguiria afirmar que o
   * pagamento existe sem caixa — o que tambem seria verdade no estado ANTIGO e
   * ruim, em que o dinheiro entrava solto. O destino e a parte que importa.
   */
  const walletState = {
    failCompensationOnce: false,
    holds: [] as Array<{
      paymentId: string;
      method: string;
      amountCents: number;
      reason: string;
    }>,
  };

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
    prisma = harness.createPrisma(config);
    prismaControl = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), prismaControl.onModuleInit()]);
    bills = billsService(prisma, settingsState, walletState);
  });

  beforeEach(async () => {
    settingsState.requireOpenCashRegisterForPayments = false;
    walletState.failCompensationOnce = false;
    walletState.holds.length = 0;
    tenantId = randomUUID();
    await harness.createTenant(prismaControl, {
      data: {
        id: tenantId,
        name: 'Pix lifecycle tenant',
        slug: `pix-lifecycle-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      // FKs RESTRICT ditam a ordem: reversal -> pagamento -> cobranca -> ticket
      // -> chave. O ticket entra DEPOIS da cobranca porque
      // `PaymentCharge_publicTicket_scope_fkey` tambem e RESTRICT: o jornal do
      // dinheiro nunca some por efeito colateral de limpar o pedido.
      await prismaControl.paymentReversal.deleteMany({ where: { tenantId } });
      await prismaControl.externalPaymentRecord.deleteMany({
        where: { tenantId },
      });
      await prismaControl.outboxEvent.deleteMany({ where: { tenantId } });
      await prismaControl.refundIntent.deleteMany({ where: { tenantId } });
      await prismaControl.paymentCharge.deleteMany({ where: { tenantId } });
      await prismaControl.publicOrderTicket.deleteMany({
        where: { tenantId },
      });
      await prismaControl.idempotencyKey.deleteMany({ where: { tenantId } });
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    });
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
      new ConfigService({
        PAGSEGURO_TOKEN: FAKE_TOKEN,
        // Identidade do pagador exigida desde 18/08 (payerIdentity falha
        // nomeado sem ela); o transporte e fake, nada chega ao provedor.
        PAGSEGURO_PAYER_EMAIL: 'fixture@estabelecimento.test',
        PAGSEGURO_PAYER_TAX_ID: '00000000000000',
      }),
      transport,
    );
    /*
     * O DUBLE DO REGISTRY, e por que ele passou a ser obrigatorio aqui.
     *
     * A emissao de Pix deixou de sair de uma credencial global e passou a sair
     * do vinculo POR FILIAL. `PaymentChargesService` recusa emitir sem registry
     * (`PIX_ONLINE_NOT_CONFIGURED`), e essa recusa esta certa — foi ela que
     * fechou o buraco de treze filiais creditando a mesma conta.
     *
     * Estas specs construiam o servico com cinco argumentos e ficaram vermelhas
     * na mudanca. Passaram DESPERCEBIDAS porque a suite de integracao vivia
     * atras de `workflow_dispatch` e o CI de PR nao a executava. O duble ja
     * existia, escrito junto da mudanca, e so as specs unitarias tinham sido
     * religadas nele. Esse ponto cego foi fechado em 29/08/2026: o job
     * `full-quality` do `ci.yml` da raiz roda em todo PR, merge queue e push.
     *
     * Ele embrulha o MESMO cliente que este teste ja dirige, com o mesmo
     * transporte falso. Nenhuma asserção sobre requisicao, idempotencia,
     * callback perdido ou liquidacao por centavo muda de alvo: muda so por onde
     * o servico chega no cliente.
     */
    const registryDePix = pixRegistryDouble(client);
    const refunds = new RefundIntentService(
      prisma,
      client,
      bills,
      harness.tenantContext,
      registryDePix,
    );
    /*
     * O HUB DA RETENCAO. Em producao quem se registra nele e o storefront
     * (`PublicOrderInboxService.onModuleInit`); aqui ele fica com um assinante
     * de teste, para que o caso possa afirmar QUE a liquidacao avisa — e com
     * que ticket. Sem passa-lo, a liquidacao continuaria funcionando e o aviso
     * seria silenciosamente perdido, que e exatamente o defeito a fixar.
     */
    const releaseHub = new PublicOrderReleaseHub();
    const liberados: string[] = [];
    releaseHub.bind({
      releaseAfterPayment: async ({ tenantId, branchId, ticketId }) => {
        liberados.push(ticketId);
        await prismaControl.publicOrderTicket.updateMany({
          where: {
            tenantId,
            branchId,
            id: ticketId,
            status: PublicOrderTicketStatus.PENDING_REVIEW,
            releasedToStoreAt: null,
          },
          data: { releasedToStoreAt: new Date() },
        });
      },
    });
    const charges = new PaymentChargesService(
      prisma,
      client,
      bills,
      harness.tenantContext,
      refunds,
      registryDePix,
      undefined,
      undefined,
      releaseHub,
    );
    const controller = new PagSeguroWebhookController(
      charges,
      new PagSeguroWebhookAuthenticityPolicy(
        new ConfigService({ PAGSEGURO_TOKEN: FAKE_TOKEN }),
      ),
    );
    // Entrega ASSINADA como o PagBank assina (sha256 de token-corpo cru): o
    // controller agora e fail-closed, entao o harness assina cada entrega.
    const webhook = {
      receive(body: Record<string, unknown>) {
        const rawBody = Buffer.from(JSON.stringify(body), 'utf8');
        return controller.receive(
          { body, rawBody },
          pagseguroAuthenticityToken(FAKE_TOKEN, rawBody),
        );
      },
    };
    return { transport, charges, refunds, webhook, liberados };
  }

  async function seedRequestedBill() {
    const fixture = await seedOccupiedTable(prismaControl, tenantId);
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

  async function seedUncapturedDeadLetter() {
    const fixture = await seedRequestedBill();
    const { charges, refunds } = pixHarness({
      createOrder: [pagseguroGoldenReplies.orderCreated()],
    });
    const charge = await charges.createPixCharge(fixture.user, fixture.billId, {
      amountCents: BILL_TOTAL_CENTS,
    });
    await prismaControl.paymentCharge.updateMany({
      where: { id: charge.id, tenantId },
      data: { status: 'EXPIRED' },
    });
    const intent = await prismaControl.refundIntent.create({
      data: {
        tenantId,
        branchId: fixture.branchId,
        billId: fixture.billId,
        paymentChargeId: charge.id,
        provider: 'pagseguro',
        amountCents: BILL_TOTAL_CENTS,
        commandId: `refund:${charge.id}`,
        reason: 'Conferencia individual do provedor',
        createdBy: fixture.user.sub,
        status: 'DEAD_LETTER',
        attempts: 8,
        deadLetteredAt: new Date(),
      },
    });
    return {
      ...fixture,
      charge,
      intent,
      refunds,
      command: {
        confirmation: `CLOSE:REFUND:${intent.id}`,
        reason: 'Provedor confirmou cancelamento sem aprovacao',
        closeReason: 'SEM_CAPTURA' as const,
      },
    };
  }

  ti(
    'encerramento humano sem captura concorre sem duplicar auditoria ou outbox',
    async () => {
      const f = await seedUncapturedDeadLetter();
      const results = await Promise.allSettled([
        f.refunds.closeDeadLetter(f.user, f.intent.id, f.command),
        f.refunds.closeDeadLetter(f.user, f.intent.id, f.command),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
      expect(
        await prismaControl.auditLog.count({
          where: {
            tenantId,
            entityId: f.intent.id,
            action: 'payment.refund.dead_letter_closed',
          },
        }),
      ).toBe(1);
      expect(
        await prismaControl.outboxEvent.count({
          where: {
            tenantId,
            aggregateId: f.intent.id,
            eventType: 'payment.refund.dead_letter_closed',
          },
        }),
      ).toBe(1);
      const closed = await prismaControl.refundIntent.findFirstOrThrow({
        where: { tenantId, id: f.intent.id },
      });
      expect(closed.outcome).toBe('NOT_CAPTURED');
      expect(closed.providerReceiptDigest).toBeNull();
      expect(await paymentsOf(tenantId, f.billId)).toHaveLength(0);
      expect(
        await prismaControl.paymentReversal.count({ where: { tenantId } }),
      ).toBe(0);
    },
  );

  ti(
    'encerramento espera captura concorrente e recusa snapshot antigo',
    async () => {
      const f = await seedUncapturedDeadLetter();
      let unlock = () => {};
      let locked = () => {};
      const release = new Promise<void>((resolve) => {
        unlock = resolve;
      });
      const acquired = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const capture = prismaControl.$transaction(
        async (tx) => {
          await tx.paymentCharge.updateMany({
            where: { tenantId, id: f.charge.id },
            data: { status: 'PAID', paidAt: new Date() },
          });
          locked();
          await release;
        },
        { timeout: 15_000 },
      );
      await acquired;
      const closing = f.refunds.closeDeadLetter(f.user, f.intent.id, f.command);
      const closingResult = closing.then(
        () => null,
        (error: unknown) => error,
      );
      const observer = new Client({
        connectionString: process.env.DATABASE_URL,
      });
      try {
        await observer.connect();
        let blocked = false;
        for (let attempt = 0; attempt < 100 && !blocked; attempt += 1) {
          const result = await observer.query<{ waiting: boolean }>(`
          SELECT EXISTS (SELECT 1 FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'
              AND cardinality(pg_blocking_pids(pid)) > 0) AS waiting
        `);
          blocked = result.rows[0].waiting;
          if (!blocked) await new Promise((resolve) => setTimeout(resolve, 10));
        }
        expect(blocked).toBe(true);
      } finally {
        unlock();
        await observer.end();
        await capture;
      }
      expect(await closingResult).toBeInstanceOf(ConflictException);
      const untouched = await prismaControl.refundIntent.findFirstOrThrow({
        where: { tenantId, id: f.intent.id },
      });
      expect(untouched.status).toBe('DEAD_LETTER');
      expect(untouched.outcome).toBeNull();
      expect(
        await prismaControl.auditLog.count({
          where: { tenantId, entityId: f.intent.id },
        }),
      ).toBe(0);
      expect(
        await prismaControl.outboxEvent.count({
          where: { tenantId, aggregateId: f.intent.id },
        }),
      ).toBe(0);
    },
  );

  // Adapter MP e dominio reais; apenas HTTP e falso. Nenhuma credencial/rede
  // externa e utilizada, e o banco pertence ao runner descartavel.
  function mercadoPagoRefundHarness() {
    const calls: HttpRequest[] = [];
    const state = {
      referenceId: '',
      refunded: false,
      refundReply: { id: 456, payment_id: 123, amount: 50, status: 'approved' },
      // Botoes do PSP falso para as provas de "sem segunda devolucao"; nos
      // valores padrao o corpo e identico ao dos cenarios anteriores.
      partialRefundedReais: 0,
      refundsList: null as unknown[] | null,
    };
    const transport: IntegrationHttpTransport = {
      request: (request) => {
        calls.push(request);
        if (request.method === 'POST' && request.url.endsWith('/refunds')) {
          return Promise.resolve({
            status: 201,
            headers: {},
            body: state.refundReply,
          } as never);
        }
        if (request.method === 'POST') {
          const body = JSON.parse(String(request.body)) as {
            external_reference: string;
          };
          state.referenceId = body.external_reference;
        }
        return Promise.resolve({
          status: 200,
          headers: {},
          body: {
            id: 123,
            collector_id: 12345,
            live_mode: false,
            currency_id: 'BRL',
            external_reference: state.referenceId,
            transaction_amount: 50,
            transaction_amount_refunded: state.refunded
              ? 50
              : state.partialRefundedReais,
            status: state.refunded ? 'refunded' : 'approved',
            status_detail: 'accredited',
            ...(state.refundsList ? { refunds: state.refundsList } : {}),
            point_of_interaction: {
              transaction_data: { qr_code: 'fixture-local-only' },
            },
          },
        } as never);
      },
    };
    const provider = new MercadoPagoPixClient(
      {
        accessToken: 'TEST-fixture-local-only',
        accountRef: '12345',
        environment: 'sandbox',
        notificationUrl: 'https://example.invalid/payments',
      },
      transport,
    );
    const registry = {
      for: () => Promise.resolve(provider),
      availableFor: () => Promise.resolve(true),
    };
    const disabled = new PagSeguroClient(
      new ConfigService({ PAGSEGURO_TOKEN: '' }),
      transport,
    );
    const refunds = new RefundIntentService(
      prisma,
      disabled,
      bills,
      harness.tenantContext,
      registry,
    );
    const charges = new PaymentChargesService(
      prisma,
      disabled,
      bills,
      harness.tenantContext,
      refunds,
      registry,
    );
    return { charges, refunds, state, calls, registry, disabled };
  }

  for (const scenario of ['pending', 'wrong-payment', 'lost-reply'] as const) {
    ti(
      `MP refund ${scenario}: preserves ledger until authoritative receipt, then compensates once`,
      async () => {
        const fixture = await seedRequestedBill();
        const { charges, refunds, state, calls } = mercadoPagoRefundHarness();
        const charge = await charges.createPixCharge(
          fixture.user,
          fixture.billId,
          { amountCents: BILL_TOTAL_CENTS },
        );
        await charges.refreshAndSettle(fixture.user, charge.id);
        expect(
          (await bills.findOne(fixture.user, fixture.billId)).paidCents,
        ).toBe(BILL_TOTAL_CENTS);
        const queued = await charges.refundSettledCharge(
          fixture.user,
          charge.id,
          { reason: 'Fixture de cancelamento' },
        );
        state.refundReply = { ...state.refundReply, status: 'pending' };
        if (scenario === 'wrong-payment')
          state.refundReply = {
            ...state.refundReply,
            status: 'approved',
            payment_id: 999,
          };

        await expect(refunds.processDue(10)).resolves.toMatchObject({
          claimed: 1,
          retried: 1,
          succeeded: 0,
        });
        const retrying = await prismaControl.refundIntent.findFirstOrThrow({
          where: { tenantId, id: queued.refundIntent.id },
        });
        expect(retrying).toMatchObject({
          status: RefundIntentStatus.RETRYING,
          outcome: null,
          providerConfirmedAt: null,
        });
        expect(
          (await bills.findOne(fixture.user, fixture.billId)).paidCents,
        ).toBe(BILL_TOTAL_CENTS);
        expect(
          await prismaControl.paymentReversal.count({
            where: { tenantId, billId: fixture.billId },
          }),
        ).toBe(0);
        expect(
          await prismaControl.outboxEvent.count({
            where: {
              tenantId,
              aggregateId: retrying.id,
              eventType: 'payment.refund.completed',
            },
          }),
        ).toBe(0);

        state.refundReply = {
          id: 456,
          payment_id: 123,
          amount: 50,
          status: 'approved',
        };
        if (scenario === 'lost-reply') state.refunded = true;
        await prismaControl.refundIntent.update({
          where: { id: retrying.id },
          data: { nextAttemptAt: new Date(0) },
        });
        const results = await Promise.all([
          refunds.processDue(10),
          refunds.processDue(10),
        ]);
        expect(results.reduce((sum, result) => sum + result.succeeded, 0)).toBe(
          1,
        );
        const completed = await prismaControl.refundIntent.findFirstOrThrow({
          where: { tenantId, id: retrying.id },
        });
        expect(completed).toMatchObject({
          status: RefundIntentStatus.SUCCEEDED,
          outcome: RefundIntentOutcome.REFUNDED,
          providerRefundedCents: BILL_TOTAL_CENTS,
        });
        expect(
          (await bills.findOne(fixture.user, fixture.billId)).paidCents,
        ).toBe(0);
        expect(
          await prismaControl.paymentReversal.count({
            where: { tenantId, billId: fixture.billId },
          }),
        ).toBe(1);
        const refundCalls = calls.filter(
          (call) => call.method === 'POST' && call.url.endsWith('/refunds'),
        );
        expect(refundCalls).toHaveLength(scenario === 'lost-reply' ? 1 : 2);
        expect(
          new Set(
            refundCalls.map((call) => call.headers?.['X-Idempotency-Key']),
          ),
        ).toEqual(new Set([`refund-intent:${retrying.id}`]));
        await expect(refunds.processDue(10)).resolves.toMatchObject({
          claimed: 0,
        });
        const replay = await charges.refundSettledCharge(
          fixture.user,
          charge.id,
          { reason: 'Fixture de cancelamento' },
        );
        expect(replay.replayed).toBe(true);
        expect(
          await prismaControl.paymentReversal.count({
            where: { tenantId, billId: fixture.billId },
          }),
        ).toBe(1);
      },
    );
  }

  /*
   * SEM SEGUNDA DEVOLUCAO (09/10/2026) — o adapter MP e o dominio reais, so o
   * HTTP falso. Cada caso abaixo e um caminho pelo qual o worker mandaria uma
   * devolucao a mais, ou nunca terminaria uma devolucao ja feita.
   */
  async function settledMercadoPagoCharge() {
    const fixture = await seedRequestedBill();
    const mp = mercadoPagoRefundHarness();
    const charge = await mp.charges.createPixCharge(
      fixture.user,
      fixture.billId,
      { amountCents: BILL_TOTAL_CENTS },
    );
    await mp.charges.refreshAndSettle(fixture.user, charge.id);
    expect((await bills.findOne(fixture.user, fixture.billId)).paidCents).toBe(
      BILL_TOTAL_CENTS,
    );
    return { fixture, charge, ...mp };
  }

  function refundPosts(calls: HttpRequest[]) {
    return calls.filter(
      (call) => call.method === 'POST' && call.url.endsWith('/refunds'),
    );
  }

  async function workerUntilDeadLetter(
    refunds: RefundIntentService,
    intentId: string,
  ) {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      await prismaControl.refundIntent.update({
        where: { id: intentId },
        data: { nextAttemptAt: new Date(0) },
      });
      await refunds.processDue(10);
    }
    return prismaControl.refundIntent.findFirstOrThrow({
      where: { tenantId, id: intentId },
    });
  }

  async function forceDeadLetter(intentId: string) {
    await prismaControl.refundIntent.update({
      where: { id: intentId },
      data: {
        status: RefundIntentStatus.DEAD_LETTER,
        attempts: 8,
        deadLetteredAt: new Date(),
        lastErrorCode: 'REFUND_PROVIDER_NOT_TERMINAL',
        lockedAt: null,
        lockedBy: null,
      },
    });
  }

  ti(
    'MP refund: estorno ja lancado no caixa trava o POST — o PSP nunca devolve de novo',
    async () => {
      const { fixture, charge, charges, refunds, calls } =
        await settledMercadoPagoCharge();
      const [payment] = await paymentsOf(tenantId, fixture.billId);
      await bills.reversePayment(
        fixture.user,
        fixture.billId,
        payment.id,
        {
          kind: PaymentReversalKind.REFUND,
          amountCents: BILL_TOTAL_CENTS,
          reason: 'Devolvido em dinheiro no balcao',
          providerReference: 'balcao-dinheiro',
        },
        `manual-refund-${randomUUID()}`,
      );
      const queued = await charges.refundSettledCharge(
        fixture.user,
        charge.id,
        { reason: 'Cliente pediu o dinheiro de volta' },
      );

      await expect(refunds.processDue(10)).resolves.toMatchObject({
        claimed: 1,
        retried: 1,
        succeeded: 0,
      });
      await expect(
        prismaControl.refundIntent.findFirstOrThrow({
          where: { tenantId, id: queued.refundIntent.id },
        }),
      ).resolves.toMatchObject({
        status: RefundIntentStatus.RETRYING,
        lastErrorCode: 'REFUND_LEDGER_ALREADY_REVERSED',
      });
      const dead = await workerUntilDeadLetter(refunds, queued.refundIntent.id);
      expect(dead).toMatchObject({
        status: RefundIntentStatus.DEAD_LETTER,
        outcome: null,
        providerRefundedCents: null,
        lastErrorCode: 'REFUND_LEDGER_ALREADY_REVERSED',
      });
      expect(refundPosts(calls)).toHaveLength(0);
      expect(
        await prismaControl.paymentReversal.count({
          where: { tenantId, billId: fixture.billId },
        }),
      ).toBe(1);
    },
  );

  ti(
    'MP refund: devolucao parcial feita no painel (approved com valor devolvido) nunca recebe POST',
    async () => {
      const { fixture, charge, charges, refunds, state, calls } =
        await settledMercadoPagoCharge();
      state.partialRefundedReais = 20;
      const queued = await charges.refundSettledCharge(
        fixture.user,
        charge.id,
        { reason: 'Cliente pediu o dinheiro de volta' },
      );

      const dead = await workerUntilDeadLetter(refunds, queued.refundIntent.id);
      expect(dead).toMatchObject({
        status: RefundIntentStatus.DEAD_LETTER,
        lastErrorCode: 'REFUND_PROVIDER_REFUND_ALREADY_STARTED',
      });
      expect(refundPosts(calls)).toHaveLength(0);
      expect(
        (await bills.findOne(fixture.user, fixture.billId)).paidCents,
      ).toBe(BILL_TOTAL_CENTS);
      expect(
        await prismaControl.paymentReversal.count({
          where: { tenantId, billId: fixture.billId },
        }),
      ).toBe(0);
    },
  );

  ti(
    'MP refund: devolucao em andamento listada em refunds[] espera o PSP e conclui sem POST',
    async () => {
      const { fixture, charge, charges, refunds, state, calls } =
        await settledMercadoPagoCharge();
      state.refundsList = [{ id: 777, status: 'in_process', amount: 50 }];
      const queued = await charges.refundSettledCharge(
        fixture.user,
        charge.id,
        { reason: 'Cliente pediu o dinheiro de volta' },
      );

      await expect(refunds.processDue(10)).resolves.toMatchObject({
        claimed: 1,
        retried: 1,
      });
      await expect(
        prismaControl.refundIntent.findFirstOrThrow({
          where: { tenantId, id: queued.refundIntent.id },
        }),
      ).resolves.toMatchObject({
        status: RefundIntentStatus.RETRYING,
        lastErrorCode: 'REFUND_PROVIDER_REFUND_ALREADY_STARTED',
      });

      // O PSP termina a devolucao que ja estava em curso.
      state.refunded = true;
      await prismaControl.refundIntent.update({
        where: { id: queued.refundIntent.id },
        data: { nextAttemptAt: new Date(0) },
      });
      await expect(refunds.processDue(10)).resolves.toMatchObject({
        succeeded: 1,
      });
      await expect(
        prismaControl.refundIntent.findFirstOrThrow({
          where: { tenantId, id: queued.refundIntent.id },
        }),
      ).resolves.toMatchObject({
        status: RefundIntentStatus.SUCCEEDED,
        outcome: RefundIntentOutcome.REFUNDED,
        providerRefundedCents: BILL_TOTAL_CENTS,
      });
      expect(refundPosts(calls)).toHaveLength(0);
      expect(
        await prismaControl.paymentReversal.count({
          where: { tenantId, billId: fixture.billId },
        }),
      ).toBe(1);
    },
  );

  ti(
    'MP refund: redrive de estorno morto ja devolvido no painel concilia sem POST e compensa uma vez',
    async () => {
      const { fixture, charge, charges, refunds, state, calls } =
        await settledMercadoPagoCharge();
      const queued = await charges.refundSettledCharge(
        fixture.user,
        charge.id,
        { reason: 'Cliente pediu o dinheiro de volta' },
      );
      await forceDeadLetter(queued.refundIntent.id);
      // Dois workers enquanto esta morto: ninguem reivindica, ninguem consulta.
      const before = calls.length;
      const idle = await Promise.all([
        refunds.processDue(10),
        refunds.processDue(10),
      ]);
      expect(idle.map((result) => result.claimed)).toEqual([0, 0]);
      expect(calls.length).toBe(before);

      state.refunded = true; // devolvido a mao no painel do Mercado Pago
      await refunds.redriveDeadLetter(fixture.user, queued.refundIntent.id, {
        confirmation: `REDRIVE:REFUND:${queued.refundIntent.id}`,
        reason: 'Conferido no painel do provedor',
      });
      const results = await Promise.all([
        refunds.processDue(10),
        refunds.processDue(10),
      ]);
      expect(results.reduce((sum, result) => sum + result.succeeded, 0)).toBe(
        1,
      );
      await expect(
        prismaControl.refundIntent.findFirstOrThrow({
          where: { tenantId, id: queued.refundIntent.id },
        }),
      ).resolves.toMatchObject({
        status: RefundIntentStatus.SUCCEEDED,
        outcome: RefundIntentOutcome.REFUNDED,
      });
      expect(refundPosts(calls)).toHaveLength(0);
      expect(
        (await bills.findOne(fixture.user, fixture.billId)).paidCents,
      ).toBe(0);
      expect(
        await prismaControl.paymentReversal.count({
          where: { tenantId, billId: fixture.billId },
        }),
      ).toBe(1);
    },
  );

  ti(
    'MP refund: queda entre a compensacao e a conclusao, com reinicio do processo — um POST, uma reversao, mesma chave',
    async () => {
      const {
        fixture,
        charge,
        charges,
        refunds,
        state,
        calls,
        registry,
        disabled,
      } = await settledMercadoPagoCharge();
      const queued = await charges.refundSettledCharge(
        fixture.user,
        charge.id,
        { reason: 'Cliente pediu o dinheiro de volta' },
      );
      const lockedBy = `crash-worker-${randomUUID()}`;
      const claimed = await prismaControl.refundIntent.update({
        where: { id: queued.refundIntent.id },
        data: {
          status: RefundIntentStatus.PROCESSING,
          attempts: { increment: 1 },
          lockedAt: new Date(),
          lockedBy,
        },
      });
      const crashing = new RefundIntentService(
        crashBeforeLocalCommit(prisma),
        disabled,
        bills,
        harness.tenantContext,
        registry,
      );
      await expect(
        (
          crashing as unknown as {
            executeClaimed(claim: unknown): Promise<void>;
          }
        ).executeClaimed({ ...claimed, lockedBy }),
      ).rejects.toThrow('simulated-crash-before-local-commit');
      expect(refundPosts(calls)).toHaveLength(1);
      // A compensacao ja commitou; o intent nao.
      expect(
        await prismaControl.paymentReversal.count({
          where: { tenantId, billId: fixture.billId },
        }),
      ).toBe(1);

      // O PSP aplicou a devolucao; o processo volta depois do claim velho.
      state.refunded = true;
      await prismaControl.refundIntent.update({
        where: { id: claimed.id },
        data: { lockedAt: new Date(Date.now() - 6 * 60_000) },
      });
      await expect(refunds.processDue(10)).resolves.toMatchObject({
        claimed: 1,
        succeeded: 1,
      });
      await expect(
        prismaControl.refundIntent.findFirstOrThrow({
          where: { tenantId, id: claimed.id },
        }),
      ).resolves.toMatchObject({
        status: RefundIntentStatus.SUCCEEDED,
        outcome: RefundIntentOutcome.REFUNDED,
        providerRefundedCents: BILL_TOTAL_CENTS,
      });
      const posts = refundPosts(calls);
      expect(posts).toHaveLength(1);
      expect(posts[0]?.headers?.['X-Idempotency-Key']).toBe(
        `refund-intent:${claimed.id}`,
      );
      expect(
        await prismaControl.paymentReversal.count({
          where: { tenantId, billId: fixture.billId },
        }),
      ).toBe(1);
      expect(
        (await bills.findOne(fixture.user, fixture.billId)).paidCents,
      ).toBe(0);
    },
  );

  ti(
    'MP refund: conciliacao de estorno morto ja devolvido no PSP compensa uma vez, sem POST, e e idempotente',
    async () => {
      const { fixture, charge, charges, refunds, state, calls } =
        await settledMercadoPagoCharge();
      const queued = await charges.refundSettledCharge(
        fixture.user,
        charge.id,
        { reason: 'Cliente pediu o dinheiro de volta' },
      );
      await forceDeadLetter(queued.refundIntent.id);
      state.refunded = true;
      const input = {
        tenantId,
        branchId: fixture.branchId,
        refundIntentId: queued.refundIntent.id,
        operator: 'dono',
        reason: 'Conferido no painel: devolvido em 09/10',
        evidence: {
          classification: 'ALREADY_REFUNDED_AT_PSP' as const,
          evidenceKind: 'PAYMENT_GET' as const,
          providerChargeId: '123',
          providerRefundId: '123',
          providerStatus: 'refunded/accredited',
          refundedCents: BILL_TOTAL_CENTS,
          observedAt: new Date(),
        },
      };
      await expect(
        refunds.reconcileDeadLetterFromProvider(input),
      ).resolves.toMatchObject({
        status: RefundIntentStatus.SUCCEEDED,
        outcome: RefundIntentOutcome.REFUNDED,
        ledgerReversed: true,
      });
      await expect(
        refunds.reconcileDeadLetterFromProvider(input),
      ).rejects.toThrow('Estorno em dead-letter nao encontrado.');
      expect(refundPosts(calls)).toHaveLength(0);
      expect(
        await prismaControl.paymentReversal.count({
          where: { tenantId, billId: fixture.billId },
        }),
      ).toBe(1);
      expect(
        (await bills.findOne(fixture.user, fixture.billId)).paidCents,
      ).toBe(0);
      expect(
        await prismaControl.auditLog.count({
          where: {
            tenantId,
            entityId: queued.refundIntent.id,
            action: 'payment.refund.dead_letter_reconciled',
          },
        }),
      ).toBe(1);
      const completed = await prismaControl.refundIntent.findFirstOrThrow({
        where: { tenantId, id: queued.refundIntent.id },
      });
      expect(completed.providerReceiptDigest).toMatch(/^[0-9a-f]{64}$/);
      expect(completed.deadLetteredAt).toBeNull();
    },
  );

  ti(
    'verificacao somente leitura: PSP devolvido + intent SUCCEEDED + uma reversao = CONFIRMED_REFUNDED_ONCE',
    async () => {
      const { fixture, charge, charges, refunds, state, calls, registry } =
        await settledMercadoPagoCharge();
      await charges.refundSettledCharge(fixture.user, charge.id, {
        reason: 'Cliente pediu o dinheiro de volta',
      });
      await refunds.processDue(10);
      state.refunded = true; // o PSP passa a mostrar a devolucao feita
      const before = calls.length;
      const report = await new RefundPaymentVerification(
        prisma,
        harness.tenantContext,
        registry,
      ).verify('123');
      expect(report).toMatchObject({
        verdict: 'CONFIRMED_REFUNDED_ONCE',
        providerWrites: 0,
        databaseWrites: 0,
        local: {
          billBound: true,
          refundIntent: { status: 'SUCCEEDED', outcome: 'REFUNDED' },
          ledger: { paymentRecorded: true },
        },
      });
      expect(report.local.ledger.reversals).toHaveLength(1);
      expect(report.local.ledger.reversals[0]).toMatchObject({
        amountCents: BILL_TOTAL_CENTS,
        kind: 'REFUND',
      });
      expect(calls.slice(before).map((call) => call.method)).toEqual(['GET']);
    },
  );

  ti(
    'Pix devolvido no painel (sem RefundIntent): registrado uma vez e nenhum estorno novo e aceito',
    async () => {
      const { fixture, charge, charges, state, calls, registry } =
        await settledMercadoPagoCharge();
      state.refunded = true; // o dono devolveu no painel do Mercado Pago
      // O aviso do provedor chega pelo webhook, que reconsulta e converge.
      await charges.settleFromWebhook('123', 'mercadopago');
      const report = await new RefundPaymentVerification(
        prisma,
        harness.tenantContext,
        registry,
      ).verify('123');
      expect(report).toMatchObject({
        verdict: 'PSP_REFUNDED_RECORDED_OUTSIDE_INTENT',
        local: { chargeStatus: 'CHARGED_BACK', refundIntent: null },
      });
      expect(report.local.ledger.reversals).toHaveLength(1);
      // Ninguem consegue pedir a mesma devolucao de novo pelo MaWall.
      await expect(
        charges.refundSettledCharge(fixture.user, charge.id, {
          reason: 'Tentativa de estornar de novo',
        }),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(refundPosts(calls)).toHaveLength(0);
      expect(
        await prismaControl.refundIntent.count({ where: { tenantId } }),
      ).toBe(0);
    },
  );

  ti(
    'webhook perdido, duplicado e concorrente: UMA alocacao por centavo',
    async () => {
      const fixture = await seedRequestedBill();
      const { transport, charges, webhook } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      });

      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        {
          amountCents: BILL_TOTAL_CENTS,
        },
      );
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
      // Contra Postgres de verdade, e nao so contra o mock do servico: o
      // dinheiro do gateway grava `PIX_ONLINE` na LINHA do razao. Este e o
      // unico ponto do repositorio onde a separacao atravessa o banco, entao
      // ele tambem prova que a migracao do enum acompanhou o schema.
      expect(payments[0].method).toBe('PIX_ONLINE');

      const settled = await charges.getCharge(fixture.user, charge.id);
      expect(settled.status).toBe('SETTLED');

      const bill = await bills.findOne(fixture.user, fixture.billId);
      expect(bill.paidCents).toBe(BILL_TOTAL_CENTS);
      expect(bill.status).toBe(BillStatus.PAID);
    },
  );

  ti(
    'timeout pos-criacao: UNKNOWN reusa a MESMA intencao e chave — nunca segundo QR',
    async () => {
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
    },
  );

  /**
   * A PROVA PELA ROTA, e nao pelo servico.
   *
   * O que so este teste enxerga: o controller entrega o comando ao kernel a
   * mao, e o kernel PARTICIONA o escopo antes de gravar
   * (`branch:<filial>:<escopo>`). Foi essa divergencia entre o nome declarado e
   * o nome gravado que matou 100% dos recebimentos do garcom em producao com
   * 4200 testes verdes — todos chamando o servico, nenhum a rota.
   *
   * E prova tambem a costura que a migracao criou: o recibo fecha sobre a
   * INTENCAO, e a emissao do QR acontece depois do commit. O replay tem de
   * devolver a mesma cobranca sem pedir um segundo QR ao provedor.
   */
  ti(
    'rota da cobranca: recibo com escopo particionado, e replay sem segundo QR',
    async () => {
      const fixture = await seedRequestedBill();
      const { transport, charges } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
      });
      const kernel = new IdempotencyService(prisma);
      const controller = new PaymentsController(charges, kernel, undefined, {
        get: (key: string) =>
          ({
            NODE_ENV: 'test',
            PUBLIC_STORE_ENABLED: 'true',
            PUBLIC_STOREFRONT: 'true',
            PUBLIC_PIX_ONLINE: 'true',
          })[key],
      } as never);
      const idempotencyKey = `pix-charge-${randomUUID()}`;

      const created = await controller.create(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS },
        idempotencyKey,
      );
      expect(created.providerChargeId).toBe(ORDER_ID);
      expect(created.qrText).toContain('br.gov.bcb.pix');

      const journal = await prismaControl.idempotencyKey.findFirst({
        where: {
          tenantId: fixture.tenantId,
          scope: `branch:${fixture.branchId}:payment.pix-charge.create`,
          key: idempotencyKey,
        },
      });
      expect(journal?.status).toBe('COMPLETED');
      expect(journal?.resourceType).toBe('PaymentCharge');

      // Replay da MESMA chave: a mesma cobranca volta, e o provedor nao recebe
      // uma segunda emissao — a fase externa reencontra o QR ja gravado.
      const replay = await controller.create(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS },
        idempotencyKey,
      );
      expect(replay.id).toBe(created.id);
      expect(transport.createOrderCalls()).toHaveLength(1);

      const rows = await prismaControl.paymentCharge.findMany({
        where: { tenantId: fixture.tenantId, billId: fixture.billId },
      });
      expect(rows).toHaveLength(1);
    },
  );

  /**
   * A rota sem `Idempotency-Key` nao pode abrir comando de dinheiro. O kernel e
   * fail-closed antes de qualquer escrita: nenhuma cobranca nasce, nenhuma
   * chamada sai para o provedor.
   */
  ti('rota da cobranca recusa comando sem chave de idempotencia', async () => {
    const fixture = await seedRequestedBill();
    const { transport, charges } = pixHarness({
      createOrder: [pagseguroGoldenReplies.orderCreated()],
    });
    const controller = new PaymentsController(
      charges,
      new IdempotencyService(prisma),
      undefined,
      {
        get: (key: string) =>
          ({
            NODE_ENV: 'test',
            PUBLIC_STORE_ENABLED: 'true',
            PUBLIC_STOREFRONT: 'true',
            PUBLIC_PIX_ONLINE: 'true',
          })[key],
      } as never,
    );

    await expect(
      controller.create(fixture.user, fixture.billId, {
        amountCents: BILL_TOTAL_CENTS,
      }),
    ).rejects.toThrow();
    expect(transport.createOrderCalls()).toHaveLength(0);
    await expect(
      prismaControl.paymentCharge.count({
        where: { tenantId: fixture.tenantId },
      }),
    ).resolves.toBe(0);
  });

  ti(
    'estorno grava journal/outbox no request e converge uma vez no worker',
    async () => {
      const fixture = await seedRequestedBill();
      const { transport, charges, refunds } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [
          pagseguroGoldenReplies.orderPaid(),
          pagseguroGoldenReplies.orderPaid(),
        ],
        refundCharge: [pagseguroGoldenReplies.refundAccepted()],
      });

      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        {
          amountCents: BILL_TOTAL_CENTS,
        },
      );
      await charges.refreshAndSettle(fixture.user, charge.id);

      const queued = await charges.refundSettledCharge(
        fixture.user,
        charge.id,
        { reason: 'Cliente desistiu do pedido' },
      );
      expect(queued).toMatchObject({ queued: true, replayed: false });
      expect(transport.refundCalls()).toHaveLength(0);
      await expect(
        prismaControl.paymentReversal.count({
          where: { tenantId: fixture.tenantId, billId: fixture.billId },
        }),
      ).resolves.toBe(0);

      const requested = await prismaControl.refundIntent.findFirstOrThrow({
        where: { id: queued.refundIntent.id, tenantId: fixture.tenantId },
      });
      expect(requested.status).toBe(RefundIntentStatus.PENDING);
      await expect(
        prismaControl.outboxEvent.count({
          where: {
            tenantId: fixture.tenantId,
            aggregateType: 'RefundIntent',
            aggregateId: requested.id,
            eventType: 'payment.refund.requested',
          },
        }),
      ).resolves.toBe(1);

      await expect(refunds.processDue(10)).resolves.toEqual({
        claimed: 1,
        succeeded: 1,
        retried: 0,
        deadLettered: 0,
      });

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
      const replay = await charges.refundSettledCharge(
        fixture.user,
        charge.id,
        {
          reason: 'Cliente desistiu do pedido',
        },
      );
      expect(replay.replayed).toBe(true);
      expect(transport.refundCalls()).toHaveLength(1);
      await expect(refunds.processDue(10)).resolves.toEqual({
        claimed: 0,
        succeeded: 0,
        retried: 0,
        deadLettered: 0,
      });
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
      ).rejects.toThrow('somente estorno total');

      // O recibo autoritativo e o status final ficam persistidos no journal.
      const completed = await prismaControl.refundIntent.findFirstOrThrow({
        where: { id: requested.id, tenantId: fixture.tenantId },
      });
      expect(completed).toMatchObject({
        status: RefundIntentStatus.SUCCEEDED,
        outcome: RefundIntentOutcome.REFUNDED,
        providerRefundedCents: BILL_TOTAL_CENTS,
      });
    },
  );

  ti(
    'crash entre o cancel do provedor e a compensacao converge SEM segundo cancel',
    async () => {
      const fixture = await seedRequestedBill();
      const { transport, charges, refunds } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [
          pagseguroGoldenReplies.orderPaid(),
          pagseguroGoldenReplies.orderPaid(),
          pagseguroGoldenReplies.orderRefunded(),
        ],
        refundCharge: [pagseguroGoldenReplies.refundAccepted()],
      });

      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        {
          amountCents: BILL_TOTAL_CENTS,
        },
      );
      await charges.refreshAndSettle(fixture.user, charge.id);

      // A compensacao local falha DEPOIS de o provedor devolver o dinheiro.
      walletState.failCompensationOnce = true;
      const queued = await charges.refundSettledCharge(
        fixture.user,
        charge.id,
        { reason: 'Cliente desistiu do pedido' },
      );
      expect(transport.refundCalls()).toHaveLength(0);
      await expect(refunds.processDue(10)).resolves.toEqual({
        claimed: 1,
        succeeded: 0,
        retried: 1,
        deadLettered: 0,
      });

      const retrying = await prismaControl.refundIntent.findFirstOrThrow({
        where: { id: queued.refundIntent.id, tenantId: fixture.tenantId },
      });
      expect(retrying).toMatchObject({
        status: RefundIntentStatus.RETRYING,
        attempts: 1,
      });
      expect(transport.refundCalls()).toHaveLength(1);
      expect(
        await prismaControl.paymentReversal.count({
          where: { tenantId: fixture.tenantId, billId: fixture.billId },
        }),
      ).toBe(0);

      // A retentativa consulta o recibo CANCELED e nao cancela de novo.
      await prismaControl.refundIntent.update({
        where: {
          tenantId_branchId_id: {
            tenantId: fixture.tenantId,
            branchId: fixture.branchId,
            id: retrying.id,
          },
        },
        data: { nextAttemptAt: new Date(0) },
      });
      await expect(refunds.processDue(10)).resolves.toEqual({
        claimed: 1,
        succeeded: 1,
        retried: 0,
        deadLettered: 0,
      });
      expect(transport.refundCalls()).toHaveLength(1);
      expect(
        await prismaControl.paymentReversal.count({
          where: { tenantId: fixture.tenantId, billId: fixture.billId },
        }),
      ).toBe(1);
      const completed = await prismaControl.refundIntent.findFirstOrThrow({
        where: { id: retrying.id, tenantId: fixture.tenantId },
      });
      expect(completed).toMatchObject({
        status: RefundIntentStatus.SUCCEEDED,
        outcome: RefundIntentOutcome.REFUNDED,
        attempts: 2,
      });
    },
  );

  ti(
    'estorno parcial e recusado antes de journal ou chamada ao provedor',
    async () => {
      const fixture = await seedRequestedBill();
      const { transport, charges } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
        refundCharge: [pagseguroGoldenReplies.refundAccepted()],
      });

      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        {
          amountCents: BILL_TOTAL_CENTS,
        },
      );
      await charges.refreshAndSettle(fixture.user, charge.id);

      await expect(
        charges.refundSettledCharge(fixture.user, charge.id, {
          amountCents: 2000,
          reason: 'Item devolvido',
        }),
      ).rejects.toThrow('somente estorno total');
      expect(transport.refundCalls()).toHaveLength(0);
      await expect(
        prismaControl.refundIntent.count({
          where: { tenantId: fixture.tenantId },
        }),
      ).resolves.toBe(0);
      await expect(
        prismaControl.outboxEvent.count({
          where: {
            tenantId: fixture.tenantId,
            aggregateType: 'RefundIntent',
          },
        }),
      ).resolves.toBe(0);
    },
  );

  ti(
    'estorno TOTAL com resposta perdida: retentativa converge pela consulta (charge CANCELED), sem segundo cancel',
    async () => {
      const fixture = await seedRequestedBill();
      const { transport, charges, refunds } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [
          pagseguroGoldenReplies.orderPaid(), // settle
          pagseguroGoldenReplies.orderPaid(), // consult pre-estorno (1a tentativa)
          pagseguroGoldenReplies.orderRefunded(), // retentativa: ja CANCELED
        ],
        refundCharge: [{ kind: 'connection-drop' }],
      });

      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        {
          amountCents: BILL_TOTAL_CENTS,
        },
      );
      await charges.refreshAndSettle(fixture.user, charge.id);

      const queued = await charges.refundSettledCharge(
        fixture.user,
        charge.id,
        { reason: 'Cliente desistiu do pedido' },
      );
      await expect(refunds.processDue(10)).resolves.toEqual({
        claimed: 1,
        succeeded: 0,
        retried: 1,
        deadLettered: 0,
      });
      expect(transport.refundCalls()).toHaveLength(1);

      const retrying = await prismaControl.refundIntent.findFirstOrThrow({
        where: { id: queued.refundIntent.id, tenantId: fixture.tenantId },
      });
      expect(retrying.status).toBe(RefundIntentStatus.RETRYING);
      await prismaControl.refundIntent.update({
        where: {
          tenantId_branchId_id: {
            tenantId: fixture.tenantId,
            branchId: fixture.branchId,
            id: retrying.id,
          },
        },
        data: { nextAttemptAt: new Date(0) },
      });

      // A consulta CANCELED fornece o recibo e nao dispara segundo cancel.
      await expect(refunds.processDue(10)).resolves.toEqual({
        claimed: 1,
        succeeded: 1,
        retried: 0,
        deadLettered: 0,
      });
      expect(transport.refundCalls()).toHaveLength(1);
      const reversals = await prismaControl.paymentReversal.findMany({
        where: { tenantId: fixture.tenantId, billId: fixture.billId },
      });
      expect(reversals).toHaveLength(1);
      expect(reversals[0].amountCents).toBe(BILL_TOTAL_CENTS);
      expect(reversals[0].providerReference).toBe(PAID_CHARGE_ID);
      const bill = await bills.findOne(fixture.user, fixture.billId);
      expect(bill.paidCents).toBe(0);
      const completed = await prismaControl.refundIntent.findFirstOrThrow({
        where: { id: retrying.id, tenantId: fixture.tenantId },
      });
      expect(completed).toMatchObject({
        status: RefundIntentStatus.SUCCEEDED,
        outcome: RefundIntentOutcome.REFUNDED,
      });
    },
  );

  ti(
    'reconciler: PAID no provedor e pendente local converge exatamente uma vez',
    async () => {
      const fixture = await seedRequestedBill();
      const { charges } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      });

      // Cobranca criada e paga no provedor — e o webhook NUNCA chega.
      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        {
          amountCents: BILL_TOTAL_CENTS,
        },
      );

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
    },
  );

  ti(
    'reconciler: crash entre o PAID local e o registro tambem converge',
    async () => {
      const fixture = await seedRequestedBill();
      const { charges } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      });
      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        {
          amountCents: BILL_TOTAL_CENTS,
        },
      );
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
      expect(await paymentsOf(fixture.tenantId, fixture.billId)).toHaveLength(
        1,
      );
    },
  );

  /*
   * =====================================================================
   * ESTE CASO MUDOU DE VEREDITO EM 29/08/2026 — e a mudanca e uma MELHORA.
   * =====================================================================
   *
   * O QUE ELE AFIRMAVA ATE ONTEM. Com `requireOpenCashRegisterForPayments`
   * ligado e nenhum caixa aberto, a liquidacao de uma cobranca ONLINE ja paga
   * era RECUSADA pelo dominio: a cobranca ficava PAID com `settleError`, a
   * varredura contava `requiresManual: 1` e a conta ficava com ZERO pagamentos.
   *
   * POR QUE AQUILO ERA UM DEFEITO, e nao uma protecao. O provedor ja tinha
   * confirmado; o cliente ja tinha sido debitado. O dinheiro existia no mundo e
   * nao existia no razao — porque ninguem tinha aberto a gaveta. E cobranca
   * online liquida por VARREDURA e por webhook a qualquer hora, inclusive antes
   * da abertura e depois do fechamento do caixa, que e justamente quando o link
   * publico de delivery mais vende. A "protecao" da gaveta estava sendo aplicada
   * a um dinheiro que nunca passa pela gaveta.
   *
   * O QUE MUDOU (PR #150). `resolvePaymentDestination`
   * (`bills/payment-destination.ts`) devolve `{kind:'WALLET'}` quando ha
   * `walletReason`, ANTES de chegar ao ramo `requireOpenRegister ? BLOCKED`, e a
   * liquidacao (`payment-charges.service.ts`) passou a mandar SEMPRE um motivo
   * nomeando trilho e provedor. Sem caixa aberto o dinheiro e ACEITO e fica na
   * carteira da filial, com trava propria e entrada compensatoria no estorno.
   * Com caixa aberto nada muda — a primeira linha do resolvedor decide antes.
   *
   * A INVARIANTE DO CASO ANTIGO NAO MORREU: ela mudou de gatilho e vive no caso
   * seguinte. "Recusa do dominio vira requiresManual e nunca duplica dinheiro"
   * continua sendo verdade e continua sendo provado — o que deixou de ser uma
   * recusa foi o caixa fechado, especificamente.
   */
  ti(
    'caixa fechado NAO prende mais dinheiro online: liquida na CARTEIRA, uma vez so',
    async () => {
      const fixture = await seedRequestedBill();
      const { charges } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      });
      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        {
          amountCents: BILL_TOTAL_CENTS,
        },
      );

      // A filial exige caixa aberto e nao ha nenhum: o cenario que ate 28/08
      // engolia o pagamento.
      settingsState.requireOpenCashRegisterForPayments = true;
      const scope = { tenantId: fixture.tenantId, branchId: fixture.branchId };
      const first = await charges.reconcileStuckCharges({
        scope,
        now: new Date(Date.now() + 10_000),
        graceMs: 0,
      });
      expect(first).toMatchObject({
        scanned: 1,
        settled: 1,
        requiresManual: 0,
        failed: 0,
      });

      const settled = await charges.getCharge(fixture.user, charge.id);
      expect(settled.status).toBe('SETTLED');
      expect(settled.settleError).toBeNull();

      // O DINHEIRO NAO SUMIU: uma linha no razao, pelo valor exato, no metodo do
      // trilho — e SEM caixa, porque nao havia caixa.
      const payments = await paymentsOf(fixture.tenantId, fixture.billId);
      expect(payments).toHaveLength(1);
      expect(payments[0].amountCents).toBe(BILL_TOTAL_CENTS);
      expect(payments[0].method).toBe('PIX_ONLINE');
      expect(payments[0].cashRegisterId).toBeNull();

      // E TEM DESTINO, que e a diferenca entre "aceito" e "solto": a carteira da
      // filial recebeu o mesmo pagamento, pelo mesmo valor, com um motivo que
      // diz contra QUAL extrato conferir.
      expect(walletState.holds).toHaveLength(1);
      expect(walletState.holds[0]).toMatchObject({
        paymentId: payments[0].id,
        method: 'PIX_ONLINE',
        amountCents: BILL_TOTAL_CENTS,
      });
      expect(walletState.holds[0].reason).toContain('sem caixa aberto');

      // A conta enxerga o dinheiro: quitada, e nao presa em WAITING_PAYMENT.
      const bill = await bills.findOne(fixture.user, fixture.billId);
      expect(bill.paidCents).toBe(BILL_TOTAL_CENTS);
      expect(bill.status).toBe(BillStatus.PAID);

      // E NAO DUPLICA. Segunda varredura (agora ate com o caixa exigido de
      // volta ao normal) nao encontra nada e nao cria um segundo pagamento nem
      // uma segunda entrada de carteira.
      settingsState.requireOpenCashRegisterForPayments = false;
      const second = await charges.reconcileStuckCharges({
        scope,
        now: new Date(Date.now() + 20_000),
        graceMs: 0,
      });
      expect(second.scanned).toBe(0);
      expect(await paymentsOf(fixture.tenantId, fixture.billId)).toHaveLength(
        1,
      );
      expect(walletState.holds).toHaveLength(1);
    },
  );

  /*
   * A INVARIANTE SOBREVIVEU AO PR #150 — so trocou de gatilho (29/08/2026).
   *
   * O caixa fechado deixou de ser uma recusa (caso acima), entao a pergunta
   * honesta e: AINDA EXISTE alguma recusa do dominio na liquidacao online? Sim,
   * e ha varias em `bills.service.ts#registerPaymentInternal` — conta que nao
   * aceita mais pagamentos (CANCELLED/CLOSED/`closedAt`), entrega cancelada,
   * saldo do alvo ja zerado, pagamento acima do restante fora do dinheiro,
   * pagamento parcial desabilitado.
   *
   * ESCOLHEMOS A CONTA CANCELADA EM VOO por ser a mais real das cinco: o cliente
   * paga o QR no celular no mesmo minuto em que o salao cancela a comanda. O
   * provedor confirma, o dominio recusa, e o dinheiro existe no gateway sem ter
   * onde entrar. Esse dinheiro NAO pode ser inventado no razao nem devolvido por
   * conta propria — ele e um caso de estorno com gente decidindo, e e para isso
   * que serve `requiresManual`.
   *
   * A SEGUNDA VARREDURA e a metade que mais importa: mesmo com a conta liberada
   * de volta, o journal de idempotencia mantem o desfecho ambiguo TRANCADO. A
   * varredura reporta de novo e NAO reexecuta — porque "eu nao sei se o registro
   * chegou a acontecer" nunca pode virar "vou registrar de novo".
   */
  ti(
    'reconciler: recusa do dominio vira requiresManual e NUNCA duplica dinheiro',
    async () => {
      const fixture = await seedRequestedBill();
      const { charges } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      });
      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        {
          amountCents: BILL_TOTAL_CENTS,
        },
      );

      // A conta e cancelada enquanto o QR esta na mao do cliente. Direto no
      // banco de proposito: o ponto do teste e o que a LIQUIDACAO faz ao
      // encontrar a conta terminal, e nao como ela chegou la.
      await prismaControl.bill.updateMany({
        where: {
          id: fixture.billId,
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
        },
        data: { status: BillStatus.CANCELLED },
      });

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
      expect(await paymentsOf(fixture.tenantId, fixture.billId)).toHaveLength(
        0,
      );
      // Nem carteira: a recusa e do DOMINIO, e nao do destino. Dinheiro que o
      // dominio nao aceita nao pode aparecer guardado em lugar nenhum.
      expect(walletState.holds).toHaveLength(0);

      // Mesmo depois de a conta voltar a aceitar pagamento, o journal de
      // idempotencia mantem o desfecho ambiguo TRANCADO: a varredura reporta
      // (requiresManual) e vai para o runbook de conciliacao — jamais reexecuta
      // por conta propria.
      await prismaControl.bill.updateMany({
        where: {
          id: fixture.billId,
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
        },
        data: { status: BillStatus.PAYMENT_REQUESTED },
      });
      const swept = await charges.reconcileStuckCharges({
        scope,
        now: new Date(Date.now() + 20_000),
        graceMs: 0,
      });
      expect(swept).toMatchObject({ scanned: 1, requiresManual: 1 });
      expect(await paymentsOf(fixture.tenantId, fixture.billId)).toHaveLength(
        0,
      );
      expect(walletState.holds).toHaveLength(0);
      const ambiguousKey = await prismaControl.idempotencyKey.findFirst({
        where: {
          tenantId: fixture.tenantId,
          scope: 'bill.register-payment',
          key: `payment-charge:${charge.id}`,
        },
      });
      expect(ambiguousKey?.status).toBe('IN_PROGRESS');
    },
  );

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
    // `retido` = a filial exige pagamento antes; o pedido nao chegou a loja.
    // O padrao repete a verdade historica: ate a retencao existir, todo ticket
    // chegava a loja no instante em que era gravado.
    retido = false,
  ) {
    return prismaControl.publicOrderTicket.create({
      data: {
        releasedToStoreAt: retido ? null : new Date(),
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

  ti(
    'invariante do BANCO: cobranca com os dois alvos (ou com nenhum) e recusada',
    async () => {
      const fixture = await seedRequestedBill();
      const ticket = await seedPendingTicket(
        fixture.tenantId,
        fixture.branchId,
      );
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
    },
  );

  ti(
    'PG1: ticket pago antes do aceite entra no caixa quando a conta nasce, uma unica vez',
    async () => {
      const fixture = await seedRequestedBill();
      const ticket = await seedPendingTicket(
        fixture.tenantId,
        fixture.branchId,
      );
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
      expect(await paymentsOf(fixture.tenantId, fixture.billId)).toHaveLength(
        0,
      );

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
      expect(payments[0].method).toBe('PIX_ONLINE');

      const liquidada = await charges.getCharge(fixture.user, cobranca.id);
      expect(liquidada.status).toBe('SETTLED');
      expect(liquidada.billId).toBe(fixture.billId);
      expect(liquidada.publicOrderTicketId).toBeNull();

      const bill = await bills.findOne(fixture.user, fixture.billId);
      expect(bill.paidCents).toBe(BILL_TOTAL_CENTS);
      expect(bill.status).toBe(BillStatus.PAID);
    },
  );

  ti(
    'PAGAR PRIMEIRO: a liquidacao e o que entrega o pedido retido a loja',
    async () => {
      /*
       * O LACO INTEIRO, CONTRA O BANCO DE VERDADE.
       *
       * O ticket nasce RETIDO — fora da fila, sem aviso, sem aceite automatico
       * — porque a filial exige receber antes de produzir. Isto mede o unico
       * caminho de volta: o provedor confirma, a cobranca vira PAID, e SO
       * ENTAO o pedido existe para a loja.
       *
       * Por que aqui e nao num spec de unidade: o fio entre os dois modulos e
       * uma ligacao tardia (o hub), e uma ligacao tardia arrebentada nao quebra
       * o compilador nem o grafo do Nest. Ela quebra em producao, sem log, com
       * o cliente pagando e a comida nunca comecando.
       */
      const fixture = await seedRequestedBill();
      const ticket = await seedPendingTicket(
        fixture.tenantId,
        fixture.branchId,
        BILL_TOTAL_CENTS,
        true,
      );
      const { charges, liberados } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      });

      const antes = await prismaControl.publicOrderTicket.findFirst({
        where: { tenantId: fixture.tenantId, id: ticket.id },
        select: { releasedToStoreAt: true },
      });
      expect(antes?.releasedToStoreAt).toBeNull();

      // A cobranca nasce sobre um ticket RETIDO: reter nao e deixar de cobrar.
      // Sem QR o cliente nao tem como pagar, e sem pagar o pedido nao chega.
      const cobranca = await charges.createTicketPixCharge({
        tenantId: fixture.tenantId,
        branchId: fixture.branchId,
        ticketId: ticket.id,
        amountCents: BILL_TOTAL_CENTS,
      });
      const aindaRetido = await prismaControl.publicOrderTicket.findFirst({
        where: { tenantId: fixture.tenantId, id: ticket.id },
        select: { releasedToStoreAt: true },
      });
      expect(aindaRetido?.releasedToStoreAt).toBeNull();

      await charges.refreshAndSettle(fixture.user, cobranca.id);

      expect(liberados).toEqual([ticket.id]);
      const depois = await prismaControl.publicOrderTicket.findFirst({
        where: { tenantId: fixture.tenantId, id: ticket.id },
        select: { releasedToStoreAt: true, status: true },
      });
      expect(depois?.releasedToStoreAt).toBeInstanceOf(Date);
      // O STATUS NAO MUDA, e isso e o desenho: `status` responde "alguem da
      // loja ja decidiu?", e a resposta continua sendo nao. Quem mudou foi a
      // outra pergunta — "a loja ja recebeu?".
      expect(depois?.status).toBe(PublicOrderTicketStatus.PENDING_REVIEW);

      // E o dinheiro continua PARADO ate o aceite: liberar poe o pedido na
      // mesa do operador, nao na conta do caixa.
      const parada = await charges.getCharge(fixture.user, cobranca.id);
      expect(parada.status).toBe('PAID');
      expect(await paymentsOf(fixture.tenantId, fixture.billId)).toHaveLength(
        0,
      );
    },
  );

  ti(
    'PG2: recusar o pedido pago devolve o dinheiro sem tocar no razao — e repetir nao repete o cancel',
    async () => {
      const fixture = await seedRequestedBill();
      const ticket = await seedPendingTicket(
        fixture.tenantId,
        fixture.branchId,
      );
      const { transport, charges, refunds } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [
          pagseguroGoldenReplies.orderPaid(),
          pagseguroGoldenReplies.orderPaid(),
        ],
        refundCharge: [pagseguroGoldenReplies.refundAccepted()],
      });

      const cobranca = await charges.createTicketPixCharge({
        tenantId: fixture.tenantId,
        branchId: fixture.branchId,
        ticketId: ticket.id,
        amountCents: BILL_TOTAL_CENTS,
      });
      await charges.refreshAndSettle(fixture.user, cobranca.id);

      const queued = await charges.refundSettledCharge(
        fixture.user,
        cobranca.id,
        { reason: 'Loja fechada — pedido recusado' },
      );
      expect(queued).toMatchObject({ queued: true, replayed: false });
      expect(transport.refundCalls()).toHaveLength(0);
      await expect(refunds.processDue(10)).resolves.toEqual({
        claimed: 1,
        succeeded: 1,
        retried: 0,
        deadLettered: 0,
      });
      const estornada = await charges.getCharge(fixture.user, cobranca.id);
      expect(estornada.status).toBe('CANCELLED');
      expect(transport.refundCalls()).toHaveLength(1);
      expect(transport.refundCalls()[0]?.headers).toMatchObject({
        'x-idempotency-key': `refund-intent:${queued.refundIntent.id}`,
      });

      // Nao ha lancamento no razao para reverter: nunca houve pagamento numa
      // conta. Um `PaymentReversal` aqui seria estorno de algo que nao existiu.
      expect(
        await prismaControl.paymentReversal.count({
          where: { tenantId: fixture.tenantId },
        }),
      ).toBe(0);
      expect(await paymentsOf(fixture.tenantId, fixture.billId)).toHaveLength(
        0,
      );

      const replay = await charges.refundSettledCharge(
        fixture.user,
        cobranca.id,
        { reason: 'Loja fechada — pedido recusado' },
      );
      expect(replay.replayed).toBe(true);
      expect(transport.refundCalls()).toHaveLength(1);
      await expect(refunds.processDue(10)).resolves.toMatchObject({
        claimed: 0,
      });
    },
  );

  ti(
    'reconciler: sem token e no-op absoluto — nenhuma varredura, nenhuma rede',
    async () => {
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
    },
  );
});

// ---------------------------------------------------------------------------
// Fixture e stubs — mesmo padrao do bill-split-resume.integration.spec.ts.
// ---------------------------------------------------------------------------

async function seedOccupiedTable(prisma: PrismaService, tenantId: string) {
  const branchId = randomUUID();
  const tableId = randomUUID();
  const tableSessionId = randomUUID();
  const billId = randomUUID();

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `pix-lifecycle-branch-${randomUUID()}`,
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
  walletState: {
    failCompensationOnce: boolean;
    holds: Array<{
      paymentId: string;
      method: string;
      amountCents: number;
      reason: string;
    }>;
  },
) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  const settings = {
    ensureBranchSettings: jest
      .fn()
      .mockImplementation(() => Promise.resolve({ ...settingsState })),
    getBranchSettings: jest
      .fn()
      .mockImplementation(() => Promise.resolve({ ...settingsState })),
    getRegionalization: jest.fn((user: JwtPayload) =>
      Promise.resolve({
        tenantId: user.tenantId,
        branchId: user.branchId,
        timeZone: 'America/Sao_Paulo',
        currency: 'BRL',
        locale: 'pt-BR',
      }),
    ),
  } as unknown as SettingsService;
  const stock = {
    consumeOrderItemsAtTiming: jest.fn().mockResolvedValue(undefined),
  } as unknown as StockService;
  const wallet = {
    holdWithin: jest.fn().mockImplementation(
      (
        _tx: unknown,
        input: {
          paymentId: string;
          method: string;
          amountCents: number;
          reason: string;
        },
      ) => {
        walletState.holds.push({
          paymentId: input.paymentId,
          method: input.method,
          amountCents: input.amountCents,
          reason: input.reason,
        });
        return Promise.resolve(undefined);
      },
    ),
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

/**
 * Queda do processo DEPOIS do callback transacional e ANTES do commit: o que
 * foi escrito por fora da transacao (PSP, compensacao no razao) fica; o resto
 * volta. Mesmo desenho de `refund-delivery-cas.integration.spec.ts`.
 */
function crashBeforeLocalCommit(prisma: PrismaService): PrismaService {
  return new Proxy(prisma, {
    get(target, property): unknown {
      if (property === '$transaction') {
        return (callback: (tx: unknown) => unknown) =>
          target.$transaction(async (tx) => {
            await callback(tx);
            throw new Error('simulated-crash-before-local-commit');
          });
      }
      const value: unknown = Reflect.get(target, property, target);
      if (typeof value !== 'function') return value;
      return (...args: unknown[]): unknown =>
        Reflect.apply(value, target, args) as unknown;
    },
  });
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
