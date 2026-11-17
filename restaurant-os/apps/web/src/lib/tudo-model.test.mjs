import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * TELA DE TUDO: AS DECISOES, CONTRA EXPECTATIVAS ESCRITAS A MAO (07/11/2026).
 *
 * Cada caso diz em literal a coluna, o botao e o caminho do cancelamento que o
 * dono aprovou no prototipo -- nunca "o que o modulo calcula". O caso T2 nasceu
 * na bancada: a entrega lancada na casa, pronta e sem motoboy, mostrava
 * "Entregar ao cliente" (a regra do KDS) em vez de "Despachar".
 */
registerTsxHooks();

const {
  buildBoard,
  buildCourierPanel,
  cancelPathOf,
  courierChoices,
  cardMatches,
  cardOfAwaiting,
  cardOfOrder,
  cardOfTicket,
  counterOwes,
  linkMoneyOfOrder,
  linkMoneyOfTicket,
  selectionActions,
  settleStartMethod,
  tablesSummary,
  // Pronto pelo tempo (15/11/2026).
  DEFAULT_READY_CLOCK,
  LATE_AFTER_MS,
  NOTIFY_WAIT_MS,
  READY_RESTORE_GRACE_MS,
  READY_UNDO_WINDOW_MS,
  activeColumnOf,
  awaitingOwnDelivery,
  clockOfOrder,
  confirmWhyOf,
  dueOf,
  hiddenSplit,
  inGroupOf,
  isOwnDeliveryFlow,
  liveTicketIdsOf,
  nextClockChangeAt,
  parseReadyPending,
  parseReadyUndone,
  planReadyRestore,
  readyClockConfigOf,
  readyFlowOf,
  readyIntentOf,
  readyPendingKey,
  readyPendingScope,
  readyQueueCount,
  readyUndoProgress,
  selectionConfirm,
  serializeReadyPending,
  stopReadinessOf,
  visibleBatch,
} = await import("../features/tudo/tudo-model.ts");

const NOW = Date.parse("2026-11-07T21:00:00.000Z");
const minutesAgo = (minutes) => new Date(NOW - minutes * 60_000).toISOString();

function order(overrides = {}) {
  return {
    id: "o1",
    tenantId: "t",
    branchId: "b",
    tableSessionId: null,
    channel: "COUNTER",
    origin: "INTERNAL",
    code: "#101",
    customerName: "Renata",
    customerPhone: "(15) 98765-4321",
    totalCents: 4190,
    status: "IN_PREPARATION",
    sentAt: minutesAgo(5),
    createdAt: minutesAgo(6),
    delivery: null,
    bill: { id: "bill", status: "OPEN", totalCents: 4190, paidCents: 0 },
    items: [
      { id: "i1", quantity: 2, status: "READY" },
      { id: "i2", quantity: 1, status: "IN_PREPARATION" },
      { id: "i3", quantity: 4, status: "CANCELLED" },
    ],
    kitchenTickets: [],
    channelLink: null,
    ...overrides,
  };
}

const delivery = (status, courierId = null) => ({
  id: "d1",
  code: "E1",
  addressLine: "Rua Sao Bento, 210",
  status,
  deliveryFeeCents: 700,
  courierId,
});

test("T1 preparo: coluna, itens vivos e atraso de 20 min", () => {
  const fresh = cardOfOrder(order(), NOW);
  assert.equal(fresh.stage, "prep");
  assert.equal(fresh.itemsCount, 3, "item cancelado nao conta");
  assert.equal(fresh.itemsReady, 2);
  assert.equal(fresh.late, false);
  assert.equal(fresh.next, null);

  const late = cardOfOrder(order({ sentAt: minutesAgo(21) }), NOW);
  assert.equal(late.late, true);

  const scheduled = cardOfOrder(
    order({
      origin: "IFOOD",
      channel: "DELIVERY",
      status: "SENT",
      sentAt: minutesAgo(90),
      channelLink: { preparationStartAt: new Date(NOW + 30 * 60_000).toISOString() },
    }),
    NOW,
  );
  assert.equal(scheduled.stage, "prep");
  assert.equal(scheduled.late, false, "agendado cuja hora nao chegou nunca e atraso");
  assert.equal(scheduled.scheduledFor, new Date(NOW + 30 * 60_000).toISOString());
});

test("T2 pronto: o botao certo para cada tipo de pedido", () => {
  const houseDelivery = cardOfOrder(
    order({ status: "READY", channel: "DELIVERY", delivery: delivery("PENDING") }),
    NOW,
  );
  assert.equal(houseDelivery.stage, "ready");
  assert.equal(houseDelivery.next, "dispatch", "entrega da casa sem motoboy: Despachar");

  const linkDelivery = cardOfOrder(
    order({ status: "READY", channel: "DELIVERY", origin: "PUBLIC_LINK", delivery: delivery("PENDING") }),
    NOW,
  );
  assert.equal(linkDelivery.next, "dispatch");

  assert.equal(cardOfOrder(order({ status: "READY", channel: "TAKEAWAY", origin: "PUBLIC_LINK" }), NOW).next, "handOff");
  assert.equal(cardOfOrder(order({ status: "READY", channel: "COUNTER" }), NOW).next, "handOff");
  assert.equal(
    cardOfOrder(
      order({
        status: "READY",
        channel: "DINE_IN",
        tableSessionId: "s1",
        session: { table: { id: "t4", code: "04", name: null } },
      }),
      NOW,
    ).next,
    "serve",
  );

  const ifoodCourier = order({
    status: "READY",
    channel: "DELIVERY",
    origin: "IFOOD",
    channelLink: { deliveredBy: "IFOOD", externalStatus: "CONFIRMED" },
  });
  assert.equal(cardOfOrder(ifoodCourier, NOW).next, "notifyIfood");
  assert.equal(
    cardOfOrder({ ...ifoodCourier, channelLink: { deliveredBy: "IFOOD", externalStatus: "RTP" } }, NOW).next,
    "awaitIfoodCourier",
    "ja avisado: so espera o entregador do iFood",
  );
});

test("T3 entrega com motoboy sai de Prontos e vai para o bloco dele", () => {
  const cooking = cardOfOrder(
    order({ status: "IN_PREPARATION", channel: "DELIVERY", delivery: delivery("ASSIGNED", "c1") }),
    NOW,
  );
  assert.equal(cooking.stage, "prep", "ainda na cozinha continua em Preparando, mesmo com motoboy");
  for (const status of ["ASSIGNED", "DISPATCHED", "DELIVERED"]) {
    const card = cardOfOrder(
      order({ status: "READY", channel: "DELIVERY", delivery: delivery(status, "c1") }),
      NOW,
    );
    assert.equal(card.stage, "courier", status);
  }
  const back = cardOfOrder(
    order({ status: "READY", channel: "DELIVERY", delivery: delivery("PENDING", null) }),
    NOW,
  );
  assert.equal(back.stage, "ready", "tirado do motoboy volta para Prontos");
});

test("T4 cancelar: o caminho espelha as recusas do servidor", () => {
  assert.deepEqual(cancelPathOf(order()), { kind: "void" });
  assert.deepEqual(
    cancelPathOf(order({ channel: "DELIVERY", status: "READY", delivery: delivery("DISPATCHED", "c1") })),
    { kind: "leftStore" },
    "na rua: tirar do motoboy e cancelar sao dois gestos, nunca um so",
  );
  assert.deepEqual(
    cancelPathOf(order({ channel: "DELIVERY", status: "READY", delivery: delivery("ASSIGNED", "c1") })),
    { kind: "void" },
  );
  assert.deepEqual(
    cancelPathOf(order({ channel: "DELIVERY", delivery: delivery("CANCELLED") })),
    { kind: "blocked", reason: "deliveryCancelled" },
  );
  assert.deepEqual(cancelPathOf(order({ bill: null })), { kind: "blocked", reason: "paid" }, "sem conta: o servidor recusa");
  assert.deepEqual(
    cancelPathOf(order({ bill: { id: "b", status: "CLOSED", totalCents: 4190, paidCents: 0 } })),
    { kind: "blocked", reason: "paid" },
  );
  assert.deepEqual(
    cancelPathOf(order({ bill: { id: "b", status: "PAYMENT_REQUESTED", totalCents: 4190, paidCents: 0 } })),
    { kind: "void" },
  );
  assert.deepEqual(cancelPathOf(order({ origin: "IFOOD" })), { kind: "partnerCancel", partner: "IFOOD" });
  assert.deepEqual(
    cancelPathOf(order({ origin: "IFOOD", channelLink: { cancellation: { state: "REQUESTED" } } })),
    { kind: "blocked", reason: "requested" },
  );
  assert.deepEqual(cancelPathOf(order({ tableSessionId: "s1", channel: "DINE_IN" })), { kind: "table" });
  assert.deepEqual(
    cancelPathOf(order({ bill: { id: "b", status: "PARTIALLY_PAID", totalCents: 4190, paidCents: 1000 } })),
    { kind: "blocked", reason: "paid" },
  );
  assert.deepEqual(cancelPathOf(order({ status: "DELIVERED" })), { kind: "blocked", reason: "delivered" });
});

test("T5 novos: iFood conta 8 min do relogio do parceiro; link conta a espera", () => {
  const ifood = cardOfAwaiting(
    {
      id: "a1",
      code: "8812",
      origin: "IFOOD",
      originRef: null,
      channel: "DELIVERY",
      customerName: "Ana",
      customerPhone: null,
      fulfillmentNote: null,
      subtotalCents: 5000,
      totalCents: 5690,
      createdAt: minutesAgo(1),
      partnerCreatedAt: minutesAgo(3),
      payment: { methods: [{ method: "CREDIT", brand: null, prepaid: true, changeForCents: null }] },
      items: [{ id: "x", quantity: 2, unitPriceCents: 2500, notes: null, product: { name: "Smash" } }],
    },
    NOW,
  );
  assert.equal(ifood.stage, "new");
  assert.equal(ifood.deadlineAt, NOW - 3 * 60_000 + 8 * 60_000);
  assert.equal(ifood.prepaid, true);
  assert.equal(ifood.payPending, false, "pedido de marketplace nunca e 'pendente' do link");
  assert.equal(ifood.paidUnsettled, false);
  assert.deepEqual(ifood.cancel, { kind: "partnerReject", partner: "IFOOD" });
  assert.equal(ifood.itemsCount, 2);

  const unknownPayment = cardOfAwaiting(
    { ...ifood.awaiting, payment: { methods: [{ method: "CASH", brand: null, prepaid: null, changeForCents: 10000 }] } },
    NOW,
  );
  assert.equal(unknownPayment.prepaid, false, "sem a marca de pago, cobra na entrega");
  // Pedido de marketplace nao tem dinheiro do link: nunca "pagamento pendente".
  assert.equal(unknownPayment.payPending, false, "marketplace a cobrar virou 'pendente' do link");

  const link = cardOfTicket(
    {
      id: "tk1",
      status: "PENDING_REVIEW",
      customerName: "Camila",
      customerPhone: "15991234567",
      customerNote: null,
      itemsSnapshot: [{ productId: "p", name: "Pudim", quantity: 1, unitPriceCents: 1500, note: null }],
      subtotalCents: 1500,
      totalCents: 1500,
      createdAt: minutesAgo(12),
      expiresAt: new Date(NOW + 5 * 60 * 60_000).toISOString(),
      channel: "TAKEAWAY",
      paymentIntent: "PIX_ONLINE",
    },
    NOW,
  );
  assert.equal(link.deadlineAt, null, "a validade do bilhete nao e prazo de aceite");
  assert.equal(link.kind, "takeaway");
  assert.equal(link.prepaid, true);
  assert.deepEqual(link.cancel, { kind: "linkReject" });
});

