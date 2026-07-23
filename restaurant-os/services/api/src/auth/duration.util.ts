/** Converte "7d"/"24h"/"15m"/"3600s"/número(seg) em milissegundos. */
export function parseDurationMs(raw: string | undefined, fallbackMs: number) {
  if (!raw) return fallbackMs;
  const match = /^(\d+)\s*([smhd])?$/.exec(raw.trim());
  if (!match) return fallbackMs;
  const value = Number(match[1]);
  const unit = match[2] ?? 's';
  const factors: Record<string, number> = {
    s: 1000,
    m: 60_000,
    h: 3_600_000,
    d: 86_400_000,
  };
  return value * (factors[unit] ?? 1000);
}
