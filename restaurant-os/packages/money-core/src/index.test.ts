import {
  MAX_MONEY_INPUT_CENTS,
  MoneyInvariantError,
  assertCents,
  checkedAddCents,
  checkedMultiplyCents,
  formatDateTime,
  formatMoney,
  localDateKey,
  parseExplicitInstant,
  parseMoney,
  resolveBranchDateRange,
} from "./index.js";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function assertThrows(
  action: () => unknown,
  errorType: new (...args: never[]) => Error,
  message: string,
): void {
  try {
    action();
  } catch (error) {
    assert(error instanceof errorType, `${message}: wrong error type`);
    return;
  }
  throw new Error(`${message}: no error was thrown`);
}

function cents(input: string, locale: string, currency: string): number {
  const parsed = parseMoney(
    input,
    { locale, currency },
    { maxCents: MAX_MONEY_INPUT_CENTS },
  );
  if (!parsed.ok) throw new Error(`${input} was rejected with ${parsed.code}`);
  return parsed.cents;
}

function rejected(
  input: string,
  locale: string,
  currency: string,
  expectedCode: string,
): void {
  const parsed = parseMoney(input, { locale, currency });
  assert(
    !parsed.ok && parsed.code === expectedCode,
    `${JSON.stringify(input)} was not rejected with ${expectedCode}`,
  );
}

// Canonical separators come from formatToParts and are never guessed.
assert(cents("1.234,56", "pt-BR", "BRL") === 123_456, "pt-BR drifted");
assert(cents("1,234.56", "en-US", "USD") === 123_456, "en-US drifted");
assert(cents("1234,56", "pt-BR", "BRL") === 123_456, "pt-BR keypad drifted");
assert(cents("1234.56", "en-US", "USD") === 123_456, "en-US keypad drifted");
assert(
  cents("R$\u00a01.234,56", "pt-BR", "BRL") === 123_456,
  "symbol paste drifted",
);
assert(cents("BRL 1.234,56", "pt-BR", "BRL") === 123_456, "ISO prefix drifted");
assert(
  cents("$ 1,234.56", "en-US", "USD") === 123_456,
  "USD symbol paste drifted",
);
assert(cents("1,234.56 USD", "en-US", "USD") === 123_456, "ISO suffix drifted");
assert(cents("0001,05", "pt-BR", "BRL") === 105, "leading zero drifted");
assert(cents("0,01", "pt-BR", "BRL") === 1, "minor unit drifted");
assert(cents("1", "pt-BR", "BRL") === 100, "integer unit drifted");

for (const [value, locale, currency, expectedCode] of [
  ["", "pt-BR", "BRL", "EMPTY"],
  ["   ", "pt-BR", "BRL", "EMPTY"],
  ["-1,00", "pt-BR", "BRL", "NEGATIVE_NOT_ALLOWED"],
  ["1,999", "pt-BR", "BRL", "TOO_MANY_FRACTION_DIGITS"],
  ["1.23,45", "pt-BR", "BRL", "INVALID_FORMAT"],
  ["1,23.45", "pt-BR", "BRL", "INVALID_FORMAT"],
  ["R$ 1,234.56", "pt-BR", "BRL", "INVALID_FORMAT"],
  ["1 234,56", "pt-BR", "BRL", "INVALID_FORMAT"],
  ["1.234,56 USD", "pt-BR", "BRL", "INVALID_FORMAT"],
  ["R$ R$ 1,00", "pt-BR", "BRL", "INVALID_FORMAT"],
  ["+1,00", "pt-BR", "BRL", "INVALID_FORMAT"],
  ["1e3", "en-US", "USD", "INVALID_FORMAT"],
  ["1,", "pt-BR", "BRL", "INVALID_FORMAT"],
  [",50", "pt-BR", "BRL", "INVALID_FORMAT"],
  ["12,34,567.89", "en-US", "USD", "INVALID_FORMAT"],
  [
    "123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789",
    "en-US",
    "USD",
    "INVALID_FORMAT",
  ],
] as const) {
  rejected(value, locale, currency, expectedCode);
}

