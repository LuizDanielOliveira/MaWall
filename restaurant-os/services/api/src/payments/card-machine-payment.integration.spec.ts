import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import {
  BillStatus,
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
import { CardMachinePaymentsService } from './card-machine-payments.service';
import { MercadoPagoCardMachineClient } from './mercadopago-card-machine.client';
import type { MercadoPagoCardMachineRegistry } from './mercadopago-card-machine.registry';
import { PaymentsController } from './payments.controller';

jest.setTimeout(90_000);

/** R$ 45,00: 4500 centavos na conta, 45 reais no corpo do Mercado Pago. */
const BILL_TOTAL_CENTS = 4_500;
const ACCOUNT_REF = '1234567890';
const PAYMENT_ID = '9876543210';
const FAKE_TOKEN = 'TEST-token-fake-local-nunca-rede';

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
      await prismaControl.paymentReversal.deleteMany({ where: { tenantId } });
      await prismaControl.externalPaymentRecord.deleteMany({
        where: { tenantId },
      });
      await prismaControl.outboxEvent.deleteMany({ where: { tenantId } });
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
    const service = new CardMachinePaymentsService(
      prisma,
      registry,
      bills,
      audit,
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
    return { transport, controller, audit };
  }

  async function seedRequestedBill() {
    const fixture = await seedOccupiedTable(prismaControl, tenantId);
    const user = actor(fixture.tenantId, fixture.branchId);
    const requested = await bills.requestPayment(user, fixture.billId, {});
    expect(requested.status).toBe(BillStatus.PAYMENT_REQUESTED);
    return { ...fixture, user };
  }

  ti(
    'acha o pagamento da Mini, registra debito com comprovante e o replay nao dobra',
    async () => {
      const fixture = await seedRequestedBill();
      const { transport, controller } = miniHarness({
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

      // Replay: o provedor responde 503 agora, e o recibo devolve a mesma conta
      // sem um segundo pagamento nem um segundo comprovante.
      const replay = await controller.registerCardMachinePayment(
        fixture.user,
        fixture.billId,
        { providerPaymentId: PAYMENT_ID, amountCents: BILL_TOTAL_CENTS },
        idempotencyKey,
      );
      expect(replay.id).toBe(fixture.billId);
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
    'credito entra como credito, e o mesmo pagamento nunca prova duas contas',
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
});

/** O codigo da recusa (ConflictException do Nest), ou falha se nao recusou. */
async function codigoDaRecusa(promessa: Promise<unknown>): Promise<string> {
  const erro: unknown = await promessa.then(
    () => {
      throw new Error('esperava recusa e o registro passou');
    },
    (error: unknown) => error,
  );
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
}): Record<string, unknown> {
  return {
    id: Number(input.id),
    status: 'approved',
    status_detail: 'accredited',
    collector_id: Number(ACCOUNT_REF),
    live_mode: false,
    currency_id: 'BRL',
    transaction_amount: input.reais ?? BILL_TOTAL_CENTS / 100,
    date_approved: new Date(Date.now() - 60_000).toISOString(),
    payment_type_id: input.kind === 'debit' ? 'debit_card' : 'credit_card',
    payment_method_id: input.kind === 'debit' ? 'debmaster' : 'master',
    installments: 1,
    authorization_code: '654321',
    card: { last_four_digits: '4321', first_six_digits: '503143' },
    point_of_interaction: { type: 'POINT' },
    fee_details: [{ amount: 1.35 }],
    transaction_details: { net_received_amount: 43.65 },
    money_release_date: '2026-10-16T00:00:00.000-03:00',
  };
}

// ---------------------------------------------------------------------------
// Fixture e stubs — mesmo padrao do terminal-charge-lifecycle.integration.spec.ts.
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
