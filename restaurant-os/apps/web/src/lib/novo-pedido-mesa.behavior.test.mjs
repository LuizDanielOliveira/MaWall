import assert from "node:assert/strict";
import test from "node:test";
import { click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, clearHeld, OWNER, settle, tile, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";
import { cents, freeTable, occupied, offline, openMesa, pickAndItems, salao, tableTile, writes } from "./test-support/salao-fake.mjs";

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
 *
 * Dinheiro: o cartao da mesa fecha (itens + servico - desconto = "Na conta",
 * com os numeros do servidor) e "Conta da mesa fica" e EXATAMENTE a conta que
 * o servidor de mentira soma depois de lancar (a regra de `recalculateBill`):
 * servico de 10% e de 0%, mesa livre, conta pedida com a taxa travada, falha
 * parcial (a linha que ja entrou no rascunho nao conta duas vezes) e envio
 * gravado com a resposta perdida. Sem `bill.view`, so os fatos.
 */

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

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
  // Mesa livre com servico de 10%: 2890 + 800 = 3690, servico 369, conta 4059.
  const [after, afterService] = cents($("#np-table-after")?.textContent);
  assert.deepEqual([after, afterService], [4059, 369], "a projecao da mesa livre nao e a do servidor");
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
  assert.equal(sal.billOf("t5").totalCents, after, "a conta do servidor nao e a projetada");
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
  // Conta pedida trava a taxa no valor da hora (389): 3890 + 800 + 389 = 5079.
  await waitFor(() => $("#np-table-after"), "a projecao nao apareceu");
  const [after, service] = cents($("#np-table-after").textContent);
  assert.deepEqual([after, service], [5079, 389], "a taxa da conta pedida nao ficou travada na projecao");
  await click($(".np-primary"));
  await waitOutcome(np, 1, "o modal nao fechou");
  assert.equal(sal.calls(/resume$/).length, 0, "reabriu sem precisar");
  assert.equal(sal.billOf("t3").totalCents, after, "a conta do servidor nao e a projetada");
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

/* ------------------------------- dinheiro -------------------------------- */

const lineCents = () => $$(".np-tlines-fit li[data-row] b").map((element) => cents(element.textContent)[0]);

test("servico 10%: o cartao fecha (itens + servico = Na conta) e a projecao e a conta do servidor depois de lancar", async () => {
  const sal = salao(occupied({ pct: 10 }));
  const { np, view } = await openMesa(sal, { serviceFeePercent: 10 });
  await click(tableTile("03"));
  await waitFor(() => $("#np-bill-total"), "a conta da mesa nao apareceu");
  const service = cents($("#np-bill-service")?.textContent)[0];
  const total = cents($("#np-bill-total").textContent)[0];
  assert.deepEqual(lineCents(), [3890]);
  assert.equal(service, 389, "faltou a linha do servico");
  assert.match($("#np-bill-service").textContent, /novoPedido\.mesa\.servicePct 10/);
  assert.equal(lineCents().reduce((sum, value) => sum + value, 0) + service, total, "linhas + servico nao dao o Na conta");
  assert.equal(total, sal.billOf("t3").totalCents);
  // Sacola vazia: so os fatos, sem "+ servico" sobre nada. No passo 1 do
  // largo o cartao ja mostra a conta: a sacola nao a repete (M2, 11/69), nem
  // no cabecalho (so as pessoas, como no prototipo).
  assert.match($("#np-table-items")?.textContent ?? "", /novoPedido\.totals\.items R\$/);
  assert.equal($("#np-table-now"), null, "a conta apareceu de novo nos totais com o cartao na tela");
  assert.doesNotMatch($("#np-who-sum").textContent, /R\$/, "o cabecalho da sacola repetiu o valor da conta");
  assert.match($("#np-who-sum").textContent, /novoPedido\.mesa\.peopleCount 4/);
  const amounts = (text) => (text.match(/R\$ 42,79/g) ?? []).length;
  assert.equal(amounts($(".np-mesa-side").textContent) + amounts($(".np-cart").textContent), 1, "a conta da mesa aparece mais de uma vez fora do ladrilho");
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"));
  // No passo dos itens o cartao saiu da tela: a conta mora nos totais.
  assert.equal(cents($("#np-table-now")?.textContent)[0], total, "a sacola vazia nao disse o que ja esta na conta");
  await click(tile("Batata Trufada"));
  await click(tile("Coca-Cola Lata"));
  // 3890 + 2890 + 800 = 7580; servico (sobre o subtotal inteiro) 758; conta 8338.
  await waitFor(() => $("#np-table-after"), "a projecao nao apareceu");
  const [after, afterService] = cents($("#np-table-after").textContent);
  assert.deepEqual([after, afterService], [8338, 758]);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(sal.billOf("t3").totalCents, after, "a projecao nao foi a conta do servidor");
  await view.unmount();
});

test("servico 0%: sem linha de servico; a conta fica itens da conta + itens novos", async () => {
  const sal = salao(occupied({ pct: 0 }));
  const { np, view } = await openMesa(sal, { serviceFeePercent: 0 });
  await click(tableTile("03"));
  await waitFor(() => $("#np-bill-total"), "a conta da mesa nao apareceu");
  assert.equal($("#np-bill-service"), null, "linha de servico com a taxa em zero");
  assert.equal(cents($("#np-bill-total").textContent)[0], 3890);
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"));
  await click(tile("Batata Trufada"));
  await click(tile("Coca-Cola Lata"));
  await waitFor(() => $("#np-table-after"), "a projecao nao apareceu");
  assert.match($("#np-table-after").textContent, /novoPedido\.totals\.tableAfter R\$/);
  assert.deepEqual(cents($("#np-table-after").textContent), [7580]);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(sal.billOf("t3").totalCents, 7580);
  await view.unmount();
});

test("falha parcial: a linha que ja entrou no rascunho nao conta duas vezes; a projecao e a conta final", async () => {
  const sal = salao(occupied({ pct: 10 }));
  // A segunda linha grava no rascunho da sessao e a resposta se perde.
  sal.fail((method, path, body) => method === "POST" && /\/items$/.test(path) && body.productId === "coca", offline, true);
  const { np, view } = await openMesa(sal, { serviceFeePercent: 10 });
  await pickAndItems("03");
  await waitFor(() => $("#np-table-after"), "a projecao nao apareceu");
  const before = cents($("#np-table-after").textContent)[0];
  assert.equal(before, 8338);
  const billReads = sal.reads(/bills\/session/).length;
  await click($(".np-primary"));
  await waitFor(() => $(".np-primary")?.getAttribute("data-state") === "unknown", "a falha incerta nao apareceu");
  // As duas linhas estao no rascunho da sessao (ainda nao na conta). A da Coca
  // ficou EM DUVIDA (gravou? a resposta se perdeu): ela pode estar nos dois
  // lados (sacola e rascunho). Ate a retentativa resolver, nada de projecao
  // (que somaria a Coca duas vezes): so os fatos. A tela relida prova isso.
  assert.equal(sal.orderOf("t3").find((order) => order.status === "DRAFT").items.length, 2);
  await waitFor(() => sal.reads(/bills\/session/).length > billReads, "a conta nao foi relida depois da falha");
  await settle(30);
  assert.equal($("#np-table-after"), null, "projetou com a linha em duvida (pode contar duas vezes)");
  assert.ok($("#np-table-items"), "sem a projecao, os fatos sumiram");
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(sal.billOf("t3").totalCents, before, "a conta final nao e a projetada");
  await view.unmount();
});

test("envio gravado e resposta perdida: a projecao nao soma de novo o que ja esta na conta", async () => {
  const sal = salao(occupied({ pct: 10 }));
  sal.fail((method, path) => method === "PATCH" && path.endsWith("/send"), offline, true);
  const { np, view } = await openMesa(sal, { serviceFeePercent: 10 });
  await pickAndItems("03");
  await waitFor(() => $("#np-table-after"));
  await click($(".np-primary"));
  await waitFor(() => $(".np-primary")?.getAttribute("data-state") === "unknown", "a falha incerta nao apareceu");
  // O pedido ja foi para a conta (8338). O caixa da um desconto de R$ 5,00 no
  // meio: o valor certo depois da releitura (7838) e diferente do de antes
  // (8338), entao a prova so passa se a releitura chegou e nao somou de novo
  // o pedido ja enviado (que daria 7838 + 3690 + servico).
  assert.equal(sal.billOf("t3").totalCents, 8338);
  sal.billOf("t3").discountCents = 500;
  sal.recalc(sal.billOf("t3"));
  await np.client.invalidateQueries({ queryKey: ["table-session-bill"] });
  await np.client.invalidateQueries({ queryKey: ["orders", "session"] });
  await waitFor(() => cents($("#np-table-after")?.textContent)[0] === 7838, `a projecao nao e a conta relida: ${$("#np-table-after")?.textContent}`);
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(sal.billOf("t3").totalCents, 7838, "a retentativa mudou a conta");
  await view.unmount();
});

test("sem bill.view: o cartao mostra so os itens enviados e a sacola so os fatos (sem total inventado)", async () => {
  const sal = salao(occupied({ billView: false }));
  const { view } = await openMesa(sal, { serviceFeePercent: 10 });
  await click(tableTile("03"));
  await waitFor(() => $("#np-bill-items"), "os itens enviados nao apareceram");
  assert.equal($("#np-bill-total"), null, "Na conta sem a conta do servidor");
  assert.deepEqual(cents($("#np-bill-items").textContent), [3890]);
  await click($("#np-go-menu"));
  await waitFor(() => tile("Batata Trufada"));
  await click(tile("Batata Trufada"));
  assert.equal($("#np-table-after"), null, "projetou sem a conta do servidor");
  assert.match($("#np-table-items")?.textContent ?? "", /novoPedido\.totals\.tableItemsService R\$ 28,90/);
  await view.unmount();
});
