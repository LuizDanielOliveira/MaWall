import {
  MAX_MONEY_INPUT_CENTS,
  MoneyInvariantError,
  assertCents,
  checkedAddCents,
  checkedMultiplyCents,
  checkedScaleCentsByBps,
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

assert(checkedScaleCentsByBps(1800, 16000) === 2880, "builder size scaling");
assert(checkedScaleCentsByBps(1, 15000) === 2, "builder half-up rounding");
assert(checkedScaleCentsByBps(1, 14999) === 1, "builder below half rounding");
for (const invalid of [2499, 100001, 10000.5, NaN, Infinity]) {
  assertThrows(
    () => checkedScaleCentsByBps(1, invalid),
    MoneyInvariantError,
    "invalid builder multiplier",
  );
}
assertThrows(
  () => checkedScaleCentsByBps(10000000, 100000),
  MoneyInvariantError,
  "builder monetary cap",
);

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
 * O defeito: cada `formatMoney` construia DOIS `Intl.NumberFormat` — um so
 * para descobrir quantas casas a moeda tem, outro para formatar. Cada
 * `ProductCard` do cardapio publico chama `money()` no preco, e a lista
 * inteira re-renderiza a cada mudanca de estado do App: numa vitrine de 40
 * itens sao 80 construcoes por render de algo que so depende de dois textos.
 *
 * A medicao e feita DEPOIS de aquecer o par, e nao a partir do zero: o que se
 * afirma aqui e "chamada repetida nao constroi nada", que e a afirmacao util
 * (a primeira construcao e inevitavel e acontece uma vez por par no processo).
 * No codigo anterior este bloco media 8 construcoes; hoje mede 0.
 */
{
  const RealNumberFormat = Intl.NumberFormat;
  const regionalization = { locale: "en-NZ", currency: "NZD" };
  // Aquece: e aqui que o processo paga o preco, uma unica vez por par.
  assert(
    formatMoney(1_234, regionalization) === "$12.34",
    "NZD formata com as casas da moeda resolvidas",
  );
  parseMoney("$12.34", regionalization);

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
    assert(formatMoney(99, regionalization) === "$0.99", "centavos ok");
    assert(formatMoney(5, regionalization) === "$0.05", "centavos ok");
    assert(
      formatMoney(-1_234, regionalization) === "-$12.34",
      "negativo mantem o sinal do locale",
    );
    const parsed = parseMoney("$12.34", regionalization);
    assert(parsed.ok && parsed.cents === 1234, "parse continua exato");
    assert(
      constructed === 0,
      `3 formatMoney + 1 parseMoney do par ja aquecido construiram ${constructed} Intl.NumberFormat; esperado 0`,
    );
  } finally {
    Intl.NumberFormat = RealNumberFormat;
  }
}

/*
 * A MEMORIA NAO PODE VAZAR ENTRE PARES: cada (locale, moeda) tem a sua.
 *
 * Um cache errado aqui seria pior que nenhum — a loja brasileira mostrando
 * preco em dolar, ou com as casas da moeda de outra. A prova e formatar o
 * MESMO valor em pares diferentes, alternando, depois de todos aquecidos.
 */
{
  const brl = { locale: "pt-BR", currency: "BRL" };
  const usd = { locale: "en-US", currency: "USD" };
  const jpy = { locale: "en-US", currency: "JPY" };
  for (let round = 0; round < 3; round += 1) {
    assert(
      formatMoney(1_234, brl).replace(/\u00a0/g, " ") === "R$ 12,34",
      "BRL continua BRL depois do cache",
    );
    assert(formatMoney(1_234, usd) === "$12.34", "USD continua USD");
    // Zero casas decimais: o iene prova que as casas vem do PAR e nao de um
    // padrao guardado do par anterior.
    assert(
      formatMoney(1_234, jpy) === "\u00a51,234",
      `JPY sem casas decimais, achei ${formatMoney(1_234, jpy)}`,
    );
  }
}

/*
 * O CACHE DEGRADA, NAO ESVAZIA. Ate 03/09/2026 chegar ao limite (64 pares)
 * apagava o mapa inteiro, e a taxa de acerto ia a zero num servidor que gira
 * mais pares do que isso. A prova aqui e de correcao sob pressao: depois de
 * aquecer bem mais pares do que o limite, o primeiro continua formatando certo
 * (foi despejado e reconstruido, nunca reaproveitado errado) e os ultimos
 * tambem (nao foram levados junto por um esvaziamento).
 */
{
  const primeiro = { locale: "pt-BR", currency: "BRL" };
  const antes = formatMoney(9_999, primeiro);
  const codigos = [
    "AED",
    "ARS",
    "AUD",
    "BGN",
    "BOB",
    "CAD",
    "CHF",
    "CLP",
    "CNY",
    "COP",
    "CZK",
    "DKK",
    "EGP",
    "GBP",
    "HKD",
    "HUF",
    "IDR",
    "ILS",
    "INR",
    "ISK",
    "KRW",
    "KWD",
    "MXN",
    "MYR",
    "NOK",
    "NZD",
    "PEN",
    "PHP",
    "PLN",
    "QAR",
    "RON",
    "RSD",
    "SAR",
    "SEK",
    "SGD",
    "THB",
    "TRY",
    "TWD",
    "UAH",
    "UYU",
    "VND",
    "ZAR",
    "BHD",
    "BND",
    "CRC",
    "DOP",
    "GTQ",
    "HNL",
    "JMD",
    "JOD",
    "KES",
    "KZT",
    "LKR",
    "MAD",
    "NGN",
    "OMR",
    "PKR",
    "PYG",
    "TND",
    "TZS",
    "UGX",
    "XAF",
    "XOF",
    "ZMW",
    "GEL",
    "AZN",
    "AMD",
    "BAM",
    "MKD",
    "MDL",
  ];
  const ultimos: Array<[string, string]> = [];
  for (const currency of codigos) {
    ultimos.push([currency, formatMoney(1_234, { locale: "en-US", currency })]);
  }
  assert(
    formatMoney(9_999, primeiro) === antes,
    "o primeiro par continua certo depois de passar do limite",
  );
  for (const [currency, esperado] of ultimos.slice(-5)) {
    assert(
      formatMoney(1_234, { locale: "en-US", currency }) === esperado,
      `${currency} continua igual depois do despejo`,
    );
  }
}
