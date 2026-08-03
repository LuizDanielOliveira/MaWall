import { Logger } from '@nestjs/common';
import { ReservationStatus, WaitlistStatus } from '@prisma/client';
import { BackgroundJobLeaseLostError } from '../background-jobs/background-job-lease.service';
import {
  AlertsEngineScanError,
  AlertsEngineService,
} from './alerts-engine.service';

const scheduledAt = new Date('2026-07-13T12:00:00.000Z');
const staleAt = new Date(scheduledAt.getTime() - 7 * 60 * 60_000);

type Watermark = {
  name: string;
  lastClaimedAt: Date;
  lastCompletedAt: Date | null;
};

type Lease = {
  name: string;
  ownerToken: string;
  fence: bigint;
  heartbeatAt: Date;
  leaseExpiresAt: Date;
};

type LeaseWrite = Omit<Lease, 'fence'> & { fence: bigint };

describe('AlertsEngineService queue semantics', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation();
  });

  afterEach(() => jest.restoreAllMocks());

  function build(options: {
    reservationCounts: number[];
    waitlistCounts?: number[];
    auditFailures?: number;
    channelConnections?: Array<{
      id: string;
      displayName: string;
      status: string;
    }>;
    channelBacklog?: Array<{
      connectionId: string;
      _min: { createdAt: Date | null };
      _count: { _all: number };
    }>;
  }) {
    const databaseNow = new Date('2026-07-13T11:59:00.000Z');
    let watermark: Watermark | null = null;
    let lease: Lease | null = null;
    const backgroundJobWatermark = {
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: { name: string; lastClaimedAt: Date };
          data: { lastCompletedAt: Date };
        }) => {
          if (
            !watermark ||
            watermark.name !== where.name ||
            watermark.lastClaimedAt.getTime() !== where.lastClaimedAt.getTime()
          ) {
            return Promise.resolve({ count: 0 });
          }
          const completedAt = data.lastCompletedAt;
          if (
            watermark.lastCompletedAt &&
            watermark.lastCompletedAt.getTime() >= completedAt.getTime()
          ) {
            return Promise.resolve({ count: 0 });
          }
          watermark.lastCompletedAt = completedAt;
          return Promise.resolve({ count: 1 });
        },
      ),
      findUnique: jest.fn(() => Promise.resolve(watermark)),
      upsert: jest.fn(
        ({
          create,
          update,
        }: {
          create: { name: string; lastClaimedAt: Date };
          update: { lastClaimedAt: Date };
        }) => {
          if (watermark) {
            watermark.lastClaimedAt = update.lastClaimedAt;
          } else {
            watermark = { ...create, lastCompletedAt: null };
          }
          return Promise.resolve(watermark);
        },
      ),
      update: jest.fn(({ data }: { data: { lastClaimedAt: Date } }) => {
        if (watermark) watermark.lastClaimedAt = data.lastClaimedAt;
        return Promise.resolve(watermark);
      }),
      delete: jest.fn(() => {
        const deleted = watermark;
        watermark = null;
        return Promise.resolve(deleted);
      }),
    };
    const backgroundJobLease = {
      findUnique: jest.fn(() => Promise.resolve(lease)),
      upsert: jest.fn(
        ({
          create,
          update,
        }: {
          create: LeaseWrite;
          update: Omit<LeaseWrite, 'name' | 'fence'> & {
            fence: { increment: bigint };
          };
        }) => {
          if (lease) {
            lease = {
              ...lease,
              ownerToken: update.ownerToken,
              fence: lease.fence + update.fence.increment,
              heartbeatAt: update.heartbeatAt,
              leaseExpiresAt: update.leaseExpiresAt,
            };
          } else {
            lease = { ...create };
          }
          return Promise.resolve({ fence: lease.fence });
        },
      ),
      updateMany: jest.fn(
        ({
          where,
          data,
        }: {
          where: {
            name: string;
            ownerToken: string;
            fence: bigint;
            leaseExpiresAt?: { gt: Date };
          };
          data: { heartbeatAt: Date; leaseExpiresAt: Date };
        }) => {
          if (
            !lease ||
            lease.name !== where.name ||
            lease.ownerToken !== where.ownerToken ||
            lease.fence !== where.fence ||
            (where.leaseExpiresAt?.gt &&
              lease.leaseExpiresAt.getTime() <=
                where.leaseExpiresAt.gt.getTime())
          ) {
            return Promise.resolve({ count: 0 });
          }
          lease.heartbeatAt = data.heartbeatAt;
          lease.leaseExpiresAt = data.leaseExpiresAt;
          return Promise.resolve({ count: 1 });
        },
      ),
    };
    const tx = {
      $queryRaw: jest.fn((query: unknown) => {
        const sql = Array.isArray(query)
          ? query.join('')
          : Array.isArray((query as { strings?: unknown[] })?.strings)
            ? (query as { strings: unknown[] }).strings.join('')
            : String(query);
        return Promise.resolve(
          sql.includes('CURRENT_TIMESTAMP')
            ? [{ now: new Date(databaseNow) }]
            : [{ locked: true }],
        );
      }),
      reservation: {
        updateMany: jest
          .fn()
          .mockImplementation(() =>
            Promise.resolve({ count: options.reservationCounts.shift() ?? 0 }),
          ),
      },
      waitlistEntry: {
        updateMany: jest
          .fn()
          .mockImplementation(() =>
            Promise.resolve({ count: options.waitlistCounts?.shift() ?? 0 }),
          ),
      },
      backgroundJobWatermark,
      backgroundJobLease,
    };
    const prisma = {
      branch: {
        findMany: jest
          .fn()
          .mockResolvedValue([{ id: 'branch-a', tenantId: 'tenant-a' }]),
      },
      kitchenTicket: { findMany: jest.fn().mockResolvedValue([]) },
      restaurantTable: { findMany: jest.fn().mockResolvedValue([]) },
      ingredient: { findMany: jest.fn().mockResolvedValue([]) },
      reservation: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'reservation-a',
            name: 'Guest',
            partySize: 2,
            startsAt: staleAt,
          },
        ]),
      },
      waitlistEntry: {
        findMany: jest.fn().mockResolvedValue(
          options.waitlistCounts
            ? [
                {
                  id: 'wait-a',
                  name: 'Guest',
                  quotedWaitMinutes: 30,
                  createdAt: staleAt,
                },
              ]
            : [],
        ),
      },
      integrationConnection: {
        findMany: jest.fn().mockResolvedValue(options.channelConnections ?? []),
      },
      providerCommandJournal: {
        groupBy: jest.fn().mockResolvedValue(options.channelBacklog ?? []),
      },
      backgroundJobWatermark,
      backgroundJobLease,
      $transaction: jest.fn((operation: (client: typeof tx) => unknown) =>
        operation(tx),
      ),
    };
    const settings = {
      enableOperationalAlerts: true,
      lateOrderThresholdMinutes: 15,
      criticalOrderThresholdMinutes: 30,
      occupiedTableAlertMinutes: 90,
      waitingPaymentAlertMinutes: 10,
      dirtyTableAlertMinutes: 10,
      lowStockAlertEnabled: true,
      reservationArrivalToleranceMinutes: 10,
      reservationNoShowAfterMinutes: 20,
    };
    const settingsService = {
      ensureBranchSettings: jest.fn().mockResolvedValue(settings),
    };
    const alerts = {
      createOrUpdate: jest.fn().mockResolvedValue({ id: 'alert-a' }),
      resolveStale: jest.fn().mockResolvedValue(0),
      publishUpsert: jest.fn(),
      publishResolvedStale: jest.fn(),
    };
    let failures = options.auditFailures ?? 0;
    const audit = {
      createWithin: jest.fn((txInput: unknown, auditInput: unknown) => {
        void txInput;
        void auditInput;
        if (failures > 0) {
          failures -= 1;
          return Promise.reject(new Error('audit unavailable'));
        }
        return Promise.resolve({});
      }),
    };
    const service = new AlertsEngineService(
      { get: jest.fn((_key: string, fallback: unknown) => fallback) } as never,
      prisma as never,
      settingsService as never,
      alerts as never,
      audit as never,
    );
    return { service, prisma, tx, audit, alerts };
  }

  it('faz CAS e auditoria atomica uma unica vez em dupla execucao', async () => {
    const { service, prisma, tx, audit } = build({
      reservationCounts: [1, 0],
      waitlistCounts: [1, 0],
    });

    await expect(
      service.runAllChecks({ throwOnFailure: true, now: scheduledAt }),
    ).resolves.toMatchObject({ checked: 1, superseded: 0, failed: 0 });
    await expect(
      service.runAllChecks({ throwOnFailure: true, now: scheduledAt }),
    ).resolves.toMatchObject({ checked: 0, superseded: 1, failed: 0 });

    expect(prisma.$transaction).toHaveBeenCalled();
    expect(tx.reservation.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.reservation.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'reservation-a',
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        status: ReservationStatus.CONFIRMED,
      },
      data: { status: ReservationStatus.NO_SHOW },
    });
    expect(tx.waitlistEntry.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.waitlistEntry.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'wait-a',
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        status: WaitlistStatus.WAITING,
      },
      data: { status: WaitlistStatus.EXPIRED },
    });
    expect(audit.createWithin).toHaveBeenCalledTimes(2);
    expect(audit.createWithin.mock.calls[0]?.[0]).toBe(tx);
  });

  it('nao inicia claim nem efeito quando o fence global da fila foi perdido', async () => {
    const { service, tx, alerts } = build({ reservationCounts: [1] });
    const controller = new AbortController();
    const lost = new BackgroundJobLeaseLostError();
    const execution = {
      leaseName: 'operational-alerts.scan',
      fence: 7n,
      signal: controller.signal,
      assertOwnedWithin: jest.fn().mockImplementation(() => {
        controller.abort(lost);
        return Promise.reject(lost);
      }),
    };

    await expect(
      service.runAllChecks({
        throwOnFailure: true,
        now: scheduledAt,
        execution,
      }),
    ).rejects.toBe(lost);

    expect(execution.assertOwnedWithin).toHaveBeenCalledWith(tx);
    expect(tx.backgroundJobLease.upsert).not.toHaveBeenCalled();
    expect(tx.reservation.updateMany).not.toHaveBeenCalled();
    expect(alerts.createOrUpdate).not.toHaveBeenCalled();
  });

  it('propaga falha de auditoria para retry e usa o mesmo scheduledAt', async () => {
    const { service, tx, audit } = build({
      reservationCounts: [1, 1],
      auditFailures: 1,
    });

    await expect(
      service.runAllChecks({ throwOnFailure: true, now: scheduledAt }),
    ).rejects.toEqual(
      new AlertsEngineScanError({
        branches: 1,
        checked: 0,
        disabled: 0,
        superseded: 0,
        failed: 1,
        skipped: false,
      }),
    );
    await expect(
      service.runAllChecks({ throwOnFailure: true, now: scheduledAt }),
    ).resolves.toMatchObject({ checked: 1, failed: 0 });

    expect(tx.reservation.updateMany).toHaveBeenCalledTimes(2);
    expect(audit.createWithin).toHaveBeenCalledTimes(2);
    const lastAuditInput = audit.createWithin.mock.calls.at(-1)?.[1] as {
      action: string;
      metadata: { lateMinutes: number };
    };
    expect(lastAuditInput.action).toBe('reservation.auto_no_show');
    expect(lastAuditInput.metadata.lateMinutes).toBe(420);
  });

  it('impede retry antigo de resolver ou recriar alertas apos scan mais novo', async () => {
    const { service, alerts } = build({
      reservationCounts: [1, 1],
      auditFailures: 1,
    });
    const newer = new Date(scheduledAt.getTime() + 10 * 60_000);

    await expect(
      service.runAllChecks({ throwOnFailure: true, now: scheduledAt }),
    ).rejects.toBeInstanceOf(AlertsEngineScanError);
    await expect(
      service.runAllChecks({ throwOnFailure: true, now: newer }),
    ).resolves.toMatchObject({ checked: 1, superseded: 0, failed: 0 });

    const createsBeforeRetry = alerts.createOrUpdate.mock.calls.length;
    const resolvesBeforeRetry = alerts.resolveStale.mock.calls.length;
    await expect(
      service.runAllChecks({ throwOnFailure: true, now: scheduledAt }),
    ).resolves.toMatchObject({ checked: 0, superseded: 1, failed: 0 });
    expect(alerts.createOrUpdate).toHaveBeenCalledTimes(createsBeforeRetry);
    expect(alerts.resolveStale).toHaveBeenCalledTimes(resolvesBeforeRetry);
  });

  it('nao registra PII, mensagem, stack ou filial bruta em falha', async () => {
    const { service, prisma } = build({ reservationCounts: [] });
    prisma.branch.findMany.mockRejectedValue(
      new Error('Reserva Maria +55 11 99999-0000 branch-a'),
    );

    await service.runAllChecks({ now: scheduledAt });

    const serialized = jest
      .mocked(Logger.prototype)
      .error.mock.calls.flat()
      .join(' ');
    expect(serialized).toContain('operational_alerts_scan_failed');
    expect(serialized).toContain('errorFingerprint');
    expect(serialized).not.toContain('Maria');
    expect(serialized).not.toContain('99999-0000');
    expect(serialized).not.toContain('branch-a');
  });

  /**
   * O marketplace parando de receber pedido nao produz UM erro de tela: o
   * comando fica no diario, o pedido expira no aplicativo e o salao so
   * descobre no fechamento. Este bloco e a unica coisa que faz o lojista ver.
   */
  describe('canal de venda', () => {
    it('avisa a conexao degradada com a UNICA saida que existe', async () => {
      const { service, alerts } = build({
        reservationCounts: [],
        channelConnections: [
          { id: 'conn-1', displayName: 'iFood Centro', status: 'DEGRADED' },
        ],
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });

      const alert = alerts.createOrUpdate.mock.calls
        .map(([input]: [{ type: string }]) => input)
        .find(
          (input: { type: string }) =>
            input.type === 'CHANNEL_INTEGRATION_DEGRADED',
        );
      expect(alert).toMatchObject({
        severity: 'WARNING',
        entity: 'IntegrationConnection',
        entityId: 'conn-1',
      });
      // Nao existe transicao manual de volta para ativa: mandar "reative a
      // conexao" seria mandar o lojista fazer o que a API recusa.
      expect(alert.message).toContain('Testar conexão');
    });

    it('grita quando o comando ja devido nao sai, e cala quando acabou de nascer', async () => {
      const dueSince = new Date(scheduledAt.getTime() - 6 * 60_000);
      const { service, alerts } = build({
        reservationCounts: [],
        channelConnections: [
          { id: 'conn-1', displayName: 'iFood Centro', status: 'ACTIVE' },
          { id: 'conn-2', displayName: 'iFood Zona Sul', status: 'ACTIVE' },
        ],
        channelBacklog: [
          {
            connectionId: 'conn-1',
            _min: { createdAt: dueSince },
            _count: { _all: 3 },
          },
          {
            connectionId: 'conn-2',
            _min: { createdAt: new Date(scheduledAt.getTime() - 30_000) },
            _count: { _all: 1 },
          },
        ],
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });

      const stuck = alerts.createOrUpdate.mock.calls
        .map(([input]: [{ type: string }]) => input)
        .filter(
          (input: { type: string }) => input.type === 'CHANNEL_COMMAND_STUCK',
        );
      expect(stuck).toHaveLength(1);
      expect(stuck[0]).toMatchObject({
        severity: 'CRITICAL',
        entityId: 'conn-1',
        metadata: { pending: 3, waitingMin: 6 },
      });
      // A conexao ACTIVE sem backlog velho nao pode virar alerta: DEGRADED e
      // backlog sao sintomas independentes, e confundi-los tornaria o alerta
      // ruidoso justamente onde ele precisa ser cru.
      expect(
        alerts.createOrUpdate.mock.calls
          .map(([input]: [{ type: string }]) => input)
          .some(
            (input: { type: string }) =>
              input.type === 'CHANNEL_INTEGRATION_DEGRADED',
          ),
      ).toBe(false);
    });
  });
});
