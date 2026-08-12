import { SetMetadata } from '@nestjs/common';
import type { CommandFingerprintOptions } from './canonical-command-fingerprint';

export const REQUIRE_IDEMPOTENCY = 'http-idempotency:required-command';

export type RequiredIdempotencyPolicy = CommandFingerprintOptions & {
  /** Nome estavel da familia do comando; nunca inclua usuario ou URL concreta. */
  scope: string;
  /** Versao do schema do recibo persistido e devolvido em replay. */
  receiptVersion?: number;
  /**
   * `domain` = o controller chama explicitamente o kernel e pode enriquecer o
   * contexto. `http` = o interceptor abre a mesma unidade de trabalho antes
   * de executar o handler; serviços legados são roteados ao tx ambiente.
   */
  execution?: 'domain' | 'http';
};

/**
 * Torna `Idempotency-Key` obrigatorio na fronteira HTTP. A execucao atomica e
 * responsabilidade do kernel de dominio: o interceptor nao pode envolver um
 * controller em uma transacao Prisma sem perder a mesma unidade de trabalho.
 */
export function RequireIdempotency(
  policy: RequiredIdempotencyPolicy,
): MethodDecorator & ClassDecorator {
  const scope = policy.scope.trim();
  if (!/^[a-z][a-z0-9.-]{2,119}$/.test(scope)) {
    throw new TypeError(
      'Escopo idempotente deve ser estavel, minusculo e ter 3 a 120 caracteres.',
    );
  }
  const receiptVersion = policy.receiptVersion ?? 1;
  if (!Number.isSafeInteger(receiptVersion) || receiptVersion < 1) {
    throw new TypeError('Versao de recibo idempotente invalida.');
  }

  return SetMetadata(REQUIRE_IDEMPOTENCY, {
    ...policy,
    scope,
    receiptVersion,
    execution: policy.execution ?? 'domain',
    unorderedArrayPaths: policy.unorderedArrayPaths
      ? [...policy.unorderedArrayPaths]
      : undefined,
  } satisfies RequiredIdempotencyPolicy);
}
