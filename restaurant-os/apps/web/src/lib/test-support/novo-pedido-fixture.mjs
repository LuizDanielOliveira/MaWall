import assert from "node:assert/strict";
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
// A largura da janela do teste: 1366 (o desenho novo, >= 1280 px) por
// padrao; `NOVO_PEDIDO_LARGURA=1024` roda a mesma suite no modo largo abaixo
// de 1280, onde o modal e a producao de 11/11/2026 (a expectativa da main).
export const LARGURA = Number(process.env.NOVO_PEDIDO_LARGURA || 1366);
/** O desenho novo (Comanda viva) vale nesta largura. */
export const DESENHO_NOVO = LARGURA >= 1280;
globalThis.innerWidth = LARGURA;
window.innerWidth = LARGURA;

export const OWNER = { tenantId: "t1", branchId: "b1", userId: "u1" };

export const translate = (key, values) => {
  if (!values) return key;
  const parts = Object.entries(values)
    .filter(([name]) => name !== "defaultValue")
    .map(([, value]) => String(value));
  return parts.length ? `${key} ${parts.join(" ")}` : key;
};

// O parser de dinheiro da casa (money-core), de verdade, numa loja pt-BR/BRL:
// o "Outro" do dinheiro le como o Vender (critico A1).
const realFormatting = loadComponent("ui/formatters.ts", {
  "../i18n": { __esModule: true, default: { t: (key) => key } },
});
realFormatting.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });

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

/**
 * Modais ainda montados: o batimento do rascunho (a cada 10 s) seguraria o
 * processo de teste vivo se um caso falhar antes do `unmount`.
 */
const mounted = new Set();
export async function unmountAll() {
  for (const view of [...mounted]) await view.unmount();
}

