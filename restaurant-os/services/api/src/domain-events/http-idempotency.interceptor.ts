import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, from, lastValueFrom } from 'rxjs';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { IdempotencyService } from './idempotency.service';
import { normalizeIdempotencyKey } from './idempotency-key';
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
    if (
      this.reflector.getAllAndOverride<boolean>(SKIP_HTTP_IDEMPOTENCY, [
        context.getHandler(),
        context.getClass(),
      ])
    ) {
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<IdempotencyRequest>();
    const method = request.method?.toUpperCase();

    if (!method || !UNSAFE_METHODS.has(method)) {
      return next.handle();
    }

    const user = request.user;
    const rawKey = request.header(IDEMPOTENCY_KEY);

    if (!user || rawKey === undefined) {
      return next.handle();
    }
    const key = normalizeIdempotencyKey(rawKey);
    if (!key) return next.handle();

    return from(
      this.idempotencyService.run({
        tenantId: user.tenantId,
        branchId: user.branchId,
        scope: this.scopeFor(request, method, user.sub),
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

  private scopeFor(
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
