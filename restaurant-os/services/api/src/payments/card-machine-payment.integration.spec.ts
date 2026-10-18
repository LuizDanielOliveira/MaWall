import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  PaymentChargeRail,
  PaymentChargeStatus,
  PaymentMethod,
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
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import {
  ScriptedTransport,
  type ScriptEntry,
} from '../../test/provider-harness';
import {
  CardMachinePaymentsService,
  type CardMachineCandidate,
} from './card-machine-payments.service';
import { MercadoPagoCardMachineClient } from './mercadopago-card-machine.client';
import type { MercadoPagoCardMachineRegistry } from './mercadopago-card-machine.registry';
import { PaymentsController } from './payments.controller';

jest.setTimeout(90_000);

/** R$ 45,00: 4500 centavos na conta, 45 reais no corpo do Mercado Pago. */
const BILL_TOTAL_CENTS = 4_500;
const ACCOUNT_REF = '1234567890';
const PAYMENT_ID = '9876543210';
const FAKE_TOKEN = 'TEST-token-fake-local-nunca-rede';
/** `transaction_details.acquirer_reference`: vai ao comprovante, para a nota. */
const ACQUIRER_REFERENCE = '000987654321';

/**
 * O CARTAO DA POINT MINI NFC 2 contra Postgres, do toque do caixa ate o
 * comprovante no banco (decisao do dono de 15/10/2026: a maquininha e a Mini,
 * que nenhum sistema comanda).
 *
 * CONTROLLER, SERVICO E KERNEL SAO OS REAIS. O unico duble e o transporte HTTP
 * do Mercado Pago, e o registry so devolve o cliente de producao montado com ele
 * — resolver credencial (cofre, refresh) nao e o que este arquivo prova. O que
 * ele prova e a costura: a releitura no provedor FORA da transacao, o registro
 * de sempre e o comprovante DENTRO dela, e o recibo do kernel devolvendo a
 * mesma conta num replay sem tocar no provedor nem dobrar o dinheiro.
 */