export function setupNovoPedido(options = {}) {
  const calls = { direct: [], payments: [], confirms: [], delivery: [], quotes: [], searches: [], pins: [], bills: [], approvals: [], stepUps: [] };
  const deliveryQueue = [...(options.deliveryResults ?? [])];
  const queue = [...(options.directResults ?? [])];
  const payQueue = [...(options.paymentResults ?? [])];
  // A conta relida depois de um recebimento incerto (A2): cada leitura tira
  // a proxima da fila (`{ error }` = a leitura tambem falha).
  const billQueue = [...(options.billReads ?? [])];
  const outcomes = [];
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false } },
  });
  const apiFetch = async (path, init = {}) => {
    // Mesa (W4): o salao de mentira do teste responde as rotas da mesa.
    // `GET /orders/:id` (o rascunho de pedido de uma sessao que fechou) tambem;
    // as rotas fixas do modal (`direct`, `intake-context`, sugestoes) nao.
    if (options.tableServer && /^\/(table-sessions\/open|table-sessions\/[^/]+\/bill|bills\/session\/[^/]+|orders|orders\/(?!direct$|intake-context$|customer-suggestions)[^/]+|orders\/[^/]+\/(items|send)|bills\/[^/]+\/(?:resume|service|discount)|orders\/session\/.+)$/.test(path)) {
      return options.tableServer(path, init);
    }
    if (path === "/orders/direct") {
      calls.direct.push({ body: structuredClone(init.body), key: init.idempotencyKey });
      const next = queue.shift() ?? { ok: true };
      // `wait`: a resposta so chega quando a promessa resolve.
      if (next.wait) await next.wait;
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
      calls.intake = (calls.intake ?? 0) + 1;
      // `intake` pode ser uma funcao: responde (ou falha) na hora da chamada.
      const intake = typeof options.intake === "function" ? await options.intake(calls.intake) : options.intake;
      if (intake) return intake;
      const error = new Error("not found");
      error.status = 404;
      throw error;
    }
    // Ajustes: quem aprova e o gerente confirmar com o codigo do app (contrato 1, 7.2).
    if (path.startsWith("/auth/step-up/approvers")) {
      if (options.approvers === "down") throw Object.assign(new Error("fora"), { status: 503 });
      // `approvers` pode ser uma funcao da acao (quem aprova a taxa nao e quem aprova o desconto).
      if (typeof options.approvers === "function") return options.approvers(new URLSearchParams(path.split("?")[1] ?? "").get("action"));
      return options.approvers ?? [{ id: "g1", name: "Marcos", role: "Gerente" }];
    }
    if (path === "/auth/step-up/approve") {
      calls.approvals.push(structuredClone(init.body));
      if (options.approve) return options.approve(init.body, calls.approvals.length);
      if (init.body.code !== "482913") {
        throw Object.assign(new Error("Codigo invalido"), { status: 401, payload: { code: "MFA_FACTOR_INVALID" } });
      }
      return {
        approvalToken: `tk-${calls.approvals.length}`,
        action: init.body.action,
        maxAmountCents: init.body.amountCents,
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
        approver: { id: init.body.approverUserId, name: "Marcos" },
      };
    }
    if (path === "/orders/customer-suggestions") {
      const search = init.query?.search ?? "";
      return (options.customers ?? []).filter(
        (customer) => (customer.phone ?? "").includes(search) || customer.name.toLowerCase().includes(String(search).toLowerCase()),
      );
    }
    if (path === "/delivery") {
      calls.delivery.push({ body: structuredClone(init.body), key: init.idempotencyKey });
      const next = deliveryQueue.shift() ?? { ok: true };
      if (next.error) throw next.error;
      return {
        id: "delivery-1",
        orderId: "order-9",
        code: "#D-77A1",
        totalCents: 5000,
        deliveryFeeCents: 500,
        addressLine: init.body.address,
        // `result`: o que o servidor mediu de novo ao criar (taxa, total).
        ...(next.result ?? {}),
      };
    }
    throw new Error(`rota inesperada ${path}`);
  };
  const api = {
    // O segundo fator do proprio logado (o mesmo do estorno): `POST /auth/mfa/step-up`.
    mfaStepUp: async (type, code) => {
      calls.stepUps.push({ type, code });
      if (options.stepUp) return options.stepUp(code, calls.stepUps.length);
      if (code !== "482913") throw Object.assign(new Error("Codigo invalido"), { status: 401, payload: { code: "MFA_FACTOR_INVALID" } });
      return { success: true, verifiedAt: Date.now() };
    },
    tables: async () => (options.tableServer ? options.tableServer("GET /tables", {}) : []),
    products: async () => options.products ?? CATALOG,
    // `productDetail`: o detalhe do produto chega quando o teste quiser (carregando, erro).
    product: async (_token, id) =>
      options.productDetail ? options.productDetail(id) : (options.products ?? CATALOG).find((item) => item.id === id),
    cashRegisterCurrent: async () => options.cashRegister ?? { cashRegister: { status: "OPEN" } },
    // As flags operacionais (como o Vender): abertas a quem opera.
    operationalFlags: async () => {
      // `flags: "down"`: a rota das flags nao responde (a regra fica desconhecida).
      if (options.flags === "down") throw Object.assign(new Error("fora"), { status: 503 });
      return {
        allowOverpayment: options.allowOverpayment ?? false,
        allowNewOrdersAfterBillRequested: options.allowAfterRequest ?? false,
        ...(options.allowDiscounts === undefined ? {} : { allowDiscounts: options.allowDiscounts }),
        ...(options.discountLimitPct === undefined ? {} : { defaultDiscountLimitPercent: options.discountLimitPct }),
      };
    },
    registerBillPayment: async (_token, billId, body) => {
      calls.payments.push({ billId, body: structuredClone(body) });
      const next = payQueue.shift() ?? { ok: true };
      // `hang`: a resposta nunca volta (a pagina recarrega no meio).
      if (next.hang) await new Promise(() => {});
      if (next.error) throw next.error;
      return { bill: { id: billId, status: "PAID" }, idempotencyKey: `pay-${calls.payments.length}` };
    },
    confirmBillPaymentIntent: async (billId, body, key) => {
      calls.confirms.push({ billId, body: structuredClone(body), key });
    },
    bill: async (_token, billId) => {
      calls.bills.push(billId);
      const next = billQueue.shift();
      if (!next) throw Object.assign(new Error("sem leitura da conta no teste"), { status: 503 });
      if (next.error) throw next.error;
      return { id: billId, payments: [], ...next };
    },
    deliveryLocation: async () =>
      options.location ?? {
        name: "Loja",
        lat: -23.5,
        lng: -47.45,
        addressLabel: "Loja",
        mapboxToken: null,
        deliveryConfig: { maxKm: 10, zones: [{ maxKm: 3, feeCents: 500 }, { maxKm: 6, feeCents: 800 }, { maxKm: 10, feeCents: 1200 }] },
      },
    deliveryAddressSearch: async (_token, query) => {
      calls.searches.push(query);
      const found = options.search ? options.search(query) : [];
      return { originConfigured: true, maxKm: 10, candidates: found };
    },
    deliveryQuotePoint: async (_token, label, point) => {
      calls.quotes.push({ label, point });
      const answer = options.quote ? options.quote(label, point, calls.quotes.length) : null;
      const value = await answer;
      if (value instanceof Error) throw value;
      return (
        value ?? {
          lat: point.lat,
          lng: point.lng,
          label,
          distanceKm: 2.4,
          feeCents: 500,
          outOfRange: false,
          originConfigured: true,
          estimated: false,
          etaMinutes: 12,
          geometry: null,
          zoneIndex: 0,
          maxKm: 10,
          courierPay: null,
        }
      );
    },
  };
  class ApiError extends Error {}
  // Cada montagem desenha o modal na sua propria caixa: duas "abas" (dois
  // grafos de modulo, dois TAB) podem estar abertas no mesmo documento.
  let portal = null;
  const root = () => {
    if (!portal || !portal.isConnected) {
      portal = document.createElement("div");
      portal.className = "np-test-root";
      document.body.append(portal);
    }
    return portal;
  };
  // `modules`: stubs a mais, com os getters preservados (o pedaco preguicoso
  // da montagem que falha e volta: o getter e lido a cada import).
  const withModules = (stubs) => Object.defineProperties(stubs, Object.getOwnPropertyDescriptors(options.modules ?? {}));
  const module = loadComponent("features/novo-pedido/NovoPedidoModal.tsx", withModules({
    "../../lib/api": { api, apiFetch, ApiError },
    "../../lib/section-portals": { useSectionPortalTarget: root },
    "../../i18n": { default: { t: (key) => key, language: "pt-BR" } },
    "react-i18next": { useTranslation: () => ({ t: translate, i18n: { language: "pt-BR" } }) },
    "../../ui/formatters": {
      formatCurrency: (cents) => `R$ ${(cents / 100).toFixed(2).replace(".", ",")}`,
      formatTime: () => "18:00",
      formatNumber: (value) => String(value).replace(".", ","),
      getActiveFormatting: () => ({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" }),
      parseMoneyInput: realFormatting.parseMoneyInput,
    },
    "../../ui/fly-to": { flyTo() {} },
    // O texto da caixa do gerente chega com os Ajustes (o tradutor do teste devolve a chave).
    "../../components/manager-approval/manager-approval-locale": { ensureManagerApprovalLocale: async () => {} },
    // O tempo real do painel: sem provedor nos testes; `realtime` simula o
    // socket (`{ connected: false }` = caido, a mesa le de novo sozinha).
    "../../realtime/use-realtime": { RealtimeConnectionContext: React.createContext(options.realtime ?? null) },
    "../../components/delivery/AddressMiniMap": {
      AddressMiniMap: (props) => {
        calls.map = props;
        return React.createElement("div", { className: "amm-shell", "data-point": props.point ? `${props.point.lat},${props.point.lng}` : "" });
      },
    },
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
      // `settings: null` = quem nao tem `settings.view` (o garcom de fabrica).
      useBranchSettingsContext: () => ({
        settings: options.settings === null ? null : {
          allowOverpayment: options.allowOverpayment ?? false,
          publicOrderMaxChangeCents: 10_000,
          requireOpenCashRegisterForPayments: false,
          allowNewOrdersAfterBillRequested: options.allowAfterRequest ?? false,
          serviceFeePercent: options.serviceFeePercent === undefined ? 10 : options.serviceFeePercent,
          requireCleanBeforeNewSession: true,
          publicOrderAcceptsVoucher: options.acceptsVoucher ?? false,
          ...(options.settings ?? {}),
        },
      }),
    },
  }));
  const abilities = {
    open: true,
    delivery: options.delivery ?? false,
    deliveryMap: options.deliveryMap ?? Boolean(options.delivery),
    table: options.table ?? false,
    tableLines: options.tableLines ?? true,
    tableOpen: options.tableOpen ?? Boolean(options.table),
    tableReopen: options.tableReopen ?? false,
    receive: options.receive ?? true,
    outOfRange: options.outOfRange ?? false,
    outOfRangeServer: options.outOfRangeServer ?? false,
    customerSuggest: Boolean(options.customers),
    adjust: { discount: true, discountHigh: false, fee: false, service: false, ...(options.adjustPerms ?? {}) },
  };
  const store = loadComponent("features/novo-pedido/model/draft-store.ts");
  async function open(props = {}, waitTiles = true) {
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
    mounted.add(view);
    const unmount = view.unmount;
    view.unmount = async () => {
      if (!mounted.delete(view)) return;
      await unmount();
    };
    if (waitTiles) await waitFor(() => document.querySelector(".np-tile"), "o cardapio nao chegou");
    return view;
  }
  const scoped = {
    $: (selector) => root().querySelector(selector),
    $$: (selector) => [...root().querySelectorAll(selector)],
  };
  // `modal`: os exports do MESMO grafo do modal (o `HeldPopover` assina a
  // mesma espera que o modal mexe; o `store` acima e outro grafo, outro TAB).
  return { open, calls, outcomes, store, client, root, modal: module, ...scoped };
}

