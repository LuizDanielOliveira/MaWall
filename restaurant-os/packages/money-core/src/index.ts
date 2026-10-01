export const SUPPORTED_LOCALES = ["pt-BR", "en-US"] as const;
export const SUPPORTED_CURRENCIES = ["BRL", "USD", "EUR"] as const;
export const SUPPORTED_TIME_ZONES = [
  "America/Sao_Paulo",
  "America/Manaus",
  "America/Rio_Branco",
] as const;

export const MAX_MONEY_INPUT_CENTS = 100_000_000;
export const MAX_PUBLIC_ORDER_CENTS = 10_000_000;

export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];
export type SupportedTimeZone = (typeof SUPPORTED_TIME_ZONES)[number];

export interface Regionalization {
  locale: string;
  currency: string;
  timeZone: string;
}

export type MoneyParseErrorCode =
  | "EMPTY"
  | "INVALID_FORMAT"
  | "NEGATIVE_NOT_ALLOWED"
  | "TOO_MANY_FRACTION_DIGITS"
  | "OUT_OF_RANGE"
  | "UNSAFE_INTEGER";

export type MoneyParseResult =
  { ok: true; cents: number } | { ok: false; code: MoneyParseErrorCode };

export interface MoneyLimits {
  minCents?: number;
  maxCents?: number;
  allowNegative?: boolean;
}

export interface MoneyFormatOptions {
  /**
   * `locale` preserves Intl typography. `ascii` is for plain-text and
   * legacy-device channels that cannot encode non-breaking spaces.
   */
  whitespace?: "locale" | "ascii";
}

export interface BranchDateRange {
  from: string;
  to: string;
  timeZone: string;
  startAt: Date;
  endExclusiveAt: Date;
  days: number;
}

export class MoneyInvariantError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MoneyInvariantError";
  }
}

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_INSTANT_WITH_OFFSET =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/i;
const MAX_MONEY_TEXT_LENGTH = 128;

/**
 * MEMORIA DOS FORMATADORES POR (locale, currency).
 *
 * O achado (PERF-006, 02/09/2026): cada `formatMoney` construia DOIS
 * `Intl.NumberFormat` — um so para descobrir quantas casas a moeda tem, outro
 * para formatar. Construir um `Intl.NumberFormat` e caro (o motor resolve
 * locale, carrega dados do ICU e monta o padrao) e a lista publica chama
 * `money()` no preco de cada card, a cada render. Numa vitrine de 40 itens que
 * re-renderiza a cada toque, sao 80 construcoes por render de algo que so
 * depende de dois textos.
 *
 * Um `Intl.NumberFormat` e IMUTAVEL — nao carrega estado entre chamadas —,
 * entao guardar por par e seguro por construcao. O teto existe para o caso do
 * servidor multi-inquilino: o mapa nao pode crescer com o numero de lojas.
 */
const FORMATTER_CACHE_LIMIT = 64;
const currencyFormatters = new Map<string, Intl.NumberFormat>();
const moneySyntaxCache = new Map<string, MoneySyntax>();

function cached<T>(store: Map<string, T>, key: string, build: () => T): T {
  const hit = store.get(key);
  if (hit !== undefined) return hit;
  const value = build();
  // Cheio: sai o par mais ANTIGO, nao o cache inteiro. `Map` itera na ordem de
  // insercao, entao a primeira chave e a mais velha. Esvaziar tudo ao chegar no
  // limite levava a taxa de acerto a zero num servidor que gira mais de
  // FORMATTER_CACHE_LIMIT pares (locale, moeda) — degradar devagar e o que um
  // cache deve fazer.
  if (store.size >= FORMATTER_CACHE_LIMIT) {
    const oldest = store.keys().next().value;
    if (oldest !== undefined) store.delete(oldest);
  }
  store.set(key, value);
  return value;
}

