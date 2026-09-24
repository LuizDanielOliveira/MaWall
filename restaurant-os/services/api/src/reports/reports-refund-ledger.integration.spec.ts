import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  PaymentMethod,
  PaymentReversalKind,
  type Prisma,
} from '@prisma/client';
import { Client } from 'pg';
import { BillsService } from '../bills/bills.service';
import { CashRegistersService } from '../cash-registers/cash-registers.service';
import { CashWalletService } from '../cash-registers/cash-wallet.service';
import { DocumentsService } from '../documents/documents.service';
import type { PrismaService } from '../database/prisma.service';
import { TenantIntegrationHarness } from '../testing/tenant-integration-harness';
import { ReportsService } from './reports.service';
import { caixaEsperadoCents } from './caixa-esperado';

jest.setTimeout(45_000);

const yesterday = new Date('2026-09-22T16:00:00Z');
const today = new Date('2026-09-23T16:00:00Z');
const nextDayBoundary = new Date('2026-09-24T03:00:00Z');

describe('refund reports against the immutable PostgreSQL ledger', () => {
  const harness = new TenantIntegrationHarness();
  let prisma: PrismaService;
  let lockObserver: Client;
  const tenants: string[] = [];

  beforeAll(async () => {
    const databaseUrl = process.env.DATABASE_URL;
    if (
      !databaseUrl ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    ) {
      throw new Error('Disposable test database context is required');
    }
    const config = {
      get: (key: string, fallback?: unknown) =>
        key === 'DATABASE_URL'
          ? databaseUrl
          : key === 'DATABASE_POOL_SIZE'
            ? 4
            : key === 'NODE_ENV'
              ? 'test'
              : fallback,
      getOrThrow: (key: string) => {
        if (key === 'DATABASE_URL') return databaseUrl;
        throw new Error(`Missing test configuration ${key}`);
      },
    } as unknown as ConfigService;
    prisma = harness.createPrisma(config);
    await prisma.onModuleInit();
    // Read-only PostgreSQL lock metadata on this already-guarded disposable DB.
    lockObserver = new Client({ connectionString: databaseUrl });
    await lockObserver.connect();
  });

  afterEach(async () => {
    jest.useRealTimers();
    for (const tenantId of tenants.splice(0)) {
      await harness.runInTenant(tenantId, async () => {
        await prisma.paymentReversal.deleteMany({ where: { tenantId } });
        await prisma.cashWalletEntry.deleteMany({ where: { tenantId } });
        await prisma.externalPaymentRecord.deleteMany({ where: { tenantId } });
        await prisma.cashMethodReconciliation.deleteMany({
          where: { tenantId },
        });
        await prisma.cashMovement.deleteMany({ where: { tenantId } });
        await prisma.cashRegister.deleteMany({ where: { tenantId } });
        await prisma.tenant.deleteMany({ where: { id: tenantId } });
      });
    }
  });

  afterAll(async () => {
    await prisma?.onModuleDestroy();
    await lockObserver?.end();
  });

  async function tenant() {
    const tenantId = randomUUID();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Refund report fixture',
        slug: `refund-report-${tenantId}`,
      },
    });
    tenants.push(tenantId);
    return tenantId;
  }

  async function branch(tenantId: string) {
    return prisma.branch.create({
      data: {
        tenantId,
        name: 'Report branch',
        slug: `refund-branch-${randomUUID()}`,
        timezone: 'America/Sao_Paulo',
      },
    });
  }

  async function payment(
    tenantId: string,
    branchId: string,
    method: PaymentMethod,
    amountCents: number,
    cashRegisterId: string | null = null,
  ) {
    const order = await prisma.order.create({
      data: {
        tenantId,
        branchId,
        code: `RF-${randomUUID().slice(0, 8)}`,
        channel: 'COUNTER',
        status: 'READY',
        createdBy: 'fixture',
        subtotalCents: amountCents,
        totalCents: amountCents,
      },
    });
    const bill = await prisma.bill.create({
      data: {
        tenantId,
        branchId,
        orderId: order.id,
        channel: 'COUNTER',
        status: 'CLOSED',
        subtotalCents: amountCents,
        totalCents: amountCents,
        paidCents: amountCents,
        closedAt: yesterday,
      },
    });
    return prisma.externalPaymentRecord.create({
      data: {
        tenantId,
        branchId,
        billId: bill.id,
        method,
        amountCents,
        tenderedCents: amountCents,
        createdBy: 'fixture',
        createdAt: yesterday,
        cashRegisterId,
      },
    });
  }

  async function refund(
    source: Awaited<ReturnType<typeof payment>>,
    amountCents: number,
    createdAt = today,
    key = randomUUID(),
  ) {
    return prisma.paymentReversal.create({
      data: {
        tenantId: source.tenantId,
        branchId: source.branchId,
        billId: source.billId,
        paymentId: source.id,
        kind: PaymentReversalKind.REFUND,
        amountCents,
        reason: 'Confirmed test compensation',
        providerReference: 'fixture-provider-reference',
        idempotencyKey: key,
        createdBy: 'fixture',
        createdAt,
      },
    });
  }

  it('dates full and partial refunds on their own day and isolates tenant and branch', async () => {
    const tenantId = await tenant();
    const foreignTenant = await tenant();
    await harness.runInTenant(foreignTenant, async () => {
      const foreignBranch = await branch(foreignTenant);
      await refund(
        await payment(
          foreignTenant,
          foreignBranch.id,
          PaymentMethod.CARD_ONLINE,
          99_900,
        ),
        99_900,
      );
    });
    await harness.runInTenant(tenantId, async () => {
      const local = await branch(tenantId);
      const other = await branch(tenantId);
      await refund(
        await payment(tenantId, other.id, PaymentMethod.CASH, 7000),
        7000,
      );
      const partial = await payment(
        tenantId,
        local.id,
        PaymentMethod.CARD_ONLINE,
        10000,
      );
      // A promise to pay is not a captured receipt. It cannot inflate gross
      // receipts or make the destination reconciliation stop adding up.
      await payment(tenantId, local.id, PaymentMethod.PENDING, 7000);
      const full = await payment(
        tenantId,
        local.id,
        PaymentMethod.PIX_ONLINE,
        5000,
      );
      await refund(partial, 2000);
      await refund(partial, 1000);
      await refund(full, 5000);
      await refund(partial, 500, nextDayBoundary);
      const reports = new ReportsService(prisma);
      const user = {
        sub: 'fixture',
        tenantId,
        branchId: local.id,
        email: 'fixture@example.test',
      };
      const oldReport = await reports.payments(user, {
        from: '2026-09-22',
        to: '2026-09-22',
      });
      expect(oldReport).toMatchObject({
        grossCents: 15000,
        reversedCents: 0,
        totalCents: 15000,
      });
      expect(
        await reports.overview(user, { from: '2026-09-22', to: '2026-09-22' }),
      ).toMatchObject({ payments: { totalCents: 15000 } });
      expect(
        await reports.reconciliation(user, {
          from: '2026-09-22',
          to: '2026-09-22',
        }),
      ).toMatchObject({ summary: { payments: { totalCents: 15000 } } });
      const report = await reports.payments(user, {
        from: '2026-09-23',
        to: '2026-09-23',
      });
      expect(report).toMatchObject({
        grossCents: 0,
        reversedCents: 8000,
        reversedCount: 3,
        totalCents: -8000,
        refunds: { count: 3, cashCents: 0, electronicCents: 8000 },
      });
      expect(
        report.methods.map((row) => ({
          method: row.method,
          gross: row.grossCents,
          net: row.amountCents,
        })),
      ).toEqual(
        expect.arrayContaining([
          { method: 'CARD_ONLINE', gross: 0, net: -3000 },
          { method: 'PIX_ONLINE', gross: 0, net: -5000 },
        ]),
      );
      const cash = await reports.cash(user, {
        from: '2026-09-23',
        to: '2026-09-23',
      });
      expect(cash).toMatchObject({
        registers: [],
        refunds: { count: 3, totalCents: 8000 },
      });
      const tomorrow = await reports.payments(user, {
        from: '2026-09-24',
        to: '2026-09-24',
      });
      expect(tomorrow).toMatchObject({
        grossCents: 0,
        reversedCents: 500,
        totalCents: -500,
      });
    });
  });

  it('reads each idempotent compensation once after a concurrent duplicate insert is rejected', async () => {
    const tenantId = await tenant();
    await harness.runInTenant(tenantId, async () => {
      const local = await branch(tenantId);
      const source = await payment(
        tenantId,
        local.id,
        PaymentMethod.PIX_ONLINE,
        1000,
      );
      const key = randomUUID();
      const outcomes = await Promise.allSettled([
        refund(source, 1000, today, key),
        refund(source, 1000, today, key),
      ]);
      expect(
        outcomes.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
      const failures = outcomes.filter(
        (result) => result.status === 'rejected',
      );
      expect(failures).toHaveLength(1);
      expect(failures[0].reason as unknown).toHaveProperty('code', 'P2002');
      const report = await new ReportsService(prisma).payments(
        {
          sub: 'fixture',
          tenantId,
          branchId: local.id,
          email: 'fixture@example.test',
        },
        { from: '2026-09-23', to: '2026-09-23' },
      );
      expect(report).toMatchObject({
        totalCents: -1000,
        reversedCount: 1,
        refunds: { count: 1, totalCents: 1000 },
      });
    });
  });

  it('keeps confirmed electronic refunds out of drawer cash and exposes cash refunds from another source', async () => {
    const tenantId = await tenant();
    await harness.runInTenant(tenantId, async () => {
      const local = await branch(tenantId);
      const register = await prisma.cashRegister.create({
        data: {
          tenantId,
          branchId: local.id,
          name: 'Open fixture register',
          status: 'OPEN',
          openedAt: new Date('2026-09-23T03:00:00Z'),
          openingAmountCents: 1000,
        },
      });
      const cash = await payment(
        tenantId,
        local.id,
        PaymentMethod.CASH,
        10000,
        register.id,
      );
      const card = await payment(
        tenantId,
        local.id,
        PaymentMethod.CARD_ONLINE,
        5000,
        register.id,
      );
      await refund(cash, 1500);
      await refund(card, 3000);
      await refund(
        await payment(tenantId, local.id, PaymentMethod.CASH, 2000),
        2000,
      );
      const service = new CashRegistersService(
        prisma,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      const report = await service.calculateSummary(
        {
          sub: 'fixture',
          tenantId,
          branchId: local.id,
          email: 'fixture@example.test',
        },
        register,
      );
      expect(report).toMatchObject({
        cash: { expectedCashCents: 9500 },
        totals: {
          receivedPaymentsCents: 15000,
          reversedPaymentsCents: 4500,
          netPaymentsCents: 10500,
        },
        refunds: {
          totalCents: 6500,
          cashCents: 3500,
          electronicCents: 3000,
          cashFromOtherRegistersCents: 2000,
        },
      });
      expect(
        await prisma.cashMovement.count({
          where: { tenantId, branchId: local.id },
        }),
      ).toBe(0);
    });
  });

  it("does not rewrite yesterday's closed drawer when today refunds a cash receipt", async () => {
    const tenantId = await tenant();
    await harness.runInTenant(tenantId, async () => {
      const local = await branch(tenantId);
      const register = await prisma.cashRegister.create({
        data: {
          tenantId,
          branchId: local.id,
          name: 'Yesterday closed register',
          status: 'CLOSED',
          openedAt: new Date('2026-09-22T03:00:00Z'),
          closedAt: new Date('2026-09-22T22:00:00Z'),
          openingAmountCents: 1000,
          expectedCashCents: 11000,
          closingAmountCents: 11000,
          differenceCents: 0,
        },
      });
      await refund(
        await payment(
          tenantId,
          local.id,
          PaymentMethod.CASH,
          10000,
          register.id,
        ),
        2000,
      );
      const user = {
        sub: 'fixture',
        tenantId,
        branchId: local.id,
        email: 'fixture@example.test',
      };
      const cash = new CashRegistersService(
        prisma,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
      );
      const summary = await cash.calculateSummary(user, register);
      expect(summary).toMatchObject({
        cash: {
          cashPaymentsCents: 10000,
          expectedCashCents: 11000,
          differenceCents: 0,
        },
        totals: {
          receivedPaymentsCents: 10000,
          reversedPaymentsCents: 2000,
          netPaymentsCents: 8000,
        },
        refunds: { totalCents: 0 },
      });
      const document = await new DocumentsService(
        prisma,
        {} as never,
        {} as never,
      ).cashSummary(user, register.id);
      expect(document.data).toMatchObject({
        drawer: { cashReceived: 10000, expected: 11000, difference: 0 },
        reversedCents: 2000,
        refunds: { totalCents: 0 },
      });
      const reports = new ReportsService(prisma);
      expect(
        await reports.payments(user, { from: '2026-09-23', to: '2026-09-23' }),
      ).toMatchObject({ totalCents: -2000, reversedCents: 2000 });
      const reconciliation = await reports.reconciliation(user, {
        from: '2026-09-22',
        to: '2026-09-22',
      });
      expect(
        reconciliation.checks.find((row) => row.key === 'cash_expected'),
      ).toMatchObject({ ok: true });
    });
  });

  it.each(['close', 'refund', 'refund-api-clock-behind'] as const)(
    'serializes a real CASH refund with register closure when %s acquires its lock first',
    async (scenario) => {
      const first = scenario === 'close' ? 'close' : 'refund';
      const tenantId = await tenant();
      await harness.runInTenant(tenantId, async () => {
        const local = await branch(tenantId);
        const register = await prisma.cashRegister.create({
          data: {
            tenantId,
            branchId: local.id,
            name: 'Concurrent refund register',
            status: 'OPEN',
            openedAt: new Date(Date.now() - 60_000),
            openingAmountCents: 1000,
          },
        });
        const receipt = await payment(
          tenantId,
          local.id,
          PaymentMethod.CASH,
          10000,
          register.id,
        );
        const user = {
          sub: 'fixture',
          tenantId,
          branchId: local.id,
          email: 'fixture@example.test',
        };
        const gate = createGate();
        const realtime = {
          emitToBranch: jest.fn(),
          emitToSession: jest.fn(),
        };
        const settings = {
          getEffectiveSettings: jest.fn().mockResolvedValue({
            currency: 'BRL',
            locale: 'pt-BR',
            timeZone: 'America/Sao_Paulo',
          }),
          getRegionalization: jest.fn().mockResolvedValue({
            currency: 'BRL',
            locale: 'pt-BR',
            timeZone: 'America/Sao_Paulo',
          }),
        };
        const audit = {
          createWithin: jest
            .fn()
            .mockImplementation(
              async (
                _tx: Prisma.TransactionClient,
                entry: { action: string },
              ) => {
                if (
                  first === 'refund' &&
                  entry.action === 'bill.payment_reversed'
                ) {
                  await gate.pause();
                }
              },
            ),
        };
        const wallet = new CashWalletService(
          prisma,
          audit as never,
          realtime as never,
        );
        const bills = new BillsService(
          prisma,
          audit as never,
          realtime as never,
          settings as never,
          {} as never,
          wallet,
        );
        const cash = new CashRegistersService(
          prisma,
          audit as never,
          realtime as never,
          settings as never,
          { createOrUpdate: jest.fn().mockResolvedValue(undefined) } as never,
        );
        if (first === 'close') {
          // Pause AFTER the real SQL snapshot, BEFORE closedAt is chosen. The
          // register lock is still held: this is the original race window.
          const snapshotService = cash as unknown as {
            calculateFinancialSnapshot(...args: unknown[]): Promise<unknown>;
          };
          const snapshot =
            snapshotService.calculateFinancialSnapshot.bind(cash);
          jest
            .spyOn(snapshotService, 'calculateFinancialSnapshot')
            .mockImplementation(async (...args: unknown[]) => {
              const result = await snapshot(...args);
              await gate.pause();
              return result;
            });
        }
        const expected = first === 'close' ? 11000 : 9000;
        if (scenario === 'refund-api-clock-behind') {
          // Only the API wall clock is skewed. Real PostgreSQL clocks and real
          // async timers still drive the transaction barrier and lock probe.
          jest.useFakeTimers({
            now: Date.now() - 3_600_000,
            doNotFake: [
              'hrtime',
              'nextTick',
              'performance',
              'queueMicrotask',
              'setImmediate',
              'clearImmediate',
              'setInterval',
              'clearInterval',
              'setTimeout',
              'clearTimeout',
            ],
          });
        }
        const close = () =>
          cash.close(user, register.id, { countedCashCents: expected });
        const key = randomUUID();
        const reverse = () =>
          bills.reversePayment(
            user,
            receipt.billId,
            receipt.id,
            {
              kind: PaymentReversalKind.REFUND,
              amountCents: 2000,
              reason: 'Confirmed concurrent cash refund',
            },
            key,
          );
        const leading = first === 'close' ? close() : reverse();
        await gate.hit;
        const following = first === 'close' ? reverse() : close();
        let blocked: boolean;
        try {
          blocked = await waitsForRegisterLock(lockObserver, following);
        } finally {
          gate.release();
          await Promise.all([leading, following]);
        }
        const stored = await prisma.cashRegister.findUniqueOrThrow({
          where: { id: register.id },
          include: {
            movements: true,
            paymentRecords: { include: { reversals: true } },
          },
        });
        expect(stored.expectedCashCents).toBe(expected);
        expect(stored.differenceCents).toBe(0);
        expect(caixaEsperadoCents(stored)).toBe(expected);
        const reversals = await prisma.paymentReversal.findMany({
          where: { tenantId, paymentId: receipt.id },
        });
        expect(reversals).toHaveLength(1);
        if (first === 'close') {
          // DEFAULT now() is transaction start, before waiting for closure.
          // The recorded event must instead fall strictly after closedAt.
          expect(reversals[0].createdAt.getTime()).toBeGreaterThan(
            stored.closedAt!.getTime(),
          );
        } else {
          expect(reversals[0].createdAt.getTime()).toBeLessThanOrEqual(
            stored.closedAt!.getTime(),
          );
        }
        expect(await cash.calculateSummary(user, stored)).toMatchObject({
          cash: {
            cashPaymentsCents: expected - 1000,
            expectedCashCents: expected,
          },
          totals: { reversedPaymentsCents: 2000, netPaymentsCents: 8000 },
        });
        const document = await new DocumentsService(
          prisma,
          {} as never,
          {} as never,
        ).cashSummary(user, register.id);
        expect(document.data).toMatchObject({
          drawer: { cashReceived: expected - 1000, expected, difference: 0 },
        });
        await reverse();
        expect(
          await prisma.paymentReversal.count({
            where: { tenantId, paymentId: receipt.id },
          }),
        ).toBe(1);
        expect(blocked).toBe(true);
      });
    },
  );
});

function createGate() {
  let signal!: () => void;
  let release!: () => void;
  const hit = new Promise<void>((resolve) => {
    signal = resolve;
  });
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    hit,
    release,
    async pause() {
      signal();
      await released;
    },
  };
}

async function waitsForRegisterLock(
  observer: Client,
  operation: Promise<unknown>,
) {
  let settled = false;
  void operation.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    },
  );
  const deadline = performance.now() + 3000;
  while (!settled && performance.now() < deadline) {
    const {
      rows: [state],
    } = await observer.query<{ waiting: boolean }>(`
      SELECT EXISTS (
        SELECT 1 FROM pg_stat_activity
        WHERE datname = current_database()
          AND pid <> pg_backend_pid()
          AND wait_event_type = 'Lock'
          AND query LIKE '%CashRegister%'
      ) AS waiting
    `);
    if (state.waiting) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
}
