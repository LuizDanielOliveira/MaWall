import type { Span } from '@opentelemetry/api';
import {
  isCollectorRequest,
  redactHttpSpan,
  redactPostgresSpan,
  shouldIgnoreIncomingRequest,
} from './telemetry-hooks';

describe('OpenTelemetry privacy hooks', () => {
  it('remove probes e scrape da amostragem HTTP', () => {
    expect(shouldIgnoreIncomingRequest('/api/health')).toBe(true);
    expect(shouldIgnoreIncomingRequest('/api/health/ready?full=true')).toBe(
      true,
    );
    expect(shouldIgnoreIncomingRequest('/api/metrics')).toBe(true);
    expect(shouldIgnoreIncomingRequest('/api/orders/123')).toBe(false);
    expect(shouldIgnoreIncomingRequest('/api/health-data')).toBe(false);
  });

  it('evita o loop de auto-instrumentação do exportador', () => {
    const endpoint = 'https://otel.internal:4318/v1/traces';
    expect(
      isCollectorRequest(
        {
          protocol: 'https:',
          hostname: 'otel.internal',
          port: 4318,
          path: '/v1/traces',
        },
        endpoint,
      ),
    ).toBe(true);
    expect(
      isCollectorRequest(
        {
          protocol: 'https:',
          hostname: 'otel.internal',
          port: 4318,
          path: '/other',
        },
        endpoint,
      ),
    ).toBe(false);
  });

  it('sobrescreve URL, IP, user-agent, SQL e parâmetros antes do export', () => {
    const setAttribute = jest.fn();
    const span = { setAttribute } as unknown as Span;

    redactHttpSpan(span);
    redactPostgresSpan(span);

    const calls = Object.fromEntries(
      setAttribute.mock.calls as [string, unknown][],
    );
    expect(calls['url.query']).toBe('[REDACTED]');
    expect(calls['client.address']).toBe('[REDACTED]');
    expect(calls['user_agent.original']).toBe('[REDACTED]');
    expect(calls['db.query.text']).toBe('[REDACTED]');
    expect(calls['db.postgresql.values']).toBe('[REDACTED]');
  });

  it('não corresponde opções malformadas ao collector', () => {
    expect(
      isCollectorRequest(
        { host: 'not a valid host:::' },
        'https://otel.internal/v1/traces',
      ),
    ).toBe(false);
  });
});
