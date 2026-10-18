import assert from "node:assert/strict";
import test from "node:test";
import { createInstance } from "i18next";
import { catalogValue, loadCatalogCore, loadCatalogWithParts } from "./locale-catalog.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks();

const examples = {
  "pt-BR": ["Orçamento diário da IA (centavos)", "Recomendações da ALI"],
  "en-US": ["Daily AI budget (cents)", "ALI recommendations"],
};
const prefix = "commercial.subscription.capabilities";

for (const route of ["settings", "platform"]) {
  test(`${route} supplies new and existing consumption labels on first load in both languages`, async () => {
    for (const [locale, [budget, recommendations]] of Object.entries(examples)) {
      const core = await loadCatalogCore(locale);
      assert.equal(catalogValue(core, prefix), undefined, "unrelated routes do not load consumption labels");
      const catalog = await loadCatalogWithParts(locale, [route]);
      assert.equal(catalogValue(catalog, `${prefix}.aiDailyBudget`), budget);
      assert.equal(catalogValue(catalog, `${prefix}.aiRecommendations`), recommendations);
      assert.equal(catalogValue(catalog, "commercial.subscription.title"),
        locale === "pt-BR" ? "Plano e uso" : "Plan and usage");
      assert.deepEqual(catalogValue(catalog, "commercial.gate"),
        catalogValue(core, "commercial.gate"), "deep registration keeps the shared access gate text");
      assert.ok(Object.keys(catalogValue(catalog, prefix)).length >= 19);
    }
  });
}

test("loading either route first and changing language keeps consumption and shared subscription text", async () => {
  const instance = createInstance();
  await instance.init({ lng: "pt-BR", fallbackLng: false, resources: {} });
  for (const locale of Object.keys(examples)) {
    instance.addResourceBundle(locale, "translation", await loadCatalogCore(locale), true, true);
    for (const route of ["platform", "settings"]) {
      const part = await import(`../i18n/locales/parts/${locale}.${route}.ts`);
      instance.addResourceBundle(locale, "translation", part.default, true, true);
    }
  }
  assert.equal(instance.t(`${prefix}.aiDailyBudget`), examples["pt-BR"][0]);
  assert.equal(instance.t("commercial.subscription.title"), "Plano e uso");
  await instance.changeLanguage("en-US");
  assert.equal(instance.t(`${prefix}.aiDailyBudget`), examples["en-US"][0]);
  assert.equal(instance.t("commercial.subscription.title"), "Plan and usage");
  await instance.changeLanguage("pt-BR");
  assert.equal(instance.t(`${prefix}.aiRecommendations`), examples["pt-BR"][1]);
});
