import assert from "node:assert/strict";
import test from "node:test";
import { act, click, loadComponent, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, button, clearHeld, DESENHO_NOVO, key, OWNER, settle, setupNovoPedido, tile, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";
import { cents, freeTable, occupied, offline, openMesa, pickAndItems, refused, salao, tableTile, writes } from "./test-support/salao-fake.mjs";

/*
 * A MESA DO "NOVO PEDIDO" DEPOIS DA REVISAO (09/11/2026): os achados altos e
 * medios da revisao da Mesa, cada um com a prova de que o defeito nao volta.
 *
 * O salao de mentira e fiel ao servidor (recibo por chave e por corpo, chave
 * obrigatoria, so pedido DRAFT recebe itens e envio, a regra da conta pedida):
 * se a tela mandar chave nova numa retentativa, a linha DUPLICA aqui.
 *
 * Altos: fechar no meio do lancamento (1); mesa que virou (2); copia velha do
 * rascunho e duas abas (3/6/7); conta e pedidos fora de ordem (5); a conta
 * relida pelo tempo real (M2-1); cobranca viva na conta (M2-2).
 */

const { invalidateOperationalQueries } = loadComponent("realtime/realtime-query-router.ts");

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

const trufada = (method, path, body) => method === "POST" && /\/items$/.test(path) && body?.productId === "trufada";
const coca = (method, path, body) => method === "POST" && /\/items$/.test(path) && body?.productId === "coca";
const itemsOf = (order) => order.items.filter((item) => item.status !== "CANCELLED").map((item) => item.productId).sort();
const launched = (sal, table = "t3") => sal.orderOf(table).filter((order) => order.status === "SENT" && order.id !== "o-old");

/** Espera mais longa (ate 3 s) para as releituras sob carga; o `waitFor` padrao da 1 s. */
async function waitLong(check, message) {
  for (let round = 0; round < 30 && !check(); round += 1) await settle(100);
  assert.ok(check(), message);
}

/** Segura a resposta de um passo ate o teste soltar (o passo fica "em voo"). */
function holdStep(sal, when) {
  let release;
  const gate = new Promise((done) => (release = done));
  let arrived;
  const reached = new Promise((done) => (arrived = done));
  let used = false;
  const inner = sal.server;
  const server = async (path, init) => {
    if (!used && when(init.method ?? "GET", path, init.body)) {
      used = true;
      arrived();
      await gate;
    }
    return inner(path, init);
  };
  return { sal: { ...sal, server }, release: () => release(), reached };
}

/* ---------------------------------- 1 ------------------------------------ */

test("1: fechar (X, Esc, veu) com o lancamento em voo nao fecha; os passos acabam aqui e nada dobra", async () => {
  const base = salao(occupied());
  const held = holdStep(base, trufada);
  const { np, view } = await openMesa(held.sal);
  await pickAndItems("03");
  await click($(".np-primary"));
  await held.reached;
  // O X diz que espera, e nem ele, nem o Esc, nem o veu fecham.
  assert.equal($("#np-close").getAttribute("aria-disabled"), "true", "o X nao disse que o lancamento esta em voo");
  assert.match($("#np-close").getAttribute("aria-label"), /novoPedido\.mesa\.closeWait/);
  await click($("#np-close"));
  await key(document.activeElement ?? document.body, { key: "Escape" });
  await act(async () => {
    $(".np-scrim").dispatchEvent(new window.MouseEvent("mousedown", { bubbles: true }));
  });
  assert.equal(np.outcomes.length, 0, "fechou com o lancamento em voo");
  held.release();
  await waitOutcome(np, 1, "o lancamento nao terminou");
  assert.equal(np.outcomes[0].kind, "created");
  const [order] = launched(base);
  assert.deepEqual(itemsOf(order), ["coca", "trufada"], "a linha duplicou");
  assert.equal(base.calls(/\/items$/).length, 2);
  assert.equal(np.store.readHeld(OWNER).length, 0, "o rascunho lancado ficou na espera");
  await view.unmount();
});

test("1: a tela sai no meio (o host desmonta): o progresso vai para a espera e retomar nao dobra a linha que ja entrou", async () => {
  const base = salao(occupied());
  const held = holdStep(base, trufada);
  // A Coca cai sem gravar (rede) depois que a tela ja saiu.
  base.fail(coca, offline);
  const { np, view } = await openMesa(held.sal);
  await pickAndItems("03");
  await click($(".np-primary"));
  await held.reached;
  await view.unmount();
  held.release();
  await waitFor(() => base.calls(/\/items$/).length === 2, "a segunda linha nao saiu");
  await settle(60);
  const [saved] = np.store.readHeld(OWNER);
  assert.ok(saved, "o rascunho nao foi para a espera");
  assert.equal(saved.table.progress.sent.length, 1, "o progresso feito com a tela fechada nao foi gravado");
  assert.equal(saved.submit.state, "unknown", "a espera nao ficou congelada (envio a confirmar)");
  const again = await np.open({ resumeKey: saved.key }, false);
  await waitFor(() => $(".np-primary"), "o rascunho em espera nao abriu");
  await click($(".np-primary"));
  await waitOutcome(np, 1, "a retomada nao lancou");
  const posts = base.calls(/\/items$/);
  assert.equal(posts.filter((entry) => entry.body.productId === "trufada").length, 1, "a linha que ja entrou foi mandada de novo");
  const [order] = launched(base);
  assert.deepEqual(itemsOf(order), ["coca", "trufada"]);
  await again.unmount();
});

/* ---------------------------------- 2 ------------------------------------ */

test("2: mesa que virou (outro cliente): a sacola e o cartao avisam, nada sai sem o gesto, e 'Usar a conta nova' lanca na sessao nova", async () => {
  const sal = salao(occupied());
  const { np, view } = await openMesa(sal);
  await pickAndItems("03");
  sal.turnOver("t3");
  await act(async () => {
    await np.client.invalidateQueries({ queryKey: ["tables"] });
  });
  await waitFor(() => $("#np-who-sum")?.hasAttribute("data-warn"), "a sacola nao avisou que a mesa mudou");
  assert.match($("#np-who-sum").textContent, /novoPedido\.mesa\.sumTurned/);
  assert.match($("#np-falta").textContent, /novoPedido\.missing\.tableTurned/);
  await click($(".np-primary"));
  await waitFor(() => $("#np-adopt"), "o botao principal nao levou ao gesto da mesa virada");
  assert.match($(".np-mesa-side").textContent, /novoPedido\.mesa\.turned 03/);
  await settle(30);
  assert.equal(sal.log.length, 0, "lancou na conta do cliente novo sem o gesto");
  await click($("#np-adopt"));
  await waitFor(() => !$("#np-who-sum")?.hasAttribute("data-warn"), "o gesto nao aceitou a mesa como esta");
  await click($(".np-primary"));
  await waitOutcome(np, 1, "nao lancou depois do gesto");
  assert.equal(sal.calls(/^POST \/orders$/)[0].body.tableSessionId, "s-new");
  assert.deepEqual(sal.billOf("t3").items.map((item) => item.nameSnapshot).sort(), ["Batata Trufada", "Coca-Cola Lata"]);
  await view.unmount();
});

test("2: a mesa vira entre a tela e o envio (a lista ainda nao sabia): o envio le a mesa, para no aviso e nada sai", async () => {
  const sal = salao(occupied());
  const { np, view } = await openMesa(sal);
  await pickAndItems("03");
  sal.turnOver("t3");
  await click($(".np-primary"));
  await waitFor(() => $("#np-adopt"), "o envio nao parou na mesa virada");
  assert.deepEqual(writes(sal), [], "o envio re-apontou para o cliente novo");
  assert.equal(np.outcomes.length, 0);
  await view.unmount();
});

test("2: rascunho em espera retomado depois de a mesa virar: avisa e nunca lanca na conta do cliente novo sozinho", async () => {
  const sal = salao(occupied());
  const first = await openMesa(sal);
  await pickAndItems("03");
  await click($("#np-close"));
  await waitOutcome(first.np, 1);
  await first.view.unmount();
  const [saved] = first.np.store.readHeld(OWNER);
  assert.equal(saved.table.seen, "s-03", "a sessao vista na escolha nao ficou no rascunho");
  // A virada chega como evento de mesa (a lista guardada fica velha).
  sal.turnOver("t3");
  await first.np.client.invalidateQueries({ queryKey: ["tables"] });
  const again = await first.np.open({ resumeKey: saved.key }, false);
  await waitFor(() => /novoPedido\.missing\.tableTurned/.test($("#np-falta")?.textContent ?? ""), "a mesa virada nao entrou no Falta na retomada");
  await click($(".np-primary"));
  await waitFor(() => $("#np-adopt"), "o botao principal nao levou ao gesto da mesa virada");
  await settle(60);
  assert.deepEqual(writes(sal), [], "a retomada lancou na conta do cliente novo");
  await again.unmount();
});

/* -------------------------------- 3/6/7 ---------------------------------- */

test("3/6/7: copia velha do rascunho (outra aba, recarregar): cada passo repete a MESMA chave e a linha que ja entrou nao dobra", async () => {
  const sal = salao(occupied());
  // A Coca grava e a resposta se perde.
  sal.fail(coca, offline, true);
  const { np, view } = await openMesa(sal);
  await pickAndItems("03");
  await click($(".np-primary"));
  await waitFor(() => $(".np-primary")?.getAttribute("data-state") === "unknown", "a falha incerta nao apareceu");
  const firstKeys = Object.fromEntries(sal.log.map((entry) => [`${entry.method} ${entry.path} ${entry.body?.productId ?? ""}`, entry.key]));
  await click($("#np-close"));
  await waitOutcome(np, 1);
  await view.unmount();
  const [saved] = np.store.readHeld(OWNER);
  // A copia mais velha possivel (tirada antes de qualquer passo): sem sessao,
  // sem pedido, sem linha enviada, sem chave nenhuma no progresso.
  const stale = structuredClone(saved);
  stale.table.progress = { sessionId: null, opened: false, resumed: false, orderId: null, base: null, sent: [] };
  np.store.holdDraft(stale);
  const again = await np.open({ resumeKey: stale.key }, false);
  await waitFor(() => $(".np-primary"));
  await click($(".np-primary"));
  await waitOutcome(np, 2, "a copia velha nao lancou");
  for (const entry of sal.log) {
    const name = `${entry.method} ${entry.path} ${entry.body?.productId ?? ""}`;
    if (firstKeys[name]) assert.equal(entry.key, firstKeys[name], `o passo ${name} mudou de chave na copia velha`);
  }
  assert.equal(sal.calls(/^POST \/orders$/).length, 2);
  const [order] = launched(sal);
  assert.deepEqual(itemsOf(order), ["coca", "trufada"], "a linha que ja tinha entrado dobrou");
  // Lancado: as chaves dos passos saem do aparelho.
  await settle(60);
  assert.deepEqual(Object.keys(window.localStorage).filter((name) => name.startsWith("restaurant-os:novo-pedido")), [], "chaves ficaram para tras");
  await again.unmount();
});

test("3: duas abas: a outra retomou (esta parou de bater) e lancou; esta toca Lancar e nada sai daqui", async () => {
  const sal = salao(occupied());
  const a = setupNovoPedido({ table: true, tableServer: sal.server });
  const viewA = await a.open();
  await click(button("novoPedido.channel.mesa", a.root()));
  await waitFor(() => a.$(".np-table"));
  await click(a.$$(".np-table").find((element) => element.querySelector("b")?.textContent === "03"));
  await waitFor(() => a.$("#np-go-menu"));
  await click(a.$("#np-go-menu"));
  await waitFor(() => a.$$(".np-tile").length);
  await click(a.$$(".np-tile").find((element) => element.getAttribute("title") === "Batata Trufada"));
  await settle(300);
  const KEY = "mawall:novo-pedido:v1:t1:b1:u1";
  const raw = JSON.parse(window.localStorage.getItem(KEY));
  const draftKey = raw.drafts[0].key;
  // A aba A travou (batimento parado ha um minuto); a aba B retoma e lanca.
  raw.drafts[0].savedAt = Date.now() - 60_000;
  window.localStorage.setItem(KEY, JSON.stringify(raw));
  const b = setupNovoPedido({ table: true, tableServer: sal.server });
  const viewB = await b.open({ resumeKey: draftKey }, false);
  await waitFor(() => b.$(".np-primary") && !b.$(".np-primary").getAttribute("aria-disabled"), "a aba B nao ficou pronta");
  await click(b.$(".np-primary"));
  await waitOutcome(b, 1, "a aba B nao lancou");
  const before = sal.log.length;
  await click(a.$(".np-primary"));
  await settle(120);
  assert.equal(sal.log.length, before, "a aba A mandou o pedido de novo");
  assert.match(a.$("#np-falta").textContent, /novoPedido\.submit\.elsewhere/);
  assert.equal(launched(sal).length, 1);
  await viewB.unmount();
  await viewA.unmount();
});

/* ---------------------------------- 5 ------------------------------------ */

/** Toda projecao que a tela mostrou ate `stop()` (sem perder a intermediaria). */
function watchProjection() {
  const seen = [];
  const read = () => {
    const value = cents($("#np-table-after")?.textContent)[0];
    if (value != null && seen.at(-1) !== value) seen.push(value);
  };
  const observer = new window.MutationObserver(read);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  read();
  return { seen, stop: () => observer.disconnect() };
}

test("5: envio incerto e a releitura chega fora de ordem (os pedidos atrasados, depois a conta atrasada): so aparece o valor do servidor", async () => {
  for (const late of ["orders", "bill"]) {
    clearHeld();
    document.body.innerHTML = "";
    const sal = salao(occupied({ pct: 10 }));
    sal.fail((method, path) => method === "PATCH" && path.endsWith("/send"), offline, true);
    // A leitura atrasada so passa a segurar no envio (antes dele a tela le a
    // conta para conferir a cobranca).
    let release = null;
    const inner = sal.server;
    const server = async (path, init) => {
      if ((init.method ?? "GET") === "PATCH" && path.endsWith("/send") && !release) {
        release = late === "orders" ? sal.holdSession() : sal.holdBill();
      }
      return inner(path, init);
    };
    const { view } = await openMesa({ ...sal, server }, { serviceFeePercent: 10 });
    await pickAndItems("03");
    await waitFor(() => cents($("#np-table-after")?.textContent)[0] === 8338, "a projecao antes do envio nao e a do servidor");
    const watch = watchProjection();
    await click($(".np-primary"));
    await waitFor(() => $(".np-primary")?.getAttribute("data-state") === "unknown", "a falha incerta nao apareceu");
    const lateReads = () => sal.reads(late === "orders" ? /orders\/session/ : /bills\/session/).length;
    const before = lateReads();
    // A outra leitura ja voltou (nova); a atrasada esta presa.
    await settle(80);
    release();
    await waitLong(() => lateReads() >= before, "a releitura atrasada nao saiu");
    await waitLong(() => cents($("#np-table-after")?.textContent)[0] === 8338, "a projecao nao voltou depois das duas leituras");
    await settle(40);
    watch.stop();
    assert.equal(sal.billOf("t3").totalCents, 8338);
    assert.deepEqual(watch.seen, [8338], `com ${late} atrasado a tela mostrou ${watch.seen.join(" -> ")}`);
    await view.unmount();
  }
});

test("5: sem lancamento, o garcom envia o rascunho e o tempo real rele: a conta nova chega antes dos pedidos e a projecao nunca soma o envio duas vezes", async () => {
  const waiter = [{ id: "i-w", productId: "chopp", quantity: 2, status: "DRAFT", unitPriceCents: 1200, totalCents: 2400, product: { name: "Chopp" } }];
  const sal = salao(occupied({ pct: 10, draftItems: waiter }));
  const { np, view } = await openMesa(sal, { serviceFeePercent: 10 });
  await pickAndItems("03", ["Batata Trufada"]);
  // 3890 + 2890 + 2400 (vai junto) = 9180, servico 918: 10098 (antes e depois do envio do garcom).
  await waitFor(() => cents($("#np-table-after")?.textContent)[0] === 10098);
  const watch = watchProjection();
  const release = sal.holdSession();
  const billReads = sal.reads(/bills\/session/).length;
  sal.waiterSend("t3");
  await act(async () => {
    invalidateOperationalQueries(["order.sent", "bill.updated"], np.client);
  });
  // A conta ja voltou (com o Chopp); os pedidos ainda mostram o Chopp no rascunho.
  await waitFor(() => sal.reads(/bills\/session/).length > billReads, "a conta nao foi relida");
  await settle(80);
  release();
  await settle(120);
  watch.stop();
  assert.deepEqual(watch.seen, [10098], `a projecao passou por ${watch.seen.join(" -> ")}`);
  await view.unmount();
});

/* --------------------------------- M2-1 ---------------------------------- */

test("M2-1: outro aparelho da desconto, envia o rascunho do garcom e pede a conta: o tempo real rele a conta e a projecao acompanha", async () => {
  const sal = salao(occupied({ pct: 10, allowAfter: true }));
  const { np, view } = await openMesa(sal, { serviceFeePercent: 10, allowAfterRequest: true });
  await pickAndItems("03", ["Coca-Cola Lata"]);
  // 3890 + 800 = 4690, servico 469: 5159.
  await waitFor(() => cents($("#np-table-after")?.textContent)[0] === 5159);
  const route = async (events) => {
    await act(async () => {
      invalidateOperationalQueries(events, np.client);
    });
    await settle(80);
  };
  // (a) Desconto de R$ 20,00 no Caixa.
  sal.billOf("t3").discountCents = 2000;
  sal.recalc(sal.billOf("t3"));
  await route(["bill.discount_applied"]);
  await waitFor(() => cents($("#np-table-after")?.textContent)[0] === 3159, `o desconto nao chegou: ${$("#np-table-after")?.textContent}`);
  // (b) O garcom manda o rascunho dele (Chopp 2x) para a cozinha.
  sal.waiterAdd("t3", { id: "i-w", productId: "chopp", quantity: 2, unitPriceCents: 1200, totalCents: 2400, product: { name: "Chopp" } });
  sal.waiterSend("t3");
  await route(["order.sent", "table_session.updated", "table.updated", "bill.updated"]);
  // 3890 + 2400 + 800 = 7090, servico 709, desconto 2000: 5799.
  await waitFor(() => cents($("#np-table-after")?.textContent)[0] === 5799, `o envio do garcom nao chegou: ${$("#np-table-after")?.textContent}`);
  // (c) O caixa pede a conta (a filial deixa lancar): a taxa trava.
  sal.requestBill("t3");
  await route(["bill.payment_requested"]);
  // Taxa travada em 629 (6290 * 10%): 6290 + 800 + 629 - 2000 = 5719.
  await waitFor(() => cents($("#np-table-after")?.textContent)[0] === 5719, `a conta pedida nao chegou: ${$("#np-table-after")?.textContent}`);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(sal.billOf("t3").totalCents, 5719, "a conta do servidor nao e a que a tela prometeu");
  await view.unmount();
});

test("M2-1: com o socket caido, a conta da mesa e relida sozinha (como o salao)", async () => {
  const sal = salao(occupied({ pct: 10 }));
  const { view } = await openMesa(sal, { serviceFeePercent: 10, realtime: { connected: false } });
  await click(tableTile("03"));
  await waitFor(() => cents($("#np-bill-total")?.textContent)[0] === 4279);
  sal.billOf("t3").discountCents = 1000;
  sal.recalc(sal.billOf("t3"));
  // Nenhum evento chega (o socket caiu): a leitura de 3 em 3 s traz o desconto.
  for (let round = 0; round < 12 && cents($("#np-bill-total")?.textContent)[0] !== 3279; round += 1) await settle(400);
  assert.equal(cents($("#np-bill-total")?.textContent)[0], 3279, "a conta nao foi relida com o socket caido");
  await view.unmount();
});

test("5: conta legivel sem order.view: o cartao mostra a conta (sem erro preso nem 'Tentar de novo') e a sacola nao projeta", async () => {
  const sal = salao(occupied({ pct: 10 }));
  let orderReads = 0;
  const denied = async (path, init) => {
    if (/^\/orders\/session\//.test(path)) {
      orderReads += 1;
      throw Object.assign(new Error("Sem permissao"), { status: 403 });
    }
    return sal.server(path, init);
  };
  const { view } = await openMesa({ ...sal, server: denied }, { tableLines: false, serviceFeePercent: 10 });
  await click(tableTile("03"));
  await waitFor(() => cents($("#np-bill-total")?.textContent)[0] === 4279, "a conta nao apareceu sem order.view");
  assert.ok(orderReads >= 1, "a prova nao exercitou a leitura negada dos pedidos");
  assert.ok(!$(".np-mesa-side [role='alert']"), "o cartao ficou preso no erro dos pedidos");
  assert.ok(!$("#np-bill-retry"));
  await click($("#np-go-menu"));
  await waitFor(() => tile("Coca-Cola Lata"), "o cardapio nao abriu");
  await click(tile("Coca-Cola Lata"));
  await waitFor(() => $("#np-table-now"), "a sacola nao mostrou a conta da mesa");
  assert.ok(!$("#np-table-after"), "projetou a conta sem conhecer o rascunho da sessao");
  await view.unmount();
});

/* --------------------------------- M2-2 ---------------------------------- */

test("M2-2: cobranca viva na maquininha: o cartao avisa, nao oferece reabrir e o lancamento nao muda a conta", async () => {
  const charge = { id: "c-1", status: "PENDING", rail: "TERMINAL", amountCents: 4279 };
  // (a) A filial deixa lancar com a conta pedida: lancar mudaria o total que a maquininha cobra.
  const sal = salao(occupied({ billStatus: "PAYMENT_REQUESTED", tableStatus: "WAITING_PAYMENT", allowAfter: true, paymentCharges: [charge] }));
  const { np, view } = await openMesa(sal, { allowAfterRequest: true, tableReopen: true });
  await click(tableTile("03"));
  await waitFor(() => $("#np-charge"), "o cartao nao avisou a cobranca viva");
  assert.match($("#np-charge").textContent, /novoPedido\.mesa\.chargeTerminal/);
  assert.ok(!$("#np-reopen"), "ofereceu reabrir com a cobranca viva");
  assert.doesNotMatch($(".np-mesa-side").textContent, /novoPedido\.mesa\.billAfter/, "o cartao disse que os itens entram na conta em cobranca");
  assert.match($("#np-falta").textContent, /novoPedido\.missing\.chargeLive/);
  await click($("#np-go-menu"));
  await waitFor(() => tile("Coca-Cola Lata"));
  await click(tile("Coca-Cola Lata"));
  await click($(".np-primary"));
  await settle(60);
  assert.deepEqual(writes(sal), [], "lancou com a cobranca viva na conta");
  assert.equal(np.outcomes.length, 0);
  await view.unmount();
});

test("M2-2: conta pedida travada com cobranca viva: o cartao diz so a cobranca (nada de 'reabra a conta') e o 'Ir para os itens' aponta para ela", async () => {
  const charge = { id: "c-3", status: "PENDING", rail: "TERMINAL", amountCents: 4279 };
  const sal = salao(occupied({ billStatus: "PAYMENT_REQUESTED", tableStatus: "WAITING_PAYMENT", paymentCharges: [charge] }));
  const { view } = await openMesa(sal, { tableReopen: true });
  await click(tableTile("03"));
  await waitFor(() => $("#np-charge"), "o cartao nao avisou a cobranca viva");
  assert.doesNotMatch($(".np-mesa-side").textContent, /novoPedido\.mesa\.billLocked/, "o cartao mandou reabrir a conta que esta em cobranca");
  assert.ok(!$("#np-bill-lock"));
  assert.ok(!$("#np-reopen"), "ofereceu reabrir com a cobranca viva");
  const go = $("#np-go-menu");
  assert.equal(go.getAttribute("aria-disabled"), "true", "a conta pedida travada deixou ir aos itens");
  assert.equal(go.getAttribute("aria-describedby"), "np-charge", "o motivo da trava nao aponta para a cobranca");
  assert.match(go.getAttribute("title") ?? "", /novoPedido\.mesa\.chargeLive/);
  assert.ok($(`#${go.getAttribute("aria-describedby")}`), "o motivo apontado nao existe");
  await view.unmount();
});

test("M2-2: a cobranca comeca entre a tela e o envio: o envio le a conta, recusa no proprio botao e nada sai", async () => {
  const sal = salao(occupied());
  const { np, view } = await openMesa(sal);
  await pickAndItems("03");
  sal.billOf("t3").paymentCharges.push({ id: "c-2", status: "PENDING", rail: "PIX", amountCents: 4279 });
  await click($(".np-primary"));
  await waitFor(() => /novoPedido\.mesa\.chargeLive/.test($("#np-falta")?.textContent ?? ""), "o envio nao recusou pela cobranca viva");
  assert.deepEqual(writes(sal), [], "o envio mudou a conta com a cobranca viva");
  assert.ok(!$(".np-line[data-bad]"), "a recusa da cobranca marcou uma linha");
  assert.equal(np.outcomes.length, 0);
  await view.unmount();
});

test("M2-2: o servidor recusa o envio por cobranca viva (409 TERMINAL_CHARGE_LIVE_LOCK): faixa propria, nenhuma linha marcada", async () => {
  const sal = salao(occupied());
  sal.fail(
    (method, path) => method === "PATCH" && path.endsWith("/send"),
    refused("Cancele ou concilie a cobranca na maquininha antes de alterar o total da conta.", 409, { code: "TERMINAL_CHARGE_LIVE_LOCK" }),
  );
  const { view } = await openMesa(sal);
  await pickAndItems("03");
  await click($(".np-primary"));
  await waitFor(() => /novoPedido\.mesa\.chargeLive/.test($("#np-falta")?.textContent ?? ""), "a recusa da cobranca nao teve faixa propria");
  assert.ok(!$(".np-line[data-bad]"));
  await view.unmount();
});

/* -------------------------------- medios --------------------------------- */

test("10/13/25: a recusa do envio que nomeia uma linha ja no rascunho nao a marca; Tentar de novo repete so o envio", async () => {
  const sal = salao(occupied());
  sal.fail((method, path) => method === "PATCH" && path.endsWith("/send"), refused("Praça inativa para Batata Trufada."));
  const { np, view } = await openMesa(sal);
  await pickAndItems("03");
  await click($(".np-primary"));
  await waitFor(() => /Praça inativa para Batata Trufada/.test($("#np-falta")?.textContent ?? ""), "a frase do servidor nao apareceu na faixa");
  assert.ok(!$(".np-line[data-bad]"), "a linha que ja esta no rascunho virou 'ruim'");
  assert.equal($$(".np-line .np-fixacts").length, 0, "ofereceu Tirar/Trocar numa linha que ja esta na mesa");
  assert.ok(!$(".np-primary").getAttribute("aria-disabled"), "o botao ficou preso num conserto impossivel");
  await waitFor(() => document.activeElement?.classList.contains("np-primary"), "o foco nao foi para o Tentar de novo");
  const items = sal.calls(/\/items$/).length;
  await click($(".np-primary"));
  await waitOutcome(np, 1, "a nova tentativa nao lancou");
  assert.equal(sal.calls(/\/items$/).length, items, "a nova tentativa mandou as linhas de novo");
  assert.equal(sal.calls(/\/send$/).length, 2);
  await view.unmount();
});

test("13/25: retomar com o preco mudado nao marca nem reprecifica a linha que ja esta na mesa; Tirar e Trocar nao a tocam", async () => {
  const sal = salao(occupied());
  // A Coca e recusada (nada gravou dela); a Trufada ja entrou no rascunho.
  sal.fail(coca, refused("Produto indisponível: Coca-Cola Lata."));
  const first = await openMesa(sal);
  await pickAndItems("03");
  await click($(".np-primary"));
  await waitFor(() => $(".np-line[data-bad]"), "a recusa da Coca nao marcou a linha dela");
  await click($("#np-close"));
  await waitOutcome(first.np, 1);
  await first.view.unmount();
  const [saved] = first.np.store.readHeld(OWNER);
  assert.equal(saved.table.progress.sent.length, 1);
  // O gerente sobe o preco da Trufada.
  const products = [
    { id: "smash", name: "Smash Duplo", priceCents: 3890, isActive: true, isAvailable: true, sortOrder: 0, categoryId: "lanches", category: { id: "lanches", name: "Lanches", sortOrder: 1, isActive: true, brands: [] }, kitchenStationId: "k", kitchenStation: { id: "k", isActive: true }, modifierGroups: [] },
    { id: "trufada", name: "Batata Trufada", priceCents: 3290, isActive: true, isAvailable: true, sortOrder: 0, categoryId: "lanches", category: { id: "lanches", name: "Lanches", sortOrder: 1, isActive: true, brands: [] }, kitchenStationId: "k", kitchenStation: { id: "k", isActive: true }, modifierGroups: [] },
    { id: "coca", name: "Coca-Cola Lata", priceCents: 800, isActive: true, isAvailable: true, sortOrder: 0, categoryId: "bebidas", category: { id: "bebidas", name: "Bebidas", sortOrder: 2, isActive: true, brands: [] }, kitchenStationId: "k", kitchenStation: { id: "k", isActive: true }, modifierGroups: [] },
  ];
  const np = setupNovoPedido({ table: true, tableServer: sal.server, products });
  const view = await np.open({ resumeKey: saved.key }, false);
  await waitFor(() => $$(".np-line").length === 2, "o rascunho nao voltou");
  await settle(120);
  const sentRow = $$(".np-line").find((row) => /Batata Trufada/.test(row.textContent));
  assert.ok(sentRow.querySelector(".np-sentline"), "a linha da mesa nao ficou travada");
  assert.equal(sentRow.hasAttribute("data-bad"), false, "a reconferencia marcou a linha que ja esta na mesa");
  assert.match(sentRow.textContent, /R\$ 28,90/, "a linha da mesa foi reprecificada (o servidor cobra 28,90)");
  assert.equal(sentRow.querySelector(".np-fixacts"), null);
  assert.doesNotMatch(document.body.textContent, /novoPedido\.cart\.recheckPrice/, "a reconferencia avisou preco mudado de uma linha que ja esta na mesa");
  // Apagar pelo teclado tambem nao a tira (nada de "Desfazer" falso).
  await key(sentRow, { key: "Delete" });
  assert.ok(!$("#np-undo-line"), "mostrou Desfazer de uma remocao que nao houve");
  assert.ok($$(".np-line").some((row) => /Batata Trufada/.test(row.textContent)));
  await view.unmount();
});

test("15/42: conta pedida com a sacola vazia: o Falta diz reabrir (sem a permissao, trocar de mesa) e o botao principal nunca leva ao cardapio", async () => {
  for (const tableReopen of [true, false]) {
    clearHeld();
    document.body.innerHTML = "";
    const sal = salao(occupied({ billStatus: "PAYMENT_REQUESTED", tableStatus: "WAITING_PAYMENT" }));
    const { view } = await openMesa(sal, { tableReopen });
    await click(tableTile("03"));
    await waitFor(() => $(".np-mesa-side .np-billblock"), "a trava da conta nao apareceu");
    const code = tableReopen ? "reopenBill" : "reopenBillAsk";
    assert.match($("#np-falta").textContent, new RegExp(`novoPedido\\.missing\\.${code}`), `sem itens o Falta nao disse ${code}`);
    assert.doesNotMatch($("#np-falta").textContent, /missing\.product/, "o Falta pediu um produto que nao pode entrar");
    await click($(".np-primary"));
    await key(document.activeElement ?? document.body, { key: "Enter", ctrlKey: true });
    await settle(60);
    assert.ok(!tile("Batata Trufada"), "o botao principal levou ao cardapio com a conta travada");
    assert.ok($(".np-mesa-side"), "saiu do passo da mesa");
    assert.equal(sal.log.length, 0);
    await view.unmount();
  }
});

test("22: sem espaco no aparelho no meio do lancamento: o topo avisa que o progresso nao fica guardado", async () => {
  const sal = salao(occupied());
  const { np, view } = await openMesa(sal);
  await pickAndItems("03", ["Batata Trufada"]);
  const setItem = window.Storage.prototype.setItem;
  window.Storage.prototype.setItem = function quota(name, value) {
    if (String(name).startsWith("mawall:novo-pedido")) throw new window.DOMException("cheio", "QuotaExceededError");
    return setItem.call(this, name, value);
  };
  try {
    await click($(".np-primary"));
    await waitFor(() => /novoPedido\.notice\.tableMemory/.test($("#np-notice")?.textContent ?? "") || np.outcomes.length, "o aviso de espaco nao apareceu");
    assert.match($("#np-notice")?.textContent ?? "", /novoPedido\.notice\.tableMemory/);
  } finally {
    window.Storage.prototype.setItem = setItem;
  }
  await waitOutcome(np, 1);
  await view.unmount();
});

test("23: a sessao que este rascunho abriu foi cancelada: avisa, 'Abrir a mesa de novo' abre outra e as linhas entram uma vez", async () => {
  const sal = salao({ tables: [freeTable("t1", "01"), freeTable("t2", "02")] });
  // A mesa abre; o POST /orders cai sem resposta.
  sal.fail((method, path) => method === "POST" && path === "/orders", offline);
  const { np, view } = await openMesa(sal);
  await pickAndItems("01");
  await click($(".np-primary"));
  await waitFor(() => $(".np-primary")?.getAttribute("data-state") === "unknown", "a falha incerta nao apareceu");
  // O caixa ve a mesa aberta e vazia e cancela a sessao.
  sal.cancelSession("t1");
  await click($(".np-primary"));
  await waitFor(() => $("#np-adopt"), "a sessao morta nao pediu o gesto");
  assert.match($(".np-mesa-side").textContent, /novoPedido\.mesa\.turnedFree 01/);
  assert.equal(sal.calls(/^POST \/orders$/).length, 1, "insistiu na sessao morta");
  await click($("#np-adopt"));
  await waitFor(() => !$("#np-adopt"), "o gesto nao aceitou a mesa");
  await click($(".np-primary"));
  await waitOutcome(np, 1, "nao lancou depois de abrir de novo");
  assert.equal(sal.calls(/\/table-sessions\/open/).length, 2, "nao abriu a mesa de novo");
  const opened = sal.calls(/\/table-sessions\/open/);
  assert.notEqual(opened[0].key, opened[1].key, "abrir de novo reusou a chave da sessao morta");
  const [order] = launched(sal, "t1");
  assert.deepEqual(itemsOf(order), ["coca", "trufada"]);
  await view.unmount();
});

test("24/44: o garcom enviou o rascunho antes do nosso envio: pousa como lancado, sem recusa, sem repetir e sem dobro", async () => {
  const sal = salao(occupied());
  sal.fail((method, path) => method === "PATCH" && path.endsWith("/send"), offline);
  const { np, view } = await openMesa(sal);
  await pickAndItems("03");
  await click($(".np-primary"));
  await waitFor(() => $(".np-primary")?.getAttribute("data-state") === "unknown", "a falha incerta nao apareceu");
  // O garcom ve os itens no rascunho dele e envia pelo app.
  sal.waiterSend("t3");
  await click($(".np-primary"));
  await waitOutcome(np, 1, "ficou preso na recusa do envio");
  assert.equal(np.outcomes[0].kind, "created");
  assert.doesNotMatch($("#np-falta")?.textContent ?? "", /Apenas pedidos em draft/);
  assert.equal(sal.calls(/\/send$/).length, 1, "repetiu o envio que o garcom ja tinha feito");
  const sent = sal.orderOf("t3").filter((order) => order.status === "SENT" && order.id !== "o-old");
  assert.equal(sent.length, 1, "relancou num rascunho novo");
  assert.deepEqual(itemsOf(sent[0]), ["coca", "trufada"]);
  await view.unmount();
});

test("44: o garcom envia o rascunho no meio dos itens: o que ja entrou fica, o resto vai num rascunho novo, sem dobro", async () => {
  const sal = salao(occupied());
  // Na Coca, o garcom acabou de enviar o rascunho (com a Trufada dentro).
  sal.fail(coca, () => {
    sal.waiterSend("t3");
    return refused("Pedido em draft não encontrado")();
  });
  const { np, view } = await openMesa(sal);
  await pickAndItems("03");
  await click($(".np-primary"));
  await waitOutcome(np, 1, "nao seguiu com o resto num rascunho novo");
  const sent = sal.orderOf("t3").filter((order) => order.status === "SENT" && order.id !== "o-old");
  assert.equal(sent.length, 2);
  assert.deepEqual(sent.map(itemsOf).flat().sort(), ["coca", "trufada"], "uma linha dobrou ou sumiu");
  assert.ok(!$(".np-line[data-bad]"));
  await view.unmount();
});

test("27: a conta fecha no meio dos itens: a recusa fica na faixa, nenhuma linha vira 'ruim'", async () => {
  const sal = salao(occupied());
  sal.fail(trufada, refused("A conta já foi fechada. Não é possível alterar pedidos."));
  const { view } = await openMesa(sal);
  await pickAndItems("03");
  await click($(".np-primary"));
  await waitFor(() => /A conta já foi fechada/.test($("#np-falta")?.textContent ?? ""), "a recusa da conta nao apareceu");
  assert.ok(!$(".np-line[data-bad]"), "uma linha legitima foi marcada pela recusa da conta");
  await view.unmount();
});

test("30/32/57: descartar rascunho de mesa com passo no servidor: com itens no rascunho da mesa nao descarta; com a mesa aberta, avisa o que fica", async () => {
  // Itens no rascunho: o menu nao oferece Descartar e diz por que.
  const sal = salao(occupied());
  sal.fail(coca, refused("Produto indisponível: Coca-Cola Lata."));
  const { np, view } = await openMesa(sal);
  await pickAndItems("03");
  await click($(".np-primary"));
  await waitFor(() => $(".np-line[data-bad]"));
  await click($("#np-cartmenu"));
  await waitFor(() => $("#np-nodiscard"), "o menu nao disse por que nao descarta");
  assert.match($("#np-nodiscard").textContent, /novoPedido\.mesa\.cantDiscard 1 03/);
  assert.ok(!$$(".np-pop-item").find((item) => item.textContent.includes("novoPedido.cart.discard")), "ofereceu descartar com item no rascunho da mesa");
  await click($("#np-close"));
  await waitOutcome(np, 1);
  await view.unmount();
  // Na espera: sem lixeira, com "lancamento pela metade".
  const host = setupNovoPedido({ table: true, tableServer: sal.server });
  const other = await host.open();
  await click($("#np-espera"));
  const row = await waitFor(() => $(".np-pop-held .np-pop-line"));
  void row;
  const line = $(".np-pop-held .np-pop-line");
  assert.match(line.textContent, /novoPedido\.mesa\.heldHalf/);
  assert.equal(line.querySelector(".np-icon-btn").disabled, true, "deu para apagar da espera um rascunho com item na mesa");
  await other.unmount();

  // Mesa aberta por este pedido, nada mais: descartar avisa que ela fica aberta.
  clearHeld();
  document.body.innerHTML = "";
  const free = salao({ tables: [freeTable("t5", "05")] });
  free.fail((method, path) => method === "POST" && path === "/orders", refused("A conta mudou. Atualize a mesa antes de criar o pedido.", 409));
  const second = await openMesa(free);
  await pickAndItems("05");
  await click($(".np-primary"));
  await waitFor(() => /A conta mudou/.test($("#np-falta")?.textContent ?? ""));
  // O foco da recusa (no botao principal) assenta antes de abrir o menu.
  await waitFor(() => document.activeElement?.classList.contains("np-primary"), "o foco da recusa nao assentou");
  await click($("#np-cartmenu"));
  await waitFor(() => $$(".np-pop-item").length);
  await click($$(".np-pop-item").find((item) => item.textContent.includes("novoPedido.cart.discard")));
  await waitFor(() => button("novoPedido.cart.discardDo"), "a confirmacao nao abriu");
  assert.match($(".np-pop-confirm").textContent, /novoPedido\.mesa\.discardMesaOpened 05/, "a confirmacao nao disse que a mesa fica aberta");
  await waitFor(() => document.activeElement?.textContent?.includes("novoPedido.cart.keep"), "o foco nao ficou no Manter");
  await second.view.unmount();
});

test("31/45: linha que so entrou no rascunho da mesa diz 'falta enviar a cozinha', sem o verde de pronto", async () => {
  const sal = salao(occupied());
  sal.fail(coca, offline);
  const { view } = await openMesa(sal);
  await pickAndItems("03");
  await click($(".np-primary"));
  await waitFor(() => $(".np-sentline"), "a linha no rascunho nao ficou marcada");
  const mark = $(".np-sentline");
  assert.match(mark.textContent, /novoPedido\.mesa\.lineSent/);
  assert.equal(mark.hasAttribute("data-done"), false, "a linha que nao foi a cozinha ganhou o verde de pronto");
  await view.unmount();
});

test("33: item de outra pessoa que chega no rascunho depois do POST /orders pede 'Enviar junto' antes do envio", async () => {
  const sal = salao(occupied());
  // A rede cai no 1o item: o rascunho da sessao ja foi pedido (vazio).
  sal.fail(trufada, offline);
  const { np, view } = await openMesa(sal);
  await pickAndItems("03");
  await click($(".np-primary"));
  await waitFor(() => $(".np-primary")?.getAttribute("data-state") === "unknown");
  // O garcom lanca um Chopp no MESMO rascunho pelo app dele.
  sal.waiterAdd("t3", { id: "i-garcom", productId: "chopp", quantity: 2, unitPriceCents: 1200, totalCents: 2400, product: { name: "Chopp" } });
  await click($(".np-primary"));
  await waitFor(() => $("#np-together"), "o item alheio foi para a cozinha sem 'Enviar junto'");
  assert.equal(sal.calls(/\/send$/).length, 0, "enviou o rascunho com o item alheio");
  assert.match($(".np-foreign").textContent, /Chopp/);
  await click($("#np-together"));
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  const [order] = launched(sal);
  assert.deepEqual(itemsOf(order), ["chopp", "coca", "trufada"]);
  await view.unmount();
});

test("73: item alheio cancelado pelo garcom some da confirmacao (sem contagem fantasma) e a projecao volta", async () => {
  const waiter = [{ id: "i-w", productId: "chopp", quantity: 2, status: "DRAFT", unitPriceCents: 1200, totalCents: 2400, product: { name: "Chopp" } }];
  const sal = salao(occupied({ draftItems: waiter }));
  const { np, view } = await openMesa(sal, { serviceFeePercent: 10 });
  await pickAndItems("03", ["Batata Trufada"]);
  await click($(".np-primary"));
  await waitFor(() => $("#np-together"));
  // O garcom cancela o Chopp antes de o caixa confirmar.
  sal.orderOf("t3").find((order) => order.id === "o-draft").items[0].status = "CANCELLED";
  await act(async () => {
    await np.client.invalidateQueries({ queryKey: ["orders", "session"] });
  });
  await waitFor(() => !$("#np-together"), "a confirmacao ficou para um item cancelado");
  assert.doesNotMatch($("#np-falta").textContent, /foreignDraft/);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  await view.unmount();
});

test("38: depois do 'Enviar junto' os itens alheios continuam na tela, com o valor; o botao diz o que vai para a cozinha", async () => {
  const waiter = [{ id: "i-w", productId: "chopp", quantity: 2, status: "DRAFT", unitPriceCents: 1200, totalCents: 2400, product: { name: "Chopp" } }];
  const sal = salao(occupied({ draftItems: waiter }));
  const { np, view } = await openMesa(sal, { serviceFeePercent: 10 });
  await pickAndItems("03", ["Batata Trufada"]);
  await click($(".np-primary"));
  await waitFor(() => $("#np-together"));
  await click($("#np-together"));
  await waitFor(() => $(".np-foreign[data-done]"), "os itens alheios sumiram depois do 'Enviar junto'");
  assert.match($(".np-foreign").textContent, /Chopp/);
  assert.match($("#np-table-together")?.textContent ?? "", /novoPedido\.totals\.tableTogether R\$ 24,00/);
  // 2890 desta sacola + 2400 que vao junto.
  assert.equal(cents($(".np-primary").textContent)[0], 5290, "o botao nao disse o que vai para a cozinha");
  // A conta fica: 3890 + 2890 + 2400 = 9180, servico 918: 10098.
  assert.equal(cents($("#np-table-after").textContent)[0], 10098);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(sal.billOf("t3").totalCents, 10098);
  await view.unmount();
});

test("47: mesa que ja recebeu parte do pedido: o passo diz 'Ver mesa' e o cartao diz por que nao troca", async () => {
  const sal = salao(occupied());
  sal.fail(coca, refused("Produto indisponível: Coca-Cola Lata."));
  const { view } = await openMesa(sal);
  await pickAndItems("03");
  await click($(".np-primary"));
  await waitFor(() => $(".np-line[data-bad]"));
  if (DESENHO_NOVO) {
    // Quadro (prototipo v4, >= 1280 px): a barra de passos sai da Mesa; o
    // cartao da mesa na sacola diz "Ver mesa" no lugar do "Trocar".
    assert.ok(!$("#np-step1"), "a barra de passos da Mesa voltou nos itens");
    assert.match($("#np-who-sum .np-who-trocar").textContent, /novoPedido\.mesa\.seeTable/, "o cartao ainda oferece Trocar");
    assert.match($("#np-who-sum").getAttribute("aria-label"), /novoPedido\.mesa\.whoAriaSeen/);
    await click($("#np-who-sum"));
  } else {
    // Abaixo de 1280 px: a main (7848e4af), com a barra de passos.
    assert.match($("#np-step1").textContent, /novoPedido\.mesa\.seeTable/, "o passo ainda oferece Trocar");
    assert.match($("#np-who-sum").getAttribute("aria-label"), /novoPedido\.mesa\.whoAriaSeen/);
    await click($("#np-step1"));
  }
  await waitFor(() => $("#np-started"), "o cartao nao disse por que a mesa nao troca");
  assert.match($("#np-started").textContent, /novoPedido\.mesa\.startedHere 03/);
  await view.unmount();
});

test("49/54/55/74/11: textos da mesa sem repeticao; o cabecalho nunca contradiz o cartao; mesa fora da lista", async () => {
  const waiter = [{ id: "i-w", productId: "chopp", quantity: 2, status: "DRAFT", unitPriceCents: 1200, totalCents: 2400, product: { name: "Chopp" } }];
  const sal = salao(occupied({ draftItems: waiter }));
  const { np, view } = await openMesa(sal, { tableReopen: false });
  // Sem mesa: "Escolha a mesa" uma vez so (titulo), sem repetir a frase no lado.
  const text = document.body.textContent;
  assert.equal((text.match(/novoPedido\.mesa\.pickHint/g) ?? []).length, 0, "a frase repetida voltou");
  assert.match($("#np-who-sum").textContent, /novoPedido\.mesa\.pickSub/);
  // Rascunho alheio: icone de alerta (nunca o de pronto) e o texto dele.
  await click(tableTile("03"));
  await waitFor(() => $("#np-together"));
  assert.ok($("#np-who-sum").hasAttribute("data-warn"));
  assert.ok(!$("#np-who-sum .np-ok"), "o cabecalho mostrou 'pronto' com o rascunho alheio esperando");
  // O cabecalho e o cartao contam igual: unidades ("2x Chopp" sao 2 itens).
  assert.match($("#np-who-sum").textContent, /novoPedido\.mesa\.sumForeign 2/);
  assert.match($("#np-foreign-h").textContent, /novoPedido\.mesa\.foreign 2/);
  // A mesa some da lista: o titulo nao fica com o separador solto e o lado avisa.
  sal.state.tables = sal.state.tables.filter((table) => table.id !== "t3");
  await act(async () => {
    await np.client.invalidateQueries({ queryKey: ["tables"] });
  });
  await waitFor(() => /novoPedido\.mesa\.offList 03/.test($(".np-mesa-side")?.textContent ?? ""), "o lado nao disse que a mesa saiu da lista");
  assert.doesNotMatch($("#np-who-sum b").textContent, /·\s*$/, "o titulo ficou com o separador solto");
  assert.match($("#np-who-sum").textContent, /novoPedido\.mesa\.sumOffList/);
  await view.unmount();
});

test("54: conta pedida sem a permissao de reabrir: o cabecalho diz quem reabre (nao manda reabrir)", async () => {
  const sal = salao(occupied({ billStatus: "PAYMENT_REQUESTED", tableStatus: "WAITING_PAYMENT" }));
  const { view } = await openMesa(sal, { tableReopen: false });
  await click(tableTile("03"));
  await waitFor(() => /novoPedido\.mesa\.sumBlockedAsk/.test($("#np-who-sum")?.textContent ?? ""), "o cabecalho mandou reabrir quem nao pode");
  await view.unmount();
});

test("64: a reabertura leva a chave, e a retentativa depois da falha repete a MESMA chave", async () => {
  const sal = salao(occupied({ billStatus: "PAYMENT_REQUESTED", tableStatus: "WAITING_PAYMENT" }));
  sal.fail((method, path) => method === "PATCH" && path.endsWith("/resume"));
  const { np, view } = await openMesa(sal, { tableReopen: true });
  await click(tableTile("03"));
  await waitFor(() => $("#np-reopen"));
  await click($("#np-reopen"));
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"));
  await click(tile("Batata Trufada"));
  await click($(".np-primary"));
  await waitFor(() => /novoPedido\.mesa\.resumeFailed/.test($("#np-falta")?.textContent ?? ""));
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  const resumes = sal.calls(/\/resume$/);
  assert.equal(resumes.length, 2);
  assert.ok(resumes.every((entry) => entry.key), "a reabertura saiu sem chave");
  assert.equal(resumes[0].key, resumes[1].key, "a retentativa da reabertura mudou de chave");
  const others = sal.log.filter((entry) => !entry.path.endsWith("/resume")).map((entry) => entry.key);
  assert.ok(!others.includes(resumes[0].key), "a chave da reabertura foi reusada em outro passo");
  await view.unmount();
});

test("65: sem a permissao de reabrir, 'Ir para os itens' (clique ou atalho) nao abre o cardapio", async () => {
  const sal = salao(occupied({ billStatus: "PAYMENT_REQUESTED", tableStatus: "WAITING_PAYMENT" }));
  const { view } = await openMesa(sal, { tableReopen: false });
  await click(tableTile("03"));
  await waitFor(() => $("#np-go-menu"));
  await click($("#np-go-menu"));
  await settle(40);
  assert.ok(!tile("Batata Trufada"), "o cardapio abriu com a conta travada");
  assert.ok($(".np-mesa-side"), "saiu da mesa");
  assert.equal($("#np-go-menu").getAttribute("aria-disabled"), "true");
  assert.equal(sal.log.length, 0);
  await view.unmount();
});

test("66: Conferir da mesa: pessoas, 'Na conta X · fica Y' (a mesma projecao da sacola) e o aviso de reabrir", async () => {
  const sal = salao(occupied({ billStatus: "PAYMENT_REQUESTED", tableStatus: "WAITING_PAYMENT", pct: 10 }));
  const { view } = await openMesa(sal, { tableReopen: true, serviceFeePercent: 10 });
  await click(tableTile("03"));
  await waitFor(() => $("#np-reopen"));
  await click($("#np-reopen"));
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"));
  await click(tile("Batata Trufada"));
  await waitFor(() => $("#np-table-after"));
  const after = cents($("#np-table-after").textContent)[0];
  await click($("#np-cartmenu"));
  await waitFor(() => $$(".np-pop-item").length);
  await click($$(".np-pop-item").find((item) => item.textContent.includes("novoPedido.cart.conferir")));
  await waitFor(() => $(".np-cf-who"), "o Conferir nao abriu");
  const who = $(".np-cf-who").textContent;
  assert.match(who, /novoPedido\.mesa\.peopleCount 4/);
  assert.match(who, /novoPedido\.conferir\.mesaBill/);
  assert.equal(cents(who)[1], after, "o Conferir disse um 'fica' diferente da sacola");
  assert.match(who, /novoPedido\.mesa\.reopenAtLaunch 03/);
  await view.unmount();
});

test("77: desconto da conta: o cartao fecha com ele e a projecao e a conta do servidor depois de lancar", async () => {
  const sal = salao(occupied({ pct: 10, discountCents: 500 }));
  const { np, view } = await openMesa(sal, { serviceFeePercent: 10 });
  await click(tableTile("03"));
  await waitFor(() => $("#np-bill-discount"), "o desconto nao apareceu no cartao");
  const lines = $$(".np-tlines-fit li[data-row] b").map((element) => cents(element.textContent)[0]);
  const service = cents($("#np-bill-service").textContent)[0];
  const discount = cents($("#np-bill-discount").textContent)[0];
  const total = cents($("#np-bill-total").textContent)[0];
  assert.equal(lines.reduce((sum, value) => sum + value, 0) + service - discount, total, "linhas + servico - desconto nao dao o Na conta");
  assert.equal(total, sal.billOf("t3").totalCents);
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"));
  await click(tile("Batata Trufada"));
  await waitFor(() => $("#np-table-after"));
  // 3890 + 2890 = 6780, servico 678, desconto 500: 6958.
  assert.equal(cents($("#np-table-after").textContent)[0], 6958);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(sal.billOf("t3").totalCents, 6958, "a projecao com desconto nao e a conta do servidor");
  await view.unmount();
});

test("M2-3: conta paga em parte: o cartao diz pago e o que falta; a intencao de reabrir avisa que sai do Caixa", async () => {
  const sal = salao(occupied({ billStatus: "PARTIALLY_PAID", tableStatus: "WAITING_PAYMENT", paidCents: 2000 }));
  const { view } = await openMesa(sal, { tableReopen: true });
  await click(tableTile("03"));
  await waitFor(() => $("#np-bill-paid"), "o cartao nao disse o que ja foi pago");
  assert.match($("#np-bill-paid").textContent, /novoPedido\.mesa\.paidSoFar R\$ 20,00/);
  assert.match($("#np-bill-paid").textContent, /novoPedido\.mesa\.due R\$ 22,79/);
  await click($("#np-reopen"));
  await waitFor(() => /novoPedido\.mesa\.reopenAtLaunchPaid 03 R\$ 20,00/.test($(".np-billblock")?.textContent ?? ""), "a intencao de reabrir nao avisou do pagamento");
  await view.unmount();
});

test("M2-4: conta pedida com a filial deixando lancar: o cartao avisa como fechar depois", async () => {
  const sal = salao(occupied({ billStatus: "PAYMENT_REQUESTED", tableStatus: "WAITING_PAYMENT", allowAfter: true }));
  const { view } = await openMesa(sal, { allowAfterRequest: true });
  await click(tableTile("03"));
  await waitFor(() => /novoPedido\.mesa\.billAfter/.test($(".np-mesa-side")?.textContent ?? ""), "o aviso da conta pedida nao apareceu");
  assert.match($("#np-who-sum").textContent, /novoPedido\.mesa\.sumAfter/);
  await view.unmount();
});

test("M2-5: em espera o rascunho de mesa se chama 'Mesa 03' (a lista, o Descartar e o 'descartado')", async () => {
  const sal = salao(occupied());
  for (const code of ["03", "05"]) {
    const { np, view } = await openMesa(sal);
    await pickAndItems(code, ["Batata Trufada"]);
    await click($("#np-close"));
    await waitOutcome(np, 1);
    await view.unmount();
  }
  const host = setupNovoPedido({ table: true, tableServer: sal.server });
  const view = await host.open();
  await click($("#np-espera"));
  await waitFor(() => $$(".np-pop-held .np-pop-line").length === 2);
  const titles = $$(".np-pop-held .np-pop-line b").map((element) => element.textContent);
  assert.deepEqual(titles.sort(), ["novoPedido.mesa.code 03", "novoPedido.mesa.code 05"]);
  const line = $$(".np-pop-held .np-pop-line").find((element) => /03/.test(element.querySelector("b").textContent));
  assert.match(line.querySelector(".np-icon-btn").getAttribute("aria-label"), /novoPedido\.held\.discard novoPedido\.mesa\.code 03/);
  await click(line.querySelector(".np-icon-btn"));
  await waitFor(() => /novoPedido\.held\.discarded novoPedido\.mesa\.code 03/.test($(".np-pop-held")?.textContent ?? ""), "o descartado nao disse a mesa");
  await view.unmount();
});

test("M2-9: rascunho de mesa comecado retomado sem a aba Mesa: nada sai, e o Falta diz por que", async () => {
  const sal = salao(occupied());
  sal.fail(coca, refused("Produto indisponível: Coca-Cola Lata."));
  const first = await openMesa(sal);
  await pickAndItems("03");
  await click($(".np-primary"));
  await waitFor(() => $(".np-line[data-bad]"));
  await click($("#np-close"));
  await waitOutcome(first.np, 1);
  await first.view.unmount();
  const [saved] = first.np.store.readHeld(OWNER);
  const before = sal.log.length;
  const np = setupNovoPedido({ table: false, tableServer: sal.server });
  const view = await np.open({ resumeKey: saved.key }, false);
  await waitFor(() => /novoPedido\.missing\.channelOff/.test($("#np-falta")?.textContent ?? ""), "o Falta nao disse que a mesa sumiu para esta pessoa");
  assert.equal($(".np-primary").getAttribute("aria-disabled"), "true");
  await click($(".np-primary"));
  await key(document.activeElement ?? document.body, { key: "Enter", ctrlKey: true });
  await settle(60);
  assert.equal(sal.log.length, before, "lancou pela mesa que a pessoa nao tem mais");
  await view.unmount();
});

test("12/14/18/36/37/39: garcom sem settings.view numa filial que deixa lancar depois da conta pedida: sem trava, sem reabrir", async () => {
  const sal = salao(occupied({ billStatus: "PAYMENT_REQUESTED", tableStatus: "WAITING_PAYMENT", allowAfter: true }));
  const { np, view } = await openMesa(sal, { settings: null, allowAfterRequest: true, tableReopen: true });
  await click(tableTile("03"));
  await waitFor(() => /novoPedido\.mesa\.billAfter/.test($(".np-mesa-side")?.textContent ?? ""));
  assert.ok(!$("#np-reopen"), "pediu para reabrir com a filial deixando lancar");
  await click($("#np-go-menu"));
  await waitFor(() => tile("Coca-Cola Lata"));
  await click(tile("Coca-Cola Lata"));
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(sal.calls(/\/resume$/).length, 0, "reabriu a conta que o servidor aceitava");
  assert.equal(sal.billOf("t3").status, "PAYMENT_REQUESTED");
  await view.unmount();
});

test("12: regra da filial desconhecida (as flags nao chegaram): nao trava, nunca reabre por padrao; a recusa do servidor prova a trava e oferece reabrir", async () => {
  const sal = salao(occupied({ billStatus: "PAYMENT_REQUESTED", tableStatus: "WAITING_PAYMENT" }));
  const { np, view } = await openMesa(sal, { tableReopen: true, flags: "down" });
  await click(tableTile("03"));
  await waitFor(() => $(".np-mesa-side .np-tdetail"));
  assert.ok(!$("#np-reopen"), "travou (e ofereceu reabrir) com a regra desconhecida");
  await click($("#np-go-menu"));
  await waitFor(() => tile("Coca-Cola Lata"));
  await click(tile("Coca-Cola Lata"));
  await click($(".np-primary"));
  await waitFor(() => /novoPedido\.mesa\.billRequested 03/.test($("#np-falta")?.textContent ?? ""), "a recusa do servidor nao virou a trava");
  assert.equal(sal.calls(/\/resume$/).length, 0, "reabriu por um valor padrao");
  await click($("#np-who-sum"));
  await waitFor(() => $("#np-reopen"), "a trava provada nao ofereceu reabrir");
  await view.unmount();
  void np;
});