/**
 * O formatador de moeda do par, construido UMA vez.
 *
 * Sem `minimumFractionDigits`/`maximumFractionDigits` explicitos de proposito:
 * para `style: "currency"` o padrao de ambos JA e o numero de casas da moeda —
 * que e exatamente o que `currencyMinorUnits` le deste mesmo objeto. Declarar
 * o que ja e o padrao obrigaria a construir um segundo formatador so para
 * saber qual valor declarar, que era o defeito.
 */
function currencyFormatter(
  locale: string,
  currency: string,
): Intl.NumberFormat {
  return cached(
    currencyFormatters,
    `${locale}\u0000${currency}`,
    () =>
      new Intl.NumberFormat(locale, {
        style: "currency",
        currency,
      }),
  );
}

export function currencyMinorUnits(locale: string, currency: string): number {
  return (
    currencyFormatter(locale, currency).resolvedOptions()
      .maximumFractionDigits ?? 2
  );
}

/**
 * Parses a localized monetary string without guessing its locale.
 *
 * Separators and currency symbols come from `formatToParts`; malformed
 * grouping, foreign separators and excessive decimal places are rejected.
 */
export function parseMoney(
  input: string,
  regionalization: Pick<Regionalization, "locale" | "currency">,
  limits: MoneyLimits = {},
): MoneyParseResult {
  if (typeof input !== "string" || input.trim().length === 0) {
    return { ok: false, code: "EMPTY" };
  }
  if (input.length > MAX_MONEY_TEXT_LENGTH) {
    return { ok: false, code: "INVALID_FORMAT" };
  }

  const { minCents, maxCents } = resolveMoneyLimits(limits);

  const syntax = moneySyntax(regionalization.locale, regionalization.currency);
  let value = normalizeSpaces(input).trim();
  const currencyTokens = [
    ...new Set([syntax.currency, regionalization.currency]),
  ].sort((left, right) => right.length - left.length);

  let negative = false;
  if (value.startsWith(syntax.minusSign) || value.startsWith("-")) {
    negative = true;
    value = value.slice(1).trim();
  }

  value = stripOneCurrencyToken(value, currencyTokens);
  if (currencyTokens.some((token) => token && value.includes(token))) {
    return { ok: false, code: "INVALID_FORMAT" };
  }
  if (value.includes(syntax.minusSign) || value.includes("-")) {
    return { ok: false, code: "INVALID_FORMAT" };
  }
  if (negative && !limits.allowNegative) {
    return { ok: false, code: "NEGATIVE_NOT_ALLOWED" };
  }

  // Spaces around the number/symbol are harmless; spaces inside a number are
  // only meaningful when the locale itself uses a space as group separator.
  if (syntax.group === " ") {
    value = value.replaceAll(" ", syntax.group);
  } else if (value.includes(" ")) {
    return { ok: false, code: "INVALID_FORMAT" };
  }
  if (!value) return { ok: false, code: "EMPTY" };

  const decimalPieces = value.split(syntax.decimal);
  if (decimalPieces.length > 2) {
    return { ok: false, code: "INVALID_FORMAT" };
  }
  const integerPart = decimalPieces[0] ?? "";
  const fractionPart = decimalPieces[1];
  if (!integerPart || (fractionPart !== undefined && !fractionPart)) {
    return { ok: false, code: "INVALID_FORMAT" };
  }
  if (fractionPart !== undefined && !/^\d+$/.test(fractionPart)) {
    return { ok: false, code: "INVALID_FORMAT" };
  }
  if (fractionPart && fractionPart.length > syntax.minorUnits) {
    return { ok: false, code: "TOO_MANY_FRACTION_DIGITS" };
  }
  if (!validGroupedInteger(integerPart, syntax.group, syntax.groupSizes)) {
    return { ok: false, code: "INVALID_FORMAT" };
  }

  const integerDigits = integerPart.split(syntax.group).join("");
  if (!/^\d+$/.test(integerDigits)) {
    return { ok: false, code: "INVALID_FORMAT" };
  }

  const factor = 10n ** BigInt(syntax.minorUnits);
  const fractionDigits = (fractionPart ?? "").padEnd(syntax.minorUnits, "0");
  let cents = BigInt(integerDigits) * factor + BigInt(fractionDigits || "0");
  if (negative) cents = -cents;

  if (
    cents < BigInt(Number.MIN_SAFE_INTEGER) ||
    cents > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    return { ok: false, code: "UNSAFE_INTEGER" };
  }
  if (cents < BigInt(minCents) || cents > BigInt(maxCents)) {
    return { ok: false, code: "OUT_OF_RANGE" };
  }
  return { ok: true, cents: Number(cents) };
}