test("T6 quadro: sem duplicar, novos pelo prazo, atrasados primeiro", () => {
  const awaiting = {
    id: "o-ifood",
    code: "1",
    origin: "IFOOD",
    originRef: null,
    channel: "DELIVERY",
    customerName: "Ana",
    customerPhone: null,
    fulfillmentNote: null,
    subtotalCents: 1,
    totalCents: 1,
    createdAt: minutesAgo(2),
    items: [],
  };
  const board = buildBoard({
    orders: [
      order({ id: "o-ifood", status: "DRAFT", origin: "IFOOD" }),
      order({ id: "fresh", sentAt: minutesAgo(3) }),
      order({ id: "old", sentAt: minutesAgo(25) }),
      order({ id: "r1", status: "READY", kitchenTickets: [{ id: "k", status: "READY", readyAt: minutesAgo(2) }] }),
      order({ id: "r2", status: "READY", kitchenTickets: [{ id: "k2", status: "READY", readyAt: minutesAgo(9) }] }),
    ],
    awaiting: [awaiting],
    tickets: [],
    now: NOW,
  });
  assert.deepEqual(board.novos.map((card) => card.key), ["awaiting:o-ifood"]);
  assert.deepEqual(board.prep.map((card) => card.orderId), ["old", "fresh"]);
  assert.deepEqual(board.ready.map((card) => card.orderId), ["r2", "r1"], "pronto ha mais tempo primeiro");
});

test("T7 motoboys: fase do servidor, fila, livre e offline", () => {
  const board = buildBoard({ orders: [], awaiting: [], tickets: [], now: NOW });
  const courier = (id, status, isActive = true) => ({ id, name: `Moto ${id}`, status, isActive, vehicle: "MOTO", plate: null, phone: null, document: null, notes: null, activeCount: 0 });
  const dto = (id, status, courierId, runId = null, routeSeq = null) => ({
    id,
    version: 1,
    code: id,
    customerName: `Cliente ${id}`,
    status,
    courierId,
    runId,
    routeSeq,
    placedAt: minutesAgo(30),
    totalCents: 5000,
    addressLine: "Rua",
    paymentStatus: "PENDING",
    bill: null,
  });
  const panel = buildCourierPanel(
    {
      couriers: [
        courier("road", "ON_ROUTE"),
        courier("back", "ON_ROUTE"),
        courier("queue", "AVAILABLE"),
        courier("free", "AVAILABLE"),
        courier("off", "OFFLINE"),
        courier("gone", "AVAILABLE", false),
      ],
      deliveries: [
        dto("s2", "DISPATCHED", "road", "run-road", 2),
        dto("s1", "DELIVERED", "road", "run-road", 1),
        dto("q1", "ASSIGNED", "queue"),
        dto("b1", "DELIVERED", "back", "run-back", 1),
        dto("p1", "PENDING", null),
      ],
      runs: [
        { id: "run-road", courierId: "road", phase: "ON_ROUTE", stopIds: ["s1", "s2"], dispatchedAt: minutesAgo(10), returnDueAt: null, settlementPendingReason: null, collectedAt: null, collect: null },
        {
          id: "run-back",
          courierId: "back",
          phase: "RETURNING",
          stopIds: ["b1"],
          dispatchedAt: minutesAgo(40),
          returnDueAt: null,
          settlementPendingReason: null,
          collectedAt: null,
          collect: { eligible: true, blockers: [], expectedCashCents: 9590, cashSalesCents: 6590, changeFundCents: 3000, electronic: [], prepaidCents: 0, alreadySettledCents: 0, unknown: [], summaryVersion: "v1" },
        },
      ],
    },
    board,
  );
  const phases = Object.fromEntries(panel.blocks.map((block) => [block.courier.id, block.phase]));
  assert.deepEqual(phases, { back: "returning", queue: "queue", free: "free", road: "onRoute" });
  assert.deepEqual(
    panel.blocks.map((block) => block.courier.id),
    ["back", "queue", "free", "road"],
    "quem precisa de gente primeiro: recolher, depois quem sai, por ultimo quem esta na rua",
  );
  assert.equal(panel.offline, 1);
  const road = panel.blocks.find((block) => block.courier.id === "road");
  assert.deepEqual(road.stops.map((stop) => [stop.delivery.id, stop.done]), [["s1", true], ["s2", false]]);
  const back = panel.blocks.find((block) => block.courier.id === "back");
  assert.deepEqual(back.collect, { kind: "amount", cents: 9590 });
  assert.deepEqual(panel.pending.map((entry) => entry.id), [], "pendente sem cozinha pronta nao entra no despachar");
  assert.deepEqual(panel.counts, { free: 2, onRoute: 1, collect: 1 });
});

test("T8 selecao: so o que vale para TODOS", () => {
  const all = { accept: true, dispatch: true, assign: true, cancel: true };
  const newCard = { stage: "new", next: "accept", cancel: { kind: "linkReject" } };
  const ifoodNew = { stage: "new", next: "accept", cancel: { kind: "partnerReject", partner: "IFOOD" } };
  const ready = { stage: "ready", next: "dispatch", cancel: { kind: "void" } };
  const out = { stage: "courier", courierId: "c1", deliveryStatus: "DISPATCHED", next: null, cancel: { kind: "void" } };
  const queued = { stage: "courier", courierId: "c2", deliveryStatus: "ASSIGNED", next: null, cancel: { kind: "void" } };
  const cookingWithCourier = { stage: "prep", courierId: "c2", deliveryStatus: "ASSIGNED", next: null, cancel: { kind: "void" } };
  const leftStore = { stage: "courier", courierId: "c1", deliveryStatus: "DISPATCHED", next: null, cancel: { kind: "leftStore" } };
  const table = { stage: "ready", next: "serve", cancel: { kind: "table" } };

  assert.deepEqual(selectionActions([newCard, newCard], all), {
    accept: true, dispatch: false, swap: false, remove: false, cancel: true, cancelWhy: null,
  });
  assert.deepEqual(selectionActions([newCard, ifoodNew], all), {
    accept: true, dispatch: false, swap: false, remove: false, cancel: false, cancelWhy: "ifoodMany",
  });
  assert.equal(selectionActions([ifoodNew], all).cancel, true, "um iFood sozinho cancela");
  assert.deepEqual(selectionActions([ready, ready], all), {
    accept: false, dispatch: true, swap: false, remove: false, cancel: true, cancelWhy: null,
  });
  assert.deepEqual(selectionActions([out, queued], all), {
    accept: false, dispatch: false, swap: true, remove: true, cancel: true, cancelWhy: null,
  });
  assert.equal(selectionActions([ready, table], all).cancelWhy, "blocked");
  assert.equal(selectionActions([ready, leftStore], all).cancelWhy, "blocked", "na rua nao cancela em lote");
  assert.equal(selectionActions([cookingWithCourier, out], all).swap, true, "em preparo com motoboy tambem troca");
  assert.deepEqual(selectionActions([out], { ...all, assign: false }), {
    accept: false, dispatch: false, swap: false, remove: false, cancel: true, cancelWhy: null,
  });
  assert.deepEqual(selectionActions([], all).cancel, false);
});

test("T9 busca: nome, codigo, mesa e telefone so com digitos", () => {
  const card = cardOfOrder(order({ session: { table: { id: "t", code: "12", name: "Varanda" } } }), NOW);
  assert.equal(cardMatches(card, "renata"), true);
  assert.equal(cardMatches(card, "#101"), true);
  assert.equal(cardMatches(card, "varanda"), true);
  assert.equal(cardMatches(card, "98765 4321"), true, "telefone digitado com espaco");
  assert.equal(cardMatches(card, "(15) 9"), true, "DDD e comeco do numero");
  assert.equal(cardMatches(card, "777"), false, "numero que nao existe no pedido");
  assert.equal(cardMatches(card, "julia"), false);
  assert.equal(cardMatches(card, "   "), true);
});

test("T10 mesas: ordem do salao e quem chamou primeiro", () => {
  const table = (code, status, sortOrder) => ({ id: code, code, status, sortOrder, name: null });
  const summary = tablesSummary([
    table("10", "AVAILABLE", 10),
    table("2", "WAITING_PAYMENT", 2),
    table("1", "OCCUPIED", 1),
    table("3", "BLOCKED", 3),
  ]);
  assert.deepEqual(summary.sorted.map((entry) => entry.code), ["1", "2", "3", "10"]);
  assert.equal(summary.occupied, 2);
  assert.equal(summary.free, 1);
  assert.equal(summary.calling?.code, "2");
});

test("T11 recolher: a copia da Tela de Tudo le os MESMOS codigos de recusa de run-collect.ts", () => {
  const codes = (path) =>
    [...readFileSync(new URL(path, import.meta.url), "utf8").matchAll(/\b(IDEMPOTENCY_[A-Z_]+|DELIVERY_RUN_[A-Z_]+)\b/g)]
      .map((match) => match[1])
      .filter((code, index, all) => all.indexOf(code) === index)
      .sort();
  const original = codes("../components/delivery/run-collect.ts");
  assert.ok(original.length >= 8, `so ${original.length} codigos em run-collect.ts`);
  assert.deepEqual(codes("../features/tudo/tudo-collect.ts"), original);
});

test("T13 pausa do link: a chave escrita na Tela de Tudo e a dos editores de horario", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const settings = read("../components/settings/storefront-hours-state.ts");
  const tudo = read("../features/tudo/TudoScreen.tsx");
  const actions = read("../features/tudo/use-tudo-actions.ts");
  assert.match(settings, /openingHoursKey = \(branchId: string \| null\) =>\s*\["storefront-opening-hours", branchId\] as const;/);
  assert.match(tudo, /tudoOpeningHoursKey = \(branchId: string \| null\) =>\s*\["storefront-opening-hours", branchId\] as const;/);
  assert.match(actions, /setQueryData\(\["storefront-opening-hours", branchId\], snapshot\)/);
});

test("T12 recolher: um gesto, uma chave; a recusa definitiva troca a chave", async () => {
  const { createTudoCollectKeys, tudoCollectFailure } = await import("../features/tudo/tudo-collect.ts");
  const { ApiError } = await import("./api-error.ts");
  let n = 0;
  const keys = createTudoCollectKeys(() => `n${++n}`);
  const first = keys.key("run-1");
  assert.equal(keys.key("run-1"), first, "duplo toque e retentativa: mesma chave");
  assert.equal(first, "delivery.run.collect.run-1.n1");
  keys.settle("run-1");
  assert.equal(keys.key("run-1"), "delivery.run.collect.run-1.n2");
  const refused = (code) => new ApiError("x", 409, { code });
  assert.equal(tudoCollectFailure(refused("DELIVERY_RUN_SUMMARY_CHANGED")), "summaryChanged");
  assert.equal(tudoCollectFailure(refused("IDEMPOTENCY_COMMAND_PENDING")), "uncertain");
  assert.equal(tudoCollectFailure(new ApiError("x", 0, null)), "uncertain", "rede caiu: incerto, nunca recusa");
  assert.equal(tudoCollectFailure(refused("OUTRO")), "refused");
  assert.equal(tudoCollectFailure(new Error("x")), "refused");
});

test("T14 as regras copiadas respondem igual as originais (coluna, passe, aviso ao iFood)", async () => {
  const { activeColumnOf, passReleaseFor, readySignalFor } = await import("../features/tudo/tudo-model.ts");
  const { orderGroup } = await import("../components/orders/orders-next-action.ts");
  const { passReleaseOf, channelReadySignalApplies } = await import("../kds/kds-pass-release.ts");
  const COLUMN = {
    producao: "prep",
    agendados: "scheduled",
    prontos: "ready",
    rota: "route",
    concluidos: "closed",
    decidir: "partnerCancelled",
  };
  let compared = 0;
  for (const status of ["SENT", "IN_PREPARATION", "PARTIALLY_READY", "READY"]) {
    for (const origin of ["INTERNAL", "PUBLIC_LINK", "IFOOD"]) {
      for (const channel of ["COUNTER", "TAKEAWAY", "DELIVERY", "DINE_IN"]) {
        for (const deliveryStatus of [null, "PENDING", "ASSIGNED", "DISPATCHED", "DELIVERED", "CANCELLED"]) {
          for (const externalStatus of [null, "CONFIRMED", "RTP", "DSP", "DISPATCHED", "CON", "CANCELLED"]) {
            for (const deliveredBy of [null, "IFOOD", "MERCHANT"]) {
              for (const scheduled of [false, true]) {
                const order = {
                  status,
                  origin,
                  channel,
                  delivery: deliveryStatus ? { id: "d", status: deliveryStatus, courierId: null } : null,
                  channelLink: externalStatus || deliveredBy ? { externalStatus, deliveredBy } : null,
                };
                const group = orderGroup({
                  order,
                  deliveredBy,
                  scheduledAheadAt: scheduled ? "2026-11-08T00:00:00.000Z" : null,
                });
                assert.equal(
                  activeColumnOf(order, scheduled),
                  COLUMN[group],
                  JSON.stringify({ status, origin, channel, deliveryStatus, externalStatus, deliveredBy, scheduled }),
                );
                const release = { origin, channel, deliveryStatus, deliveredBy };
                assert.equal(passReleaseFor(release), passReleaseOf(release));
                const signal = { origin, channel, status, deliveredBy };
                assert.equal(readySignalFor(signal), channelReadySignalApplies(signal));
                compared += 1;
              }
            }
          }
        }
      }
    }
  }
  assert.equal(compared, 4 * 3 * 4 * 6 * 7 * 3 * 2);
});

