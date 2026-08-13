import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import {
  ExpressInstrumentation,
  ExpressLayerType,
} from '@opentelemetry/instrumentation-express';
import { HttpInstrumentation } from '@opentelemetry/instrumentation-http';
import { PgInstrumentation } from '@opentelemetry/instrumentation-pg';
import { NodeSDK, tracing } from '@opentelemetry/sdk-node';
import {
  PrivacyPreservingTraceExporter,
  type TraceExporterDelegate,
} from './privacy-preserving-trace-exporter';
import {
  type EnabledTelemetryConfig,
  resolveTelemetryConfig,
  type TelemetryDisabledReason,
} from './telemetry-config';
import {
  isCollectorRequest,
  redactHttpSpan,
  redactPostgresSpan,
  shouldIgnoreIncomingRequest,
} from './telemetry-hooks';
import { resolveBuildIdentity } from '../config/build-identity';

export type TelemetryRuntimeReason = TelemetryDisabledReason | 'startup-failed';

export type TelemetryHandle = {
  enabled: boolean;
  reason?: TelemetryRuntimeReason;
  shutdown(): Promise<void>;
};

type TelemetrySdk = {
  start(): void;
  shutdown(): Promise<void>;
};

type TelemetryLogLevel = 'info' | 'warn';
type TelemetryLog = (
  level: TelemetryLogLevel,
  event: string,
  details?: Record<string, string | number | boolean>,
) => void;

export type TelemetryDependencies = {
  createSdk?: (config: EnabledTelemetryConfig) => TelemetrySdk;
  log?: TelemetryLog;
};

function defaultLog(
  level: TelemetryLogLevel,
  event: string,
  details: Record<string, string | number | boolean> = {},
) {
  const serialized = JSON.stringify({
    event,
    releaseSha: resolveBuildIdentity(process.env).commit,
    ...details,
  });
  if (level === 'warn') console.warn(serialized);
  else console.info(serialized);
}

function withStableSemanticConventions<T>(factory: () => T) {
  const key = 'OTEL_SEMCONV_STABILITY_OPT_IN';
  const previous = process.env[key];
  process.env[key] = 'http,database';
  try {
    return factory();
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
}

function createSdk(config: EnabledTelemetryConfig): TelemetrySdk {
  return withStableSemanticConventions(() => {
    const exporter: TraceExporterDelegate = new OTLPTraceExporter({
      url: config.endpoint,
      timeoutMillis: config.exportTimeoutMs,
    });

    return new NodeSDK({
      autoDetectResources: false,
      serviceName: config.serviceName,
      sampler: new tracing.ParentBasedSampler({
        root: new tracing.TraceIdRatioBasedSampler(config.sampleRatio),
      }),
      traceExporter: new PrivacyPreservingTraceExporter(exporter),
      metricReaders: [],
      logRecordProcessors: [],
      spanLimits: {
        attributeCountLimit: 32,
        attributeValueLengthLimit: 256,
        eventCountLimit: 8,
        linkCountLimit: 8,
      },
      instrumentations: [
        new HttpInstrumentation({
          ignoreIncomingRequestHook: (request) =>
            shouldIgnoreIncomingRequest(request.url),
          ignoreOutgoingRequestHook: (request) =>
            isCollectorRequest(request, config.endpoint),
          requestHook: redactHttpSpan,
          requireParentforOutgoingSpans: true,
        }),
        new ExpressInstrumentation({
          // Mantém a descoberta do template da rota sem criar um span por
          // middleware/handler do Nest.
          ignoreLayersType: [
            ExpressLayerType.MIDDLEWARE,
            ExpressLayerType.REQUEST_HANDLER,
            ExpressLayerType.ROUTER,
          ],
        }),
        new PgInstrumentation({
          addSqlCommenterCommentToQueries: false,
          enableTraceContextPropagation: false,
          enhancedDatabaseReporting: false,
          ignoreConnectSpans: true,
          requestHook: redactPostgresSpan,
          requireParentSpan: true,
        }),
      ],
    });
  });
}

function disabledHandle(reason: TelemetryRuntimeReason): TelemetryHandle {
  return {
    enabled: false,
    reason,
    shutdown: () => Promise.resolve(),
  };
}

export function startTelemetry(
  environment: NodeJS.ProcessEnv = process.env,
  dependencies: TelemetryDependencies = {},
): TelemetryHandle {
  const config = resolveTelemetryConfig(environment);
  const log = dependencies.log ?? defaultLog;
  if (!config.enabled) {
    log(config.reason === 'disabled' ? 'info' : 'warn', 'telemetry.disabled', {
      reason: config.reason,
    });
    return disabledHandle(config.reason);
  }

  const sdkFactory = dependencies.createSdk ?? createSdk;
  let sdk: TelemetrySdk;
  try {
    sdk = sdkFactory(config);
    sdk.start();
  } catch {
    log('warn', 'telemetry.disabled', { reason: 'startup-failed' });
    return disabledHandle('startup-failed');
  }

  log('info', 'telemetry.started', {
    serviceName: config.serviceName,
    sampleRatio: config.sampleRatio,
  });

  let shutdownPromise: Promise<void> | undefined;
  return {
    enabled: true,
    shutdown() {
      shutdownPromise ??= sdk.shutdown().catch(() => {
        log('warn', 'telemetry.shutdown.failed');
        throw new Error('OpenTelemetry shutdown failed');
      });
      return shutdownPromise;
    },
  };
}
