import assert from "node:assert/strict";
import test from "node:test";
import { click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, OWNER, button, clearHeld, setupNovoPedido, settle, tile } from "./test-support/novo-pedido-fixture.mjs";

/*
 * A MESA DENTRO DO "NOVO PEDIDO" (W4, 09/11/2026).
 *
 * As rotas de verdade do salao, uma chave fixa por passo:
 * `POST /table-sessions/open` (mesa livre) -> `PATCH /bills/:id/resume` (so
 * com a intencao de reabrir) -> `POST /orders` (o rascunho da sessao) -> uma
 * linha por `POST /orders/:id/items` -> `PATCH /orders/:id/send` com a nota
 * REAL (nunca o "Pedido enviado pelo dashboard web" de `api.sendOrder`).
 *
 * O salao de mentira daqui guarda o recibo por chave, como o servidor: a
 * mesma chave devolve a mesma resposta sem repetir o efeito. Se a tela mandar
 * chave nova numa retentativa, a linha DUPLICA aqui, e o teste pega.
 *
 * Provas: sequencia e chaves; falha parcial retoma sem duplicar linha (e
 * sobrevive a fechar e retomar); "Nao deu para reabrir a conta. Nada foi
 * lancado."; reaberta e os itens nao entraram, sem reabrir duas vezes; sem a
 * permissao, so gerente ou caixa; `allowNewOrdersAfterBillRequested`; mesa sem
 * marca; rascunho de outra pessoa so vai com "Enviar junto" (Q4).
 */

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

const PRICES = { trufada: 2890, coca: 800, smash: 3890 };
const NAMES = { trufada: "Batata Trufada", coca: "Coca-Cola Lata", smash: "Smash Duplo", chopp: "Chopp" };
const offline = () => Object.assign(new Error("rede"), { status: 0 });