describe('Point Mini (cartao na maquininha nao integrada) contra Postgres', () => {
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
    bills = billsService(prisma, settingsState);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(prismaControl, {
      data: {
        id: tenantId,
        name: 'Point Mini tenant',
        slug: `point-mini-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      // O comprovante aponta para o pagamento (RESTRICT): sai primeiro.
      await prismaControl.cardMachineReceipt.deleteMany({
        where: { tenantId },
      });
      // A cobranca integrada aponta para a conta (RESTRICT): sai antes dela.
      await prismaControl.paymentCharge.deleteMany({ where: { tenantId } });
      await prismaControl.paymentReversal.deleteMany({ where: { tenantId } });
      await prismaControl.externalPaymentRecord.deleteMany({
        where: { tenantId },
      });
      await prismaControl.outboxEvent.deleteMany({ where: { tenantId } });
      await prismaControl.idempotencyKey.deleteMany({ where: { tenantId } });
      // Configuracao da filial nao tem chave estrangeira: sai a mao.
      await prismaControl.branchSettings.deleteMany({ where: { tenantId } });
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  function miniHarness(script: {
    buscar?: ScriptEntry[];
    consultar?: ScriptEntry[];
  }) {
    // A busca vem primeiro: `/v1/payments/search` tambem contem `/v1/payments/`.
    const transport = new ScriptedTransport({
      ...(script.buscar ? { '/v1/payments/search': script.buscar } : {}),
      ...(script.consultar ? { '/v1/payments/': script.consultar } : {}),
    });
    const client = new MercadoPagoCardMachineClient(
      {
        accessToken: FAKE_TOKEN,
        accountRef: ACCOUNT_REF,
        environment: 'sandbox',
      },
      transport,
    );
    const registry = {
      for: () => Promise.resolve(client),
      availableFor: () => Promise.resolve(true),
    } as unknown as MercadoPagoCardMachineRegistry;
    const audit = {
      createWithin: jest.fn().mockResolvedValue(undefined),
    } as unknown as AuditLogService;
    const config = new ConfigService({ NODE_ENV: 'test' });
    const service = new CardMachinePaymentsService(
      prisma,
      registry,
      bills,
      audit,
      undefined,
      undefined,
      config,
    );
    const controller = new PaymentsController(
      {} as never,
      new IdempotencyService(prisma),
      undefined,
      { get: () => undefined } as never,
      undefined,
      undefined,
      service,
    );
    return { transport, controller, service, audit, config };
  }

  async function seedRequestedBill(totalCents: number = BILL_TOTAL_CENTS) {
    const fixture = await seedOccupiedTable(
      prismaControl,
      tenantId,
      totalCents,
    );
    const user = actor(fixture.tenantId, fixture.branchId);
    const requested = await bills.requestPayment(user, fixture.billId, {});
    expect(requested.status).toBe(BillStatus.PAYMENT_REQUESTED);
    return { ...fixture, user };
  }

  for (const nodeEnv of ['production', undefined, '', 'staging']) {
    ti(
      `Mini adiada em ${String(nodeEnv)}: sem busca, vinculo, rede ou dinheiro novo`,
      async () => {
        const fixture = await seedRequestedBill();
        const { transport, controller, service, config } = miniHarness({});
        jest.spyOn(config, 'get').mockReturnValue(nodeEnv);
        await expect(service.availability(fixture.user)).resolves.toEqual({
          available: false,
        });
        await expect(
          controller.cardMachineCandidates(fixture.user, fixture.billId, {
            amountCents: BILL_TOTAL_CENTS,
          }),
        ).rejects.toMatchObject({
          response: { code: 'CARD_MACHINE_INTEGRATION_DEFERRED' },
        });
        await expect(
          controller.registerCardMachinePayment(
            fixture.user,
            fixture.billId,
            {
              providerPaymentId: PAYMENT_ID,
              amountCents: BILL_TOTAL_CENTS,
            },
            `blocked-mini-${randomUUID()}`,
          ),
        ).rejects.toMatchObject({
          response: { code: 'CARD_MACHINE_INTEGRATION_DEFERRED' },
        });
        expect(transport.calls).toHaveLength(0);
        expect(
          await prismaControl.externalPaymentRecord.count({
            where: { tenantId },
          }),
        ).toBe(0);
        expect(
          await prismaControl.cardMachineReceipt.count({ where: { tenantId } }),
        ).toBe(0);
        expect(
          await prismaControl.paymentCharge.count({ where: { tenantId } }),
        ).toBe(0);
        expect(
          await prismaControl.idempotencyKey.count({
            where: {
              tenantId,
              scope: `branch:${fixture.branchId}:payment.card-machine.register`,
            },
          }),
        ).toBe(0);
        expect(
          await prismaControl.bill.findFirst({
            where: { tenantId, id: fixture.billId },
            select: { status: true, paidCents: true },
          }),
        ).toEqual({ status: BillStatus.PAYMENT_REQUESTED, paidCents: 0 });
      },
    );
  }

  for (const method of [
    PaymentMethod.CASH,
    PaymentMethod.DEBIT_MACHINE,
    PaymentMethod.CREDIT_MACHINE,
    PaymentMethod.PIX_EXTERNAL,
  ]) {
    ti(
      `maquininha adiada preserva registro manual ${method} e replay`,
      async () => {
        const fixture = await seedRequestedBill();
        const { service, config, transport } = miniHarness({});
        jest.spyOn(config, 'get').mockReturnValue('production');
        expect(await service.availability(fixture.user)).toEqual({
          available: false,
        });
        const key = `manual-deferred-${randomUUID()}`;
        const dto = { method, amountCents: BILL_TOTAL_CENTS };
        const paid = await bills.registerPayment(
          fixture.user,
          fixture.billId,
          dto,
          key,
        );
        expect(paid.status).toBe(BillStatus.PAID);
        const replay = await bills.registerPayment(
          fixture.user,
          fixture.billId,
          dto,
          key,
        );
        expect(replay.id).toBe(paid.id);
        expect(
          await prismaControl.externalPaymentRecord.findMany({
            where: { tenantId, billId: fixture.billId },
            select: { method: true, amountCents: true },
          }),
        ).toEqual([{ method, amountCents: BILL_TOTAL_CENTS }]);
        expect(
          await prismaControl.cardMachineReceipt.count({ where: { tenantId } }),
        ).toBe(0);
        expect(transport.calls).toHaveLength(0);
      },
    );
  }

  ti(
    'acha o pagamento da Mini, registra debito com comprovante e o replay nao dobra',
    async () => {
      const fixture = await seedRequestedBill();
      const { transport, controller, config } = miniHarness({
        buscar: [
          {
            status: 200,
            body: {
              results: [
                pagamento({ id: PAYMENT_ID, kind: 'debit' }),
                // Outro valor: nao e candidato.
                pagamento({ id: '1111111111', kind: 'debit', reais: 12 }),
                // Cobranca com referencia (link, Pix nosso): nao e da Mini.
                {
                  ...pagamento({ id: '2222222222', kind: 'credit' }),
                  external_reference: 'charge-abc',
                },
              ],
              paging: { total: 3 },
            },
          },
        ],
        consultar: [
          { status: 200, body: pagamento({ id: PAYMENT_ID, kind: 'debit' }) },
          // Depois do primeiro vinculo o provedor cai: o replay nao pode depender dele.
          { status: 503, body: {} },
        ],
      });

      const { candidates } = await controller.cardMachineCandidates(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS },
      );
      expect(candidates).toEqual([
        expect.objectContaining({
          providerPaymentId: PAYMENT_ID,
          cardType: 'debit',
          cardBrand: 'debmaster',
          cardLast4: '4321',
        }),
      ]);

      const idempotencyKey = `point-mini-${randomUUID()}`;
      const bill = await controller.registerCardMachinePayment(
        fixture.user,
        fixture.billId,
        { providerPaymentId: PAYMENT_ID, amountCents: BILL_TOTAL_CENTS },
        idempotencyKey,
      );
      expect(bill.status).toBe(BillStatus.PAID);

      const payments = await prismaControl.externalPaymentRecord.findMany({
        where: { tenantId: fixture.tenantId, billId: fixture.billId },
      });
      expect(payments).toHaveLength(1);
      expect(payments[0]).toMatchObject({
        method: PaymentMethod.DEBIT_MACHINE,
        amountCents: BILL_TOTAL_CENTS,
      });

      const receipts = await prismaControl.cardMachineReceipt.findMany({
        where: { tenantId: fixture.tenantId },
      });
      expect(receipts).toEqual([
        expect.objectContaining({
          paymentId: payments[0].id,
          provider: 'mercadopago',
          providerPaymentId: PAYMENT_ID,
          accountRef: ACCOUNT_REF,
          liveMode: false,
          cardType: 'debit',
          cardBrand: 'debmaster',
          cardLast4: '4321',
          authorizationCode: '654321',
          acquirerReference: ACQUIRER_REFERENCE,
          amountCents: BILL_TOTAL_CENTS,
          feeCents: 135,
          netCents: 4_365,
          linkedBy: 'integration-actor',
        }),
      ]);

      // O journal gravado e o PARTICIONADO por filial, com o escopo proprio.
      const journal = await prismaControl.idempotencyKey.findFirst({
        where: {
          tenantId: fixture.tenantId,
          scope: `branch:${fixture.branchId}:payment.card-machine.register`,
          key: idempotencyKey,
        },
      });
      expect(journal?.status).toBe('COMPLETED');
      expect(payments[0].idempotencyKeyId).toBe(journal?.id);

      // Mesmo apos o adiamento em producao: o recibo COMPLETED continua
      // valido, sem rede nem segundo pagamento/comprovante.
      jest.spyOn(config, 'get').mockReturnValue('production');
      const callsBeforeReplay = transport.calls.length;
      const replay = await controller.registerCardMachinePayment(
        fixture.user,
        fixture.billId,
        { providerPaymentId: PAYMENT_ID, amountCents: BILL_TOTAL_CENTS },
        idempotencyKey,
      );
      expect(replay.id).toBe(fixture.billId);
      expect(transport.calls).toHaveLength(callsBeforeReplay);
      expect(
        await prismaControl.externalPaymentRecord.count({
          where: { tenantId: fixture.tenantId },
        }),
      ).toBe(1);
      expect(
        await prismaControl.cardMachineReceipt.count({
          where: { tenantId: fixture.tenantId },
        }),
      ).toBe(1);
      // Nenhuma chamada ao provedor carrega chave de idempotencia: sao leituras.
      expect(
        transport.calls.every(
          (call) => !Object.hasOwn(call.headers ?? {}, 'X-Idempotency-Key'),
        ),
      ).toBe(true);
    },
  );

  ti(
    '[S75] credito entra como credito, e o mesmo pagamento nunca prova duas contas',
    async () => {
      const primeira = await seedRequestedBill();
      const segunda = await seedRequestedBill();
      const { controller } = miniHarness({
        consultar: [
          { status: 200, body: pagamento({ id: PAYMENT_ID, kind: 'credit' }) },
        ],
      });

      await controller.registerCardMachinePayment(
        primeira.user,
        primeira.billId,
        { providerPaymentId: PAYMENT_ID, amountCents: BILL_TOTAL_CENTS },
        `point-mini-${randomUUID()}`,
      );
      const [credito] = await prismaControl.externalPaymentRecord.findMany({
        where: { tenantId: primeira.tenantId, billId: primeira.billId },
      });
      expect(credito.method).toBe(PaymentMethod.CREDIT_MACHINE);

      const segundaChave = `point-mini-${randomUUID()}`;
      expect(
        await codigoDaRecusa(
          controller.registerCardMachinePayment(
            segunda.user,
            segunda.billId,
            { providerPaymentId: PAYMENT_ID, amountCents: BILL_TOTAL_CENTS },
            segundaChave,
          ),
        ),
      ).toBe('CARD_MACHINE_PAYMENT_ALREADY_LINKED');
      // A recusa acontece antes do journal: nada de pagamento, nada de chave.
      expect(
        await prismaControl.externalPaymentRecord.count({
          where: { tenantId: segunda.tenantId, billId: segunda.billId },
        }),
      ).toBe(0);
      expect(
        await prismaControl.idempotencyKey.count({
          where: { tenantId: segunda.tenantId, key: segundaChave },
        }),
      ).toBe(0);
    },
  );

  ti(
    'valor diferente, outra conta ou pagamento nao aprovado nao registram nada',
    async () => {
      const fixture = await seedRequestedBill();
      const casos: Array<[Record<string, unknown>, string]> = [
        [
          pagamento({ id: PAYMENT_ID, kind: 'debit', reais: 44 }),
          'CARD_MACHINE_PAYMENT_AMOUNT_MISMATCH',
        ],
        [
          {
            ...pagamento({ id: PAYMENT_ID, kind: 'debit' }),
            collector_id: 555,
          },
          'CARD_MACHINE_PAYMENT_OTHER_ACCOUNT',
        ],
        [
          {
            ...pagamento({ id: PAYMENT_ID, kind: 'debit' }),
            status: 'in_process',
            status_detail: 'pending_review_manual',
          },
          'CARD_MACHINE_PAYMENT_NOT_APPROVED',
        ],
      ];
      for (const [corpo, code] of casos) {
        const { controller } = miniHarness({
          consultar: [{ status: 200, body: corpo }],
        });
        const key = `point-mini-${randomUUID()}`;
        expect(
          await codigoDaRecusa(
            controller.registerCardMachinePayment(
              fixture.user,
              fixture.billId,
              { providerPaymentId: PAYMENT_ID, amountCents: BILL_TOTAL_CENTS },
              key,
            ),
          ),
        ).toBe(code);
        expect(
          await prismaControl.idempotencyKey.count({
            where: { tenantId: fixture.tenantId, key },
          }),
        ).toBe(0);
      }
      expect(
        await prismaControl.externalPaymentRecord.count({
          where: { tenantId: fixture.tenantId },
        }),
      ).toBe(0);
    },
  );

  ti(
    '[S71] busca ancorada no since: so o cartao depois de armedAt - 60 s vira candidato, e um toque registra com comprovante',
    async () => {
      const fixture = await seedRequestedBill();
      const now = new Date();
      const antes = (segundos: number) =>
        new Date(now.getTime() - segundos * 1_000);
      // A tela armou ha 20 s e pede desde 1 min antes disso (armedAt - 60 s).
      const armedAt = antes(20);
      const since = new Date(armedAt.getTime() - 60_000);
      const destaMesa = antes(10);
      // O mesmo valor, cobrado na mesa anterior entre armedAt - 120 s e
      // armedAt - 60 s: colado na borda, e ainda assim fora.
      const naBorda = new Date(armedAt.getTime() - 90_000);
      // E outro, bem antes de a tela armar.
      const daMesaAnterior = antes(9 * 60);
      const BORDA_ID = '2323232323';
      const ANTERIOR_ID = '3333333333';
      const { transport, controller, service } = miniHarness({
        buscar: [
          {
            status: 200,
            body: {
              results: [
                pagamento({
                  id: PAYMENT_ID,
                  kind: 'debit',
                  approvedAt: destaMesa,
                }),
                pagamento({
                  id: BORDA_ID,
                  kind: 'debit',
                  approvedAt: naBorda,
                }),
                pagamento({
                  id: ANTERIOR_ID,
                  kind: 'debit',
                  approvedAt: daMesaAnterior,
                }),
              ],
            },
          },
        ],
        consultar: [
          {
            status: 200,
            body: pagamento({
              id: PAYMENT_ID,
              kind: 'debit',
              approvedAt: destaMesa,
            }),
          },
        ],
      });
      const beginsDaBusca = () =>
        transport.calls
          .filter((call) => call.url.includes('/v1/payments/search'))
          .map((call) => new URL(call.url).searchParams.get('begin_date'));

      const armada = await service.listCandidates(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS, since: since.toISOString() },
        now,
      );
      const achado: CardMachineCandidate = {
        providerPaymentId: PAYMENT_ID,
        approvedAt: destaMesa.toISOString(),
        amountCents: BILL_TOTAL_CENTS,
        fitsRemaining: true,
        cardType: 'debit',
        cardBrand: 'debmaster',
        cardLast4: '4321',
        installments: 1,
      };
      expect(armada.candidates).toEqual([achado]);

      // "Ja cobrei": sem since, os 30 min de sempre trazem os tres.
      const jaCobrei = await service.listCandidates(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS },
        now,
      );
      expect(
        jaCobrei.candidates.map((candidate) => candidate.providerPaymentId),
      ).toEqual([PAYMENT_ID, BORDA_ID, ANTERIOR_ID]);
      // O provedor ja e perguntado a partir do since EXATO, sem recuo (e do
      // piso, sem ele).
      expect(beginsDaBusca()).toEqual([
        since.toISOString(),
        new Date(now.getTime() - 30 * 60_000).toISOString(),
      ]);

      const bill = await controller.registerCardMachinePayment(
        fixture.user,
        fixture.billId,
        { providerPaymentId: PAYMENT_ID, amountCents: BILL_TOTAL_CENTS },
        `point-mini-${randomUUID()}`,
      );
      expect(bill.status).toBe(BillStatus.PAID);
      const comprovante = await prismaControl.cardMachineReceipt.findFirst({
        where: { tenantId: fixture.tenantId },
        select: {
          providerPaymentId: true,
          amountCents: true,
          cardType: true,
          cardLast4: true,
          authorizationCode: true,
          acquirerReference: true,
          approvedAt: true,
        },
      });
      expect(comprovante).toEqual({
        providerPaymentId: PAYMENT_ID,
        amountCents: BILL_TOTAL_CENTS,
        cardType: 'debit',
        cardLast4: '4321',
        authorizationCode: '654321',
        acquirerReference: ACQUIRER_REFERENCE,
        approvedAt: destaMesa,
      });

      // Usado, o pagamento sai da busca; os da mesa anterior continuam fora.
      const depois = await service.listCandidates(
        fixture.user,
        fixture.billId,
        { amountCents: BILL_TOTAL_CENTS, since },
        now,
      );
      expect(depois.candidates).toEqual([]);
    },
  );

  ti(
    '[S73] cobrou a menos: qualquer valor traz o proprio valor e "cabe", e o vinculo registra o parcial',
    async () => {
      const fixture = await seedRequestedBill(5_400);
      const now = new Date();
      const antes = (segundos: number) =>
        new Date(now.getTime() - segundos * 1_000);
      const MENOR = '4444444444';
      const MAIOR = '5555555555';
      const EXATO = '6666666666';
      const INTEGRADO = '7777777777';
      const menor = pagamento({
        id: MENOR,
        kind: 'debit',
        reais: 45,
        approvedAt: antes(60),
      });
      const { controller, service } = miniHarness({
        buscar: [
          {
            status: 200,
            body: {
              results: [
                menor,
                pagamento({
                  id: MAIOR,
                  kind: 'credit',
                  reais: 64,
                  approvedAt: antes(120),
                }),
                pagamento({
                  id: EXATO,
                  kind: 'debit',
                  reais: 54,
                  approvedAt: antes(180),
                }),
                // Cobranca com referencia: nem a busca larga a mostra.
                pagamento({
                  id: INTEGRADO,
                  kind: 'debit',
                  reais: 54,
                  approvedAt: antes(200),
                  externalReference: randomUUID(),
                }),
              ],
            },
          },
        ],
        consultar: [{ status: 200, body: menor }],
      });
      const resumo = (candidates: CardMachineCandidate[]) =>
        candidates.map((candidate) => [
          candidate.providerPaymentId,
          candidate.amountCents,
          candidate.fitsRemaining,
        ]);

      const exata = await service.listCandidates(
        fixture.user,
        fixture.billId,
        { amountCents: 5_400 },
        now,
      );
      expect(resumo(exata.candidates)).toEqual([[EXATO, 5_400, true]]);

      const larga = await service.listCandidates(
        fixture.user,
        fixture.billId,
        { amountCents: 5_400, anyAmount: true },
        now,
      );
      expect(resumo(larga.candidates)).toEqual([
        [MENOR, 4_500, true],
        [MAIOR, 6_400, false],
        [EXATO, 5_400, true],
      ]);

      // "Usar e cobrar o resto depois": registra o valor DO PAGAMENTO.
      const bill = await controller.registerCardMachinePayment(
        fixture.user,
        fixture.billId,
        { providerPaymentId: MENOR, amountCents: 4_500 },
        `point-mini-${randomUUID()}`,
      );
      expect(bill.status).toBe(BillStatus.PARTIALLY_PAID);
      const conta = await prismaControl.bill.findFirst({
        where: { tenantId: fixture.tenantId, id: fixture.billId },
        select: { paidCents: true, totalCents: true },
      });
      expect(conta).toEqual({ paidCents: 4_500, totalCents: 5_400 });
      const [registro] = await prismaControl.externalPaymentRecord.findMany({
        where: { tenantId: fixture.tenantId, billId: fixture.billId },
        select: { method: true, amountCents: true },
      });
      expect(registro).toEqual({
        method: PaymentMethod.DEBIT_MACHINE,
        amountCents: 4_500,
      });

      // Faltam R$ 9,00. A tela parada ainda pede 54,00: o servidor mede o "cabe"
      // pelo que a conta deve agora, e o usado sai da lista.
      const depois = await service.listCandidates(
        fixture.user,
        fixture.billId,
        { amountCents: 5_400, anyAmount: true },
        now,
      );
      expect(resumo(depois.candidates)).toEqual([
        [MAIOR, 6_400, false],
        [EXATO, 5_400, false],
      ]);
    },
  );

  ti(
    '[S73] o "cabe" mede as regras do registro: sem parcial so o exato cabe, Smart viva na conta inteira barra tudo, e numa parte so reserva o teto',
    async () => {
      const fixture = await seedRequestedBill(5_400);
      const now = new Date();
      const antes = (segundos: number) =>
        new Date(now.getTime() - segundos * 1_000);
      const MENOR = '4444444444';
      const EXATO = '6666666666';
      const menor = pagamento({
        id: MENOR,
        kind: 'debit',
        reais: 45,
        approvedAt: antes(60),
      });
      const exato = pagamento({
        id: EXATO,
        kind: 'debit',
        reais: 54,
        approvedAt: antes(90),
      });
      const { controller, service } = miniHarness({
        buscar: [{ status: 200, body: { results: [menor, exato] } }],
        // Um corpo por toque, na ordem: MENOR sem parcial, MENOR com a Smart
        // na conta inteira, EXATO e MENOR com a Smart numa parte.
        consultar: [
          { status: 200, body: menor },
          { status: 200, body: menor },
          { status: 200, body: exato },
          { status: 200, body: menor },
        ],
      });
      const larga = async () =>
        (
          await service.listCandidates(
            fixture.user,
            fixture.billId,
            { amountCents: 5_400, anyAmount: true },
            now,
          )
        ).candidates.map((candidate) => [
          candidate.providerPaymentId,
          candidate.fitsRemaining,
        ]);

      // Filial sem parcial. Uma fonte so: a linha de BranchSettings no banco,
      // que a lista le direto e o registro le pelo `ensureBranchSettings` do
      // harness (o duble consulta a mesma linha; ver `billsService`).
      await prismaControl.branchSettings.create({
        data: {
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          allowPartialPayments: false,
        },
      });
      expect(await larga()).toEqual([
        [MENOR, false],
        [EXATO, true],
      ]);
      // O toque que a lista chamou de "nao cabe" e mesmo recusado.
      await expect(
        controller.registerCardMachinePayment(
          fixture.user,
          fixture.billId,
          { providerPaymentId: MENOR, amountCents: 4_500 },
          `point-mini-${randomUUID()}`,
        ),
      ).rejects.toThrow(/Pagamento parcial/);
      await prismaControl.branchSettings.update({
        where: { branchId: fixture.branchId },
        data: { allowPartialPayments: true },
      });
      expect(await larga()).toEqual([
        [MENOR, true],
        [EXATO, true],
      ]);

      // Uma cobranca viva da Smart na CONTA INTEIRA cai na guarda do registro
      // (PIX_CHARGE_ACTIVE): todo vinculo e recusado, entao nada cabe, nem o
      // menor que o teto ainda comportaria.
      const smart = await prismaControl.paymentCharge.create({
        data: {
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          billId: fixture.billId,
          provider: 'mercadopago',
          environment: 'sandbox',
          accountRef: ACCOUNT_REF,
          rail: PaymentChargeRail.TERMINAL,
          terminalProtocol: 'orders',
          amountCents: 900,
          status: PaymentChargeStatus.PENDING,
          createdBy: 'integration-actor',
        },
        select: { id: true },
      });
      expect(await larga()).toEqual([
        [MENOR, false],
        [EXATO, false],
      ]);
      expect(
        await codigoDaRecusa(
          controller.registerCardMachinePayment(
            fixture.user,
            fixture.billId,
            { providerPaymentId: MENOR, amountCents: 4_500 },
            `point-mini-${randomUUID()}`,
          ),
        ),
      ).toBe('PIX_CHARGE_ACTIVE');
      expect(
        await prismaControl.externalPaymentRecord.count({
          where: { tenantId: fixture.tenantId },
        }),
      ).toBe(0);

      // A mesma Smart de R$ 9,00 numa PARTE da divisao: o registro na conta
      // inteira ja nao cai na guarda, mas a reserva dela ainda desconta o
      // teto. Os R$ 54,00 inteiros nao cabem; os R$ 45,00 cabem, e o toque
      // registra de verdade.
      const parte = await prismaControl.billSplit.create({
        data: {
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          billId: fixture.billId,
          name: 'Parte da Smart',
          totalCents: 900,
        },
        select: { id: true },
      });
      await prismaControl.paymentCharge.update({
        where: { id: smart.id },
        data: { billSplitId: parte.id },
      });
      expect(await larga()).toEqual([
        [MENOR, true],
        [EXATO, false],
      ]);
      expect(
        await codigoDaRecusa(
          controller.registerCardMachinePayment(
            fixture.user,
            fixture.billId,
            { providerPaymentId: EXATO, amountCents: 5_400 },
            `point-mini-${randomUUID()}`,
          ),
        ),
      ).toBe('BILL_OVER_REMAINING');
      await controller.registerCardMachinePayment(
        fixture.user,
        fixture.billId,
        { providerPaymentId: MENOR, amountCents: 4_500 },
        `point-mini-${randomUUID()}`,
      );
      // O excedente fora das partes e R$ 45,00: o EXATO passa do alvo e o
      // MENOR o cobre inteiro.
      const registros = await prismaControl.externalPaymentRecord.findMany({
        where: { tenantId: fixture.tenantId },
        select: { amountCents: true, billSplitId: true },
      });
      expect(registros).toEqual([{ amountCents: 4_500, billSplitId: null }]);
    },
  );

  ti(
    '[S73] conta que ainda nao foi pedida: nada cabe, e o toque e recusado',
    async () => {
      const fixture = await seedOccupiedTable(prismaControl, tenantId, 4_500);
      const user = actor(fixture.tenantId, fixture.branchId);
      const { controller, service } = miniHarness({
        buscar: [
          {
            status: 200,
            body: { results: [pagamento({ id: PAYMENT_ID, kind: 'debit' })] },
          },
        ],
        consultar: [
          { status: 200, body: pagamento({ id: PAYMENT_ID, kind: 'debit' }) },
        ],
      });

      const { candidates } = await service.listCandidates(
        user,
        fixture.billId,
        {
          amountCents: 4_500,
        },
      );
      expect(
        candidates.map((candidate) => [
          candidate.providerPaymentId,
          candidate.fitsRemaining,
        ]),
      ).toEqual([[PAYMENT_ID, false]]);
      await expect(
        controller.registerCardMachinePayment(
          user,
          fixture.billId,
          { providerPaymentId: PAYMENT_ID, amountCents: 4_500 },
          `point-mini-${randomUUID()}`,
        ),
      ).rejects.toThrow(/Solicite a conta/);
      expect(
        await prismaControl.externalPaymentRecord.count({
          where: { tenantId: fixture.tenantId },
        }),
      ).toBe(0);
    },
  );

  ti(
    '[S74] cobrou a mais: o candidato vem acima da conta e o vinculo e recusado sem registrar nada',
    async () => {
      const fixture = await seedRequestedBill(5_400);
      const MAIOR = '5555555555';
      const maior = pagamento({ id: MAIOR, kind: 'credit', reais: 64 });
      const { controller, service } = miniHarness({
        buscar: [{ status: 200, body: { results: [maior] } }],
        consultar: [{ status: 200, body: maior }],
      });

      const exata = await service.listCandidates(fixture.user, fixture.billId, {
        amountCents: 5_400,
      });
      expect(exata.candidates).toEqual([]);
      const larga = await service.listCandidates(fixture.user, fixture.billId, {
        amountCents: 5_400,
        anyAmount: true,
      });
      expect(
        larga.candidates.map((candidate) => [
          candidate.providerPaymentId,
          candidate.amountCents,
          candidate.fitsRemaining,
        ]),
      ).toEqual([[MAIOR, 6_400, false]]);

      // A tela desabilita; se alguem forcar, o registro de sempre recusa:
      // cartao nunca entra acima do que a conta deve.
      expect(
        await codigoDaRecusa(
          controller.registerCardMachinePayment(
            fixture.user,
            fixture.billId,
            { providerPaymentId: MAIOR, amountCents: 6_400 },
            `point-mini-${randomUUID()}`,
          ),
        ),
      ).toBe('BILL_OVER_REMAINING');
      expect(
        await prismaControl.externalPaymentRecord.count({
          where: { tenantId: fixture.tenantId },
        }),
      ).toBe(0);
      expect(
        await prismaControl.cardMachineReceipt.count({
          where: { tenantId: fixture.tenantId },
        }),
      ).toBe(0);
      const conta = await prismaControl.bill.findFirst({
        where: { tenantId: fixture.tenantId, id: fixture.billId },
        select: { status: true, paidCents: true },
      });
      expect(conta).toEqual({
        status: BillStatus.PAYMENT_REQUESTED,
        paidCents: 0,
      });
    },
  );

  ti(
    '[S75] duas telas vinculam o mesmo pagamento ao mesmo tempo: uma ganha, a outra recebe ALREADY_LINKED e nada dobra',
    async () => {
      const primeira = await seedRequestedBill();
      const segunda = await seedRequestedBill();
      const { controller } = miniHarness({
        consultar: [
          { status: 200, body: pagamento({ id: PAYMENT_ID, kind: 'debit' }) },
        ],
      });

      const resultados = await Promise.allSettled(
        [primeira, segunda].map((fixture) =>
          controller.registerCardMachinePayment(
            fixture.user,
            fixture.billId,
            { providerPaymentId: PAYMENT_ID, amountCents: BILL_TOTAL_CENTS },
            `point-mini-${randomUUID()}`,
          ),
        ),
      );
      const ganhou = resultados.flatMap((resultado) =>
        resultado.status === 'fulfilled' ? [resultado.value] : [],
      );
      const perdeu = resultados.flatMap((resultado) =>
        resultado.status === 'rejected' ? [resultado.reason as unknown] : [],
      );
      expect(ganhou).toHaveLength(1);
      expect(perdeu).toHaveLength(1);
      expect(codigoDoErro(perdeu[0])).toBe(
        'CARD_MACHINE_PAYMENT_ALREADY_LINKED',
      );

      // Um pagamento, um comprovante, e os dois na conta que ganhou.
      const registros = await prismaControl.externalPaymentRecord.findMany({
        where: { tenantId: primeira.tenantId },
        select: { id: true, billId: true },
      });
      expect(registros).toHaveLength(1);
      expect(registros[0].billId).toBe(ganhou[0].id);
      const comprovantes = await prismaControl.cardMachineReceipt.findMany({
        where: { tenantId: primeira.tenantId },
        select: { paymentId: true },
      });
      expect(comprovantes).toEqual([{ paymentId: registros[0].id }]);
    },
  );

  ti(
    '[S76] pagamento de cobranca integrada: some da lista e o id digitado e recusado',
    async () => {
      const fixture = await seedRequestedBill();
      // A cobranca da Smart que venceu sem confirmar e cujo dinheiro chegou: o
      // pagamento carrega o id dela em `external_reference`.
      const orfa = await prismaControl.paymentCharge.create({
        data: {
          tenantId: fixture.tenantId,
          branchId: fixture.branchId,
          billId: fixture.billId,
          provider: 'mercadopago',
          environment: 'sandbox',
          accountRef: ACCOUNT_REF,
          rail: PaymentChargeRail.TERMINAL,
          terminalProtocol: 'orders',
          amountCents: BILL_TOTAL_CENTS,
          status: PaymentChargeStatus.EXPIRED,
          createdBy: 'integration-actor',
        },
        select: { id: true },
      });
      const DA_SMART = '8888888888';
      const daSmart = pagamento({
        id: DA_SMART,
        kind: 'debit',
        externalReference: orfa.id,
      });
      const { controller, service } = miniHarness({
        buscar: [{ status: 200, body: { results: [daSmart] } }],
        consultar: [{ status: 200, body: daSmart }],
      });

      for (const anyAmount of [false, true]) {
        const { candidates } = await service.listCandidates(
          fixture.user,
          fixture.billId,
          { amountCents: BILL_TOTAL_CENTS, anyAmount },
        );
        expect(candidates).toEqual([]);
      }

      const key = `point-mini-${randomUUID()}`;
      expect(
        await codigoDaRecusa(
          controller.registerCardMachinePayment(
            fixture.user,
            fixture.billId,
            { providerPaymentId: DA_SMART, amountCents: BILL_TOTAL_CENTS },
            key,
          ),
        ),
      ).toBe('CARD_MACHINE_PAYMENT_INTEGRATED_CHARGE');
      // Recusa antes do journal: nada de chave, pagamento ou comprovante.
      expect(
        await prismaControl.idempotencyKey.count({
          where: { tenantId: fixture.tenantId, key },
        }),
      ).toBe(0);
      expect(
        await prismaControl.externalPaymentRecord.count({
          where: { tenantId: fixture.tenantId },
        }),
      ).toBe(0);
      expect(
        await prismaControl.cardMachineReceipt.count({
          where: { tenantId: fixture.tenantId },
        }),
      ).toBe(0);
      // A cobranca continua com quem a resolve: a fila de atencao.
      const cobranca = await prismaControl.paymentCharge.findFirst({
        where: { tenantId: fixture.tenantId, id: orfa.id },
        select: { status: true },
      });
      expect(cobranca).toEqual({ status: PaymentChargeStatus.EXPIRED });
    },
  );
});

/** O codigo da recusa (ConflictException do Nest), ou falha se nao recusou. */
async function codigoDaRecusa(promessa: Promise<unknown>): Promise<string> {
  const erro: unknown = await promessa.then(
    () => {
      throw new Error('esperava recusa e o registro passou');
    },
    (error: unknown) => error,
  );
  return codigoDoErro(erro);
}

/** O codigo de uma recusa ja capturada; outro erro sobe como veio. */
function codigoDoErro(erro: unknown): string {
  const resposta = (erro as { getResponse?: () => unknown }).getResponse?.();
  const code = (resposta as { code?: unknown } | undefined)?.code;
  if (typeof code !== 'string') throw erro;
  return code;
}

/** Um pagamento aprovado de cartao como o Mercado Pago o devolve. */
function pagamento(input: {
  id: string;
  kind: 'credit' | 'debit';
  reais?: number;
  /** Quando o Mercado Pago aprovou; padrao: um minuto atras. */
  approvedAt?: Date;
  /** `external_reference`: so a cobranca integrada tem. */
  externalReference?: string;
}): Record<string, unknown> {
  return {
    id: Number(input.id),
    status: 'approved',
    status_detail: 'accredited',
    collector_id: Number(ACCOUNT_REF),
    live_mode: false,
    currency_id: 'BRL',
    transaction_amount: input.reais ?? BILL_TOTAL_CENTS / 100,
    date_approved: (
      input.approvedAt ?? new Date(Date.now() - 60_000)
    ).toISOString(),
    ...(input.externalReference
      ? { external_reference: input.externalReference }
      : {}),
    payment_type_id: input.kind === 'debit' ? 'debit_card' : 'credit_card',
    payment_method_id: input.kind === 'debit' ? 'debmaster' : 'master',
    installments: 1,
    authorization_code: '654321',
    card: { last_four_digits: '4321', first_six_digits: '503143' },
    point_of_interaction: { type: 'POINT' },
    fee_details: [{ amount: 1.35 }],
    transaction_details: {
      net_received_amount: 43.65,
      acquirer_reference: ACQUIRER_REFERENCE,
    },
    money_release_date: '2026-10-16T00:00:00.000-03:00',
  };
}

// ---------------------------------------------------------------------------
// Fixture e stubs — mesmo padrao do terminal-charge-lifecycle.integration.spec.ts.
// ---------------------------------------------------------------------------

async function seedOccupiedTable(
  prisma: PrismaService,
  tenantId: string,
  totalCents: number = BILL_TOTAL_CENTS,
) {
  const branchId = randomUUID();
  const tableId = randomUUID();
  const tableSessionId = randomUUID();
  const billId = randomUUID();

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `point-mini-branch-${randomUUID()}`,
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
      subtotalCents: totalCents,
      totalCents,
    },
  });
  await prisma.billItem.create({
    data: {
      tenantId,
      branchId,
      billId,
      nameSnapshot: 'Rodada unica',
      quantity: 1,
      unitPriceCents: totalCents,
      totalCents,
    },
  });

  return { tenantId, branchId, tableId, tableSessionId, billId };
}

function billsService(
  prisma: PrismaService,
  settingsState: Record<string, unknown>,
) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  // `allowPartialPayments` vem da linha de BranchSettings no banco quando ela
  // existe: e a mesma fonte que `listCandidates` le, entao o "cabe" e o
  // registro nunca olham configuracoes diferentes. O resto fica no estado fixo.
  const settings = {
    ensureBranchSettings: jest
      .fn()
      .mockImplementation(async (tenantId: string, branchId: string) => {
        const row = await prisma.branchSettings.findFirst({
          where: { tenantId, branchId },
          select: { allowPartialPayments: true },
        });
        return {
          ...settingsState,
          ...(row ? { allowPartialPayments: row.allowPartialPayments } : {}),
        };
      }),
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
    email: 'caixa@mawall.invalid',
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
