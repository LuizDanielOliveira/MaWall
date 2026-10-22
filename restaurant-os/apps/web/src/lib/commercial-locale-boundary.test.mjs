import assert from "node:assert/strict";
import test from "node:test";
import { createInstance } from "i18next";
import { catalogValue, loadCatalogCore, loadCatalogWithParts } from "./locale-catalog.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";
import { loadComponent, mount } from "./test-support/component-harness.mjs";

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

for (const route of ["settings", "platform"]) {
  for (const locale of Object.keys(examples)) {
    test(`${route} renders shared usage states on a fresh ${locale} locale without loading another route`, async () => {
      const instance = createInstance();
      await instance.init({
        lng: locale,
        fallbackLng: false,
        resources: { [locale]: { translation: await loadCatalogWithParts(locale, [route]) } },
      });
      const { UsageMeter } = loadComponent("components/commercial/SubscriptionPanel.tsx", {
        "react-i18next": { useTranslation: () => ({ t: instance.t.bind(instance) }) },
        "../../lib/api": { api: {} },
        "./SubscriptionSelfService": { SubscriptionSelfService: () => null },
        "../../ui/formatters": { formatNumber: String },
      });
      const cases = [
        { capability: "impact.analytics", enabled: true, limit: null, expected: locale === "pt-BR" ? "Incluído no plano" : "Included in your plan" },
        { capability: "feature.delivery", enabled: false, limit: null, expected: locale === "pt-BR" ? "Fora do plano" : "Not included" },
        { capability: "ai.requests.monthly", enabled: true, limit: null, expected: locale === "pt-BR" ? "7 em uso" : "7 in use" },
        { capability: "ai.cost.daily.cents", enabled: true, limit: 100, expected: locale === "pt-BR" ? "7 centavos / 100 centavos" : "7 cents / 100 cents" },
      ];
      for (const { expected, ...entitlement } of cases) {
        const screen = await mount(UsageMeter, { entitlement, consumed: 5, reserved: 2 });
        try {
          assert.equal(screen.element.querySelector("article > strong").textContent, expected);
          assert.doesNotMatch(screen.element.textContent, /(?:settings\.businessWorkspace|commercial\.subscription)\./);
        } finally {
          await screen.unmount();
        }
      }
    });
  }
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