function salao({ tables, sessions = [], allowAfter = false }) {
  let next = 1;
  const id = (prefix) => `${prefix}-${next++}`;
  const log = [];
  const receipts = new Map();
  const failures = [];
  // A conta da sessao pode demorar a recarregar (rede lenta): o teste segura.
  let sessionGate = null;
  const state = {
    tables: tables.map((table) => ({ sortOrder: 0, currentSessionId: null, status: "AVAILABLE", ...table })),
    sessions: new Map(sessions.map((session) => [session.id, structuredClone(session)])),
  };
  const tableOf = (tableId) => state.tables.find((table) => table.id === tableId);
  const findOrder = (orderId) => {
    for (const session of state.sessions.values()) {
      const order = session.orders.find((item) => item.id === orderId);
      if (order) return { session, order };
    }
    throw Object.assign(new Error("Pedido nao encontrado"), { status: 404 });
  };
  const view = () =>
    state.tables.map((table) => {
      const session = table.currentSessionId ? state.sessions.get(table.currentSessionId) : null;
      return {
        ...table,
        sessions: session
          ? [{ id: session.id, partySize: session.partySize, openedAt: session.openedAt, status: "OPEN", bill: { ...session.bill } }]
          : [],
      };
    });
  const apply = (method, path, body) => {
    if (method === "POST" && path === "/table-sessions/open") {
      const table = tableOf(body.tableId);
      if (table.currentSessionId) throw Object.assign(new Error("Mesa já possui sessão aberta"), { status: 409 });
      const session = {
        id: id("s"),
        tableId: table.id,
        partySize: body.partySize,
        openedAt: new Date().toISOString(),
        bill: { id: id("bill"), status: "OPEN", totalCents: 0, paidCents: 0 },
        orders: [],
      };
      state.sessions.set(session.id, session);
      table.currentSessionId = session.id;
      table.status = "OCCUPIED";
      return { id: session.id };
    }
    if (method === "POST" && path === "/orders") {
      const session = state.sessions.get(body.tableSessionId);
      if (!allowAfter && ["PAYMENT_REQUESTED", "PARTIALLY_PAID"].includes(session.bill.status)) {
        throw Object.assign(new Error("A conta já foi solicitada. Não é possível alterar pedidos."), { status: 400 });
      }
      const draft = session.orders.find((order) => order.status === "DRAFT");
      if (draft) return structuredClone(draft);
      const order = { id: id("o"), status: "DRAFT", tableSessionId: session.id, items: [] };
      session.orders.push(order);
      return structuredClone(order);
    }
    let match = /^\/orders\/([^/]+)\/items$/.exec(path);
    if (method === "POST" && match) {
      const { order } = findOrder(match[1]);
      const unit = PRICES[body.productId] ?? 1000;
      order.items.push({
        id: id("i"),
        productId: body.productId,
        quantity: body.quantity,
        notes: body.notes ?? null,
        status: "DRAFT",
        unitPriceCents: unit,
        totalCents: unit * body.quantity,
        product: { name: NAMES[body.productId] ?? body.productId },
      });
      return structuredClone(order);
    }
    match = /^\/orders\/([^/]+)\/send$/.exec(path);
    if (method === "PATCH" && match) {
      const { session, order } = findOrder(match[1]);
      order.status = "SENT";
      order.fulfillmentNote = body?.note ?? null;
      order.items.forEach((item) => (item.status = "SENT"));
      session.bill.totalCents += order.items.reduce((sum, item) => sum + item.totalCents, 0);
      tableOf(session.tableId).status = "ORDER_IN_PROGRESS";
      return structuredClone(order);
    }
    match = /^\/bills\/([^/]+)\/resume$/.exec(path);
    if (method === "PATCH" && match) {
      const session = [...state.sessions.values()].find((item) => item.bill.id === match[1]);
      session.bill.status = "OPEN";
      tableOf(session.tableId).status = "OCCUPIED";
      return { id: session.bill.id, status: "OPEN" };
    }
    throw new Error(`rota inesperada ${method} ${path}`);
  };
  const server = async (path, init) => {
    if (path === "GET /tables") return structuredClone(view());
    const session = /^\/orders\/session\/(.+)$/.exec(path);
    if (session) {
      if (sessionGate) await sessionGate.promise;
      return structuredClone(state.sessions.get(session[1])?.orders ?? []);
    }
    const method = init.method ?? "GET";
    const body = init.body === undefined ? undefined : structuredClone(init.body);
    log.push({ method, path, body, key: init.idempotencyKey });
    const failure = failures.findIndex((item) => item.when(method, path, body));
    const rule = failure >= 0 ? failures.splice(failure, 1)[0] : null;
    if (rule && !rule.afterCommit) throw rule.error();
    // O recibo da chave: a mesma chave devolve a mesma resposta, sem repetir.
    const receiptKey = init.idempotencyKey ? `${method} ${path} ${init.idempotencyKey}` : null;
    // Abrir a sessao e reabrir a conta nao tem idempotencia no servidor.
    const replayable = receiptKey && !path.startsWith("/table-sessions") && !path.endsWith("/resume");
    let result;
    if (replayable && receipts.has(receiptKey)) {
      result = structuredClone(receipts.get(receiptKey));
    } else {
      result = apply(method, path, body);
      if (replayable) receipts.set(receiptKey, structuredClone(result));
    }
    if (rule?.afterCommit) throw rule.error();
    return result;
  };
  return {
    server,
    log,
    state,
    /** Falha a proxima chamada que casar; `afterCommit` = gravou e a resposta se perdeu. */
    fail: (when, error = offline, afterCommit = false) => failures.push({ when, error, afterCommit }),
    calls: (pattern) => log.filter((entry) => pattern.test(`${entry.method} ${entry.path}`)),
    /** Segura a leitura da conta da sessao ate `release()`. */
    holdSession: () => {
      let release;
      const promise = new Promise((done) => (release = done));
      sessionGate = { promise };
      return () => {
        sessionGate = null;
        release();
      };
    },
    orderOf: (tableId) => {
      const table = tableOf(tableId);
      return state.sessions.get(table.currentSessionId)?.orders ?? [];
    },
  };
}

const freeTable = (id, code) => ({ id, code, status: "AVAILABLE" });

