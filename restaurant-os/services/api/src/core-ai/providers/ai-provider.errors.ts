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
