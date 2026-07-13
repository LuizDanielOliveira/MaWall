import type { Span } from '@opentelemetry/api';
import type { RequestOptions } from 'node:http';

const REDACTED = '[REDACTED]';

const HTTP_SENSITIVE_ATTRIBUTES = [
  'client.address',
  'http.client_ip',
  'http.target',
  'http.url',
  'http.user_agent',
  'net.peer.ip',
  'network.peer.address',
  'url.full',
  'url.path',
  'url.query',
  'user_agent.original',
] as const;

const POSTGRES_SENSITIVE_ATTRIBUTES = [
  'db.connection_string',
  'db.postgresql.plan',
  'db.postgresql.values',
  'db.query.text',
  'db.statement',
  'db.user',
] as const;

function redactAttributes(span: Span, names: readonly string[]) {
  for (const name of names) span.setAttribute(name, REDACTED);
}

export function redactHttpSpan(span: Span) {
  redactAttributes(span, HTTP_SENSITIVE_ATTRIBUTES);
}

export function redactPostgresSpan(span: Span) {
  redactAttributes(span, POSTGRES_SENSITIVE_ATTRIBUTES);
}

export function shouldIgnoreIncomingRequest(url: string | undefined) {
  const path = (url ?? '').split(/[?#]/, 1)[0];
  return path === '/api/metrics' || /^\/api\/health(?:\/|$)/.test(path);
}

function defaultPort(protocol: string) {
  return protocol === 'https:' ? '443' : '80';
}

function requestHostname(options: RequestOptions) {
  if (typeof options.hostname === 'string') return options.hostname;
  if (typeof options.host !== 'string') return '';

  try {
    return new URL(`${options.protocol ?? 'http:'}//${options.host}`).hostname;
  } catch {
    return options.host.replace(/:\d+$/, '');
  }
}

function requestPort(options: RequestOptions, protocol: string) {
  if (options.port !== undefined && options.port !== '') {
    return String(options.port);
  }
  if (typeof options.host === 'string') {
    try {
      const parsed = new URL(`${protocol}//${options.host}`);
      if (parsed.port) return parsed.port;
    } catch {
      // Uma opção malformada simplesmente não corresponde ao collector.
    }
  }
  return defaultPort(protocol);
}

/** Impede que o exportador OTLP instrumente a própria chamada de export. */
export function isCollectorRequest(
  options: RequestOptions,
  endpointValue: string,
) {
  let endpoint: URL;
  try {
    endpoint = new URL(endpointValue);
  } catch {
    return false;
  }

  const protocol = options.protocol ?? endpoint.protocol;
  const path = String(options.path ?? '/').split(/[?#]/, 1)[0];
  const collectorPort = endpoint.port || defaultPort(endpoint.protocol);

  return (
    protocol === endpoint.protocol &&
    requestHostname(options).toLowerCase() ===
      endpoint.hostname.toLowerCase() &&
    requestPort(options, protocol) === collectorPort &&
    path === endpoint.pathname
  );
}
