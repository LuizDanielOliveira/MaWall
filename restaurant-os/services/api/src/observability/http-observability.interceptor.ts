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

type HttpRequest = CorrelatedHttpRequest & {
  method?: string;
  route?: { path?: unknown };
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

  constructor(
    private readonly requestContext: RequestContextService,
    private readonly metrics: MetricsService,
    private readonly config: ConfigService,
  ) {}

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
    };

    const serialized = JSON.stringify(event);
    if (entry.statusCode >= 500) this.logger.error(serialized);
    else if (entry.statusCode >= 400) this.logger.warn(serialized);
    else this.logger.log(serialized);
  }
}
