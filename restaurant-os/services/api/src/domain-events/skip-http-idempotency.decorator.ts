import { SetMetadata } from '@nestjs/common';

export const SKIP_HTTP_IDEMPOTENCY = 'http-idempotency:skip-response';

export type SkipIdempotencyReason =
  | 'READ_ONLY_POST'
  | 'SIGNED_CALLBACK'
  | 'ONE_TIME_SECRET'
  | 'CANONICAL_DEFAULT_OFF'
  | 'AUTH_PROTOCOL'
  | 'IDEMPOTENCY_PROTOCOL'
  /** Bounded timestamped samples with transactionally serialized deduplication, no money or workflow transitions. */
  | 'BOUNDED_TELEMETRY'
  /**
   * CONVERGENCIA COM PROVEDOR EXTERNO — reconsulta/varredura cuja exatidao ja
   * vem de uma chave DERIVADA e duravel, nao da chave HTTP do cliente.
   *
   * Nao e dispensa de rigor, e a leitura correta do que a rota faz. O recibo
   * HTTP guarda a PRIMEIRA resposta e a devolve em todo replay; numa rota cujo
   * proposito e "pergunte de novo ao provedor e convirja", isso transformaria
   * o comando no seu oposto — o operador pediria o estado de agora e receberia
   * o de minutos atras, com o dinheiro parado no meio.
   *
   * A exigencia que substitui o recibo e mais forte, e cada uso precisa
   * nomea-la na justificativa: TODO efeito de dinheiro alcancado por esta rota
   * ja atravessa um comando idempotente proprio, com chave derivada do recurso
   * (ex.: `payment-charge:{id}`), de modo que repetir a rota — por duplo
   * clique, por concorrencia ou por retentativa — nao pode gravar o mesmo
   * dinheiro duas vezes.
   */
  | 'PROVIDER_CONVERGENCE';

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
