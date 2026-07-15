const INPUT_USD_PER_MILLION_TOKENS = 3;
const OUTPUT_USD_PER_MILLION_TOKENS = 15;
const USD_TO_BRL_REFERENCE = 5;

export function estimateAiCostCents(
  inputTokens: number,
  outputTokens: number,
): number {
  const input = nonNegativeInteger(inputTokens);
  const output = nonNegativeInteger(outputTokens);
  if (input === 0 && output === 0) return 0;
  const usd =
    (input / 1_000_000) * INPUT_USD_PER_MILLION_TOKENS +
    (output / 1_000_000) * OUTPUT_USD_PER_MILLION_TOKENS;
  return Math.max(1, Math.ceil(usd * USD_TO_BRL_REFERENCE * 100));
}

/**
 * UTF-8 bytes are a conservative upper bound for provider input tokens. This
 * keeps the monetary reservation above the eventual token-based charge.
 */
export function maximumAiCostCents(
  requestPayload: unknown,
  maximumOutputTokens: number,
): number {
  const serialized = JSON.stringify(requestPayload) ?? '';
  const maximumInputTokens = Buffer.byteLength(serialized, 'utf8');
  return estimateAiCostCents(maximumInputTokens, maximumOutputTokens);
}

function nonNegativeInteger(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.ceil(value);
}
