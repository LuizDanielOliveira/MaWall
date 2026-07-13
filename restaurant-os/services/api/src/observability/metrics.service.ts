import { Injectable } from '@nestjs/common';

const HTTP_DURATION_BUCKETS_SECONDS = [
  0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10,
];

type HttpObservation = {
  method: string;
  route: string;
  statusCode: number;
  durationSeconds: number;
};

type HttpSeries = {
  method: string;
  route: string;
  statusCode: number;
  count: number;
  sum: number;
  buckets: number[];
};

type DependencySeries = {
  ready: 0 | 1;
  durationSeconds: number;
};

export type BackgroundJobsMetricSnapshot = {
  observedAtMs: number | null;
  maxSnapshotAgeSeconds: number;
  probeReady: boolean;
  activeWorkers: number;
  heartbeatAgeSeconds: number | null;
  queueJobs: {
    waiting: number;
    active: number;
    delayed: number;
    prioritized: number;
    paused: number;
    waitingChildren: number;
  };
  oldestPendingAgeSeconds: number | null;
  completedTotal: number;
  failedTotal: number;
  deadLetterJobs: number;
  schedulerLagSeconds: Record<string, number | null>;
};

export type OutboxMetricSnapshot = {
  observedAtMs: number | null;
  maxSnapshotAgeSeconds: number;
  enabled: boolean;
  probeReady: boolean;
  events: Record<
    'PENDING' | 'PROCESSING' | 'PUBLISHED' | 'FAILED' | 'DEAD_LETTER',
    number
  >;
  oldestUnpublishedAgeSeconds: number | null;
  staleProcessingEvents: number;
};

function escapeLabel(value: string) {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/"/g, '\\"');
}

function labelSet(labels: Record<string, string>) {
  return `{${Object.entries(labels)
    .map(([key, value]) => `${key}="${escapeLabel(value)}"`)
    .join(',')}}`;
}

@Injectable()
export class MetricsService {
  private readonly httpSeries = new Map<string, HttpSeries>();
  private readonly dependencies = new Map<string, DependencySeries>();
  private backgroundJobs: BackgroundJobsMetricSnapshot | null = null;
  private outbox: OutboxMetricSnapshot | null = null;
  private inFlight = 0;

  requestStarted() {
    this.inFlight += 1;
  }

  observeHttp(observation: HttpObservation) {
    this.inFlight = Math.max(0, this.inFlight - 1);

    const method = observation.method.toUpperCase().slice(0, 16) || 'UNKNOWN';
    const route = observation.route.slice(0, 200) || 'unknown';
    const statusCode = Number.isFinite(observation.statusCode)
      ? Math.min(599, Math.max(100, Math.trunc(observation.statusCode)))
      : 500;
    const durationSeconds = Number.isFinite(observation.durationSeconds)
      ? Math.max(0, observation.durationSeconds)
      : 0;
    const key = `${method}\u0000${route}\u0000${statusCode}`;
    const series = this.httpSeries.get(key) ?? {
      method,
      route,
      statusCode,
      count: 0,
      sum: 0,
      buckets: HTTP_DURATION_BUCKETS_SECONDS.map(() => 0),
    };

    series.count += 1;
    series.sum += durationSeconds;
    HTTP_DURATION_BUCKETS_SECONDS.forEach((upperBound, index) => {
      if (durationSeconds <= upperBound) series.buckets[index] += 1;
    });
    this.httpSeries.set(key, series);
  }

  observeDependency(name: string, ready: boolean, durationSeconds: number) {
    // Nomes são definidos pelo código, nunca por input HTTP.
    this.dependencies.set(name.slice(0, 64), {
      ready: ready ? 1 : 0,
      durationSeconds: Number.isFinite(durationSeconds)
        ? Math.max(0, durationSeconds)
        : 0,
    });
  }

  observeBackgroundJobs(snapshot: BackgroundJobsMetricSnapshot) {
    this.backgroundJobs = {
      ...snapshot,
      queueJobs: { ...snapshot.queueJobs },
      schedulerLagSeconds: { ...snapshot.schedulerLagSeconds },
    };
  }

  observeOutbox(snapshot: OutboxMetricSnapshot) {
    this.outbox = {
      ...snapshot,
      events: { ...snapshot.events },
    };
  }

