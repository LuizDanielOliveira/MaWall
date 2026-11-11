import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { React, click, loadComponent } from "./test-support/component-harness.mjs";
import { OWNER, clearHeld, settle, setupNovoPedido, unmountAll } from "./test-support/novo-pedido-fixture.mjs";

const require = createRequire(import.meta.url);
const { QueryClientProvider } = require("@tanstack/react-query");
const { createRoot } = require("react-dom/client");

/*
 * RETOMAR DEPOIS DE RECARREGAR (critico da Mesa, B1, 09/11/2026).
 *
 * O modal tomava o rascunho DENTRO do inicializador do redutor (gravava "vivo
 * desta aba" e avisava a espera no meio da renderizacao). Na primeira
 * abertura depois de recarregar a pagina, o React descarta essa renderizacao
 * (um pedaco do modal ainda chegando) e roda o inicializador de novo: a
 * segunda vez achava o rascunho "desta aba", filtrava, e nascia um Balcao
 * vazio; o rascunho sumia do "Retomar" e aparecia "aberto em outra aba" por
 * 30 s. O aviso da espera no meio da renderizacao era o "Cannot update a
 * component (TudoScreen) while rendering NovoPedidoModal".
 *
 * Aqui a renderizacao descartada e de verdade: o modal e um irmao que suspende
 * (um pedaco que chega 30 ms depois) ficam no mesmo Suspense, numa raiz fora
 * do `act`, como no navegador: o React mostra o substituto, joga fora o que
 * desenhou do modal e o monta de novo quando o pedaco chega. Arquivo proprio:
 * o React avisa uma vez por componente e por processo, e um teste que retoma
 * antes esconderia o aviso.
 *
 * Cada `setupNovoPedido()` carrega outra copia dos modulos (outro TAB): a
 * pagina recarregada e uma aba nova para o armazenamento do aparelho.
 */

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

const KEY = "mawall:novo-pedido:v1:t1:b1:u1";
const stored = () => JSON.parse(window.localStorage.getItem(KEY) ?? '{"drafts":[]}').drafts;
const announce = () => window.dispatchEvent(new window.StorageEvent("storage", { key: KEY }));
const tileIn = (np, name) => np.$$(".np-tile").find((element) => element.getAttribute("title") === name);

const ABILITIES = {
  open: true,
  delivery: false,
  deliveryMap: false,
  table: false,
  tableLines: true,
  tableOpen: false,
  tableReopen: false,
  receive: true,
  outOfRange: false,
  outOfRangeServer: false,
  customerSuggest: false,
};

/** As linhas da espera do host (o popover vai para o `body`, fora da caixa do modal). */
const hostLines = () => document.querySelectorAll(".np-host-pop .np-pop-line").length;

/** Um pedaco que chega depois: suspende na 1a vez e libera num temporizador. */
function lateChunk(ms = 150) {
  let ready = false;
  let gate = null;
  return function Late() {
    if (ready) return null;
    gate ??= new Promise((done) => {
      setTimeout(() => {
        ready = true;
        done();
      }, ms);
    });
    throw gate;
  };
}

/**
 * O host como a Tela de Tudo: a espera ("Retomar (N)") e o modal na MESMA
 * arvore, numa raiz de verdade (fora do `act`: o React descarta e refaz como
 * no navegador). Devolve como desmontar.
 */
function openFromHost(np, resumeKey) {
  const Late = lateChunk();
  const element = document.createElement("div");
  document.body.append(element);
  const previous = globalThis.IS_REACT_ACT_ENVIRONMENT;
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
  const root = createRoot(element);
  root.render(
    React.createElement(
      QueryClientProvider,
      { client: np.client },
      React.createElement(np.modal.HeldPopover, { owner: OWNER, anchor: null, onResume() {}, onClose() {} }),
      React.createElement(
        React.Suspense,
        { fallback: null },
        React.createElement(np.modal.default, { token: "tok", owner: OWNER, abilities: ABILITIES, onClose() {}, resumeKey }),
        React.createElement(Late),
      ),
    ),
  );
  return async () => {
    root.unmount();
    element.remove();
    await sleep(10);
    globalThis.IS_REACT_ACT_ENVIRONMENT = previous;
  };
}

/** Espera no relogio, sem `act` (a raiz do host anda sozinha, como no navegador). */
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(check, message, ms = 3_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) return;
    await sleep(20);
  }
  assert.ok(check(), message);
}

