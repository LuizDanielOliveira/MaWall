/* ==========================================================================
 * Adaptador de UI para o Money Core canonico.
 *
 * Nao existe regionalizacao default: uma superficie autenticada com filial so
 * renderiza depois de `/settings/regionalization`. Isso impede que ausencia,
 * atraso ou 403 em BranchSettings virem silenciosamente pt-BR/BRL/fuso local.
 * ======================================================================== */

import {
  MAX_MONEY_INPUT_CENTS,
  assertTimeZone,
  formatDateTime as formatCanonicalDateTime,
  formatMoney as formatCanonicalMoney,
  localDateKey,
  parseExplicitInstant,
  parseMoney,
  type MoneyLimits,
  type MoneyParseErrorCode,
  type MoneyParseResult,
  type Regionalization,
} from "@restaurant-os/money-core";

import i18n from "../i18n";

export {
  MAX_MONEY_INPUT_CENTS,
  MAX_PUBLIC_ORDER_CENTS,
} from "@restaurant-os/money-core";
export type { MoneyLimits, MoneyParseErrorCode, MoneyParseResult };

export type FormattingConfig = Regionalization;

let active: FormattingConfig | null = null;
let relativeTimeFormatter: Intl.RelativeTimeFormat | null = null;

export class FormattingNotConfiguredError extends Error {
  constructor() {
    super("BRANCH_REGIONALIZATION_NOT_CONFIGURED");
    this.name = "FormattingNotConfiguredError";
  }
}

/** Configura somente um snapshot completo vindo da filial. */
export function configureFormatting(config: FormattingConfig): void {
  const locale = config.locale.trim();
  const currency = config.currency.trim().toUpperCase();
  const timeZone = config.timeZone.trim();
  if (!locale || !currency || !timeZone) {
    throw new FormattingNotConfiguredError();
  }
  assertTimeZone(timeZone);
  // Valida locale/moeda antes de publicar o snapshot global.
  formatCanonicalMoney(0, { locale, currency });
  const next = { locale, currency, timeZone };
  if (
    active?.locale === next.locale &&
    active.currency === next.currency &&
    active.timeZone === next.timeZone
  ) {
    return;
  }
  active = next;
  relativeTimeFormatter = null;
}

/** Limpa a autoridade ao encerrar/trocar de sessao; nunca instala defaults. */
export function clearFormatting(): void {
  active = null;
  relativeTimeFormatter = null;
}

export function getActiveFormatting(): Readonly<FormattingConfig> {
  if (!active) throw new FormattingNotConfiguredError();
  return active;
}

/** Valor monetario exato a partir de centavos inteiros. */
export function formatCurrency(cents: number, currency?: string): string {
  const regionalization = getActiveFormatting();
  return formatCanonicalMoney(cents, {
    locale: regionalization.locale,
    currency: currency?.trim().toUpperCase() || regionalization.currency,
  });
}

export const formatMoney = formatCurrency;

/** Resultado discriminado para formularios: entrada invalida nunca vira zero. */
export function parseMoneyInput(
  value: string,
  limits: MoneyLimits = { maxCents: MAX_MONEY_INPUT_CENTS },
): MoneyParseResult {
  const { locale, currency } = getActiveFormatting();
  return parseMoney(value, { locale, currency }, limits);
}

export function moneyInputErrorKey(code: MoneyParseErrorCode): string {
  switch (code) {
    case "EMPTY":
      return "common.moneyInput.empty";
    case "NEGATIVE_NOT_ALLOWED":
      return "common.moneyInput.negative";
    case "TOO_MANY_FRACTION_DIGITS":
      return "common.moneyInput.fraction";
    case "OUT_OF_RANGE":
    case "UNSAFE_INTEGER":
      return "common.moneyInput.range";
    case "INVALID_FORMAT":
      return "common.moneyInput.format";
  }
}

function regionalizationWithTimeZone(timeZone?: string): FormattingConfig {
  const regionalization = getActiveFormatting();
  return timeZone
    ? { ...regionalization, timeZone: timeZone.trim() }
    : regionalization;
}

function dateOnlyInstant(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const instant = new Date(Date.UTC(year, month - 1, day, 12));
  return instant.getUTCFullYear() === year &&
    instant.getUTCMonth() === month - 1 &&
    instant.getUTCDate() === day
    ? instant
    : null;
}

function parseTemporal(value: string | number | Date): Date {
  if (value instanceof Date) return new Date(value.getTime());
  if (typeof value === "number") return new Date(value);
  return dateOnlyInstant(value) ?? parseExplicitInstant(value);
}

function safelyFormatTemporal(
  value: string | number | Date | null | undefined,
  timeZone: string | undefined,
  options: Intl.DateTimeFormatOptions,
): string {
  if (value === null || value === undefined || value === "") return "—";
  try {
    const regionalization = regionalizationWithTimeZone(timeZone);
    return formatCanonicalDateTime(
      parseTemporal(value),
      regionalization,
      options,
    );
  } catch {
    return "—";
  }
}

