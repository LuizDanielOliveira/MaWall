import { createRequire } from "node:module";
import {
  React,
  act,
  flush,
  loadComponent,
  mount,
  waitFor,
} from "./component-harness.mjs";

/*
 * MONTAGEM DO MODAL "NOVO PEDIDO" COM REACT DE VERDADE (08/11/2026).
 *
 * Dubla so as fronteiras: a rede (`lib/api` e o `apiFetch` do cliente
 * proprio), o portal da secao, a sessao, as configuracoes da filial, o texto
 * e o voo do item (o jsdom nao anima). O controle, as regras, a persistencia
 * dos rascunhos e a maquina da chave de idempotencia sao os de producao.
 *
 * O jsdom nao mede caixa: aqui toda caixa tem 640 x 420 (a grade fica com 3
 * colunas e 4 linhas, 12 ladrilhos por pagina) e o ResizeObserver mede uma vez.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

Object.defineProperty(window.HTMLElement.prototype, "clientWidth", {
  configurable: true,
  get() {
    return 640;
  },
});
Object.defineProperty(window.HTMLElement.prototype, "clientHeight", {
  configurable: true,
  get() {
    return 420;
  },
});
globalThis.ResizeObserver ??= class {
  observe() {}
  disconnect() {}
};
globalThis.innerWidth = 1366;
window.innerWidth = 1366;

export const OWNER = { tenantId: "t1", branchId: "b1", userId: "u1" };

export const translate = (key, values) => {
  if (!values) return key;
  const parts = Object.entries(values)
    .filter(([name]) => name !== "defaultValue")
    .map(([, value]) => String(value));
  return parts.length ? `${key} ${parts.join(" ")}` : key;
};

const category = { id: "lanches", name: "Lanches", sortOrder: 1, isActive: true, brands: [] };
const drinks = { id: "bebidas", name: "Bebidas", sortOrder: 2, isActive: true, brands: [] };
export const product = (id, name, priceCents, extra = {}) => ({
  id,
  name,
  priceCents,
  isActive: true,
  isAvailable: true,
  sortOrder: 0,
  categoryId: (extra.category ?? category).id,
  category: extra.category ?? category,
  kitchenStationId: "k",
  kitchenStation: { id: "k", isActive: true },
  modifierGroups: [],
  ...extra,
});

export const PONTO = {
  id: "ponto",
  name: "Ponto da carne",
  isActive: true,
  isRequired: true,
  minSelected: 1,
  maxSelected: 1,
  pricingMode: "ADDITIVE",
  modifiers: [
    { id: "mal", name: "Mal passado", priceCents: 0, isActive: true },
    { id: "aoponto", name: "Ao ponto", priceCents: 0, isActive: true },
  ],
};

export const CATALOG = [
  product("smash", "Smash Duplo", 3890, { modifierGroups: [{ modifierGroup: PONTO }] }),
  product("trufada", "Batata Trufada", 2890),
  product("coca", "Coca-Cola Lata", 800, { category: drinks }),
];

export function setupNovoPedido(options = {}) {
  const calls = { direct: [], payments: [], confirms: [] };
  const queue = [...(options.directResults ?? [])];
  const payQueue = [...(options.paymentResults ?? [])];
  const outcomes = [];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  const apiFetch = async (path, init = {}) => {
    if (path === "/orders/direct") {
      calls.direct.push({ body: structuredClone(init.body), key: init.idempotencyKey });
      const next = queue.shift() ?? { ok: true };
      if (next.error) throw next.error;
      return {
        order: {
          id: "order-1",
          code: "#B-4F21A",
          bill: next.bill === undefined ? null : next.bill,
        },
      };
    }
    if (path === "/orders/intake-context") {
      if (options.intake) return options.intake;
      const error = new Error("not found");
      error.status = 404;
      throw error;
    }
    if (path === "/orders/customer-suggestions") return [];
    throw new Error(`rota inesperada ${path}`);
  };
  const api = {
    products: async () => options.products ?? CATALOG,
    product: async (_token, id) => (options.products ?? CATALOG).find((item) => item.id === id),
    cashRegisterCurrent: async () => options.cashRegister ?? { cashRegister: { status: "OPEN" } },
    registerBillPayment: async (_token, billId, body) => {
      calls.payments.push({ billId, body: structuredClone(body) });
      const next = payQueue.shift() ?? { ok: true };
      if (next.error) throw next.error;
      return { bill: { id: billId, status: "PAID" }, idempotencyKey: `pay-${calls.payments.length}` };
    },
    confirmBillPaymentIntent: async (billId, body, key) => {
      calls.confirms.push({ billId, body: structuredClone(body), key });
    },
  };
  class ApiError extends Error {}
  const module = loadComponent("features/novo-pedido/NovoPedidoModal.tsx", {
    "../../lib/api": { api, apiFetch, ApiError },
    "../../lib/section-portals": { useSectionPortalTarget: () => document.body },
    "../../i18n": { default: { t: (key) => key, language: "pt-BR" } },
    "react-i18next": { useTranslation: () => ({ t: translate, i18n: { language: "pt-BR" } }) },
    "../../ui/formatters": {
      formatCurrency: (cents) => `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`,
      formatTime: () => "18:00",
      getActiveFormatting: () => ({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" }),
    },
    "../../ui/fly-to": { flyTo() {} },
    "../../auth/use-auth": {
      useAuth: () => ({
        token: "tok",
        user: {
          id: "u1",
          tenantId: "t1",
          branchId: "b1",
          permissions: options.permissions ?? ["cash_register.view"],
        },
      }),
    },
    "../../app/use-branch-settings-context": {
      useBranchSettingsContext: () => ({
        settings: {
          allowOverpayment: options.allowOverpayment ?? false,
          publicOrderMaxChangeCents: 10_000,
          requireOpenCashRegisterForPayments: false,
          allowNewOrdersAfterBillRequested: false,
        },
      }),
    },
  });
  const abilities = {
    open: true,
    delivery: options.delivery ?? false,
    deliveryMap: false,
    table: false,
    tableOpen: false,
    tableReopen: false,
    receive: options.receive ?? true,
    outOfRange: false,
    customerSuggest: false,
  };
  const store = loadComponent("features/novo-pedido/model/draft-store.ts");
  async function open(props = {}) {
    const view = await mount(
      module.default,
      {
        token: "tok",
        owner: OWNER,
        abilities,
        onClose: (outcome) => outcomes.push(outcome),
        ...props,
      },
      (child) => React.createElement(QueryClientProvider, { client }, child),
    );
    await waitFor(() => document.querySelector(".np-tile"), "o cardapio nao chegou");
    return view;
  }
  return { open, calls, outcomes, store, client };
}

export const $ = (selector) => document.querySelector(selector);
export const $$ = (selector) => [...document.querySelectorAll(selector)];

export function tile(name) {
  return $$(".np-tile").find((element) => element.getAttribute("title") === name);
}

export function button(text, root = document) {
  return [...root.querySelectorAll("button")].find((element) => element.textContent.includes(text));
}

export async function key(target, init) {
  await act(async () => {
    target.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  });
  await flush();
}

export async function settle(ms = 30) {
  await act(async () => {
    await new Promise((done) => setTimeout(done, ms));
  });
  await flush();
}

export function clearHeld() {
  for (const name of Object.keys(window.localStorage)) {
    if (name.startsWith("mawall:novo-pedido") || name.startsWith("restaurant-os:novo-pedido")) {
      window.localStorage.removeItem(name);
    }
  }
}
