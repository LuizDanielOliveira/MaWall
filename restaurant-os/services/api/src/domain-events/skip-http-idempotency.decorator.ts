import { SetMetadata } from '@nestjs/common';

export const SKIP_HTTP_IDEMPOTENCY = 'http-idempotency:skip-response';

export type SkipIdempotencyReason =
  | 'READ_ONLY_POST'
  | 'SIGNED_CALLBACK'
  | 'ONE_TIME_SECRET'
  | 'CANONICAL_DEFAULT_OFF'
  | 'AUTH_PROTOCOL'
  | 'IDEMPOTENCY_PROTOCOL';

export type SkipIdempotencyPolicy =
  | {
      reason: Exclude<SkipIdempotencyReason, 'CANONICAL_DEFAULT_OFF'>;
      justification: string;
    }
  | {
      reason: 'CANONICAL_DEFAULT_OFF';
      justification: string;
      /** Env/capability cuja ativacao deve falhar ate a rota virar REQUIRED. */
      capability: string;
      /** `TRUE` para flags booleanas; `PRESENT` para credenciais opt-in. */
      activation?: 'TRUE' | 'PRESENT';
    };

/**
 * Excecao fechada ao receipt HTTP. Cada uso declara uma razao do protocolo e
 * uma justificativa revisavel; nao existe default silencioso.
 */
export const SkipHttpIdempotency = (policy: SkipIdempotencyPolicy) => {
  if (policy.justification.trim().length < 24) {
    throw new TypeError('Justificativa de skip idempotente insuficiente.');
  }
  if (
    policy.reason === 'CANONICAL_DEFAULT_OFF' &&
    !/^[A-Z][A-Z0-9_]{2,80}$/.test(policy.capability)
  ) {
    throw new TypeError('Capability default-off invalida.');
  }
  return SetMetadata(SKIP_HTTP_IDEMPOTENCY, {
    ...policy,
    justification: policy.justification.trim(),
  } satisfies SkipIdempotencyPolicy);
};
