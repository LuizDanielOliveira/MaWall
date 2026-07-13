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

    return `${lines.join('\n')}\n`;
  }
}