export function formatDate(
  value?: string | number | Date | null,
  timeZone?: string,
): string {
  return safelyFormatTemporal(value, timeZone, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

export function formatMonthDay(
  value?: string | number | Date | null,
  timeZone?: string,
): string {
  return safelyFormatTemporal(value, timeZone, {
    day: "2-digit",
    month: "short",
  });
}

export function formatDateWithWeekday(
  value?: string | number | Date | null,
  timeZone?: string,
): string {
  return safelyFormatTemporal(value, timeZone, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

export function formatDateTime(
  value?: string | number | Date | null,
  timeZone?: string,
): string {
  return safelyFormatTemporal(value, timeZone, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatTime(
  value?: string | number | Date | null,
  timeZone?: string,
): string {
  return safelyFormatTemporal(value, timeZone, {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatTimeWithSeconds(
  value?: string | number | Date | null,
  timeZone?: string,
): string {
  return safelyFormatTemporal(value, timeZone, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function currentBranchDateKey(now = new Date()): string {
  return localDateKey(now, getActiveFormatting().timeZone);
}

export function branchDateKey(value: string | number | Date): string {
  return localDateKey(parseTemporal(value), getActiveFormatting().timeZone);
}

/** Dia da semana no calendario da filial, nunca no fuso do navegador. */
export function branchWeekdayIndex(value: string | number | Date): number {
  const dateKey = branchDateKey(value);
  return new Date(`${dateKey}T12:00:00.000Z`).getUTCDay();
}

export function addCalendarDays(value: string, days: number): string {
  if (!Number.isInteger(days)) throw new RangeError("Days must be an integer.");
  const date = dateOnlyInstant(value);
  if (!date) throw new RangeError("Date must use YYYY-MM-DD.");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function branchDateInputValue(value: string | number | Date): string {
  return branchDateKey(value);
}

export function branchTimeInputValue(value: string | number | Date): string {
  return formatCanonicalDateTime(
    parseTemporal(value),
    { locale: "en-GB", timeZone: getActiveFormatting().timeZone },
    { hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
  );
}

/**
 * Converte um campo local da filial em instante UTC sem usar o fuso do browser.
 * Horarios pulados ou repetidos por DST sao rejeitados em vez de adivinhados.
 */
export function branchLocalDateTimeToInstant(date: string, time: string): Date {
  if (!dateOnlyInstant(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new RangeError("Invalid branch-local date or time.");
  }
  const [year, month, day] = date.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  const naiveUtc = Date.UTC(year, month - 1, day, hour, minute);
  const timeZone = getActiveFormatting().timeZone;
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const matches: Date[] = [];
  for (
    let candidate = naiveUtc - 18 * 60 * 60_000;
    candidate <= naiveUtc + 18 * 60 * 60_000;
    candidate += 60_000
  ) {
    const parts = Object.fromEntries(
      formatter
        .formatToParts(candidate)
        .filter((part) => part.type !== "literal")
        .map((part) => [part.type, part.value]),
    );
    if (
      parts.year === String(year).padStart(4, "0") &&
      parts.month === String(month).padStart(2, "0") &&
      parts.day === String(day).padStart(2, "0") &&
      parts.hour === String(hour).padStart(2, "0") &&
      parts.minute === String(minute).padStart(2, "0")
    ) {
      matches.push(new Date(candidate));
      if (matches.length > 1) break;
    }
  }
  if (matches.length !== 1) {
    throw new RangeError(
      matches.length === 0
        ? "Branch-local time does not exist."
        : "Branch-local time is ambiguous.",
    );
  }
  return matches[0];
}

/** Minutos decorridos desde um timestamp explicito (nunca negativo). */
export function minutesSince(value?: string | null): number {
  if (!value) return 0;
  try {
    return Math.max(
      0,
      Math.floor((Date.now() - parseExplicitInstant(value).getTime()) / 60_000),
    );
  } catch {
    return 0;
  }
}

/**
 * Tempo decorrido em palavra de operacao.
 *
 * "0min" NAO e uma duracao: e o relogio dizendo que ainda nao comecou a contar.
 * Era o que aparecia no cabecalho da mesa no segundo seguinte a abertura
 * ("0min de atendimento") e no chip da mesa no mapa. Abaixo de um minuto a
 * resposta honesta e "< 1 min" — que continua lendo bem dentro de uma frase,
 * ao contrario de "Agora", que viraria "Agora de atendimento".
 */
export function formatElapsed(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 1) return i18n.t("ui.time.underMinute");
  if (m < 60) return `${m}min`;
  return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
}

function rtf(): Intl.RelativeTimeFormat {
  if (!relativeTimeFormatter) {
    relativeTimeFormatter = new Intl.RelativeTimeFormat(
      getActiveFormatting().locale,
      { numeric: "auto", style: "narrow" },
    );
  }
  return relativeTimeFormatter;
}

export function formatDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 1) return rtf().format(0, "minute");
  if (m < 60) return rtf().format(-m, "minute");
  const hours = Math.floor(m / 60);
  if (hours < 24) return rtf().format(-hours, "hour");
  return rtf().format(-Math.floor(hours / 24), "day");
}

export function formatAge(value?: string | null): string {
  if (!value) return "—";
  return formatDuration(minutesSince(value));
}

export function formatPercent(value: number, digits = 1): string {
  return `${value.toLocaleString(getActiveFormatting().locale, {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  })}%`;
}

export function formatNumber(
  value: number,
  options: Intl.NumberFormatOptions = {},
): string {
  return new Intl.NumberFormat(getActiveFormatting().locale, options).format(
    value,
  );
}

export function formatQuantity(value: number): string {
  return Number.isInteger(value)
    ? String(value)
    : value.toLocaleString(getActiveFormatting().locale, {
        maximumFractionDigits: 3,
      });
}
