/**
 * TEMPO DO APP DO DONO (v2) em regra pura: hora e dia NO FUSO DA LOJA, idade
 * de um instante, prazo de uma pausa e a correcao do relogio do aparelho.
 *
 * Regras:
 *  - Todo `Intl.DateTimeFormat` sai de um cache por (locale, opcoes): nunca
 *    criar formatador em laco (diagnostico, "Travamento" item 4).
 *  - "Agora" para comparar com o que o servidor diz (pausa venceu? fechou ha
 *    quanto?) e o relogio do SERVIDOR: o aparelho pode estar adiantado ou
 *    atrasado. `clockSkewMs(serverIso, receivedAtMs)` mede a diferenca no
 *    instante em que a resposta chegou; `serverNowMs(deviceNow, skew)` corrige.
 *    Diferenca menor que 5 s e ruido de rede: vira zero.
 *  - Idade de dado guardado no aparelho (`dataUpdatedAt`) usa o relogio do
 *    aparelho dos dois lados: nao precisa de correcao.
 *
 * Sem DOM e sem React: testado em `dono-time.test.mjs`.
 */

const formatters = new Map();

/** @param {string} locale @param {Intl.DateTimeFormatOptions} options */
function dateFormatter(locale, options) {
  const key = `${locale}|${JSON.stringify(options)}`;
  let formatter = formatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    formatters.set(key, formatter);
  }
  return formatter;
}

/** Quantos formatadores ja existem (o teste prova que nao cresce em laco). */
export function formatterCount() {
  return formatters.size;
}

const MINUTE = 60_000;
const DAY = 86_400_000;
/** Abaixo disto a diferenca de relogio e ruido da rede. */
export const SKEW_NOISE_MS = 5_000;

/** Milissegundos de um ISO (ou numero); `null` quando nao da para ler. */
export function msOf(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string" || value === "") return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** "21:14" no fuso da loja. */
export function clockAt(instant, region) {
  const ms = msOf(instant);
  if (ms === null) return "";
  return dateFormatter(region.locale, {
    timeZone: region.timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(ms);
}

/** "2026-11-23": o dia da loja (no fuso dela) de um instante. */
export function dayKeyAt(instant, timeZone) {
  const ms = msOf(instant);
  if (ms === null) return "";
  const parts = dateFormatter("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(ms);
  const part = (type) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

/** Dias de calendario entre duas chaves AAAA-MM-DD (b - a). */
export function dayKeyDiff(a, b) {
  const pa = Date.parse(`${a}T00:00:00Z`);
  const pb = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(pa) || !Number.isFinite(pb)) return null;
  return Math.round((pb - pa) / DAY);
}

/** Dias de calendario, no fuso da loja, entre dois instantes (b - a). */
export function calendarDayDiff(aInstant, bInstant, timeZone) {
  return dayKeyDiff(dayKeyAt(aInstant, timeZone), dayKeyAt(bInstant, timeZone));
}

/** "21/11" no fuso da loja. */
export function shortDateAt(instant, region) {
  const ms = msOf(instant);
  if (ms === null) return "";
  return dateFormatter(region.locale, {
    timeZone: region.timeZone,
    day: "2-digit",
    month: "2-digit",
  }).format(ms);
}

/** Dia da semana (0 = domingo) de uma chave AAAA-MM-DD, com deslocamento em dias. */
export function weekdayOfDayKey(dayKey, offsetDays = 0) {
  const ms = Date.parse(`${dayKey}T12:00:00Z`);
  if (!Number.isFinite(ms)) return null;
  return new Date(ms + offsetDays * DAY).getUTCDay();
}

/**
 * A diferenca entre o relogio do servidor e o do aparelho, medida quando a
 * resposta chegou. Positivo = o aparelho esta ATRASADO.
 */
export function clockSkewMs(serverIso, receivedAtMs) {
  const server = msOf(serverIso);
  const device = msOf(receivedAtMs);
  if (server === null || device === null) return 0;
  const skew = server - device;
  return Math.abs(skew) < SKEW_NOISE_MS ? 0 : skew;
}

/** O "agora" do servidor visto do aparelho. */
export function serverNowMs(deviceNowMs, skewMs = 0) {
  return deviceNowMs + (Number.isFinite(skewMs) ? skewMs : 0);
}

/**
 * Ha quanto tempo: `{ unit: "now" }` (menos de 1 min, ou instante no futuro
 * por relogio torto), `{ unit: "min", n }` ate 59 min, `{ unit: "h", n }` ate
 * 47 h, depois `{ unit: "d", n }`.
 */
export function agoParts(sinceInstant, nowMs) {
  const since = msOf(sinceInstant);
  if (since === null) return null;
  const elapsed = nowMs - since;
  if (elapsed < MINUTE) return { unit: "now", n: 0 };
  const minutes = Math.floor(elapsed / MINUTE);
  if (minutes < 60) return { unit: "min", n: minutes };
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return { unit: "h", n: hours };
  return { unit: "d", n: Math.floor(hours / 24) };
}

/** "12 min", "2 h", "3 dias" (pt-BR curto, sem o "ha"); `""` para agora. */
export function agoShort(parts) {
  if (!parts || parts.unit === "now") return "";
  if (parts.unit === "min") return `${parts.n} min`;
  if (parts.unit === "h") return `${parts.n} h`;
  return parts.n === 1 ? "1 dia" : `${parts.n} dias`;
}

/**
 * Quando um prazo acaba, para a frase: `today` (so a hora), `tomorrow`
 * ("amanha, 00:30") ou `date` ("25/11, 10:00"). `null` sem prazo.
 */
export function whenOf(instant, nowMs, region) {
  const ms = msOf(instant);
  if (ms === null) return null;
  const time = clockAt(ms, region);
  const diff = calendarDayDiff(nowMs, ms, region.timeZone);
  if (diff === null || diff <= 0) return { kind: "today", time, date: "" };
  if (diff === 1) return { kind: "tomorrow", time, date: "" };
  return { kind: "date", time, date: shortDateAt(ms, region) };
}

/** O fim de uma pausa de `minutes` a partir de agora (relogio do servidor). */
export function endAfterMinutes(nowMs, minutes) {
  return nowMs + Math.max(0, Math.round(minutes)) * MINUTE;
}

/** Minutos que faltam ate um instante (arredonda para cima; 0 se ja passou). */
export function minutesUntil(instant, nowMs) {
  const ms = msOf(instant);
  if (ms === null) return 0;
  return Math.max(0, Math.ceil((ms - nowMs) / MINUTE));
}
