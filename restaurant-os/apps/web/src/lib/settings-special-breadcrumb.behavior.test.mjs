import assert from "node:assert/strict";
import test from "node:test";
import {
  React,
  loadComponent,
  mount,
} from "./test-support/component-harness.mjs";

const h = React.createElement;
const { SPECIAL_TASKS } = loadComponent(
  "components/settings/sections/section-model.ts",
);
const canonicalLabels = {
  "personal-security": "settings.personalSecurityTab",
  personalization: "settings.tabs.personalization",
  "alert-delivery": "settings.tabs.alertDelivery",
  "payment-account": "settings.tabs.paymentAccount",
  fiscal: "settings.tabs.fiscal",
  "sinapse-arrival": "settings.tabs.sinapseArrival",
  users: "settings.usersTab",
  subscription: "settings.subscriptionTab",
};

for (const locale of ["pt-BR", "en-US"]) {
  test(`${locale}: every special settings breadcrumb uses the translated navigation label`, async () => {
    const { default: catalog } = loadComponent(
      `i18n/locales/parts/${locale}.settings.ts`,
    );
    const t = (key) =>
      key.split(".").reduce((value, part) => value?.[part], catalog) ?? key;
    let shell;
    const translation = { useTranslation: () => ({ t }) };
    const { KitCrumb } = loadComponent("components/settings/kit/KitNav.tsx", {
      "react-i18next": translation,
      "./kit-context": { useKitShell: () => shell },
    });
    const { default: SpecialSettingsTab } = loadComponent(
      "components/settings/sections/SpecialSettingsTab.tsx",
      {
        "react-i18next": translation,
        "../kit/KitShell": {
          KitShell: ({ def }) => {
            shell = { def };
            return h(KitCrumb);
          },
        },
        "./SpecialBoards": {
          SpecialBoard: () => null,
          SpecialMobileHero: () => null,
          SpecialSummary: () => null,
        },
        "./special-task-components": {
          SPECIAL_TASK_COMPONENTS: Object.fromEntries(
            Object.values(SPECIAL_TASKS)
              .flat()
              .map((task) => [task.id, () => null]),
          ),
        },
      },
    );
    const view = await mount(SpecialSettingsTab, {
      sectionId: "personal-security",
      token: "test-session",
      canManage: false,
    });
    try {
      for (const [sectionId, key] of Object.entries(canonicalLabels)) {
        await view.render({
          sectionId,
          token: "test-session",
          canManage: false,
        });
        const expected = t(key);
        assert.notEqual(expected, key, `${locale}.${key} must exist`);
        assert.equal(shell.def.titleKey, key, sectionId);
        assert.equal(
          view.element.querySelector(".skit-crumb__text strong")?.textContent,
          expected,
          `${locale}.${sectionId}`,
        );
        assert.doesNotMatch(view.element.textContent, /settings\./);
      }
    } finally {
      await view.unmount();
    }
  });
}

test("ordinary settings breadcrumbs preserve the existing route-id label", async () => {
  const { KitCrumb } = loadComponent("components/settings/kit/KitNav.tsx", {
    "react-i18next": {
      useTranslation: () => ({
        t: (key) => (key === "settings.tabs.financial" ? "Financeiro" : key),
      }),
    },
    "./kit-context": { useKitShell: () => ({ def: { id: "financial" } }) },
  });
  const view = await mount(KitCrumb);
  try {
    await view.render({});
    assert.equal(
      view.element.querySelector(".skit-crumb__text strong")?.textContent,
      "Financeiro",
    );
  } finally {
    await view.unmount();
  }
});
