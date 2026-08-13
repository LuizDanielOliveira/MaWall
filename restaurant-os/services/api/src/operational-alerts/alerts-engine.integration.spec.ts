import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import {
  AlertSeverity,
  AlertStatus,
  ReservationStatus,
  TableStatus,
  WaitlistStatus,
  type Prisma,
} from '@prisma/client';
import {
  AuditLogService,
  type CreateAuditLogInput,
} from '../audit/audit.service';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import { OperationalAlertsService } from './operational-alerts.service';
import {
  AlertsEngineScanError,
  AlertsEngineService,
} from './alerts-engine.service';

const scheduledAt = new Date('2026-07-14T02:00:00.000Z');
const staleAt = new Date(scheduledAt.getTime() - 7 * 60 * 60_000);

type ReservationSettings = {
  reservationArrivalToleranceMinutes: number;
  reservationNoShowAfterMinutes: number;
};

type TestSettingsService = {
  ensureBranchSettings: jest.Mock;
};

type TestBranchScanClaim = {
  tenantId: string;
  branchId: string;
  scheduledAt: Date;
  ownerToken: string;
  fence: bigint;
  leaseName: string;
  lockIdentity: string;
};

type AlertsEngineInternals = {
  claimBranchScan(
    tenantId: string,
    branchId: string,
    scheduledAt: Date,
  ): Promise<TestBranchScanClaim | null>;
  abandonBranchScan(claim: TestBranchScanClaim): Promise<void>;
  checkReservations(
    ctx: { tenantId: string; branchId: string },
    settings: ReservationSettings,
    now: Date,
    claim: TestBranchScanClaim,
  ): Promise<void>;
  checkWaitlist(
    ctx: { tenantId: string; branchId: string },
    settings: unknown,
    now: Date,
    claim: TestBranchScanClaim,
  ): Promise<void>;
};

