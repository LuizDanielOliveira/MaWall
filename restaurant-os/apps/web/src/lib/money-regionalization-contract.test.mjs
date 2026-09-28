import assert from "node:assert/strict";
import { readdir, readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";
import {
  MAX_MONEY_INPUT_CENTS,
  formatMoney,
  localDateKey,
  parseExplicitInstant,
  parseMoney,
  resolveBranchDateRange,
} from "../../../../packages/money-core/dist/index.js";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

async function runtimeSources(directory = new URL("../", import.meta.url)) {
  const entries = await readdir(directory, { withFileTypes: true });
  const sources = [];
  for (const entry of entries) {
    const url = new URL(
      entry.name + (entry.isDirectory() ? "/" : ""),
      directory,
    );
    if (entry.isDirectory()) {
      if (entry.name === "i18n") continue;
      sources.push(...(await runtimeSources(url)));
      continue;
    }
    if (
      /\.(?:ts|tsx)$/.test(entry.name) &&
      !/\.(?:test|spec)\./.test(entry.name)
    ) {
      sources.push(await readFile(url, "utf8"));
    }
  }
  return sources;
}

const [
  packageJson,
  turboJson,
  rootPackageJson,
  apiClient,
  settingsProvider,
  formatters,
  currencyInput,
  tableDrawer,
  paymentPanel,
  adjustments,
  waiterCheckout,
  deliverySettlement,
  deliveryScreen,
  courierOperations,
  reports,
] = await Promise.all([
  read("../../package.json"),
  read("../../../../turbo.json"),
  read("../../../../package.json"),
  read("./api.ts"),
  read("../app/settings-context.tsx"),
  read("../ui/formatters.ts"),
  read("../ui/components/CurrencyInput.tsx"),
  read("../components/table-action/TableActionDrawer.tsx"),
  read("../components/table-action/PaymentPanel.tsx"),
  read("../components/billing/BillAdjustmentsPanel.tsx"),
  read("../waiter/routes/WaiterCheckout.tsx"),
  // O acerto de contas saiu da tela para um chunk proprio (Entregas V3 5.4).
  read("../components/delivery/DeliverySettlementModal.tsx"),
  read("../components/delivery/RoutesDeliveries.tsx"),
  read("../components/delivery/CourierOperationsModal.tsx"),
  read("../components/reports/ReportsCenter.tsx"),
]);

test("every branch session obtains minimal regionalization independently of settings.view", () => {
  assert.match(packageJson, /"@restaurant-os\/money-core": "workspace:\*"/);
  const scripts = JSON.parse(packageJson).scripts;
  // `dev` e invocado DIRETO e fora do turbo: ele mesmo garante Money Core e
  // Offline Sync construidos antes.
  assert.match(
    scripts.predev,
    /^pnpm --filter @restaurant-os\/money-core build(?: &&|$)/,
    "predev must build Money Core first",
  );
  assert.match(
    scripts.predev,
    /(?:^| && )pnpm --filter @restaurant-os\/offline-sync build(?: &&|$)/,
    "predev must also build Offline Sync",
  );
  // `build` e invocado direto pelo Railway (que constroi o app sozinho) E pelo
  // turbo (`pnpm build`), onde `^build` ja construiu os pacotes e reconstruir
  // e a corrida de #184. O construtor guardado por TURBO_HASH atende os dois.
  assert.equal(
    scripts.prebuild,
    "node ../../scripts/build-injected-deps.mjs @restaurant-os/money-core @restaurant-os/offline-sync",
    "prebuild must build Money Core and Offline Sync through the TURBO_HASH-guarded builder",
  );
  assert.match(
    scripts.build,
    /^node \.\.\/\.\.\/scripts\/build-injected-deps\.mjs @restaurant-os\/help-catalog && /,
    "build must obtain the help catalog through the same guarded builder",
  );
  // typecheck/lint/test NAO reconstroem os pacotes: ate 03/09/2026 os hooks
  // pretypecheck/prelint/pretest de quatro consumidores reconstruiam os mesmos
  // pacotes injetados em paralelo dentro do turbo, e o clean-dist de um
  // apagava o dist/ que o outro lia. A garantia mora no grafo do turbo
  // (`dependsOn: ["^build"]`) e, para invocacao direta, em `build:packages`.
  for (const lifecycle of ["pretypecheck", "prelint", "pretest"]) {
    assert.equal(
      scripts[lifecycle],
      undefined,
      `${lifecycle} would race the turbo graph; the dependency build lives in turbo.json and build:packages`,
    );
  }
  const turbo = JSON.parse(turboJson).tasks;
  for (const task of ["typecheck", "lint", "test", "build"]) {
    assert.deepEqual(
      turbo[task].dependsOn,
      ["^build"],
      `turbo ${task} must build workspace dependencies first`,
    );
  }
  assert.match(
    JSON.parse(rootPackageJson).scripts["build:packages"],
    /^pnpm -r --filter "\.\/packages\/\*" run build$/,
  );
  assert.match(apiClient, /branchRegionalization\(token: string\)/);
  assert.match(apiClient, /"\/settings\/regionalization"/);
  assert.match(settingsProvider, /queryKey: \[\s*"branch-regionalization"/);
  assert.match(settingsProvider, /enabled: hasBranchSession/);
  assert.match(settingsProvider, /configureFormatting\(regionalization\)/);
  assert.match(
    settingsProvider,
    /sectionAllowsQuery\("settings", "branch-settings"/,
  );
  assert.match(
    settingsProvider,
    /enabled: Boolean\(token && user\?\.branchId && canViewSettings\)/,
  );
  assert.doesNotMatch(
    settingsProvider.slice(
      settingsProvider.indexOf("const regionalizationQuery"),
      settingsProvider.indexOf("const query"),
    ),
    /canViewSettings|settings\.view/,
  );
});

test("the UI adapter has no guessed branch locale, currency, or time zone", () => {
  assert.match(formatters, /let active: FormattingConfig \| null = null/);
  assert.match(formatters, /throw new FormattingNotConfiguredError\(\)/);
  assert.match(formatters, /formatCanonicalMoney\(cents/);
  assert.match(
    formatters,
    /parseMoney\(value, \{ locale, currency \}, limits\)/,
  );
  assert.match(formatters, /parseExplicitInstant\(value\)/);
  assert.match(
    formatters,
    /localDateKey\(now, getActiveFormatting\(\)\.timeZone\)/,
  );
  assert.doesNotMatch(
    formatters,
    /DEFAULT_(?:CONFIG|LOCALE|CURRENCY|TIME_ZONE)/,
  );
  assert.doesNotMatch(formatters, /locale:\s*["']pt-BR["']/);
  assert.doesNotMatch(formatters, /currency:\s*["']BRL["']/);
});

test("authenticated runtime surfaces do not bypass canonical regionalization", async () => {
  const source = (await runtimeSources()).join("\n/* source boundary */\n");
  assert.doesNotMatch(
    source,
    /new Intl\.(?:NumberFormat|DateTimeFormat)\(\s*["']pt-BR["']/,
  );
  assert.doesNotMatch(
    source,
    /\.toLocale(?:String|DateString|TimeString|LowerCase)\(\s*["']pt-BR["']/,
  );
  assert.doesNotMatch(source, /\.localeCompare\([\s\S]{0,160}?["']pt-BR["']/);
  assert.doesNotMatch(
    source,
    /\.toLocale(?:String|DateString|TimeString)\(\s*\)/,
  );
  assert.doesNotMatch(source, /new Intl\.DateTimeFormat\(\s*undefined/);
});

test("money-core rejects ambiguity and preserves exact integer cents for both supported input styles", () => {
  const pt = { locale: "pt-BR", currency: "BRL" };
  const en = { locale: "en-US", currency: "USD" };
  const parse = (value, regionalization, limits = {}) =>
    parseMoney(value, regionalization, {
      maxCents: MAX_MONEY_INPUT_CENTS,
      ...limits,
    });

  assert.deepEqual(parse("1.234,56", pt), { ok: true, cents: 123_456 });
  assert.deepEqual(parse("1,234.56", en), { ok: true, cents: 123_456 });
  assert.deepEqual(parse("R$\u00a01.234,56", pt), {
    ok: true,
    cents: 123_456,
  });
  assert.deepEqual(parse("1234,56", pt), { ok: true, cents: 123_456 });
  assert.deepEqual(parse("-1,00", pt), {
    ok: false,
    code: "NEGATIVE_NOT_ALLOWED",
  });
  assert.deepEqual(parse("1,999", pt), {
    ok: false,
    code: "TOO_MANY_FRACTION_DIGITS",
  });
  assert.deepEqual(parse("1,234.56", pt), {
    ok: false,
    code: "INVALID_FORMAT",
  });
  assert.deepEqual(parse("1.000.000,00", pt), {
    ok: true,
    cents: MAX_MONEY_INPUT_CENTS,
  });
  assert.deepEqual(parse("1.000.000,01", pt), {
    ok: false,
    code: "OUT_OF_RANGE",
  });

  for (const [regionalization, cents] of [
    [pt, 123_456],
    [en, 123_456],
    [pt, MAX_MONEY_INPUT_CENTS],
  ]) {
    assert.deepEqual(
      parse(formatMoney(cents, regionalization), regionalization),
      { ok: true, cents },
    );
  }
});

test("financial inputs expose numeric keyboards and never use ad-hoc money parsers", () => {
  for (const source of [
    currencyInput,
    tableDrawer,
    paymentPanel,
    adjustments,
    waiterCheckout,
    deliverySettlement,
    courierOperations,
  ]) {
    assert.match(source, /inputMode="decimal"/);
    assert.doesNotMatch(source, /toFixed\(2\).*replace/);
    assert.doesNotMatch(source, /new Intl\.NumberFormat\(/);
    assert.doesNotMatch(source, /currency:\s*["']BRL["']/);
    assert.doesNotMatch(source, /replace\(\/\\\.\/g,\s*["']["']\)/);
  }
  assert.match(tableDrawer, /parseMoneyInput\(paymentAmount/);
  assert.match(paymentPanel, /const customResult = parseMoneyInput/);
  assert.match(adjustments, /parseMoneyInput\(reversalAmount/);
  assert.match(waiterCheckout, /const amountResult = parseMoneyInput/);
  assert.match(deliverySettlement, /const tenderedResult = parseMoneyInput/);
  // A tela de onde o acerto saiu continua sem parser de dinheiro proprio.
  assert.doesNotMatch(deliveryScreen, /toFixed\(2\).*replace/);
  assert.doesNotMatch(deliveryScreen, /new Intl\.NumberFormat\(/);
  assert.doesNotMatch(deliveryScreen, /currency:\s*["']BRL["']/);
  assert.doesNotMatch(deliveryScreen, /replace\(\/\\\.\/g,\s*["']["']\)/);
  assert.match(courierOperations, /const fixedResult = parseMoneyInput/);
  assert.doesNotMatch(reports, /new Intl\.NumberFormat\([^)]*currency/);
});

test("branch time-zone boundaries and explicit instants remain authoritative", () => {
  const saoPaulo = resolveBranchDateRange({
    from: "2026-08-11",
    timeZone: "America/Sao_Paulo",
  });
  assert.equal(saoPaulo.startAt.toISOString(), "2026-08-11T03:00:00.000Z");
  assert.equal(
    localDateKey(new Date("2026-08-11T02:59:59.999Z"), "America/Sao_Paulo"),
    "2026-08-10",
  );
  const spring = resolveBranchDateRange({
    from: "2026-03-08",
    timeZone: "America/New_York",
  });
  const fall = resolveBranchDateRange({
    from: "2026-11-01",
    timeZone: "America/New_York",
  });
  assert.equal(spring.endExclusiveAt - spring.startAt, 23 * 60 * 60_000);
  assert.equal(fall.endExclusiveAt - fall.startAt, 25 * 60 * 60_000);
  assert.throws(() => parseExplicitInstant("2026-08-11T12:30:00"));
  assert.match(formatters, /Branch-local time is ambiguous/);
  assert.match(formatters, /Branch-local time does not exist/);
});
