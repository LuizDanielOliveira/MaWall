import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

/*
 * NOVO PEDIDO: OS RASCUNHOS EM ESPERA NUNCA SE PERDEM (W0, 08/11/2026).
 *
 * Dono por tenant + filial + usuario, validade de 12 h, no maximo 10, o
 * rascunho aberto vira "em espera" numa aba nova, envio sem resposta volta
 * congelado, armazenamento bloqueado nao quebra, sair da conta apaga tudo.
 */
const store = loadComponent("features/novo-pedido/model/draft-store.ts");
const { newDraft } = loadComponent("features/novo-pedido/model/draft.ts");

const OWNER = { tenantId: "t1", branchId: "b1", userId: "u1" };
const OTHER = { tenantId: "t1", branchId: "b1", userId: "u2" };

function fakeStorage() {
  const map = new Map();
  return {
    map,
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: (key) => map.delete(key),
    key: (index) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    },
  };
}

const draft = (key, over = {}) => ({
  ...newDraft({ owner: OWNER, channel: "balcao", brandId: null, now: 1_000, key }),
  lines: [{ key: "l", productId: "p", name: "Coca", qty: 1, modifiers: [], summary: "", note: "", unitCents: 800, baseCents: 800 }],
  ...over,
});

test("guardar em espera e ler de volta, so o dono ve", () => {
  const storage = fakeStorage();
  store.holdDraft(draft("a"), { storage, now: 10_000 });
  assert.deepEqual(store.readHeld(OWNER, { storage, now: 11_000 }).map((item) => item.key), ["a"]);
  assert.deepEqual(store.readHeld(OTHER, { storage, now: 11_000 }), []);
  const key = store.heldKey(OWNER);
  assert.equal(key, "mawall:novo-pedido:v1:t1:b1:u1");
  assert.ok(storage.map.has(key));
});

test("vence em 12 h", () => {
  const storage = fakeStorage();
  store.holdDraft(draft("a"), { storage, now: 0 });
  const twelve = 12 * 60 * 60 * 1000;
  assert.equal(store.readHeld(OWNER, { storage, now: twelve - 1 }).length, 1);
  assert.equal(store.readHeld(OWNER, { storage, now: twelve + 1 }).length, 0);
});

test("o rascunho aberto desta aba nao aparece na lista dela; numa aba nova (recarregar) aparece", () => {
  const storage = fakeStorage();
  store.saveLive(draft("open"), { storage, now: 5_000 });
  assert.equal(store.readHeld(OWNER, { storage, now: 6_000 }).length, 0);
  // Outra aba (ou a pagina recarregada): o marcador vivo e de outra aba.
  const key = store.heldKey(OWNER);
  const raw = JSON.parse(storage.getItem(key));
  raw.drafts[0].live = "outra-aba";
  storage.setItem(key, JSON.stringify(raw));
  assert.deepEqual(store.readHeld(OWNER, { storage, now: 6_000 }).map((item) => item.key), ["open"]);
});

test("envio que saiu sem resposta volta congelado (unknown), nunca como novo", () => {
  const storage = fakeStorage();
  store.holdDraft(draft("x", { submit: { state: "sending", stage: "create", tries: 1 } }), { storage, now: 1 });
  const [back] = store.readHeld(OWNER, { storage, now: 2 });
  assert.equal(back.submit.state, "unknown");
  assert.equal(back.submit.tries, 1);
});

test("pedido criado com o recebimento no meio volta como 'falta receber': o criado e o corpo congelado ficam", () => {
  const storage = fakeStorage();
  const created = {
    orderId: "o1",
    billId: "b1",
    code: "#B-1",
    totalCents: 2890,
    paying: { pick: "[]", body: { method: "CASH", amountCents: 5000 } },
  };
  const sent = { kind: "direct", body: { channel: "COUNTER", items: [{ productId: "p", quantity: 1 }] }, charging: true };
  store.holdDraft(draft("c", { created, submit: { state: "sending", stage: "receive", tries: 1, sent } }), { storage, now: 1 });
  const [back] = store.readHeld(OWNER, { storage, now: 2 });
  assert.equal(back.submit.state, "unknown");
  assert.deepEqual(back.created, created, "o pedido criado (e o recebimento congelado) se perdeu");
  assert.deepEqual(back.submit.sent, sent, "o corpo congelado se perdeu");
});

test("no maximo 10 em espera, os mais novos ficam", () => {
  const storage = fakeStorage();
  for (let index = 0; index < 12; index += 1) {
    store.holdDraft(draft(`d${index}`), { storage, now: 1_000 + index });
  }
  const list = store.readHeld(OWNER, { storage, now: 2_000 });
  assert.equal(list.length, 10);
  assert.equal(list[0].key, "d11");
  assert.ok(!list.some((item) => item.key === "d0" || item.key === "d1"));
});

test("armazenamento bloqueado (aba privada): fica na memoria, sem erro", () => {
  const blocked = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("blocked");
    },
    removeItem() {
      throw new Error("blocked");
    },
  };
  const PRIVATE = { tenantId: "t9", branchId: "b9", userId: "u9" };
  store.holdDraft({ ...draft("mem"), owner: PRIVATE }, { storage: blocked, now: 1 });
  assert.deepEqual(store.readHeld(PRIVATE, { storage: blocked, now: 2 }).map((item) => item.key), ["mem"]);
  store.dropDraft(PRIVATE, "mem", { storage: blocked, now: 3 });
  assert.equal(store.readHeld(PRIVATE, { storage: blocked, now: 4 }).length, 0);
});

test("sair da conta apaga TODOS os rascunhos do aparelho; abrir apaga os de outra pessoa", () => {
  const storage = fakeStorage();
  store.holdDraft(draft("mine"), { storage, now: 1 });
  store.holdDraft({ ...draft("theirs"), owner: OTHER }, { storage, now: 1 });
  storage.setItem("outra-coisa", "fica");
  store.purgeForeignHeld(OWNER, storage);
  assert.ok(storage.map.has(store.heldKey(OWNER)));
  assert.ok(!storage.map.has(store.heldKey(OTHER)));
  store.purgeAllHeld(storage);
  assert.ok(!storage.map.has(store.heldKey(OWNER)));
  assert.equal(storage.getItem("outra-coisa"), "fica");
});

test("descartar e explicito e tem Desfazer", () => {
  // O ambiente de teste tem um `window` (jsdom) com localStorage proprio.
  const DISCARD = { tenantId: "t7", branchId: "b7", userId: "u7" };
  const item = { ...draft("gone"), owner: DISCARD };
  store.holdDraft(item);
  store.discardDraft(DISCARD, item);
  assert.equal(store.readHeld(DISCARD).length, 0);
  assert.equal(store.pendingDiscard(DISCARD).key, "gone");
  assert.equal(store.pendingDiscard(OTHER), null);
  store.undoDiscard(DISCARD);
  assert.deepEqual(store.readHeld(DISCARD).map((value) => value.key), ["gone"]);
  assert.equal(store.pendingDiscard(DISCARD), null);
});
