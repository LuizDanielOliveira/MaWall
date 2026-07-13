import { SpanKind, SpanStatusCode } from '@opentelemetry/api';
import {
  PrivacyPreservingTraceExporter,
  sanitizeSpanForExport,
  sanitizeTraceAttributes,
  type TraceExporterDelegate,
} from './privacy-preserving-trace-exporter';

type ExportedSpan = Parameters<TraceExporterDelegate['export']>[0][number];

function fakeSpan(): ExportedSpan {
  return {
    name: 'GET /customers/alice@example.com',
    kind: SpanKind.SERVER,
    spanContext: () => ({
      traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
      spanId: '00f067aa0ba902b7',
      traceFlags: 1,
    }),
    startTime: [1, 0],
    endTime: [1, 1],
    status: {
      code: SpanStatusCode.ERROR,
      message: 'customer alice@example.com failed',
    },
    attributes: {
      'http.request.method': 'GET',
      'http.route': '/customers/:id',
      'http.response.status_code': 500,
      'url.full': 'https://api/customers/alice@example.com?token=secret',
      'db.query.text': "select * from users where email='alice@example.com'",
      'custom.customer.email': 'alice@example.com',
    },
    links: [
      {
        context: {
          traceId: '4bf92f3577b34da6a3ce929d0e0e4736',
          spanId: '00f067aa0ba902b7',
          traceFlags: 1,
        },
        attributes: { email: 'alice@example.com' },
      },
    ],
    events: [
      {
        name: 'exception',
        time: [1, 0],
        attributes: {
          'exception.message': 'alice@example.com',
          'exception.stacktrace': 'secret stack',
        },
        droppedAttributesCount: 0,
      },
    ],
    duration: [0, 1],
    ended: true,
    resource: {
      attributes: {
        'service.name': 'restaurant-os-api',
        'host.name': 'private-host',
        'process.command_args': ['--token=secret'],
      },
    },
    instrumentationScope: { name: 'test' },
    droppedAttributesCount: 0,
    droppedEventsCount: 0,
    droppedLinksCount: 0,
  } as unknown as ExportedSpan;
}

describe('privacy preserving trace exporter', () => {
  it('usa allowlist de baixa cardinalidade', () => {
    expect(
      sanitizeTraceAttributes({
        'http.request.method': 'GET',
        'http.route': '/orders/:id',
        'url.full': 'https://api/orders/secret',
        customer: 'alice@example.com',
      }),
    ).toEqual({
      'http.request.method': 'GET',
      'http.route': '/orders/:id',
    });
  });

  it('remove PII, mensagens, stack traces e metadados de host', () => {
    const sanitized = sanitizeSpanForExport(fakeSpan());

    expect(sanitized.name).toBe('GET /customers/:id');
    expect(sanitized.attributes).toEqual({
      'http.request.method': 'GET',
      'http.route': '/customers/:id',
      'http.response.status_code': 500,
    });
    expect(sanitized.status).toEqual({ code: SpanStatusCode.ERROR });
    expect(sanitized.events).toEqual([]);
    expect(sanitized.links[0]?.attributes).toEqual({});
    expect(sanitized.resource.attributes).toEqual({
      'service.name': 'restaurant-os-api',
    });
  });

  it('aplica a sanitização no último limite antes da rede', () => {
    let exported: ExportedSpan[] = [];
    const delegate: TraceExporterDelegate = {
      export(spans, callback) {
        exported = spans;
        callback({ code: 0 });
      },
      forceFlush: () => Promise.resolve(),
      shutdown: () => Promise.resolve(),
    };
    const exporter = new PrivacyPreservingTraceExporter(delegate);

    exporter.export([fakeSpan()], () => undefined);

    expect(exported[0]?.attributes['url.full']).toBeUndefined();
    expect(JSON.stringify(exported)).not.toContain('alice@example.com');
    expect(JSON.stringify(exported)).not.toContain('secret');
  });

  it('preserva somente nomes operacionais estáticos conhecidos', () => {
    const safe = {
      ...fakeSpan(),
      name: 'background.deadline.scan',
      attributes: {},
    } as ExportedSpan;
    const unknown = {
      ...fakeSpan(),
      name: 'background.tenant-secret',
      attributes: {},
    } as ExportedSpan;

    expect(sanitizeSpanForExport(safe).name).toBe('background.deadline.scan');
    expect(sanitizeSpanForExport(unknown).name).toBe('operation');
  });
});
