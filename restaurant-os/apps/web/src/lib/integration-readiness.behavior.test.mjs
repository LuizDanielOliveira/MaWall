import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks, staticMarkup } from "./testing/mount-tsx.mjs";

registerTsxHooks({
  stubs: {
    "/auth/permissions.ts":
      "export const usePermissions = () => ({ can: () => true });",
    "/lib/integration-readiness.ts":
      "export const useIntegrationReadiness = () => globalThis.__readinessFixture;",
  },
});

const { createElement } = await import("react");
const { default: i18next } = await import("i18next");
const { initReactI18next } = await import("react-i18next");
const { default: ptBR } =
  await import("../i18n/locales/parts/pt-BR.integrations.ts");
const { default: enUS } =
  await import("../i18n/locales/parts/en-US.integrations.ts");
const { IntegrationReadinessPanel } =
  await import("../components/integrations/IntegrationReadinessPanel.tsx");

await i18next.use(initReactI18next).init({
  lng: "pt-BR",
  fallbackLng: false,
  resources: { "pt-BR": { translation: ptBR }, "en-US": { translation: enUS } },
  interpolation: { escapeValue: false },
});

async function render(items, nextBlocker = null) {
  globalThis.__readinessFixture = {
    items,
    nextBlocker,
    readyCount: items.filter((item) => item.status === "READY").length,
    totalCount: items.length,
    isLoading: false,
    isError: false,
  };
  return staticMarkup(
    createElement(IntegrationReadinessPanel, { token: "test-token" }),
  );
}

for (const [locale, catalog] of [
  ["pt-BR", ptBR],
  ["en-US", enUS],
]) {
  test(`${locale}: approved trial and pending application retain distinct copy in rendered rows and next blocker`, async () => {
    await i18next.changeLanguage(locale);
    const approved = {
      key: "homologation_order",
      status: "READY",
      detailCode: "approved",
      title: "fallback title",
      detail: "WRONG_GENERIC_DETAIL",
      owner: "MERCHANT",
    };
    const pending = {
      key: "ifood_application_review",
      status: "BLOCKED",
      detailCode: "pending",
      title: "fallback title",
      detail: "WRONG_GENERIC_DETAIL",
      owner: "MERCHANT",
    };
    const html = await render([approved, pending], pending);
    const copy = catalog.integrations.center.readiness.items;
    assert.ok(
      html.includes(
        await staticMarkup(copy.homologation_order.details.approved),
      ),
    );
    // Pending detail appears both in the next action and the complete checklist.
    assert.equal(
      html.split(
        await staticMarkup(copy.ifood_application_review.details.pending),
      ).length - 1,
      2,
    );
    assert.ok(
      !html.includes(
        await staticMarkup(copy.homologation_order.details.unknown),
      ),
    );
    assert.ok(!html.includes("WRONG_GENERIC_DETAIL"));
    assert.ok(html.includes("integration-readiness-item is-ready"));
    assert.ok(html.includes("integration-readiness-next is-blocked"));
  });

  test(`${locale}: missing evidence renders unknown; a newer detail code keeps the server explanation`, async () => {
    await i18next.changeLanguage(locale);
    const unknown = {
      key: "homologation_order",
      status: "UNKNOWN",
      detailCode: "unknown",
      title: "fallback title",
      detail: "WRONG_GENERIC_DETAIL",
      owner: "MERCHANT",
    };
    const html = await render([unknown], unknown);
    const copy = catalog.integrations.center.readiness.items.homologation_order;
    assert.ok(html.includes(await staticMarkup(copy.details.unknown)));
    assert.ok(!html.includes(await staticMarkup(copy.details.approved)));
    assert.ok(!html.includes("integration-readiness-item is-ready"));
    const newer = {
      ...unknown,
      detailCode: "future-state",
      detail: "Server explains the newer state.",
    };
    const fallback = await render([newer], newer);
    assert.equal(fallback.split(newer.detail).length - 1, 2);
  });
}
