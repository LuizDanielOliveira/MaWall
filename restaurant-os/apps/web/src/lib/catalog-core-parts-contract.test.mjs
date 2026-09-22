import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative, sep } from "node:path";
import test from "node:test";

import ptBRCore from "../i18n/locales/pt-BR.ts";
import enUSCore from "../i18n/locales/en-US.ts";
import ptBRCash from "../i18n/locales/parts/pt-BR.cash.ts";
import enUSCash from "../i18n/locales/parts/en-US.cash.ts";
import ptBRCustomers from "../i18n/locales/parts/pt-BR.customers.ts";
import enUSCustomers from "../i18n/locales/parts/en-US.customers.ts";
import ptBRSettings from "../i18n/locales/parts/pt-BR.settings.ts";
import enUSSettings from "../i18n/locales/parts/en-US.settings.ts";
import ptBRReservations from "../i18n/locales/parts/pt-BR.reservations.ts";
import enUSReservations from "../i18n/locales/parts/en-US.reservations.ts";
import ptBRMenu from "../i18n/locales/parts/pt-BR.menu.ts";
import enUSMenu from "../i18n/locales/parts/en-US.menu.ts";
import ptBRInventory from "../i18n/locales/parts/pt-BR.inventory.ts";
import enUSInventory from "../i18n/locales/parts/en-US.inventory.ts";
import ptBROnboarding from "../i18n/locales/parts/pt-BR.onboarding.ts";
import enUSOnboarding from "../i18n/locales/parts/en-US.onboarding.ts";

/*
 * O NUCLEO DO CATALOGO E O CHUNK MAIS PERTO DO TETO DO GATE DE BUNDLE.
 *
 * Em 03/09/2026 ele passou dos 70 KiB gzip (71,12) quando #190 levou os 73
 * textos JSX crus para o catalogo. `cash`, `customers` e `admin` sairam do
 * nucleo: os dois primeiros viram partes lazy proprias, o terceiro foi para a
 * parte de Configuracoes (AdminCenter e importado por SettingsCenter). Esta
 * prova prende (1) que os tres nao voltam ao nucleo, (2) que cada parte
 * existe nos dois idiomas com as MESMAS chaves, e (3) que as rotas que leem
 * as partes as carregam junto com o chunk - senao o operador ve chave crua.
 */
const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

function keyPaths(node, prefix = "") {
  if (typeof node !== "object" || node === null) return [prefix];
  return Object.keys(node).flatMap((key) =>
    keyPaths(node[key], prefix ? `${prefix}.${key}` : key),
  );
}

test("cash, customers, admin e reservations nao moram mais no nucleo", () => {
  for (const [name, core] of [
    ["pt-BR", ptBRCore],
    ["en-US", enUSCore],
  ]) {
    for (const ns of ["cash", "customers", "admin", "reservations", "menu", "inventory", "onboarding"]) {
      assert.equal(ns in core, false, `${name}: ${ns} voltou ao nucleo`);
    }
  }
});

test("cada parte existe nos dois idiomas com as mesmas chaves", () => {
  const pairs = [
    ["cash", ptBRCash, enUSCash],
    ["customers", ptBRCustomers, enUSCustomers],
    ["reservations", ptBRReservations, enUSReservations],
    ["menu", ptBRMenu, enUSMenu],
    ["inventory", ptBRInventory, enUSInventory],
    ["onboarding", ptBROnboarding, enUSOnboarding],
    [
      "admin (na parte settings)",
      { admin: ptBRSettings.admin },
      { admin: enUSSettings.admin },
    ],
  ];
  for (const [label, pt, en] of pairs) {
    const ptKeys = keyPaths(pt).sort();
    const enKeys = keyPaths(en).sort();
    assert.ok(ptKeys.length > 20, `${label}: parte pt-BR vazia`);
    assert.deepEqual(
      enKeys,
      ptKeys,
      `${label}: chaves divergem entre os idiomas`,
    );
  }
});

