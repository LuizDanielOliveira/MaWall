import type { AiProviderId } from './ai-provider.port';

/**
 * Lista em tempo de execucao, e nao so uniao de tipos, porque ha consumidor que
 * precisa VARRER os codigos — a Sinapse mantem uma frase por codigo e um teste
 * compara os dois conjuntos. Com uniao pura esse teste seria impossivel de
 * escrever, e uma frase orfa de codigo removido ficaria no arquivo para sempre.
 */
export const AI_PROVIDER_ERROR_CODES = [
  'disabled',
  'budget_exceeded',
  'quota_denied',
  'rate_limited',
  /**
   * CONTA DO PROVEDOR SEM SALDO — separado de `rate_limited` de proposito.
   *
   * A OpenAI devolve 429 para as DUAS coisas: "voce esta chamando rapido
   * demais" e "sua conta nao tem credito". Sao situacoes opostas na pratica:
   * a primeira passa sozinha em segundos, a segunda nao passa NUNCA ate
   * alguem por dinheiro. Enquanto o codigo colapsava as duas, a tela dizia
   * "tente de novo em alguns instantes" para um caso em que tentar de novo
   * era inutil — e o dono ficou sem saber que a IA estava parada por falta de
   * saldo. O corpo do erro distingue: `type: insufficient_quota`.
   */
  'credit_exhausted',
  'timeout',
  'upstream_failure',
  'invalid_response',
  'invalid_tool',
  'misconfigured',
] as const;

export type AiProviderErrorCode = (typeof AI_PROVIDER_ERROR_CODES)[number];

export class AiProviderError extends Error {
  constructor(
    readonly code: AiProviderErrorCode,
    readonly provider: AiProviderId | 'deterministic',
    readonly retryable: boolean,
    readonly status: number | null = null,
  ) {
    super(`AI provider failure: ${code}`);
    this.name = 'AiProviderError';
  }
}

export function asAiProviderError(
  error: unknown,
  provider: AiProviderId | 'deterministic',
): AiProviderError {
  if (error instanceof AiProviderError) return error;
  return new AiProviderError('upstream_failure', provider, true);
}
