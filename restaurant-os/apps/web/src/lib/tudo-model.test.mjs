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
  assert.deepEqual(cancelPathOf(order({ origin: "IFOOD" })), { kind: "ifoodCancel" });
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
  assert.deepEqual(ifood.cancel, { kind: "ifoodReject" });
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
  const ifoodNew = { stage: "new", next: "accept", cancel: { kind: "ifoodReject" } };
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
