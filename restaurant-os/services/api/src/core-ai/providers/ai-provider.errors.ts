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
   * Os provedores devolvem erro para as DUAS coisas: "voce esta chamando
   * rapido demais" e "sua conta nao tem credito" (a OpenAI usa 429 para ambas;
   * a Anthropic, 400/402 com `credit balance is too low`). Sao situacoes opostas na pratica:
   * a primeira passa sozinha em segundos, a segunda nao passa NUNCA ate
   * alguem por dinheiro. Enquanto o codigo colapsava as duas, a tela dizia
   * "tente de novo em alguns instantes" para um caso em que tentar de novo
   * era inutil — e o dono ficou sem saber que a IA estava parada por falta de
   * saldo. O corpo do erro distingue: `type: insufficient_quota`.
   */
  'credit_exhausted',
  /**
   * O provedor recusou por politica de seguranca (HTTP 200 com
   * `stop_reason: "refusal"`). Nao e falha de rede nem de formato: repetir a
   * mesma pergunta tende a dar a mesma recusa.
   */
  'refused',
  /**
   * A resposta bateu no limite de tokens e veio cortada. Meia resposta nunca
   * e entregue como se fosse a analise inteira.
   */
  'truncated',
  'timeout',
  'upstream_failure',
  /**
   * O provedor recusou o PEDIDO que o sistema montou (HTTP 4xx, tipicamente
   * 400 `invalid_request_error`). Separado de `invalid_response` porque o
   * conserto e no sistema, nao na resposta: enquanto os dois eram um codigo
   * so, um esquema que a API nao compilava aparecia na tela como "respondeu
   * em um formato que nao foi possivel ler" em toda pergunta.
   */
  'rejected_request',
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
    /**
     * Erro original do SDK, so para diagnostico local (teste ao vivo). Logs e
     * telemetria registram apenas `code`/`status`, nunca a causa.
     */
    options?: { cause?: unknown },
  ) {
    super(`AI provider failure: ${code}`, options);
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
