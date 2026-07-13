import {
  createRequestCorrelation,
  parseTraceparent,
  safeRequestId,
} from './correlation';

describe('HTTP correlation', () => {
  it('preserva um request id seguro e rejeita conteúdo injetável em logs', () => {
    expect(safeRequestId('123e4567-e89b-42d3-a456-426614174000')).toBe(
      '123e4567-e89b-42d3-a456-426614174000',
    );

    const generated = safeRequestId('bad\nforged-log');
    expect(generated).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(safeRequestId('customer-name-as-request-id')).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it('aceita traceparent W3C v00 válido e rejeita IDs zerados', () => {
    expect(
      parseTraceparent(
        '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      ),
    ).toEqual({
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      parentSpanId: '00f067aa0ba902b7',
      traceFlags: '01',
    });
    expect(
      parseTraceparent(
        '00-00000000000000000000000000000000-00f067aa0ba902b7-01',
      ),
    ).toBeNull();
    expect(
      parseTraceparent(
        '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-03',
      ),
    ).toBeNull();
  });

  it('continua o trace recebido, mas cria um span local novo', () => {
    const correlation = createRequestCorrelation(
      '123e4567-e89b-42d3-a456-426614174000',
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    );

    expect(correlation.requestId).toBe('123e4567-e89b-42d3-a456-426614174000');
    expect(correlation.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
    expect(correlation.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(correlation.spanId).not.toBe('00f067aa0ba902b7');
    expect(correlation.traceparent).toBe(
      `00-${correlation.traceId}-${correlation.spanId}-01`,
    );
  });

  it('usa o span HTTP ativo para alinhar resposta, logs e export OTLP', () => {
    const correlation = createRequestCorrelation(undefined, undefined, {
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7',
      traceFlags: 1,
    });

    expect(correlation.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
    expect(correlation.spanId).toBe('00f067aa0ba902b7');
    expect(correlation.traceparent).toBe(
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    );
  });

  it('ignora um contexto ativo malformado e preserva o fallback seguro', () => {
    const correlation = createRequestCorrelation(
      undefined,
      '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
      { traceId: 'tenant@example.com', spanId: 'invalid', traceFlags: 1 },
    );

    expect(correlation.traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
    expect(correlation.spanId).toMatch(/^[0-9a-f]{16}$/);
    expect(correlation.spanId).not.toBe('00f067aa0ba902b7');
  });
});