test("as rotas que leem as partes as carregam junto com o chunk", () => {
  const index = read("../i18n/index.ts");
  for (const part of ["cash", "customers", "reservations", "menu", "inventory", "onboarding"]) {
    assert.match(
      index,
      new RegExp(`^  "${part}",$`, "m"),
      `${part} fora de LOCALE_PARTS`,
    );
    for (const locale of ["pt-BR", "en-US"]) {
      assert.ok(
        index.includes(
          `${part}: () => import("./locales/parts/${locale}.${part}")`,
        ),
        `loader ${locale}.${part} nao registrado`,
      );
    }
  }
  const dashboard = read("../pages/OperationalDashboard.tsx");
  assert.match(dashboard, /withLocalePart\("onboarding",\s*\(\) =>\s*loadSectionModule<typeof OnboardingChecklistModule>/);
  assert.match(dashboard, /withLocalePart\(\["menu", "inventory"\],\s*\(\) =>\s*loadSectionModule<typeof MenuCenterModule>/);
  assert.match(dashboard, /withLocalePart\("inventory",\s*\(\) =>\s*loadSectionModule<typeof InventoryCenterModule>/);
  assert.match(
    dashboard,
    /withLocalePart\("reservations",\s*\(\) =>\s*loadSectionModule<typeof ReservationsCenterModule>\(\s*"reservations"\s*,?\s*\)/,
  );
  // Type-only namespace aliases preserve lazy loading and avoid the inline
  // import-query syntax that the portable security parser cannot fully read.
  for (const [alias, path] of [
    ["CashCenterModule", "../components/cash/CashCenter"],
    ["CustomersCenterModule", "../components/customers/CustomersCenter"],
    ["SettingsCenterModule", "../components/settings/SettingsCenter"],
    ["ReservationsCenterModule", "../components/reservations/ReservationsCenter"],
  ]) {
    assert.ok(
      dashboard.includes(`import type * as ${alias} from "${path}";`),
      `${alias} must be a type-only namespace import`,
    );
    const escapedPath = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    assert.doesNotMatch(
      dashboard,
      new RegExp(`^import\\s+(?!type\\b)[^;]*?from\\s+"${escapedPath}";`, "m"),
      `${alias} must not introduce an eager runtime import`,
    );
    assert.doesNotMatch(
      dashboard,
      new RegExp(`^import\\s+"${escapedPath}";`, "m"),
    );
  }
  assert.match(
    dashboard,
    /withLocalePart\(\["reports", "cash"\],\s*\(\) =>\s*loadSectionModule<typeof CashCenterModule>\(\s*"cash"\s*,?\s*\)/,
  );
  assert.match(
    dashboard,
    /withLocalePart\("customers",\s*\(\) =>\s*loadSectionModule<typeof CustomersCenterModule>\(\s*"customers"\s*,?\s*\)/,
  );
  // AdminCenter continua atras da fronteira de Configuracoes, que ja carrega
  // a parte `settings` - onde `admin` mora agora.
  const settingsCenter = read("../components/settings/SettingsCenter.tsx");
  assert.match(
    settingsCenter,
    /import \{ AdminCenter \} from "\.\.\/admin\/AdminCenter";/,
  );
  assert.match(
    dashboard,
    /withLocalePart\("settings",\s*\(\) =>\s*loadSectionModule<typeof SettingsCenterModule>\(\s*"settings"\s*,?\s*\)/,
  );
});

test("nenhum t() das partes e chamado fora da fronteira que as carrega", () => {
  // A prova le o codigo, nao o i18next: uma chave `cash.` fora de
  // components/cash/ seria renderizada crua por quem nunca abriu o Caixa.
  // Varredura em Node puro (sem shell: o Semgrep do CI reprova `execSync`).
  const srcDir = fileURLToPath(new URL("../../src", import.meta.url));
  const chave = /["'](cash|customers|admin|reservations)\./;
  const out = readdirSync(srcDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath ?? entry.path, entry.name))
    .filter((file) => chave.test(readFileSync(file, "utf8")))
    .map((file) => `src/${relative(srcDir, file).split(sep).join("/")}`)
    .sort();
  const offenders = out
    .filter(
      (file) => !file.startsWith("src/i18n/") && !file.endsWith(".test.mjs"),
    )
    .filter((file) => !/^src\/components\/(cash|customers|admin|reservations)\//.test(file))
    // prefixo de EVENTO realtime, nao chave de texto
    .filter((file) => file !== "src/realtime/realtime-query-router.ts");
  assert.deepEqual(offenders, [], "chave de parte lida fora da fronteira lazy");
});
