import {
  CallHandler,
  ExecutionContext,
  Injectable,
  InternalServerErrorException,
  Optional,
  ServiceUnavailableException,
  UnauthorizedException,
  NestInterceptor,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { Observable, from, lastValueFrom } from 'rxjs';
import type { AuthenticatedRequest } from '../auth/auth.types';
import { effectiveActorId } from '../auth/effective-actor';
import { IdempotencyService } from './idempotency.service';
import { requireIdempotencyKey } from './idempotency-key';
import {
  REQUIRE_IDEMPOTENCY,
  type RequiredIdempotencyPolicy,
} from './require-idempotency.decorator';
import {
  SKIP_HTTP_IDEMPOTENCY,
  type SkipIdempotencyPolicy,
} from './skip-http-idempotency.decorator';
import { withoutApprovalTokens } from './approval-token-fingerprint';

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
    @Optional() private readonly configService?: ConfigService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') {
      return next.handle();
    }
    const metadataTargets = [context.getHandler(), context.getClass()];
    const skip = this.reflector.getAllAndOverride<SkipIdempotencyPolicy>(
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
      if (skip.reason === 'CANONICAL_DEFAULT_OFF') {
        if (this.capabilityEnabled(skip)) {
          throw new InternalServerErrorException({
            code: 'IDEMPOTENCY_DEFAULT_OFF_CAPABILITY_ENABLED',
            message:
              'Capability habilitada sem policy transacional. Migre a rota para REQUIRED antes de ativa-la.',
          });
        }
        // Uma excecao default-off e uma parede, nao uma dispensa para executar
        // sem receipt. O nome da env fica somente no inventario interno: a
        // resposta publica e estavel e nao revela configuracao do ambiente.
        throw new ServiceUnavailableException({
          code: 'IDEMPOTENCY_DEFAULT_OFF_CAPABILITY_DISABLED',
          message: 'Capability indisponivel neste perfil de release.',
        });
      }
      return next.handle();
    }

    const request = context.switchToHttp().getRequest<IdempotencyRequest>();
    const method = request.method?.toUpperCase();

    if (!method || !UNSAFE_METHODS.has(method)) {
      return next.handle();
    }

    const user = request.user;
    const rawKey = request.header(IDEMPOTENCY_KEY);

    if (!required) {
      throw new InternalServerErrorException({
        code: 'IDEMPOTENCY_POLICY_MISSING',
        message:
          'Mutacao sem policy idempotente explicita. Corrija o inventario antes de habilita-la.',
      });
    }

    const key = requireIdempotencyKey(rawKey);
    // `domain` ja chama o kernel com o contexto resolvido pelo servico (inclusive
    // rotas publicas anonimas). `http` abre o kernel aqui; o proxy Prisma ambiente
    // encaminha todos os delegates e transacoes aninhadas do handler ao mesmo tx.
    if (required.execution !== 'http') return next.handle();
    if (!user) {
      throw new UnauthorizedException({
        code: 'IDEMPOTENCY_TENANT_CONTEXT_REQUIRED',
        message: 'Comando transacional sem identidade autenticada.',
      });
    }

    return from(
      this.idempotencyService.runTransactional({
        tenantId: user.tenantId,
        branchId: user.branchId,
        actorId: effectiveActorId(user),
        scope: required.scope,
        key,
        request: {
          params: request.params,
          query: request.query,
          // Sem os comprovantes do gerente: credencial nao e pedido.
          body: withoutApprovalTokens(request.body),
        },
        unorderedArrayPaths: required.unorderedArrayPaths,
        receiptVersion: required.receiptVersion,
        resourceType: 'HttpCommand',
        handler: () => lastValueFrom(next.handle()),
      }),
    );
  }

  private capabilityEnabled(
    policy: Extract<SkipIdempotencyPolicy, { reason: 'CANONICAL_DEFAULT_OFF' }>,
  ) {
    const configured = this.configService?.get<unknown>(policy.capability);
    if (policy.activation === 'PRESENT') {
      return typeof configured === 'string' && configured.trim().length > 0;
    }
    return (
      configured === true ||
      (typeof configured === 'string' &&
        configured.trim().toLowerCase() === 'true')
    );
  }
}
