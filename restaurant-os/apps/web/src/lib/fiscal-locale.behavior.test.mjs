import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * O TEXTO DA NOTA FISCAL CHEGA COM O PROPRIO CHUNK (nota fiscal, passo F1).
 *
 * A parte `fiscal` saiu do registro de partes (`i18n/index.ts`) porque cada
 * parte paga os carregadores no fecho de entrada, e a entrada estava no teto
 * de 165 KiB (`check:web:bundle`). `fiscal-locale.ts` e quem traz o texto:
 * o painel so resolve depois que os dois idiomas estao no catalogo, a falha
 * de rede libera a retentativa, e nenhum pedido se repete.
 */

function fakeI18n({ failFirst = false } = {}) {
  const added = [];
  let failures = failFirst ? 1 : 0;
  return {
    added,
    addResourceBundle(locale, namespace, bundle, deep, overwrite) {
      if (failures > 0) {
        failures -= 1;
        throw new Error("chunk velho");
      }
      added.push({ locale, namespace, bundle, deep, overwrite });
    },
  };
}

function load(i18n) {
  return loadComponent("components/settings/fiscal/fiscal-locale.ts", {
    "../../../i18n": i18n,
  });
}

test("o painel so resolve com o texto fiscal nos dois idiomas, aplicado como o registro aplica", async () => {
  const i18n = fakeI18n();
  const { withFiscalLocale } = load(i18n);
  const panel = { default: () => null };
  const loaded = await withFiscalLocale(async () => {
    // O codigo pode chegar antes do texto: o lazy espera os dois.
    assert.equal(i18n.added.length, 0);
    return panel;
  })();
  assert.equal(loaded, panel);
  assert.deepEqual(
    i18n.added.map(({ locale, namespace, deep, overwrite }) => [
      locale,
      namespace,
      deep,
      overwrite,
    ]),
    [
      ["pt-BR", "translation", true, true],
      ["en-US", "translation", true, true],
    ],
  );
  for (const { bundle } of i18n.added) {
    assert.deepEqual(Object.keys(bundle), ["fiscal"], "so o ramo fiscal entra");
    assert.equal(typeof bundle.fiscal.profile.title, "string");
  }
  assert.notEqual(
    i18n.added[0].bundle.fiscal.profile.title,
    i18n.added[1].bundle.fiscal.profile.title,
    "cada idioma recebe o proprio texto",
  );
});

test("a aba e o painel do produto pedem o texto uma vez so", async () => {
  const i18n = fakeI18n();
  const { ensureFiscalLocale, withFiscalLocale } = load(i18n);
  await Promise.all([
    ensureFiscalLocale(),
    ensureFiscalLocale(),
    withFiscalLocale(async () => ({}))(),
  ]);
  await ensureFiscalLocale();
  assert.equal(i18n.added.length, 2);
});

test("a falha nao fica memorizada: a retentativa do lazy pede de novo", async () => {
  const i18n = fakeI18n({ failFirst: true });
  const { withFiscalLocale } = load(i18n);
  const loader = withFiscalLocale(async () => ({ default: "painel" }));
  await assert.rejects(loader(), /chunk velho/);
  const loaded = await loader();
  assert.equal(loaded.default, "painel");
  assert.deepEqual(
    i18n.added.map(({ locale }) => locale),
    ["pt-BR", "en-US"],
  );
});

test("a entrada do painel nao carrega o texto fiscal; os dois chunks o pedem", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const index = read("../i18n/index.ts");
  assert.equal(
    /^\s*"fiscal",$/m.test(index),
    false,
    "fiscal fora de LOCALE_PARTS",
  );
  assert.equal(index.includes("parts/pt-BR.fiscal"), false);
  assert.equal(index.includes("parts/en-US.fiscal"), false);
  assert.match(
    read("../components/settings/SettingsCenter.tsx"),
    /import\("\.\/sections\/SpecialSettingsTab"\)/,
  );
  assert.match(
    read("../components/settings/sections/SpecialPanels.tsx"),
    /withFiscalLocale\(\(\) =>\s*import\("\.\.\/fiscal\/FiscalPanel"\)/,
  );
  assert.match(
    read("../components/settings/fiscal/product-fiscal-entry.ts"),
    /loadProductFiscalPanel = withFiscalLocale\(/,
  );
});