/** Mesa 03 ocupada, com um item ja enviado na conta. */
function occupied({ billStatus = "OPEN", tableStatus = "OCCUPIED", draftItems = [], allowAfter = false } = {}) {
  const orders = [
    {
      id: "o-old",
      status: "SENT",
      tableSessionId: "s-03",
      items: [
        { id: "i-old", productId: "smash", quantity: 1, status: "SENT", unitPriceCents: 3890, totalCents: 3890, product: { name: "Smash Duplo" } },
      ],
    },
  ];
  if (draftItems.length) orders.push({ id: "o-draft", status: "DRAFT", tableSessionId: "s-03", items: draftItems });
  return {
    allowAfter,
    tables: [
      freeTable("t1", "01"),
      { id: "t3", code: "03", status: tableStatus, currentSessionId: "s-03" },
      freeTable("t5", "05"),
    ],
    sessions: [
      {
        id: "s-03",
        tableId: "t3",
        partySize: 4,
        openedAt: new Date(Date.now() - 25 * 60_000).toISOString(),
        bill: { id: "bill-03", status: billStatus, totalCents: 3890, paidCents: 0 },
        orders,
      },
    ],
  };
}

const tableTile = (code) => $$(".np-table").find((element) => element.querySelector("b")?.textContent === code);

async function openMesa(sal, options = {}) {
  const np = setupNovoPedido({ table: true, tableServer: sal.server, ...options });
  const view = await np.open();
  await click(button("novoPedido.channel.mesa"));
  await waitFor(() => $(".np-table"), "a grade de mesas nao abriu");
  return { np, view };
}

async function pickAndItems(code, products = ["Batata Trufada", "Coca-Cola Lata"]) {
  await click(tableTile(code));
  await waitFor(() => tableTile(code)?.getAttribute("aria-checked") === "true", `a mesa ${code} nao ficou escolhida`);
  await waitFor(() => $("#np-go-menu, #np-skip"), "faltou o caminho para os itens");
  await click($("#np-go-menu") ?? $("#np-skip"));
  await waitFor(() => tile(products[0]), "o cardapio nao abriu");
  for (const name of products) await click(tile(name));
}

/** O modal fecha ~650 ms depois do "Lancado" (o voo do botao): espera com folga. */
async function waitOutcome(np, count, message) {
  for (let round = 0; round < 6 && np.outcomes.length < count; round += 1) await settle(400);
  assert.ok(np.outcomes.length >= count, message);
}

const writes = (sal) => sal.log.map((entry) => `${entry.method} ${entry.path}`);

test("sequencia e chaves: abre a livre, cria, uma linha por item e envia com a nota real; sem marca", async () => {
  const sal = salao({ tables: [freeTable("t5", "05"), freeTable("t6", "06")] });
  // A loja tem marcas: na mesa, o chip e fixo ("Todas as marcas") e nada leva marca.
  const { np, view } = await openMesa(sal, {
    intake: { features: [], store: null, prepMinutes: null, brands: [{ id: "b-pizza", name: "Pizzaria" }] },
  });
  assert.match($(".np-brand.np-static")?.textContent ?? "", /novoPedido\.brand\.mesa/, "a mesa ofereceu marca");
  await click(tableTile("05"));
  await waitFor(() => $("#np-people-more"), "a mesa livre nao pediu as pessoas");
  await click($("#np-people-more"));
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"));
  await click(tile("Batata Trufada"));
  await click(tile("Coca-Cola Lata"));
  await click($("#np-note-btn"));
  await input($("#np-note"), "servir junto");
  assert.match($(".np-primary").textContent, /novoPedido\.primary\.launchTable 05/);
  await click($(".np-primary"));
  await waitOutcome(np, 1, "lancar na mesa nao fechou o modal");
  assert.deepEqual(writes(sal), [
    "POST /table-sessions/open",
    "POST /orders",
    "POST /orders/o-3/items",
    "POST /orders/o-3/items",
    "PATCH /orders/o-3/send",
  ]);
  assert.deepEqual(sal.log[0].body, { tableId: "t5", partySize: 3 });
  assert.deepEqual(sal.log[1].body, { tableSessionId: "s-1" });
  assert.deepEqual(sal.log[2].body, { productId: "trufada", quantity: 1 });
  assert.deepEqual(sal.log[3].body, { productId: "coca", quantity: 1 });
  assert.deepEqual(sal.log[4].body, { note: "servir junto" }, "a nota real nao foi");
  const keys = sal.log.map((entry) => entry.key);
  assert.ok(keys.every(Boolean), "passo sem chave de idempotencia");
  assert.equal(new Set(keys).size, keys.length, "dois passos com a mesma chave");
  for (const entry of sal.log) {
    assert.doesNotMatch(JSON.stringify(entry.body ?? {}), /brandId/, `${entry.path} levou marca`);
    assert.doesNotMatch(JSON.stringify(entry.body ?? {}), /dashboard web/, "a nota padrao do api.sendOrder vazou");
  }
  assert.equal(np.outcomes[0].kind, "created");
  assert.equal(np.outcomes[0].channel, "mesa");
  assert.equal(np.outcomes[0].orderId, "o-3");
  assert.equal(sal.state.tables.find((table) => table.id === "t5").status, "ORDER_IN_PROGRESS");
  await view.unmount();
});