  renderPrometheus() {
    const lines: string[] = [
      '# HELP restaurant_os_process_uptime_seconds Uptime do processo da API em segundos.',
      '# TYPE restaurant_os_process_uptime_seconds gauge',
      `restaurant_os_process_uptime_seconds ${process.uptime().toFixed(3)}`,
      '# HELP restaurant_os_process_resident_memory_bytes Memória residente do processo da API.',
      '# TYPE restaurant_os_process_resident_memory_bytes gauge',
      `restaurant_os_process_resident_memory_bytes ${process.memoryUsage().rss}`,
      '# HELP restaurant_os_http_requests_in_flight Requisições HTTP atualmente em processamento.',
      '# TYPE restaurant_os_http_requests_in_flight gauge',
      `restaurant_os_http_requests_in_flight ${this.inFlight}`,
      '# HELP restaurant_os_http_requests_total Total de requisições HTTP concluídas.',
      '# TYPE restaurant_os_http_requests_total counter',
    ];

    const series = [...this.httpSeries.values()].sort((a, b) =>
      `${a.method}:${a.route}:${a.statusCode}`.localeCompare(
        `${b.method}:${b.route}:${b.statusCode}`,
      ),
    );

    for (const item of series) {
      const labels = {
        method: item.method,
        route: item.route,
        status_code: String(item.statusCode),
      };
      lines.push(
        `restaurant_os_http_requests_total${labelSet(labels)} ${item.count}`,
      );
    }

    lines.push(
      '# HELP restaurant_os_http_request_duration_seconds Duração das requisições HTTP em segundos.',
      '# TYPE restaurant_os_http_request_duration_seconds histogram',
    );

    for (const item of series) {
      const baseLabels = {
        method: item.method,
        route: item.route,
        status_code: String(item.statusCode),
      };
      HTTP_DURATION_BUCKETS_SECONDS.forEach((upperBound, index) => {
        lines.push(
          `restaurant_os_http_request_duration_seconds_bucket${labelSet({ ...baseLabels, le: String(upperBound) })} ${item.buckets[index]}`,
        );
      });
      lines.push(
        `restaurant_os_http_request_duration_seconds_bucket${labelSet({ ...baseLabels, le: '+Inf' })} ${item.count}`,
        `restaurant_os_http_request_duration_seconds_sum${labelSet(baseLabels)} ${item.sum.toFixed(6)}`,
        `restaurant_os_http_request_duration_seconds_count${labelSet(baseLabels)} ${item.count}`,
      );
    }

    lines.push(
      '# HELP restaurant_os_dependency_ready Último resultado conhecido da dependência: 1 disponível, 0 indisponível.',
      '# TYPE restaurant_os_dependency_ready gauge',
      '# HELP restaurant_os_dependency_probe_duration_seconds Duração do último probe da dependência.',
      '# TYPE restaurant_os_dependency_probe_duration_seconds gauge',
    );

    for (const [name, dependency] of [...this.dependencies.entries()].sort()) {
      const labels = labelSet({ dependency: name });
      lines.push(
        `restaurant_os_dependency_ready${labels} ${dependency.ready}`,
        `restaurant_os_dependency_probe_duration_seconds${labels} ${dependency.durationSeconds.toFixed(6)}`,
      );
    }

    this.renderBackgroundJobs(lines);
    this.renderOutbox(lines);

    return `${lines.join('\n')}\n`;
  }

  private renderOutbox(lines: string[]) {
    const snapshot = this.outbox;
    if (!snapshot) return;

    const hasObservation =
      snapshot.observedAtMs !== null && Number.isFinite(snapshot.observedAtMs);
    const snapshotAgeSeconds = hasObservation
      ? Math.max(0, (Date.now() - snapshot.observedAtMs!) / 1000)
      : -1;
    const fresh =
      hasObservation && snapshotAgeSeconds <= snapshot.maxSnapshotAgeSeconds;
    const ready =
      !snapshot.enabled ||
      (snapshot.probeReady &&
        fresh &&
        snapshot.events.DEAD_LETTER === 0 &&
        snapshot.staleProcessingEvents === 0);

    lines.push(
      '# HELP restaurant_os_outbox_enabled O relay Kafka/outbox esta habilitado neste ambiente.',
      '# TYPE restaurant_os_outbox_enabled gauge',
      `restaurant_os_outbox_enabled ${snapshot.enabled ? 1 : 0}`,
      '# HELP restaurant_os_outbox_ready O snapshot do outbox esta fresco e sem dead-letter ou leases expirados.',
      '# TYPE restaurant_os_outbox_ready gauge',
      `restaurant_os_outbox_ready ${ready ? 1 : 0}`,
      '# HELP restaurant_os_outbox_snapshot_age_seconds Idade do snapshot; -1 significa nunca observado.',
      '# TYPE restaurant_os_outbox_snapshot_age_seconds gauge',
      `restaurant_os_outbox_snapshot_age_seconds ${snapshotAgeSeconds.toFixed(3)}`,
      '# HELP restaurant_os_outbox_events Eventos persistidos por estado.',
      '# TYPE restaurant_os_outbox_events gauge',
    );
    for (const status of [
      'PENDING',
      'PROCESSING',
      'PUBLISHED',
      'FAILED',
      'DEAD_LETTER',
    ] as const) {
      lines.push(
        `restaurant_os_outbox_events${labelSet({ status })} ${snapshot.events[status]}`,
      );
    }
    lines.push(
      '# HELP restaurant_os_outbox_oldest_unpublished_age_seconds Idade do evento nao publicado mais antigo; -1 significa backlog vazio.',
      '# TYPE restaurant_os_outbox_oldest_unpublished_age_seconds gauge',
      `restaurant_os_outbox_oldest_unpublished_age_seconds ${(snapshot.oldestUnpublishedAgeSeconds ?? -1).toFixed(3)}`,
      '# HELP restaurant_os_outbox_stale_processing_events Leases PROCESSING expirados aguardando recovery.',
      '# TYPE restaurant_os_outbox_stale_processing_events gauge',
      `restaurant_os_outbox_stale_processing_events ${snapshot.staleProcessingEvents}`,
    );
  }

