import assert from "node:assert/strict";
import test from "node:test";
import {
  initPtBrI18n,
  registerTsxHooks,
  staticMarkup,
} from "./testing/mount-tsx.mjs";

/*
 * A DICA DE SAIDA NO KDS (26/09/2026): a parte pura CHAMADA e o selo MONTADO.
 *
 *  - casa hints com tickets por orderId, `blocking` primeiro;
 *  - plano vencido = mapa vazio (nenhuma hora velha na tela);
 *  - o selo diz "Sai as HH:MM · pronto ate HH:MM" e, bloqueando, "a corrida
 *    espera este pedido"; some sem dica, em ticket que nao e de entrega e na
 *    previa compacta;
 *  - nada aqui reordena a fila: `sortTicketVMs` nao le a dica.
 */
registerTsxHooks({
  stubs: {
    "/app/use-branch-settings-context.ts":
      'export function useBranchSettingsContext() { return { regionalization: { locale: "pt-BR", timeZone: "America/Sao_Paulo" }, settings: null, isLoading: false, isRegionalizationLoading: false }; }',
    "/lib/api.ts":
      "export const api = {}; export class ApiError extends Error {}",
    "/components/documents/PrintButton.tsx":
      "export function PrintButton() { return null; }",
  },
});

const { createElement } = await import("react");
const {
  compareDepartureHints,
  departureHintsByOrder,
  departureHintsExpired,
  matchDepartureHints,
} = await import("../kds/kds-departure-hints.ts");
const { KdsDepartureHintsContext } =
  await import("../kds/kds-departure-hints-context.ts");
const { KdsTicketCard } = await import("../kds/KdsTicketCard.tsx");
const { sortTicketVMs } = await import("../kds/kds-model.ts");
await initPtBrI18n();

const NOW = Date.parse("2026-09-26T18:00:00.000Z");
const iso = (minutesFromNow) =>
  new Date(NOW + minutesFromNow * 60_000).toISOString();
const hhmm = (value) =>
  new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));

function hint(over = {}) {
  return {
    orderId: "order-1",
    deliveryId: "d1",
    courierId: "courier-a",
    departAt: iso(6),
    readyBy: iso(4),
    runStopCount: 2,
    blocking: false,
    ...over,
  };
}

function dto(hints, over = {}) {
  return { basedOnNow: iso(0), expiresAt: iso(2), hints, ...over };
}

test("plano vencido, resposta ausente ou prazo invalido: nenhuma dica", () => {
  assert.equal(departureHintsExpired(null, NOW), true);
  assert.equal(
    departureHintsExpired(dto([hint()], { expiresAt: iso(-1) }), NOW),
    true,
  );
  assert.equal(
    departureHintsExpired(dto([hint()], { expiresAt: iso(0) }), NOW),
    true,
  );
  assert.equal(
    departureHintsExpired(dto([hint()], { expiresAt: "nunca" }), NOW),
    true,
  );
  assert.equal(departureHintsExpired(dto([hint()]), NOW), false);
  assert.equal(
    departureHintsByOrder(dto([hint()], { expiresAt: iso(-1) }), NOW).size,
    0,
  );
  assert.equal(departureHintsByOrder(null, NOW).size, 0);
  assert.deepEqual(
    matchDepartureHints(
      dto([hint()], { expiresAt: iso(-1) }),
      [{ id: "t1", orderId: "order-1" }],
      NOW,
    ),
    [],
  );
});

test("casa por orderId e coloca quem bloqueia primeiro; ticket sem dica e dica sem ticket ficam de fora", () => {
  const response = dto([
    hint({ orderId: "order-2", deliveryId: "d2", departAt: iso(3) }),
    hint({
      orderId: "order-3",
      deliveryId: "d3",
      departAt: iso(9),
      blocking: true,
    }),
    hint({ orderId: "order-1", deliveryId: "d1", departAt: iso(6) }),
    hint({ orderId: "order-9", deliveryId: "d9", departAt: iso(1) }),
  ]);
  const tickets = [
    { id: "t1", orderId: "order-1" },
    { id: "t2", orderId: "order-2" },
    { id: "t3", orderId: "order-3" },
    { id: "t4", orderId: "order-4" },
  ];
  const matched = matchDepartureHints(response, tickets, NOW);
  assert.deepEqual(
    matched.map(
      (entry) => `${entry.ticketId}:${entry.orderId}:${entry.hint.blocking}`,
    ),
    ["t3:order-3:true", "t2:order-2:false", "t1:order-1:false"],
  );
});