test("T15 trocar motoboy: quem ja leva qualquer um dos pedidos nao e destino", () => {
  const board = buildBoard({ orders: [], awaiting: [], tickets: [], now: NOW });
  const courier = (id, status) => ({ id, name: `Moto ${id}`, status, isActive: true, vehicle: "MOTO", plate: null, phone: null, document: null, notes: null, activeCount: 0 });
  const overview = {
    couriers: [courier("a", "AVAILABLE"), courier("b", "AVAILABLE"), courier("c", "AVAILABLE")],
    deliveries: [],
    runs: [],
  };
  const panel = buildCourierPanel(overview, board);
  assert.deepEqual(courierChoices(overview, panel, ["a", "b"]).map((choice) => choice.courier.id), ["c"]);
  assert.deepEqual(courierChoices(overview, panel).map((choice) => choice.courier.id), ["a", "b", "c"]);
});

test("T16 entregue na porta: a folha comeca na forma que o cliente escolheu", () => {
  const door = (paymentMethod, extra = {}) => ({
    paymentStatus: "PENDING",
    paymentMethod,
    totalCents: 5_890,
    bill: { totalCents: 5_890, paidCents: 0, remainingCents: 5_890 },
    ...extra,
  });
  // Pix e vale escolhidos no painel (#513) ou no link: a folha ja vem neles.
  assert.equal(settleStartMethod(door("PIX_EXTERNAL")), "PIX_EXTERNAL");
  assert.equal(settleStartMethod(door("VOUCHER")), "VOUCHER");
  // Dinheiro, cartao (sem forma gravada) e entrega antiga: Dinheiro, como Entregas.
  assert.equal(settleStartMethod(door("CASH")), "CASH");
  assert.equal(settleStartMethod(door(null)), "CASH");
  // Conta paga, ou nada a cobrar: "Ja estava pago", qualquer que seja a forma.
  assert.equal(settleStartMethod(door("PIX_EXTERNAL", { paymentStatus: "PREPAID" })), "PREPAID");
  assert.equal(
    settleStartMethod(door("CASH", { bill: { totalCents: 5_890, paidCents: 5_890, remainingCents: 0 } })),
    "PREPAID",
  );
  // Sem conta vinculada vale o total do pedido.
  assert.equal(settleStartMethod(door("VOUCHER", { bill: null })), "VOUCHER");
});

test("8/43: o cartao do pouso vai primeiro na coluna (todo canal, inclusive a Mesa) e so enquanto pousa", () => {
  // Quatro atrasados na cozinha e o pedido recem-lancado na Mesa 09.
  const late = [1, 2, 3, 4].map((n) => order({ id: `late${n}`, code: `#L${n}`, sentAt: minutesAgo(40 + n), createdAt: minutesAgo(41 + n) }));
  const mesa = order({
    id: "m9",
    code: "#M09",
    channel: "DINE_IN",
    sentAt: minutesAgo(0),
    createdAt: minutesAgo(1),
    session: { id: "s9", table: { id: "t9", code: "09", name: null }, bill: null },
  });
  const plain = buildBoard({ orders: [...late, mesa], awaiting: [], tickets: [], now: NOW });
  assert.equal(plain.prep.at(-1).key, "order:m9", "sem pouso, o recem-lancado fica atras dos atrasados");
  const landed = buildBoard({ orders: [...late, mesa], awaiting: [], tickets: [], now: NOW, landedKey: "order:m9" });
  assert.deepEqual(
    landed.prep.map((card) => card.key),
    ["order:m9", "order:late4", "order:late3", "order:late2", "order:late1"],
    "o pouso nao foi para o topo (ou mexeu na ordem dos outros)",
  );
  // Pouso de um pedido fora das colunas nao mexe em nada.
  const other = buildBoard({ orders: [...late, mesa], awaiting: [], tickets: [], now: NOW, landedKey: "order:outro" });
  assert.deepEqual(other.prep.map((card) => card.key), plain.prep.map((card) => card.key));
});

test("8/43: a Tela de Tudo passa o pouso ao quadro e, no retrato, vai a Preparando", () => {
  const screen = readFileSync(new URL("../features/tudo/TudoScreen.tsx", import.meta.url), "utf8");
  assert.match(screen, /buildBoard\(\{[\s\S]*?landedKey: actions\.landed,[\s\S]*?\}\)/);
  assert.match(screen, /actions\.land\(`order:\$\{outcome\.orderId\}`, outcome\.tone, outcome\.feedback\);\s*setMobileTab\("prep"\);/);
  // Fora da pagina da coluna (mais de TUDO_ORDERS_LIMIT na cozinha), o pedido
  // do pouso e buscado sozinho e entra no quadro.
  assert.match(screen, /queryKey: \["orders", "tudo", "landed", landedOrderId\],/);
  assert.match(screen, /enabled: ordersOn && landedMissing,/);
  assert.match(screen, /const orders = useMemo\(\(\) => \(landedOrder \? \[\.\.\.listed, landedOrder\] : listed\), \[landedOrder, listed\]\);/);
});

/*
 * T17-T19 (14/11/2026): O DINHEIRO DO LINK. Antes a Tela de Tudo chamava de
 * "ja pago" o Pix do link pela forma escolhida, sem o dinheiro, e mandava
 * cobrar na porta ("cobrar na entrega", "falta", "Receber") o pedido ja pago no
 * link cuja conta ainda nao tinha registrado o pagamento: cobranca em dobro.
 */
const linkTicket = (overrides = {}) => ({
  id: "tk9",
  status: "PENDING_REVIEW",
  customerName: "Bia",
  customerPhone: null,
  customerNote: null,
  itemsSnapshot: [{ productId: "p", name: "Pizza", quantity: 1, unitPriceCents: 5000, note: null }],
  subtotalCents: 5000,
  totalCents: 5000,
  createdAt: minutesAgo(2),
  expiresAt: new Date(NOW + 60 * 60_000).toISOString(),
  channel: "DELIVERY",
  ...overrides,
});

test("T17 ticket do link: Pix sem o dinheiro e pendente, nunca 'ja pago'", () => {
  const pending = cardOfTicket(linkTicket({ paymentIntent: "PIX_ONLINE", onlinePaid: false }), NOW);
  assert.equal(pending.prepaid, false, "Pix sem o dinheiro virou 'ja pago'");
  assert.equal(pending.payPending, true);
  assert.equal(pending.paidCents, 0);

  const paid = cardOfTicket(linkTicket({ paymentIntent: "CARD_ONLINE", onlinePaid: true }), NOW);
  assert.equal(paid.prepaid, true);
  assert.equal(paid.payPending, false);
  assert.equal(paid.paidCents, 5000);

  const oldApi = cardOfTicket(linkTicket({ paymentIntent: "PIX_ONLINE" }), NOW);
  assert.equal(oldApi.prepaid, true, "API antiga (sem o campo) fica como era");
  assert.equal(oldApi.payPending, false);

  const door = cardOfTicket(linkTicket({ paymentIntent: "CASH_ON_DELIVERY", onlinePaid: null }), NOW);
  assert.equal(door.prepaid, false);
  assert.equal(door.payPending, false);
});

const pix = (onlinePaid) => ({ paymentIntent: "PIX_ONLINE", cashTenderedCents: null, onlinePaid });
const linkOrder = (linkPayment, bill, extra = {}) =>
  order({ origin: "PUBLIC_LINK", channel: "DELIVERY", status: "READY", linkPayment, bill, delivery: delivery("PENDING"), ...extra });
const billOf = (status, paidCents, totalCents = 4190) => ({ id: "bill", status, totalCents, paidCents });

test("T18 pedido do link aceito: pago no link nunca e cobrado; Pix sem o dinheiro fica pendente", () => {
  // Pago no link, conta ainda sem o registro: pago, sem "falta" nem "Receber".
  for (const channel of ["DELIVERY", "TAKEAWAY"]) {
    const unsettled = cardOfOrder(linkOrder(pix(true), billOf("OPEN", 0), { channel }), NOW);
    assert.equal(unsettled.prepaid, true, `${channel}: pago no link virou 'cobrar'`);
    assert.equal(unsettled.payPending, false);
    assert.equal(counterOwes(unsettled), false, `${channel}: pago no link ficou devendo`);
    assert.equal(unsettled.remainingCents, 4190, "a conta nao e reescrita, so lida");
    assert.equal(unsettled.paidUnsettled, true, `${channel}: pago sem registro sem o alerta`);
  }
  const settled = cardOfOrder(linkOrder(pix(true), billOf("PAID", 4190)), NOW);
  assert.equal(settled.prepaid, true);
  assert.equal(settled.paidUnsettled, false, "conta quitada nao e 'conferir'");

  // Pix sem o dinheiro e a conta devendo: pendente, nunca "pago".
  for (const channel of ["DELIVERY", "TAKEAWAY"]) {
    const pending = cardOfOrder(linkOrder(pix(false), billOf("OPEN", 0), { channel }), NOW);
    assert.equal(pending.prepaid, false, `${channel}: Pix sem o dinheiro virou 'pago'`);
    assert.equal(pending.payPending, true, `${channel}: Pix sem o dinheiro nao ficou pendente`);
    assert.equal(pending.paidUnsettled, false);
  }
  // Pagaram no caixa: a conta quitada manda.
  const paidAtCounter = cardOfOrder(linkOrder(pix(false), billOf("OPEN", 4190)), NOW);
  assert.equal(paidAtCounter.prepaid, true);
  assert.equal(paidAtCounter.payPending, false);

  // Como antes: conta encerrada com saldo, conta perdoada, mesa, forma da
  // porta, API antiga e pedido da casa.
  const closed = cardOfOrder(linkOrder(pix(true), billOf("CLOSED", 0)), NOW);
  assert.equal(closed.prepaid, false);
  assert.equal(closed.payPending, false);
  const forgiven = cardOfOrder(linkOrder(pix(false), billOf("CANCELLED", 0)), NOW);
  assert.equal(forgiven.prepaid, false);
  assert.equal(forgiven.payPending, false);
  const table = cardOfOrder(linkOrder(pix(true), billOf("OPEN", 0), { channel: "DINE_IN", delivery: null }), NOW);
  assert.equal(table.prepaid, false);
  assert.equal(table.payPending, false);
  const door = cardOfOrder(
    linkOrder({ paymentIntent: "CASH_ON_DELIVERY", cashTenderedCents: 5000, onlinePaid: null }, billOf("OPEN", 0)),
    NOW,
  );
  assert.equal(door.prepaid, false);
  assert.equal(door.payPending, false);
  const oldApi = cardOfOrder(linkOrder(undefined, billOf("OPEN", 0)), NOW);
  assert.equal(oldApi.prepaid, false);
  assert.equal(oldApi.payPending, false);
  const house = cardOfOrder(order(), NOW);
  assert.equal(house.prepaid, false);
  assert.equal(house.payPending, false);
});

