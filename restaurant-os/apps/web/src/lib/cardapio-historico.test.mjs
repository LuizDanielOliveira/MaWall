import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O HISTORICO E AS INVERSAS DO CARDAPIO NOVO (onda 2), contra expectativas
 * escritas a mao: o Desfazer desfaz a mudanca mais nova ainda aberta; cada
 * inversa e UMA chamada so com o que mudou; se o servidor ja nao mostra o
 * "depois" gravado, o desfazer e recusado.
 */
registerTsxHooks();

const { createHistoryStore, HISTORY_LIMIT, labelOf, lastUndoable } = await import(
  "../features/cardapio/model/historico.ts"
);
const { changeOfInverse, driftOf, inverseOf } = await import("../features/cardapio/model/inversas.ts");
const { isTypingTarget, isUndoKey } = await import("../features/cardapio/hooks/use-undo-key.ts");

const pause = { kind: "availability", productId: "p1", productName: "Suco", before: { isAvailable: true }, after: { isAvailable: false } };
const price = { kind: "price", productId: "p2", productName: "Pizza", before: { priceCents: 4990 }, after: { priceCents: 5490 } };

test("a loja do historico: a mais nova primeiro, teto de 30, avisa quem escuta", () => {
  const store = createHistoryStore();
  let calls = 0;
  const stop = store.subscribe(() => {
    calls += 1;
  });
  const first = store.push(pause, 1000);
  const second = store.push(price, 2000);
  assert.deepEqual(
    store.snapshot().map((entry) => entry.id),
    [second.id, first.id],
  );
  assert.equal(store.snapshot()[0].status, "open");
  assert.equal(calls, 2);
  for (let index = 0; index < HISTORY_LIMIT + 5; index += 1) store.push(pause);
  assert.equal(store.snapshot().length, HISTORY_LIMIT);
  stop();
  store.push(pause);
  assert.equal(calls, HISTORY_LIMIT + 7, "parou de avisar depois do stop");
});

test("o Desfazer pega a mais nova aberta; feita e recusada saem da fila, falha fica", () => {
  const store = createHistoryStore();
  const a = store.push(pause);
  const b = store.push(price);
  assert.equal(lastUndoable(store.snapshot()).id, b.id);
  store.update(b.id, "done");
  assert.equal(lastUndoable(store.snapshot()).id, a.id);
  store.update(a.id, "refused");
  assert.equal(lastUndoable(store.snapshot()), null);
  store.update(a.id, "failed");
  assert.equal(lastUndoable(store.snapshot()).id, a.id, "quem falhou pode tentar de novo");
  const before = store.snapshot();
  store.update(999, "done");
  assert.ok(store.snapshot() === before, "id desconhecido nao muda nada");
});

test("as inversas: uma chamada, so com o que mudou", () => {
  const entry = (overrides) => ({ id: 1, at: 0, status: "open", ...overrides });
  assert.deepEqual(inverseOf(entry(pause)), { route: "availability", isAvailable: true });
  assert.deepEqual(inverseOf(entry(price)), { route: "patch", body: { priceCents: 4990 } });
  const tookOff = {
    kind: "active",
    productId: "p3",
    productName: "Bolo",
    before: { isActive: true, isAvailable: false },
    after: { isActive: false, isAvailable: false },
  };
  // Volta para dentro com a disponibilidade de antes (estava pausado: segue pausado).
  assert.deepEqual(inverseOf(entry(tookOff)), { route: "patch", body: { isActive: true, isAvailable: false } });
  const putBack = { ...tookOff, before: tookOff.after, after: { isActive: true, isAvailable: true } };
  assert.deepEqual(inverseOf(entry(putBack)), { route: "patch", body: { isActive: false } });
  assert.deepEqual(changeOfInverse(inverseOf(entry(putBack))), { isActive: false, isAvailable: false });
});

test("recusa quando o servidor ja nao mostra o 'depois' gravado", () => {
  const entry = { id: 1, at: 0, status: "open", ...price };
  assert.equal(driftOf(entry, { priceCents: 5490, isActive: true, isAvailable: true }), false);
  assert.equal(driftOf(entry, { priceCents: 5990, isActive: true, isAvailable: true }), true);
  assert.equal(driftOf(entry, null), true, "produto sumiu");
  // So os campos da mudanca contam: pausar depois nao bloqueia desfazer o preco.
  assert.equal(driftOf(entry, { priceCents: 5490, isActive: true, isAvailable: false }), false);
});

test("a frase de cada mudanca", () => {
  const money = (cents) => `R$${cents / 100}`;
  const entry = (overrides) => ({ id: 1, at: 0, status: "open", ...overrides });
  assert.deepEqual(labelOf(entry(pause), money), { key: "cardapio.history.paused", params: { name: "Suco" } });
  assert.deepEqual(labelOf(entry(price), money), {
    key: "cardapio.history.price",
    params: { name: "Pizza", from: "R$49.9", to: "R$54.9" },
  });
  assert.equal(
    labelOf(entry({ ...pause, kind: "active", after: { isActive: false } }), money).key,
    "cardapio.history.offMenu",
  );
});

test("Ctrl Z / Cmd Z, nunca com Shift nem dentro de campo de texto", () => {
  assert.equal(isUndoKey({ key: "z", ctrlKey: true, metaKey: false, shiftKey: false, altKey: false }), true);
  assert.equal(isUndoKey({ key: "Z", ctrlKey: false, metaKey: true, shiftKey: false, altKey: false }), true);
  assert.equal(isUndoKey({ key: "z", ctrlKey: true, metaKey: false, shiftKey: true, altKey: false }), false);
  assert.equal(isUndoKey({ key: "z", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }), false);
  assert.equal(isTypingTarget(null), false);
});
