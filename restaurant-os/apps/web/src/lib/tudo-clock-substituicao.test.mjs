import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O RELOGIO DO PEDIDO NA SUBSTITUICAO (H3a-2 e H3a-3, cacada de 16/11/2026).
 *
 * A alteracao que tira um item sem nada pronto troca a comanda da praca por
 * uma SUBSTITUICAO (`changeKind` REPLACEMENT): ela nasce na hora da alteracao,
 * herda o "deve estar pronta" e o prazo das vivas que trocou, e essas caem
 * CANCELLED no mesmo instante (`order-amend.service.ts`, `writeTickets`). O
 * cartao lia a entrada da SUBSTITUICAO como a entrada do pedido, e por isso:
 *  - perto do "deve", |deve - entrada| < 1 min acendia "Chegou sem tempo de
 *    preparo" (texto do agendado sem preparo, A12);
 *  - com a bebida do bar viva, entrada - primeira >= 1 min acendia "Item
 *    acrescentado as HH:MM" sem nada acrescentado (so o ACRESCIMO, A14);
 *  - a linha do tempo (`ReadyTimeline`, que parte de `startAt`) recomecava.
 *
 * As expectativas sao escritas a mao a partir dos numeros da cacada (T1-1 e
 * T1-2): a linha do tempo de antes da troca tinha o entalhe em 66,67% e a
 * parte azul em 0,251.
 */
registerTsxHooks();

const { cardOfOrder, clockOfOrder, dueOf } = await import("../features/tudo/tudo-model.ts");

const NOW = Date.parse("2026-11-16T17:16:24.600Z");
const MIN = 60_000;
const SEC = 1_000;
const at = (ms) => new Date(NOW + ms).toISOString();
const KITCHEN = { id: "s-k", name: "Cozinha", type: "KITCHEN" };
const BAR = { id: "s-b", name: "Bar", type: "BAR" };
const CLOCK = { mode: "clock", lateAfterMs: 20 * MIN };

/** Uma comanda: entrou em `start`, deve estar pronta em `due`, prazo em `deadline` (ms a partir de NOW). */
function ticket(id, start, due, deadline, extra = {}) {
  const station = extra.kitchenStation ?? KITCHEN;
  return {
    id,
    tenantId: "t",
    branchId: "b",
    orderId: "o",
    kitchenStationId: station.id,
    status: "IN_PREPARATION",
    priority: 0,
    createdAt: at(start),
    readyDueAt: due === null ? null : at(due),
    readyDeadlineAt: deadline === null ? null : at(deadline),
    changeKind: null,
    cancelledAt: null,
    kitchenStation: station,
    ...extra,
  };
}

/** A comanda trocada pela SUBSTITUICAO: cai no instante `goneAt` (o nascimento da nova). */
const replaced = (base, goneAt) => ({ ...base, status: "CANCELLED", cancelledAt: at(goneAt) });

/** A SUBSTITUICAO nascida em `start`, com o relogio herdado. */
const replacement = (id, start, due, deadline, extra = {}) =>
  ticket(id, start, due, deadline, { changeKind: "REPLACEMENT", ...extra });

function order(kitchenTickets) {
  return {
    id: "o",
    tenantId: "t",
    branchId: "b",
    tableSessionId: null,
    channel: "TAKEAWAY",
    origin: "INTERNAL",
    code: "#1",
    customerName: "H3a",
    status: "IN_PREPARATION",
    sentAt: kitchenTickets[0].createdAt,
    createdAt: kitchenTickets[0].createdAt,
    delivery: null,
    bill: { id: "bill", status: "OPEN", totalCents: 4800, paidCents: 0 },
    items: [{ id: "i1", quantity: 1, status: "IN_PREPARATION" }],
    kitchenTickets,
    channelLink: null,
  };
}

/** A linha do tempo como a `ReadyTimeline` a desenha: o entalhe e o quanto a parte azul encheu. */
function timeline(clock, now) {
  const end = Math.max(clock.deadlineAt, clock.dueAt);
  const span = Math.max(1, end - clock.startAt);
  const notch = Math.min(1, Math.max(0, (clock.dueAt - clock.startAt) / span));
  const position = Math.min(1, Math.max(0, (now - clock.startAt) / span));
  return { notch: notch.toFixed(4), blue: (notch > 0 ? Math.min(position, notch) / notch : 1).toFixed(3) };
}

test("H3a-2 substituicao perto do 'deve': nada de 'Chegou sem tempo de preparo' e a linha do tempo nao recomeca", () => {
  // Cena `troca` da T1-2: a comanda entrou 39 min 40 s antes da alteracao, o
  // "deve" ficou 20 s a frente e a SUBSTITUICAO herdou os dois instantes.
  const entered = -(39 * MIN + 40 * SEC);
  const due = 20 * SEC;
  const deadline = 20 * MIN + 20 * SEC;
  const before = ticket("k0", entered, due, deadline);
  const after = order([replaced(before, 0), replacement("k1", 0, due, deadline)]);

  const clock = clockOfOrder(after, NOW);
  assert.equal(clock.startAt, NOW + entered, "a entrada e a da comanda trocada");
  assert.equal(clock.dueAt, NOW + due);
  assert.equal(clock.deadlineAt, NOW + deadline);
  assert.equal(clock.noPrep, false, "a substituicao nunca e o agendado sem preparo");
  assert.equal(clock.addedAt, null, "nada foi acrescentado");
  assert.equal(clock.nearMs, 5 * MIN, "chegando nos 5 min de sempre (o minimo e 40 min)");
  assert.equal(dueOf(clock, NOW), "near");

  const card = cardOfOrder(after, NOW, CLOCK);
  assert.equal(card.clock.noPrep, false, "antes do 'deve'");
  const later = cardOfOrder(after, NOW + 25 * SEC, CLOCK);
  assert.equal(later.due, "due");
  assert.equal(later.clock.noPrep, false, "depois do 'deve'");

  // O mesmo relogio da comanda de antes da troca: a linha do tempo segue.
  const original = clockOfOrder(order([before]), NOW);
  assert.deepEqual(clock, original);
});

