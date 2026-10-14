import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  BillStatus,
  IdempotencyKeyStatus,
  PaymentMethod,
  PaymentReversalKind,
  TableSessionStatus,
  TableStatus,
} from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { FinancialStepUpPolicy } from '../auth/financial-step-up-policy.service';
import type { MfaService } from '../auth/mfa.service';
import { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type { StockService } from '../inventory/stock.service';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { BillsController } from './bills.controller';
import { BillsService } from './bills.service';

jest.setTimeout(30_000);

const BILL_TOTAL_CENTS = 6_000;

/**
 * ESTORNO PELO CAMINHO QUE O OPERADOR PERCORRE.
 *
 * `POST /bills/:id/payments/:paymentId/reversals` e a segunda rota de dinheiro
 * que o controller entrega ao kernel transacional a mao
 * (`runCriticalBranchCommand`, execution `domain`) — exatamente a forma do
 * defeito de 15/08/2026, quando o pagamento morreu em 409 para todos os
 * tenants porque o dominio releu a propria linha de journal com o nome antigo
 * do escopo enquanto o kernel gravava o nome particionado por filial. Aquele
 * defeito atravessou 4200 testes verdes porque toda prova de dinheiro chamava
 * o metodo do service; nenhuma falava com o controller.
 *
 * O estorno tinha o MESMO buraco: `bills.service.spec.ts` e as jornadas
 * chamam `bills.reversePayment` direto. Este spec fecha a rota: cria o
 * pagamento pela rota real e o devolve pela rota real, afirmando o escopo
 * PARTICIONADO gravado no journal — o fato que o defeito quebrou.
 */
describe('payment reversal through the real HTTP command boundary', () => {
  let prisma: PrismaService;
  let prismaControl: PrismaService;
  let controller: BillsController;
  let mfaEnabled: boolean;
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
    prismaControl = harness.createPrisma(config);
    await Promise.all([prisma.onModuleInit(), prismaControl.onModuleInit()]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    mfaEnabled = true;
    controller = billsController(prisma, () => mfaEnabled);
    await harness.createTenant(prismaControl, {
      data: {
        id: tenantId,
        name: 'Payment reversal tenant',
        slug: `payment-reversal-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    await tenantFixture.runInTenant(async () => {
      await prismaControl.paymentReversal.deleteMany({ where: { tenantId } });
      await prismaControl.cashWalletEntry.deleteMany({ where: { tenantId } });
      await prismaControl.externalPaymentRecord.deleteMany({
        where: { tenantId },
      });
      await prismaControl.idempotencyKey.deleteMany({ where: { tenantId } });
      await prismaControl.outboxEvent.deleteMany({ where: { tenantId } });
      await prismaControl.eventStoreEntry.deleteMany({ where: { tenantId } });
      await prismaControl.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      prisma.onModuleDestroy(),
      prismaControl.onModuleDestroy(),
    ]);
  });

  ti(
    'devolve o dinheiro ao cliente pela rota real e grava o escopo particionado',
    async () => {
      const fixture = await seedRequestedBill(prismaControl, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);
      const paid = await controller.registerPayment(
        user,
        fixture.billId,
        { method: PaymentMethod.CASH, amountCents: BILL_TOTAL_CENTS },
        `reversal-seed-${randomUUID()}`,
      );
      expect(paid.paidCents).toBe(BILL_TOTAL_CENTS);
      const payment = await paymentOf(prismaControl, tenantId, fixture.billId);

      const reversalKey = `reversal-${randomUUID()}`;
      const reversed = await controller.reversePayment(
        user,
        fixture.billId,
        payment.id,
        {
          kind: PaymentReversalKind.VOID,
          amountCents: BILL_TOTAL_CENTS,
          reason: 'Cliente desistiu antes de sair da mesa',
        },
        reversalKey,
      );

      expect(reversed.paidCents).toBe(0);
      const reversalEvent =
        await prismaControl.eventStoreEntry.findFirstOrThrow({
          where: {
            tenantId,
            aggregateId: fixture.billId,
            eventType: 'bill.payment_reversed',
          },
          orderBy: { globalSequence: 'desc' },
        });
      expect(reversalEvent.eventVersion).toBe(2);
      expect(reversalEvent.payload).toMatchObject({
        status: reversed.status,
        totalCents: reversed.totalCents,
        paidCents: reversed.paidCents,
      });
      const reversals = await prismaControl.paymentReversal.findMany({
        where: { tenantId, billId: fixture.billId },
      });
      expect(reversals).toHaveLength(1);
      expect(reversals[0].amountCents).toBe(BILL_TOTAL_CENTS);

      // O FATO QUE O DEFEITO QUEBROU: quem grava a linha e o kernel, e o nome
      // gravado e o PARTICIONADO. Uma copia literal do escopo dentro do
      // dominio deixa de encontrar esta linha e a rota inteira morre em 409.
      const journal = await prismaControl.idempotencyKey.findMany({
        where: { tenantId, key: reversalKey },
        select: { scope: true, status: true },
      });
      expect(journal).toHaveLength(1);
      expect(journal[0].scope).toBe(
        `branch:${fixture.branchId}:bill.payment.reverse`,
      );
      expect(journal[0].status).toBe(IdempotencyKeyStatus.COMPLETED);
    },
  );

  ti('um replay do estorno nunca devolve o dinheiro duas vezes', async () => {
    const fixture = await seedRequestedBill(prismaControl, tenantId);
    const user = actor(fixture.tenantId, fixture.branchId);
    await controller.registerPayment(
      user,
      fixture.billId,
      { method: PaymentMethod.CASH, amountCents: BILL_TOTAL_CENTS },
      `reversal-seed-${randomUUID()}`,
    );
    const payment = await paymentOf(prismaControl, tenantId, fixture.billId);
    const reversalKey = `reversal-replay-${randomUUID()}`;
    const body = {
      kind: PaymentReversalKind.VOID,
      amountCents: BILL_TOTAL_CENTS / 2,
      reason: 'Cobranca em duplicidade na maquininha',
    };

    const first = await controller.reversePayment(
      user,
      fixture.billId,
      payment.id,
      body,
      reversalKey,
    );
    const replay = await controller.reversePayment(
      user,
      fixture.billId,
      payment.id,
      body,
      reversalKey,
    );

    expect(first.paidCents).toBe(BILL_TOTAL_CENTS / 2);
    expect(replay.paidCents).toBe(BILL_TOTAL_CENTS / 2);
    await expect(
      prismaControl.paymentReversal.count({
        where: { tenantId, billId: fixture.billId },
      }),
    ).resolves.toBe(1);
    const journal = await prismaControl.idempotencyKey.findMany({
      where: { tenantId, key: reversalKey },
      select: { scope: true, status: true },
    });
    expect(journal).toHaveLength(1);
    expect(journal[0].scope).toBe(
      `branch:${fixture.branchId}:bill.payment.reverse`,
    );
  });

  ti(
    'segundo fator recusado nao estorna nada e nao envenena a chave',
    async () => {
      const fixture = await seedRequestedBill(prismaControl, tenantId);
      const user = actor(fixture.tenantId, fixture.branchId);
      await controller.registerPayment(
        user,
        fixture.billId,
        { method: PaymentMethod.CASH, amountCents: BILL_TOTAL_CENTS },
        `reversal-seed-${randomUUID()}`,
      );
      const payment = await paymentOf(prismaControl, tenantId, fixture.billId);
      // A MESMA chave nas duas tentativas: o operador nao muda de intencao
      // entre a recusa do segundo fator e a repeticao apos confirma-lo.
      const reversalKey = `reversal-stepup-${randomUUID()}`;
      const body = {
        kind: PaymentReversalKind.VOID,
        amountCents: BILL_TOTAL_CENTS,
        reason: 'Estorno autorizado pelo gerente do turno',
      };
      const withoutProof: JwtPayload = {
        ...user,
        amr: undefined,
        mfaVerifiedAt: undefined,
      };

      await expect(
        controller.reversePayment(
          withoutProof,
          fixture.billId,
          payment.id,
          body,
          reversalKey,
        ),
      ).rejects.toMatchObject({
        response: { code: 'MFA_STEP_UP_REQUIRED' },
      });
      await expect(
        prismaControl.paymentReversal.count({ where: { tenantId } }),
      ).resolves.toBe(0);

      const reversed = await controller.reversePayment(
        user,
        fixture.billId,
        payment.id,
        body,
        reversalKey,
      );

      expect(reversed.paidCents).toBe(0);
      await expect(
        prismaControl.paymentReversal.count({ where: { tenantId } }),
      ).resolves.toBe(1);
    },
  );
});

async function paymentOf(
  prisma: PrismaService,
  tenantId: string,
  billId: string,
) {
  const payment = await prisma.externalPaymentRecord.findFirst({
    where: { tenantId, billId },
    select: { id: true, amountCents: true },
  });
  if (!payment) throw new Error('Fixture nao registrou o pagamento');
  return payment;
}

async function seedRequestedBill(prisma: PrismaService, tenantId: string) {
  const branchId = randomUUID();
  const tableId = randomUUID();
  const tableSessionId = randomUUID();
  const billId = randomUUID();

  await prisma.branch.create({
    data: {
      id: branchId,
      tenantId,
      name: 'Principal',
      slug: `payment-reversal-branch-${randomUUID()}`,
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
      status: BillStatus.PAYMENT_REQUESTED,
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

function branchSettings(): Record<string, unknown> {
  return {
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
}

function billsController(prisma: PrismaService, mfaEnabled: () => boolean) {
  const audit = {
    create: jest.fn().mockResolvedValue(undefined),
    createWithin: jest.fn().mockResolvedValue(undefined),
  } as unknown as AuditLogService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  const settings = {
    ensureBranchSettings: jest.fn(() => Promise.resolve(branchSettings())),
    getBranchSettings: jest.fn((user: JwtPayload) =>
      Promise.resolve({
        ...branchSettings(),
        tenantId: user.tenantId,
        branchId: user.branchId,
        timeZone: 'America/Sao_Paulo',
      }),
    ),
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
  // Carteira REAL: o estorno tranca a entrada da carteira dentro da mesma
  // transacao do kernel (`lockEntryForCompensation`). Um duble esconderia
  // justamente a costura que so existe quando a rota abre a unidade de
  // trabalho.
  const wallet = new CashWalletService(prisma, audit, realtime);
  const idempotency = new IdempotencyService(prisma);
  const stepUp = new FinancialStepUpPolicy(stepUpConfig(), {
    isEnabled: jest.fn(() => Promise.resolve(mfaEnabled())),
  } as unknown as MfaService);

  const service = new BillsService(
    prisma,
    audit,
    realtime,
    settings,
    stock,
    wallet,
    new DomainEventsService(prisma, configService(process.env.DATABASE_URL!)),
    idempotency,
  );
  return new BillsController(service, idempotency, stepUp);
}

function actor(tenantId: string, branchId: string): JwtPayload {
  return {
    sub: 'integration-actor',
    tenantId,
    branchId,
    email: 'gerente@mawall.invalid',
    authVersion: 1,
    amr: ['pwd', 'mfa'],
    mfaVerifiedAt: Math.floor(Date.now() / 1000),
  };
}

function stepUpConfig(): ConfigService {
  return {
    get: jest.fn((key: string, fallback?: unknown) => {
      if (key === 'MFA_STEP_UP_TTL_SECONDS') return 300;
      if (key === 'FINANCIAL_STEP_UP_DISCOUNT_CENTS') return 5_000;
      return fallback;
    }),
  } as unknown as ConfigService;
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
