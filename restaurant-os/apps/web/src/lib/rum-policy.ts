export type RumEnvironment = {
  VITE_RUM_SAMPLE_RATE?: unknown;
  MODE?: unknown;
  DEV?: unknown;
};

/** Measurement is opt-in and always disabled in development and tests. */
export function rumSampleRate(env: RumEnvironment | undefined): number {
  if (env?.DEV === true || env?.MODE === "test") return 0;
  const raw = Number(env?.VITE_RUM_SAMPLE_RATE);
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return Math.min(1, raw);
}
