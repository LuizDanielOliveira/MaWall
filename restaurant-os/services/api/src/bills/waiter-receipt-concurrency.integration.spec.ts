import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BillStatus, PaymentMethod, TableStatus } from '@prisma/client';
import { Client } from 'pg';
import { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import type { CashWalletService } from '../cash-registers/cash-wallet.service';
import { PrismaService } from '../database/prisma.service';
import { DomainEventsService } from '../domain-events/domain-events.service';
import { IdempotencyService } from '../domain-events/idempotency.service';
import type { StockService } from '../inventory/stock.service';
import { PagSeguroClient } from '../payments/pagseguro.client';
import { PaymentChargesService } from '../payments/payment-charges.service';
import {
  CONTA_DE_TESTE,
  pixProviderDouble,
} from '../payments/testing/pix-registry-double';
import type { RealtimeService } from '../realtime/realtime.service';
import type { SettingsService } from '../settings/settings.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { BillsController } from './bills.controller';
import { BillsService } from './bills.service';
import { BillReceiptDeclarationsService } from './receipt-declarations.service';

jest.setTimeout(40_000);

const TOTAL_CENTS = 4_000;
const harness = new TenantIntegrationHarness();
const APPLICATIONS = ['receipt-cashier-one', 'receipt-cashier-two'];

/** Real controller/kernel, independent connections and persisted audit/outbox. */
describe('Waiter receipt review: concurrent cashiers and atomic financial effect', () => {
  let databaseUrl: string;
  let tenantId: string;
  let control: PrismaService;
  let first: ReturnType<typeof billingRuntime>;
  let second: ReturnType<typeof billingRuntime>;
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      harness.runInTenant(tenantId, callback),
  };
  const ti = defineTenantIntegrationTest(() => tenantFixture);

  beforeAll(async () => {
    databaseUrl = process.env.DATABASE_URL ?? '';
    if (
      !databaseUrl ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    ) {
      throw new Error('Disposable test database context is required');
    }
    control = harness.createPrisma(databaseConfig(databaseUrl));
    first = billingRuntime(databaseUrl, APPLICATIONS[0]);
    second = billingRuntime(databaseUrl, APPLICATIONS[1]);
    await Promise.all([
      control.onModuleInit(),
      first.prisma.onModuleInit(),
      second.prisma.onModuleInit(),
    ]);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    await harness.createTenant(control, {
      data: {
        id: tenantId,
        name: 'Receipt review concurrency',
        slug: `receipt-review-${randomUUID()}`,
      },
    });
  });

  afterEach(async () => {
    jest.restoreAllMocks();
    await tenantFixture.runInTenant(async () => {
      await control.billReceiptDeclaration.deleteMany({ where: { tenantId } });
      await control.externalPaymentRecord.deleteMany({ where: { tenantId } });
      await control.paymentCharge.deleteMany({ where: { tenantId } });
      await control.idempotencyKey.deleteMany({ where: { tenantId } });
      await control.outboxEvent.deleteMany({ where: { tenantId } });
      await control.eventStoreEntry.deleteMany({ where: { tenantId } });
      await control.auditLog.deleteMany({ where: { tenantId } });
      await control.cashRegister.deleteMany({ where: { tenantId } });
      await control.tenant.deleteMany({ where: { id: tenantId } });
    });
  });

  afterAll(async () => {
    await Promise.all([
      control?.onModuleDestroy(),
      first?.prisma.onModuleDestroy(),
      second?.prisma.onModuleDestroy(),
    ]);
  });

  async function declare(
    fixture: Awaited<ReturnType<typeof seedBill>>,
    payment: { amountCents: number; billSplitId?: string } = {
      amountCents: TOTAL_CENTS,
    },
  ) {
    await first.controller.declareReceipt(
      fixture.waiter,
      fixture.billId,
      {
        intentId: randomUUID(),
        expectedRemainingCents: TOTAL_CENTS,
        method: PaymentMethod.CASH,
        ...payment,
        note: 'Recebido pelo garçom; aguardando conferência.',
      },
      `declare-${randomUUID()}`,
    );
    return control.billReceiptDeclaration.findFirstOrThrow({
      where: { tenantId, billId: fixture.billId },
    });
  }

  function confirm(
    runtime: ReturnType<typeof billingRuntime>,
    fixture: Awaited<ReturnType<typeof seedBill>>,
    declaration: { id: string; version: number },
    cashier: JwtPayload,
    key = `confirm-${randomUUID()}`,
    expectedRemainingCents = TOTAL_CENTS,
  ) {
    return runtime.controller.registerPayment(
      cashier,
      fixture.billId,
      {
        method: PaymentMethod.CASH,
        amountCents: TOTAL_CENTS,
        receiptDeclarationId: declaration.id,
        expectedDeclarationVersion: declaration.version,
        expectedRemainingCents,
      },
      key,
    );
  }

  ti(
    'declaring receipt leaves the ledger, payment events and stock untouched',
    async () => {
      const fixture = await seedBill(control, tenantId);
      const declaration = await declare(fixture);
      expect(declaration.status).toBe('PENDING_REVIEW');
      expect(declaration.declaredBy).toBe(fixture.waiter.sub);
      expect(declaration.paymentId).toBeNull();
      const bill = await control.bill.findUniqueOrThrow({
        where: { id: fixture.billId },
      });
      expect(bill.status).toBe(BillStatus.PAYMENT_REQUESTED);
      expect(bill.paidCents).toBe(0);
      expect(bill.closedAt).toBeNull();
      await expect(
        control.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      await expect(
        control.stockMovement.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      await expect(
        control.eventStoreEntry.count({
          where: {
            tenantId,
            eventType: { in: ['bill.payment_registered', 'bill.closed'] },
          },
        }),
      ).resolves.toBe(0);
      await expect(
        control.outboxEvent.count({
          where: {
            tenantId,
            eventType: { in: ['bill.payment_registered', 'bill.closed'] },
          },
        }),
      ).resolves.toBe(0);
    },
  );

  ti(
    'concurrent transport keys for the same business intent create one declaration',
    async () => {
      const fixture = await seedBill(control, tenantId);
      const request = {
        intentId: randomUUID(),
        expectedRemainingCents: TOTAL_CENTS,
        method: PaymentMethod.CASH,
        amountCents: TOTAL_CENTS,
      };
      const outcomes = await raceAtBillLock(databaseUrl, fixture, [
        () =>
          first.controller.declareReceipt(
            fixture.waiter,
            fixture.billId,
            request,
            `first-${randomUUID()}`,
          ),
        () =>
          second.controller.declareReceipt(
            fixture.waiter,
            fixture.billId,
            request,
            `second-${randomUUID()}`,
          ),
      ]);
      expect(outcomes.every((result) => result.status === 'fulfilled')).toBe(
        true,
      );
      await expect(
        control.billReceiptDeclaration.count({ where: { tenantId } }),
      ).resolves.toBe(1);
      await expect(
        control.auditLog.count({
          where: { tenantId, action: 'bill.receipt_declared' },
        }),
      ).resolves.toBe(1);
      await expect(
        control.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(0);
    },
  );

  ti(
    'two cashiers queued on the same bill create exactly one receipt',
    async () => {
      const fixture = await seedBill(control, tenantId);
      const declaration = await declare(fixture);
      const outcomes = await raceAtBillLock(databaseUrl, fixture, [
        () => confirm(first, fixture, declaration, fixture.cashierOne),
        () => confirm(second, fixture, declaration, fixture.cashierTwo),
      ]);
      expect(
        outcomes.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      const loser = outcomes.find((result) => result.status === 'rejected');
      expect(loser?.status === 'rejected' && loser.reason).toBeInstanceOf(
        ConflictException,
      );
      const payments = await control.externalPaymentRecord.findMany({
        where: { tenantId },
      });
      expect(payments).toHaveLength(1);
      expect(payments[0].amountCents).toBe(TOTAL_CENTS);
      const reviewed = await control.billReceiptDeclaration.findUniqueOrThrow({
        where: { id: declaration.id },
      });
      expect(reviewed.status).toBe('CONFIRMED');
      expect(reviewed.paymentId).toBe(payments[0].id);
      expect([fixture.cashierOne.sub, fixture.cashierTwo.sub]).toContain(
        reviewed.reviewedBy,
      );
      expect(payments[0].createdBy).toBe(reviewed.reviewedBy);
      await expect(
        control.eventStoreEntry.count({
          where: { tenantId, eventType: 'bill.payment_registered' },
        }),
      ).resolves.toBe(1);
      const bill = await control.bill.findUniqueOrThrow({
        where: { id: fixture.billId },
      });
      expect(bill.status).toBe(BillStatus.PAID);
      expect(bill.paidCents).toBe(TOTAL_CENTS);
      expect(bill.closedAt).toBeNull();
    },
  );

  ti(
    'a cashier with a stale balance cannot consume the pending declaration',
    async () => {
      const fixture = await seedBill(control, tenantId);
      const declaration = await declare(fixture);
      await expect(
        confirm(
          first,
          fixture,
          declaration,
          fixture.cashierOne,
          `stale-${randomUUID()}`,
          TOTAL_CENTS - 1,
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        control.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      const unchanged = await control.billReceiptDeclaration.findUniqueOrThrow({
        where: { id: declaration.id },
      });
      expect(unchanged.status).toBe('PENDING_REVIEW');
      expect(unchanged.version).toBe(declaration.version);
      expect(unchanged.paymentId).toBeNull();
    },
  );

  ti(
    'a late audit failure rolls back money, review and events; the same intent can retry',
    async () => {
      const fixture = await seedBill(control, tenantId);
      const declaration = await declare(fixture);
      const key = `rollback-${randomUUID()}`;
      const realAudit = first.audit.createWithin.bind(first.audit);
      const failure = jest
        .spyOn(first.audit, 'createWithin')
        .mockImplementation(async (tx, input) => {
          const recorded = await realAudit(tx, input);
          if (input.action === 'bill.payment_registered') {
            throw new Error('simulated-receipt-audit-failure');
          }
          return recorded;
        });
      await expect(
        confirm(first, fixture, declaration, fixture.cashierOne, key),
      ).rejects.toThrow('simulated-receipt-audit-failure');
      failure.mockRestore();
      await expect(
        control.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      await expect(
        control.eventStoreEntry.count({
          where: { tenantId, eventType: 'bill.payment_registered' },
        }),
      ).resolves.toBe(0);
      await expect(
        control.outboxEvent.count({
          where: { tenantId, eventType: 'bill.payment_registered' },
        }),
      ).resolves.toBe(0);
      await expect(
        control.auditLog.count({
          where: { tenantId, action: 'bill.payment_registered' },
        }),
      ).resolves.toBe(0);
      const untouched = await control.billReceiptDeclaration.findUniqueOrThrow({
        where: { id: declaration.id },
      });
      expect(untouched.status).toBe('PENDING_REVIEW');
      expect(untouched.version).toBe(declaration.version);
      expect(untouched.paymentId).toBeNull();
      const unpaid = await control.bill.findUniqueOrThrow({
        where: { id: fixture.billId },
      });
      expect(unpaid.paidCents).toBe(0);
      expect(unpaid.status).toBe(BillStatus.PAYMENT_REQUESTED);
      const retry = await confirm(
        first,
        fixture,
        declaration,
        fixture.cashierOne,
        key,
      );
      const replay = await confirm(
        first,
        fixture,
        declaration,
        fixture.cashierOne,
        key,
      );
      expect(retry.paidCents).toBe(TOTAL_CENTS);
      expect(replay.paidCents).toBe(TOTAL_CENTS);
      await expect(
        control.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(1);
      const journal = await control.idempotencyKey.findFirstOrThrow({
        where: { tenantId, key },
      });
      expect(journal.scope).toBe(
        `branch:${fixture.branchId}:bill.payment.register`,
      );
      expect(journal.status).toBe('COMPLETED');
      await expect(
        control.externalPaymentRecord.count({
          where: { tenantId, idempotencyKeyId: journal.id },
        }),
      ).resolves.toBe(1);
    },
  );

  ti(
    'the same balance does not authorize a receipt after the consumed items changed',
    async () => {
      const fixture = await seedBill(control, tenantId);
      const declaration = await declare(fixture);
      // A concurrent writer can preserve the total while changing what was sold.
      // Comparing only expectedRemainingCents would accept this stale receipt.
      await control.billItem.updateMany({
        where: { tenantId, billId: fixture.billId },
        data: { quantity: 2, unitPriceCents: TOTAL_CENTS / 2 },
      });
      await expect(
        confirm(first, fixture, declaration, fixture.cashierOne),
      ).rejects.toMatchObject({
        response: { code: 'RECEIPT_DECLARATION_STALE' },
      });
      await expect(
        control.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      const pending = await control.billReceiptDeclaration.findUniqueOrThrow({
        where: { id: declaration.id },
      });
      expect(pending.status).toBe('PENDING_REVIEW');
      expect(pending.paymentId).toBeNull();
      const bill = await control.bill.findUniqueOrThrow({
        where: { id: fixture.billId },
      });
      expect(bill.totalCents).toBe(TOTAL_CENTS);
      expect(bill.paidCents).toBe(0);
    },
  );

  ti(
    'a pending declaration blocks a new Pix charge before provider emission',
    async () => {
      const fixture = await seedBill(control, tenantId);
      await declare(fixture);
      const charges = pixCharges(first);
      await expect(
        first.prisma.$transaction((tx) =>
          charges.reservePixChargeWithin(
            tx,
            fixture.cashierOne,
            fixture.billId,
            { amountCents: TOTAL_CENTS },
          ),
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        control.paymentCharge.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      await expect(
        control.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(0);
    },
  );

  ti(
    'a live provider charge prevents a declaration for the same balance',
    async () => {
      const fixture = await seedBill(control, tenantId);
      await control.paymentCharge.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          billId: fixture.billId,
          provider: 'mercadopago',
          environment: 'production',
          amountCents: TOTAL_CENTS,
          status: 'PENDING',
          createdBy: fixture.cashierOne.sub,
          expiresAt: new Date(Date.now() + 15 * 60_000),
        },
      });
      await expect(declare(fixture)).rejects.toBeInstanceOf(ConflictException);
      await expect(
        control.billReceiptDeclaration.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      await expect(
        control.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      const existing = await control.paymentCharge.findFirstOrThrow({
        where: { tenantId },
      });
      expect(existing.status).toBe('PENDING');
    },
  );

  ti(
    'a pending split cannot be charged again even when the whole bill has capacity',
    async () => {
      const fixture = await seedBill(control, tenantId);
      const [splitA] = await seedSplits(control, fixture);
      await declare(fixture, {
        amountCents: TOTAL_CENTS / 2,
        billSplitId: splitA.id,
      });
      const charges = pixCharges(first);
      await expect(
        first.prisma.$transaction((tx) =>
          charges.reservePixChargeWithin(
            tx,
            fixture.cashierOne,
            fixture.billId,
            { amountCents: TOTAL_CENTS / 2, billSplitId: splitA.id },
          ),
        ),
      ).rejects.toBeInstanceOf(ConflictException);
      await expect(
        control.paymentCharge.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      await expect(
        control.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(0);
    },
  );

  ti(
    'an ordinary manual payment cannot consume a split reserved for review',
    async () => {
      const fixture = await seedBill(control, tenantId);
      const [splitA] = await seedSplits(control, fixture);
      const declaration = await declare(fixture, {
        amountCents: TOTAL_CENTS / 2,
        billSplitId: splitA.id,
      });
      await expect(
        first.controller.registerPayment(
          fixture.cashierOne,
          fixture.billId,
          {
            method: PaymentMethod.CASH,
            amountCents: TOTAL_CENTS / 2,
            billSplitId: splitA.id,
          },
          `unrelated-payment-${randomUUID()}`,
        ),
      ).rejects.toMatchObject({ response: { code: 'PAYMENT_TARGET_OVERLAP' } });
      await expect(
        control.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(0);
      await expect(
        control.billReceiptDeclaration.findUniqueOrThrow({
          where: { id: declaration.id },
        }),
      ).resolves.toMatchObject({ status: 'PENDING_REVIEW', paymentId: null });
    },
  );

  ti(
    'a provider payment already captured for another split can still settle',
    async () => {
      const fixture = await seedBill(control, tenantId);
      const [splitA, splitB] = await seedSplits(control, fixture);
      const charge = await control.paymentCharge.create({
        data: {
          tenantId,
          branchId: fixture.branchId,
          billId: fixture.billId,
          billSplitId: splitB.id,
          provider: 'mercadopago',
          environment: 'sandbox',
          accountRef: CONTA_DE_TESTE,
          providerChargeId: `receipt-provider-${randomUUID()}`,
          amountCents: TOTAL_CENTS / 2,
          status: 'PAID',
          paidAt: new Date(),
          createdBy: fixture.cashierOne.sub,
          expiresAt: new Date(Date.now() + 15 * 60_000),
        },
      });
      const declaration = await declare(fixture, {
        amountCents: TOTAL_CENTS / 2,
        billSplitId: splitA.id,
      });
      const charges = pixCharges(first, TOTAL_CENTS / 2);
      const settled = await charges.refreshAndSettle(
        fixture.cashierOne,
        charge.id,
      );
      expect(settled.status).toBe('SETTLED');
      const bill = await first.bills.findOne(
        fixture.cashierOne,
        fixture.billId,
      );
      expect(bill.paidCents).toBe(TOTAL_CENTS / 2);
      expect(bill.status).toBe(BillStatus.PARTIALLY_PAID);
      const payments = await control.externalPaymentRecord.findMany({
        where: { tenantId },
      });
      expect(payments).toHaveLength(1);
      expect(payments[0].billSplitId).toBe(splitB.id);
      const pending = await control.billReceiptDeclaration.findUniqueOrThrow({
        where: { id: declaration.id },
      });
      expect(pending.status).toBe('PENDING_REVIEW');
      expect(pending.paymentId).toBeNull();
      const splits = await control.billSplit.findMany({
        where: { tenantId, billId: fixture.billId },
      });
      expect(splits.find((split) => split.id === splitA.id)?.isPaid).toBe(
        false,
      );
      expect(splits.find((split) => split.id === splitB.id)?.isPaid).toBe(true);
      // The unrelated settlement changes the balance, not the declared sale.
      // A cashier using the fresh balance must still be able to review part A.
      const fullyPaid = await first.controller.registerPayment(
        fixture.cashierOne,
        fixture.billId,
        {
          method: PaymentMethod.CASH,
          amountCents: TOTAL_CENTS / 2,
          billSplitId: splitA.id,
          receiptDeclarationId: declaration.id,
          expectedDeclarationVersion: declaration.version,
          expectedRemainingCents: TOTAL_CENTS / 2,
        },
        `remaining-review-${randomUUID()}`,
      );
      expect(fullyPaid.status).toBe(BillStatus.PAID);
      expect(fullyPaid.paidCents).toBe(TOTAL_CENTS);
      await expect(
        control.externalPaymentRecord.count({ where: { tenantId } }),
      ).resolves.toBe(2);
      await expect(
        control.billReceiptDeclaration.findUniqueOrThrow({
          where: { id: declaration.id },
        }),
      ).resolves.toMatchObject({
        status: 'CONFIRMED',
        version: declaration.version + 1,
      });
    },
  );
});

async function seedSplits(
  prisma: PrismaService,
  fixture: { tenantId: string; branchId: string; billId: string },
) {
  const scope = {
    tenantId: fixture.tenantId,
    branchId: fixture.branchId,
    billId: fixture.billId,
  };
  const splitA = await prisma.billSplit.create({
    data: { ...scope, name: 'Pessoa A', totalCents: TOTAL_CENTS / 2 },
  });
  const splitB = await prisma.billSplit.create({
    data: { ...scope, name: 'Pessoa B', totalCents: TOTAL_CENTS / 2 },
  });
  return [splitA, splitB];
}

async function seedBill(prisma: PrismaService, tenantId: string) {
  const branch = await prisma.branch.create({
    data: { tenantId, name: 'Principal', slug: `receipt-${randomUUID()}` },
  });
  const branchId = branch.id;
  async function actor(name: string): Promise<JwtPayload> {
    const user = await prisma.user.create({
      data: {
        tenantId,
        branchId,
        name,
        email: `receipt-${randomUUID()}@mawall.invalid`,
        passwordHash: 'fixture-no-password-login',
      },
    });
    return {
      sub: user.id,
      tenantId,
      branchId,
      email: user.email,
      authVersion: user.authVersion,
    };
  }
  const waiter = await actor('Garçom');
  const cashierOne = await actor('Caixa 1');
  const cashierTwo = await actor('Caixa 2');
  const table = await prisma.restaurantTable.create({
    data: {
      tenantId,
      branchId,
      code: 'M1',
      capacity: 4,
      status: TableStatus.WAITING_PAYMENT,
    },
  });
  const session = await prisma.tableSession.create({
    data: {
      tenantId,
      branchId,
      tableId: table.id,
      status: 'OPEN',
      openedBy: waiter.sub,
    },
  });
  await prisma.restaurantTable.update({
    where: { id: table.id },
    data: { currentSessionId: session.id },
  });
  const bill = await prisma.bill.create({
    data: {
      tenantId,
      branchId,
      tableSessionId: session.id,
      status: BillStatus.PAYMENT_REQUESTED,
      subtotalCents: TOTAL_CENTS,
      totalCents: TOTAL_CENTS,
      items: {
        create: {
          nameSnapshot: 'Pedido da mesa',
          quantity: 1,
          unitPriceCents: TOTAL_CENTS,
          totalCents: TOTAL_CENTS,
        },
      },
    },
  });
  await prisma.cashRegister.create({
    data: {
      tenantId,
      branchId,
      name: 'Caixa principal',
      status: 'OPEN',
      openedBy: cashierOne.sub,
      openedAt: new Date(),
    },
  });
  return {
    tenantId,
    branchId,
    billId: bill.id,
    waiter,
    cashierOne,
    cashierTwo,
  };
}

function billingRuntime(databaseUrl: string, applicationName: string) {
  const url = new URL(databaseUrl);
  url.searchParams.set('application_name', applicationName);
  const config = databaseConfig(url.toString());
  const prisma = harness.createPrisma(config);
  const audit = new AuditLogService(prisma);
  const settings = {
    ensureBranchSettings: () =>
      Promise.resolve({
        timezone: 'America/Sao_Paulo',
        locale: 'pt-BR',
        currency: 'BRL',
        blockBillRequestWithPendingProduction: false,
        allowCourtesy: false,
        requireCourtesyReason: true,
        requireOpenCashRegisterForPayments: true,
        allowPartialPayments: true,
        allowOverpayment: false,
        allowDiscounts: true,
        requireDiscountReason: false,
        defaultDiscountLimitPercent: 100,
        serviceFeePercent: 0,
      }),
  } as unknown as SettingsService;
  const stock = {
    consumeOrderItemsAtTiming: jest.fn(),
  } as unknown as StockService;
  const wallet = { holdWithin: jest.fn() } as unknown as CashWalletService;
  const realtime = {
    emitToBranch: jest.fn(),
    emitToSession: jest.fn(),
  } as unknown as RealtimeService;
  const idempotency = new IdempotencyService(prisma);
  const bills = new BillsService(
    prisma,
    audit,
    realtime,
    settings,
    stock,
    wallet,
    new DomainEventsService(prisma, config),
    idempotency,
    config,
  );
  const declarations = new BillReceiptDeclarationsService(
    prisma,
    bills,
    audit,
    realtime,
    settings,
  );
  return {
    prisma,
    audit,
    bills,
    controller: new BillsController(
      bills,
      idempotency,
      undefined,
      declarations,
    ),
  };
}

function pixCharges(
  runtime: ReturnType<typeof billingRuntime>,
  capturedCents?: number,
) {
  const neverCalled = (): Promise<never> =>
    Promise.reject(
      new Error('The reservation test must never contact a provider'),
    );
  const provider = {
    ...pixProviderDouble({
      createPixCharge: neverCalled,
      consultCharge:
        capturedCents === undefined
          ? neverCalled
          : (providerChargeId) =>
              Promise.resolve({
                providerChargeId,
                paid: true,
                providerStatus: 'PAID',
                paidCents: capturedCents,
                feeCents: null,
                settlementDateIso: null,
              }),
    }),
    provider: 'mercadopago' as const,
  };
  const registry = {
    for: () => Promise.resolve(provider),
    availableFor: () => Promise.resolve(true),
  };
  return new PaymentChargesService(
    runtime.prisma,
    new PagSeguroClient(new ConfigService()),
    runtime.bills,
    harness.tenantContext,
    undefined,
    registry,
  );
}

function databaseConfig(databaseUrl: string) {
  return new ConfigService({
    DATABASE_URL: databaseUrl,
    DATABASE_POOL_SIZE: 2,
    NODE_ENV: 'test',
  });
}

/** Release only after both independent sessions are actually blocked in PostgreSQL. */
async function raceAtBillLock<T>(
  databaseUrl: string,
  fixture: { tenantId: string; branchId: string; billId: string },
  contenders: [() => Promise<T>, () => Promise<T>],
) {
  const holder = new Client({ connectionString: databaseUrl });
  await holder.connect();
  let outcomes: Promise<PromiseSettledResult<T>[]> | undefined;
  try {
    await holder.query('BEGIN');
    await holder.query(
      'SELECT "id" FROM "Bill" WHERE "id" = $1 AND "tenantId" = $2 AND "branchId" = $3 FOR UPDATE',
      [fixture.billId, fixture.tenantId, fixture.branchId],
    );
    outcomes = Promise.allSettled(contenders.map((contender) => contender()));
    let waiting = 0;
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline && waiting < 2) {
      const snapshot = await holder.query<{ waiting: number }>(
        `SELECT count(DISTINCT application_name)::int AS waiting FROM pg_stat_activity
         WHERE datname = current_database() AND application_name = ANY($1::text[])
           AND wait_event_type = 'Lock' AND cardinality(pg_blocking_pids(pid)) > 0`,
        [APPLICATIONS],
      );
      waiting = snapshot.rows[0].waiting;
      if (waiting < 2) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    expect(waiting).toBe(2);
  } finally {
    await holder.query('ROLLBACK');
    await holder.end();
    // Consume failures before fixture teardown even when synchronization fails.
    if (outcomes !== undefined) await outcomes;
  }
  if (outcomes === undefined) throw new Error('Race did not start');
  return outcomes;
}
