import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import {
  React,
  act,
  click,
  loadComponent,
  mount,
  waitFor,
} from "./test-support/component-harness.mjs";
import { catalogValue, loadCatalogCore } from "./locale-catalog.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/*
 * A CHAMADA DE PEDIDO NOVO, MONTADA (auditoria de testes, item 12, fase 2,
 * continuacao).
 *
 * `order-alarm-contract.test.mjs` lia o `StorefrontAlert.tsx` como texto
 * (`/showModal\(\)/`, `/function callerName/`, `/\.sort\(\(a, b\) => .../`).
 * Aqui a campainha real e montada com o react-query real, o modulo do alarme
 * trocado por um gravador e as duas fontes (link publico e iFood) servidas
 * por um servidor de mentira. O que se afirma e o que o balcao ve e ouve:
 *
 *   - som bloqueado e DITO e muda o visual, e ganha da marca do parceiro;
 *   - todo gesto tenta destravar o audio DENTRO do gesto, de novo e de novo;
 *   - a chamada entra na camada de topo e Esc nao a dispensa;
 *   - nem telefone nem endereco nem o nome completo vao para a tela;
 *   - as duas origens numa fila so, a mais antiga primeiro, cada uma aceita
 *     pela rota da sua origem, e o iFood marcado antes de qualquer texto.
 *
 * O que e do modulo do alarme (eleicao entre abas, parar em todas, escalada,
 * tela acesa) esta em `order-alarm-tabs.behavior.test.mjs`; o destravar no
 * primeiro gesto, em `o-alarme-destrava-no-primeiro-gesto.behavior.test.mjs`.
 * O que e de FOLHA (tom do mudo, movimento sem som, cor do iFood e a ordem
 * das duas regras) segue no contrato.
 */
registerTsxHooks();
const require = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = require("@tanstack/react-query");

const translate = (key, values) =>
  values ? `${key} ${Object.values(values).join(" ")}` : key;

const minutesAgo = (minutes) =>
  new Date(Date.now() - minutes * 60_000).toISOString();

function linkTicket(overrides = {}) {
  return {
    id: "t-1",
    code: "L1",
    channel: "PICKUP",
    customerName: "Maria Fernanda Souza",
    customerPhone: "+55 11 98888-7777",
    addressLabel: "Rua das Flores, 123 - apto 45",
    totalCents: 4200,
    createdAt: minutesAgo(1),
    customerNote: null,
    scheduledFor: null,
    itemsSnapshot: [{ productId: "p-1", name: "Marmita", quantity: 1 }],
    ...overrides,
  };
}

function ifoodOrder(overrides = {}) {
  return {
    id: "c-1",
    code: "4321",
    origin: "IFOOD",
    customerName: "Joana Prado Lima",
    customerPhone: "+55 21 97777-6666",
    customerPhoneLocalizer: "12345678",
    totalCents: 5900,
    createdAt: minutesAgo(3),
    orderTiming: "IMMEDIATE",
    deliveryObservations: null,
    items: [{ id: "i-1", quantity: 2, product: { name: "Pizza" } }],
    ...overrides,
  };
}

async function bell({ tickets = [], channel = [] } = {}) {
  const alarm = {
    unlocks: 0,
    prepared: 0,
    started: 0,
    stopped: 0,
    awake: 0,
    listener: null,
  };
  const accepted = [];
  const state = { tickets: [...tickets], channel: [...channel] };
  const api = {
    storefront: {
      inbox: async () => structuredClone(state.tickets),
      accept: async (_token, id) => {
        accepted.push(["link", id]);
        state.tickets = state.tickets.filter((row) => row.id !== id);
        return { deliveryCreated: true };
      },
    },
    channelOrdersAwaitingCursor: async () => ({
      items: structuredClone(state.channel),
      summary: { total: state.channel.length, overdueAfterSeconds: 480 },
    }),
    acceptChannelOrder: async (_token, id) => {
      accepted.push(["canal", id]);
      state.channel = state.channel.filter((row) => row.id !== id);
    },
  };
  const formatters = {
    branchDateKey: () => "2026-10-11",
    currentBranchDateKey: () => "2026-10-11",
    formatCurrency: (cents) => `R$ ${(cents / 100).toFixed(2)}`,
    formatDate: (iso) => iso,
    formatTime: (iso) => iso,
  };
  const { StorefrontAlert } = loadComponent(
    "features/commerce/StorefrontAlert.tsx",
    {
      "react-i18next": { useTranslation: () => ({ t: translate }) },
      "../../lib/api": { api },
      "../../ui/formatters": formatters,
      "./order-alarm": {
        holdScreenAwake: async () => {
          alarm.awake += 1;
          return () => {};
        },
        onAlarmState: (listener) => {
          alarm.listener = listener;
          listener({ audible: false, blocked: false });
          return () => {};
        },
        prepareAudio: () => {
          alarm.prepared += 1;
          return () => {};
        },
        startAlarm: () => {
          alarm.started += 1;
        },
        stopAlarm: () => {
          alarm.stopped += 1;
        },
        unlockAudio: () => {
          alarm.unlocks += 1;
          return Promise.resolve();
        },
      },
      "../../ui/use-operational-change-motion": {
        useOperationalChangeMotion: () => ({ current: null }),
      },
    },
  );
  // O jsdom nao tem a camada de topo: o `showModal` grava e abre.
  const shown = [];
  const Dialog = window.HTMLDialogElement;
  const originalShowModal = Dialog.prototype.showModal;
  Dialog.prototype.showModal = function showModal() {
    shown.push(this);
    this.setAttribute("open", "");
  };
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: Infinity },
      mutations: { retry: false, gcTime: Infinity },
    },
  });
  const view = await mount(
    StorefrontAlert,
    {
      token: "fixture",
      canReview: true,
      canAcceptChannel: true,
      onOpenInbox() {},
    },
    (child) => React.createElement(QueryClientProvider, { client }, child),
  );
  const dialog = () => document.querySelector("dialog.sfr");
  return {
    ...view,
    alarm,
    accepted,
    shown,
    dialog,
    who: () => dialog()?.querySelector(".sfr__who")?.textContent ?? null,
    async acceptCurrent() {
      await click(dialog().querySelector(".sfr__btn--accept"));
    },
    async cleanup() {
      await view.unmount();
      client.clear();
      Dialog.prototype.showModal = originalShowModal;
    },
  };
}

