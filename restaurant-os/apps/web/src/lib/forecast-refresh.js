/**
 * QUANDO A PREVISAO DE OCUPACAO VENCE, E QUANDO RECONSULTA-LA.
 *
 * O servidor (`ForecastService.latest`) serve a previsao guardada enquanto ela
 * tem ate 10 minutos e recalcula na consulta seguinte ao vencimento; a
 * resposta carrega `validUntil` (= `generatedAt` + 10 min). Ate 06/09/2026 o
 * painel reconsultava num intervalo fixo (5 min na Sinapse, 2,5 no salao) e
 * descartava a leitura a partir de 10 minutos: entre o vencimento e a proxima
 * reconsulta a previsao sumia da tela, e o plano de equipe (calculado sobre a
 * previsao, reconsultado a cada 5 min) sumia junto por ate 5 minutos.
 *
 * A regra agora: reconsultar no vencimento que o SERVIDOR declarou (mais uma
 * folga curta para a resposta chegar), nunca mais tarde que o intervalo
 * antigo; e a tela tolera a mesma folga antes de declarar a previsao vencida.
 */
export const FORECAST_VALIDITY_MS = 10 * 60_000;
/** Folga para a reconsulta disparada no vencimento voltar com a nova. */
export const FORECAST_REFRESH_GRACE_MS = 45_000;
/** Depois do vencimento, quanto esperar antes de bater no servidor. */
export const FORECAST_REFRESH_LEAD_MS = 1_500;
export const FORECAST_REFRESH_MIN_DELAY_MS = 5_000;

/** Instante (ms) em que a previsao vence: `validUntil` do servidor, ou
 *  `generatedAt` + 10 min quando a resposta e antiga e nao o traz. NaN sem
 *  data legivel. */
export function forecastExpiresAtMs(forecast) {
  if (forecast === null || typeof forecast !== "object") return Number.NaN;
  const validUntil =
    typeof forecast.validUntil === "string"
      ? Date.parse(forecast.validUntil)
      : Number.NaN;
  if (Number.isFinite(validUntil)) return validUntil;
  const generatedAt =
    typeof forecast.generatedAt === "string"
      ? Date.parse(forecast.generatedAt)
      : Number.NaN;
  return Number.isFinite(generatedAt)
    ? generatedAt + FORECAST_VALIDITY_MS
    : Number.NaN;
}

/**
 * A previsao ainda vale para a tela em `nowMs`: gerada no passado, nao
 * marcada `stale` pelo servidor, e dentro do vencimento mais a folga.
 */
export function forecastIsCurrent(forecast, nowMs) {
  if (forecast === null || typeof forecast !== "object") return false;
  if (forecast.freshness === "stale") return false;
  const generatedAt = Date.parse(forecast.generatedAt);
  const expiresAt = forecastExpiresAtMs(forecast);
  if (!Number.isFinite(generatedAt) || !Number.isFinite(expiresAt)) {
    return false;
  }
  return nowMs >= generatedAt && nowMs <= expiresAt + FORECAST_REFRESH_GRACE_MS;
}

/**
 * Atraso (ms) ate a proxima reconsulta: logo depois do vencimento, nunca
 * antes de 5 s (uma previsao ja vencida nao vira laco apertado) e nunca
 * depois de `fallbackMs` (o intervalo fixo de antes continua sendo o teto).
 */
export function forecastRefetchDelayMs(forecast, nowMs, fallbackMs) {
  const expiresAt = forecastExpiresAtMs(forecast);
  if (!Number.isFinite(expiresAt)) return fallbackMs;
  const untilRefresh = expiresAt - nowMs + FORECAST_REFRESH_LEAD_MS;
  return Math.min(fallbackMs, Math.max(FORECAST_REFRESH_MIN_DELAY_MS, untilRefresh));
}
