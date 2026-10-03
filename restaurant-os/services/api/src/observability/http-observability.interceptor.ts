import {
  CallHandler,
  ExecutionContext,
  HttpException,
  Injectable,
  Logger,
  NestInterceptor,
  Optional,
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
import { ClientIpTrustObserver } from './client-ip-trust.observer';
import { resolveBuildIdentity } from '../config/build-identity';
import { pseudonymousOperationalRef } from './safe-log';
import {
  CLIENT_IP_BRIDGE,
  clientIpFamilyOf,
  clientIpKindOf,
  ipRangeOf,
} from '../security/client-ip';

type HttpRequest = CorrelatedHttpRequest & {
  method?: string;
  route?: { path?: unknown };
  user?: { tenantId?: unknown };
  store?: { tenantId?: unknown };
  ip?: unknown;
  originalUrl?: string;
  url?: string;
  socket?: { remoteAddress?: unknown };
  headers?: Record<string, string | string[] | undefined>;
  [CLIENT_IP_BRIDGE]?: string;
};

/**
 * DE ONDE VEM O IP DE QUEM PEDE, SEM O IP (02/10/2026, achado X11).
 *
 * So nas rotas `/api/public/` — as do cliente final, onde todo teto por IP e
 * o "1o pedido" dependem de `req.ip` ser o cliente e nao o proxy. Cinco
 * campos, todos de cardinalidade fechada e nenhum com endereco:
 *
 *   - `clientIpKind`: a classe de `req.ip` depois do `trust proxy` — em
 *     producao saudavel e `public`; `private` quer dizer que um salto interno
 *     da Railway ainda esta fora de `TRUST_PROXY`;
 *   - `clientIpFamily`: `v4` ou `v6` (onda R3, seg m10) — mede a fatia de
 *     clientes em IPv6, que desde a R3 contam por /64 nos tetos por IP;
 *   - `peerIpRange`: a faixa de quem CONECTOU no processo (o proxy) — e o
 *     numero que diz qual CIDR `TRUST_PROXY` precisa listar;
 *   - `forwardedHops`: quantos enderecos o X-Forwarded-For trouxe (ate 9);
 *   - `clientIpBridge`: o que aconteceu com o cabecalho assinado da ponte da
 *     loja, quando veio (`accepted` ou o motivo da recusa).
 */
function clientIpDiagnostics(request: HttpRequest): {
  clientIpKind?: ReturnType<typeof clientIpKindOf>;
  clientIpFamily?: ReturnType<typeof clientIpFamilyOf>;
  peerIpRange?: ReturnType<typeof ipRangeOf>;
  forwardedHops?: number;
  clientIpBridge?: string;
} {
  const path = request.originalUrl ?? request.url ?? '';
  if (!path.startsWith('/api/public/')) return {};
  const forwarded = request.headers?.['x-forwarded-for'];
  const chain = Array.isArray(forwarded) ? forwarded.join(',') : forwarded;
  const forwardedHops = chain
    ? Math.min(9, chain.split(',').filter((hop) => hop.trim()).length)
    : 0;
  const bridge = request[CLIENT_IP_BRIDGE];
  return {
    clientIpKind: clientIpKindOf(request.ip),
    clientIpFamily: clientIpFamilyOf(request.ip),
    peerIpRange: ipRangeOf(request.socket?.remoteAddress),
    forwardedHops,
    ...(bridge ? { clientIpBridge: bridge } : {}),
  };
}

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
    /*
     * A medida do "IP de verdade" (onda R1, c3): so a CLASSE de cada requisicao
     * publica, numa janela em memoria. Opcional e por ultimo — os specs montam
     * este interceptor por posicao; sem ele nada muda no log de acesso.
     */
    @Optional() private readonly clientIpTrust?: ClientIpTrustObserver,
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
    const ipDiagnostics = clientIpDiagnostics(request);
    if (ipDiagnostics.clientIpKind) {
      this.clientIpTrust?.observe(ipDiagnostics.clientIpKind);
    }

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
            ipDiagnostics,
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
    ipDiagnostics: ReturnType<typeof clientIpDiagnostics>;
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
      ...entry.ipDiagnostics,
    };

    const serialized = JSON.stringify(event);
    if (entry.statusCode >= 500) this.logger.error(serialized);
    else if (entry.statusCode >= 400) this.logger.warn(serialized);
    else this.logger.log(serialized);
  }
}
