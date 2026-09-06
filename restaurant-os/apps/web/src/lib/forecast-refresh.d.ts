export const FORECAST_VALIDITY_MS: number;
export const FORECAST_REFRESH_GRACE_MS: number;
export const FORECAST_REFRESH_LEAD_MS: number;
export const FORECAST_REFRESH_MIN_DELAY_MS: number;

export type ForecastFreshnessLike = Readonly<{
  generatedAt: string;
  validUntil?: string;
  freshness?: "fresh" | "stale";
}>;

export function forecastExpiresAtMs(
  forecast: ForecastFreshnessLike | null | undefined,
): number;
export function forecastIsCurrent(
  forecast: ForecastFreshnessLike | null | undefined,
  nowMs: number,
): boolean;
export function forecastRefetchDelayMs(
  forecast: ForecastFreshnessLike | null | undefined,
  nowMs: number,
  fallbackMs: number,
): number;
