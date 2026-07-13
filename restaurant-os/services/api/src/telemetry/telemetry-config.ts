export const DEFAULT_OTEL_SERVICE_NAME = 'restaurant-os-api';
export const DEFAULT_OTEL_SAMPLE_RATIO = 0.1;
export const DEFAULT_OTEL_EXPORT_TIMEOUT_MS = 5_000;

export type TelemetryDisabledReason =
  | 'disabled'
  | 'sdk-disabled'
  | 'invalid-enabled-flag'
  | 'missing-endpoint'
  | 'invalid-endpoint'
  | 'insecure-production-endpoint'
  | 'invalid-service-name'
  | 'invalid-sampler'
  | 'invalid-sample-ratio'
  | 'invalid-export-timeout';

export type DisabledTelemetryConfig = {
  enabled: false;
  reason: TelemetryDisabledReason;
};

export type EnabledTelemetryConfig = {
  enabled: true;
  endpoint: string;
  serviceName: string;
  sampler: 'parentbased_traceidratio';
  sampleRatio: number;
  exportTimeoutMs: number;
};

export type TelemetryConfig = DisabledTelemetryConfig | EnabledTelemetryConfig;

type TelemetryEnvironment = Record<string, string | undefined>;

const SAFE_SERVICE_NAME = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const DECIMAL_NUMBER = /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/;
const POSITIVE_INTEGER = /^\d+$/;

function disabled(reason: TelemetryDisabledReason): DisabledTelemetryConfig {
  return { enabled: false, reason };
}

function parseEndpoint(
  rawValue: string | undefined,
  environment: TelemetryEnvironment,
) {
  const rawEndpoint = rawValue?.trim();
  if (!rawEndpoint) return disabled('missing-endpoint');

  let endpoint: URL;
  try {
    endpoint = new URL(rawEndpoint);
  } catch {
    return disabled('invalid-endpoint');
  }

  const invalidProtocol = !['http:', 'https:'].includes(endpoint.protocol);
  const hasEmbeddedCredentials = Boolean(
    endpoint.username || endpoint.password,
  );
  const hasQueryOrFragment =
    Boolean(endpoint.search || endpoint.hash) || /[?#]/.test(rawEndpoint);
  if (
    invalidProtocol ||
    hasEmbeddedCredentials ||
    hasQueryOrFragment ||
    !endpoint.hostname
  ) {
    return disabled('invalid-endpoint');
  }

  const insecureProductionEndpoint =
    environment.NODE_ENV === 'production' &&
    endpoint.protocol !== 'https:' &&
    environment.OTEL_ALLOW_INSECURE_ENDPOINT?.trim().toLowerCase() !== 'true';
  if (insecureProductionEndpoint) {
    return disabled('insecure-production-endpoint');
  }

  return endpoint.toString();
}

function parseSampleRatio(rawValue: string | undefined) {
  const value = rawValue?.trim();
  if (!value) return DEFAULT_OTEL_SAMPLE_RATIO;
  if (!DECIMAL_NUMBER.test(value)) return null;

  const ratio = Number(value);
  return Number.isFinite(ratio) && ratio >= 0 && ratio <= 1 ? ratio : null;
}

function parseExportTimeout(rawValue: string | undefined) {
  const value = rawValue?.trim();
  if (!value) return DEFAULT_OTEL_EXPORT_TIMEOUT_MS;
  if (!POSITIVE_INTEGER.test(value)) return null;

  const timeout = Number(value);
  return Number.isSafeInteger(timeout) && timeout >= 1_000 && timeout <= 30_000
    ? timeout
    : null;
}

/**
 * Resolve somente a fatia de tracing da API. Toda configuração inválida
 * desabilita o SDK sem impedir o bootstrap do produto.
 */
export function resolveTelemetryConfig(
  environment: TelemetryEnvironment,
): TelemetryConfig {
  const enabled = environment.OTEL_ENABLED?.trim().toLowerCase();
  if (!enabled || enabled === 'false') return disabled('disabled');
  if (enabled !== 'true') return disabled('invalid-enabled-flag');

  if (environment.OTEL_SDK_DISABLED?.trim().toLowerCase() === 'true') {
    return disabled('sdk-disabled');
  }

  const endpoint = parseEndpoint(
    environment.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT,
    environment,
  );
  if (typeof endpoint !== 'string') return endpoint;

  const serviceName =
    environment.OTEL_SERVICE_NAME?.trim() || DEFAULT_OTEL_SERVICE_NAME;
  if (!SAFE_SERVICE_NAME.test(serviceName)) {
    return disabled('invalid-service-name');
  }

  const sampler =
    environment.OTEL_TRACES_SAMPLER?.trim().toLowerCase() ||
    'parentbased_traceidratio';
  if (sampler !== 'parentbased_traceidratio') {
    return disabled('invalid-sampler');
  }

  const sampleRatio = parseSampleRatio(environment.OTEL_TRACES_SAMPLER_ARG);
  if (sampleRatio === null) return disabled('invalid-sample-ratio');

  const exportTimeoutMs = parseExportTimeout(
    environment.OTEL_EXPORTER_OTLP_TRACES_TIMEOUT,
  );
  if (exportTimeoutMs === null) return disabled('invalid-export-timeout');

  return {
    enabled: true,
    endpoint,
    serviceName,
    sampler,
    sampleRatio,
    exportTimeoutMs,
  };
}