test("H3a-3 substituicao so na cozinha com a bebida viva: nada de 'Item acrescentado' e a linha do tempo segue", () => {
  // Cena `trocaComBar` da T1-2: 2 Pizzas e 1 Coca com 10 min de fogo; a
  // alteracao tira uma pizza, a cozinha vira SUBSTITUICAO e o bar fica.
  const kitchen = ticket("k0", -10 * MIN, 30 * MIN, 50 * MIN);
  const bar = ticket("b0", -10 * MIN, 10 * MIN, 10 * MIN, { kitchenStation: BAR });
  const after = order([replaced(kitchen, 0), bar, replacement("k1", 0, 30 * MIN, 50 * MIN)]);

  const clock = clockOfOrder(after, NOW);
  assert.equal(clock.startAt, NOW - 10 * MIN, "a entrada e a da comanda trocada");
  assert.equal(clock.addedAt, null, "uma pizza saiu: nada foi acrescentado");
  assert.equal(clock.noPrep, false);
  // Antes da troca: entalhe em 66,67% e a parte azul em 0,251 (10 min de 40).
  assert.deepEqual(timeline(clock, NOW), { notch: "0.6667", blue: "0.250" });

  const card = cardOfOrder(after, NOW, CLOCK);
  assert.equal(card.clock.addedAt, null);
  assert.deepEqual(clock, clockOfOrder(order([kitchen, bar]), NOW), "o relogio de antes da troca");
});

test("Substituicao em cadeia, do acrescimo e com item novo: a entrada segue a comanda que governava", () => {
  // Duas trocas seguidas: a segunda herda da primeira, que herdou da original.
  const first = ticket("k0", -20 * MIN, 20 * MIN, 40 * MIN);
  const middle = replacement("k1", -5 * MIN, 20 * MIN, 40 * MIN);
  const chain = clockOfOrder(
    order([replaced(first, -5 * MIN), replaced(middle, 0), replacement("k2", 0, 20 * MIN, 40 * MIN)]),
    NOW,
  );
  assert.equal(chain.startAt, NOW - 20 * MIN);
  assert.equal(chain.addedAt, null);

  // A troca do ACRESCIMO segue o acrescimo: o cartao continua dizendo desde
  // quando, como dizia antes da troca.
  const ready = ticket("k0", -30 * MIN, 10 * MIN, 30 * MIN, { status: "READY", readyAt: at(-5 * MIN) });
  const added = ticket("k1", -10 * MIN, 30 * MIN, 50 * MIN, { changeKind: "ADDITION" });
  const fromAddition = clockOfOrder(order([ready, replaced(added, 0), replacement("k2", 0, 30 * MIN, 50 * MIN)]), NOW);
  assert.equal(fromAddition.startAt, NOW - 10 * MIN);
  assert.equal(fromAddition.addedAt, NOW - 10 * MIN, "o acrescimo de verdade continua dito");
  assert.deepEqual(fromAddition, clockOfOrder(order([ready, added]), NOW));

  // A comanda que caiu numa alteracao ANTERIOR (o aviso de remocao) nao e
  // antecessora: so as que caem no nascimento da substituicao.
  const removedEarlier = replaced(ticket("k0", -30 * MIN, 10 * MIN, 30 * MIN), -20 * MIN);
  const notice = replaced(ticket("n0", -20 * MIN, null, null, { changeKind: "REMOVAL" }), -20 * MIN);
  const later = ticket("k1", -10 * MIN, 30 * MIN, 50 * MIN, { changeKind: "ADDITION" });
  const afterRemoval = clockOfOrder(
    order([removedEarlier, notice, replaced(later, 0), replacement("k2", 0, 30 * MIN, 50 * MIN)]),
    NOW,
  );
  assert.equal(afterRemoval.startAt, NOW - 10 * MIN);
  assert.equal(afterRemoval.addedAt, null, "como antes da troca, quando a removida ja estava fora");

  // Com item novo o "deve" pode ser o do plano de agora (A17): a entrada
  // continua a original, e a substituicao nao vira "Item acrescentado".
  const withNew = clockOfOrder(
    order([replaced(ticket("k0", -10 * MIN, 30 * MIN, 50 * MIN), 0), replacement("k1", 0, 45 * MIN, 65 * MIN)]),
    NOW,
  );
  assert.equal(withNew.startAt, NOW - 10 * MIN);
  assert.equal(withNew.dueAt, NOW + 45 * MIN);
  assert.equal(withNew.addedAt, null);
  assert.equal(withNew.noPrep, false);

  // Sem a antecessora na lista, a propria criacao (como antes do conserto).
  const alone = clockOfOrder(order([replacement("k1", -2 * MIN, 38 * MIN, 58 * MIN)]), NOW);
  assert.equal(alone.startAt, NOW - 2 * MIN);
});
