import { MetricsService } from './metrics.service';

describe('MetricsService', () => {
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
});
