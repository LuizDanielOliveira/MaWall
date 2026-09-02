import { randomUUID } from 'node:crypto';
import { BadRequestException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  OrderItemStatus,
  OrderStatus,
  Prisma,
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
import { OrdersService } from '../orders/orders.service';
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
import {
  AMOUNT_MISMATCH_PREFIX,
  AMOUNT_UNREADABLE_PREFIX,
  PaymentChargesService,
} from './payment-charges.service';
import { RefundIntentService } from './refund-intent.service';
import { pixRegistryDouble } from './testing/pix-registry-double';

jest.setTimeout(90_000);

const BILL_TOTAL_CENTS = 5_000;
const ORDER_ID = 'ORDE_FAKE0001-0000-4000-8000-000000000001';
const FAKE_TOKEN = 'token-fake-local-nunca-rede';
// Janela para o contendor alcancar o lock da conta e entrar na fila FIFO do
// Postgres antes do proximo passo (mesma calibragem do spec de piso financeiro).
const QUEUE_WINDOW_MS = 600;

/**
 * PAY-PIX-PILOT-001 — provas de EXTERNAL_ADAPTER + MONEY do webhook Pix
 * contra Postgres REAL, com o provedor falso do harness (goldens versionados):
 *
 * - FAULT_INJECTION: timeout ao criar -> nunca PAID; 5xx na consulta -> o
 *   estado nao regride; assinatura invalida -> 401 e nada muda; corpo
 *   malformado -> 400 e nada muda; PAID com valor divergente -> recusado,
 *   alertado, zero centavos no razao.
 * - REPLAY_IDEMPOTENCY: o mesmo webhook PAID 5x -> 1 lancamento; a mesma
 *   criacao com a mesma chave -> 1 cobranca, 1 QR.
 * - CONCURRENCY: webhook PAID x cancelamento do pedido disputando o lock da
 *   conta (conexoes separadas) -> o webhook liquida e o cancelamento e
 *   recusado em QUALQUER serializacao (cobranca ativa trava a conta desde
 *   02/09/2026), nenhum dinheiro preso; 10 webhooks identicos em paralelo ->
 *   1 efeito.
 *
 * Fixture nao e homologacao: verde aqui prova o contrato LOCAL; o merchant
 * piloto real segue bloqueado por BLK-PIX-001.
 */
describe('Pix online — webhook PagBank contra Postgres (fail-closed, exactly-once)', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let cancelPrisma: PrismaService;
  let bills: BillsService;
  let orders: OrdersService;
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
    requireCancelReason: false,
    allowCancelSentOrderBeforePreparation: true,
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
    cancelPrisma = harness.createPrisma(config);
    await Promise.all([
      prisma.onModuleInit(),
      prismaControl.onModuleInit(),
      cancelPrisma.onModuleInit(),
    ]);
    const deps = serviceDeps(settingsState);
    bills = new BillsService(
      prisma,
      deps.audit,
      deps.realtime,
      deps.settings,
      deps.stock,
      deps.wallet,
      NOOP_DOMAIN_EVENTS,
      new IdempotencyService(prisma),
    );
    orders = new OrdersService(
      cancelPrisma,
      deps.audit,
      deps.realtime,
      deps.settings,
      deps.stock,
      NOOP_DOMAIN_EVENTS,
    );
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaControl, {
      data: {
        id: tenantId,
        name: 'Pix webhook tenant',
        slug: `pix-webhook-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prismaControl.paymentReversal.deleteMany({ where: { tenantId } });
      await prismaControl.externalPaymentRecord.deleteMany({
        where: { tenantId },
      });
      await prismaControl.outboxEvent.deleteMany({ where: { tenantId } });
      await prismaControl.refundIntent.deleteMany({ where: { tenantId } });
      await prismaControl.paymentCharge.deleteMany({ where: { tenantId } });
      await prismaControl.idempotencyKey.deleteMany({ where: { tenantId } });
      await prismaControl.order.deleteMany({ where: { tenantId } });
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
      cancelPrisma.onModuleDestroy(),
    ]);
  });

  function pixHarness(script: FakePagSeguroScript) {
    const transport = new FakePagSeguroTransport(script);
    const client = new PagSeguroClient(
      new ConfigService({
        PAGSEGURO_TOKEN: FAKE_TOKEN,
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
     * na mudanca. Passaram DESPERCEBIDAS porque a suite de integracao e
     * `workflow_dispatch`: o CI de PR nao a executa. O duble ja existia, escrito
     * junto da mudanca, e so as specs unitarias tinham sido religadas nele.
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
    const charges = new PaymentChargesService(
      prisma,
      client,
      bills,
      harness.tenantContext,
      refunds,
      registryDePix,
    );
    const controller = new PagSeguroWebhookController(
      charges,
      new PagSeguroWebhookAuthenticityPolicy(
        new ConfigService({ PAGSEGURO_TOKEN: FAKE_TOKEN }),
      ),
    );
    const warn = jest.spyOn(
      (charges as unknown as { logger: { warn: (m: string) => void } }).logger,
      'warn',
    );
    /** Entrega assinada como o PagBank assina: sha256(`${token}-${corpo cru}`). */
    const deliver = (
      body: Record<string, unknown>,
      options: { header?: string | null; rawBody?: Buffer } = {},
    ) => {
      const rawBody =
        options.rawBody ?? Buffer.from(JSON.stringify(body), 'utf8');
      const header =
        options.header === undefined
          ? pagseguroAuthenticityToken(FAKE_TOKEN, rawBody)
          : (options.header ?? undefined);
      return controller.receive({ body, rawBody }, header);
    };
    return { transport, charges, controller, deliver, warn };
  }

  async function seedRequestedBill() {
    const fixture = await seedOccupiedTable(prismaControl, tenantId);
    const user = actor(fixture.tenantId, fixture.branchId);
    const requested = await bills.requestPayment(user, fixture.billId, {});
    expect(requested.status).toBe(BillStatus.PAYMENT_REQUESTED);
    return { ...fixture, user };
  }

  function paymentsOf(billId: string) {
    return prismaControl.externalPaymentRecord.findMany({
      where: { tenantId, billId },
    });
  }

  function chargeRow(chargeId: string) {
    return prismaControl.paymentCharge.findFirstOrThrow({
      where: { tenantId, id: chargeId },
    });
  }

  // ── FAULT_INJECTION ──────────────────────────────────────────────────────

  ti(
    'FAULT_INJECTION: timeout ao criar cobranca -> intencao PENDING sem QR, nunca PAID; webhook para ela e inocuo (sem consulta)',
    async () => {
      const fixture = await seedRequestedBill();
      const { transport, charges, deliver } = pixHarness({
        createOrder: [{ kind: 'timeout' }],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      });

      await expect(
        charges.createPixCharge(fixture.user, fixture.billId, {
          amountCents: BILL_TOTAL_CENTS,
        }),
      ).rejects.toMatchObject({ code: 'INTEGRATION_HTTP_DEADLINE_EXCEEDED' });

      const rows = await prismaControl.paymentCharge.findMany({
        where: { tenantId, billId: fixture.billId },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        status: 'PENDING',
        providerChargeId: null,
        qrText: null,
        settleError: 'IntegrationAdapterError',
      });

      // Um webhook PAID forjado para essa intencao (sem QR) nao consulta nem
      // liquida: sem providerChargeId nao ha o que re-consultar.
      await expect(
        deliver(pagseguroWebhookPaidBody(rows[0].id)),
      ).resolves.toEqual({ ok: true });
      expect(transport.consultOrderCalls()).toHaveLength(0);
      expect(await chargeRow(rows[0].id)).toMatchObject({ status: 'PENDING' });
      expect(await paymentsOf(fixture.billId)).toHaveLength(0);
    },
  );

  ti(
    'FAULT_INJECTION: 5xx na consulta -> o estado nao regride (PENDING vencida nao vira EXPIRED, SETTLED nao e reconsultada)',
    async () => {
      const fixture = await seedRequestedBill();
      const { transport, charges, deliver } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [
          { status: 503 },
          { status: 500 },
          pagseguroGoldenReplies.orderPaid(),
          { status: 502 },
        ],
      });
      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS },
      );
      // Forca o vencimento: sem a resposta do provedor, "vencida" nao pode
      // virar EXPIRED — o dinheiro pode estar la dentro.
      await prismaControl.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId,
            branchId: fixture.branchId,
            id: charge.id,
          },
        },
        data: { expiresAt: new Date(Date.now() - 60_000) },
      });

      /*
       * 503 PARA O PROVEDOR, e nao `{ ok: true }`.
       *
       * Esta asserção dizia `resolves.toEqual({ ok: true })` e envelheceu: o
       * controller passou a devolver ServiceUnavailableException quando a
       * liquidacao falha, exatamente para que o PagBank REENVIE a notificacao.
       * Responder 200 sobre uma liquidacao que nao aconteceu faz o provedor
       * riscar o aviso — e o aviso e a unica coisa que sobra quando a consulta
       * esta fora do ar.
       *
       * A regra que este caso existe para provar continua sendo a mesma e
       * continua abaixo: o ESTADO nao regride. Uma cobranca vencida sem
       * resposta do provedor nao vira EXPIRED, porque o dinheiro pode estar la
       * dentro. O que mudou foi so o codigo HTTP de volta.
       */
      await expect(
        deliver(pagseguroWebhookPaidBody(charge.id)),
      ).rejects.toMatchObject({ status: 503 });
      await expect(
        charges.refreshAndSettle(fixture.user, charge.id),
      ).rejects.toMatchObject({ code: 'PAGSEGURO_CONSULT_FAILED' });
      expect(await chargeRow(charge.id)).toMatchObject({
        status: 'PENDING',
        paidAt: null,
      });
      expect(await paymentsOf(fixture.billId)).toHaveLength(0);

      // Provedor volta: PAID liquida uma vez.
      await deliver(pagseguroWebhookPaidBody(charge.id));
      expect(await chargeRow(charge.id)).toMatchObject({ status: 'SETTLED' });
      expect(await paymentsOf(fixture.billId)).toHaveLength(1);

      // Provedor cai de novo: SETTLED e curto-circuito — nem consulta, nem
      // regressao de estado.
      const consultsBefore = transport.consultOrderCalls().length;
      await deliver(pagseguroWebhookPaidBody(charge.id));
      expect(transport.consultOrderCalls()).toHaveLength(consultsBefore);
      expect(await chargeRow(charge.id)).toMatchObject({ status: 'SETTLED' });
    },
  );

  ti(
    'FAULT_INJECTION: webhook com assinatura invalida/ausente -> 401, sem consulta, sem lancamento, cobranca intacta',
    async () => {
      const fixture = await seedRequestedBill();
      const { transport, charges, deliver } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      });
      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS },
      );
      const body = pagseguroWebhookPaidBody(charge.id);

      await expect(deliver(body, { header: null })).rejects.toBeInstanceOf(
        UnauthorizedException,
      );
      await expect(
        deliver(body, { header: 'f'.repeat(64) }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      // Assinatura valida de OUTRO corpo (replay cruzado) nao serve.
      const otherRaw = Buffer.from(
        JSON.stringify(pagseguroWebhookPaidBody('outra-cobranca')),
      );
      await expect(
        deliver(body, {
          header: pagseguroAuthenticityToken(FAKE_TOKEN, otherRaw),
        }),
      ).rejects.toBeInstanceOf(UnauthorizedException);

      expect(transport.consultOrderCalls()).toHaveLength(0);
      expect(await chargeRow(charge.id)).toMatchObject({
        status: 'PENDING',
        providerChargeId: ORDER_ID,
      });
      expect(await paymentsOf(fixture.billId)).toHaveLength(0);
      const bill = await bills.findOne(fixture.user, fixture.billId);
      expect(bill.paidCents).toBe(0);
    },
  );

  ti(
    'FAULT_INJECTION: webhook malformado (assinado) -> 400 e nada muda',
    async () => {
      const fixture = await seedRequestedBill();
      const { transport, charges, controller } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      });
      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS },
      );
      for (const raw of [`"${charge.id}"`, `["${charge.id}"]`, 'null']) {
        const rawBody = Buffer.from(raw, 'utf8');
        await expect(
          controller.receive(
            { body: JSON.parse(raw), rawBody },
            pagseguroAuthenticityToken(FAKE_TOKEN, rawBody),
          ),
        ).rejects.toBeInstanceOf(BadRequestException);
      }
      expect(transport.consultOrderCalls()).toHaveLength(0);
      expect(await chargeRow(charge.id)).toMatchObject({ status: 'PENDING' });
      expect(await paymentsOf(fixture.billId)).toHaveLength(0);
    },
  );

  ti(
    'FAULT_INJECTION: provedor responde PAID com valor diferente do cobrado -> recusado (PENDING + marcador), alertado, zero centavos no razao; PAID correto depois liquida uma vez',
    async () => {
      const fixture = await seedRequestedBill();
      const wrongAmount = pagseguroGoldenReplies.orderPaid();
      const wrongCharge = (
        wrongAmount.body as {
          charges: Array<{
            amount: { value: number; summary: { paid: number } };
          }>;
        }
      ).charges[0];
      wrongCharge.amount.value = 500;
      wrongCharge.amount.summary.paid = 500;
      const { transport, charges, deliver, warn } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        // 3 respostas erradas (2 webhooks + 1 varredura do reconciliador) e
        // depois o provedor corrige.
        consultOrder: [
          wrongAmount,
          wrongAmount,
          wrongAmount,
          pagseguroGoldenReplies.orderPaid(),
        ],
      });
      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS },
      );

      await expect(
        deliver(pagseguroWebhookPaidBody(charge.id)),
      ).resolves.toEqual({ ok: true });
      const refused = await chargeRow(charge.id);
      expect(refused.status).toBe('PENDING');
      expect(refused.paidAt).toBeNull();
      expect(refused.settleError).toBe(
        `${AMOUNT_MISMATCH_PREFIX}500!=${BILL_TOTAL_CENTS}`,
      );
      expect(await paymentsOf(fixture.billId)).toHaveLength(0);
      const alerts = warn.mock.calls
        .map(
          ([message]) => JSON.parse(String(message)) as Record<string, unknown>,
        )
        .filter((entry) => entry.event === 'pix_charge_amount_mismatch');
      expect(alerts).toHaveLength(1);
      expect(alerts[0]).toMatchObject({
        expectedCents: BILL_TOTAL_CENTS,
        paidCents: 500,
      });
      expect(JSON.stringify(alerts[0])).not.toContain(charge.id);

      // Segunda divergencia identica: alerta de novo, sem gravar de novo.
      await deliver(pagseguroWebhookPaidBody(charge.id));
      expect(await chargeRow(charge.id)).toMatchObject({
        status: 'PENDING',
        settleError: `${AMOUNT_MISMATCH_PREFIX}500!=${BILL_TOTAL_CENTS}`,
      });

      // O reconciliador classifica como conciliacao manual, nao "ainda pendente".
      const summary = await charges.reconcileStuckCharges({
        scope: { tenantId, branchId: fixture.branchId },
        now: new Date(Date.now() + 10_000),
        graceMs: 0,
      });
      expect(summary).toMatchObject({
        scanned: 1,
        requiresManual: 1,
        settled: 0,
      });
      expect(alerts.length).toBeLessThanOrEqual(
        warn.mock.calls.filter((call) =>
          String(call[0]).includes('pix_charge_amount_mismatch'),
        ).length,
      );

      // Provedor corrige (PAID de 5000): liquida exatamente uma vez.
      await deliver(pagseguroWebhookPaidBody(charge.id));
      expect(await chargeRow(charge.id)).toMatchObject({
        status: 'SETTLED',
        settleError: null,
      });
      const payments = await paymentsOf(fixture.billId);
      expect(payments).toHaveLength(1);
      expect(payments[0].amountCents).toBe(BILL_TOTAL_CENTS);
      expect(transport.consultOrderCalls().length).toBeGreaterThanOrEqual(3);
    },
  );

  ti(
    'FAULT_INJECTION: provedor responde PAID SEM valor legivel -> recusado (PENDING + marcador), zero centavos no razao; quando o valor volta, liquida uma vez',
    async () => {
      // Ate 24/08 este caso liquidava com `charge.amountCents`: o razao
      // copiava o PEDIDO na unica situacao em que nao havia COMPROVANTE para
      // copiar. `paidChargeCents` le `amount.summary.paid` com `amount.value`
      // de reserva, entao apagar os dois e a unica forma honesta de produzir
      // `paidCents === null` — e o que um corpo truncado/alterado produziria.
      const fixture = await seedRequestedBill();
      const semValor = pagseguroGoldenReplies.orderPaid();
      const cobrancaSemValor = (
        semValor.body as {
          charges: Array<{ amount: Record<string, unknown> }>;
        }
      ).charges[0];
      delete cobrancaSemValor.amount.value;
      delete (cobrancaSemValor.amount as { summary?: unknown }).summary;
      const { transport, charges, deliver, warn } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        // 2 respostas ilegiveis (webhook + varredura) e depois o provedor
        // volta a informar o valor.
        consultOrder: [semValor, semValor, pagseguroGoldenReplies.orderPaid()],
      });
      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS },
      );

      await expect(
        deliver(pagseguroWebhookPaidBody(charge.id)),
      ).resolves.toEqual({ ok: true });
      const recusada = await chargeRow(charge.id);
      expect(recusada.status).toBe('PENDING');
      expect(recusada.paidAt).toBeNull();
      expect(recusada.settleError).toBe(
        `${AMOUNT_UNREADABLE_PREFIX}${BILL_TOTAL_CENTS}`,
      );
      // O razao nao recebe um centavo: nao ha comprovante para copiar.
      expect(await paymentsOf(fixture.billId)).toHaveLength(0);

      const alertas = warn.mock.calls
        .map(
          ([message]) => JSON.parse(String(message)) as Record<string, unknown>,
        )
        .filter((entry) => entry.event === 'pix_charge_amount_unreadable');
      expect(alertas).toHaveLength(1);
      expect(alertas[0]).toMatchObject({
        expectedCents: BILL_TOTAL_CENTS,
        paidCents: null,
      });
      // O log operacional nunca carrega o id real da cobranca.
      expect(JSON.stringify(alertas[0])).not.toContain(charge.id);

      // A varredura chama de conciliacao manual, nao de "ainda pendente":
      // dizer que o cliente nao pagou seria o oposto do que aconteceu.
      const resumo = await charges.reconcileStuckCharges({
        scope: { tenantId, branchId: fixture.branchId },
        now: new Date(Date.now() + 10_000),
        graceMs: 0,
      });
      expect(resumo).toMatchObject({
        scanned: 1,
        requiresManual: 1,
        settled: 0,
        stillPending: 0,
      });

      // Provedor volta a informar o valor: liquida exatamente uma vez.
      await deliver(pagseguroWebhookPaidBody(charge.id));
      expect(await chargeRow(charge.id)).toMatchObject({
        status: 'SETTLED',
        settleError: null,
      });
      const pagamentos = await paymentsOf(fixture.billId);
      expect(pagamentos).toHaveLength(1);
      expect(pagamentos[0].amountCents).toBe(BILL_TOTAL_CENTS);
      expect(transport.consultOrderCalls().length).toBeGreaterThanOrEqual(2);
    },
  );

  ti(
    'FAULT_INJECTION: provedor diz PAID duas vezes com valores diferentes -> a segunda e ignorada (sem consulta) e o razao guarda so a primeira',
    async () => {
      const fixture = await seedRequestedBill();
      const laterDifferent = pagseguroGoldenReplies.orderPaid();
      (
        laterDifferent.body as {
          charges: Array<{
            amount: { value: number; summary: { paid: number } };
          }>;
        }
      ).charges[0].amount.summary.paid = 4_000;
      const { transport, charges, deliver } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid(), laterDifferent],
      });
      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS },
      );
      await deliver(pagseguroWebhookPaidBody(charge.id));
      expect(await chargeRow(charge.id)).toMatchObject({ status: 'SETTLED' });

      const consultsBefore = transport.consultOrderCalls().length;
      await deliver(pagseguroWebhookPaidBody(charge.id));
      await charges.refreshAndSettle(fixture.user, charge.id);
      expect(transport.consultOrderCalls()).toHaveLength(consultsBefore);

      const payments = await paymentsOf(fixture.billId);
      expect(payments).toHaveLength(1);
      expect(payments[0].amountCents).toBe(BILL_TOTAL_CENTS);
      expect(await chargeRow(charge.id)).toMatchObject({ status: 'SETTLED' });
    },
  );

  // ── REPLAY_IDEMPOTENCY ───────────────────────────────────────────────────

  ti(
    'REPLAY_IDEMPOTENCY: o mesmo webhook PAID entregue 5x -> 1 lancamento no razao, 1 consulta ao provedor, conta paga uma vez',
    async () => {
      const fixture = await seedRequestedBill();
      const { transport, charges, deliver } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      });
      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS },
      );
      const body = pagseguroWebhookPaidBody(charge.id);
      for (let i = 0; i < 5; i += 1) {
        await expect(deliver(body)).resolves.toEqual({ ok: true });
      }
      expect(transport.consultOrderCalls()).toHaveLength(1);
      const payments = await paymentsOf(fixture.billId);
      expect(payments).toHaveLength(1);
      expect(payments[0]).toMatchObject({
        amountCents: BILL_TOTAL_CENTS,
        method: 'PIX_ONLINE',
      });
      expect(await chargeRow(charge.id)).toMatchObject({ status: 'SETTLED' });
      const bill = await bills.findOne(fixture.user, fixture.billId);
      expect(bill.paidCents).toBe(BILL_TOTAL_CENTS);
      expect(bill.status).toBe(BillStatus.PAID);
    },
  );

  ti(
    'REPLAY_IDEMPOTENCY: a mesma criacao de cobranca repetida 3x -> 1 cobranca, 1 QR, 1 chamada ao provedor',
    async () => {
      const fixture = await seedRequestedBill();
      const { transport, charges } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
      });
      const first = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS },
      );
      const second = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS },
      );
      const third = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS },
      );
      expect(new Set([first.id, second.id, third.id]).size).toBe(1);
      expect(transport.createOrderCalls()).toHaveLength(1);
      expect(
        transport.createOrderCalls()[0].headers?.['x-idempotency-key'],
      ).toBe(first.id);
      const rows = await prismaControl.paymentCharge.findMany({
        where: { tenantId, billId: fixture.billId },
      });
      expect(rows).toHaveLength(1);
      expect(rows[0].providerChargeId).toBe(ORDER_ID);
    },
  );

  // ── CONCURRENCY ──────────────────────────────────────────────────────────

  ti(
    'CONCURRENCY: 10 webhooks PAID identicos em paralelo -> exatamente 1 lancamento, conta paga uma vez, cobranca SETTLED',
    async () => {
      const fixture = await seedRequestedBill();
      const { charges, deliver } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      });
      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS },
      );
      const body = pagseguroWebhookPaidBody(charge.id);
      const results = await Promise.allSettled(
        Array.from({ length: 10 }, () => deliver(body)),
      );
      // O controller sempre responde 200 ao provedor: a falha interna de um
      // perdedor da corrida e engolida por settleFromWebhook, nunca virada em
      // re-entrega infinita.
      expect(results.every((r) => r.status === 'fulfilled')).toBe(true);

      const payments = await paymentsOf(fixture.billId);
      expect(payments).toHaveLength(1);
      expect(payments[0].amountCents).toBe(BILL_TOTAL_CENTS);
      // A cobranca fechou E fechou LIMPA. ATENCAO ao ler esta assercao: ela
      // NAO e a prova do carimbo — a ordem da corrida nao e controlavel aqui
      // e ela continuou verde com o conserto revertido (medido em 24/08).
      // Quem prova a invariante e o teste "CONCURRENCY: o carimbo de falha
      // NAO alcanca cobranca ja liquidada". Aqui isto vale como rede de
      // seguranca do caminho feliz, nada mais.
      expect(await chargeRow(charge.id)).toMatchObject({
        status: 'SETTLED',
        settleError: null,
      });
      const varredura = await charges.reconcileStuckCharges({
        scope: { tenantId, branchId: fixture.branchId },
        now: new Date(Date.now() + 10_000),
        graceMs: 0,
      });
      expect(varredura.requiresManual).toBe(0);
      const bill = await bills.findOne(fixture.user, fixture.billId);
      expect(bill.paidCents).toBe(BILL_TOTAL_CENTS);
      expect(bill.status).toBe(BillStatus.PAID);
      expect(bill.totalCents).toBe(BILL_TOTAL_CENTS);
    },
  );

  ti(
    'CONCURRENCY: o carimbo de falha NAO alcanca cobranca ja liquidada (a corrida real nao se reproduz; a invariante sim)',
    async () => {
      // Por que este teste existe em vez de uma corrida: o defeito so aparece
      // quando o PERDEDOR entra no catch DEPOIS de o vencedor ter gravado
      // SETTLED. Rodar dez webhooks juntos nao garante essa ordem — medido em
      // 24/08: com o conserto revertido, o teste dos dez continuou verde. Uma
      // prova que passa com o defeito presente nao e prova.
      //
      // Entao exercita-se a INVARIANTE onde ela vive: o UPDATE condicional, com
      // o Postgres de verdade decidindo se a linha casa.
      const fixture = await seedRequestedBill();
      const { charges, deliver } = pixHarness({
        createOrder: [pagseguroGoldenReplies.orderCreated()],
        consultOrder: [pagseguroGoldenReplies.orderPaid()],
      });
      const charge = await charges.createPixCharge(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS },
      );
      await deliver(pagseguroWebhookPaidBody(charge.id));
      const liquidada = await chargeRow(charge.id);
      expect(liquidada).toMatchObject({ status: 'SETTLED', settleError: null });

      const carimbar = (
        charges as unknown as {
          markSettleFailure(
            locator: { id: string; tenantId: string; branchId: string },
            failureType: string,
          ): Promise<{ status: string; settleError: string | null }>;
        }
      ).markSettleFailure.bind(charges);
      const locator = {
        id: charge.id,
        tenantId: liquidada.tenantId,
        branchId: liquidada.branchId,
      };

      // SETTLED: o carimbo nao alcanca. A cobranca fechou e continua limpa.
      const depois = await carimbar(locator, 'ConflictException');
      expect(depois).toMatchObject({ status: 'SETTLED', settleError: null });
      expect(await chargeRow(charge.id)).toMatchObject({ settleError: null });

      // A varredura confirma o efeito que interessa ao operador: nada de
      // "dinheiro exigindo humano" numa cobranca que esta certa.
      const varredura = await charges.reconcileStuckCharges({
        scope: { tenantId, branchId: fixture.branchId },
        now: new Date(Date.now() + 10_000),
        graceMs: 0,
      });
      expect(varredura.requiresManual).toBe(0);

      // E a guarda NAO e um "nunca escreve": antes de liquidar, o carimbo
      // continua sendo gravado — e ele que leva o caso para a fila.
      await prisma.paymentCharge.update({
        where: {
          tenantId_branchId_id: {
            tenantId: locator.tenantId,
            branchId: locator.branchId,
            id: locator.id,
          },
        },
        data: { status: 'PAID' },
      });
      const antes = await carimbar(locator, 'ConflictException');
      expect(antes).toMatchObject({
        status: 'PAID',
        settleError: 'ConflictException',
      });
    },
  );

  it.each([
    ['cancelamento entra na fila primeiro', 'cancel-first'],
    ['webhook entra na fila primeiro', 'webhook-first'],
  ])(
    'CONCURRENCY: webhook PAID x cancelamento do pedido disputando o lock da conta (%s) -> o webhook liquida, o cancelamento e recusado, nenhum dinheiro preso',
    (_label, order) =>
      tenantFixture.runInTenant(async () => {
        const fixture = await seedSentOrder(prismaControl, tenantId);
        const user = actor(fixture.tenantId, fixture.branchId);
        await bills.requestPayment(user, fixture.billId, {});
        const { charges, deliver } = pixHarness({
          createOrder: [pagseguroGoldenReplies.orderCreated()],
          consultOrder: [pagseguroGoldenReplies.orderPaid()],
        });
        const charge = await charges.createPixCharge(user, fixture.billId, {
          amountCents: BILL_TOTAL_CENTS,
        });

        // Holder: terceira conexao prende a linha da conta para que os DOIS
        // contendores fiquem na mesma fila do Postgres antes da disputa.
        let lockAcquired!: () => void;
        let releaseLock!: () => void;
        const acquired = new Promise<void>((r) => (lockAcquired = r));
        const released = new Promise<void>((r) => (releaseLock = r));
        const holder = prismaControl.$transaction(
          async (tx) => {
            await tx.$queryRaw(
              Prisma.sql`SELECT "id" FROM "Bill"
              WHERE "id" = ${fixture.billId}
                AND "tenantId" = ${fixture.tenantId}
                AND "branchId" = ${fixture.branchId}
              FOR UPDATE`,
            );
            lockAcquired();
            await released;
          },
          { timeout: 30_000, maxWait: 10_000 },
        );
        await acquired;

        const startCancel = () =>
          orders.cancel(user, fixture.orderId, {
            reason: 'Cliente desistiu antes do preparo',
          });
        const startWebhook = () => deliver(pagseguroWebhookPaidBody(charge.id));

        const first = order === 'cancel-first' ? startCancel() : startWebhook();
        await sleep(QUEUE_WINDOW_MS);
        const second =
          order === 'cancel-first' ? startWebhook() : startCancel();
        await sleep(QUEUE_WINDOW_MS);
        releaseLock();
        await holder;

        const [cancelResult, webhookResult] = await Promise.allSettled(
          order === 'cancel-first' ? [first, second] : [second, first],
        );
        // O webhook SEMPRE responde 200 ao provedor (a recusa do dominio fica
        // na cobranca, nao na resposta HTTP).
        expect(webhookResult.status).toBe('fulfilled');

        const [bill, dbOrder, settled, payments] = await Promise.all([
          prismaControl.bill.findUniqueOrThrow({
            where: { id: fixture.billId },
          }),
          prismaControl.order.findUniqueOrThrow({
            where: { id: fixture.orderId },
          }),
          chargeRow(charge.id),
          paymentsOf(fixture.billId),
        ]);

        // Piso financeiro: em qualquer serializacao total >= pago.
        expect(bill.totalCents).toBeGreaterThanOrEqual(bill.paidCents);

        /*
         * O CANCELAMENTO NAO VENCE MAIS — em nenhuma das duas ordens.
         *
         * Ate 02/09/2026 o ramo "cancel venceu" existia: a conta ia a zero, a
         * cobranca ficava PAID com `settleError`, e o dinheiro que o provedor
         * confirmou entrava na fila de conciliacao/estorno — um QR pago para um
         * pedido cancelado. Era o achado CACE-MONEY-04, e o teste o descrevia
         * como desfecho aceitavel.
         *
         * Agora `OrdersService.cancel` toma o lock da conta e RECUSA enquanto
         * houver cobranca PENDING/PAID nela (mesma guarda de `applyDiscount`).
         * Como a cobranca nasce PENDING antes da disputa, o cancelamento perde
         * sempre: ou ve a cobranca ainda ativa (guarda), ou ja SETTLED e cai no
         * piso `total >= pago` — a janela entre `registerPayment` commitar e a
         * marcacao SETTLED decide qual das duas mensagens, e as duas sao
         * recusas corretas.
         */
        expect(cancelResult.status).toBe('rejected');
        expect((cancelResult as PromiseRejectedResult).reason).toBeInstanceOf(
          Error,
        );
        expect(
          ((cancelResult as PromiseRejectedResult).reason as Error).message,
        ).toMatch(/cobrança online ativa|abaixo do que ja foi recebido/);

        // O webhook liquidou: conta paga, pedido vivo, cobranca SETTLED sem
        // motivo de recusa — nada para a conciliacao manual pegar.
        expect(payments).toHaveLength(1);
        expect(payments[0].amountCents).toBe(BILL_TOTAL_CENTS);
        expect(bill.paidCents).toBe(BILL_TOTAL_CENTS);
        expect(bill.totalCents).toBe(BILL_TOTAL_CENTS);
        expect(bill.status).toBe(BillStatus.PAID);
        expect(dbOrder.status).toBe(OrderStatus.SENT);
        expect(settled.status).toBe('SETTLED');
        expect(settled.settleError).toBeNull();
        const summary = await charges.reconcileStuckCharges({
          scope: { tenantId, branchId: fixture.branchId },
          now: new Date(Date.now() + 10_000),
          graceMs: 0,
        });
        expect(summary.requiresManual).toBe(0);
      }),
  );
  /*
   * PIPELINE COMPLETO CONTRA O SANDBOX REAL DO PAGBANK.
   *
   * Nao roda por padrao: so existe com PAGSEGURO_LIVE_SANDBOX=1 e um token de
   * sandbox no ambiente. Sem isso o teste nem e declarado, entao o CI — que nao
   * tem credencial — nao ve um teste pulado nem tenta rede.
   *
   * Por que precisa existir: todo o resto deste arquivo prova o contrato contra
   * um DUBLE, e foi exatamente um duble mentindo (omitindo `paidCents`) que
   * escondeu por meses a liquidacao sem comprovante achada em 24/08. O duble
   * responde o que lhe ensinamos; o provedor responde o que ele e.
   *
   * O que ele exercita, na ordem que o dinheiro percorre:
   *   emissao do QR -> pagamento -> liquidacao no razao -> estorno
   *
   * E o que `release-capabilities.ts` exige para tirar PUBLIC_PIX_ONLINE da
   * parede: "prova same-SHA do pipeline completo (emissao, settle, refund e
   * reconcile)". A conciliacao D+1 contra fonte externa continua FORA — ela
   * depende de extrato, que esta integracao nao le por API.
   */
  const TOKEN_VIVO = process.env.PAGSEGURO_TOKEN ?? '';
  const VIVO = process.env.PAGSEGURO_LIVE_SANDBOX === '1' && TOKEN_VIVO !== '';
  const BASE_SANDBOX = 'https://sandbox.api.pagseguro.com';

  /** Servicos com o cliente REAL: sem transporte injetado, fala com o provedor. */
  function harnessVivo() {
    const client = new PagSeguroClient(
      new ConfigService({
        PAGSEGURO_TOKEN: TOKEN_VIVO,
        PAGSEGURO_ENV: 'sandbox',
        PAGSEGURO_PAYER_EMAIL:
          process.env.PAGSEGURO_PAYER_EMAIL ?? 'pagador@mawall.com.br',
        PAGSEGURO_PAYER_TAX_ID:
          process.env.PAGSEGURO_PAYER_TAX_ID ?? '47001968000104',
      }),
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
     * na mudanca. Passaram DESPERCEBIDAS porque a suite de integracao e
     * `workflow_dispatch`: o CI de PR nao a executa. O duble ja existia, escrito
     * junto da mudanca, e so as specs unitarias tinham sido religadas nele.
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
    const charges = new PaymentChargesService(
      prisma,
      client,
      bills,
      harness.tenantContext,
      refunds,
      registryDePix,
    );
    return { charges, refunds, client };
  }

  /** Paga o QR pelo simulador do sandbox. Nao existe em producao. */
  async function pagarQrNoSandbox(orderId: string): Promise<void> {
    const cabecalho = {
      Authorization: `Bearer ${TOKEN_VIVO}`,
      Accept: 'application/json',
    };
    const pedido = await fetch(`${BASE_SANDBOX}/orders/${orderId}`, {
      headers: cabecalho,
    });
    const json = (await pedido.json()) as { qr_codes?: Array<{ id?: string }> };
    const qrId = json.qr_codes?.[0]?.id;
    if (!qrId) throw new Error('pedido sem qr_codes: ' + orderId);
    await fetch(`${BASE_SANDBOX}/pix/pay/${qrId}`, {
      method: 'POST',
      headers: { ...cabecalho, 'Content-Type': 'application/json' },
      body: '{}',
    });
  }

  /** O simulador leva alguns segundos ate a cobranca virar PAID. */
  async function esperarPago(
    client: PagSeguroClient,
    orderId: string,
  ): Promise<void> {
    for (let tentativa = 0; tentativa < 15; tentativa += 1) {
      const consulta = await client.consultCharge(orderId);
      if (consulta.paid) return;
      await sleep(2_000);
    }
    throw new Error('provedor nao confirmou pagamento em 30s: ' + orderId);
  }

  if (VIVO) {
    ti(
      'LIVE: pipeline completo contra o sandbox REAL — emite, paga, liquida no razao e estorna',
      async () => {
        const fixture = await seedRequestedBill();
        const { charges, client } = harnessVivo();

        // 1) EMISSAO — o QR nasce no provedor de verdade.
        const cobranca = await charges.createPixCharge(
          fixture.user,
          fixture.billId,
          { amountCents: BILL_TOTAL_CENTS },
        );
        const linha = await chargeRow(cobranca.id);
        expect(linha.status).toBe('PENDING');
        expect(String(linha.providerChargeId)).toMatch(/^ORDE_/);

        // 2) PAGAMENTO — pelo simulador, sem dinheiro real.
        await pagarQrNoSandbox(String(linha.providerChargeId));
        await esperarPago(client, String(linha.providerChargeId));

        // 3) LIQUIDACAO — pela varredura, que e a rede de seguranca quando o
        //    callback nao chega. E no sandbox ele nunca chega assinado: medido
        //    em 25/08, tres pagamentos produziram tres 401 MISSING_HEADER.
        const varredura = await charges.reconcileStuckCharges({
          scope: { tenantId, branchId: fixture.branchId },
          now: new Date(Date.now() + 120_000),
          graceMs: 0,
        });
        expect(varredura.settled).toBeGreaterThanOrEqual(1);

        const liquidada = await chargeRow(cobranca.id);
        expect(liquidada.status).toBe('SETTLED');
        expect(liquidada.settleError).toBeNull();

        // O razao recebeu o COMPROVANTE, e uma vez so.
        const pagamentos = await paymentsOf(fixture.billId);
        expect(pagamentos).toHaveLength(1);
        expect(pagamentos[0].amountCents).toBe(BILL_TOTAL_CENTS);

        const conta = await bills.findOne(fixture.user, fixture.billId);
        expect(conta.paidCents).toBe(BILL_TOTAL_CENTS);
        expect(conta.status).toBe(BillStatus.PAID);

        // 4) ESTORNO — o outro sentido do dinheiro.
        await charges.refundSettledCharge(fixture.user, cobranca.id, {
          reason: 'Prova de pipeline completo em sandbox real',
        });
        const comEstorno = await chargeRow(cobranca.id);
        expect(['SETTLED', 'REFUNDED']).toContain(String(comEstorno.status));
      },
      180_000,
    );
  }
});

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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
      slug: `pix-webhook-branch-${randomUUID()}`,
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

/** Pedido ENVIADO com item e conta — o que o cancelamento precisa zerar. */
async function seedSentOrder(prisma: PrismaService, tenantId: string) {
  const branchId = randomUUID();
  const tableId = randomUUID();
  const tableSessionId = randomUUID();
  const productId = randomUUID();
  const orderId = randomUUID();
  const orderItemId = randomUUID();
  const billId = randomUUID();
  const sentAt = new Date();

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `pix-webhook-race-branch-${randomUUID()}`,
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
  await prisma.product.create({
    data: {
      id: productId,
      tenantId,
      branchId,
      name: 'Item enviado',
      priceCents: BILL_TOTAL_CENTS,
    },
  });
  await prisma.order.create({
    data: {
      id: orderId,
      tenantId,
      branchId,
      tableSessionId,
      status: OrderStatus.SENT,
      subtotalCents: BILL_TOTAL_CENTS,
      totalCents: BILL_TOTAL_CENTS,
      sentAt,
      createdBy: 'integration-actor',
    },
  });
  await prisma.orderItem.create({
    data: {
      id: orderItemId,
      tenantId,
      branchId,
      orderId,
      productId,
      quantity: 1,
      unitPriceCents: BILL_TOTAL_CENTS,
      status: OrderItemStatus.SENT,
      sentAt,
    },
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
      orderItemId,
      nameSnapshot: 'Item enviado',
      quantity: 1,
      unitPriceCents: BILL_TOTAL_CENTS,
      totalCents: BILL_TOTAL_CENTS,
    },
  });

  return { tenantId, branchId, orderId, orderItemId, billId };
}

function serviceDeps(settingsState: Record<string, unknown>) {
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
    holdWithin: jest.fn().mockResolvedValue(undefined),
    lockEntryForCompensation: jest.fn().mockResolvedValue(undefined),
  } as unknown as CashWalletService;
  return { audit, realtime, settings, stock, wallet };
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
      if (key === 'DATABASE_POOL_SIZE') return 12;
      if (key === 'NODE_ENV') return 'test';
      return fallback;
    }),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'DATABASE_URL') return databaseUrl;
      throw new Error(`Missing test configuration ${key}`);
    }),
  } as unknown as ConfigService;
}