test("T19 a copia do dinheiro do link responde igual a regra do carimbo de Pedidos", async () => {
  const { orderLinkPaymentStamp, ticketLinkPaymentStamp } = await import("../components/orders/link-payment.ts");
  const asMoney = (stamp) =>
    !stamp
      ? null
      : stamp.kind === "PAID_LINK" || stamp.kind === "PAID_UNSETTLED"
        ? "paid"
        : stamp.kind === "ONLINE_PENDING"
          ? "pending"
          : null;
  const intents = ["PIX_ONLINE", "CARD_ONLINE", "CASH_ON_DELIVERY", "CARD_ON_DELIVERY", "PIX_ON_DELIVERY", "VOUCHER_ON_DELIVERY"];
  const flags = [true, false, null, undefined];
  const bills = [
    null,
    billOf("OPEN", 0),
    billOf("OPEN", 1000),
    billOf("OPEN", 4190),
    billOf("OPEN", -50),
    billOf("OPEN", 0, 0),
    billOf("PAYMENT_REQUESTED", 0),
    billOf("PAID", 4190),
    billOf("CLOSED", 0),
    billOf("CLOSED", 4190),
    billOf("CANCELLED", 0),
    billOf("CANCELLED", 4190),
    { totalCents: 4190, paidCents: 0 },
  ];
  const channels = ["DELIVERY", "TAKEAWAY", "DINE_IN", "COUNTER", null];
  let cases = 0;
  const kinds = new Set();
  for (const intent of intents) {
    for (const onlinePaid of flags) {
      for (const b of bills) {
        for (const channel of channels) {
          const linkPayment = { paymentIntent: intent, cashTenderedCents: intent === "CASH_ON_DELIVERY" ? 5000 : null, onlinePaid };
          const expected = asMoney(orderLinkPaymentStamp({ linkPayment, bill: b, cancelled: false, channel }));
          const got = linkMoneyOfOrder({ linkPayment, channel }, b);
          assert.equal(got, expected, JSON.stringify({ intent, onlinePaid, bill: b, channel }));
          kinds.add(String(expected));
          cases += 1;
        }
      }
    }
  }
  for (const linkPayment of [null, undefined]) {
    const expected = asMoney(orderLinkPaymentStamp({ linkPayment, bill: billOf("OPEN", 0), cancelled: false, channel: "DELIVERY" }));
    assert.equal(linkMoneyOfOrder({ linkPayment, channel: "DELIVERY" }, billOf("OPEN", 0)), expected);
  }
  for (const paymentIntent of [...intents, null, undefined]) {
    for (const onlinePaid of flags) {
      const expected = asMoney(ticketLinkPaymentStamp({ paymentIntent, onlinePaid }));
      assert.equal(linkMoneyOfTicket({ paymentIntent, onlinePaid }), expected, JSON.stringify({ paymentIntent, onlinePaid }));
      cases += 1;
    }
  }
  assert.ok(cases > 1000, "a matriz encolheu");
  assert.deepEqual([...kinds].sort(), ["null", "paid", "pending"], "a matriz nao passa pelos tres estados");
});

test("T20 entregar ao cliente: o pago no link vai direto, sem a folha que avisa saldo", () => {
  const screen = readFileSync(new URL("../features/tudo/TudoScreen.tsx", import.meta.url), "utf8");
  const routes =
    screen.match(/card\.kind !== "table" && !card\.prepaid && card\.remainingCents !== null && card\.remainingCents > 0/g) ?? [];
  assert.equal(routes.length, 2, "os dois caminhos do Entregar (cartao e folha) tem de olhar o pago");
  assert.doesNotMatch(screen, /card\.kind !== "table" && card\.remainingCents !== null/);
});

/*
 * T21-T33 (15/11/2026): O PRONTO PELO TEMPO. O relogio nunca grava pronto e
 * nunca leva um pedido a Prontos, ao Despachar nem ao "Despachar N" (T24).
 * As expectativas sao escritas a mao a partir da espec. (2.3, 2.4, 2.6, 3.1 e
 * 5) e da fixture do servidor (T33), nunca "o que o modulo calcula".
 */
const MIN = 60_000;
const iso = (minutes) => new Date(NOW + minutes * MIN).toISOString();
const KITCHEN = { id: "s-k", name: "Cozinha", type: "KITCHEN" };
const BAR = { id: "s-b", name: "Bar", type: "BAR" };
const CLOCK = { mode: "clock", lateAfterMs: LATE_AFTER_MS };
const KITCHEN_MODE = { mode: "kitchen", lateAfterMs: LATE_AFTER_MS };

/** Uma comanda viva: entrou em `start`, deve estar pronta em `due`, prazo em `deadline` (min a partir de NOW). */
function kt(id, start, due, deadline, extra = {}) {
  return {
    id,
    tenantId: "t",
    branchId: "b",
    orderId: "o",
    kitchenStationId: KITCHEN.id,
    status: "IN_PREPARATION",
    priority: 0,
    createdAt: iso(start),
    readyDueAt: due === null ? null : iso(due),
    readyDeadlineAt: deadline === null ? null : iso(deadline),
    kitchenStation: KITCHEN,
    ...extra,
  };
}

/** Entrega da casa no relogio, com uma comanda da cozinha. */
function timed(id, [start, due, deadline], extra = {}) {
  return order({
    id,
    channel: "DELIVERY",
    sentAt: iso(start),
    createdAt: iso(start - 1),
    delivery: { ...delivery("PENDING"), id: `d-${id}` },
    kitchenTickets: [kt(`k-${id}`, start, due, deadline)],
    ...extra,
  });
}

/** Os seis pontos do tempo: [entrou, deve estar pronto, prazo], em min a partir de NOW. */
const AT = {
  off: [-20, null, null],
  fire: [-20, 20, 40],
  near: [-37, 3, 23],
  due: [-41, -1, 19],
  overdue: [-65, -25, -5],
  recheck: [-61, 4, -1],
};

test("T21 estados: o relogio de cada pedido e o ponto do tempo (off, fogo, chegando, deve, passou, confere)", () => {
  for (const [expected, times] of Object.entries(AT)) {
    const card = cardOfOrder(timed("o", times), NOW, CLOCK);
    assert.equal(card.due, expected, expected);
    assert.equal(card.stage, "prep", `${expected}: o relogio nao muda a coluna`);
    assert.equal(card.next, null, `${expected}: Preparando continua sem proximo passo (T1)`);
    assert.equal(card.confirmable, expected !== "off", expected);
  }
  // Na fronteira ja conta, como o servidor.
  const edge = clockOfOrder(timed("o", [-40, 0, 20]), NOW);
  assert.equal(dueOf(edge, NOW), "due");
  assert.equal(dueOf(edge, NOW - 1), "near");
  // Minimo igual ao maximo: nunca "deve estar pronto" (sem "passou 0 min").
  const flat = clockOfOrder(timed("o", [-40, 0, 0]), NOW);
  assert.equal(dueOf(flat, NOW - 1), "near");
  assert.equal(dueOf(flat, NOW), "overdue");
  // Chegando: 5 min; com o minimo abaixo de 10 min, a metade dele.
  const usual = clockOfOrder(timed("o", [-35, 5, 25]), NOW);
  assert.equal(usual.nearMs, 5 * MIN);
  assert.equal(dueOf(usual, NOW), "near");
  const short = clockOfOrder(timed("o", [-3, 6, 20]), NOW);
  assert.equal(short.nearMs, 4.5 * MIN, "minimo de 9 min: chegando aos 4,5");
  assert.equal(dueOf(short, NOW), "fire");
  assert.equal(dueOf(short, NOW + 2 * MIN), "near");

  // Fora do relogio. Uma viva sem prazo tira o pedido inteiro.
  const ticked = [kt("k1", -41, -1, 19)];
  const off = {
    mesa: order({ channel: "DINE_IN", tableSessionId: "s1", kitchenTickets: ticked }),
    salaoDoCanal: order({ origin: "IFOOD", channel: "DINE_IN", kitchenTickets: ticked }),
    semComanda: order({ channel: "DELIVERY", kitchenTickets: [] }),
    semPrazo: order({ channel: "DELIVERY", kitchenTickets: [kt("k1", -20, null, null)] }),
    metadeSemPrazo: order({ channel: "DELIVERY", kitchenTickets: [...ticked, kt("k2", -20, null, null)] }),
    agendadoFuturo: order({
      origin: "IFOOD",
      channel: "DELIVERY",
      status: "SENT",
      channelLink: { preparationStartAt: iso(30) },
      kitchenTickets: ticked,
    }),
    todasProntas: order({
      channel: "DELIVERY",
      kitchenTickets: [kt("k1", -41, -1, 19, { status: "READY", readyAt: iso(-2) })],
    }),
  };
  for (const [name, entry] of Object.entries(off)) {
    assert.equal(clockOfOrder(entry, NOW), null, name);
    const card = cardOfOrder(entry, NOW, CLOCK);
    assert.equal(card.due, "off", name);
    assert.equal(card.inGroup, false, name);
    assert.equal(card.confirmable, false, name);
  }
  // Cancelado pelo parceiro, cancelamento pedido e cliente pedindo: fora do
  // relogio, fora do grupo e sem confirmar, mesmo passado do prazo.
  const cancelled = {
    peloParceiro: timed("o", AT.overdue, { origin: "IFOOD", channelLink: { externalStatus: "CAN" } }),
    pedidoAoParceiro: timed("o", AT.overdue, {
      origin: "IFOOD",
      channelLink: { externalStatus: "CONFIRMED", cancellation: { state: "REQUESTED" } },
    }),
    clientePedindo: timed("o", AT.overdue, {
      origin: "IFOOD",
      channelLink: {
        externalStatus: "CONFIRMED",
        consumerCancellation: { state: "PENDING", pending: true, requestedAt: iso(-1), expiresAt: null },
      },
    }),
  };
  for (const [name, entry] of Object.entries(cancelled)) {
    const card = cardOfOrder(entry, NOW, CLOCK);
    assert.equal(card.stage, "prep", name);
    assert.equal(card.due, "off", name);
    assert.equal(card.inGroup, false, name);
    assert.equal(card.confirmable, false, name);
  }

  // Acrescimo: a comanda nova segura o pedido, e o cartao diz desde quando.
  const added = clockOfOrder(
    order({
      channel: "DELIVERY",
      kitchenTickets: [kt("k1", -30, 10, 30, { status: "READY", readyAt: iso(-5) }), kt("k2", -10, 30, 50)],
    }),
    NOW,
  );
  assert.equal(added.dueAt, NOW + 30 * MIN);
  assert.equal(added.deadlineAt, NOW + 50 * MIN);
  assert.equal(added.startAt, NOW - 10 * MIN);
  assert.equal(added.addedAt, NOW - 10 * MIN);
  assert.equal(clockOfOrder(timed("o", AT.fire), NOW).addedAt, null, "sem acrescimo");
  // Agendado que chegou sem tempo de preparo: ja nasce "deve estar pronto".
  const noPrep = cardOfOrder(timed("o", [-2, -2, 18]), NOW, CLOCK);
  assert.equal(noPrep.clock.noPrep, true);
  assert.equal(noPrep.due, "due");
  assert.equal(clockOfOrder(timed("o", AT.fire), NOW).noPrep, false);

  // Fim dos 20 min fixos: no relogio, atrasado e passar do prazo; fora dele,
  // o "Pedido atrasado apos" da filial (20 de fabrica).
  assert.equal(cardOfOrder(timed("o", AT.fire), NOW, CLOCK).late, false, "no fogo ha 20 min nao e atraso");
  assert.equal(cardOfOrder(timed("o", AT.overdue), NOW, CLOCK).late, true);
  const counter = order({ sentAt: minutesAgo(25) });
  assert.equal(cardOfOrder(counter, NOW).late, true, "20 min de fabrica");
  assert.equal(cardOfOrder(counter, NOW, { mode: "clock", lateAfterMs: 30 * MIN }).late, false, "a filial disse 30");

  // A consulta do relogio vira o modo e o atraso; sem ela, o de antes.
  assert.deepEqual(DEFAULT_READY_CLOCK, { mode: "kitchen", lateAfterMs: 20 * MIN });
  assert.deepEqual(readyClockConfigOf(null), DEFAULT_READY_CLOCK);
  assert.deepEqual(readyClockConfigOf({ authority: "TIME_CONFIRM", lateAfterMinutes: 25 }), {
    mode: "clock",
    lateAfterMs: 25 * MIN,
  });
  assert.deepEqual(readyClockConfigOf({ authority: "KITCHEN_SCREEN", lateAfterMinutes: 0 }), {
    mode: "kitchen",
    lateAfterMs: 20 * MIN,
  });
});