test("B1: recarregar e retomar pelo host: a 1a renderizacao descartada nao perde o rascunho, e a espera nao e acordada no meio dela", async () => {
  // A pagina antes de recarregar: Balcao com Batata e Coca, fechado (vai para a espera).
  const before = setupNovoPedido();
  const first = await before.open();
  await click(tileIn(before, "Batata Trufada"));
  await click(tileIn(before, "Coca-Cola Lata"));
  await click(before.$("#np-close"));
  await first.unmount();

  // A pagina recarregada: outro TAB. O host mostra a espera e o "Retomar" abre o modal.
  const np = setupNovoPedido();
  const [held] = np.store.readHeld(OWNER);
  assert.ok(held, "o rascunho nao foi para a espera");
  assert.equal(held.lines.length, 2);
  const errors = [];
  const original = console.error;
  console.error = (...args) => {
    errors.push(args.map(String).join(" "));
  };
  let close = null;
  try {
    try {
      close = openFromHost(np, held.key);
      // Enquanto o pedaco nao chega, a espera do host oferece o rascunho.
      await until(() => hostLines() === 1, "a espera do host nao listava o rascunho antes de retomar");
      await until(() => np.$$(".np-lines .np-line").length === 2, "o rascunho retomado nao voltou (nasceu um Balcao vazio)");
      await sleep(300);
    } finally {
      console.error = original;
    }
    assert.deepEqual(
      errors.filter((line) => /Cannot update a component/.test(line)),
      [],
      "o modal acordou quem mostra a espera no meio da propria renderizacao",
    );
    // Retomado aqui: vivo desta aba (a outra copia dos modulos o ve "aberto em outra aba").
    const live = stored().find((draft) => draft.key === held.key);
    assert.equal(typeof live?.live, "string", "o rascunho retomado nao ficou vivo nesta aba");
    assert.equal(np.store.readHeld(OWNER).find((draft) => draft.key === held.key)?.elsewhere, true);
    // A espera do host ja nao oferece o que esta aberto (o aviso saiu depois da montagem).
    assert.equal(hostLines(), 0, "a espera do host ainda lista o rascunho aberto");
    assert.equal(stored().length, 1, "o rascunho foi duplicado no aparelho");
  } finally {
    if (close) await close();
  }
});

test("B1: a passagem entre abas (A parou de bater, B retoma depois de recarregar) abre o MESMO rascunho em B, e A congela", async () => {
  const a = setupNovoPedido();
  await a.open();
  await click(tileIn(a, "Batata Trufada"));
  await settle(300);
  const [draft] = stored();
  assert.equal(typeof draft.live, "string");
  // A aba A travou: o batimento parou ha um minuto.
  const raw = JSON.parse(window.localStorage.getItem(KEY));
  for (const item of raw.drafts) if (item.key === draft.key) item.savedAt = Date.now() - 60_000;
  window.localStorage.setItem(KEY, JSON.stringify(raw));

  const b = setupNovoPedido();
  let close = null;
  try {
    close = openFromHost(b, draft.key);
    await until(() => b.$$(".np-lines .np-line").length === 1, "a aba B abriu um Balcao vazio em vez do rascunho");
    await sleep(300);
    const after = stored().find((item) => item.key === draft.key);
    assert.ok(after?.live && after.live !== draft.live, "a aba B nao tomou o rascunho");
    announce();
    await until(
      () => /novoPedido\.submit\.elsewhere\.taken/.test(a.$("#np-falta")?.textContent ?? ""),
      "a aba A nao congelou com 'aberto em outra aba'",
    );
    assert.equal(stored().length, 1);
  } finally {
    if (close) await close();
  }
});

test("B1: espiar o rascunho e puro: duas vezes da o mesmo, sem gravar nem avisar; o vivo desta aba volta, o de outra aba nunca; envio no meio volta incerto", () => {
  const store = loadComponent("features/novo-pedido/model/draft-store.ts");
  const { newDraft } = loadComponent("features/novo-pedido/model/draft.ts");
  const map = new Map();
  const storage = {
    getItem: (name) => (map.has(name) ? map.get(name) : null),
    setItem: (name, value) => map.set(name, String(value)),
    removeItem: (name) => map.delete(name),
  };
  const draftOf = (draftKey, over = {}) => ({
    ...newDraft({ owner: OWNER, channel: "balcao", brandId: null, now: 1_000, key: draftKey }),
    lines: [{ key: "l", productId: "p", name: "Coca", qty: 1, modifiers: [], summary: "", note: "", unitCents: 800, baseCents: 800 }],
    ...over,
  });
  const name = store.heldKey(OWNER);
  const liveIn = (draftKey, tab, savedAt) => {
    const raw = JSON.parse(storage.getItem(name));
    for (const item of raw.drafts) if (item.key === draftKey) Object.assign(item, { live: tab, savedAt });
    storage.setItem(name, JSON.stringify(raw));
  };
  store.holdDraft(draftOf("a"), { storage, now: 10_000 });
  const before = storage.getItem(name);
  let emits = 0;
  const stop = store.subscribeHeld(() => {
    emits += 1;
  });
  const one = store.peekDraft(OWNER, "a", { storage, now: 11_000 });
  const two = store.peekDraft(OWNER, "a", { storage, now: 11_000 });
  stop();
  assert.equal(one?.key, "a");
  assert.deepEqual(two, one, "a segunda chamada (renderizacao refeita) deu outro rascunho");
  assert.equal(storage.getItem(name), before, "espiar gravou no aparelho");
  assert.equal(emits, 0, "espiar avisou a espera no meio da renderizacao");
  // Vivo desta aba (a montagem ja o tomou): espiar de novo da o mesmo.
  store.saveLive(draftOf("a"), { storage, now: 12_000 });
  assert.equal(store.peekDraft(OWNER, "a", { storage, now: 13_000 })?.key, "a");
  // Vivo de outra aba com batimento recente: nunca; parado ha mais de 30 s: volta.
  liveIn("a", "outra-aba", 20_000);
  assert.equal(store.peekDraft(OWNER, "a", { storage, now: 25_000 }), null);
  assert.equal(store.peekDraft(OWNER, "a", { storage, now: 51_000 })?.key, "a");
  // Saiu no meio do envio: volta incerto (a tentativa seguinte repete a chave).
  store.holdDraft(draftOf("s", { submit: { state: "sending", tries: 1 } }), { storage, now: 60_000 });
  assert.equal(store.peekDraft(OWNER, "s", { storage, now: 61_000 })?.submit.state, "unknown");
  assert.equal(store.peekDraft(OWNER, "nenhum", { storage, now: 61_000 }), null);
});
