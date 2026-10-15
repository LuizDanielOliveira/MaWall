import { COMMERCIAL_CAPABILITIES } from './capabilities';

/** AI usage remains measured, but never has a per-account spending allowance. */
const UNLIMITED_AI_METRICS: ReadonlySet<string> = new Set([
  COMMERCIAL_CAPABILITIES.AI_COST_DAILY_CENTS,
  COMMERCIAL_CAPABILITIES.AI_REQUESTS_MONTH,
  COMMERCIAL_CAPABILITIES.AI_RECOMMENDATIONS_MONTHLY,
  COMMERCIAL_CAPABILITIES.AI_EXECUTIONS_MONTHLY,
]);

/** Applies equally to existing plans, account overrides and future accounts. */
export function effectiveCapabilityLimit(
  capability: string,
  configuredLimit: number | null,
): number | null {
  return UNLIMITED_AI_METRICS.has(capability) ? null : configuredLimit;
}
