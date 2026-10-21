import { ProviderCommandType } from '@prisma/client';
import {
  recordTenantGuardPassthrough,
  resetTenantGuardPassthroughs,
} from '../database/tenant-guard.extension';
import { MetricsService } from './metrics.service';

/** Todo tipo de comando presente: a serie zerada tambem e evidencia. */
function emptyCommands<T>(value: T): Record<ProviderCommandType, T> {
  const result = {} as Record<ProviderCommandType, T>;
  for (const type of Object.values(ProviderCommandType)) result[type] = value;
  return result;
}

function workerLanes() {
  return {
    legacy: { required: false, activeWorkers: 0 },
    critical: { required: true, activeWorkers: 1 },
    outbound: { required: true, activeWorkers: 1 },
    analytics: { required: false, activeWorkers: 0 },
  };
}

describe('MetricsService', () => {
  it('gauge do legado da corrida (Entregas V3, 5.0): so depois do primeiro instantaneo, sem rotulo, e o ultimo valor vale', () => {
    const metrics = new MetricsService();
    // Antes de qualquer instantaneo o zero afirmaria "sem legado".
    expect(metrics.renderPrometheus()).not.toContain(
      'restaurant_os_delivery_legacy_run_groups',
    );
    metrics.setDeliveryLegacyRunGroups(3);
    metrics.setDeliveryLegacyRunGroups(1);
    // Valor invalido nao corrompe a exposicao.
    metrics.setDeliveryLegacyRunGroups(Number.NaN);
    metrics.setDeliveryLegacyRunGroups(-2);
    const output = metrics.renderPrometheus();
    expect(output).toContain(
      '# TYPE restaurant_os_delivery_legacy_run_groups gauge',
    );
    expect(output).toMatch(/^restaurant_os_delivery_legacy_run_groups 1$/m);
    expect(output).not.toMatch(/restaurant_os_delivery_legacy_run_groups\{/);
  });

  it('contador da volta nao derivada (Entregas V3, 5.3): sempre exposto, zero antes, sem rotulo', () => {
    const metrics = new MetricsService();
    // Sai zerado: o alerta separa "nenhuma falha" de "a metrica sumiu".
    expect(metrics.renderPrometheus()).toMatch(
      /^restaurant_os_delivery_return_leg_failures_total 0$/m,
    );
    metrics.incDeliveryReturnLegFailure();
    metrics.incDeliveryReturnLegFailure();
    const output = metrics.renderPrometheus();
    expect(output).toContain(
      '# TYPE restaurant_os_delivery_return_leg_failures_total counter',
    );
    expect(output).toMatch(
      /^restaurant_os_delivery_return_leg_failures_total 2$/m,
    );
    expect(output).not.toMatch(
      /restaurant_os_delivery_return_leg_failures_total\{/,
    );
  });

  it('expõe counters e histogramas Prometheus com buckets cumulativos', () => {
    const metrics = new MetricsService();
    metrics.requestStarted();
    metrics.observeHttp({
      method: 'get',
      route: '/orders/:id',
      statusCode: 200,
      durationSeconds: 0.02,
    });

    const output = metrics.renderPrometheus();
    expect(output).toContain(
      'restaurant_os_http_requests_total{method="GET",route="/orders/:id",status_code="200"} 1',
    );
    expect(output).toContain(
      'restaurant_os_http_request_duration_seconds_bucket{method="GET",route="/orders/:id",status_code="200",le="0.025"} 1',
    );
    expect(output).toContain('restaurant_os_http_requests_in_flight 0');
  });

  it('expõe o passthrough do tenant-guard, inclusive zerado', () => {
    // A serie zerada distingue "nenhuma passagem" de "metrica ausente"; a
    // contada e o insumo que dimensiona a superficie fora do alcance do
    // enforce (worker/seed/boot).
    resetTenantGuardPassthroughs();
    const metrics = new MetricsService();
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_tenant_guard_passthrough_total 0',
    );

    recordTenantGuardPassthrough('User', 'findMany');
    recordTenantGuardPassthrough('User', 'findMany');
    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_tenant_guard_passthrough_total{model="User",operation="findMany"} 2',
    );
    resetTenantGuardPassthroughs();
  });

  it('expõe o último probe de dependência sem labels vindos do usuário', () => {
    const metrics = new MetricsService();
    metrics.observeDependency('database', false, 0.125);

    const output = metrics.renderPrometheus();
    expect(output).toContain(
      'restaurant_os_dependency_ready{dependency="database"} 0',
    );
    expect(output).toContain(
      'restaurant_os_dependency_probe_duration_seconds{dependency="database"} 0.125000',
    );
    expect(output).not.toContain('tenant_id');
    expect(output).not.toContain('user_id');
  });

  it('expoe armazenamento, conexoes e pool PostgreSQL com cardinalidade fixa', () => {
    const now = Date.now();
    jest.useFakeTimers({ now });
    try {
      const metrics = new MetricsService();
      metrics.observeDatabase({
        observedAtMs: now,
        maxSnapshotAgeSeconds: 60,
        probeReady: true,
        databaseSizeBytes: 800,
        storageLimitBytes: 1_000,
        serverConnectionsUsed: 72,
        databaseConnectionsUsed: 18,
        serverConnectionLimit: 100,
        poolTotal: 10,
        poolIdle: 2,
        poolWaiting: 3,
        poolLimit: 10,
      });

      const output = metrics.renderPrometheus();
      expect(output).toContain('restaurant_os_postgres_observability_ready 1');
      expect(output).toContain(
        'restaurant_os_postgres_storage_usage_ratio 0.800000',
      );
      expect(output).toContain(
        'restaurant_os_postgres_connections_used{scope="server"} 72',
      );
      expect(output).toContain(
        'restaurant_os_postgres_connections_used{scope="database"} 18',
      );
      expect(output).toContain(
        'restaurant_os_postgres_pool_connections{state="busy"} 8',
      );
      expect(output).toContain(
        'restaurant_os_postgres_pool_waiting_requests 3',
      );
      expect(output).not.toMatch(/database_url|postgres:\/\//i);

      jest.setSystemTime(now + 61_000);
      expect(metrics.renderPrometheus()).toContain(
        'restaurant_os_postgres_observability_ready 0',
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('emite sentinelas fail-closed antes do primeiro snapshot PostgreSQL', () => {
    const output = new MetricsService().renderPrometheus();
    expect(output).toContain('restaurant_os_postgres_observability_ready 0');
    expect(output).toContain(
      'restaurant_os_postgres_snapshot_age_seconds -1.000',
    );
    expect(output).not.toContain(' NaN');
    expect(output).not.toContain(' Infinity');
  });

  it('escapa labels no formato de exposição', () => {
    const metrics = new MetricsService();
    metrics.requestStarted();
    metrics.observeHttp({
      method: 'GET',
      route: '/quoted"route\\value',
      statusCode: 500,
      durationSeconds: 1,
    });

    expect(metrics.renderPrometheus()).toContain(
      'route="/quoted\\"route\\\\value"',
    );
  });

  it('normaliza valores não finitos sem corromper a exposição', () => {
    const metrics = new MetricsService();
    metrics.requestStarted();
    metrics.observeHttp({
      method: 'GET',
      route: '/test',
      statusCode: Number.NaN,
      durationSeconds: Number.POSITIVE_INFINITY,
    });

    const output = metrics.renderPrometheus();
    expect(output).toContain('status_code="500"');
    expect(output).not.toContain(' NaN');
    expect(output).not.toContain(' Infinity');
  });
  it('expoe snapshot BullMQ sem labels de tenant ou entidade', () => {
    const metrics = new MetricsService();
    metrics.observeBackgroundJobs({
      observedAtMs: Date.now() - 1_000,
      maxSnapshotAgeSeconds: 15,
      probeReady: true,
      activeWorkers: 2,
      workerLanes: workerLanes(),
      heartbeatAgeSeconds: 1.5,
      queueJobs: {
        waiting: 3,
        active: 1,
        delayed: 2,
        prioritized: 0,
        paused: 0,
        waitingChildren: 0,
      },
      oldestPendingAgeSeconds: 4,
      completedTotal: 120,
      failedTotal: 2,
      deadLetterJobs: 1,
      schedulerLagSeconds: {
        'deadline.scan': 0.25,
        'projection.catch-up': null,
      },
    });

    const output = metrics.renderPrometheus();
    expect(output).toContain('restaurant_os_background_jobs_ready 1');
    expect(output).toContain(
      'restaurant_os_background_jobs_queue_jobs{state="waiting"} 3',
    );
    expect(output).toContain(
      'restaurant_os_background_jobs_processed_total{outcome="completed"} 120',
    );
    expect(output).toContain(
      'restaurant_os_background_jobs_dead_letter_jobs 1',
    );
    expect(output).toContain(
      'restaurant_os_background_jobs_worker_lane_required{lane="outbound"} 1',
    );
    expect(output).toContain(
      'restaurant_os_background_jobs_worker_lane_active{lane="outbound"} 1',
    );
    expect(output).not.toContain('tenant_id');
    expect(output).not.toContain('entity_id');
  });

  it('recalcula readiness como zero quando o snapshot expira', () => {
    const now = new Date('2026-07-13T12:00:00.000Z').getTime();
    jest.useFakeTimers({ now });
    try {
      const metrics = new MetricsService();
      metrics.observeBackgroundJobs({
        observedAtMs: now,
        maxSnapshotAgeSeconds: 15,
        probeReady: true,
        activeWorkers: 1,
        workerLanes: workerLanes(),
        heartbeatAgeSeconds: 0,
        queueJobs: {
          waiting: 0,
          active: 0,
          delayed: 0,
          prioritized: 0,
          paused: 0,
          waitingChildren: 0,
        },
        oldestPendingAgeSeconds: null,
        completedTotal: 1,
        failedTotal: 0,
        deadLetterJobs: 0,
        schedulerLagSeconds: { 'deadline.scan': 0 },
      });

      expect(metrics.renderPrometheus()).toContain(
        'restaurant_os_background_jobs_ready 1',
      );
      jest.setSystemTime(now + 16_000);
      expect(metrics.renderPrometheus()).toContain(
        'restaurant_os_background_jobs_ready 0',
      );
    } finally {
      jest.useRealTimers();
    }
  });

  it('permanece fail-closed sem timestamp de observacao valido', () => {
    const metrics = new MetricsService();
    metrics.observeBackgroundJobs({
      observedAtMs: null,
      maxSnapshotAgeSeconds: 15,
      probeReady: true,
      activeWorkers: 1,
      workerLanes: workerLanes(),
      heartbeatAgeSeconds: 0,
      queueJobs: {
        waiting: 0,
        active: 0,
        delayed: 0,
        prioritized: 0,
        paused: 0,
        waitingChildren: 0,
      },
      oldestPendingAgeSeconds: null,
      completedTotal: 0,
      failedTotal: 0,
      deadLetterJobs: 0,
      schedulerLagSeconds: {},
    });

    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_background_jobs_ready 0',
    );
  });

  it('expoe backlog e leases expirados do outbox sem cardinalidade de tenant', () => {
    const metrics = new MetricsService();
    metrics.observeOutbox({
      observedAtMs: Date.now(),
      maxSnapshotAgeSeconds: 30,
      enabled: true,
      probeReady: true,
      events: {
        PENDING: 3,
        PROCESSING: 1,
        PUBLISHED: 20,
        FAILED: 2,
        DEAD_LETTER: 0,
        SUPERSEDED_NOTIFICATION: 0,
      },
      oldestUnpublishedAgeSeconds: 12.5,
      staleProcessingEvents: 0,
      quarantinedPublishers: 0,
    });

    const output = metrics.renderPrometheus();
    expect(output).toContain('restaurant_os_outbox_enabled 1');
    expect(output).toContain('restaurant_os_outbox_ready 1');
    expect(output).toContain('restaurant_os_outbox_events{status="FAILED"} 2');
    expect(output).toContain(
      'restaurant_os_outbox_oldest_unpublished_age_seconds 12.500',
    );
    expect(output).not.toContain('tenant_id');
  });

  it('falha fechado quando o outbox tem dead-letter ou lease expirado', () => {
    const metrics = new MetricsService();
    metrics.observeOutbox({
      observedAtMs: Date.now(),
      maxSnapshotAgeSeconds: 30,
      enabled: true,
      probeReady: true,
      events: {
        PENDING: 0,
        PROCESSING: 1,
        PUBLISHED: 0,
        FAILED: 0,
        DEAD_LETTER: 1,
        SUPERSEDED_NOTIFICATION: 0,
      },
      oldestUnpublishedAgeSeconds: 1,
      staleProcessingEvents: 1,
      quarantinedPublishers: 0,
    });

    expect(metrics.renderPrometheus()).toContain(
      'restaurant_os_outbox_ready 0',
    );
  });

  it('falha fechado enquanto houver publisher em quarentena distribuida', () => {
    const metrics = new MetricsService();
    metrics.observeOutbox({
      observedAtMs: Date.now(),
      maxSnapshotAgeSeconds: 30,
      enabled: true,
      probeReady: true,
      events: {
        PENDING: 0,
        PROCESSING: 0,
        PUBLISHED: 1,
        FAILED: 0,
        DEAD_LETTER: 0,
        SUPERSEDED_NOTIFICATION: 2,
      },
      oldestUnpublishedAgeSeconds: null,
      staleProcessingEvents: 0,
      quarantinedPublishers: 1,
    });

    const output = metrics.renderPrometheus();
    expect(output).toContain('restaurant_os_outbox_ready 0');
    expect(output).toContain('restaurant_os_outbox_quarantined_publishers 1');
  });

  it('expoe resultados da Inbox sem tenant, eventId ou payload', () => {
    const metrics = new MetricsService();
    metrics.observeInboxDelivery('orders.projection-v1', 'processed', 0.125);
    metrics.observeInboxDelivery('orders.projection-v1', 'duplicate', 0.01);

    const output = metrics.renderPrometheus();
    expect(output).toContain(
      'restaurant_os_inbox_deliveries_total{consumer="orders.projection-v1",outcome="processed"} 1',
    );
    expect(output).toContain(
      'restaurant_os_inbox_processing_duration_seconds_sum{consumer="orders.projection-v1",outcome="processed"} 0.125000',
    );
    expect(output).not.toContain('tenant_id');
    expect(output).not.toContain('event_id');
    expect(output).not.toContain('payload');
  });

  it('limita cardinalidade mesmo com muitos consumers validos', () => {
    const metrics = new MetricsService();
    for (let index = 0; index < 40; index += 1) {
      metrics.observeInboxDelivery(`consumer-${index}`, 'failed', 0);
    }
    metrics.observeInboxDelivery('INVALID VALUE', 'failed', Number.NaN);

    const output = metrics.renderPrometheus();
    expect(output).toContain(
      'restaurant_os_inbox_deliveries_total{consumer="consumer-0",outcome="failed"} 1',
    );
    expect(output).toContain(
      'restaurant_os_inbox_deliveries_total{consumer="overflow",outcome="failed"} 8',
    );
    expect(output).toContain(
      'restaurant_os_inbox_deliveries_total{consumer="invalid",outcome="failed"} 1',
    );
    expect(output).not.toContain('NaN');
  });

  /**
   * As series de integracao existem para acabar com um silencio: o comando que
   * nunca foi TENTADO nao entra em contagem de falha nenhuma. Por isso elas
   * saem SEMPRE, inclusive zeradas — sem isso o alerta nao conseguiria separar
   * "nenhum problema" de "a metrica sumiu".
   */
  it('expoe o estado das integracoes de canal, inclusive zerado', () => {
    const metrics = new MetricsService();
    metrics.observeIntegrations({
      observedAtMs: Date.now(),
      maxSnapshotAgeSeconds: 90,
      probeReady: true,
      connections: {
        DRAFT: 0,
        ACTIVE: 2,
        DEGRADED: 1,
        PAUSED: 0,
        DISCONNECTED: 0,
      },
      oldestSuccessfulSyncAgeSeconds: 41.5,
      pendingCommands: emptyCommands(0),
      oldestDueCommandAgeSeconds: {
        ...emptyCommands<number | null>(null),
        ACCEPT_ORDER: 320,
      },
    });

    const output = metrics.renderPrometheus();
    expect(output).toContain('restaurant_os_integration_probe_ready 1');
    expect(output).toContain(
      'restaurant_os_integration_connections{status="DEGRADED"} 1',
    );
    expect(output).toContain(
      'restaurant_os_integration_oldest_successful_sync_age_seconds 41.500',
    );
    expect(output).toContain(
      'restaurant_os_integration_oldest_due_command_age_seconds{type="ACCEPT_ORDER"} 320.000',
    );
    // -1 e o sentinela de "nada devido"; a serie continua existindo.
    expect(output).toContain(
      'restaurant_os_integration_oldest_due_command_age_seconds{type="ACKNOWLEDGE_EVENTS"} -1.000',
    );
    expect(output).toContain(
      'restaurant_os_integration_pending_commands{type="ACCEPT_ORDER"} 0',
    );
    expect(output).not.toContain('tenant_id');
  });

  it('sonda cega derruba o probe_ready sem apagar as series', () => {
    const metrics = new MetricsService();
    metrics.observeIntegrations({
      observedAtMs: Date.now(),
      maxSnapshotAgeSeconds: 90,
      probeReady: false,
      connections: {
        DRAFT: 0,
        ACTIVE: 0,
        DEGRADED: 0,
        PAUSED: 0,
        DISCONNECTED: 0,
      },
      oldestSuccessfulSyncAgeSeconds: null,
      pendingCommands: emptyCommands(0),
      oldestDueCommandAgeSeconds: emptyCommands<number | null>(null),
    });

    const output = metrics.renderPrometheus();
    expect(output).toContain('restaurant_os_integration_probe_ready 0');
    expect(output).toContain(
      'restaurant_os_integration_oldest_successful_sync_age_seconds -1.000',
    );
    expect(output).toContain(
      'restaurant_os_integration_connections{status="ACTIVE"} 0',
    );
  });
});

/**
 * A serie que faz o SHA viajar ate o alerta.
 *
 * Sem ela, as 43 regras do Prometheus renderizam `release: unknown` e a primeira
 * pergunta das 3 da manha ("isso comecou com o release de ontem?") continua sem
 * resposta dentro da notificacao.
 */
describe('MetricsService build info', () => {
  const previous = {
    APP_GIT_SHA: process.env.APP_GIT_SHA,
    RAILWAY_GIT_COMMIT_SHA: process.env.RAILWAY_GIT_COMMIT_SHA,
    APP_BUILD_AT: process.env.APP_BUILD_AT,
  };

  afterEach(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  it('publica commit, origem e instante do build em rótulos', () => {
    process.env.APP_GIT_SHA = 'a'.repeat(40);
    process.env.APP_BUILD_AT = '2026-08-29T03:00:00.000Z';
    delete process.env.RAILWAY_GIT_COMMIT_SHA;

    const output = new MetricsService().renderPrometheus();

    expect(output).toContain('# TYPE restaurant_os_build_info gauge');
    expect(output).toContain(
      `restaurant_os_build_info{commit="${'a'.repeat(40)}",commit_source="APP_GIT_SHA",built_at="2026-08-29T03:00:00.000Z"} 1`,
    );
  });

  it('build sem procedência não publica a série, em vez de inventar "unknown"', () => {
    delete process.env.APP_GIT_SHA;
    delete process.env.RAILWAY_GIT_COMMIT_SHA;
    delete process.env.APP_BUILD_AT;

    const output = new MetricsService().renderPrometheus();

    expect(output).not.toContain('restaurant_os_build_info');
    // O resto do scrape continua inteiro: a ausencia de procedencia nao pode
    // levar junto nenhuma outra serie.
    expect(output).toContain('restaurant_os_process_uptime_seconds');
  });

  it('resolve o build uma vez, e não a cada scrape', () => {
    process.env.APP_GIT_SHA = 'b'.repeat(40);
    const metrics = new MetricsService();

    process.env.APP_GIT_SHA = 'c'.repeat(40);

    expect(metrics.renderPrometheus()).toContain(`commit="${'b'.repeat(40)}"`);
  });
});