test("T22 grupo: sem tela sobe 'deve estar pronto' e 'passou do prazo'; com tela, so 'passou do prazo'", () => {
  const expected = {
    clock: { off: false, fire: false, near: false, due: true, overdue: true, recheck: false },
    kitchen: { off: false, fire: false, near: false, due: false, overdue: true, recheck: false },
  };
  for (const [mode, table] of Object.entries(expected)) {
    for (const [due, inGroup] of Object.entries(table)) {
      const card = cardOfOrder(timed("o", AT[due]), NOW, { mode, lateAfterMs: LATE_AFTER_MS });
      assert.equal(card.inGroup, inGroup, `${mode}/${due}`);
      assert.equal(inGroupOf(card, mode), inGroup, `${mode}/${due} (inGroupOf)`);
    }
  }
  // O quadro passa o modo ao cartao; sem a consulta vale o modo com tela.
  const orders = [timed("a", AT.due)];
  const first = (clock) => buildBoard({ orders, awaiting: [], tickets: [], now: NOW, clock }).prep[0].inGroup;
  assert.equal(first(CLOCK), true);
  assert.equal(first(KITCHEN_MODE), false);
  assert.equal(first(undefined), false);
  // Nunca sobe com cancelamento, mesmo passado do prazo.
  const late = cardOfOrder(timed("o", AT.overdue), NOW, CLOCK);
  assert.equal(inGroupOf({ ...late, cancelRequested: true }, "clock"), false);
  assert.equal(inGroupOf({ ...late, cancelledByPartner: true }, "clock"), false);
  const customer = { ...late, order: { ...late.order, channelLink: { consumerCancellation: { pending: true } } } };
  assert.equal(inGroupOf(customer, "clock"), false);
});

test("T23 ordem de Preparando: passou -> deve -> fogo -> fora (o balde fora e o comparador antigo)", () => {
  const orders = [
    order({ id: "I", sentAt: iso(-2), createdAt: iso(-3) }),
    timed("E", [-30, 10, 30]),
    timed("C", [-48, -8, 12]),
    order({ id: "H", sentAt: iso(-30), createdAt: iso(-31) }),
    timed("B", [-65, -25, -5]),
    timed("G", [-61, 4, -1]),
    timed("D", [-42, -2, 18]),
    order({ id: "J", sentAt: iso(-45), createdAt: iso(-46) }),
    timed("F", [-37, 3, 23]),
    timed("A", [-70, -30, -10]),
  ];
  const board = (extra = {}) => buildBoard({ orders, awaiting: [], tickets: [], now: NOW, clock: CLOCK, ...extra });
  const ids = (built) => built.prep.map((card) => card.orderId);
  const grouped = (built) => built.prep.filter((card) => card.inGroup).map((card) => card.orderId);
  // Passou do prazo pelo prazo mais antigo; deve estar pronto por quem venceu
  // primeiro; o fogo por quem vence primeiro (o +5 depois do prazo e fogo).
  assert.deepEqual(ids(board()), ["A", "B", "C", "D", "F", "G", "E", "J", "H", "I"]);
  assert.deepEqual(grouped(board()), ["A", "B", "C", "D"]);
  // Com tela: o K2 nao sobe; fica no lugar, primeiro do fogo.
  const kitchen = board({ clock: KITCHEN_MODE });
  assert.deepEqual(ids(kitchen), ["A", "B", "C", "D", "F", "G", "E", "J", "H", "I"]);
  assert.deepEqual(grouped(kitchen), ["A", "B"]);
  // O balde fora responde igual ao comparador de antes.
  const off = board().prep.filter((card) => card.due === "off");
  const legacy = [...off].sort((a, b) => Number(b.late) - Number(a.late) || a.at - b.at);
  assert.deepEqual(off.map((card) => card.key), legacy.map((card) => card.key));
  // O pouso do Novo pedido fica acima do grupo.
  assert.deepEqual(ids(board({ landedKey: "order:I" })), ["I", "A", "B", "C", "D", "F", "G", "E", "J", "H"]);
  // O recusado vai ao topo do grupo; o adiado e o primeiro do fogo.
  assert.deepEqual(
    ids(board({ hints: { failTop: new Set(["order:D"]) } })),
    ["D", "A", "B", "C", "F", "G", "E", "J", "H", "I"],
  );
  assert.deepEqual(
    ids(board({ hints: { snoozedFirst: new Set(["order:E"]) } })),
    ["A", "B", "C", "D", "E", "F", "G", "J", "H", "I"],
  );
  // O +5 segura o lugar: o cartao fica no grupo, onde estava, sem confirmar.
  const before = board().byKey.get("order:E");
  const holdPrep = new Map([["order:E", { due: "due", clock: { ...before.clock, dueAt: NOW - 9 * MIN } }]]);
  const held = board({ hints: { holdPrep } });
  assert.deepEqual(ids(held), ["A", "B", "E", "C", "D", "F", "G", "J", "H", "I"]);
  assert.equal(held.byKey.get("order:E").inGroup, true);
  assert.equal(held.byKey.get("order:E").confirmable, false, "segurando o lugar nao confirma");
  // Prontos: os recem-confirmados no topo, na ordem do toque.
  const readyOrders = [
    order({ id: "r1", status: "READY", kitchenTickets: [{ id: "x1", status: "READY", readyAt: iso(-9) }] }),
    order({ id: "r2", status: "READY", kitchenTickets: [{ id: "x2", status: "READY", readyAt: iso(-2) }] }),
    order({ id: "r3", status: "READY", kitchenTickets: [{ id: "x3", status: "READY", readyAt: iso(-5) }] }),
  ];
  const ready = (hints) =>
    buildBoard({ orders: readyOrders, awaiting: [], tickets: [], now: NOW, hints }).ready.map((card) => card.orderId);
  assert.deepEqual(ready(undefined), ["r1", "r3", "r2"]);
  assert.deepEqual(ready({ readyTop: ["order:r2", "order:r3", "order:sumiu"] }), ["r2", "r3", "r1"]);
});

test("T24 o relogio nunca leva a Prontos, ao Despachar nem ao 'Despachar N' (due x modo x 12 fluxos x motoboy)", () => {
  const FLOWS = {
    linkTakeaway: { origin: "PUBLIC_LINK", channel: "TAKEAWAY" },
    linkDelivery: { origin: "PUBLIC_LINK", channel: "DELIVERY" },
    ifoodTakeaway: { origin: "IFOOD", channel: "TAKEAWAY" },
    ifoodOwn: { origin: "IFOOD", channel: "DELIVERY", deliveredBy: "MERCHANT" },
    ifoodCourier: { origin: "IFOOD", channel: "DELIVERY", deliveredBy: "IFOOD" },
    ninetyNineTakeaway: { origin: "NINETYNINE_FOOD", channel: "TAKEAWAY" },
    ninetyNineOwn: { origin: "NINETYNINE_FOOD", channel: "DELIVERY", deliveredBy: "MERCHANT" },
    ninetyNineCourier: { origin: "NINETYNINE_FOOD", channel: "DELIVERY", deliveredBy: "99FOOD" },
    houseTakeaway: { origin: "INTERNAL", channel: "TAKEAWAY" },
    houseDelivery: { origin: "INTERNAL", channel: "DELIVERY" },
    counter: { origin: "INTERNAL", channel: "COUNTER" },
    table: { origin: "INTERNAL", channel: "DINE_IN", tableSessionId: "s1" },
  };
  const all = { accept: true, dispatch: true, assign: true, cancel: true };
  const courier = { id: "c1", name: "Moto c1", status: "AVAILABLE", isActive: true, vehicle: "MOTO", plate: null, phone: null, document: null, notes: null, activeCount: 0 };
  const dto = (status, courierId) => ({
    id: "d1",
    version: 1,
    code: "E1",
    customerName: "Cliente",
    status,
    courierId,
    runId: null,
    routeSeq: null,
    placedAt: iso(-30),
    totalCents: 5000,
    addressLine: "Rua",
    paymentStatus: "PENDING",
    bill: null,
  });
  const seenDue = new Set();
  let compared = 0;
  for (const [due, times] of Object.entries(AT)) {
    for (const mode of ["clock", "kitchen"]) {
      for (const [flow, shape] of Object.entries(FLOWS)) {
        for (const withCourier of [false, true]) {
          for (const status of ["SENT", "IN_PREPARATION", "PARTIALLY_READY"]) {
            const isDelivery = shape.channel === "DELIVERY";
            const tickets = [kt("k-live", times[0], times[1], times[2], { status: status === "SENT" ? "OPEN" : "IN_PREPARATION" })];
            if (status === "PARTIALLY_READY") {
              tickets.push(kt("k-bar", times[0], -50, -50, { status: "READY", readyAt: iso(-40), kitchenStation: BAR, kitchenStationId: BAR.id }));
            }
            const entry = order({
              id: "o24",
              origin: shape.origin,
              channel: shape.channel,
              tableSessionId: shape.tableSessionId ?? null,
              status,
              sentAt: iso(times[0]),
              createdAt: iso(times[0] - 1),
              delivery: isDelivery ? delivery(withCourier ? "ASSIGNED" : "PENDING", withCourier ? "c1" : null) : null,
              channelLink: shape.deliveredBy ? { deliveredBy: shape.deliveredBy, externalStatus: "CONFIRMED" } : null,
              kitchenTickets: tickets,
            });
            const tag = JSON.stringify({ due, mode, flow, withCourier, status });
            const board = buildBoard({ orders: [entry], awaiting: [], tickets: [], now: NOW, clock: { mode, lateAfterMs: LATE_AFTER_MS } });
            const card = board.byKey.get("order:o24");
            assert.equal(card.flow, flow, tag);
            assert.equal(card.stage, "prep", tag);
            assert.equal(card.next, null, tag);
            assert.deepEqual(board.prep.map((item) => item.key), ["order:o24"], tag);
            assert.equal(board.ready.length, 0, tag);
            assert.equal(selectionActions([card], all).dispatch, false, tag);
            seenDue.add(card.due);
            if (isDelivery) {
              const panel = buildCourierPanel(
                { couriers: [courier], deliveries: [dto(withCourier ? "ASSIGNED" : "PENDING", withCourier ? "c1" : null)], runs: [] },
                board,
              );
              assert.equal(panel.pending.length, 0, `${tag}: entrou no Despachar`);
              if (withCourier) {
                const block = panel.blocks.find((item) => item.courier.id === "c1");
                assert.equal(block.queue.length, 1, tag);
                assert.equal(readyQueueCount(block.queue), 0, `${tag}: contou no "Despachar N"`);
                assert.notEqual(stopReadinessOf(block.queue[0]), "ready", tag);
              }
            }
            compared += 1;
          }
        }
      }
    }
  }
  assert.equal(compared, 6 * 2 * 12 * 2 * 3);
  assert.deepEqual([...seenDue].sort(), ["due", "fire", "near", "off", "overdue", "recheck"], "a matriz nao passa por todos os pontos do tempo");

  // A parada conta no "Despachar N" so quando a cozinha ja deu pronto.
  const stop = (card, extra = {}) => ({ delivery: { id: "d", kitchenState: null, ...extra }, card, done: false });
  assert.equal(stopReadinessOf(stop({ stage: "courier" })), "ready");
  assert.equal(stopReadinessOf(stop({ stage: "prep", due: "overdue" })), "due");
  assert.equal(stopReadinessOf(stop({ stage: "prep", due: "due" })), "due");
  assert.equal(stopReadinessOf(stop({ stage: "prep", due: "fire" })), "cooking");
  assert.equal(stopReadinessOf(stop(null, { kitchenState: "READY" })), "ready");
  assert.equal(stopReadinessOf(stop(null)), "unknown");
  assert.equal(
    readyQueueCount([stop({ stage: "courier" }), stop({ stage: "prep", due: "due" }), { ...stop({ stage: "courier" }), done: true }, stop(null)]),
    1,
  );
});