  private renderBackgroundJobs(lines: string[]) {
    const snapshot = this.backgroundJobs;
    if (!snapshot) return;

    const observedAtMs = snapshot.observedAtMs;
    const hasValidObservation =
      observedAtMs !== null && Number.isFinite(observedAtMs);
    const snapshotAgeSeconds = hasValidObservation
      ? Math.max(0, (Date.now() - observedAtMs) / 1000)
      : -1;
    lines.push(
      '# HELP restaurant_os_background_jobs_ready Ultimo probe BullMQ e heartbeat distribuido estao saudaveis.',
      '# TYPE restaurant_os_background_jobs_ready gauge',
      `restaurant_os_background_jobs_ready ${snapshot.probeReady && hasValidObservation && snapshotAgeSeconds <= snapshot.maxSnapshotAgeSeconds ? 1 : 0}`,
      '# HELP restaurant_os_background_jobs_snapshot_age_seconds Idade do ultimo snapshot BullMQ valido; -1 significa nunca observado.',
      '# TYPE restaurant_os_background_jobs_snapshot_age_seconds gauge',
      `restaurant_os_background_jobs_snapshot_age_seconds ${snapshotAgeSeconds.toFixed(3)}`,
      '# HELP restaurant_os_background_jobs_workers_active Workers com heartbeat ainda valido.',
      '# TYPE restaurant_os_background_jobs_workers_active gauge',
      `restaurant_os_background_jobs_workers_active ${snapshot.activeWorkers}`,
      '# HELP restaurant_os_background_jobs_worker_heartbeat_age_seconds Idade do heartbeat mais recente; -1 significa ausente.',
      '# TYPE restaurant_os_background_jobs_worker_heartbeat_age_seconds gauge',
      `restaurant_os_background_jobs_worker_heartbeat_age_seconds ${(snapshot.heartbeatAgeSeconds ?? -1).toFixed(3)}`,
      '# HELP restaurant_os_background_jobs_queue_jobs Jobs retidos por estado na fila operacional.',
      '# TYPE restaurant_os_background_jobs_queue_jobs gauge',
    );

    const states: Array<[string, number]> = [
      ['waiting', snapshot.queueJobs.waiting],
      ['active', snapshot.queueJobs.active],
      ['delayed', snapshot.queueJobs.delayed],
      ['prioritized', snapshot.queueJobs.prioritized],
      ['paused', snapshot.queueJobs.paused],
      ['waiting_children', snapshot.queueJobs.waitingChildren],
    ];
    for (const [state, count] of states) {
      lines.push(
        `restaurant_os_background_jobs_queue_jobs${labelSet({ state })} ${count}`,
      );
    }

    lines.push(
      '# HELP restaurant_os_background_jobs_oldest_pending_age_seconds Idade do job pendente mais antigo; -1 significa fila vazia.',
      '# TYPE restaurant_os_background_jobs_oldest_pending_age_seconds gauge',
      `restaurant_os_background_jobs_oldest_pending_age_seconds ${(snapshot.oldestPendingAgeSeconds ?? -1).toFixed(3)}`,
      '# HELP restaurant_os_background_jobs_processed_total Jobs processados segundo o contador distribuido do BullMQ.',
      '# TYPE restaurant_os_background_jobs_processed_total counter',
      `restaurant_os_background_jobs_processed_total${labelSet({ outcome: 'completed' })} ${snapshot.completedTotal}`,
      `restaurant_os_background_jobs_processed_total${labelSet({ outcome: 'failed' })} ${snapshot.failedTotal}`,
      '# HELP restaurant_os_background_jobs_dead_letter_jobs Jobs aguardando revisao manual na DLQ.',
      '# TYPE restaurant_os_background_jobs_dead_letter_jobs gauge',
      `restaurant_os_background_jobs_dead_letter_jobs ${snapshot.deadLetterJobs}`,
      '# HELP restaurant_os_background_jobs_scheduler_lag_seconds Atraso alem do intervalo esperado por job; -1 significa sem baseline.',
      '# TYPE restaurant_os_background_jobs_scheduler_lag_seconds gauge',
    );
    for (const [job, lag] of Object.entries(
      snapshot.schedulerLagSeconds,
    ).sort()) {
      lines.push(
        `restaurant_os_background_jobs_scheduler_lag_seconds${labelSet({ job })} ${(lag ?? -1).toFixed(3)}`,
      );
    }
  }
}