const maximum = parseMoney(
  "1.000.000,00",
  { locale: "pt-BR", currency: "BRL" },
  { maxCents: MAX_MONEY_INPUT_CENTS },
);
assert(
  maximum.ok && maximum.cents === MAX_MONEY_INPUT_CENTS,
  "maximum was rejected",
);
const overMaximum = parseMoney(
  "1.000.000,01",
  { locale: "pt-BR", currency: "BRL" },
  { maxCents: MAX_MONEY_INPUT_CENTS },
);
assert(
  !overMaximum.ok && overMaximum.code === "OUT_OF_RANGE",
  "maximum+1 was accepted",
);
const unsafe = parseMoney("90071992547409.92", {
  locale: "en-US",
  currency: "USD",
});
assert(
  !unsafe.ok && unsafe.code === "UNSAFE_INTEGER",
  "unsafe cents were accepted",
);

for (const regionalization of [
  { locale: "pt-BR", currency: "BRL" },
  { locale: "en-US", currency: "USD" },
  { locale: "pt-BR", currency: "EUR" },
]) {
  for (const value of [0, 1, 99, 100, 101, 123_456, MAX_MONEY_INPUT_CENTS]) {
    const formatted = formatMoney(value, regionalization);
    assert(
      cents(formatted, regionalization.locale, regionalization.currency) ===
        value,
      `format/parse round trip drifted for ${regionalization.locale} at ${value}`,
    );
  }
  const negativeFormatted = formatMoney(-123_456, regionalization);
  const negative = parseMoney(negativeFormatted, regionalization, {
    allowNegative: true,
  });
  assert(
    negative.ok && negative.cents === -123_456,
    `negative round trip drifted for ${regionalization.locale}`,
  );
}

const plainTextMoney = formatMoney(
  1_980,
  { locale: "pt-BR", currency: "BRL" },
  { whitespace: "ascii" },
);
assert(plainTextMoney === "R$ 19,80", "ASCII money spacing drifted");
assert(
  !/[\u00a0\u202f]/.test(plainTextMoney),
  "plain-text money retained a non-breaking space",
);

for (const value of [Number.MAX_SAFE_INTEGER, Number.MIN_SAFE_INTEGER]) {
  const regionalization = { locale: "en-US", currency: "USD" };
  const formatted = formatMoney(value, regionalization);
  const parsed = parseMoney(formatted, regionalization, {
    allowNegative: true,
  });
  assert(
    parsed.ok && parsed.cents === value,
    `safe-integer format/parse round trip drifted at ${value}`,
  );
}

assert(checkedAddCents([1, 2, 3]) === 6, "checked sum drifted");
assert(checkedMultiplyCents(125, 4) === 500, "checked product drifted");
assertThrows(
  () => assertCents(1.5),
  MoneyInvariantError,
  "fractional cents were accepted",
);
assertThrows(
  () => assertCents(1, { minCents: 2, maxCents: 1 }),
  MoneyInvariantError,
  "unordered limits were accepted",
);
assertThrows(
  () => checkedAddCents([Number.MAX_SAFE_INTEGER, 1]),
  MoneyInvariantError,
  "unsafe sum was accepted",
);
assertThrows(
  () => checkedMultiplyCents(Number.MAX_SAFE_INTEGER, 2),
  MoneyInvariantError,
  "unsafe product was accepted",
);

const saoPaulo = resolveBranchDateRange({
  from: "2026-08-11",
  to: "2026-08-11",
  timeZone: "America/Sao_Paulo",
});
assert(
  saoPaulo.startAt.toISOString() === "2026-08-11T03:00:00.000Z",
  "branch start drifted",
);
assert(
  saoPaulo.endExclusiveAt.toISOString() === "2026-08-12T03:00:00.000Z",
  "branch end drifted",
);
assert(saoPaulo.days === 1, "single-day cardinality drifted");

const manaus = resolveBranchDateRange({
  from: "2026-08-11",
  timeZone: "America/Manaus",
});
assert(
  manaus.startAt.toISOString() === "2026-08-11T04:00:00.000Z",
  "Manaus start drifted",
);