test("sem observacao, o envio vai sem nota (nunca 'Pedido enviado pelo dashboard web')", async () => {
  const sal = salao(occupied());
  const { np, view } = await openMesa(sal);
  await pickAndItems("03", ["Batata Trufada"]);
  await click($(".np-primary"));
  await waitOutcome(np, 1, "o modal nao fechou");
  const send = sal.calls(/^PATCH \/orders\/.+\/send$/);
  assert.equal(send.length, 1);
  assert.deepEqual(send[0].body, {});
  assert.equal(sal.calls(/table-sessions/).length, 0, "abriu de novo uma mesa ocupada");
  await view.unmount();
});

test("falha parcial: a 2a linha cai depois de gravar; tentar de novo (mesmo depois de fechar e retomar) nao duplica", async () => {
  const sal = salao(occupied());
  // A segunda linha grava no servidor e a resposta se perde.
  sal.fail((method, path, body) => method === "POST" && /\/items$/.test(path) && body.productId === "coca", offline, true);
  const { np, view } = await openMesa(sal);
  await pickAndItems("03");
  await click($(".np-primary"));
  await waitFor(() => $("#np-falta.np-err")?.textContent.includes("novoPedido.submit.unknown"), "a falha incerta nao apareceu");
  assert.match($(".np-primary").textContent, /novoPedido\.primary\.retry/);
  // A primeira linha ja esta na mesa: trava e diz isso.
  assert.ok($$(".np-sentline").length >= 1, "a linha enviada nao ficou marcada");
  const cocaKey = sal.calls(/\/items$/).at(-1).key;
  // Fechar poe em espera com o progresso gravado; retomar continua do ponto.
  await click($("#np-close"));
  await waitOutcome(np, 1, "o modal nao fechou");
  assert.equal(np.outcomes[0].kind, "held");
  await view.unmount();
  const [held] = np.store.readHeld(OWNER);
  assert.equal(held.table.progress.sent.length, 1, "o progresso da mesa nao foi gravado");
  const again = await np.open({ resumeKey: held.key }, false);
  await waitFor(() => $(".np-primary"), "o rascunho em espera nao abriu");
  await click($(".np-primary"));
  await waitOutcome(np, 2, "a retomada nao lancou");
  const items = sal.calls(/^POST \/orders\/.+\/items$/);
  assert.equal(items.filter((entry) => entry.body.productId === "trufada").length, 1, "a 1a linha foi reenviada");
  assert.equal(items.filter((entry) => entry.body.productId === "coca").length, 2);
  assert.equal(items.at(-1).key, cocaKey, "a retentativa da linha mudou de chave");
  assert.equal(sal.calls(/^POST \/orders$/).length, 1, "pediu o rascunho de novo");
  const order = sal.orderOf("t3").find((item) => item.status === "SENT" && item.id !== "o-old");
  assert.deepEqual(
    order.items.map((item) => item.productId).sort(),
    ["coca", "trufada"],
    "a linha duplicou no pedido da mesa",
  );
  await again.unmount();
});

