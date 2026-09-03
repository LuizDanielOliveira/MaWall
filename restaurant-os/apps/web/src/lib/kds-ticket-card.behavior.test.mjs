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