export function formatMoney(
  cents: number,
  regionalization: Pick<Regionalization, "locale" | "currency">,
  options: MoneyFormatOptions = {},
): string {
  assertCents(cents, { allowNegative: true });
  const formatter = currencyFormatter(
    regionalization.locale,
    regionalization.currency,
  );
  // Do mesmo objeto: as casas da moeda sao o padrao resolvido do formatador,
  // e nao uma segunda pergunta ao ICU.
  const minorUnits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
  const factor = 10n ** BigInt(minorUnits);
  const absolute = cents < 0 ? -BigInt(cents) : BigInt(cents);
  const major = absolute / factor;
  const fraction = (absolute % factor).toString().padStart(minorUnits, "0");
  // Formatting the integral major unit is exact for every safe cent value.
  // Replacing only Intl's synthetic zero fraction avoids the precision loss of
  // `cents / 100` near Number.MAX_SAFE_INTEGER while retaining locale spacing,
  // grouping, currency placement and the negative-zero sign.
  const signedMajor = cents < 0 ? -Number(major) : Number(major);
  const formatted = formatter
    .formatToParts(signedMajor)
    .map((part) => (part.type === "fraction" ? fraction : part.value))
    .join("");
  return options.whitespace === "ascii"
    ? formatted.replace(/[\u00a0\u202f]/g, " ")
    : formatted;
}

export function assertCents(
  cents: number,
  limits: MoneyLimits = {},
  field = "cents",
): number {
  if (!Number.isSafeInteger(cents)) {
    throw new MoneyInvariantError(`${field} must be a safe integer.`);
  }
  const { minCents: min, maxCents: max } = resolveMoneyLimits(limits);
  if (cents < min || cents > max) {
    throw new MoneyInvariantError(`${field} is outside the allowed range.`);
  }
  return cents;
}

export function checkedAddCents(
  values: readonly number[],
  limits: MoneyLimits = { allowNegative: true },
): number {
  let total = 0n;
  for (const value of values) {
    assertCents(value, { allowNegative: true });
    total += BigInt(value);
  }
  if (
    total < BigInt(Number.MIN_SAFE_INTEGER) ||
    total > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    throw new MoneyInvariantError("Cent sum exceeds the safe integer range.");
  }
  return assertCents(Number(total), limits, "cent sum");
}

export function checkedMultiplyCents(
  cents: number,
  quantity: number,
  limits: MoneyLimits = {},
): number {
  assertCents(cents, { allowNegative: true });
  if (!Number.isSafeInteger(quantity)) {
    throw new MoneyInvariantError("Money quantity must be a safe integer.");
  }
  const result = BigInt(cents) * BigInt(quantity);
  if (
    result < BigInt(Number.MIN_SAFE_INTEGER) ||
    result > BigInt(Number.MAX_SAFE_INTEGER)
  ) {
    throw new MoneyInvariantError(
      "Cent multiplication exceeds the safe integer range.",
    );
  }
  return assertCents(Number(result), limits, "cent product");
}

