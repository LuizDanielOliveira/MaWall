import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { context as otelContext, trace as otelTrace } from '@opentelemetry/api';
import { performance } from 'node:perf_hooks';
import { Observable } from 'rxjs';
import {
  CorrelatedHttpRequest,
  createRequestCorrelation,
  REQUEST_CORRELATION,
} from './correlation';
import { MetricsService } from './metrics.service';
import { RequestContextService } from './request-context.service';
import { resolveBuildIdentity } from '../config/build-identity';
import { pseudonymousOperationalRef } from './safe-log';

type HttpRequest = CorrelatedHttpRequest & {
  method?: string;
  route?: { path?: unknown };
  user?: { tenantId?: unknown };
  store?: { tenantId?: unknown };
};

type HttpResponse = {
  statusCode?: number;
  setHeader(name: string, value: string): void;
};

function stableRoute(context: ExecutionContext, request: HttpRequest) {
  // Express expõe o template cadastrado (ex.: /orders/:id), não o ID real.
  const path = request.route?.path;
  if (typeof path === 'string' && path.length > 0 && path.length <= 200) {
    return path;
  }

  return `${context.getClass().name}.${context.getHandler().name}`.slice(
    0,
    200,
  );
}

function statusFromError(error: unknown) {
  return error instanceof HttpException ? error.getStatus() : 500;
}

@Injectable()
export class HttpObservabilityInterceptor implements NestInterceptor {
  private readonly logger = new Logger('HttpAccess');
  private readonly releaseSha: string | null;

  constructor(
    private readonly requestContext: RequestContextService,
    private readonly metrics: MetricsService,
    private readonly config: ConfigService,
  ) {
    this.releaseSha = resolveBuildIdentity({
      APP_GIT_SHA: this.config.get('APP_GIT_SHA'),
      RAILWAY_GIT_COMMIT_SHA: this.config.get('RAILWAY_GIT_COMMIT_SHA'),
      APP_BUILD_AT: this.config.get('APP_BUILD_AT'),
      APP_SCHEMA_MIGRATION_HEAD: this.config.get('APP_SCHEMA_MIGRATION_HEAD'),
      APP_SCHEMA_FINGERPRINT: this.config.get('APP_SCHEMA_FINGERPRINT'),
    }).commit;
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();

    const http = context.switchToHttp();
    const request = http.getRequest<HttpRequest>();
    const response = http.getResponse<HttpResponse>();
    const activeSpan = otelTrace.getSpan(otelContext.active())?.spanContext();
    const correlation = createRequestCorrelation(
      request.header('x-request-id'),
      request.header('traceparent'),
      activeSpan,
    );
    request[REQUEST_CORRELATION] = correlation;
    response.setHeader('x-request-id', correlation.requestId);
    response.setHeader('traceparent', correlation.traceparent);

    const method = (request.method ?? 'UNKNOWN').toUpperCase();
    const route = stableRoute(context, request);
    const tenantId =
      typeof request.user?.tenantId === 'string'
        ? request.user.tenantId
        : typeof request.store?.tenantId === 'string'
          ? request.store.tenantId
          : null;

    return new Observable((subscriber) =>
      this.requestContext.run(correlation, () => {
        const startedAt = performance.now();
        let errorStatus: number | undefined;
        let recorded = false;
        this.metrics.requestStarted();

        const record = () => {
          if (recorded) return;
          recorded = true;
          const durationMs = Math.max(0, performance.now() - startedAt);
          const statusCode = errorStatus ?? response.statusCode ?? 200;

          this.metrics.observeHttp({
            method,
            route,
            statusCode,
            durationSeconds: durationMs / 1000,
          });
          this.accessLog({
            method,
            route,
            statusCode,
            durationMs,
            requestId: correlation.requestId,
            traceId: correlation.traceId,
            tenantRef: tenantId
              ? pseudonymousOperationalRef(
                  tenantId,
                  this.config.get<string>('LOG_PSEUDONYM_KEY'),
                )
              : null,
          });
        };

        let source: Observable<unknown>;
        try {
          source = next.handle();
        } catch (error) {
          errorStatus = statusFromError(error);
          record();
          throw error;
        }

        const subscription = source.subscribe({
          next: (value) => subscriber.next(value),
          error: (error: unknown) => {
            errorStatus = statusFromError(error);
            record();
            subscriber.error(error);
          },
          complete: () => {
            record();
            subscriber.complete();
          },
        });

        return () => {
          record();
          subscription.unsubscribe();
        };
      }),
    );
  }

  private accessLog(entry: {
    method: string;
    route: string;
    statusCode: number;
    durationMs: number;
    requestId: string;
    traceId: string;
    tenantRef: string | null;
  }) {
    const enabled =
      this.config.get<string>('HTTP_ACCESS_LOG_ENABLED', 'true') === 'true';
    const routineProbe =
      entry.statusCode < 400 &&
      (entry.route.toLowerCase().includes('health') ||
        entry.route.toLowerCase().includes('metrics'));
    if (!enabled || routineProbe) return;

    const event = {
      event: 'http.request.completed',
      method: entry.method,
      route: entry.route,
      statusCode: entry.statusCode,
      durationMs: Number(entry.durationMs.toFixed(2)),
      requestId: entry.requestId,
      traceId: entry.traceId,
      releaseSha: this.releaseSha,
      ...(entry.tenantRef ? { tenantRef: entry.tenantRef } : {}),
    };

    const serialized = JSON.stringify(event);
    if (entry.statusCode >= 500) this.logger.error(serialized);
    else if (entry.statusCode >= 400) this.logger.warn(serialized);
    else this.logger.log(serialized);
  }
}
