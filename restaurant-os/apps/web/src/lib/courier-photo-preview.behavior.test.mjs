import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  input,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";

/*
 * A PREVIA DA FOTO NO CADASTRO DO ENTREGADOR NAO CONTA AO HOST ONDE FOI
 * PEDIDA — montada (auditoria de testes, item 12, fase 2, continuacao).
 *
 * `a-foto-nao-apaga-a-pessoa.contract` procurava `referrerPolicy` dentro do
 * `<img>` do texto do `CourierOperationsModal`. Aqui o modal real abre na aba
 * da equipe, o gerente cola o link e a previa pede a imagem com
 * `referrerpolicy="no-referrer"`; link que nao e https nao vira pedido, e
 * imagem que nao carrega cai no icone de foto quebrada ate o link mudar. A
 * ficha da doca e `o-cartao-e-a-ficha.behavior`.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");
const h = React.createElement;
const translate = (key) => key;
const formatters = loadComponent("ui/formatters.ts", {
  "../i18n": { __esModule: true, default: { t: translate, language: "pt-BR" } },
});
formatters.configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const { CourierOperationsModal } = loadComponent(
  "components/delivery/CourierOperationsModal.tsx",
  {
    "../../lib/section-portals": {
      useSectionPortalTarget: () => document.body,
    },
    "../../lib/operator-error": {
      operatorErrorMessage: (_error, _t, fallback) => fallback,
    },
    "../../realtime/delivery-query-invalidation": {
      invalidateDeliveryQueries: async () => undefined,
    },
    "react-i18next": {
      useTranslation: () => ({ t: translate, i18n: { language: "pt-BR" } }),
    },
    "../../lib/api": {
      api: {
        deliveryCouriers: async () => [],
        cashRegisters: async () => ({ data: [], items: [], total: 0 }),
        deliveryCourierSummary: async () => ({ couriers: [], totals: {} }),
      },
    },
    "../../lib/retryable-lazy": { retryableLazyComponent: () => () => null },
    "./CourierLinkActions": { CourierLinkCard: () => null },
    "./courier-link": {
      useCourierLinkSender: () => ({ send() {}, pending: false, issued: null }),
    },
    "../../ui/press-origin": { applyPressOrigin: () => undefined },
    "../../ui/formatters": formatters,
  },
);

window.matchMedia ??= () => ({
  matches: false,
  addEventListener() {},
  removeEventListener() {},
});

test("a previa pede a foto sem contar de onde, so para https, e cai no icone quando o link morre", async (t) => {
  const previousStyle = Object.getOwnPropertyDescriptor(
    globalThis,
    "getComputedStyle",
  );
  Object.defineProperty(globalThis, "getComputedStyle", {
    configurable: true,
    value: window.getComputedStyle.bind(window),
  });
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(
    CourierOperationsModal,
    {
      token: "tok",
      canManage: true,
      canViewCashRegisters: false,
      onClose() {},
    },
    (child) => h(QueryClientProvider, { client }, child),
  );
  t.after(async () => {
    await view.unmount();
    client.clear();
    if (previousStyle)
      Object.defineProperty(globalThis, "getComputedStyle", previousStyle);
    else delete globalThis.getComputedStyle;
  });
  const field = () =>
    document.querySelector('.rd-photo-field input[type="url"]');
  const preview = () => document.querySelector(".rd-photo-preview img");
  await waitFor(() => field(), "o campo do link da foto aparece no cadastro");
  assert.ok(preview() == null, "sem link, nada e pedido");

  await input(field(), "http://fotos.example/ana.jpg");
  assert.ok(preview() == null, "link sem https nao vira pedido");

  await input(field(), "https://fotos.example/ana.jpg");
  const img = preview();
  assert.ok(img, "a previa nao apareceu");
  assert.equal(img.getAttribute("src"), "https://fotos.example/ana.jpg");
  assert.equal(img.getAttribute("referrerpolicy"), "no-referrer");

  await act(async () => {
    img.dispatchEvent(new window.Event("error"));
  });
  assert.ok(preview() == null, "a imagem morta continua no lugar do icone");
  await input(field(), "https://fotos.example/ana-2.jpg");
  assert.equal(
    preview()?.getAttribute("referrerpolicy"),
    "no-referrer",
    "link novo tenta de novo",
  );
});