test("T25 'Confirmar os N' conta so o que esta a vista e esta pessoa confirma; o '+ N' separa grupo e resto", () => {
  const withBar = timed("B", AT.overdue);
  withBar.kitchenTickets.push(kt("k-b-bar", -65, -60, -60, { kitchenStation: BAR, kitchenStationId: BAR.id }));
  const board = buildBoard({
    orders: [timed("A", [-70, -30, -10]), withBar, timed("C", AT.due), timed("E", AT.fire), order({ id: "H", sentAt: iso(-30) })],
    awaiting: [],
    tickets: [],
    now: NOW,
    clock: CLOCK,
  });
  const ids = (cards) => cards.map((card) => card.orderId);
  const hidden = new Set(["order:C", "order:E"]);
  const both = { kitchen: true, bar: true };
  assert.deepEqual(ids(visibleBatch(board.prep, hidden, both)), ["A", "B"]);
  assert.deepEqual(ids(visibleBatch(board.prep, hidden, { kitchen: true, bar: false })), ["A"], "sem o bar, o pedido com bebida fica fora");
  assert.deepEqual(ids(visibleBatch(board.prep, hidden, { kitchen: false, bar: false })), []);
  assert.deepEqual(ids(visibleBatch(board.prep, new Set(), both)), ["A", "B", "C"], "nada escondido: o grupo inteiro, sem o fogo");
  assert.deepEqual(hiddenSplit(board.prep, hidden), { group: 1, rest: 1 });
  assert.deepEqual(hiddenSplit(board.prep, new Set(["order:H"])), { group: 0, rest: 1 });
  // O cartao segurando o lugar (+5) nao entra no lote.
  const a = board.byKey.get("order:A");
  const held = buildBoard({
    orders: [timed("A", [-70, -30, -10]), timed("C", AT.due)],
    awaiting: [],
    tickets: [],
    now: NOW,
    clock: CLOCK,
    hints: { holdPrep: new Map([["order:A", { due: a.due, clock: a.clock }]]) },
  });
  assert.deepEqual(ids(visibleBatch(held.prep, new Set(), both)), ["C"]);
  // A permissao de cada praca viva.
  const b = board.byKey.get("order:B");
  assert.equal(confirmWhyOf(b, { kitchen: true, bar: false }), "bar");
  assert.equal(confirmWhyOf(b, { kitchen: false, bar: true }), "kitchen");
  assert.equal(confirmWhyOf(b, both), null);
  assert.equal(confirmWhyOf(a, { kitchen: true, bar: false }), null, "sem bebida viva, o bar nao conta");
  assert.deepEqual(liveTicketIdsOf(b), ["k-B", "k-b-bar"]);
});

test("T26 Selecionar: 'Confirmar pronto (N)' so com todos no grupo; o fogo misturado tem o porque", () => {
  const board = buildBoard({
    orders: [
      timed("A", AT.overdue),
      timed("C", AT.due),
      timed("E", AT.fire),
      order({ id: "H", sentAt: iso(-30) }),
      order({ id: "R", status: "READY", kitchenTickets: [{ id: "x", status: "READY", readyAt: iso(-1) }] }),
    ],
    awaiting: [],
    tickets: [],
    now: NOW,
    clock: CLOCK,
  });
  const card = (id) => board.byKey.get(`order:${id}`);
  const both = { kitchen: true, bar: true };
  assert.deepEqual(selectionConfirm([card("A"), card("C")], both), { confirm: true, why: null });
  assert.deepEqual(selectionConfirm([card("A"), card("E")], both), { confirm: false, why: "notDue" });
  assert.deepEqual(selectionConfirm([card("A"), card("H")], both), { confirm: false, why: null }, "fora do relogio: a mistura de hoje");
  assert.deepEqual(selectionConfirm([card("A"), card("R")], both), { confirm: false, why: null });
  assert.deepEqual(selectionConfirm([card("E")], both), { confirm: false, why: null });
  assert.deepEqual(selectionConfirm([card("A"), card("C")], { kitchen: false, bar: false }), { confirm: false, why: null });
  assert.deepEqual(selectionConfirm([], both), { confirm: false, why: null });
  // selectionActions nao muda: o confirmar nao entra nela.
  assert.deepEqual(
    Object.keys(selectionActions([card("A")], { accept: true, dispatch: true, assign: true, cancel: true })).sort(),
    ["accept", "cancel", "cancelWhy", "dispatch", "remove", "swap"],
  );
});

test("T27 a espera de 5 s: a copia responde igual ao KDS (kds-pending.ts)", async () => {
  const kds = await import("../kds/kds-pending.ts");
  assert.equal(READY_UNDO_WINDOW_MS, kds.UNDO_WINDOW_MS);
  assert.equal(READY_RESTORE_GRACE_MS, kds.PENDING_RESTORE_GRACE_MS);
  for (const left of [-1_000, 0, 1, 999, 1_000, 1_001, 2_500, 4_999, 5_000, 7_000]) {
    for (const windowMs of [undefined, 2_000]) {
      assert.deepEqual(
        readyUndoProgress({ commitAt: NOW + left }, NOW, windowMs),
        kds.undoProgress({ action: "ready", commitAt: NOW + left }, NOW, windowMs),
        `${left}/${windowMs}`,
      );
    }
  }

  // Restaurar depois de um F5: o mesmo destino, pelo tempo e pelo estado.
  const live = clockOfOrder(timed("o", AT.due), NOW);
  const buckets = (plan) => Object.entries(plan).filter(([, list]) => list.length > 0).map(([name]) => name);
  const grace = READY_RESTORE_GRACE_MS;
  let compared = 0;
  for (const offset of [5_000, 1, 0, -1, -grace + 1, -grace, -grace - 1, -10 * MIN]) {
    for (const state of ["alive", "done", "gone"]) {
      for (const graceMs of [undefined, 30_000]) {
        const commitAt = NOW + offset;
        const entry = { orderId: "o-x", ticketIds: ["k-x"], intent: "DUE", via: "card", commitAt, idempotencyKey: "gesto-1" };
        const cards = state === "gone" ? [] : [{ orderId: "o-x", stage: state === "alive" ? "prep" : "ready", clock: state === "alive" ? live : null }];
        const tickets = state === "gone" ? [] : [{ id: "k-x", status: state === "alive" ? "IN_PREPARATION" : "READY" }];
        assert.deepEqual(
          buckets(planReadyRestore([entry], cards, NOW, graceMs)),
          buckets(kds.planPendingRestore([{ ticketId: "k-x", action: "ready", commitAt }], tickets, NOW, graceMs)),
          JSON.stringify({ offset, state, graceMs }),
        );
        compared += 1;
      }
    }
  }
  assert.equal(compared, 8 * 3 * 2);
  // Cancelado na espera: nada a enviar.
  const cancelled = cardOfOrder(timed("o-x", AT.due, { origin: "IFOOD", channelLink: { externalStatus: "CAN" } }), NOW, CLOCK);
  const waiting = { orderId: "o-x", ticketIds: ["k-o-x"], intent: "DUE", via: "card", commitAt: NOW + 1_000, idempotencyKey: "gesto-2" };
  assert.deepEqual(planReadyRestore([waiting], [cancelled], NOW).dropped, [waiting]);

  // Guardar e ler: por conta, filial e pessoa, com a mesma desconfianca.
  const scope = readyPendingScope("t1", "b1", "u1");
  assert.equal(scope, "t1:b1:u1");
  assert.equal(readyPendingKey(scope), "tudo-ready-pending-v1:t1:b1:u1");
  const good = { orderId: "o1", ticketIds: ["k1", "k2"], intent: "EARLY", via: "sheet", commitAt: NOW + 3_000, idempotencyKey: "gesto-9" };
  const raw = serializeReadyPending(scope, [good]);
  assert.deepEqual(parseReadyPending(raw, scope), [good]);
  assert.deepEqual(parseReadyPending(raw, readyPendingScope("t1", "b1", "u2")), [], "outra pessoa descarta o que nao e dela");
  for (const bad of [
    null,
    "",
    "{nao e json",
    "1",
    "[]",
    JSON.stringify({ version: 2, scope, entries: [good] }),
    JSON.stringify({ version: 1, scope: "t1:b2:u1", entries: [good] }),
    JSON.stringify({ version: 1, scope, entries: "x" }),
  ]) {
    assert.deepEqual(parseReadyPending(bad, scope), [], String(bad));
    assert.deepEqual(kds.parsePendingActions(bad, scope), [], `kds: ${bad}`);
  }
  const entries = [
    good,
    { ...good, commitAt: NOW + 9_000 },
    { ...good, orderId: "" },
    { ...good, orderId: "o2", ticketIds: [] },
    { ...good, orderId: "o3", ticketIds: Array.from({ length: 21 }, (_, index) => `k${index}`) },
    { ...good, orderId: "o4", ticketIds: ["k1", 7] },
    { ...good, orderId: "o5", intent: "LATER" },
    { ...good, orderId: "o6", via: "voz" },
    { ...good, orderId: "o7", commitAt: "5" },
    { ...good, orderId: "o8", idempotencyKey: "" },
    { ...good, orderId: "o9", via: "thumb", intent: "DUE" },
    null,
    "x",
  ];
  assert.deepEqual(
    parseReadyPending(JSON.stringify({ version: 1, scope, entries }), scope).map((entry) => entry.orderId),
    ["o1", "o9"],
    "repetido fica o primeiro; forma errada cai",
  );
  assert.equal(parseReadyPending(JSON.stringify({ version: 1, scope, entries }), scope)[0].commitAt, NOW + 3_000);
});

test("T28 fluxos: o deliveredBy que agora chega na lista escolhe o fluxo; sem corrida o Confirmar continua", () => {
  const cases = [
    [{ origin: "PUBLIC_LINK", channel: "TAKEAWAY" }, "linkTakeaway"],
    [{ origin: "PUBLIC_LINK", channel: "DELIVERY" }, "linkDelivery"],
    [{ origin: "IFOOD", channel: "TAKEAWAY" }, "ifoodTakeaway"],
    [{ origin: "IFOOD", channel: "DELIVERY", deliveredBy: "MERCHANT" }, "ifoodOwn"],
    [{ origin: "IFOOD", channel: "DELIVERY", deliveredBy: null }, "ifoodOwn"],
    [{ origin: "IFOOD", channel: "DELIVERY", deliveredBy: "IFOOD" }, "ifoodCourier"],
    [{ origin: "NINETYNINE_FOOD", channel: "TAKEAWAY" }, "ninetyNineTakeaway"],
    [{ origin: "NINETYNINE_FOOD", channel: "DELIVERY", deliveredBy: "MERCHANT" }, "ninetyNineOwn"],
    [{ origin: "NINETYNINE_FOOD", channel: "DELIVERY", deliveredBy: "99FOOD" }, "ninetyNineCourier"],
    [{ origin: "INTERNAL", channel: "TAKEAWAY" }, "houseTakeaway"],
    [{ origin: "INTERNAL", channel: "DELIVERY" }, "houseDelivery"],
    [{ origin: "INTERNAL", channel: "COUNTER" }, "counter"],
    [{ origin: "INTERNAL", channel: "DINE_IN", tableSessionId: "s1" }, "table"],
    [{ origin: "IFOOD", channel: "DINE_IN" }, "table"],
    [{ origin: "INTERNAL", channel: "TAKEAWAY", tableSessionId: "s1" }, "table"],
  ];
  for (const [input, expected] of cases) assert.equal(readyFlowOf(input), expected, JSON.stringify(input));
  // Da lista: o mesmo fluxo, pelo `channelLink.deliveredBy`.
  const listed = (origin, deliveredBy) =>
    cardOfOrder(order({ origin, channel: "DELIVERY", channelLink: { deliveredBy, externalStatus: "CONFIRMED" } }), NOW).flow;
  assert.equal(listed("IFOOD", "IFOOD"), "ifoodCourier");
  assert.equal(listed("IFOOD", "MERCHANT"), "ifoodOwn");
  assert.equal(listed("NINETYNINE_FOOD", "99FOOD"), "ninetyNineCourier");
  assert.equal(listed("NINETYNINE_FOOD", "MERCHANT"), "ninetyNineOwn");
  // Depois do pronto, o proximo passo segue a regra de sempre (`next` nao muda).
  const nextOf = (deliveredBy, extra = {}) =>
    cardOfOrder(
      order({ origin: "IFOOD", channel: "DELIVERY", status: "READY", channelLink: { deliveredBy, externalStatus: "CONFIRMED" }, ...extra }),
      NOW,
    ).next;
  assert.equal(nextOf("IFOOD"), "notifyIfood");
  assert.equal(nextOf("MERCHANT", { delivery: delivery("PENDING") }), "dispatch");
  // As entregas da loja: as quatro que vao ao Despachar.
  const own = cases.map(([, flow]) => flow).filter((flow, index, list) => list.indexOf(flow) === index).filter(isOwnDeliveryFlow);
  assert.deepEqual(own.sort(), ["houseDelivery", "ifoodOwn", "linkDelivery", "ninetyNineOwn"]);
  // Entrega aceita sem corrida: "Crie a corrida em Entregas", e o Confirmar continua.
  const noRun = cardOfOrder(timed("o", AT.due, { delivery: null }), NOW, CLOCK);
  assert.equal(noRun.flow, "houseDelivery");
  assert.equal(noRun.deliveryId, null);
  assert.equal(noRun.confirmable, true);
  assert.equal(noRun.inGroup, true);
  // "Falta confirmar o pronto" no Despachar: entrega da loja, no grupo, com corrida e sem motoboy.
  const board = buildBoard({
    orders: [
      timed("own", AT.due),
      timed("ownFire", AT.fire),
      timed("ownNoRun", AT.due, { delivery: null }),
      timed("ownCourier", AT.due, { delivery: { ...delivery("ASSIGNED", "c1"), id: "d-ownCourier" } }),
      timed("partner", AT.due, { origin: "IFOOD", channelLink: { deliveredBy: "IFOOD", externalStatus: "CONFIRMED" } }),
      timed("pickup", AT.due, { channel: "TAKEAWAY", delivery: null }),
    ],
    awaiting: [],
    tickets: [],
    now: NOW,
    clock: CLOCK,
  });
  assert.deepEqual(awaitingOwnDelivery(board.prep).map((card) => card.orderId), ["own"]);
  const withScreen = buildBoard({ orders: [timed("own", AT.due)], awaiting: [], tickets: [], now: NOW, clock: KITCHEN_MODE });
  assert.deepEqual(awaitingOwnDelivery(withScreen.prep), [], "com tela: so o que passou do prazo espera");
});