test("conta pedida: reabrir so marca; falhou o PATCH -> 'Nada foi lancado'; os itens falham -> 'continua reaberta'; nunca reabre duas vezes", async () => {
  const sal = salao(occupied({ billStatus: "PAYMENT_REQUESTED", tableStatus: "WAITING_PAYMENT" }));
  sal.fail((method, path) => method === "PATCH" && path.endsWith("/resume"));
  sal.fail((method, path) => method === "POST" && path === "/orders");
  const { np, view } = await openMesa(sal, { tableReopen: true });
  await click(tableTile("03"));
  await waitFor(() => $("#np-reopen"), "a conta pedida nao ofereceu Reabrir");
  assert.equal($("#np-go-menu")?.getAttribute("aria-disabled"), "true", "Ir para os itens andou com a conta travada");
  await click($("#np-reopen"));
  assert.equal(sal.log.length, 0, "reabrir saiu antes de lancar");
  await waitFor(() => $("#np-keepbill"), "a intencao nao apareceu");
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"));
  await click(tile("Batata Trufada"));
  assert.match($(".np-primary").textContent, /novoPedido\.primary\.reopenAndLaunch 03/);
  await click($(".np-primary"));
  await waitFor(() => /novoPedido\.mesa\.resumeFailed/.test($("#np-falta")?.textContent ?? ""), "a falha do reabrir nao apareceu");
  assert.deepEqual(writes(sal), ["PATCH /bills/bill-03/resume"], "lancou algo depois de nao reabrir");
  await click($(".np-primary"));
  await waitFor(() => /novoPedido\.mesa\.reopenedNoItems 03/.test($("#np-falta")?.textContent ?? ""), "a conta reaberta sem itens nao apareceu");
  await click($(".np-primary"));
  await waitOutcome(np, 1, "a mesa reaberta nao lancou");
  assert.equal(sal.calls(/resume$/).length, 2, "reabriu duas vezes (ou nenhuma)");
  assert.deepEqual(writes(sal).slice(-3), ["POST /orders", "POST /orders/o-1/items", "PATCH /orders/o-1/send"]);
  await view.unmount();
});

test("conta pedida sem a permissao: so gerente ou caixa reabre; nada sai", async () => {
  const sal = salao(occupied({ billStatus: "PAYMENT_REQUESTED", tableStatus: "WAITING_PAYMENT" }));
  const { view } = await openMesa(sal, { tableReopen: false });
  await click(tableTile("03"));
  await waitFor(() => /novoPedido\.mesa\.managerOnly/.test($(".np-mesa-side")?.textContent ?? ""), "faltou o aviso de quem reabre");
  assert.equal($("#np-reopen"), null);
  assert.equal($("#np-go-menu")?.getAttribute("aria-disabled"), "true");
  assert.ok($("#np-who-sum")?.hasAttribute("data-warn"), "o resumo na sacola nao ficou ambar");
  await click($("#np-skip, #np-go-menu"));
  assert.equal(sal.log.length, 0);
  await view.unmount();
});

test("allowNewOrdersAfterBillRequested: conta pedida aceita itens sem reabrir", async () => {
  const sal = salao(occupied({ billStatus: "PAYMENT_REQUESTED", tableStatus: "WAITING_PAYMENT", allowAfter: true }));
  const { np, view } = await openMesa(sal, { allowAfterRequest: true, tableReopen: true });
  await click(tableTile("03"));
  await waitFor(() => /novoPedido\.mesa\.billAfter/.test($(".np-mesa-side")?.textContent ?? ""), "faltou o aviso de conta pedida");
  assert.equal($("#np-reopen"), null, "pediu para reabrir com a filial deixando lancar");
  assert.equal($("#np-go-menu")?.getAttribute("aria-disabled"), null);
  await click($("#np-go-menu"));
  await waitFor(() => tile("Coca-Cola Lata"));
  await click(tile("Coca-Cola Lata"));
  await click($(".np-primary"));
  await waitOutcome(np, 1, "o modal nao fechou");
  assert.equal(sal.calls(/resume$/).length, 0, "reabriu sem precisar");
  await view.unmount();
});

