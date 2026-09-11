import assert from "node:assert/strict";
import test from "node:test";
import {
  initPtBrI18n,
  registerTsxHooks,
  staticMarkup,
} from "./testing/mount-tsx.mjs";

/**
 * KdsTicketCard MONTADO com acao pendente: o cozinheiro precisa VER que o
 * toque foi aceito (faixa propria, contador, barra) e o botao de desfazer nao
 * pode ocupar o lugar do botao de avanco com a mesma cara.
 */
registerTsxHooks({
  stubs: {
    // Contextos pesados trocados por valores fixos; o card nao e o que muda.
    "/app/use-branch-settings-context.ts":
      'export function useBranchSettingsContext() { return { regionalization: { locale: "pt-BR", timeZone: "America/Sao_Paulo" }, settings: null, isLoading: false, isRegionalizationLoading: false }; }',
    "/lib/api.ts":
      "export const api = {}; export class ApiError extends Error {}",
    "/components/documents/PrintButton.tsx":
      "export function PrintButton() { return null; }",
  },
});

const { createElement } = await import("react");
const { KdsTicketCard } = await import("../kds/KdsTicketCard.tsx");
await initPtBrI18n();

const NOW = Date.now();

function vm(status = "IN_PREPARATION") {
  return {
    ticket: { items: [], readyAt: null, updatedAt: null },
    id: "ticket-1",
    orderId: "order-1",
    code: "#128",
    tableLabel: "Mesa 4",
    origin: "hall",
    source: "internal",
    waiterName: null,
    stationId: "grill",
    stationName: "Grelha",
    status,
    priority: false,
    allergy: null,
    changedAfterSend: false,
    prepMinutes: 10,
    startedAtMs: NOW - 60_000,
    deadlineMs: NOW + 9 * 60_000,
    orderStations: [
      { stationId: "grill", stationName: "Grelha", done: false, active: true },
    ],
    itemCount: 0,
  };
}

const permissions = { canStart: true, canReady: true, canDeliver: true };

function mount(props) {
  return staticMarkup(
    createElement(KdsTicketCard, {
      vm: vm(),
      kind: "kitchen",
      mode: "integrated",
      busy: false,
      recent: false,
      selected: false,
      demo: false,
      pending: null,
      permissions,
      onAction: () => undefined,
      onUndo: () => undefined,
      onItemReady: () => undefined,
      onSelect: () => undefined,
      ...props,
    }),
  );
}

test("acao pendente ganha faixa propria com contador, barra e desfazer", async () => {
  const markup = await mount({
    pending: { action: "ready", commitAt: NOW + 4_000 },
  });
  assert.match(markup, /class="kds-ticket is-in-preparation is-pending"/);
  assert.match(markup, /<div class="kds-ticket-undo" role="status"/);
  assert.match(markup, /aria-live="polite"/);
  assert.match(markup, /Pronto confirmado/);
  assert.match(markup, /class="kds-ticket-undo-bar"/);
  assert.match(markup, /--kds-undo-left:\s*\d+%/);
  assert.match(
    markup,
    /<button[^>]*class="kds-ticket-undo-button"[^>]*>[\s\S]*Desfazer \(\d+s\)/,
  );
  // O botao de avanco NAO fica no mesmo lugar com a mesma classe: tocar de
  // novo nao pode reverter por engano.
  assert.doesNotMatch(markup, /class="kds-ticket-action action-undo"/);
  assert.doesNotMatch(markup, /class="kds-ticket-action action-ready"/);
});

test("sem pendente: nenhuma faixa, e o botao de avanco de sempre", async () => {
  const markup = await mount({});
  assert.doesNotMatch(markup, /is-pending/);
  assert.doesNotMatch(markup, /kds-ticket-undo/);
  assert.match(markup, /class="kds-ticket-action action-ready"/);
  assert.match(markup, /Marcar pronto/);
});

