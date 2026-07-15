import { UsageReservationStatus } from '@prisma/client';
import { UsageReservationsService } from './usage-reservations.service';

describe('UsageReservationsService period and replay invariants', () => {
  const currentPeriodStart = new Date(Date.now() - 24 * 60 * 60_000);
  const currentPeriodEnd = new Date(Date.now() + 24 * 60 * 60_000);
  const future = new Date(Date.now() + 60_000);

  function service(tx: Record<string, unknown>, entitlement: object = {}) {
    const prisma = {
      $transaction: jest.fn((operation: (client: unknown) => unknown) =>
        operation(tx),
      ),
    };
    const entitlements = {
      resolveWithin: jest.fn().mockResolvedValue({
        enabled: true,
        limit: 100,
        subscriptionId: 'subscription-current',
        periodStart: currentPeriodStart,
        periodEnd: currentPeriodEnd,
        ...entitlement,
      }),
    };
    return new UsageReservationsService(prisma as never, entitlements as never);
  }

  it('rejects finalization replay with a different actual quantity', async () => {
    const tx = {
      $queryRaw: jest.fn(),
      usageReservation: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'reservation-1',
          status: UsageReservationStatus.FINALIZED,
          actual: 1,
        }),
      },
    };
    await expect(
      expectResponseCode(
        service(tx).finalize('tenant-1', 'metric', 'key-1', 2),
        'USAGE_FINALIZATION_MISMATCH',
      ),
    ).resolves.toBeUndefined();
  });

  it('does not reactivate an expired reservation from an old renewal period', async () => {
    const tx = {
      $queryRaw: jest.fn(),
      usageReservation: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'reservation-1',
          tenantId: 'tenant-1',
          branchId: null,
          subscriptionId: 'subscription-old',
          metric: 'metric',
          reservationKey: 'key-1',
          reserved: 1,
          status: UsageReservationStatus.EXPIRED,
          periodStart: new Date(
            currentPeriodStart.getTime() - 2 * 24 * 60 * 60_000,
          ),
          periodEnd: new Date(currentPeriodStart.getTime() - 24 * 60 * 60_000),
          expiresAt: new Date(Date.now() - 60_000),
        }),
      },
    };
    await expectResponseCode(
      service(tx).reserveForCurrentPeriod({
        tenantId: 'tenant-1',
        metric: 'metric',
        reservationKey: 'key-1',
        quantity: 1,
        expiresAt: future,
      }),
      'USAGE_RESERVATION_PERIOD_EXPIRED',
    );
  });

  it('does not reuse an active reservation after the subscription period changes', async () => {
    const tx = {
      $queryRaw: jest.fn(),
      usageReservation: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'reservation-1',
          branchId: null,
          subscriptionId: 'subscription-old',
          reserved: 1,
          status: UsageReservationStatus.ACTIVE,
          periodStart: new Date(
            currentPeriodStart.getTime() - 2 * 24 * 60 * 60_000,
          ),
          periodEnd: new Date(currentPeriodStart.getTime() - 24 * 60 * 60_000),
          expiresAt: future,
        }),
      },
    };
    await expectResponseCode(
      service(tx).reserveForCurrentPeriod({
        tenantId: 'tenant-1',
        metric: 'metric',
        reservationKey: 'key-1',
        quantity: 1,
        expiresAt: future,
      }),
      'USAGE_RESERVATION_PERIOD_EXPIRED',
    );
  });

  it('writes subscription and original period identity into the usage event', async () => {
    const reservation = {
      id: 'reservation-1',
      tenantId: 'tenant-1',
      branchId: 'branch-1',
      subscriptionId: 'subscription-1',
      metric: 'metric',
      reservationKey: 'key-1',
      reserved: 2,
      actual: null,
      status: UsageReservationStatus.ACTIVE,
      periodStart: new Date('2026-07-15T00:00:00.000Z'),
      periodEnd: new Date('2026-08-15T00:00:00.000Z'),
    };
    let capturedUpsert: UsageEventUpsertInput | undefined;
    const upsert = jest.fn((input: UsageEventUpsertInput) => {
      capturedUpsert = input;
      return Promise.resolve({});
    });
    const tx = {
      $queryRaw: jest.fn(),
      usageReservation: {
        findUnique: jest.fn().mockResolvedValue(reservation),
        update: jest.fn().mockResolvedValue({
          ...reservation,
          status: UsageReservationStatus.FINALIZED,
          actual: 2,
        }),
      },
      usageEvent: { upsert },
    };
    await service(tx).finalize('tenant-1', 'metric', 'key-1', 2, {
      requestKind: 'partner',
    });
    expect(capturedUpsert?.create.subscriptionId).toBe('subscription-1');
    expect(capturedUpsert?.create.periodStart).toEqual(reservation.periodStart);
    expect(capturedUpsert?.create.periodEnd).toEqual(reservation.periodEnd);
    const metadata = capturedUpsert?.create.metadata;
    if (!isRecord(metadata)) throw new Error('Expected usage event metadata');
    expect(metadata).toMatchObject({
      requestKind: 'partner',
      commercialSubscriptionId: 'subscription-1',
      commercialPeriodStart: '2026-07-15T00:00:00.000Z',
      commercialPeriodEnd: '2026-08-15T00:00:00.000Z',
      commercialReservationKey: 'key-1',
    });
  });

  it('enforces a server-supplied daily window inside the subscription period', async () => {
    const periodStart = new Date(Date.now() - 60 * 60_000);
    const periodEnd = new Date(Date.now() + 23 * 60 * 60_000);
    const aggregate = jest.fn(
      (input: { where: Record<string, unknown>; _sum: { quantity: true } }) => {
        void input;
        return Promise.resolve({ _sum: { quantity: 3 } });
      },
    );
    const create = jest.fn((input: { data: Record<string, unknown> }) =>
      Promise.resolve({
        id: 'reservation-daily',
        status: 'ACTIVE',
        ...input.data,
      }),
    );
    const tx = {
      $queryRaw: jest.fn(),
      usageEvent: {
        aggregate,
      },
      usageReservation: {
        findUnique: jest.fn().mockResolvedValue(null),
        aggregate: jest.fn().mockResolvedValue({ _sum: { reserved: 2 } }),
        create,
      },
    };

    await expect(
      service(tx, { limit: 20 }).reserveForWindow(
        {
          tenantId: 'tenant-1',
          branchId: 'branch-1',
          metric: 'ai.cost.daily.cents',
          reservationKey: 'server-generated-key',
          quantity: 10,
          expiresAt: new Date(Date.now() + 60_000),
        },
        { periodStart, periodEnd },
      ),
    ).resolves.toMatchObject({
      metric: 'ai.cost.daily.cents',
      periodStart,
      periodEnd,
      reserved: 10,
    });
    const aggregateCall = aggregate.mock.calls[0]?.[0];
    const createCall = create.mock.calls[0]?.[0];
    expect(aggregateCall).toMatchObject({
      where: { periodStart, periodEnd },
      _sum: { quantity: true },
    });
    expect(createCall).toMatchObject({
      data: { periodStart, periodEnd },
    });
  });

  it('rejects late finalization after another reservation consumed the freed quota', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-07-14T12:00:00.000Z'));
    try {
      const reservations = new Map<string, TestReservation>();
      const usageUpsert = jest.fn((input: unknown) => {
        void input;
        return Promise.resolve({});
      });
      const tx = {
        $queryRaw: jest.fn(),
        usageEvent: {
          aggregate: jest.fn().mockResolvedValue({ _sum: { quantity: 0 } }),
          upsert: usageUpsert,
        },
        usageReservation: {
          findUnique: jest.fn((input: ReservationLookup) => {
            const { where } = input;
            const key = where.tenantId_metric_reservationKey.reservationKey;
            return Promise.resolve(reservations.get(key) ?? null);
          }),
          aggregate: jest.fn().mockImplementation(() =>
            Promise.resolve({
              _sum: {
                reserved: [...reservations.values()]
                  .filter(
                    (entry) =>
                      entry.status === UsageReservationStatus.ACTIVE &&
                      entry.expiresAt > new Date(),
                  )
                  .reduce((total, entry) => total + entry.reserved, 0),
              },
            }),
          ),
          create: jest.fn((input: { data: ReservationCreateData }) => {
            const { data } = input;
            const created: TestReservation = {
              id: `reservation-${reservations.size + 1}`,
              actual: null,
              finalizedAt: null,
              status: UsageReservationStatus.ACTIVE,
              ...data,
            };
            reservations.set(data.reservationKey, created);
            return Promise.resolve(created);
          }),
          update: jest.fn(
            (input: {
              where: { id: string };
              data: Partial<TestReservation>;
            }) => {
              const { where, data } = input;
              const entry = [...reservations.entries()].find(
                ([, value]) => value.id === where.id,
              );
              if (!entry) throw new Error('reservation not found');
              const updated = { ...entry[1], ...data };
              reservations.set(entry[0], updated);
              return Promise.resolve(updated);
            },
          ),
        },
      };
      const prisma = {
        $transaction: jest.fn((operation: (client: unknown) => unknown) =>
          operation(tx),
        ),
      };
      const entitlements = {
        resolveWithin: jest.fn().mockResolvedValue({
          enabled: true,
          limit: 1,
          subscriptionId: 'subscription-1',
          periodStart: new Date('2026-07-01T00:00:00.000Z'),
          periodEnd: new Date('2026-08-01T00:00:00.000Z'),
        }),
      };
      const usage = new UsageReservationsService(
        prisma as never,
        entitlements as never,
      );
      await usage.reserveForCurrentPeriod({
        tenantId: 'tenant-1',
        metric: 'metric',
        reservationKey: 'operation-a',
        quantity: 1,
        expiresAt: new Date('2026-07-14T12:00:01.000Z'),
      });
      jest.setSystemTime(new Date('2026-07-14T12:00:02.000Z'));
      await expect(
        usage.reserveForCurrentPeriod({
          tenantId: 'tenant-1',
          metric: 'metric',
          reservationKey: 'operation-b',
          quantity: 1,
          expiresAt: new Date('2026-07-14T12:01:00.000Z'),
        }),
      ).resolves.toMatchObject({ status: UsageReservationStatus.ACTIVE });
      await expectResponseCode(
        usage.finalize('tenant-1', 'metric', 'operation-a', 1),
        'USAGE_RESERVATION_EXPIRED',
      );
      expect(reservations.get('operation-a')).toMatchObject({
        status: UsageReservationStatus.EXPIRED,
      });
      expect(reservations.get('operation-b')).toMatchObject({
        status: UsageReservationStatus.ACTIVE,
      });
      expect(usageUpsert).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });
});

