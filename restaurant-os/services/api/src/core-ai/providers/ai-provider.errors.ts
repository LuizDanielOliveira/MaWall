import type { AiProviderId } from './ai-provider.port';

export type AiProviderErrorCode =
  | 'disabled'
  | 'budget_exceeded'
  | 'quota_denied'
  | 'rate_limited'
  | 'timeout'
  | 'upstream_failure'
  | 'invalid_response'
  | 'invalid_tool'
  | 'misconfigured';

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
