import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { JwtPayload } from '../auth/auth.types';
import { requireIdempotencyKey } from './idempotency-key';
import {
  IdempotencyService,
  type TransactionalIdempotencyCommandContext,
} from './idempotency.service';

type CriticalCommandOptions<TResult> = {
  scope: string;
  key: unknown;
  request: unknown;
  resourceType?: string;
  resourceId?: string;
  unorderedArrayPaths?: readonly string[];
  handler: (
    command: TransactionalIdempotencyCommandContext,
  ) => Promise<TResult>;
};

/**
 * Fronteira única para comandos autenticados de filial. A validação continua
 * também no interceptor/decorator, mas este contrato fail-closed protege calls
 * diretos e impede journal tenant-wide por acidente quando falta filial ativa.
 */
export function runCriticalBranchCommand<TResult>(
  idempotency: IdempotencyService | undefined,
  user: JwtPayload,
  options: CriticalCommandOptions<TResult>,
): Promise<TResult> {
  if (!idempotency) throw kernelUnavailable();
  if (!user.branchId) {
    throw new BadRequestException({
      code: 'ACTIVE_BRANCH_REQUIRED',
      message: 'Usuario sem filial ativa.',
    });
  }

  return idempotency.runTransactional({
    tenantId: user.tenantId,
    branchId: user.branchId,
    actorId: user.sub,
    scope: options.scope,
    key: requireIdempotencyKey(options.key),
    request: options.request,
    resourceType: options.resourceType,
    resourceId: options.resourceId,
    unorderedArrayPaths: options.unorderedArrayPaths,
    handler: options.handler,
  });
}

/** Comandos públicos resolvem tenant/filial pelo PublicStoreGuard, sem user. */
export function runCriticalPublicCommand<TResult>(
  idempotency: IdempotencyService | undefined,
  store: { tenantId: string; branchId: string },
  options: CriticalCommandOptions<TResult>,
): Promise<TResult> {
  if (!idempotency) throw kernelUnavailable();
  return idempotency.runTransactional({
    tenantId: store.tenantId,
    branchId: store.branchId,
    actorId: null,
    scope: options.scope,
    key: requireIdempotencyKey(options.key),
    request: options.request,
    resourceType: options.resourceType,
    resourceId: options.resourceId,
    unorderedArrayPaths: options.unorderedArrayPaths,
    handler: options.handler,
  });
}

function kernelUnavailable() {
  return new ServiceUnavailableException({
    code: 'IDEMPOTENCY_KERNEL_UNAVAILABLE',
    message: 'Kernel transacional de idempotencia indisponivel.',
  });
}