/*
 * O PASSE NAO CONCLUI PEDIDO DE CANAL (homologacao do iFood, 11/09/2026).
 *
 * O card PRONTO do pedido 6374 (iFood, entrega propria) oferecia "Entregue ao
 * salão". A cozinha tocou, o pedido virou DELIVERED e o "Saiu para entrega"
 * sumiu do detalhe. A regra do dono: iFood e entrega da loja publica param em
 * PRONTO; no lugar do botao, a faixa diz o que falta. O salao nao muda.
 *
 * O pedido entra CRU em `ticket.order` (origin, channel, corrida, deliveredBy),
 * como a API manda: e dali que o card decide, e nao do rotulo do view-model.
 */
function readyVm(order, { source, origin }) {
  return {
    ...vm("READY"),
    source,
    origin,
    ticket: { items: [], readyAt: null, updatedAt: null, order },
  };
}

test("pronto do iFood de entrega: sem 'Entregue ao salão', com a faixa do que falta", async () => {
  const markup = await mount({
    vm: readyVm(
      { origin: "IFOOD", channel: "DELIVERY" },
      { source: "ifood", origin: "delivery" },
    ),
  });
  assert.doesNotMatch(markup, /class="kds-ticket-action action-deliver"/);
  assert.doesNotMatch(markup, /Entregue ao salão/);
  assert.match(markup, /class="kds-ticket-awaiting" role="status"/);
  assert.match(markup, /Pronto · aguardando despacho/);
});

test("iFood: entrega do iFood diz que o entregador dele coleta; retirada diz que o iFood conclui", async () => {
  const courier = await mount({
    vm: readyVm(
      {
        origin: "IFOOD",
        channel: "DELIVERY",
        channelLink: { deliveredBy: "IFOOD" },
      },
      { source: "ifood", origin: "delivery" },
    ),
  });
  assert.doesNotMatch(courier, /action-deliver/);
  assert.match(courier, /Pronto · o entregador do iFood coleta/);

  const takeout = await mount({
    vm: readyVm(
      { origin: "IFOOD", channel: "TAKEAWAY" },
      { source: "ifood", origin: "takeaway" },
    ),
  });
  assert.doesNotMatch(takeout, /action-deliver/);
  assert.match(takeout, /Pronto · o iFood conclui/);
});

test("loja pública: corrida aguarda despacho; retirada é 'Retirado pelo cliente'; sem corrida é 'Entregue ao cliente'", async () => {
  const route = await mount({
    vm: readyVm(
      {
        origin: "PUBLIC_LINK",
        channel: "DELIVERY",
        delivery: { status: "PENDING" },
      },
      { source: "publicLink", origin: "delivery" },
    ),
  });
  assert.doesNotMatch(route, /class="kds-ticket-action action-deliver"/);
  assert.doesNotMatch(route, /Entregue ao salão/);
  assert.match(route, /Pronto · aguardando despacho/);

  const pickup = await mount({
    vm: readyVm(
      { origin: "PUBLIC_LINK", channel: "TAKEAWAY" },
      { source: "publicLink", origin: "takeaway" },
    ),
  });
  assert.match(pickup, /class="kds-ticket-action action-deliver"/);
  assert.match(pickup, /Retirado pelo cliente/);
  assert.doesNotMatch(pickup, /Entregue ao salão/);

  const noRoute = await mount({
    vm: readyVm(
      { origin: "PUBLIC_LINK", channel: "DELIVERY", delivery: null },
      { source: "publicLink", origin: "delivery" },
    ),
  });
  assert.match(noRoute, /class="kds-ticket-action action-deliver"/);
  assert.match(noRoute, /Entregue ao cliente/);
  assert.doesNotMatch(noRoute, /Entregue ao salão/);
});

test("mesa do salão continua com 'Entregue ao salão' e sem faixa", async () => {
  const markup = await mount({
    vm: readyVm(
      { origin: "INTERNAL", channel: "DINE_IN" },
      { source: "internal", origin: "hall" },
    ),
  });
  assert.match(markup, /class="kds-ticket-action action-deliver"/);
  assert.match(markup, /Entregue ao salão/);
  assert.doesNotMatch(markup, /kds-ticket-awaiting/);
});