/** Scale a builder surcharge once, with exact half-up rounding in cents. */
export function checkedScaleCentsByBps(
  cents: number,
  basisPoints: number,
  limits: MoneyLimits = { minCents: 0, maxCents: MAX_PUBLIC_ORDER_CENTS },
): number {
  assertCents(cents, { minCents: 0 });
  if (
    !Number.isSafeInteger(basisPoints) ||
    basisPoints < 2500 ||
    basisPoints > 100000
  ) {
    throw new MoneyInvariantError(
      "Builder multiplier must be an integer from 2500 to 100000 basis points.",
    );
  }
  const result = (BigInt(cents) * BigInt(basisPoints) + 5000n) / 10000n;
  if (result > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new MoneyInvariantError(
      "Scaled cents exceed the safe integer range.",
    );
  }
  return assertCents(Number(result), limits, "scaled cents");
}

export function assertTimeZone(timeZone: string): void {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone }).format(0);
  } catch {
    throw new RangeError("Invalid IANA time zone.");
  }
}

export function localDateKey(value: Date, timeZone: string): string {
  assertValidDate(value);
  const parts = dateTimeParts(value, timeZone);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

export function resolveBranchDateRange(input: {
  from?: string;
  to?: string;
  timeZone: string;
  now?: Date;
  maxDays?: number;
}): BranchDateRange {
  assertTimeZone(input.timeZone);
  const today = localDateKey(input.now ?? new Date(), input.timeZone);
  const from = input.from ?? today;
  const to = input.to ?? from;
  const startDay = parseDateOnly(from);
  const endDay = parseDateOnly(to);
  if (startDay.getTime() > endDay.getTime()) {
    throw new RangeError("Start date must not be after end date.");
  }
  const days = calendarDaysBetween(startDay, endDay) + 1;
  if (input.maxDays !== undefined && days > input.maxDays) {
    throw new RangeError("Date range exceeds the configured maximum.");
  }
  return {
    from,
    to,
    timeZone: input.timeZone,
    startAt: zonedMidnightToUtc(startDay, input.timeZone),
    endExclusiveAt: zonedMidnightToUtc(
      addCalendarDays(endDay, 1),
      input.timeZone,
    ),
    days,
  };
}

/** Accepts only an ISO timestamp carrying an explicit `Z` or numeric offset. */
export function parseExplicitInstant(value: string): Date {
  if (!ISO_INSTANT_WITH_OFFSET.test(value)) {
    throw new RangeError("Timestamp must include an explicit UTC offset.");
  }
  const parsed = new Date(value);
  assertValidDate(parsed);
  return parsed;
}

export function formatDateTime(
  value: Date,
  regionalization: Pick<Regionalization, "locale" | "timeZone">,
  options: Intl.DateTimeFormatOptions = {},
): string {
  assertValidDate(value);
  assertTimeZone(regionalization.timeZone);
  return new Intl.DateTimeFormat(regionalization.locale, {
    ...options,
    // Callers cannot silently replace the branch authority with the process or
    // browser zone through an options object.
    timeZone: regionalization.timeZone,
  }).format(value);
}

function stripOneCurrencyToken(
  value: string,
  currencyTokens: readonly string[],
): string {
  for (const token of currencyTokens) {
    if (!token) continue;
    if (value.startsWith(token)) {
      return value.slice(token.length).trim();
    }
    if (value.endsWith(token)) {
      return value.slice(0, -token.length).trim();
    }
  }
  return value;
}

function resolveMoneyLimits(limits: MoneyLimits): {
  minCents: number;
  maxCents: number;
} {
  const minCents =
    limits.minCents ?? (limits.allowNegative ? Number.MIN_SAFE_INTEGER : 0);
  const maxCents = limits.maxCents ?? Number.MAX_SAFE_INTEGER;
  if (
    !Number.isSafeInteger(minCents) ||
    !Number.isSafeInteger(maxCents) ||
    minCents > maxCents
  ) {
    throw new MoneyInvariantError(
      "Money limits must be ordered safe integers.",
    );
  }
  return { minCents, maxCents };
}

type MoneySyntax = {
  group: string;
  decimal: string;
  currency: string;
  minusSign: string;
  groupSizes: number[];
  minorUnits: number;
};

/**
 * A sintaxe monetaria do par, tambem memoizada (PERF-006).
 *
 * Formatador PROPRIO, e nao o de `currencyFormatter`: aqui `useGrouping: true`
 * e deliberado — a leitura precisa ver os separadores de milhar mesmo em
 * locale cujo padrao "auto" os omitiria —, e trocar isso por um objeto
 * compartilhado mudaria o que `parseMoney` ACEITA. Uma construcao a mais por
 * par, uma unica vez, nao e o defeito; o defeito era construir por chamada.
 */
function moneySyntax(locale: string, currency: string): MoneySyntax {
  return cached(moneySyntaxCache, `${locale}\u0000${currency}`, () =>
    buildMoneySyntax(locale, currency),
  );
}

function buildMoneySyntax(locale: string, currency: string): MoneySyntax {
  const formatter = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    currencyDisplay: "symbol",
    useGrouping: true,
  });
  const parts = formatter.formatToParts(-123_456_789.12);
  const group = parts.find((part) => part.type === "group")?.value ?? ",";
  const decimal = parts.find((part) => part.type === "decimal")?.value ?? ".";
  const currencyPart =
    parts.find((part) => part.type === "currency")?.value ?? currency;
  const minusSign =
    parts.find((part) => part.type === "minusSign")?.value ?? "-";
  const integerChunks = parts
    .filter((part) => part.type === "integer")
    .map((part) => part.value.length);
  const groupSizes = integerChunks.slice(1).reverse();
  return {
    group: normalizeSpaces(group),
    decimal: normalizeSpaces(decimal),
    currency: normalizeSpaces(currencyPart),
    minusSign,
    groupSizes,
    minorUnits: formatter.resolvedOptions().maximumFractionDigits ?? 2,
  };
}