describe('AlertsEngine transactional database boundary', () => {
  let prismaA: PrismaService;
  let prismaB: PrismaService;
  let auditA: AuditLogService;
  let auditB: AuditLogService;
  let tenantId: string;
  const fixture = new TenantIntegrationHarness();
  const tenantFixture: TenantScopedFixture = {
    runInTenant: <T>(callback: () => T) =>
      fixture.runInTenant(tenantId, callback),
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
    prismaA = fixture.createPrisma(config);
    prismaB = fixture.createPrisma(config);
    await Promise.all([prismaA.onModuleInit(), prismaB.onModuleInit()]);
    auditA = new AuditLogService(prismaA);
    auditB = new AuditLogService(prismaB);

    tenantId = randomUUID();
    await fixture.createTenant(prismaA, {
      data: {
        id: tenantId,
        name: 'Alerts transaction tenant',
        slug: `alerts-transaction-${randomUUID()}`,
      },
    });
  });

  afterAll(async () => {
    await Promise.all([prismaA.onModuleDestroy(), prismaB.onModuleDestroy()]);
  });

  ti(
    'rolls reservation and inserted audit back, then commits one retry',
    async () => {
      const branchId = await createBranch();
      const reservation = await prismaA.reservation.create({
        data: {
          tenantId,
          branchId,
          name: 'Reservation rollback proof',
          partySize: 2,
          status: ReservationStatus.CONFIRMED,
          startsAt: staleAt,
        },
      });
      const failingEngine = buildEngine(
        prismaA,
        auditThatThrowsAfterInsert(auditA, 'reservation.auto_no_show'),
        branchId,
      );
      const failingClaim = await claimOrThrow(
        failingEngine,
        branchId,
        scheduledAt,
      );

      await expect(
        internals(failingEngine).checkReservations(
          { tenantId, branchId },
          reservationSettings(),
          scheduledAt,
          failingClaim,
        ),
      ).rejects.toThrow('SIMULATED_AUDIT_FAILURE_AFTER_INSERT');
      await expect(
        prismaA.reservation.findUniqueOrThrow({
          where: { id: reservation.id },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: ReservationStatus.CONFIRMED });
      await expect(
        auditCount('reservation.auto_no_show', reservation.id),
      ).resolves.toBe(0);

      await internals(failingEngine).abandonBranchScan(failingClaim);
      const retryEngine = buildEngine(prismaB, auditB, branchId);
      const retryClaim = await claimOrThrow(retryEngine, branchId, scheduledAt);
      await internals(retryEngine).checkReservations(
        { tenantId, branchId },
        reservationSettings(),
        scheduledAt,
        retryClaim,
      );
      await internals(retryEngine).checkReservations(
        { tenantId, branchId },
        reservationSettings(),
        scheduledAt,
        retryClaim,
      );

      await expect(
        prismaA.reservation.findUniqueOrThrow({
          where: { id: reservation.id },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: ReservationStatus.NO_SHOW });
      await expect(
        auditCount('reservation.auto_no_show', reservation.id),
      ).resolves.toBe(1);
    },
  );

  ti(
    'rolls waitlist status and inserted audit back, then commits one retry',
    async () => {
      const branchId = await createBranch();
      const entry = await prismaA.waitlistEntry.create({
        data: {
          tenantId,
          branchId,
          name: 'Waitlist rollback proof',
          partySize: 3,
          status: WaitlistStatus.WAITING,
          quotedWaitMinutes: 30,
          createdAt: staleAt,
        },
      });
      const failingEngine = buildEngine(
        prismaA,
        auditThatThrowsAfterInsert(auditA, 'waitlist.auto_expired'),
        branchId,
      );
      const failingClaim = await claimOrThrow(
        failingEngine,
        branchId,
        scheduledAt,
      );

      await expect(
        internals(failingEngine).checkWaitlist(
          { tenantId, branchId },
          {},
          scheduledAt,
          failingClaim,
        ),
      ).rejects.toThrow('SIMULATED_AUDIT_FAILURE_AFTER_INSERT');
      await expect(
        prismaA.waitlistEntry.findUniqueOrThrow({
          where: { id: entry.id },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: WaitlistStatus.WAITING });
      await expect(auditCount('waitlist.auto_expired', entry.id)).resolves.toBe(
        0,
      );

      await internals(failingEngine).abandonBranchScan(failingClaim);
      const retryEngine = buildEngine(prismaB, auditB, branchId);
      const retryClaim = await claimOrThrow(retryEngine, branchId, scheduledAt);
      await internals(retryEngine).checkWaitlist(
        { tenantId, branchId },
        {},
        scheduledAt,
        retryClaim,
      );
      await internals(retryEngine).checkWaitlist(
        { tenantId, branchId },
        {},
        scheduledAt,
        retryClaim,
      );

      await expect(
        prismaA.waitlistEntry.findUniqueOrThrow({
          where: { id: entry.id },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: WaitlistStatus.EXPIRED });
      await expect(auditCount('waitlist.auto_expired', entry.id)).resolves.toBe(
        1,
      );
    },
  );

  ti('fences an old failed slot after a newer replica completes', async () => {
    const branchId = await createBranch();
    const t1 = new Date('2026-07-14T03:00:00.000Z');
    const t2 = new Date('2026-07-14T03:10:00.000Z');
    const reservation = await prismaA.reservation.create({
      data: {
        tenantId,
        branchId,
        name: 'Alert scan fencing proof',
        partySize: 2,
        status: ReservationStatus.CONFIRMED,
        startsAt: new Date(t1.getTime() - 7 * 60 * 60_000),
      },
    });
    const engineA = buildEngine(
      prismaA,
      auditThatThrowsAfterInsert(auditA, 'reservation.auto_no_show'),
      branchId,
    );
    const engineB = buildEngine(prismaB, auditB, branchId);

    await expect(
      engineA.runAllChecks({ throwOnFailure: true, now: t1 }),
    ).rejects.toBeInstanceOf(AlertsEngineScanError);
    await expect(
      prismaA.reservation.findUniqueOrThrow({
        where: { id: reservation.id },
        select: { status: true },
      }),
    ).resolves.toEqual({ status: ReservationStatus.CONFIRMED });

    await expect(
      engineB.runAllChecks({ throwOnFailure: true, now: t2 }),
    ).resolves.toMatchObject({ checked: 1, failed: 0, superseded: 0 });

    const sentinel = await prismaA.operationalAlert.create({
      data: {
        tenantId,
        branchId,
        severity: AlertSeverity.WARNING,
        status: AlertStatus.OPEN,
        type: 'LOW_STOCK',
        title: 'Old retry must not touch this alert',
        message: 'Fencing sentinel',
        entity: 'Ingredient',
        entityId: randomUUID(),
      },
    });
    const alertsA = alertsOf(engineA);
    const createSpy = jest.spyOn(alertsA, 'createOrUpdate');
    const resolveSpy = jest.spyOn(alertsA, 'resolveStale');

    await expect(
      engineA.runAllChecks({ throwOnFailure: true, now: t1 }),
    ).resolves.toMatchObject({ checked: 0, failed: 0, superseded: 1 });
    expect(createSpy).not.toHaveBeenCalled();
    expect(resolveSpy).not.toHaveBeenCalled();
    await expect(
      prismaA.operationalAlert.findUniqueOrThrow({
        where: { id: sentinel.id },
        select: { status: true },
      }),
    ).resolves.toEqual({ status: AlertStatus.OPEN });
    await expect(
      prismaA.reservation.findUniqueOrThrow({
        where: { id: reservation.id },
        select: { status: true },
      }),
    ).resolves.toEqual({ status: ReservationStatus.NO_SHOW });
    await expect(
      auditCount('reservation.auto_no_show', reservation.id),
    ).resolves.toBe(1);
  });

  ti(
    'makes the same slot exclusive and fences an overlapping older owner',
    async () => {
      const branchId = await createBranch();
      const t1 = new Date('2026-07-14T04:00:00.000Z');
      const t2 = new Date('2026-07-14T04:10:00.000Z');
      const table = await prismaA.restaurantTable.create({
        data: {
          tenantId,
          branchId,
          code: `FENCE-${randomUUID()}`,
          capacity: 4,
          status: TableStatus.DIRTY,
          updatedAt: new Date(t1.getTime() - 30 * 60_000),
        },
      });
      const firstEntered = deferred<void>();
      const releaseFirst = deferred<void>();
      const firstSettings: TestSettingsService = {
        ensureBranchSettings: jest.fn(async () => {
          firstEntered.resolve();
          await releaseFirst.promise;
          return operationalSettings();
        }),
      };
      const secondSettings: TestSettingsService = {
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue(operationalSettings()),
      };
      const engineA = buildEngine(prismaA, auditA, branchId, firstSettings);
      const engineB = buildEngine(prismaB, auditB, branchId, secondSettings);

      const olderActive = engineA.runAllChecks({
        throwOnFailure: true,
        now: t1,
      });
      await firstEntered.promise;

      await expect(
        engineB.runAllChecks({ throwOnFailure: true, now: t1 }),
      ).resolves.toMatchObject({ checked: 0, failed: 0, superseded: 1 });
      expect(secondSettings.ensureBranchSettings).not.toHaveBeenCalled();

      await expect(
        engineB.runAllChecks({ throwOnFailure: true, now: t2 }),
      ).resolves.toMatchObject({ checked: 1, failed: 0, superseded: 0 });
      const winner = await prismaA.operationalAlert.findFirstOrThrow({
        where: {
          tenantId,
          branchId,
          type: 'TABLE_DIRTY_TOO_LONG',
          entity: 'RestaurantTable',
          entityId: table.id,
          status: AlertStatus.OPEN,
        },
        select: { id: true, message: true, updatedAt: true },
      });
      expect(winner.message).toContain('40 min');

      releaseFirst.resolve();
      await expect(olderActive).resolves.toMatchObject({
        checked: 0,
        failed: 0,
        superseded: 1,
      });
      await expect(
        prismaA.operationalAlert.findUniqueOrThrow({
          where: { id: winner.id },
          select: { message: true, updatedAt: true },
        }),
      ).resolves.toEqual({
        message: winner.message,
        updatedAt: winner.updatedAt,
      });
      await expect(
        prismaA.operationalAlert.count({
          where: {
            tenantId,
            branchId,
            type: 'TABLE_DIRTY_TOO_LONG',
            entityId: table.id,
          },
        }),
      ).resolves.toBe(1);
    },
  );

  function buildEngine(
    prisma: PrismaService,
    audit: Pick<AuditLogService, 'createWithin'>,
    branchId: string,
    settingsOverride?: TestSettingsService,
  ): AlertsEngineService {
    const scopedPrisma = scopeBranchEnumeration(prisma, tenantId, branchId);
    const realtime = { emitToBranch: jest.fn() };
    const settings =
      settingsOverride ??
      ({
        ensureBranchSettings: jest
          .fn()
          .mockResolvedValue(operationalSettings()),
      } satisfies TestSettingsService);
    const alerts = new OperationalAlertsService(
      prisma,
      audit as AuditLogService,
      realtime as never,
      settings as never,
    );
    const engine = new AlertsEngineService(
      { get: jest.fn() } as unknown as ConfigService,
      scopedPrisma,
      settings as never,
      alerts,
      audit as AuditLogService,
      // Conta sem pressao de comandos ambiguos: este arquivo julga a FRONTEIRA
      // TRANSACIONAL da varredura (rollback, cerca, exclusividade de slot), e um
      // alerta a mais nascendo no meio mudaria o que cada teste conta.
      // `checkIdempotencyPressure` tem prova propria no spec unitario.
      {
        ambiguousLoad: jest.fn(() =>
          Promise.resolve({ count: 0, limit: 10_000, ratio: 0 }),
        ),
      } as never,
    );
    Object.defineProperty(engine, '__integrationAlerts', { value: alerts });
    return engine;
  }

  async function createBranch(): Promise<string> {
    const branchId = randomUUID();
    await prismaA.branch.create({
      data: {
        id: branchId,
        tenantId,
        name: 'Alerts transaction branch',
        slug: `alerts-transaction-${randomUUID()}`,
      },
    });
    return branchId;
  }

  function auditCount(action: string, entityId: string) {
    return prismaA.auditLog.count({
      where: { tenantId, action, entityId },
    });
  }

  async function claimOrThrow(
    engine: AlertsEngineService,
    branchId: string,
    now: Date,
  ): Promise<TestBranchScanClaim> {
    const claim = await internals(engine).claimBranchScan(
      tenantId,
      branchId,
      now,
    );
    if (!claim) throw new Error('Expected integration scan claim');
    return claim;
  }
});

function internals(service: AlertsEngineService): AlertsEngineInternals {
  return service as unknown as AlertsEngineInternals;
}

function alertsOf(service: AlertsEngineService): OperationalAlertsService {
  return (
    service as unknown as { __integrationAlerts: OperationalAlertsService }
  ).__integrationAlerts;
}

function reservationSettings(): ReservationSettings {
  return {
    reservationArrivalToleranceMinutes: 15,
    reservationNoShowAfterMinutes: 30,
  };
}

function operationalSettings() {
  return {
    enableOperationalAlerts: true,
    lateOrderThresholdMinutes: 20,
    criticalOrderThresholdMinutes: 35,
    occupiedTableAlertMinutes: 120,
    waitingPaymentAlertMinutes: 15,
    dirtyTableAlertMinutes: 10,
    lowStockAlertEnabled: true,
    ...reservationSettings(),
  };
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function auditThatThrowsAfterInsert(
  audit: AuditLogService,
  actionToFail: string,
): Pick<AuditLogService, 'createWithin'> {
  let pendingFailure = true;
  return {
    createWithin: async (
      tx: Prisma.TransactionClient | PrismaService,
      input: CreateAuditLogInput,
    ) => {
      const inserted = await audit.createWithin(tx, input);
      if (pendingFailure && input.action === actionToFail) {
        pendingFailure = false;
        throw new Error('SIMULATED_AUDIT_FAILURE_AFTER_INSERT');
      }
      return inserted;
    },
  };
}

function scopeBranchEnumeration(
  prisma: PrismaService,
  tenantId: string,
  branchId: string,
): PrismaService {
  return new Proxy(prisma, {
    get(target, property) {
      if (property === 'branch') {
        return {
          findMany: jest.fn().mockResolvedValue([{ id: branchId, tenantId }]),
        };
      }
      const value = Reflect.get(target, property, target) as unknown;
      if (typeof value !== 'function') return value;
      const callable = value as (...args: unknown[]) => unknown;
      return (...args: unknown[]): unknown =>
        Reflect.apply(callable, target, args);
    },
  });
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
