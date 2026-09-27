import { randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { Prisma } from '@prisma/client';
import type { AuditLogService } from '../audit/audit.service';
import type { JwtPayload } from '../auth/auth.types';
import { CourierDataSubjectService } from '../couriers/courier-data-subject.service';
import type { RealtimeService } from '../realtime/realtime.service';
import { PrismaService } from '../database/prisma.service';
import {
  defineTenantIntegrationTest,
  TenantIntegrationHarness,
  type TenantScopedFixture,
} from '../testing/tenant-integration-harness';
import type { CourierRunContext } from './courier-link.guard';
import { CourierJourneyService } from './courier-journey.service';
import {
  COURIER_TRACKING_CONSENT_VERSION,
  readTraceLeg,
} from './courier-journey';
import { hashRunToken } from './courier-run';
import {
  RetentionService,
  retentionPurgeConfirmation,
} from '../data-retention/retention.service';
import { RETENTION_SCHEDULER_SYSTEM_SCOPE } from '../data-retention/retention.monitor';
import {
  TenantLifecycleService,
  tenantLifecycleConfirmation,
} from '../tenants/tenant-lifecycle.service';

jest.setTimeout(60_000);

describe('observed courier journey on PostgreSQL', () => {
  const harness = new TenantIntegrationHarness();
  let prisma: PrismaService;
  let service: CourierJourneyService;
  let run: CourierRunContext;
  let tenantId: string;
  let first: string;
  let second: string;
  let now: Date;
  const fixture: TenantScopedFixture = {
    runInTenant: (fn) => harness.runInTenant(tenantId, fn),
  };
  const ti = defineTenantIntegrationTest(() => fixture);
  const at = (seconds: number) => new Date(now.getTime() + seconds * 1_000);
  const sample = (seconds: number, step = seconds / 30) => ({
    lat: -23.55,
    lng: -46.62 + step * 0.001,
    accuracyMeters: 5,
    recordedAt: at(seconds).toISOString(),
  });
  const traces = () =>
    prisma.courierDeliveryTrace.findMany({
      where: { tenantId, branchId: run.branchId, courierId: run.courierId },
      orderBy: { createdAt: 'asc' },
    });

  beforeAll(async () => {
    if (
      !process.env.DATABASE_URL ||
      !/^mawall_test_[a-z0-9_]+$/i.test(process.env.TEST_DATABASE_NAME ?? '')
    )
      throw new Error('Disposable test database required');
    const values: Record<string, unknown> = {
      DATABASE_URL: process.env.DATABASE_URL,
      DATABASE_POOL_SIZE: 4,
      NODE_ENV: 'test',
    };
    prisma = harness.createPrisma({
      get: (key: string, fallback?: unknown) => values[key] ?? fallback,
      getOrThrow: (key: string) => values[key],
    } as ConfigService);
    await prisma.onModuleInit();
    service = new CourierJourneyService(prisma);
  });

  beforeEach(async () => {
    tenantId = randomUUID();
    now = new Date();
    await harness.createTenant(prisma, {
      data: {
        id: tenantId,
        name: 'Journey tests',
        slug: `journey-${tenantId}`,
      },
    });
    await fixture.runInTenant(async () => {
      const branch = await prisma.branch.create({
        data: {
          tenantId,
          name: 'Base',
          slug: 'base',
          latitude: -23.55,
          longitude: -46.63,
        },
      });
      const courier = await prisma.courier.create({
        data: {
          tenantId,
          branchId: branch.id,
          name: 'Courier',
          isActive: true,
          status: 'ON_ROUTE',
        },
      });
      const token = await prisma.courierRunToken.create({
        data: {
          tenantId,
          branchId: branch.id,
          courierId: courier.id,
          tokenHash: hashRunToken(randomUUID()),
          expiresAt: at(86_400),
        },
      });
      run = {
        tenantId,
        branchId: branch.id,
        courierId: courier.id,
        linkId: token.id,
      };
      const createDelivery = (sequence: number) =>
        prisma.deliveryOrder.create({
          data: {
            tenantId,
            branchId: branch.id,
            courierId: courier.id,
            code: `D-${sequence}`,
            routeSeq: sequence,
            customerName: 'Private customer',
            addressLine: 'Private street',
            phone: '11999999999',
            neighborhood: 'Centro',
            latitude: -23.55,
            longitude: -46.61,
            status: 'DISPATCHED',
            dispatchedAt: at(-60),
            distanceMeters: 1_000,
            plannedLegMeters: 1_100,
            totalTravelMeters: 2_400,
            returnDistanceMeters: 1_300,
            routeGeometry: [
              [-46.62, -23.55],
              [-46.61, -23.55],
            ],
            returnGeometry: [
              [-46.61, -23.55],
              [-46.63, -23.55],
            ],
            routeSource: 'mapbox',
            deliveryFeeCents: 500,
            totalCents: 5_000,
          },
        });
      first = (await createDelivery(1)).id;
      second = (await createDelivery(2)).id;
    });
  });

  afterEach(async () =>
    fixture.runInTenant(async () => {
      await prisma.courierDeliveryTrace.deleteMany({ where: { tenantId } });
      await prisma.deliveryOrder.deleteMany({ where: { tenantId } });
      await prisma.courierRunToken.deleteMany({ where: { tenantId } });
      await prisma.courier.deleteMany({ where: { tenantId } });
      await prisma.dataRetentionRun.deleteMany({ where: { tenantId } });
      await prisma.tenant.deleteMany({ where: { id: tenantId } });
    }),
  );
  afterAll(async () => prisma.onModuleDestroy());

  ti(
    'does not inherit legacy location consent, rejects old notice and records only fresh opted-in samples',
    async () => {
      await service.record(run, sample(0), at(0));
      expect(await traces()).toEqual([]);
      expect(await service.tracking(run)).toMatchObject({
        enabled: false,
        retentionDays: 30,
      });
      await expect(
        service.setTracking(
          run,
          { enabled: true, consentVersion: 'old' },
          at(0),
        ),
      ).rejects.toThrow();
      await service.setTracking(
        run,
        { enabled: true, consentVersion: COURIER_TRACKING_CONSENT_VERSION },
        at(0),
      );
      await service.record(run, { lat: -23.55, lng: -46.62 }, at(0));
      await service.record(run, sample(-1), at(0));
      expect(await traces()).toEqual([]);
      await service.record(run, sample(0), at(0));
      expect(await traces()).toHaveLength(1);
    },
  );

  ti(
    'assigns each sample to one leg and puts return only on the final stop without changing pay inputs',
    async () => {
      await service.setTracking(
        run,
        { enabled: true, consentVersion: COURIER_TRACKING_CONSENT_VERSION },
        at(0),
      );
      await service.record(run, sample(0), at(0));
      await service.record(run, sample(30), at(30));
      await prisma.deliveryOrder.updateMany({
        where: { id: first, tenantId, branchId: run.branchId },
        data: {
          status: 'DELIVERED',
          courierReportedDeliveredAt: at(31),
          deliveredAt: at(31),
        },
      });
      await service.record(run, sample(30), at(40));
      expect(await traces()).toHaveLength(1);
      await service.record(run, sample(60), at(60));
      await service.record(run, sample(90), at(90));
      await prisma.deliveryOrder.updateMany({
        where: { id: second, tenantId, branchId: run.branchId },
        data: {
          status: 'DELIVERED',
          courierReportedDeliveredAt: at(91),
          deliveredAt: at(91),
        },
      });
      await service.record(run, sample(90), at(100));
      expect(
        readTraceLeg(
          (await traces()).find((row) => row.deliveryId === second)!.returning,
        ).points,
      ).toHaveLength(0);
      await service.record(run, sample(120), at(120));
      await service.record(run, sample(150), at(150));
      const rows = await traces();
      expect(rows).toHaveLength(2);
      const one = rows.find((row) => row.deliveryId === first)!;
      const two = rows.find((row) => row.deliveryId === second)!;
      expect(readTraceLeg(one.outbound).points).toHaveLength(2);
      expect(readTraceLeg(one.returning).points).toHaveLength(0);
      expect(readTraceLeg(two.outbound).points).toHaveLength(2);
      expect(readTraceLeg(two.returning).points).toHaveLength(2);
      const money = await prisma.deliveryOrder.findMany({
        where: { tenantId, branchId: run.branchId },
        select: {
          distanceMeters: true,
          totalTravelMeters: true,
          deliveryFeeCents: true,
          totalCents: true,
          settledAt: true,
        },
      });
      expect(money).toEqual(
        Array.from({ length: 2 }, () => ({
          distanceMeters: 1_000,
          totalTravelMeters: 2_400,
          deliveryFeeCents: 500,
          totalCents: 5_000,
          settledAt: null,
        })),
      );
      await prisma.deliveryOrder.updateMany({
        where: { tenantId, branchId: run.branchId },
        data: { courierReportedReturnAt: at(160) },
      });
      await service.record(run, sample(180), at(180));
      expect(
        readTraceLeg(
          (await traces()).find((row) => row.deliveryId === second)!.returning,
        ).points,
      ).toHaveLength(2);
    },
  );

  ti(
    'revocation stops appends immediately and renewed consent cannot join across the pause',
    async () => {
      await service.setTracking(
        run,
        { enabled: true, consentVersion: COURIER_TRACKING_CONSENT_VERSION },
        at(0),
      );
      await service.record(run, sample(0), at(0));
      await Promise.all([
        service.record(run, sample(30), at(30)),
        service.setTracking(
          run,
          { enabled: false, consentVersion: COURIER_TRACKING_CONSENT_VERSION },
          at(31),
        ),
      ]);
      const afterRevoke = readTraceLeg((await traces())[0].outbound).points
        .length;
      await service.record(run, sample(60), at(60));
      expect(readTraceLeg((await traces())[0].outbound).points).toHaveLength(
        afterRevoke,
      );
      await service.setTracking(
        run,
        { enabled: true, consentVersion: COURIER_TRACKING_CONSENT_VERSION },
        at(61),
      );
      await service.record(run, sample(90), at(90));
      const leg = readTraceLeg((await traces())[0].outbound);
      expect(leg.points.at(-1)?.segment).toBe(1);
      expect(leg.gaps).toBe(1);
    },
  );

  ti(
    'private journey reads are scoped and expire; planned geometry is never mislabeled as observed',
    async () => {
      const result = await service.readJourney(run, first, at(0));
      expect(result.planned.source).toBe('mapbox');
      expect(result.origin).toEqual({ lat: -23.55, lng: -46.62 });
      expect(result.observed).toMatchObject({
        totalMeters: 0,
        completeness: 'none',
        affectsPay: false,
      });
      const serialized = JSON.stringify(result);
      for (const privateValue of [
        'Private customer',
        'Private street',
        '11999999999',
      ])
        expect(serialized).not.toContain(privateValue);
      await expect(
        service.readJourney({ ...run, courierId: randomUUID() }, first, at(0)),
      ).rejects.toThrow();
      await expect(
        service.readJourney({ ...run, branchId: randomUUID() }, first, at(0)),
      ).rejects.toThrow();
      await expect(
        service.readJourney(run, first, at(31 * 86_400)),
      ).rejects.toThrow();
      await service.setTracking(
        run,
        { enabled: true, consentVersion: COURIER_TRACKING_CONSENT_VERSION },
        at(0),
      );
      await service.record(run, sample(0), at(0));
      await prisma.courierDeliveryTrace.updateMany({
        where: { tenantId, branchId: run.branchId },
        data: { createdAt: at(-31 * 86_400) },
      });
      expect(
        (await service.readJourney(run, first, at(0))).observed.completeness,
      ).toBe('none');
    },
  );

  ti(
    'revoked tokens and inactive couriers cannot record observed routes',
    async () => {
      await service.setTracking(
        run,
        { enabled: true, consentVersion: COURIER_TRACKING_CONSENT_VERSION },
        at(0),
      );
      await prisma.courier.updateMany({
        where: { id: run.courierId, tenantId, branchId: run.branchId },
        data: { isActive: false },
      });
      await service.record(run, sample(0), at(0));
      expect(await traces()).toEqual([]);
      await prisma.courier.updateMany({
        where: { id: run.courierId, tenantId, branchId: run.branchId },
        data: { isActive: true },
      });
      await prisma.courierRunToken.updateMany({
        where: { id: run.linkId, tenantId, branchId: run.branchId },
        data: { revokedAt: at(1) },
      });
      await service.record(run, sample(30), at(30));
      expect(await traces()).toEqual([]);
    },
  );

  ti(
    'concurrent devices cannot overwrite a newer sample or double count distance',
    async () => {
      await service.setTracking(
        run,
        { enabled: true, consentVersion: COURIER_TRACKING_CONSENT_VERSION },
        at(0),
      );
      await service.record(run, sample(0), at(0));
      await Promise.all([
        service.record(run, sample(60), at(60)),
        service.record(run, sample(30), at(30)),
      ]);
      const leg = readTraceLeg((await traces())[0].outbound);
      expect(leg.points.at(-1)?.at).toBe(at(60).toISOString());
      expect(leg.points.length).toBeGreaterThanOrEqual(2);
      expect(leg.points.length).toBeLessThanOrEqual(3);
      expect(leg.meters).toBeGreaterThan(200);
      expect(leg.meters).toBeLessThan(210);
    },
  );

  ti(
    'the database refuses a trace bound to a delivery of a different branch',
    async () => {
      await expect(
        prisma.courierDeliveryTrace.create({
          data: {
            tenantId,
            branchId: randomUUID(),
            courierId: run.courierId,
            deliveryId: first,
            outbound: {},
            returning: {},
          },
        }),
      ).rejects.toMatchObject({ code: 'P2003' });
    },
  );

  ti(
    'the return belongs to the last actual delivery when stops close out of planned order',
    async () => {
      await service.setTracking(
        run,
        { enabled: true, consentVersion: COURIER_TRACKING_CONSENT_VERSION },
        at(0),
      );
      await prisma.deliveryOrder.updateMany({
        where: { id: second, tenantId, branchId: run.branchId },
        data: {
          status: 'DELIVERED',
          courierReportedDeliveredAt: at(60),
          deliveredAt: at(60),
        },
      });
      await prisma.deliveryOrder.updateMany({
        where: { id: first, tenantId, branchId: run.branchId },
        data: {
          status: 'DELIVERED',
          courierReportedDeliveredAt: at(100),
          deliveredAt: at(100),
        },
      });
      await service.record(run, sample(90), at(120));
      expect(await traces()).toEqual([]);
      await service.record(run, sample(120), at(120));
      const rows = await traces();
      expect(rows).toHaveLength(1);
      expect(rows[0].deliveryId).toBe(first);
      expect(readTraceLeg(rows[0].returning).points).toHaveLength(1);
    },
  );

  for (const erasure of ['courier', 'tenant'] as const)
    ti(
      `${erasure} anonymization waits for an in-flight fix and removes its route before completing`,
      async () => {
        await service.setTracking(
          run,
          { enabled: true, consentVersion: COURIER_TRACKING_CONSENT_VERSION },
          at(0),
        );
        let releaseSample!: () => void;
        let sampleLoaded!: () => void;
        const resume = new Promise<void>((resolve) => {
          releaseSample = resolve;
        });
        const loaded = new Promise<void>((resolve) => {
          sampleLoaded = resolve;
        });
        const pausedRecorder = new CourierJourneyService({
          $transaction: (
            callback: (tx: Prisma.TransactionClient) => Promise<void>,
          ) =>
            prisma.$transaction(async (tx) =>
              callback(
                new Proxy(tx, {
                  get(target, property) {
                    if (property !== 'deliveryOrder')
                      return Reflect.get(target, property) as unknown;
                    return new Proxy(target.deliveryOrder, {
                      get(deliveries, operation) {
                        if (operation !== 'findMany')
                          return Reflect.get(deliveries, operation) as unknown;
                        return async (
                          args: Prisma.DeliveryOrderFindManyArgs,
                        ) => {
                          const result = await deliveries.findMany(args);
                          sampleLoaded();
                          await resume;
                          return result;
                        };
                      },
                    });
                  },
                }),
              ),
            ),
        } as unknown as PrismaService);
        const recording = pausedRecorder.record(run, sample(0), at(0));
        await loaded;
        // A manager closes the trip while a previously valid GPS request is in flight.
        await prisma.deliveryOrder.updateMany({
          where: { tenantId, branchId: run.branchId },
          data: {
            status: 'DELIVERED',
            deliveredAt: at(1),
            returnedAt: at(2),
          },
        });
        const audit = {
          createWithin: jest.fn().mockResolvedValue({}),
          create: jest.fn().mockResolvedValue({}),
        } as unknown as AuditLogService;
        const realtime = {
          emitToBranch: jest.fn(),
        } as unknown as RealtimeService;
        if (erasure === 'tenant') {
          await prisma.tenant.updateMany({
            where: { id: tenantId },
            data: { lifecycleStatus: 'INACTIVE' },
          });
        }
        let reachedErasure!: (phase: 'locked' | 'unlocked-delete') => void;
        const erasureReady = new Promise<'locked' | 'unlocked-delete'>(
          (resolve) => {
            reachedErasure = resolve;
          },
        );
        const erasurePrisma = new Proxy(prisma, {
          get(target, property) {
            if (property !== '$transaction')
              return Reflect.get(target, property) as unknown;
            return (
              callback: (tx: Prisma.TransactionClient) => Promise<unknown>,
              options?: { maxWait?: number; timeout?: number },
            ) =>
              target.$transaction(
                async (tx) =>
                  callback(
                    new Proxy(tx, {
                      get(transaction, field) {
                        if (field === '$queryRaw')
                          return (
                            ...args: Parameters<
                              Prisma.TransactionClient['$queryRaw']
                            >
                          ) => {
                            // The recorder is still paused while holding this same PG lock.
                            reachedErasure('locked');
                            return transaction.$queryRaw(...args);
                          };
                        if (field === 'courierRunToken')
                          return new Proxy(transaction.courierRunToken, {
                            get(tokens, operation) {
                              if (operation !== 'deleteMany')
                                return Reflect.get(
                                  tokens,
                                  operation,
                                ) as unknown;
                              return (
                                args: Prisma.CourierRunTokenDeleteManyArgs,
                              ) => {
                                reachedErasure('unlocked-delete');
                                return tokens.deleteMany(args);
                              };
                            },
                          });
                        return Reflect.get(transaction, field) as unknown;
                      },
                    }),
                  ),
                options,
              );
          },
        });
        const erasing =
          erasure === 'courier'
            ? new CourierDataSubjectService(
                erasurePrisma,
                audit,
                realtime,
              ).anonymize(
                {
                  tenantId,
                  branchId: run.branchId,
                  sub: 'test-manager',
                } as JwtPayload,
                run.courierId,
                {
                  confirmation: 'Courier',
                  reason: 'Courier requested erasure after returning.',
                },
              )
            : new TenantLifecycleService(
                erasurePrisma,
                audit,
                harness.tenantContext,
                realtime,
              ).anonymize({
                tenantId,
                actorEmail: 'operator@example.test',
                actorUserId: 'test-manager',
                reason:
                  'Restaurant requested erasure after closing its account.',
                confirmation: tenantLifecycleConfirmation('ANONYMIZE', {
                  id: tenantId,
                  slug: `journey-${tenantId}`,
                }),
              });
        let erasurePhase: 'locked' | 'unlocked-delete';
        try {
          // A missing lock reaches DELETE first and fails the assertion below;
          // failures before the boundary also release the paused transaction.
          erasurePhase = await Promise.race([
            erasureReady,
            erasing.then(() => 'unlocked-delete' as const),
          ]);
        } finally {
          releaseSample();
        }
        await Promise.all([recording, erasing]);
        expect(erasurePhase).toBe('locked');
        expect(await traces()).toEqual([]);
        expect(
          await prisma.courierRunToken.count({
            where: {
              tenantId,
              branchId: run.branchId,
              courierId: run.courierId,
            },
          }),
        ).toBe(0);
        await service.record(run, sample(30), at(30));
        expect(await traces()).toEqual([]);
      },
    );

  ti(
    'the existing retention engine deletes expired GPS rows and preserves current deliveries',
    async () => {
      await service.setTracking(
        run,
        { enabled: true, consentVersion: COURIER_TRACKING_CONSENT_VERSION },
        at(0),
      );
      await service.record(run, sample(0), at(0));
      await prisma.courierDeliveryTrace.updateMany({
        where: { tenantId, branchId: run.branchId },
        data: { createdAt: at(-31 * 86_400) },
      });
      const scope = { tenantId, branchId: run.branchId };
      const retention = new RetentionService(prisma, () => now);
      const result = await harness.tenantContext.runWithSystemScope(
        RETENTION_SCHEDULER_SYSTEM_SCOPE,
        () =>
          retention.purge({
            ...scope,
            requestedBy: 'courier-retention-test',
            dataClass: 'PERSONAL_INTAKE',
            batchSize: 100,
            purgeEnabled: true,
            confirmation: retentionPurgeConfirmation(scope, 'PERSONAL_INTAKE'),
          }),
      );
      expect(result.deletedByResource['courier-delivery-trace']).toBe(1);
      expect(await traces()).toEqual([]);
      expect(
        await prisma.deliveryOrder.count({
          where: { tenantId, branchId: run.branchId },
        }),
      ).toBe(2);
      expect(await service.tracking(run)).toMatchObject({ enabled: true });
    },
  );
});