interface TestReservation {
  id: string;
  tenantId: string;
  branchId: string | null;
  subscriptionId: string;
  metric: string;
  reservationKey: string;
  reserved: number;
  actual: number | null;
  status: UsageReservationStatus;
  periodStart: Date;
  periodEnd: Date;
  expiresAt: Date;
  finalizedAt: Date | null;
}

interface UsageEventUpsertInput {
  create: {
    subscriptionId: string;
    periodStart: Date;
    periodEnd: Date;
    metadata: unknown;
  };
}

type ReservationCreateData = Omit<
  TestReservation,
  'id' | 'actual' | 'status' | 'finalizedAt'
>;

interface ReservationLookup {
  where: {
    tenantId_metric_reservationKey: {
      reservationKey: string;
    };
  };
}

async function expectResponseCode(
  operation: Promise<unknown>,
  expectedCode: string,
): Promise<void> {
  try {
    await operation;
  } catch (error: unknown) {
    if (!hasResponseCode(error)) throw error;
    expect(error.response.code).toBe(expectedCode);
    return;
  }
  throw new Error(`Expected operation to reject with ${expectedCode}`);
}

function hasResponseCode(
  value: unknown,
): value is { response: { code: unknown } } {
  if (!isRecord(value) || !isRecord(value.response)) return false;
  return 'code' in value.response;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
