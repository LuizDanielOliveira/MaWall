import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { initPtBrI18n, registerTsxHooks } from "./testing/mount-tsx.mjs";

registerTsxHooks({
  stubs: {
    "/lib/api.ts": `
      export class ApiError extends Error {}
      export const calls = [];
      export let account = {};
      export function setAccount(value) { account = value; calls.length = 0; }
      export const api = {
        mfaStatus: async () => ({ enabled: true }),
        paymentAccount: {
          mercadoPagoStatus: async () => account,
          linkMercadoPago: async (...args) => { calls.push(args); throw new Error('stop before navigation'); },
        },
      };
    `,
    "/lib/operator-error.ts": `
      export function serverErrorCode() { return null; }
      export function operatorErrorMessage(_error, _t, fallback) { return fallback; }
    `,
  },
});
const React = await import("react");
const { QueryClient, QueryClientProvider } = await import("@tanstack/react-query");
const { PaymentAccountPanel } = await import("../components/settings/PaymentAccountPanel.tsx");
const { calls, setAccount } = await import("./api.ts");
const i18n = await initPtBrI18n();
const { default: settingsLocale } = await import("../i18n/locales/parts/pt-BR.settings.ts");
i18n.addResourceBundle("pt-BR", "translation", settingsLocale, true, true);

async function mount(t, { environment = "production", canManage = true } = {}) {
  const dom = new JSDOM('<div id="root"></div>', { url: "https://mawall.test/app/settings", pretendToBeVisual: true });
  dom.window.HTMLElement.prototype.scrollIntoView = function () {};
  const globals = {
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true,
  };
  const originals = new Map(Object.keys(globals).map((key) => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  setAccount({ configured: true, linked: true, state: "ACTIVE", environment,
    accountRef: "test-account", displayName: "Test seller", cardReady: true,
    authorizedAt: null, revokedAt: null, renewalDueInDays: null, storefront: { pixMode: "offered", cardOffered: true } });
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(dom.window.document.getElementById("root"));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  t.after(async () => {
    await React.act(async () => root.unmount());
    client.clear(); dom.window.close();
    for (const [key, value] of originals) {
      if (value) Object.defineProperty(globalThis, key, value);
      else delete globalThis[key];
    }
  });
  await React.act(async () => root.render(React.createElement(QueryClientProvider, { client },
    React.createElement(PaymentAccountPanel, { token: "fixture-token", canManage }))));
  const flush = () => React.act(async () => new Promise((done) => setTimeout(done, 20)));
  await flush();
  const button = (text) => [...dom.window.document.querySelectorAll("button")].find((el) => el.textContent.includes(text));
  const click = async (text) => {
    const target = button(text); assert.ok(target, text);
    await React.act(async () => target.click()); await flush();
  };
  return { dom, document: dom.window.document, click, flush };
}

test("selecionar teste não altera vínculo; autorização envia sandbox só após confirmação", async (t) => {
  const { dom, document, click, flush } = await mount(t);
  const select = document.querySelector("select");
  assert.equal(select.value, "production");
  await React.act(async () => {
    select.value = "sandbox";
    select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
  });
  await flush();
  assert.deepEqual(calls, []);
  assert.match(document.querySelector(".pac__badge").textContent, /Recebendo/);
  assert.match(document.body.textContent, /Use contas e cartões de teste/);
  await click("Trocar a conta que recebe");
  assert.deepEqual(calls, []);
  assert.match(document.querySelector('[role="alertdialog"]').textContent, /Teste — sem dinheiro real/);
  await click("Continuar e escolher outra conta");
  assert.deepEqual(calls, [["fixture-token", "sandbox"]]);
});

test("produção continua padrão e envia intenção de vendas reais", async (t) => {
  const { document, click } = await mount(t);
  assert.equal(document.querySelector("select").value, "production");
  await click("Trocar a conta que recebe");
  assert.match(document.querySelector('[role="alertdialog"]').textContent, /Produção — vendas reais/);
  await click("Continuar e escolher outra conta");
  assert.deepEqual(calls, [["fixture-token", "production"]]);
});

test("conta sandbox permanece selecionada ao refazer vínculo e não aparece como recebimento real", async (t) => {
  const { document } = await mount(t, { environment: "sandbox" });
  assert.equal(document.querySelector("select").value, "sandbox");
  assert.equal(document.querySelector(".pac__badge").textContent, "Modo de teste");
});

test("operador sem permissão não recebe escolha nem ação de vínculo", async (t) => {
  const { document } = await mount(t, { canManage: false });
  assert.equal(document.querySelector("select"), null);
  assert.deepEqual(calls, []);
});
