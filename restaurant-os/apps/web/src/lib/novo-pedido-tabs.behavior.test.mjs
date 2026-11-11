import assert from "node:assert/strict";
import test from "node:test";
import { click, input, waitFor } from "./test-support/component-harness.mjs";
import { clearHeld, key, OWNER, settle, setupNovoPedido, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";

/*
 * DUAS ABAS E A VIDA DO RASCUNHO (revisao W0-W3, achados 3, 8, 13, 34, 36,
 * 46, 49, 60, 69 e 77).
 *
 * Cada `setupNovoPedido()` carrega outra copia dos modulos (outro TAB): e o
 * que duas abas sao para o armazenamento do aparelho. O jsdom tem uma janela
 * so, entao o evento `storage` que o navegador manda para a OUTRA aba e
 * disparado aqui a mao, depois da escrita.
 *
 * Provas:
 * - o rascunho aberto numa aba aparece na outra como "aberto em outra aba",
 *   sem Retomar e sem lixeira;
 * - a aba que perdeu o rascunho (retomado na outra e criado la) congela e diz
 *   "Criado na outra aba, pedido #..." no proprio rodape; nada sai dela;
 * - recarregar (`pagehide`) poe em espera na hora; desmontar sem fechar (o
 *   host saiu, a permissao caiu) tambem;
 * - fechar durante o envio com "Cobrar agora": o pedido criado fica em espera
 *   para receber, e nada e cobrado com a tela fechada;
 * - sem espaco no aparelho, fechar avisa no modal e so o segundo toque sai;
 * - trocar de rascunho com um pedido criado que falta receber o guarda ("falta
 *   receber"), sem lixeira;
 * - rascunho de Entrega retomado sem a Entrega vira retirada, com aviso.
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
const announce = (name = KEY) => window.dispatchEvent(new window.StorageEvent("storage", { key: name }));
const tileIn = (np, name) => np.$$(".np-tile").find((element) => element.getAttribute("title") === name);
const buttonIn = (np, text) => np.$$("button").find((element) => element.textContent.includes(text));
const BILL = { id: "bill-1", totalCents: 2890, paidCents: 0, status: "OPEN" };

/** O batimento da outra aba parou ha um minuto (aba travada ou fechada a forca). */
function stale(draftKey) {
  const raw = JSON.parse(window.localStorage.getItem(KEY));
  for (const draft of raw.drafts) if (draft.key === draftKey) draft.savedAt = Date.now() - 60_000;
  window.localStorage.setItem(KEY, JSON.stringify(raw));
}

test("aberto numa aba aparece na outra como 'aberto em outra aba', sem Retomar nem lixeira", async () => {
  const a = setupNovoPedido();
  const viewA = await a.open();
  await click(tileIn(a, "Batata Trufada"));
  await settle(300);
  assert.equal(typeof stored()[0].live, "string", "o rascunho aberto nao ficou vivo");

  const b = setupNovoPedido();
  const viewB = await b.open();
  await waitFor(() => b.$("#np-espera"), "a outra aba nao contou o rascunho aberto");
  await click(b.$("#np-espera"));
  const line = await waitFor(() => b.$(".np-pop-held .np-pop-line"), "a lista nao abriu");
  void line;
  const row = b.$(".np-pop-held .np-pop-line");
  assert.match(row.textContent, /novoPedido\.held\.elsewhere/);
  assert.equal(buttonIn(b, "novoPedido.held.resume").disabled, true, "deu para retomar o aberto na outra aba");
  assert.equal(row.querySelector(".np-icon-btn").disabled, true, "deu para apagar o aberto na outra aba");
  // Retomar por chave (corrida) tambem recusa: a aba B segue com o rascunho dela.
  assert.equal(b.store.readHeld(OWNER)[0].elsewhere, true);
  await viewB.unmount();
  await viewA.unmount();
});

test("retomado na outra aba e criado la: esta congela, diz 'Criado na outra aba' e nao manda nada", async () => {
  const a = setupNovoPedido();
  const viewA = await a.open();
  await click(tileIn(a, "Batata Trufada"));
  await settle(300);
  const [draft] = stored();
  // A aba A parou de bater (travou); a aba B retoma e cria.
  stale(draft.key);
  const b = setupNovoPedido();
  const viewB = await b.open({ resumeKey: draft.key });
  announce();
  await waitFor(() => /novoPedido\.submit\.elsewhere\.taken/.test(a.$("#np-falta")?.textContent ?? ""), "a aba A nao viu que a outra abriu o rascunho");
  assert.match(a.$(".np-primary").textContent, /novoPedido\.primary\.closeHere/);
  // O batimento da aba A nao toma o rascunho de volta.
  await click(tileIn(a, "Coca-Cola Lata"));
  await settle(300);
  assert.notEqual(stored().find((item) => item.key === draft.key)?.live, undefined);
  await click(b.$(".np-primary"));
  await waitOutcome(b, 1, "a aba B nao criou");
  announce();
  announce(`${KEY}:done`);
  await waitFor(() => /novoPedido\.submit\.elsewhere\.created #B-4F21A/.test(a.$("#np-falta")?.textContent ?? ""), "a aba A nao disse que foi criado na outra");
  await click(a.$(".np-primary"));
  assert.deepEqual(a.outcomes, [{ kind: "empty" }], "fechar o criado na outra aba nao saiu limpo");
  assert.equal(a.calls.direct.length, 0, "a aba A mandou o pedido de novo");
  assert.equal(b.calls.direct.length, 1);
  assert.equal(stored().length, 0, "o rascunho criado voltou para a espera");
  await viewB.unmount();
  await viewA.unmount();
});

test("recarregar (pagehide) poe em espera na hora; desmontar sem fechar tambem", async () => {
  const a = setupNovoPedido();
  const viewA = await a.open();
  await click(tileIn(a, "Batata Trufada"));
  await settle(300);
  assert.equal(typeof stored()[0].live, "string");
  window.dispatchEvent(new window.Event("pagehide"));
  assert.equal(stored()[0].live, undefined, "recarregar nao pos em espera");
  await viewA.unmount();

  // O host desmonta o modal sem fechar (saiu da tela, a permissao caiu).
  clearHeld();
  document.body.innerHTML = "";
  const c = setupNovoPedido();
  const viewC = await c.open();
  await click(tileIn(c, "Coca-Cola Lata"));
  await settle(300);
  await viewC.unmount();
  assert.equal(stored().length, 1);
  assert.equal(stored()[0].live, undefined, "desmontar deixou o rascunho vivo e escondido");
  assert.equal(c.outcomes.length, 0);
  // A mesma aba ve o rascunho em "Em espera" ao abrir de novo.
  const again = await c.open();
  await waitFor(() => c.$("#np-espera"), "o rascunho sumiu do 'Em espera' desta aba");
  await again.unmount();
});

test("fechar durante o envio com 'Cobrar agora': o pedido criado fica em espera e nada e cobrado com a tela fechada", async () => {
  let release;
  const gate = new Promise((done) => {
    release = done;
  });
  const np = setupNovoPedido({ directResults: [{ bill: BILL, wait: gate }] });
  const view = await np.open();
  await click(tileIn(np, "Batata Trufada"));
  await click(np.$("#np-pay-first"));
  await waitFor(() => np.$("#np-cash-first"));
  await click(buttonIn(np, "R$ 50"));
  await click(np.$(".np-primary"));
  await waitFor(() => np.calls.direct.length === 1, "o envio nao saiu");
  await click(np.$("#np-close"));
  assert.deepEqual(np.outcomes, [{ kind: "held" }]);
  release();
  await settle(60);
  assert.equal(np.calls.payments.length, 0, "cobrou com a tela fechada");
  const [held] = np.store.readHeld(OWNER);
  assert.ok(held?.created, "o pedido criado nao ficou em espera para receber");
  assert.equal(held.created.code, "#B-4F21A");
  await view.unmount();
});

test("sem espaco no aparelho: fechar avisa no modal; o segundo toque sai e o rascunho fica nesta aba", async () => {
  const setItem = window.Storage.prototype.setItem;
  window.Storage.prototype.setItem = function quota(name, value) {
    if (String(name).startsWith("mawall:novo-pedido")) throw new window.DOMException("cheio", "QuotaExceededError");
    return setItem.call(this, name, value);
  };
  try {
    const np = setupNovoPedido();
    const view = await np.open();
    await click(tileIn(np, "Batata Trufada"));
    await click(np.$("#np-close"));
    assert.deepEqual(np.outcomes, [], "fechou calado sem guardar");
    assert.match(np.$("#np-holdfail")?.textContent ?? "", /novoPedido\.held\.noSpace/);
    await click(np.$("#np-close"));
    assert.deepEqual(np.outcomes, [{ kind: "held" }]);
    await view.unmount();
    // Nesta aba (memoria) ele continua em espera.
    const again = await np.open();
    await waitFor(() => np.$("#np-espera"), "o rascunho guardado so na memoria sumiu");
    await again.unmount();
  } finally {
    window.Storage.prototype.setItem = setItem;
  }
});

test("trocar de rascunho com um pedido criado que falta receber o guarda em espera ('falta receber'), sem lixeira", async () => {
  // Um rascunho qualquer em espera para trocar.
  const first = setupNovoPedido();
  const v1 = await first.open();
  await click(tileIn(first, "Coca-Cola Lata"));
  await click(first.$("#np-close"));
  await v1.unmount();

  const declined = Object.assign(new Error("A maquininha recusou."), { status: 422 });
  const np = setupNovoPedido({ directResults: [{ bill: BILL }], paymentResults: [{ error: declined }] });
  const view = await np.open();
  await click(tileIn(np, "Batata Trufada"));
  await click(buttonIn(np, "novoPedido.pay.card"));
  await click(buttonIn(np, "novoPedido.pay.debit"));
  await click(np.$(".np-primary"));
  await waitFor(() => np.$("#np-retry-pay"), "a falha do recebimento nao apareceu");
  await click(np.$("#np-espera"));
  await waitFor(() => np.$(".np-pop-held .np-pop-line"));
  await click(buttonIn(np, "novoPedido.held.resume"));
  await settle(30);
  const held = np.store.readHeld(OWNER).find((item) => item.created);
  assert.ok(held, "o pedido criado sumiu ao trocar de rascunho");
  assert.equal(held.created.code, "#B-4F21A");
  await click(np.$("#np-espera"));
  const row = await waitFor(() => np.$$(".np-pop-held .np-pop-line").find((element) => /novoPedido\.held\.due R\$ 28,90/.test(element.textContent)));
  void row;
  const due = np.$$(".np-pop-held .np-pop-line").find((element) => /novoPedido\.held\.due R\$ 28,90/.test(element.textContent));
  assert.ok(due, "a lista nao diz 'falta receber'");
  assert.equal(due.querySelector(".np-icon-btn").disabled, true, "deu para apagar um pedido que existe");
  await view.unmount();
});

test("rascunho de Entrega retomado sem a Entrega vira retirada com aviso; nada vai para /delivery", async () => {
  const first = setupNovoPedido({ delivery: true });
  const v1 = await first.open();
  await click(buttonIn(first, "novoPedido.channel.entrega"));
  await waitFor(() => first.$("#np-phone"));
  await input(first.$("#np-name"), "Juliana Prado");
  await key(first.$("#np-name"), { key: "Escape" });
  if (!first.outcomes.length) await click(first.$("#np-close"));
  await v1.unmount();
  const [saved] = stored();
  assert.equal(saved.channel, "entrega");

  const np = setupNovoPedido({ delivery: false });
  const view = await np.open({ resumeKey: saved.key });
  await waitFor(() => np.$("#np-notice"), "o aviso de que virou retirada nao apareceu");
  assert.match(np.$("#np-notice").textContent, /novoPedido\.notice\.deliveryOff/);
  assert.equal(np.$(".np-seg [aria-checked='true']").textContent.includes("novoPedido.channel.retirada"), true);
  assert.equal(np.calls.delivery.length, 0);
  assert.equal(np.calls.quotes.length, 0);
  await view.unmount();
});
