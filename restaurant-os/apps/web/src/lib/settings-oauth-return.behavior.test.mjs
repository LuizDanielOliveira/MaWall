import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  deferred,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const noop = () => {};
window.HTMLElement.prototype.scrollIntoView = noop;

for (const mobile of [false, true]) {
  test(`${mobile ? "mobile" : "desktop"}: OAuth opens the real account panel, verifies status, clears the URL and does not replay after navigation`, async () => {
    window.matchMedia = (media) => ({
      media,
      matches: media === "(max-width: 767px)" && mobile,
      addEventListener: noop,
      removeEventListener: noop,
    });
    window.history.replaceState(
      {},
      "",
      "/app/settings?mercadopago=vinculado&keep=1",
    );
    const pending = deferred();
    let reads = 0,
      serverLinked = false;
    const api = {
      paymentAccount: {
        mercadoPagoStatus: () => {
          reads++;
          return pending.promise.then((status) => ({
            ...status,
            linked: serverLinked,
          }));
        },
      },
    };
    const t = (key) => key;
    const { default: SpecialSettingsTab } = loadComponent(
      "components/settings/sections/SpecialSettingsTab.tsx",
      {
        "react-i18next": { useTranslation: () => ({ t }) },
        "../../../i18n": {
          __esModule: true,
          default: { t },
          withLocalePart: (_part, loader) => loader,
        },
        "../../../lib/api": { api },
        "../../../ui/formatters": { formatDateTime: (value) => value },
        "./SpecialHelp": { SpecialHelp: () => null },
        "../PersonalizationPanel": { PersonalizationPanel: () => null },
        "../../errors/SafeErrorBoundary": {
          SafeErrorBoundary: ({ children }) => children,
        },
      },
    );
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: Infinity },
        mutations: { retry: false },
      },
    });
    const props = {
      sectionId: "payment-account",
      token: "fixture",
      canManage: false,
    };
    const view = await mount(SpecialSettingsTab, props, (child) =>
      React.createElement(QueryClientProvider, { client }, child),
    );
    try {
      await waitFor(() => view.element.querySelector(".pac__loading"));
      assert.equal(
        view.element.querySelector(".skit-shell")?.dataset.panelOpen,
        "true",
      );
      assert.equal(
        view.element.querySelector(".pac__callback--ok"),
        null,
        "URL cannot prove a linked account",
      );
      assert.ok(reads > 0, "the existing authenticated status query runs");
      assert.equal(
        new URLSearchParams(window.location.search).has("mercadopago"),
        false,
      );
      assert.equal(
        new URLSearchParams(window.location.search).get("keep"),
        "1",
      );
      await act(async () =>
        pending.resolve({
          configured: true,
          linked: true,
          cardReady: true,
          state: "ACTIVE",
          environment: "production",
          accountRef: "fixture-account",
          authorizedAt: null,
          expiresAt: null,
          renewalDueInDays: null,
          storefront: { pixMode: "offered", cardOffered: true },
        }),
      );
      await waitFor(() => view.element.querySelector(".pac__callback"));
      assert.match(
        view.element.querySelector(".pac__callback").textContent,
        /linkedUnverified/,
      );
      assert.equal(view.element.querySelector(".pac__callback--ok"), null);
      serverLinked = true;
      await act(async () => {
        await client.invalidateQueries({
          queryKey: ["payment-account", "mercadopago"],
        });
      });
      await waitFor(() => view.element.querySelector(".pac__callback--ok"));
      assert.equal(
        view.element.querySelector(".pac__callback--ok").textContent,
        "settings.paymentAccount.callback.linked",
      );
      await view.render({ ...props, sectionId: "personalization" });
      assert.equal(view.element.querySelector(".pac"), null);
      await view.render(props);
      await waitFor(() => view.element.querySelector(".pac"));
      assert.equal(
        view.element.querySelector(".pac__callback"),
        null,
        "returning opens the page editor without replaying the consumed callback",
      );
      assert.equal(
        view.element.querySelector(".skit-shell")?.dataset.panelOpen,
        "true",
      );
    } finally {
      await view.unmount();
      client.clear();
      window.history.replaceState({}, "", "/");
    }
  });
}
