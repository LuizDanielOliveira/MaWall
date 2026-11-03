import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  click,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const translate = { useTranslation: () => ({ t: (key) => key }) };

for (const state of [
  "LIGADO",
  "DESLIGADO",
  "NAO_SUPORTADO",
  "SERVIDOR_SEM_CHAVE",
  "PERMISSAO_NEGADA",
  "PERMISSAO_SEM_RESPOSTA",
]) {
  test(`aviso: ${state} usa o estado consultado e a previa nao envia notificacao`, async () => {
    const calls = [];
    const { AlertDeliveryPanel } = loadComponent(
      "components/settings/AlertDeliveryPanel.tsx",
      {
        "react-i18next": translate,
        "../../auth/use-auth": { useAuth: () => ({ token: "fixture" }) },
        "../../lib/alert-push": {
          consultarEstado: async () => {
            calls.push("read");
            return { estado: state, falha: null };
          },
          ligarAviso: async () => {
            calls.push("enable");
            return { estado: "LIGADO", falha: null };
          },
          desligarAviso: async () => {
            calls.push("disable");
            return { estado: "DESLIGADO", falha: null };
          },
        },
      },
    );
    const view = await mount(AlertDeliveryPanel);
    try {
      await waitFor(() => view.element.querySelector(".pws-alert-state"));
      assert.equal(
        view.element.querySelector(".pws-alert-state strong").textContent,
        `settings.personalWorkspace.alerts.states.${state}`,
      );
      const example = view.element.querySelector(".pws-notification");
      assert.ok(
        example.textContent.includes(
          "settings.personalWorkspace.alerts.exampleTitle",
        ),
      );
      assert.equal(example.querySelectorAll("button").length, 0);
      assert.deepEqual(calls, ["read"]);
      const action = view.element.querySelector(".set-alert-delivery button");
      if (["LIGADO", "DESLIGADO", "PERMISSAO_SEM_RESPOSTA"].includes(state)) {
        assert.ok(action);
        await click(action);
        assert.deepEqual(calls, [
          "read",
          state === "LIGADO" ? "disable" : "enable",
        ]);
      } else {
        assert.equal(
          action,
          null,
          "a preview nao oferece acao que a permissao ou servidor recusam",
        );
      }
    } finally {
      await view.unmount();
    }
  });
}

test("aviso: falha na consulta nao se apresenta como desligado confirmado", async () => {
  const { AlertDeliveryPanel } = loadComponent(
    "components/settings/AlertDeliveryPanel.tsx",
    {
      "react-i18next": translate,
      "../../auth/use-auth": { useAuth: () => ({ token: "fixture" }) },
      "../../lib/alert-push": {
        consultarEstado: async () => {
          throw new Error("network");
        },
      },
    },
  );
  const view = await mount(AlertDeliveryPanel);
  try {
    await waitFor(() => view.element.querySelector(".pws-alert-state"));
    assert.equal(
      view.element.querySelector(".pws-alert-state strong").textContent,
      "settings.personalWorkspace.unavailable",
    );
    assert.ok(view.element.querySelector('[role="alert"]'));
  } finally {
    await view.unmount();
  }
});

test("cor: previa segue a escolha, nao grava sozinha e restaura o salvo ao sair", async () => {
  const writes = [];
  const applied = [];
  const { PersonalizationPanel } = loadComponent(
    "components/settings/PersonalizationPanel.tsx",
    {
      "react-i18next": translate,
      "../../lib/api": {
        ApiError: class extends Error {},
        api: {
          branchSettings: async () => ({ accentColor: "#334455" }),
          updateBranchSettings: async (_token, value) => {
            writes.push(value);
            return value;
          },
        },
      },
      "../../design-system/v2/accent-runtime": {
        DEFAULT_ACCENT: "#c63817",
        ACCENT_PRESETS: [{ id: "test", hex: "#123456" }],
        applyAccentColor: (color) => applied.push(color),
        previewAccentColor: (color) => applied.push(color),
        derivePreview: (color) => ({
          brand: color,
          soft: color,
          onBrand: "#ffffff",
          strong: color,
          brandDark: color,
        }),
      },
      "../../ui/components": {
        useToast: () => ({ success() {}, danger() {} }),
      },
    },
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const view = await mount(
    PersonalizationPanel,
    { token: "fixture", canManage: true },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  try {
    await waitFor(() => view.element.querySelector(".pz-swatch"));
    assert.ok(
      view.element
        .querySelector(".pws-preview-caption")
        .textContent.includes("settings.personalWorkspace.saved"),
    );
    assert.equal(view.element.querySelectorAll(".pws-sample-order").length, 2);
    assert.equal(
      view.element.querySelector(".pz-preview").querySelectorAll("button")
        .length,
      0,
      "exemplos nao fingem operacoes acionaveis",
    );
    await click(view.element.querySelector(".pz-swatch"));
    assert.ok(
      view.element
        .querySelector(".pws-preview-caption")
        .textContent.includes("settings.personalWorkspace.draft"),
    );
    assert.equal(
      view.element
        .querySelector(".pz-preview-card")
        .style.getPropertyValue("--pz-brand"),
      "#123456",
    );
    assert.deepEqual(writes, []);
    assert.equal(applied.at(-1), "#123456");
  } finally {
    await view.unmount();
    client.clear();
  }
  assert.equal(applied.at(-1), "#334455");
});

test("cor: consulta falha nao anuncia cor salva nem libera a aplicacao", async () => {
  const { PersonalizationPanel } = loadComponent(
    "components/settings/PersonalizationPanel.tsx",
    {
      "react-i18next": translate,
      "../../lib/api": {
        ApiError: class extends Error {},
        api: {
          branchSettings: async () => {
            throw new Error("offline");
          },
        },
      },
      "../../design-system/v2/accent-runtime": {
        DEFAULT_ACCENT: "#c63817",
        ACCENT_PRESETS: [],
        applyAccentColor() {},
        previewAccentColor() {},
        derivePreview: () => null,
      },
      "../../ui/components": { useToast: () => ({}) },
    },
  );
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  const view = await mount(
    PersonalizationPanel,
    { token: "fixture", canManage: true },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  try {
    await waitFor(() => view.element.querySelector('[role="alert"]'));
    assert.ok(
      view.element.textContent.includes(
        "settings.personalWorkspace.unavailable",
      ),
    );
    assert.equal(view.element.querySelector(".pz-actions"), null);
  } finally {
    await view.unmount();
    client.clear();
  }
});