test("rascunho de outra pessoa (Q4): aparece, trava o envio e so vai com 'Enviar junto'", async () => {
  const waiter = [{ id: "i-w", productId: "chopp", quantity: 2, status: "DRAFT", unitPriceCents: 1200, totalCents: 2400, product: { name: "Chopp" } }];
  const sal = salao(occupied({ draftItems: waiter }));
  const { np, view } = await openMesa(sal);
  await pickAndItems("03", ["Batata Trufada"]);
  await click($(".np-primary"));
  // Lancar com o rascunho alheio nao sai: volta para a mesa e pede a confirmacao.
  await waitFor(() => $("#np-together"), "o rascunho alheio nao apareceu");
  assert.match($(".np-foreign").textContent, /Chopp/);
  assert.equal(sal.log.length, 0, "lancou antes de confirmar o rascunho alheio");
  await click($("#np-together"));
  await waitFor(() => $("#np-together") === null);
  await click($(".np-primary"));
  await waitOutcome(np, 1, "nao lancou depois de Enviar junto");
  assert.deepEqual(writes(sal), ["POST /orders", "POST /orders/o-draft/items", "PATCH /orders/o-draft/send"]);
  const sent = sal.orderOf("t3").find((order) => order.id === "o-draft");
  assert.deepEqual(sent.items.map((item) => item.productId).sort(), ["chopp", "trufada"]);
  await view.unmount();
});

test("rascunho alheio que so aparece no POST /orders: para, mostra e continua sem pedir o rascunho de novo (e nao vai sem confirmar, nem antes da conta recarregar)", async () => {
  const sal = salao(occupied());
  const { np, view } = await openMesa(sal);
  await pickAndItems("03", ["Coca-Cola Lata"]);
  // Um garcom abre o rascunho entre a tela ler a conta e o lancamento.
  sal.state.sessions.get("s-03").orders.push({
    id: "o-late",
    status: "DRAFT",
    tableSessionId: "s-03",
    items: [{ id: "i-late", productId: "chopp", quantity: 1, status: "DRAFT", unitPriceCents: 1200, totalCents: 1200, product: { name: "Chopp" } }],
  });
  // A conta da sessao demora a recarregar: lancar de novo na hora nao pode
  // levar o rascunho alheio sem o "Enviar junto".
  const release = sal.holdSession();
  await click($(".np-primary"));
  await waitFor(() => $(".np-primary")?.getAttribute("data-state") === "idle" && sal.calls(/^POST \/orders$/).length === 1, "o lancamento nao parou no rascunho alheio");
  await click($(".np-primary"));
  await settle(30);
  assert.deepEqual(writes(sal), ["POST /orders"], "lancou o rascunho alheio sem confirmar");
  assert.match($("#np-falta").textContent, /novoPedido\.missing\.foreignDraft/);
  // A confirmacao ja existe (a contagem vem do servidor); os nomes chegam com a conta.
  assert.ok($("#np-together"), "a confirmacao esperou a conta recarregar");
  release();
  await waitFor(() => /Chopp/.test($(".np-foreign")?.textContent ?? ""), "o rascunho que chegou no POST /orders nao foi mostrado");
  assert.deepEqual(writes(sal), ["POST /orders"]);
  await click($("#np-together"));
  await settle(30);
  await click($(".np-primary"));
  await waitOutcome(np, 1, "o modal nao fechou");
  assert.equal(sal.calls(/^POST \/orders$/).length, 1, "pediu o rascunho de novo");
  assert.deepEqual(writes(sal).slice(1), ["POST /orders/o-late/items", "PATCH /orders/o-late/send"]);
  await view.unmount();
});