test("som bloqueado e DITO, muda o visual e ganha da marca do parceiro", async () => {
  const view = await bell({ channel: [ifoodOrder()] });
  try {
    await waitFor(() => view.dialog());
    assert.ok(view.dialog().querySelector(".sfr__mark-ifood"), "iFood marcado");
    await act(async () => {
      view.alarm.listener({ audible: false, blocked: true });
    });
    const dialog = view.dialog();
    assert.match(dialog.className, /\bsfr--muted\b/);
    assert.match(
      dialog.querySelector(".sfr__blocked")?.textContent ?? "",
      /orders\.storefrontAlert\.soundBlocked/,
    );
    assert.equal(
      dialog.querySelector(".sfr__avatar .sfr__mark-ifood") == null,
      true,
      "mudo ganha da marca: o icone e o ultimo aviso que sobra",
    );
  } finally {
    await view.cleanup();
  }
});

test("a frase do som bloqueado diz que o navegador bloqueou, nos dois idiomas", async () => {
  const pt = catalogValue(
    await loadCatalogCore("pt-BR"),
    "orders.storefrontAlert.soundBlocked",
  );
  const en = catalogValue(
    await loadCatalogCore("en-US"),
    "orders.storefrontAlert.soundBlocked",
  );
  assert.match(pt, /bloqueou o som/i);
  assert.match(en, /block/i);
});

test("todo gesto tenta destravar o audio, dentro do proprio gesto, de novo e de novo", async () => {
  const view = await bell();
  try {
    assert.equal(view.alarm.prepared, 1, "o contexto e preparado na montagem");
    for (const [type, Event] of [
      ["pointerdown", window.MouseEvent],
      ["keydown", window.Event],
      ["pointerdown", window.MouseEvent],
      ["keydown", window.Event],
    ]) {
      const before = view.alarm.unlocks;
      window.dispatchEvent(new Event(type, { bubbles: true }));
      // Sem esperar nada: o destravar acontece DENTRO do gesto (Safari).
      assert.equal(view.alarm.unlocks, before + 1, `${type} destravou na hora`);
    }
  } finally {
    await view.cleanup();
  }
});

test("a chamada entra na camada de topo, Esc nao a dispensa e a tela fica acesa", async () => {
  const view = await bell({ tickets: [linkTicket()] });
  try {
    await waitFor(() => view.dialog());
    assert.equal(
      view.shown.length,
      1,
      "showModal: a camada de topo vence z-index",
    );
    const cancel = new window.Event("cancel", { cancelable: true });
    view.dialog().dispatchEvent(cancel);
    assert.equal(
      cancel.defaultPrevented,
      true,
      "Esc nao dispensa pedido esperando",
    );
    assert.ok(view.dialog(), "a chamada continua na tela");
    assert.ok(view.alarm.started >= 1, "a campainha toca");
    await waitFor(
      () => view.alarm.awake >= 1,
      "a tela do balcao nao foi mantida acesa",
    );
  } finally {
    await view.cleanup();
  }
});

test("a chamada nao expoe contato: so o primeiro nome, sem telefone nem endereco", async () => {
  const view = await bell({ tickets: [linkTicket()], channel: [] });
  try {
    await waitFor(() => view.dialog());
    const text = view.dialog().textContent;
    assert.equal(view.who(), "Maria");
    for (const forbidden of ["Fernanda", "Souza", "98888", "Rua das Flores"]) {
      assert.equal(text.includes(forbidden), false, `${forbidden} na chamada`);
    }
  } finally {
    await view.cleanup();
  }
  const ifood = await bell({ channel: [ifoodOrder()] });
  try {
    await waitFor(() => ifood.dialog());
    const text = ifood.dialog().textContent;
    assert.equal(ifood.who(), "Joana");
    assert.equal(text.includes("97777"), false, "telefone do iFood na chamada");
    // O localizador NAO e contato: e o codigo do 0800 que o entregador digita.
    assert.equal(text.includes("12345678"), true);
  } finally {
    await ifood.cleanup();
  }
});

test("link e iFood numa fila so, o mais antigo primeiro, cada um aceito pela rota da sua origem", async () => {
  const view = await bell({
    tickets: [linkTicket({ createdAt: minutesAgo(1) })],
    channel: [ifoodOrder({ createdAt: minutesAgo(5) })],
  });
  try {
    await waitFor(() => view.dialog());
    assert.equal(view.who(), "Joana", "o do iFood chegou antes: toca antes");
    assert.match(view.dialog().className, /\bsfr--ifood\b/);
    await view.acceptCurrent();
    await waitFor(
      () => view.who() === "Maria",
      "o do link nao tocou em seguida",
    );
    assert.doesNotMatch(view.dialog().className, /\bsfr--ifood\b/);
    assert.equal(view.dialog().querySelector(".sfr__mark-ifood") == null, true);
    await view.acceptCurrent();
    await waitFor(() => view.accepted.length === 2);
    assert.deepEqual(view.accepted, [
      ["canal", "c-1"],
      ["link", "t-1"],
    ]);
  } finally {
    await view.cleanup();
  }
});
