import { Logger } from '@nestjs/common';
import {
  AlertSeverity,
  ReservationStatus,
  WaitlistStatus,
} from '@prisma/client';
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
      executionRevision?: number;
    }>;
    /**
     * Pendencias de item sem produto por conexao (`checkChannelOrdersHeld`).
     * Vazio por padrao: os outros casos julgam OUTRAS regras.
     */
    heldIssues?: Record<
      string,
      Array<{
        expected: unknown;
        actual: unknown;
        lastSeenAt: Date;
      }>
    >;
    /** Total contado quando a amostra de pendencias vem cheia. */
    heldCount?: number;
    /** Pendencia de pedido sem comanda (`checkChannelOrdersWithoutKitchen`). */
    noKitchenIssues?: Array<{
      connectionId: string;
      executionRevision: number;
      actual: unknown;
      lastSeenAt: Date;
    }>;
    channelBacklog?: Array<{
      connectionId: string;
      _min: { createdAt: Date | null };
      _count: { _all: number };
    }>;
    /** Comandos ambiguos da CONTA. Ver `checkIdempotencyPressure`. */
    ambiguousCount?: number;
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
      brand: { findMany: jest.fn().mockResolvedValue([]) },
      tenant: {
        findUnique: jest.fn().mockResolvedValue({ lifecycleStatus: 'ACTIVE' }),
      },
      providerCommandJournal: {
        groupBy: jest.fn().mockResolvedValue(options.channelBacklog ?? []),
      },
      integrationReconciliationIssue: {
        findMany: jest.fn(
          ({
            where,
          }: {
            where: { connectionId: string; issueType?: string };
          }) =>
            Promise.resolve(
              where.issueType === 'CHANNEL_ORDER_WITHOUT_STATION'
                ? (options.noKitchenIssues ?? [])
                : (options.heldIssues?.[where.connectionId] ?? []),
            ),
        ),
        count: jest.fn((_query: { where: Record<string, unknown> }) =>
          Promise.resolve(options.heldCount ?? 0),
        ),
      },
      // V3: o detector da entrega que aconteceu e nao concluiu le o seletor
      // (SQL cru) e os alertas abertos do tipo. Sem pendencia por padrao: os
      // testes deste arquivo julgam OUTRAS regras; a regra nova tem spec
      // proprio (`delivery-physical-pending-alert.spec.ts`).
      $queryRaw: jest.fn().mockResolvedValue([]),
      operationalAlert: { findMany: jest.fn().mockResolvedValue([]) },
      // Entregas V3 4.4: a varredura dos conflitos de pagamento da porta le
      // entregas, cobrancas e ocorrencias. Nenhum conflito por padrao: a regra
      // tem spec proprio (`door-payment-conflict.integration.spec.ts`).
      deliveryOrder: { findMany: jest.fn().mockResolvedValue([]) },
      paymentCharge: { findMany: jest.fn().mockResolvedValue([]) },
      deliveryIncident: { findMany: jest.fn().mockResolvedValue([]) },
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
    // Dublê da carga de comandos ambiguos. Sem pressao por padrao, de
    // proposito: os outros testes deste arquivo julgam OUTRAS regras, e uma
    // conta sob pressao criaria um alerta a mais dentro de cada um deles. Quem
    // exercita a regra nova passa o proprio numero.
    const idempotency = {
      ambiguousLoad: jest.fn(() =>
        Promise.resolve({
          count: options.ambiguousCount ?? 0,
          limit: 10_000,
          ratio: (options.ambiguousCount ?? 0) / 10_000,
        }),
      ),
    };
    const service = new AlertsEngineService(
      { get: jest.fn((_key: string, fallback: unknown) => fallback) } as never,
      prisma as never,
      settingsService as never,
      alerts as never,
      audit as never,
      idempotency as never,
    );
    return { service, prisma, tx, audit, alerts, idempotency };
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

  /**
   * PEDIDO DO IFOOD RETIDO (25/09/2026): item sem produto daqui deixa o pedido
   * fora da fila, e o iFood cancela em 8 minutos. O alerta tem de chegar a quem
   * esta no turno, citar o item e sumir sozinho depois do vinculo.
   */
  describe('pedido do iFood sem comanda', () => {
    type NoKitchenInput = {
      type: string;
      severity: string;
      title: string;
      message: string;
      entityId: string;
    };
    const created = (alerts: { createOrUpdate: jest.Mock }) =>
      alerts.createOrUpdate.mock.calls
        .map(([input]: [NoKitchenInput]) => input)
        .filter((input) => input.type === 'CHANNEL_ORDER_NO_KITCHEN');
    const centro = {
      id: 'conn-1',
      displayName: 'iFood Centro',
      status: 'ACTIVE',
      executionRevision: 3,
    };

    it('abre um alerta critico por conexao, dizendo o item e o que fazer', async () => {
      const { service, alerts } = build({
        reservationCounts: [],
        channelConnections: [centro],
        noKitchenIssues: [
          {
            connectionId: 'conn-1',
            executionRevision: 3,
            actual: {
              items: [
                { productId: 'p1', productName: 'Cerveja' },
                { productId: 'p2', productName: 'Pizza' },
              ],
              orders: ['pedido-1'],
            },
            lastSeenAt: scheduledAt,
          },
        ],
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });

      expect(created(alerts)).toEqual([
        expect.objectContaining({
          severity: 'CRITICAL',
          title: 'Pedido do iFood sem comanda: “Cerveja” e mais 1',
          entityId: 'conn-1',
        }),
      ]);
      expect(created(alerts)[0].message).toContain('a comanda abre sozinha');
    });

    it('sem pendencia aberta, nada abre e o alerta antigo se resolve', async () => {
      const { service, alerts, prisma } = build({
        reservationCounts: [],
        channelConnections: [centro],
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });

      expect(created(alerts)).toEqual([]);
      expect(alerts.resolveStale).toHaveBeenCalledWith(
        'tenant-a',
        'branch-a',
        ['CHANNEL_ORDER_NO_KITCHEN'],
        [],
        expect.anything(),
        false,
      );
      expect(prisma.integrationReconciliationIssue.findMany).toHaveBeenCalled();
    });

    it('pendencia de revisao antiga da conexao nao acende', async () => {
      const { service, alerts } = build({
        reservationCounts: [],
        channelConnections: [centro],
        noKitchenIssues: [
          {
            connectionId: 'conn-1',
            executionRevision: 2,
            actual: { items: [{ productId: 'p1', productName: 'Cerveja' }] },
            lastSeenAt: scheduledAt,
          },
        ],
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });

      expect(created(alerts)).toEqual([]);
    });
  });

  describe('pedido do iFood retido', () => {
    type HeldIssue = { expected: unknown; actual: unknown; lastSeenAt: Date };
    type HeldInput = {
      type: string;
      title: string;
      message: string;
      entityId: string;
      metadata: Record<string, unknown>;
    };
    const heldAt = () => new Date(scheduledAt.getTime() - 2 * 60_000);
    const since = new Date(scheduledAt.getTime() - 30 * 60_000);
    const issue = (name: string, order = 'pedido-9'): HeldIssue => ({
      expected: { productName: name },
      actual: { externalOrderId: order },
      lastSeenAt: heldAt(),
    });
    const centro = (status = 'ACTIVE', executionRevision = 1) => ({
      id: 'conn-1',
      displayName: 'iFood Centro',
      status,
      executionRevision,
    });
    const heldAlerts = (alerts: { createOrUpdate: jest.Mock }): HeldInput[] =>
      alerts.createOrUpdate.mock.calls
        .map(([input]: [HeldInput]) => input)
        .filter((input) => input.type === 'CHANNEL_ORDER_HELD');
    const heldResolves = (alerts: { resolveStale: jest.Mock }): string[][] =>
      alerts.resolveStale.mock.calls
        .filter(([, , types]: [string, string, string[]]) =>
          types.includes('CHANNEL_ORDER_HELD'),
        )
        .map(([, , , active]: [string, string, string[], string[]]) => active);

    it('abre um alerta critico por conexao, com o nome do item e o caminho', async () => {
      const { service, alerts, prisma } = build({
        reservationCounts: [],
        channelConnections: [
          centro('ACTIVE', 3),
          {
            id: 'conn-2',
            displayName: 'iFood Zona Sul',
            status: 'ACTIVE',
            executionRevision: 1,
          },
        ],
        heldIssues: {
          'conn-1': [
            {
              expected: { productName: 'Coca Lata 350' },
              actual: { externalOrderId: 'pedido-1', quantity: 2 },
              lastSeenAt: heldAt(),
            },
          ],
        },
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });

      const held = heldAlerts(alerts);
      expect(held).toHaveLength(1);
      expect(held[0]).toMatchObject({
        severity: 'CRITICAL',
        title: 'Pedido do iFood retido: “Coca Lata 350”',
        entity: 'IntegrationConnection',
        entityId: 'conn-1',
        metadata: {
          heldItems: 1,
          items: ['Coca Lata 350'],
          orders: ['pedido-1'],
        },
      });
      expect(held[0].message).toBe(
        'iFood Centro: “Coca Lata 350” sem produto daqui. O pedido só entra na fila depois do vínculo, e o iFood cancela em 8 minutos. Vincule em Integrações › iFood › Preparar os pedidos reais.',
      );
      // Le o estado certo: revisao atual, item sem produto, aberta, recente.
      const heldQuery =
        prisma.integrationReconciliationIssue.findMany.mock.calls.find(
          ([query]) => query.where.connectionId === 'conn-1',
        )?.[0];
      expect(heldQuery?.where).toMatchObject({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        connectionId: 'conn-1',
        executionRevision: 3,
        issueType: 'MAPPING_MISSING',
        entityType: 'PRODUCT',
        status: { in: ['OPEN', 'ACKNOWLEDGED'] },
        lastSeenAt: { gte: since },
      });
      // Amostra que nao veio cheia ja e o total: nenhuma contagem a mais.
      expect(
        prisma.integrationReconciliationIssue.count,
      ).not.toHaveBeenCalled();
      // So a conexao com item retido fica aberta no resolvedor.
      expect(alerts.resolveStale).toHaveBeenCalledWith(
        'tenant-a',
        'branch-a',
        ['CHANNEL_ORDER_HELD'],
        ['conn-1'],
        expect.anything(),
        false,
      );
    });

    it('abre, atualiza quando chega outro item e resolve depois do vinculo', async () => {
      const heldIssues: Record<string, HeldIssue[]> = {
        'conn-1': [issue('Coca Lata 350', 'pedido-1')],
      };
      const { service, alerts } = build({
        reservationCounts: [],
        channelConnections: [centro()],
        heldIssues,
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });
      // Outro pedido chega com um segundo item sem produto: o mais recente
      // abre a lista.
      heldIssues['conn-1'] = [
        issue('X-Burger', 'pedido-2'),
        issue('Coca Lata 350', 'pedido-1'),
      ];
      await service.runAllChecks({
        throwOnFailure: true,
        now: new Date(scheduledAt.getTime() + 60_000),
      });
      // O gerente vincula os dois: as pendencias saem de OPEN.
      heldIssues['conn-1'] = [];
      await service.runAllChecks({
        throwOnFailure: true,
        now: new Date(scheduledAt.getTime() + 2 * 60_000),
      });

      const held = heldAlerts(alerts);
      expect(held.map((input) => [input.entityId, input.title])).toEqual([
        ['conn-1', 'Pedido do iFood retido: “Coca Lata 350”'],
        ['conn-1', 'Pedido do iFood retido: “X-Burger” e mais 1'],
      ]);
      expect(held[1].message).toContain(
        'iFood Centro: “X-Burger” e “Coca Lata 350” sem produto daqui.',
      );
      expect(held[1].metadata).toMatchObject({
        heldItems: 2,
        orders: ['pedido-2', 'pedido-1'],
      });
      // No terceiro ciclo nada fica ativo: o resolvedor fecha o alerta.
      expect(heldResolves(alerts)).toEqual([['conn-1'], ['conn-1'], []]);
    });

    it('cita tres itens e conta o resto', async () => {
      const { service, alerts } = build({
        reservationCounts: [],
        channelConnections: [centro('DEGRADED')],
        heldIssues: {
          'conn-1': ['A', 'B', 'C', 'D', 'E'].map((name) => issue(name)),
        },
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });

      const [held] = heldAlerts(alerts);
      expect(held.title).toBe('Pedido do iFood retido: “A” e mais 4');
      expect(held.message).toContain(
        'iFood Centro: “A”, “B”, “C” e mais 2 sem produto daqui.',
      );
      expect(held.metadata).toMatchObject({
        heldItems: 5,
        orders: ['pedido-9'],
      });
    });

    it('tres itens exatos viram lista, sem "e mais"', async () => {
      const { service, alerts } = build({
        reservationCounts: [],
        channelConnections: [centro()],
        heldIssues: {
          'conn-1': ['A', 'B', 'C'].map((name) => issue(name)),
        },
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });

      expect(heldAlerts(alerts)[0].message).toContain(
        'iFood Centro: “A”, “B” e “C” sem produto daqui.',
      );
    });

    it('amostra cheia: o total vem da contagem, nunca do tamanho da amostra', async () => {
      const { service, alerts, prisma } = build({
        reservationCounts: [],
        channelConnections: [centro()],
        heldIssues: {
          'conn-1': Array.from({ length: 20 }, (_, index) =>
            issue(`Item ${index + 1}`),
          ),
        },
        heldCount: 26,
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });

      const [held] = heldAlerts(alerts);
      expect(held.title).toBe('Pedido do iFood retido: “Item 1” e mais 25');
      expect(held.message).toContain(
        '“Item 1”, “Item 2”, “Item 3” e mais 23 sem produto daqui.',
      );
      expect(held.metadata).toMatchObject({ heldItems: 26 });
      expect(prisma.integrationReconciliationIssue.count).toHaveBeenCalledTimes(
        1,
      );
      expect(
        prisma.integrationReconciliationIssue.count.mock.calls[0][0].where,
      ).toMatchObject({
        tenantId: 'tenant-a',
        branchId: 'branch-a',
        connectionId: 'conn-1',
        executionRevision: 1,
        issueType: 'MAPPING_MISSING',
        entityType: 'PRODUCT',
        status: { in: ['OPEN', 'ACKNOWLEDGED'] },
        lastSeenAt: { gte: since },
      });
    });

    it('dois itens de mesmo nome: o nome aparece uma vez e os dois contam', async () => {
      const { service, alerts } = build({
        reservationCounts: [],
        channelConnections: [centro()],
        heldIssues: { 'conn-1': [issue('Coca'), issue('Coca')] },
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });

      const [held] = heldAlerts(alerts);
      expect(held.title).toBe('Pedido do iFood retido: “Coca” e mais 1');
      expect(held.message).toContain('iFood Centro: “Coca” e mais 1 sem');
    });

    it('item sem nome ainda vira alerta legivel', async () => {
      const { service, alerts } = build({
        reservationCounts: [],
        channelConnections: [centro()],
        heldIssues: {
          'conn-1': [{ expected: null, actual: null, lastSeenAt: heldAt() }],
        },
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });

      const [held] = heldAlerts(alerts);
      expect(held.title).toBe('Pedido do iFood retido: “item sem nome”');
      expect(held.metadata).toMatchObject({ orders: [] });
    });

    it('sem item retido, nao abre e manda resolver o que houver', async () => {
      const { service, alerts } = build({
        reservationCounts: [],
        channelConnections: [centro()],
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });

      expect(heldAlerts(alerts)).toEqual([]);
      expect(alerts.resolveStale).toHaveBeenCalledWith(
        'tenant-a',
        'branch-a',
        ['CHANNEL_ORDER_HELD'],
        [],
        expect.anything(),
        false,
      );
    });
  });

  /**
   * O teto de comandos ambiguos e a unica coisa neste motor que, ao fechar,
   * impede o restaurante de RECEBER PAGAMENTO — `IdempotencyService` recusa
   * qualquer comando idempotente novo da conta, e `bill.register-payment` e um
   * deles. Estes testes existem para que o aviso chegue ANTES disso, e para que
   * ele nao vire ruido nos 99% do tempo em que nao ha pressao nenhuma.
   */
  describe('pressao de comandos ambiguos', () => {
    const pressao = (alerts: {
      createOrUpdate: { mock: { calls: [{ type: string }][] } };
    }) =>
      alerts.createOrUpdate.mock.calls
        .map(([input]) => input)
        .find((input) => input.type === 'IDEMPOTENCY_PRESSURE');

    it('fica CALADO com a conta folgada — o caso de 99% do tempo', async () => {
      const { service, alerts } = build({
        reservationCounts: [],
        ambiguousCount: 120,
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });

      expect(pressao(alerts)).toBeUndefined();
    });

    it('avisa em 70% dizendo o numero, o teto e o que acontece no limite', async () => {
      const { service, alerts } = build({
        reservationCounts: [],
        ambiguousCount: 7_000,
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });

      const alerta = pressao(alerts);
      expect(alerta).toMatchObject({
        severity: 'WARNING',
        entity: 'IdempotencyKey',
      });
      // A mensagem precisa dizer a CONSEQUENCIA, nao so o numero: quem le a
      // central nao sabe de cor o que e "comando ambiguo", mas sabe muito bem o
      // que e parar de registrar pagamento.
      expect((alerta as { message: string }).message).toMatch(
        /registrar pagamento/,
      );
      expect((alerta as { message: string }).message).toMatch(/7000 de 10000/);
    });

    it('vira CRITICO em 90%, porque a taxa de chegada nao cai sozinha', async () => {
      const { service, alerts } = build({
        reservationCounts: [],
        ambiguousCount: 9_100,
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });

      expect(pressao(alerts)).toMatchObject({ severity: 'CRITICAL' });
    });

    it('e SEMPRE a mesma linha por conta — a central nao vira carrossel', async () => {
      const { service, alerts } = build({
        reservationCounts: [],
        ambiguousCount: 9_500,
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });

      // `entityId` fixo por tenant: duas varreduras seguidas atualizam o MESMO
      // alerta em vez de empilhar um por minuto.
      const alerta = pressao(alerts) as { entityId: string };
      expect(alerta.entityId).toMatch(/^tenant:/);
    });

    it('a carga medida e a da CONTA, nunca a da filial', async () => {
      // O teto que bloqueia e cobrado sobre o tenant inteiro. Medir por filial
      // daria um numero que nunca bate com o que recusa — e o alerta estaria
      // descrevendo outra coisa.
      const { service, idempotency } = build({
        reservationCounts: [],
        ambiguousCount: 8_000,
      });

      await service.runAllChecks({ throwOnFailure: true, now: scheduledAt });

      for (const call of idempotency.ambiguousLoad.mock.calls) {
        expect(call.length).toBe(1);
      }
    });
  });
});