test("T29 o despertador: o proximo instante em que algum cartao muda sozinho (e o 'Avisando...')", () => {
  const fire = cardOfOrder(timed("f", AT.fire), NOW, CLOCK);
  assert.equal(nextClockChangeAt([fire], NOW), NOW + 15 * MIN, "chegando");
  assert.equal(nextClockChangeAt([fire], NOW + 16 * MIN), NOW + 20 * MIN, "deve estar pronto");
  assert.equal(nextClockChangeAt([fire], NOW + 20 * MIN), NOW + 40 * MIN, "no vencimento, o proximo e o prazo");
  assert.equal(nextClockChangeAt([fire], NOW + 40 * MIN), null);
  const counter = cardOfOrder(order({ sentAt: iso(-12) }), NOW);
  assert.equal(nextClockChangeAt([fire, counter], NOW), NOW + 8 * MIN, "fora do relogio: atrasado aos 20");
  assert.equal(nextClockChangeAt([fire, counter], NOW, { mode: "clock", lateAfterMs: 30 * MIN }), NOW + 15 * MIN);
  const scheduled = cardOfOrder(
    order({ origin: "IFOOD", channel: "DELIVERY", status: "SENT", channelLink: { preparationStartAt: iso(6) } }),
    NOW,
  );
  assert.equal(nextClockChangeAt([fire, scheduled], NOW), NOW + 6 * MIN, "o agendado comeca a contar");
  assert.equal(nextClockChangeAt([], NOW), null);

  // O aviso de pronto ao parceiro: "Avisando..." por NOTIFY_WAIT_MS, depois o "Avisar".
  const takeaway = (extra = {}) =>
    cardOfOrder(
      order({
        origin: "IFOOD",
        channel: "TAKEAWAY",
        status: "READY",
        kitchenTickets: [
          { id: "x", status: "READY", readyAt: new Date(NOW - 30_000).toISOString(), readyHow: "TIME_CONFIRMED", readyByName: "Ana" },
        ],
        channelLink: { externalStatus: "CONFIRMED" },
        ...extra,
      }),
      NOW,
    );
  const fresh = takeaway();
  assert.equal(NOTIFY_WAIT_MS, 60_000);
  assert.equal(fresh.next, "notifyIfood", "next nao muda");
  assert.equal(fresh.notifyUntil, NOW + 30_000);
  assert.equal(fresh.notifyFailed, false);
  assert.equal(fresh.readyAt, NOW - 30_000);
  assert.equal(fresh.readyHow, "TIME_CONFIRMED");
  assert.equal(fresh.readyByName, "Ana");
  assert.equal(nextClockChangeAt([fire, fresh], NOW), NOW + 30_000);
  const asked = takeaway({
    channelLink: { externalStatus: "CONFIRMED", readyNotice: { status: "PENDING", at: new Date(NOW - 10_000).toISOString() } },
  });
  assert.equal(asked.notifyUntil, NOW + 50_000, "conta do pedido do aviso, quando ele e mais novo");
  const failed = takeaway({ channelLink: { externalStatus: "CONFIRMED", readyNotice: { status: "FAILED", at: iso(-1) } } });
  assert.equal(failed.notifyUntil, null);
  assert.equal(failed.notifyFailed, true);
  assert.equal(failed.next, "notifyIfood");
  const echoed = takeaway({ channelLink: { externalStatus: "RTP", readyNotice: { status: "FAILED", at: iso(-1) } } });
  assert.equal(echoed.next, "awaitCustomer");
  assert.equal(echoed.notifyUntil, null);
  assert.equal(echoed.notifyFailed, false, "o parceiro ja sabe");
  assert.equal(takeaway({ origin: "NINETYNINE_FOOD" }).notifyUntil, NOW + 30_000, "a retirada da 99Food avisa sozinha");
  // O entregador da 99Food e manual (dois toques): o "Avisar a 99Food" ja aparece.
  const manual = cardOfOrder(
    order({
      origin: "NINETYNINE_FOOD",
      channel: "DELIVERY",
      status: "READY",
      kitchenTickets: [{ id: "x", status: "READY", readyAt: new Date(NOW - 30_000).toISOString() }],
      channelLink: { deliveredBy: "99FOOD", externalStatus: "CONFIRMED" },
    }),
    NOW,
  );
  assert.equal(manual.next, "notifyIfood");
  assert.equal(manual.notifyUntil, null);
  // Cancelamento aberto segura tudo: nada avisa sozinho.
  const held = takeaway({
    channelLink: {
      externalStatus: "CONFIRMED",
      consumerCancellation: { state: "PENDING", pending: true, requestedAt: iso(-1), expiresAt: null },
    },
  });
  assert.equal(held.notifyUntil, null);
  // Em Preparando ainda nao ha pronto para mostrar.
  assert.equal(fire.readyAt, null);
  assert.equal(fire.notifyUntil, null);
});

test("T30 aceite: a 99Food cancela sozinha aos 5 min, o iFood aos 8", () => {
  const awaiting = (id, origin, arrivedMinutesAgo) => ({
    id,
    code: id,
    origin,
    originRef: null,
    channel: "DELIVERY",
    customerName: "Cliente Um",
    customerPhone: null,
    fulfillmentNote: null,
    subtotalCents: 1,
    totalCents: 1,
    createdAt: minutesAgo(arrivedMinutesAgo / 2),
    partnerCreatedAt: minutesAgo(arrivedMinutesAgo),
    items: [],
  });
  assert.equal(cardOfAwaiting(awaiting("n", "NINETYNINE_FOOD", 2), NOW).deadlineAt, NOW - 2 * MIN + 5 * MIN);
  assert.equal(cardOfAwaiting(awaiting("i", "IFOOD", 2), NOW).deadlineAt, NOW - 2 * MIN + 8 * MIN);
  // Novos: o prazo que vence primeiro no topo (a 99Food de agora antes do iFood de 2 min).
  const board = buildBoard({
    orders: [],
    awaiting: [awaiting("i", "IFOOD", 2), awaiting("n", "NINETYNINE_FOOD", 0.5)],
    tickets: [],
    now: NOW,
  });
  assert.deepEqual(board.novos.map((card) => card.key), ["awaiting:n", "awaiting:i"]);
});

test("T31 o entregador do parceiro levou (DSP) com comanda viva: fica em Preparando; concluido (CON), nao", () => {
  const dsp = (externalStatus, extra = {}) =>
    order({
      origin: "IFOOD",
      channel: "DELIVERY",
      status: "IN_PREPARATION",
      channelLink: { deliveredBy: "IFOOD", externalStatus },
      kitchenTickets: [kt("k1", ...AT.fire)],
      ...extra,
    });
  assert.equal(activeColumnOf(dsp("DSP"), false), "route", "a coluna de Pedidos nao muda (T14)");
  const card = cardOfOrder(dsp("DSP"), NOW, CLOCK);
  assert.equal(card.stage, "prep");
  assert.equal(card.leftEarly, true);
  assert.equal(card.next, null);
  assert.equal(card.confirmable, true);
  assert.equal(card.inGroup, true, "sem tela: confirmar fecha a cozinha");
  assert.equal(cardOfOrder(dsp("DSP"), NOW, KITCHEN_MODE).inGroup, false, "com tela: a cozinha marca");
  assert.equal(cardOfOrder(dsp("DISPATCHED"), NOW, CLOCK).leftEarly, true);
  assert.equal(cardOfOrder(dsp("CON"), NOW, CLOCK), null, "concluido continua fora");
  assert.equal(
    cardOfOrder(dsp("DSP", { status: "READY", kitchenTickets: [kt("k1", ...AT.fire, { status: "READY", readyAt: iso(-1) })] }), NOW, CLOCK),
    null,
    "sem comanda viva, como antes: na rua",
  );
  assert.equal(cardOfOrder(dsp("CONFIRMED"), NOW, CLOCK).leftEarly, false);
});

test("T32 cancelar pela 99Food: aceito pede ao parceiro (antes caia no void); em Novos, recusa com os motivos dela", () => {
  assert.deepEqual(cancelPathOf(order({ origin: "NINETYNINE_FOOD", channel: "DELIVERY" })), {
    kind: "partnerCancel",
    partner: "NINETYNINE_FOOD",
  });
  assert.deepEqual(
    cancelPathOf(order({ origin: "NINETYNINE_FOOD", channelLink: { cancellation: { state: "REQUESTED" } } })),
    { kind: "blocked", reason: "requested" },
  );
  assert.deepEqual(cancelPathOf(order({ origin: "NINETYNINE_FOOD", status: "DELIVERED" })), { kind: "blocked", reason: "delivered" });
  const rejectOf = (origin) =>
    cardOfAwaiting(
      {
        id: "a",
        code: "1",
        origin,
        originRef: null,
        channel: "TAKEAWAY",
        customerName: "Cliente B",
        customerPhone: null,
        fulfillmentNote: null,
        subtotalCents: 1,
        totalCents: 1,
        createdAt: minutesAgo(1),
        items: [],
      },
      NOW,
    ).cancel;
  assert.deepEqual(rejectOf("NINETYNINE_FOOD"), { kind: "partnerReject", partner: "NINETYNINE_FOOD" });
  assert.deepEqual(rejectOf("IFOOD"), { kind: "partnerReject", partner: "IFOOD" });
  assert.deepEqual(rejectOf("PUBLIC_LINK"), { kind: "channelReject" });
  // Em lote, os parceiros vao um por vez (o motivo e da lista de cada um).
  const twoPartners = [
    { stage: "new", next: "accept", cancel: { kind: "partnerReject", partner: "NINETYNINE_FOOD" } },
    { stage: "prep", next: null, cancel: { kind: "partnerCancel", partner: "NINETYNINE_FOOD" } },
  ];
  assert.equal(selectionActions(twoPartners, { accept: true, dispatch: true, assign: true, cancel: true }).cancelWhy, "ifoodMany");
});

