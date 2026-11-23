import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import {
  React,
  act,
  click,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const t = (key) => key;
const i18n = { __esModule: true, default: { t, language: "pt-BR" } };
const formatting = loadComponent("ui/formatters.ts", { "../i18n": i18n });
formatting.configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const user = (branchId = "A") => ({
  id: "operator",
  tenantId: "network",
  branchId,
  roles: ["owner"],
  permissions: ["product.view", "product.manage"],
});

async function fixture() {
  const core = loadComponent("lib/authorization-session.ts");
  const AuthContext = React.createContext(null);
  let actor = user();
  let version = 1;
  core.advanceAuthenticationTransition(actor);
  const reads = {
    products: async () => [],
    categories: async () => [],
    kitchenStations: async () => [],
    modifierGroups: async () => [],
  };
  const { MenuCenter } = loadComponent("components/menu/MenuCenter.tsx", {
    "react-i18next": {
      useTranslation: () => ({ t, i18n: { language: "pt-BR" } }),
    },
    "../../i18n": i18n,
    "../i18n": i18n,
    "../../ui/formatters": formatting,
    "../../lib/api": { api: reads },
    "../../lib/authorization-session": core,
    "../../auth/use-auth": { AuthContext },
    "../remote-data/RemoteDataGroup": {
      RemoteDataGroup: ({ children }) => children,
    },
    "../../lib/image-probe": { useImageProbe: () => ({ status: "idle" }) },
  });
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const props = {
    token: "cookie",
    canView: true,
    canManage: true,
    canViewInventory: false,
    canManageInventory: false,
    realtimeActive: true,
  };
  const app = await mount(MenuCenter, props, (child) =>
    React.createElement(
      QueryClientProvider,
      { client },
      React.createElement(
        AuthContext.Provider,
        {
          value: {
            user: actor,
            sessionVersion: version,
            authorizationIdentity: version,
          },
        },
        child,
      ),
    ),
  );
  await waitFor(() => app.element.querySelector(".mw-tabs"));
  return {
    ...app,
    core,
    async replaceActor(branchId) {
      actor = user(branchId);
      version += 1;
      core.advanceAuthenticationTransition(actor);
      await app.render(props);
    },
    async unmount() {
      await app.unmount();
      client.clear();
    },
  };
}
// Abas: 0 Produtos, 1 Sabores, 2 Modificadores, 3 Producao.
const tab = (app, index) =>
  app.element.querySelectorAll(".mw-tabs button")[index];
const primary = (app) =>
  app.element.querySelector(".mw-head__actions .is-primary");

test("menu workspace and view tabs share keyboard selection and panel associations", async () => {
  const app = await fixture();
  const press = async (element, key) => {
    element.focus();
    await act(async () => element.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
  };
  try {
    await press(tab(app, 0), "ArrowRight");
    assert.equal(document.activeElement, tab(app, 1));
    assert.equal(tab(app, 1).getAttribute("aria-selected"), "true");
    assert.equal(document.getElementById(tab(app, 1).getAttribute("aria-controls")).getAttribute("aria-labelledby"), tab(app, 1).id);
    await press(tab(app, 1), "Home");
    const modes = app.element.querySelectorAll(".mw-health__modes button");
    await press(modes[0], "ArrowRight");
    assert.equal(document.activeElement, modes[1]);
    assert.equal(modes[1].tabIndex, 0);
    assert.equal(modes[0].tabIndex, -1);
    assert.equal(document.getElementById(modes[1].getAttribute("aria-controls")).getAttribute("aria-labelledby"), modes[1].id);
    assert.ok(app.element.querySelector(".mw-now"));
  } finally { await app.unmount(); }
});

test("the real menu primary group action opens exactly one editor and is not replayed on tab remount", async () => {
  const app = await fixture();
  try {
    await click(tab(app, 2));
    await click(primary(app));
    assert.equal(
      app.element.querySelectorAll(".modifier-form-panel").length,
      1,
    );
    await input(
      app.element.querySelector(".modifier-form-panel input"),
      "Draft in this editor",
    );
    await click(primary(app));
    assert.equal(
      app.element.querySelectorAll(".modifier-form-panel").length,
      1,
    );
    assert.equal(
      app.element.querySelector(".modifier-form-panel input").value,
      "Draft in this editor",
    );
    await click(tab(app, 0));
    await click(tab(app, 2));
    assert.equal(app.element.querySelector(".modifier-form-panel"), null);
    await click(primary(app));
    assert.equal(
      app.element.querySelector(".modifier-form-panel input").value,
      "",
    );
  } finally {
    await app.unmount();
  }
});

test("the station primary action focuses its existing single form and never queues creation across tabs", async () => {
  const previousScroll = window.HTMLElement.prototype.scrollIntoView;
  window.HTMLElement.prototype.scrollIntoView = () => {};
  const app = await fixture();
  try {
    await click(tab(app, 3));
    const name = app.element.querySelector(".stations-form input");
    assert.ok(name);
    await click(primary(app));
    assert.equal(document.activeElement, name);
    assert.equal(app.element.querySelectorAll(".stations-form").length, 1);
    await input(name, "Draft station");
    await click(primary(app));
    assert.equal(name.value, "Draft station");
    await click(tab(app, 0));
    await click(tab(app, 3));
    assert.equal(app.element.querySelector(".stations-form input").value, "");
    assert.notEqual(
      document.activeElement,
      app.element.querySelector(".stations-form input"),
    );
  } finally {
    await app.unmount();
    window.HTMLElement.prototype.scrollIntoView = previousScroll;
  }
});

test("real catalog identity replacement drops the group action and its draft rather than reopening it for another actor", async () => {
  const app = await fixture();
  try {
    await click(tab(app, 2));
    await click(primary(app));
    await input(
      app.element.querySelector(".modifier-form-panel input"),
      "Actor A draft",
    );
    await app.replaceActor("B");
    await waitFor(() => app.element.querySelector(".mw-tabs"));
    assert.equal(app.element.querySelector(".modifier-form-panel"), null);
    await click(tab(app, 2));
    assert.equal(app.element.querySelector(".modifier-form-panel"), null);
    await click(primary(app));
    assert.equal(
      app.element.querySelector(".modifier-form-panel input").value,
      "",
    );
  } finally {
    await app.unmount();
  }
});

test("cookie transition blocks a queued click on the old create action before React removes the workspace", async () => {
  const app = await fixture();
  try {
    await click(tab(app, 2));
    const oldButton = primary(app);
    await act(async () => {
      app.core.advanceAuthenticationTransition();
      oldButton.dispatchEvent(
        new window.MouseEvent("click", { bubbles: true }),
      );
    });
    assert.equal(app.element.querySelector(".modifier-form-panel"), null);
    assert.equal(app.element.querySelector(".mw"), null);
  } finally {
    await app.unmount();
  }
});