const rioBranco = resolveBranchDateRange({
  from: "2026-08-11",
  timeZone: "America/Rio_Branco",
});
assert(
  rioBranco.startAt.toISOString() === "2026-08-11T05:00:00.000Z",
  "Rio Branco start drifted",
);

const dstForward = resolveBranchDateRange({
  from: "2026-03-08",
  timeZone: "America/New_York",
});
assert(
  dstForward.endExclusiveAt.getTime() - dstForward.startAt.getTime() ===
    23 * 60 * 60 * 1000,
  "DST-forward day drifted",
);
const dstBackward = resolveBranchDateRange({
  from: "2026-11-01",
  timeZone: "America/New_York",
});
assert(
  dstBackward.endExclusiveAt.getTime() - dstBackward.startAt.getTime() ===
    25 * 60 * 60 * 1000,
  "DST-backward day drifted",
);
assert(
  localDateKey(new Date("2026-08-11T02:59:59.999Z"), "America/Sao_Paulo") ===
    "2026-08-10",
  "local day boundary drifted",
);

assertThrows(
  () => resolveBranchDateRange({ from: "2026-02-30", timeZone: "UTC" }),
  RangeError,
  "invalid calendar date was accepted",
);
assertThrows(
  () =>
    resolveBranchDateRange({
      from: "2026-08-12",
      to: "2026-08-11",
      timeZone: "UTC",
    }),
  RangeError,
  "reversed range was accepted",
);
assertThrows(
  () =>
    resolveBranchDateRange({
      from: "2026-08-01",
      to: "2026-08-03",
      timeZone: "UTC",
      maxDays: 2,
    }),
  RangeError,
  "oversized range was accepted",
);

assert(
  parseExplicitInstant("2026-08-11T12:30:00-03:00").toISOString() ===
    "2026-08-11T15:30:00.000Z",
  "explicit instant drifted",
);
assert(
  parseExplicitInstant("2026-08-11T15:30Z").toISOString() ===
    "2026-08-11T15:30:00.000Z",
  "UTC instant drifted",
);
assertThrows(
  () => parseExplicitInstant("2026-08-11T12:30:00"),
  RangeError,
  "offset-less timestamp was accepted",
);
assertThrows(
  () => parseExplicitInstant("2026-08-11"),
  RangeError,
  "date-only timestamp was accepted as an instant",
);

const canonicalDate = formatDateTime(
  new Date("2026-08-11T02:30:00.000Z"),
  { locale: "en-US", timeZone: "America/Sao_Paulo" },
  {
    // This hostile override must lose to the branch authority.
    timeZone: "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  },
);
assert(canonicalDate === "08/10/2026", "caller overrode the branch time zone");

/*
 * formatMoney nao instancia formatador por chamada (PERF-006, 02/09/2026).
 *
 * Cada `ProductCard` do cardapio publico chama `money()` no preco, e a lista
 * inteira re-renderiza a cada mudanca de estado do App. Dois
 * `Intl.NumberFormat` por chamada — um so para descobrir os digitos da moeda
 * — eram 2 x N construcoes por render. O par (locale, currency) e um punhado
 * de valores por processo: o formatador e memoizado.
 */
{
  const RealNumberFormat = Intl.NumberFormat;
  let constructed = 0;
  class CountingNumberFormat extends RealNumberFormat {
    constructor(
      locales?: string | string[],
      options?: Intl.NumberFormatOptions,
    ) {
      constructed += 1;
      super(locales, options);
    }
  }
  Intl.NumberFormat = CountingNumberFormat as typeof Intl.NumberFormat;
  try {
    const regionalization = { locale: "en-NZ", currency: "NZD" };
    assert(
      formatMoney(1_234, regionalization) === "$12.34",
      "NZD formata com o formatador contado",
    );
    formatMoney(99, regionalization);
    formatMoney(5, regionalization);
    parseMoney("$12.34", regionalization);
    assert(
      constructed <= 1,
      `3 formatMoney + 1 parseMoney do mesmo (locale, currency) instanciaram ${constructed} Intl.NumberFormat; esperado no maximo 1`,
    );
  } finally {
    Intl.NumberFormat = RealNumberFormat;
  }
}