test("T33 paridade com o servidor: a fixture compartilhada (ready-clock-cases.json)", () => {
  const fixture = JSON.parse(
    readFileSync(new URL("../../../../services/api/test/fixtures/ready-clock-cases.json", import.meta.url), "utf8"),
  );
  assert.equal(fixture.version, 1);
  assert.ok(fixture.governing.length >= 9, "a fixture encolheu (governing)");
  assert.ok(fixture.readyHow.length >= 4, "a fixture encolheu (readyHow)");
  assert.ok(fixture.plan.length >= 20, "a fixture encolheu (plan)");
  const station = (type) => ({ id: `s-${type}`, name: type, type });
  const ticketOf = (index, createdAt, readyDueAt, readyDeadlineAt, stationType) => ({
    id: `k${index}`,
    status: "IN_PREPARATION",
    createdAt,
    readyDueAt,
    readyDeadlineAt,
    kitchenStation: station(stationType),
  });
  // Quem governa o pedido: a cozinha; o bar so sem cozinha viva (D7).
  for (const entry of fixture.governing) {
    const clock = clockOfOrder(
      {
        channel: "DELIVERY",
        tableSessionId: null,
        channelLink: null,
        kitchenTickets: entry.live.map((live, index) =>
          ticketOf(index, "2026-11-15T22:00:00.000Z", live.readyDueAt, live.readyDeadlineAt, live.stationType),
        ),
      },
      Date.parse("2026-11-15T22:00:00.000Z"),
    );
    const got = clock && { dueAt: new Date(clock.dueAt).toISOString(), deadlineAt: new Date(clock.deadlineAt).toISOString() };
    assert.deepEqual(got, entry.expected, entry.name);
  }
  // O toque e o servidor contam igual: na fronteira ja e no tempo.
  const intentOf = { TIME_CONFIRMED: "DUE", EARLY: "EARLY" };
  for (const entry of fixture.readyHow) {
    const now = Date.parse(entry.now);
    const clock =
      entry.readyDueAt === null
        ? null
        : clockOfOrder(
            {
              channel: "TAKEAWAY",
              tableSessionId: null,
              channelLink: null,
              kitchenTickets: [ticketOf(0, "2026-11-15T22:00:00.000Z", entry.readyDueAt, entry.readyDueAt, "KITCHEN")],
            },
            now,
          );
    assert.equal(readyIntentOf(clock, now), intentOf[entry.expected], entry.name);
    assert.equal(["due", "overdue"].includes(dueOf(clock, now)), entry.expected === "TIME_CONFIRMED", entry.name);
  }
  // A comanda que o servidor planeja: o cartao le os mesmos instantes, e o que
  // o servidor deixa fora (mesa, DINE_IN, balcao sem a chave) fica fora aqui.
  for (const entry of fixture.plan) {
    const input = entry.input;
    const start = Date.parse(input.startedAt);
    const clock = clockOfOrder(
      {
        channel: input.channel,
        tableSessionId: input.tableSessionId,
        channelLink: null,
        kitchenTickets: [
          ticketOf(
            0,
            input.startedAt,
            entry.expected?.readyDueAt ?? null,
            entry.expected?.readyDeadlineAt ?? null,
            input.stationType,
          ),
        ],
      },
      start,
    );
    if (entry.expected === null) {
      assert.equal(clock, null, entry.name);
      continue;
    }
    assert.equal(clock.dueAt, Date.parse(entry.expected.readyDueAt), entry.name);
    assert.equal(clock.deadlineAt, Date.parse(entry.expected.readyDeadlineAt), entry.name);
    // O agendado sem folga ja nasce "deve estar pronto" ("Chegou sem tempo de preparo").
    if (entry.expected.readyDueAt === input.startedAt) {
      assert.equal(clock.noPrep, true, entry.name);
      assert.equal(dueOf(clock, start), "due", entry.name);
    } else {
      assert.equal(clock.noPrep, false, entry.name);
    }
  }
});

test("T34 'Pronto' e 'A cozinha marcou' seguram a leitura no lugar de Preparando (holdReady)", () => {
  const justNow = (id, times, extra = {}) =>
    kt(`k-${id}`, times[0], times[1], times[2], { status: "READY", readyAt: iso(0), ...extra });
  const orders = [
    timed("A", [-70, -30, -10]),
    timed("C", [-48, -8, 12]),
    timed("E", [-30, 10, 30]),
    // Confirmado agora, quando devia estar pronto (deve -10, prazo +10).
    timed("R", [-50, -10, 10], { status: "READY", kitchenTickets: [justNow("R", [-50, -10, 10])] }),
    // Acrescimo: a comanda original ficou pronta antes (e vencia depois); so a
    // que acabou de ficar pronta governava o cartao.
    timed("R2", [-20, -5, 15], {
      status: "READY",
      kitchenTickets: [
        kt("k-R2a", -30, 20, 40, { status: "READY", readyAt: iso(-15) }),
        justNow("R2b", [-20, -5, 15]),
      ],
    }),
    // Motoboy ja escolhido: o pronto vai para o bloco dele (fora das colunas).
    timed("R3", [-45, -6, 14], {
      status: "READY",
      delivery: { ...delivery("ASSIGNED", "c1"), id: "d-R3" },
      kitchenTickets: [justNow("R3", [-45, -6, 14])],
    }),
    // Comanda de antes da mudanca (sem prazo): estava fora do relogio.
    order({
      id: "R4",
      status: "READY",
      sentAt: iso(-12),
      createdAt: iso(-13),
      kitchenTickets: [kt("k-R4", -12, null, null, { status: "READY", readyAt: iso(0) })],
    }),
  ];
  const board = (clock, holdReady) =>
    buildBoard({ orders, awaiting: [], tickets: [], now: NOW, clock, hints: holdReady ? { holdReady } : undefined });
  const ids = (cards) => cards.map((card) => card.orderId);

  // Sem a dica: os prontos estao em Prontos (o de motoboy, no bloco dele).
  const plain = board(CLOCK);
  assert.deepEqual(ids(plain.prep), ["A", "C", "E"]);
  assert.deepEqual(ids(plain.ready), ["R", "R2", "R4"]);

  // Com a dica: cada um no lugar que tinha em Preparando, e fora de Prontos.
  const hold = new Set(["order:R", "order:R2", "order:R3", "order:R4"]);
  const held = board(CLOCK, hold);
  assert.deepEqual(ids(held.prep), ["A", "R", "C", "R3", "R2", "E", "R4"]);
  assert.deepEqual(ids(held.ready), []);
  const copy = held.prep.find((card) => card.orderId === "R");
  assert.equal(copy.stage, "prep");
  assert.equal(copy.due, "due");
  assert.equal(copy.inGroup, true);
  assert.equal(copy.confirmable, false, "segurando a leitura nunca confirma de novo");
  assert.equal(copy.next, null, "sem proximo passo enquanto segura (T1)");
  assert.equal(copy.clock.dueAt, NOW - 10 * MIN);
  assert.equal(copy.clock.deadlineAt, NOW + 10 * MIN);
  assert.equal(held.prep.find((card) => card.orderId === "R2").clock.dueAt, NOW - 5 * MIN, "so a comanda que acabou de ficar pronta");
  const old = held.prep.find((card) => card.orderId === "R4");
  assert.equal(old.due, "off");
  assert.equal(old.inGroup, false);
  // O quadro continua sabendo a verdade: byKey e byDelivery com o pronto.
  assert.equal(held.byKey.get("order:R").stage, "ready");
  assert.equal(held.byKey.get("order:R").next, "dispatch");
  assert.equal(held.byDelivery.get("d-R3").stage, "courier");

  // Com tela na cozinha: o "deve estar pronto" segura no fogo, onde estava (K2).
  const kitchen = board(KITCHEN_MODE, new Set(["order:R"]));
  assert.deepEqual(ids(kitchen.prep), ["A", "R", "C", "E"]);
  assert.equal(kitchen.prep[1].inGroup, false);
  assert.deepEqual(
    kitchen.prep.filter((card) => card.inGroup).map((card) => card.orderId),
    ["A"],
  );
  // Chave de quem nao esta pronto (ou nem existe): nada muda.
  assert.deepEqual(ids(board(CLOCK, new Set(["order:C", "order:sumiu"])).prep), ["A", "C", "E"]);
});

test("T-5 o motoboy do cartao vem da visao de Entregas (a do bloco dele) quando ela traz a entrega", () => {
  const quadro = (orders, deliveries) =>
    buildBoard({ orders, awaiting: [], tickets: [], now: NOW, clock: CLOCK, deliveries });
  // Escolhido pela rota de Entregas (ou em outro aparelho): a lista de pedidos
  // ainda diz "sem motoboy" ate a proxima leitura; a visao de Entregas ja diz Zeca.
  const listed = timed("own", AT.due);
  assert.equal(listed.delivery.courierId, null);
  const board = quadro([listed], [{ ...delivery("ASSIGNED", "c-zeca"), id: "d-own" }]);
  const card = board.byKey.get("order:own");
  assert.equal(card.courierId, "c-zeca", "o cartao ficou sem o motoboy que o bloco ja mostra");
  assert.equal(card.deliveryStatus, "ASSIGNED");
  assert.equal(card.stage, "prep", "o motoboy escolhido tirou o pedido de Preparando");
  assert.deepEqual(awaitingOwnDelivery(board.prep), [], "o escolhido seguiu como 'a confirmar' dos livres");
  // Tirado do motoboy em outro aparelho: a visao de Entregas tira do cartao tambem.
  const stale = timed("own", AT.due, { delivery: { ...delivery("ASSIGNED", "c-zeca"), id: "d-own" } });
  const unassigned = quadro([stale], [{ ...delivery("PENDING"), id: "d-own" }]).byKey.get("order:own");
  assert.equal(unassigned.courierId, null);
  assert.equal(unassigned.deliveryStatus, "PENDING");
  // Sem a visao (sem permissao de Entregas) ou sem a entrega nela: o que a lista diz.
  assert.equal(quadro([listed], undefined).byKey.get("order:own").courierId, null);
  assert.equal(quadro([listed], null).byKey.get("order:own").courierId, null);
  assert.equal(
    quadro([stale], [{ ...delivery("ASSIGNED", "c-outro"), id: "d-outra" }]).byKey.get("order:own").courierId,
    "c-zeca",
  );
  // O mesmo quadro sem divergencia: o mesmo cartao (nada a copiar).
  const same = quadro([stale], [{ ...delivery("ASSIGNED", "c-zeca"), id: "d-own" }]);
  assert.equal(same.byKey.get("order:own").courierId, "c-zeca");
});

test("H1-4 a marca do desfeito: ida e volta no envelope, a mesma desconfianca, e o envelope de antes continua igual", () => {
  const scope = readyPendingScope("t1", "b1", "u1");
  const good = { orderId: "o1", ticketIds: ["k1"], intent: "DUE", via: "card", commitAt: NOW + 3_000, idempotencyKey: "gesto-1" };
  // Sem marca, o texto guardado e o de sempre (nenhum campo novo).
  assert.equal(serializeReadyPending(scope, [good]), serializeReadyPending(scope, [good], []));
  assert.equal(JSON.parse(serializeReadyPending(scope, [good])).undone, undefined);
  const marks = [{ idempotencyKey: "gesto-0", commitAt: NOW - 1_000 }];
  const raw = serializeReadyPending(scope, [good], marks);
  assert.deepEqual(parseReadyPending(raw, scope), [good], "a marca estragou a espera guardada");
  assert.deepEqual(parseReadyUndone(raw, scope), marks);
  assert.deepEqual(parseReadyUndone(raw, readyPendingScope("t1", "b1", "u2")), [], "outra pessoa le a marca de quem nao e ela");
  assert.deepEqual(parseReadyUndone(serializeReadyPending(scope, [good]), scope), []);
  for (const bad of [null, "", "{x", "[]", JSON.stringify({ version: 2, scope, entries: [], undone: marks })]) {
    assert.deepEqual(parseReadyUndone(bad, scope), [], String(bad));
  }
  const mixed = [
    marks[0],
    { idempotencyKey: "gesto-0", commitAt: NOW },
    { idempotencyKey: "", commitAt: NOW },
    { idempotencyKey: "gesto-2", commitAt: "5" },
    { idempotencyKey: 7, commitAt: NOW },
    null,
    "x",
  ];
  assert.deepEqual(
    parseReadyUndone(JSON.stringify({ version: 1, scope, entries: [], undone: mixed }), scope),
    marks,
    "repetida fica a primeira; forma errada cai",
  );
  assert.deepEqual(parseReadyUndone(JSON.stringify({ version: 1, scope, entries: [], undone: "x" }), scope), []);
});

test("estatico: tudo-model.ts e puro (sem rede) e nao importa o KDS nem Pedidos", () => {
  const source = readFileSync(new URL("../features/tudo/tudo-model.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /\bapi\./, "api.");
  assert.doesNotMatch(source, /apiFetch/);
  assert.doesNotMatch(source, /\bfetch\(/);
  assert.doesNotMatch(source, /from "\.\.\/\.\.\/kds\//, "a espera e copiada do KDS, nunca importada");
  assert.doesNotMatch(source, /from "\.\.\/\.\.\/components\/orders\//);
});
