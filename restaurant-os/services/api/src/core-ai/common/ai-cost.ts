import type { AiProviderId } from '../providers/ai-provider.port';

const USD_TO_BRL_REFERENCE = 5;
const LONG_CONTEXT_THRESHOLD = 272_000;

/** Prices verified against official provider pages on 2026-08-09. */
export const AI_PRICE_TABLE_VERSION = '2026-08-09';

interface TokenPrice {
  inputUsdPerMillion: number;
  cachedInputUsdPerMillion: number;
  outputUsdPerMillion: number;
  longContextMultiplier?: { input: number; output: number };
}

const PRICE_TABLE: Readonly<Record<string, TokenPrice>> = {
  'openai:gpt-5.6-sol': {
    inputUsdPerMillion: 5,
    cachedInputUsdPerMillion: 0.5,
    outputUsdPerMillion: 30,
    longContextMultiplier: { input: 2, output: 1.5 },
  },
  'openai:gpt-5.6-terra': {
    inputUsdPerMillion: 2,
    cachedInputUsdPerMillion: 0.2,
    outputUsdPerMillion: 12,
    longContextMultiplier: { input: 2, output: 1.5 },
  },
  'openai:gpt-5.6-luna': {
    inputUsdPerMillion: 0.2,
    cachedInputUsdPerMillion: 0.02,
    outputUsdPerMillion: 1.2,
    longContextMultiplier: { input: 2, output: 1.5 },
  },
  // Temporary rollback price retained from the pre-migration accounting rule.
  'anthropic:rollback': {
    inputUsdPerMillion: 3,
    cachedInputUsdPerMillion: 3,
    outputUsdPerMillion: 15,
  },
};

// Unknown model names are intentionally expensive so a new model cannot bypass
// reservation limits merely because its price was not reviewed yet.
const CONSERVATIVE_UNKNOWN_PRICE: TokenPrice = {
  inputUsdPerMillion: 10,
  cachedInputUsdPerMillion: 10,
  outputUsdPerMillion: 60,
  longContextMultiplier: { input: 2, output: 1.5 },
};

export interface AiTokenUsageCostInput {
  provider: AiProviderId;
  model: string;
  inputTokens: number;
  cachedInputTokens?: number;
  outputTokens: number;
}

export function estimateProviderAiCostCents(
  usage: AiTokenUsageCostInput,
): number {
  const input = nonNegativeInteger(usage.inputTokens);
  const cached = Math.min(
    input,
    nonNegativeInteger(usage.cachedInputTokens ?? 0),
  );
  const uncached = input - cached;
  const output = nonNegativeInteger(usage.outputTokens);
  if (input === 0 && output === 0) return 0;

  const price = resolvePrice(usage.provider, usage.model);
  const longContext = input > LONG_CONTEXT_THRESHOLD;
  const inputMultiplier = longContext
    ? (price.longContextMultiplier?.input ?? 1)
    : 1;
  const outputMultiplier = longContext
    ? (price.longContextMultiplier?.output ?? 1)
    : 1;
  const usd =
    ((uncached * price.inputUsdPerMillion +
      cached * price.cachedInputUsdPerMillion) /
      1_000_000) *
      inputMultiplier +
    (output / 1_000_000) * price.outputUsdPerMillion * outputMultiplier;
  return Math.max(1, Math.ceil(usd * USD_TO_BRL_REFERENCE * 100));
}

export function maximumProviderAiCostCents(input: {
  provider: AiProviderId;
  model: string;
  requestPayload: unknown;
  maximumOutputTokens: number;
}): number {
  const serialized = JSON.stringify(input.requestPayload) ?? '';
  // UTF-8 bytes are a conservative upper bound for provider input tokens.
  const maximumInputTokens = Buffer.byteLength(serialized, 'utf8');
  return estimateProviderAiCostCents({
    provider: input.provider,
    model: input.model,
    inputTokens: maximumInputTokens,
    cachedInputTokens: 0,
    outputTokens: input.maximumOutputTokens,
  });
}

/** Compatibility wrapper for deterministic/rollback accounting callers. */
export function estimateAiCostCents(
  inputTokens: number,
  outputTokens: number,
): number {
  return estimateProviderAiCostCents({
    provider: 'anthropic',
    model: 'rollback',
    inputTokens,
    outputTokens,
  });
}

/** Compatibility wrapper retained while old tests migrate to the provider API. */
export function maximumAiCostCents(
  requestPayload: unknown,
  maximumOutputTokens: number,
): number {
  return maximumProviderAiCostCents({
    provider: 'anthropic',
    model: 'rollback',
    requestPayload,
    maximumOutputTokens,
  });
}

function resolvePrice(provider: AiProviderId, model: string): TokenPrice {
  if (provider === 'anthropic') return PRICE_TABLE['anthropic:rollback'];
  for (const family of ['gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna']) {
    if (model === family || model.startsWith(`${family}-`)) {
      return PRICE_TABLE[`openai:${family}`];
    }
  }
  return CONSERVATIVE_UNKNOWN_PRICE;
}

function nonNegativeInteger(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.ceil(value);
}