function validGroupedInteger(
  value: string,
  group: string,
  groupSizes: readonly number[],
): boolean {
  if (!value.includes(group)) return /^\d+$/.test(value);
  const chunks = value.split(group);
  if (chunks.some((chunk) => !/^\d+$/.test(chunk))) return false;
  const primary = groupSizes[0] ?? 3;
  const secondary = groupSizes[1] ?? primary;
  if (chunks[chunks.length - 1]?.length !== primary) return false;
  for (let index = chunks.length - 2; index > 0; index -= 1) {
    if (chunks[index]?.length !== secondary) return false;
  }
  const firstLength = chunks[0]?.length ?? 0;
  return firstLength >= 1 && firstLength <= secondary;
}

function parseDateOnly(value: string): Date {
  const match = DATE_ONLY.exec(value);
  if (!match) throw new RangeError("Date must use YYYY-MM-DD.");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year ||
    parsed.getUTCMonth() !== month - 1 ||
    parsed.getUTCDate() !== day
  ) {
    throw new RangeError("Invalid calendar date.");
  }
  return parsed;
}

function zonedMidnightToUtc(day: Date, timeZone: string): Date {
  const desired = Date.UTC(
    day.getUTCFullYear(),
    day.getUTCMonth(),
    day.getUTCDate(),
  );
  let candidate = desired;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const parts = dateTimeParts(new Date(candidate), timeZone);
    const representedAsUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    const correction = desired - representedAsUtc;
    candidate += correction;
    if (correction === 0) break;
  }
  return new Date(candidate);
}

function dateTimeParts(value: Date, timeZone: string) {
  assertTimeZone(timeZone);
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    formatter
      .formatToParts(value)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    second: parts.second,
  };
}

function normalizeSpaces(value: string): string {
  return value.replace(/[\u00a0\u202f]/g, " ");
}

function assertValidDate(value: Date): void {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new RangeError("Invalid date.");
  }
}

function addCalendarDays(value: Date, amount: number): Date {
  const copy = new Date(value);
  copy.setUTCDate(copy.getUTCDate() + amount);
  return copy;
}

function calendarDaysBetween(start: Date, end: Date): number {
  return Math.round((end.getTime() - start.getTime()) / 86_400_000);
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}