test("um pedido com duas dicas fica com a que bloqueia; entre iguais, a saida mais cedo", () => {
  const byOrder = departureHintsByOrder(
    dto([
      hint({ deliveryId: "d1", departAt: iso(5) }),
      hint({ deliveryId: "d1b", departAt: iso(9), blocking: true }),
      hint({ orderId: "order-2", deliveryId: "d2", departAt: iso(8) }),
      hint({ orderId: "order-2", deliveryId: "d2b", departAt: iso(4) }),
    ]),
    NOW,
  );
  assert.equal(byOrder.get("order-1").deliveryId, "d1b");
  assert.equal(byOrder.get("order-2").deliveryId, "d2b");
  // Comparador: bloqueio > hora > id, e hora invalida vai para o fim.
  assert.ok(compareDepartureHints(hint({ blocking: true }), hint()) < 0);
  assert.ok(compareDepartureHints(hint({ departAt: "x" }), hint()) > 0);
  assert.ok(
    compareDepartureHints(hint({ orderId: "a" }), hint({ orderId: "b" })) < 0,
  );
});

test("a dica NAO reordena a fila: sortTicketVMs nao le a dica", () => {
  const base = {
    priority: false,
    allergy: null,
    startedAtMs: NOW - 60_000,
    itemCount: 1,
  };
  const vms = [
    {
      ...base,
      id: "t1",
      orderId: "order-1",
      status: "OPEN",
      deadlineMs: NOW + 12 * 60_000,
    },
    {
      ...base,
      id: "t2",
      orderId: "order-2",
      status: "OPEN",
      deadlineMs: NOW + 3 * 60_000,
    },
  ];
  const before = sortTicketVMs([...vms], NOW).map((vm) => vm.id);
  // Dica bloqueando o t1 (prazo mais folgado): a ordem da fila e a mesma.
  departureHintsByOrder(dto([hint({ blocking: true })]), NOW);
  const after = sortTicketVMs([...vms], NOW).map((vm) => vm.id);
  assert.deepEqual(after, before);
  assert.deepEqual(after, ["t2", "t1"]);
});

/* ---- O selo montado ------------------------------------------------------ */

function vm(over = {}) {
  return {
    ticket: { items: [], readyAt: null, updatedAt: null },
    id: "ticket-1",
    orderId: "order-1",
    code: "#128",
    tableLabel: "Entrega",
    origin: "delivery",
    source: "internal",
    waiterName: null,
    stationId: "grill",
    stationName: "Grelha",
    status: "IN_PREPARATION",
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
    ...over,
  };
}

const permissions = { canStart: true, canReady: true, canDeliver: true };

function mount(hints, props = {}) {
  const card = createElement(KdsTicketCard, {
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
    onOpenDetails: () => undefined,
    ...props,
  });
  return staticMarkup(
    createElement(KdsDepartureHintsContext.Provider, { value: hints }, card),
  );
}

test("selo: 'Sai as HH:MM · pronto ate HH:MM', discreto, sem bloqueio", async () => {
  const hints = departureHintsByOrder(dto([hint()]), NOW);
  const markup = await mount(hints);
  assert.match(markup, /class="kds-ticket-departure" role="status"/);
  assert.ok(
    markup.includes(`Sai às ${hhmm(iso(6))} · pronto até ${hhmm(iso(4))}`),
    markup,
  );
  assert.doesNotMatch(markup, /is-blocking/);
  assert.doesNotMatch(markup, /a corrida espera este pedido/);
  // Continua sendo um ticket comum: a acao de avanco nao mudou.
  assert.match(markup, /class="kds-ticket-action action-ready"/);
});

test("selo bloqueando: par de atencao E a frase 'a corrida espera este pedido'", async () => {
  const hints = departureHintsByOrder(dto([hint({ blocking: true })]), NOW);
  const markup = await mount(hints);
  assert.match(
    markup,
    /class="kds-ticket-departure is-blocking" role="status"/,
  );
  assert.match(markup, /<small>a corrida espera este pedido<\/small>/);
});

test("sem selo: sem dica, ticket do salao, plano vencido, previa 'A seguir', ticket ja pronto", async () => {
  const hints = departureHintsByOrder(dto([hint()]), NOW);
  assert.doesNotMatch(await mount(new Map()), /kds-ticket-departure/);
  assert.doesNotMatch(
    await mount(hints, { vm: vm({ origin: "hall", tableLabel: "Mesa 4" }) }),
    /kds-ticket-departure/,
  );
  assert.doesNotMatch(
    await mount(
      departureHintsByOrder(dto([hint()], { expiresAt: iso(-1) }), NOW),
    ),
    /kds-ticket-departure/,
  );
  assert.doesNotMatch(
    await mount(hints, { zone: "next" }),
    /kds-ticket-departure/,
  );
  assert.doesNotMatch(
    await mount(hints, { vm: vm({ status: "READY" }) }),
    /kds-ticket-departure/,
  );
  // Sem provider (previas, outros testes) o padrao e o mapa vazio: sem selo.
  const bare = await staticMarkup(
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
      onOpenDetails: () => undefined,
    }),
  );
  assert.doesNotMatch(bare, /kds-ticket-departure/);
});
