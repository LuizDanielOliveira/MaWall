import {
  CallHandler,
  ExecutionContext,
  Injectable,
  InternalServerErrorException,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, from, lastValueFrom } from 'rxjs';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { IdempotencyService } from './idempotency.service';
import {
  normalizeIdempotencyKey,
  requireIdempotencyKey,
} from './idempotency-key';
import {
  REQUIRE_IDEMPOTENCY,
  type RequiredIdempotencyPolicy,
} from './require-idempotency.decorator';
import { SKIP_HTTP_IDEMPOTENCY } from './skip-http-idempotency.decorator';

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const IDEMPOTENCY_KEY = 'idempotency-key';

type IdempotencyRequest = Omit<
  AuthenticatedRequest,
  'baseUrl' | 'body' | 'originalUrl' | 'params' | 'path' | 'query' | 'route'
> & {
  baseUrl?: string;
  body?: unknown;
  originalUrl?: string;
  params?: unknown;
  path?: string;
  query?: unknown;
  route?: {
    path?: string;
  };
};

@Injectable()
export class HttpIdempotencyInterceptor implements NestInterceptor {
  constructor(
    private readonly idempotencyService: IdempotencyService,
    private readonly reflector: Reflector,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }
    const metadataTargets = [context.getHandler(), context.getClass()];
    const skip = this.reflector.getAllAndOverride<boolean>(
      SKIP_HTTP_IDEMPOTENCY,
      metadataTargets,
    );
    const required =
      this.reflector.getAllAndOverride<RequiredIdempotencyPolicy>(
        REQUIRE_IDEMPOTENCY,
        metadataTargets,
      );
    if (skip && required) {
      throw new InternalServerErrorException({
        code: 'IDEMPOTENCY_POLICY_CONFLICT',
        message:
          'A rota combina politicas idempotentes incompativeis. Corrija o inventario antes de habilita-la.',
      });
    }
    if (skip) {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<IdempotencyRequest>();
    const method = request.method?.toUpperCase();

    if (!method || !UNSAFE_METHODS.has(method)) {
      return next.handle();
    }

    const user = request.user;
    const rawKey = request.header(IDEMPOTENCY_KEY);

    if (required) {
      requireIdempotencyKey(rawKey);
      // A rota requerida e executada pelo kernel transacional do dominio. O
      // wrapper HTTP legado nao consegue colocar o efeito Prisma na mesma
      // transacao do journal e, por isso, nao pode ser usado aqui. Autenticacao
      // permanece nos guards/servico: comandos publicos anonimos tambem usam o
      // decorator e resolvem tenant/filial a partir do recurso publico.
      return next.handle();
    }

    if (!user || rawKey === undefined) {
      return next.handle();
    }
    const key = normalizeIdempotencyKey(rawKey);
    if (!key) return next.handle();

    return from(
      this.idempotencyService.run({
        tenantId: user.tenantId,
        branchId: user.branchId,
        // Compatibilidade de rollout: o wrapper legado mantem a identidade
        // historica ate cada familia migrar para `runTransactional`. Mudar este
        // scope faria uma chave pre-deploy parecer nova. O kernel novo nasce
        // particionado por tenant/filial e nunca inclui usuario no scope.
        scope: this.legacyScopeFor(request, method, user.sub),
        key,
        request: {
          params: request.params,
          query: request.query,
          body: request.body,
        },
        handler: () => lastValueFrom(next.handle()),
      }),
    );
  }

  private legacyScopeFor(
    request: IdempotencyRequest,
    method: string,
    userId: string,
  ) {
    const routePath =
      request.route?.path ??
      request.path ??
      request.originalUrl?.split('?')[0] ??
      'unknown';
    const baseUrl = request.baseUrl ?? '';

    return `http:${userId}:${method}:${baseUrl}${routePath}`;
  }
}