/**
 * PRONTO PELO TEMPO (15/11/2026): "cozinha atrasada" so para quem nao tem
 * prazo da loja.
 *
 * A comanda que nasceu com prazo (`readyDeadlineAt`) e vigiada pelo vigia do
 * pronto (`ORDER_READY_OVERDUE`), no prazo dela. Se o motor seguisse contando
 * 20/35 min desde a criacao, a Central gritaria aos 20 min num pedido de 40 a
 * 60. A mesa (sem prazo) continua com a regra de sempre.
 */
describe('AlertsEngineService.checkLateTickets com o prazo da loja', () => {
  const ctx = { tenantId: 'tenant-a', branchId: 'branch-a' };
  const agora = new Date('2026-11-15T20:00:00.000Z');
  const minutosAtras = (minutos: number) =>
    new Date(agora.getTime() - minutos * 60_000);

  type Comanda = {
    id: string;
    status: string;
    createdAt: Date;
    readyDeadlineAt: Date | null;
    kitchenStation: { type: string };
    order: {
      session: { table: { code: string; name: string | null } } | null;
    };
  };
  type Consulta = { where: Record<string, unknown> };

  type EngineInternals = {
    checkLateTickets(
      ctx: { tenantId: string; branchId: string },
      settings: {
        lateOrderThresholdMinutes: number;
        criticalOrderThresholdMinutes: number;
      },
      now: Date,
      claim: unknown,
    ): Promise<void>;
  };

  /**
   * O banco falso aplica o `where` como o Postgres: status na lista e, quando
   * a consulta pede `readyDeadlineAt: null`, so a comanda SEM prazo. Sem o
   * corte no servico, a comanda com prazo voltaria e o teste reprovaria.
   */
  function build(comandas: Comanda[]) {
    const findMany = jest.fn((consulta: Consulta) => {
      const where = consulta.where;
      const statusIn =
        (where.status as { in?: string[] } | undefined)?.in ?? null;
      return Promise.resolve(
        comandas.filter(
          (comanda) =>
            (statusIn === null || statusIn.includes(comanda.status)) &&
            (!('readyDeadlineAt' in where) ||
              (where.readyDeadlineAt === null
                ? comanda.readyDeadlineAt === null
                : true)),
        ),
      );
    });
    const prisma = { kitchenTicket: { findMany } };
    const service = new AlertsEngineService(
      { get: jest.fn((_key: string, fallback: unknown) => fallback) } as never,
      prisma as never,
      null as never,
      null as never,
      null as never,
      null as never,
    );
    const upsert = jest
      .spyOn(
        service as unknown as {
          upsertAlert: (
            claim: unknown,
            input: {
              type: string;
              severity: AlertSeverity;
              entity: string;
              entityId: string;
            },
          ) => Promise<void>;
        },
        'upsertAlert',
      )
      .mockResolvedValue(undefined);
    const resolveStale = jest
      .spyOn(
        service as unknown as {
          resolveStaleAlerts: (
            claim: unknown,
            types: string[],
            ids: string[],
          ) => Promise<void>;
        },
        'resolveStaleAlerts',
      )
      .mockResolvedValue(undefined);
    const run = () =>
      (service as unknown as EngineInternals).checkLateTickets(
        ctx,
        { lateOrderThresholdMinutes: 20, criticalOrderThresholdMinutes: 35 },
        agora,
        { tenantId: ctx.tenantId, branchId: ctx.branchId },
      );
    return { findMany, upsert, resolveStale, run };
  }

  const mesa: Comanda = {
    id: 'comanda-mesa',
    status: 'IN_PREPARATION',
    createdAt: minutosAtras(25),
    readyDeadlineAt: null,
    kitchenStation: { type: 'KITCHEN' },
    order: { session: { table: { code: '7', name: null } } },
  };
  // Entrega de 40 a 60 min, aos 25 min: dentro do prazo da loja.
  const entregaNoPrazo: Comanda = {
    id: 'comanda-entrega',
    status: 'IN_PREPARATION',
    createdAt: minutosAtras(25),
    readyDeadlineAt: new Date(agora.getTime() + 35 * 60_000),
    kitchenStation: { type: 'KITCHEN' },
    order: { session: null },
  };
  // Mesmo vencida, a comanda com prazo e do vigia do pronto, nao daqui.
  const retiradaVencida: Comanda = {
    id: 'comanda-retirada',
    status: 'IN_PREPARATION',
    createdAt: minutosAtras(50),
    readyDeadlineAt: minutosAtras(10),
    kitchenStation: { type: 'KITCHEN' },
    order: { session: null },
  };
  const bebidaComPrazo: Comanda = {
    id: 'comanda-bar',
    status: 'OPEN',
    createdAt: minutosAtras(40),
    readyDeadlineAt: minutosAtras(30),
    kitchenStation: { type: 'BAR' },
    order: { session: null },
  };

  it('a consulta pede so comanda sem prazo, com conta e filial literais', async () => {
    const { findMany, run } = build([mesa]);

    await run();

    expect(findMany).toHaveBeenCalledTimes(1);
    const [consulta] = findMany.mock.calls[0];
    expect(consulta.where).toMatchObject({
      tenantId: ctx.tenantId,
      branchId: ctx.branchId,
      readyDeadlineAt: null,
    });
  });

  it('ignora as comandas com prazo e mantem a mesa', async () => {
    const { upsert, resolveStale, run } = build([
      mesa,
      entregaNoPrazo,
      retiradaVencida,
      bebidaComPrazo,
    ]);

    await run();

    expect(upsert).toHaveBeenCalledTimes(1);
    const [, input] = upsert.mock.calls[0];
    expect(input.type).toBe('KITCHEN_TICKET_LATE');
    expect(input.severity).toBe(AlertSeverity.WARNING);
    expect(input.entity).toBe('KitchenTicket');
    expect(input.entityId).toBe(mesa.id);

    // As comandas com prazo saem da lista de ativos: um aviso antigo delas
    // (de antes do corte) fecha aqui, e nenhum nasce.
    expect(resolveStale).toHaveBeenCalledWith(
      expect.anything(),
      ['KITCHEN_TICKET_LATE'],
      [mesa.id],
    );
    expect(resolveStale).toHaveBeenCalledWith(
      expect.anything(),
      ['KITCHEN_TICKET_CRITICAL'],
      [],
    );
    expect(resolveStale).toHaveBeenCalledWith(
      expect.anything(),
      ['BAR_TICKET_LATE'],
      [],
    );
    expect(resolveStale).toHaveBeenCalledWith(
      expect.anything(),
      ['BAR_TICKET_CRITICAL'],
      [],
    );
  });

  it('so com comandas de prazo, nenhum aviso de cozinha atrasada nasce', async () => {
    const { upsert, run } = build([
      entregaNoPrazo,
      retiradaVencida,
      bebidaComPrazo,
    ]);

    await run();

    expect(upsert).not.toHaveBeenCalled();
  });
});
