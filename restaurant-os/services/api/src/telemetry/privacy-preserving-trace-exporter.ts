import type { Attributes, AttributeValue } from '@opentelemetry/api';
import type { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';

type ExportedSpans = Parameters<OTLPTraceExporter['export']>[0];
type ExportedSpan = ExportedSpans[number];
type ExportResultCallback = Parameters<OTLPTraceExporter['export']>[1];

export type TraceExporterDelegate = Pick<
  OTLPTraceExporter,
  'export' | 'forceFlush' | 'shutdown'
>;

const SAFE_TRACE_ATTRIBUTES = new Set([
  'db.operation.name',
  'db.system',
  'db.system.name',
  'error.type',
  'http.flavor',
  'http.method',
  'http.request.method',
  'http.response.status_code',
  'http.route',
  'http.scheme',
  'http.status_code',
  'network.protocol.version',
  'url.scheme',
]);

const SAFE_RESOURCE_ATTRIBUTES = new Set([
  'service.name',
  'telemetry.sdk.language',
  'telemetry.sdk.name',
  'telemetry.sdk.version',
]);

const SAFE_TEXT = /^[\x20-\x7e]{1,200}$/;
const HTTP_METHOD =
  /^(?:CONNECT|DELETE|GET|HEAD|OPTIONS|PATCH|POST|PUT|TRACE)$/;
const DATABASE_OPERATION =
  /^(?:ALTER|BEGIN|CALL|COMMIT|CREATE|DELETE|DROP|EXECUTE|INSERT|MERGE|ROLLBACK|SELECT|SET|TRUNCATE|UPDATE)$/;
const SAFE_OPERATION_SPAN_NAMES = new Set([
  'background.projection.catch-up',
  'background.deadline.scan',
  'background.outbox.relay',
  'background.operational-load.capture',
  'background.operational-alerts.scan',
  'background.public-order.expire',
  'background.payment.reconcile',
  'background.sinapse.outcome.evaluate',
  'background.sinapse.pattern.refresh',
  'background.sinapse.consolidation.run',
  'background.sinapse.initiative.scan',
  'outbox.publish',
]);

function safeAttributeValue(value: AttributeValue): AttributeValue | undefined {
  if (typeof value !== 'string') return value;
  return SAFE_TEXT.test(value) ? value : undefined;
}

function sanitizeAttributes(attributes: Attributes, allowlist: Set<string>) {
  const sanitized: Attributes = {};
  for (const [name, value] of Object.entries(attributes)) {
    if (!allowlist.has(name) || value === undefined) continue;
    const safeValue = safeAttributeValue(value);
    if (safeValue !== undefined) sanitized[name] = safeValue;
  }
  return sanitized;
}

export function sanitizeTraceAttributes(attributes: Attributes) {
  return sanitizeAttributes(attributes, SAFE_TRACE_ATTRIBUTES);
}

function safeSpanName(span: ExportedSpan, attributes: Attributes) {
  if (SAFE_OPERATION_SPAN_NAMES.has(span.name)) return span.name;

  const method = attributes['http.request.method'] ?? attributes['http.method'];
  const route = attributes['http.route'];
  if (
    typeof method === 'string' &&
    HTTP_METHOD.test(method) &&
    typeof route === 'string' &&
    SAFE_TEXT.test(route)
  ) {
    return `${method} ${route}`;
  }

  if (typeof method === 'string' && HTTP_METHOD.test(method)) return method;

  const databaseOperation = attributes['db.operation.name'];
  if (
    typeof databaseOperation === 'string' &&
    DATABASE_OPERATION.test(databaseOperation)
  ) {
    return `postgresql.${databaseOperation.toLowerCase()}`;
  }

  if (span.name === 'pg.connect' || span.name === 'pg-pool.connect') {
    return span.name;
  }

  return 'operation';
}

function sanitizeResource(resource: ExportedSpan['resource']) {
  const safeAttributes = sanitizeAttributes(
    resource.attributes,
    SAFE_RESOURCE_ATTRIBUTES,
  );

  return new Proxy(resource, {
    get(target, property): unknown {
      if (property === 'attributes') return safeAttributes;
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function'
        ? (value.bind(target) as unknown)
        : value;
    },
  });
}

export function sanitizeSpanForExport(span: ExportedSpan): ExportedSpan {
  const attributes = sanitizeTraceAttributes(span.attributes);
  const resource = sanitizeResource(span.resource);
  const links = span.links.map((link) => ({ ...link, attributes: {} }));
  const status = { code: span.status.code };
  const name = safeSpanName(span, attributes);

  return new Proxy(span, {
    get(target, property): unknown {
      if (property === 'attributes') return attributes;
      if (property === 'events') return [];
      if (property === 'links') return links;
      if (property === 'name') return name;
      if (property === 'resource') return resource;
      if (property === 'status') return status;
      const value: unknown = Reflect.get(target, property, target);
      return typeof value === 'function'
        ? (value.bind(target) as unknown)
        : value;
    },
  });
}

/**
 * Última barreira antes da rede: exporta apenas atributos operacionais de
 * baixa cardinalidade e remove mensagens, stack traces e atributos de links.
 */
export class PrivacyPreservingTraceExporter {
  constructor(private readonly delegate: TraceExporterDelegate) {}

  export(spans: ExportedSpans, resultCallback: ExportResultCallback) {
    this.delegate.export(spans.map(sanitizeSpanForExport), resultCallback);
  }

  forceFlush() {
    return this.delegate.forceFlush();
  }

  shutdown() {
    return this.delegate.shutdown();
  }
}