export const $ = (selector) => document.querySelector(selector);
export const $$ = (selector) => [...document.querySelectorAll(selector)];

export function tile(name) {
  return $$(".np-tile").find((element) => element.getAttribute("title") === name);
}

/**
 * A montagem aberta: o Builder (abaixo de 1280 px) ou a folha da Comanda viva
 * (`.npm`, 13/11/2026, de 1280 px para cima).
 */
export const builder = () => document.querySelector(".np-build, .npm");
/** Uma opcao tocavel da montagem: chip do Builder, sabor ou opcao da folha. */
export const choice = () =>
  document.querySelector(".np-build .np-chip, .npm [data-flv], .npm [data-opt]");

/**
 * A comanda (a coluna da direita): a Sacola de hoje abaixo de 1280 px ou a
 * Comanda viva (`.npk`, 13/11/2026) de 1280 px para cima.
 */
export const comanda = () => document.querySelector("aside.np-cart");

export function button(text, root = document) {
  return [...root.querySelectorAll("button")].find((element) => element.textContent.includes(text));
}

export async function key(target, init) {
  await act(async () => {
    target.dispatchEvent(new window.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  });
  await flush();
}

/**
 * O modal fecha ~650 ms depois do envio (o "Lancado" do botao, pelo caminho
 * real). O `waitFor` padrao da 1 s: sob carga (um verificador mediu clique
 * 648 ms + espera 796 ms com 64 processos ocupados em 16 CPUs) a sobra some.
 * Aqui a espera vai ate 2,4 s e o numero de fechamentos tem de ser exato.
 */
export async function waitOutcome(np, count = 1, message = "o modal nao fechou") {
  for (let round = 0; round < 6 && np.outcomes.length < count; round += 1) await settle(400);
  assert.equal(np.outcomes.length, count, message);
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
