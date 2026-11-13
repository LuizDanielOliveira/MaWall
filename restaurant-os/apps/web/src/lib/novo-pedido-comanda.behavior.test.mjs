import assert from "node:assert/strict";
import test from "node:test";
import { act, click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, button, clearHeld, comanda, DESENHO_NOVO, key, product, settle, setupNovoPedido, tile, unmountAll } from "./test-support/novo-pedido-fixture.mjs";

/*
 * A COMANDA VIVA (prototipo aprovado pelo dono em 13/11/2026; so de 1280 px
 * para cima): a coluna da direita na ordem do prototipo, o "para quem" de
 * cada canal (balcao e retirada direto na comanda; entrega e mesa pelo
 * resumo que o F2 abre), as linhas que ROLAM, o pagamento sempre aberto, o
 * TOTAL grande, o botao final que nunca fica morto e os Ajustes em folha.
 * Abaixo de 1280 px a Sacola de hoje continua igual (os envelopes de 1024).
 */

/*
 * So de 1280 px para cima: abaixo, o caso NAO E REGISTRADO (o portao dos
 * contratos exige zero pulados; nada de `skip`).
 */
const testNovo = (name, options, fn) => {
  if (DESENHO_NOVO) test(name, options, fn);
};

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

/** A posicao de A antes de B no documento. */
const before = (a, b) => Boolean(a && b && a.compareDocumentPosition(b) & window.Node.DOCUMENT_POSITION_FOLLOWING);

testNovo("a ordem do prototipo: para quem, linhas (que rolam), doca; a comanda vazia diz onde comeca", {}, async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  const col = comanda();
  assert.ok(col?.classList.contains("npk"), "a coluna da direita nao e a Comanda viva");
  const who = col.querySelector(".npk-who");
  const lines = col.querySelector(".np-lines");
  const dock = col.querySelector(".npk-dock");
  assert.ok(before(who, lines) && before(lines, dock), "a ordem nao e para quem, linhas, doca");
  assert.ok(lines.classList.contains("npk-lines"), "as linhas nao sao a regiao que rola");
  assert.match(col.querySelector(".npk-nil").textContent, /novoPedido\.cart\.emptyTitle/);
  assert.match(col.querySelector(".npk-nil").textContent, /novoPedido\.cart\.emptyHint/);
  // Sem o cabecalho "Itens · N" nem o "N acima": a lista rola.
  assert.ok(col.querySelector(".np-carthead") === null);
  assert.ok(col.querySelector(".np-more") === null);
  // A doca: Observacao, "..." e o pagamento aberto (4 botoes numa linha).
  assert.ok(dock.querySelector("#np-note-btn") && dock.querySelector("#np-cartmenu"), "a linha pequena da doca nao esta la");
  assert.equal(dock.querySelectorAll(".np-payopts .np-payopt").length, 4);
  assert.ok(dock.querySelector("#np-total"), "o total grande nao esta na doca");
  await click(tile("Batata Trufada"));
  await waitFor(() => lines.querySelector(".np-line[data-k]"), "a linha nao entrou");
  assert.ok(col.querySelector(".npk-nil") === null, "o desenho da comanda vazia ficou com a linha");
  await view.unmount();
});

testNovo("balcao: o nome para chamar fica direto na comanda (opcional); o telefone so aparece quando um numero chega", {}, async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  assert.ok(button("novoPedido.who.callName") === undefined, "o botao recolhido do nome voltou");
  assert.match($(".npk-wt").textContent, /novoPedido\.who\.counterTitle/);
  assert.match($(".npk-wt").textContent, /novoPedido\.who\.optionalTag/);
  assert.ok($("#np-who-name"), "o campo do nome nao esta na comanda");
  assert.ok($("#np-who-phone") === null, "o telefone do balcao apareceu sem numero");
  // B3: "nome + telefone" colado no Nome separa os dois; o telefone aparece.
  const paste = new window.Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(paste, "clipboardData", { value: { getData: () => "Maria Souza +55 15 99812-4410" } });
  await act(async () => $("#np-who-name").dispatchEvent(paste));
  await waitFor(() => $("#np-who-phone"), "o telefone colado nao apareceu");
  assert.equal($("#np-who-name").value, "Maria Souza");
  assert.equal($("#np-who-phone").value, "(15) 99812-4410");
  await view.unmount();
});

testNovo("retirada sem passo 1: nome e telefone lado a lado na comanda, com o 'pronto em'; o cardapio fica a vista", {}, async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(button("novoPedido.channel.retirada"));
  await waitFor(() => document.activeElement?.id === "np-who-phone", "o foco nao foi ao Telefone da comanda");
  assert.ok(comanda().contains($("#np-who-name")) && comanda().contains($("#np-who-phone")), "nome e telefone fora da comanda");
  assert.ok(tile("Batata Trufada"), "o cardapio nao ficou a vista");
  assert.ok($("#np-skip") === null);
  assert.ok($(".np-prog") === null, "a barra de passos voltou na retirada");
  assert.match($(".npk-wt").textContent, /novoPedido\.who\.pickupTitle/);
  assert.match($(".npk-wt").textContent, /novoPedido\.extras\.ready/);
  // A retirada so anota como vai pagar (nunca cobra no modal): "Depois" marcado.
  assert.match($(".np-payopt[aria-checked='true']").textContent, /novoPedido\.pay\.later/);
  await view.unmount();
});

testNovo("o botao final nunca fica morto: diz o que falta (o Falta de hoje), balanca e leva ate o campo; o Ctrl+Enter tambem", {}, async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  const primary = () => $(".np-primary");
  assert.ok(primary().hasAttribute("data-need"), "sem itens o botao nao disse o que falta");
  assert.match(primary().querySelector(".npk-need").textContent, /novoPedido\.missing\.label novoPedido\.missing\.product/);
  // O `#np-falta` (leitor de tela, testes) segue existindo e descreve o botao.
  assert.equal(primary().getAttribute("aria-describedby"), "np-falta");
  assert.equal($("#np-falta").textContent, primary().querySelector(".npk-need").textContent);
  assert.equal(primary().getAttribute("aria-disabled"), "true");
  // O rotulo de sempre fica para o leitor de tela.
  assert.match(primary().querySelector(".np-sr").textContent, /novoPedido\.primary\./);
  await click(primary());
  await waitFor(() => document.activeElement?.id === "np-search", "o toque nao levou a busca");
  assert.ok(primary().classList.contains("np-nudge"), "o botao nao balancou");
  await waitFor(() => $("#np-search")?.classList.contains("npk-flash"), "o campo nao acendeu");
  assert.equal(np.calls.direct.length, 0);
  // Ctrl+Enter com algo faltando: o mesmo caminho.
  await act(async () => $("#np-note-btn").focus());
  await key($("#np-note-btn"), { key: "Enter", ctrlKey: true });
  await waitFor(() => document.activeElement?.id === "np-search", "o Ctrl+Enter nao levou ao que falta");
  assert.equal(np.calls.direct.length, 0, "o Ctrl+Enter com algo faltando enviou");
  // Com o item, o botao volta a ser o de sempre (cheio, com o total).
  await click(tile("Batata Trufada"));
  await waitFor(() => !primary().hasAttribute("data-need"), "o botao seguiu pedindo o que ja tem");
  assert.equal(primary().getAttribute("aria-disabled"), null);
  assert.match(primary().textContent, /novoPedido\.primary\.createAndProduce/);
  assert.equal($("#np-falta").textContent, "");
  await view.unmount();
});

testNovo("pagamento sempre aberto: dinheiro mostra as notas e o 'devolver R$ x'; o TOTAL e o numero grande", {}, async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Batata Trufada"));
  await click(button("novoPedido.pay.cash"));
  await waitFor(() => $("#np-cash-first"), "o dinheiro nao abriu as notas");
  await click($$(".np-cash .np-chip").find((element) => element.textContent === "R$ 50"));
  // Nada recolhe em resumo: as opcoes e as notas ficam.
  assert.ok($(".np-pay-sum") === null, "a forma recolheu em resumo");
  assert.ok($(".np-payopts") && $("#np-cash-first"), "as opcoes sumiram");
  assert.match($(".np-payopt[aria-checked='true']").textContent, /novoPedido\.pay\.cash/);
  assert.match($("#np-change").textContent, /novoPedido\.pay\.giveBack/);
  assert.ok($(".np-chg") === null, "o troco voltou a ser o numero grande");
  assert.ok($("#np-total"), "o total grande sumiu");
  // Tocar de novo no Dinheiro (radio ja marcado) nao apaga a nota escolhida.
  await click(button("novoPedido.pay.cash"));
  assert.ok($("#np-change"), "tocar no escolhido apagou o valor");
  // Cartao cobrando agora: credito ou debito, no lugar das notas.
  await click(button("novoPedido.pay.card"));
  await waitFor(() => $("#np-card-first"), "o cartao nao perguntou credito ou debito");
  assert.ok($("#np-cash-first") === null);
  // Depois: "vai pagar com", opcional.
  await click(button("novoPedido.pay.later"));
  await waitFor(() => $("#np-later-dinheiro"), "o Depois nao perguntou como vai pagar");
  await view.unmount();
});

testNovo("a observacao abre no lugar; o pagamento vira uma linha enquanto ela esta aberta", {}, async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Batata Trufada"));
  assert.equal($("#np-note-btn").getAttribute("aria-expanded"), "false");
  await click($("#np-note-btn"));
  await waitFor(() => $("#np-note"), "a observacao nao abriu");
  assert.ok($(".npk-dock").contains($("#np-note")), "a observacao abriu fora da doca");
  assert.equal($("#np-note-btn").getAttribute("aria-expanded"), "true");
  assert.ok($("#np-pay-compact"), "o pagamento nao virou uma linha");
  await click($("#np-note-btn"));
  await waitFor(() => !$("#np-note"), "o segundo toque nao fechou a observacao");
  assert.ok($(".np-payopts"), "as opcoes nao voltaram");
  await view.unmount();
});

testNovo("entrega: o resumo tracejado com o F2; o F2 volta ao passo 1 a partir dos itens", { timeout: 20_000 }, async () => {
  const np = setupNovoPedido({ delivery: true });
  const view = await np.open();
  await click(button("novoPedido.channel.entrega"));
  await waitFor(() => $("#np-phone"), "o passo 1 da entrega nao abriu");
  assert.ok($("#np-who-sum").hasAttribute("data-missing"));
  assert.match($("#np-who-sum").textContent, /novoPedido\.sheet\.client/);
  assert.match($("#np-who-sum .npk-kbd").textContent, /novoPedido\.sheet\.f2/);
  await click($("#np-skip"));
  await waitFor(() => tile("Batata Trufada"), "Itens primeiro nao foi ao cardapio");
  assert.ok($("#np-phone") === null);
  await key($("#np-search"), { key: "F2" });
  await waitFor(() => $("#np-phone"), "o F2 nao abriu o passo 1");
  // A entrega pede a forma (obrigatoria), com o Vale so com a configuracao.
  assert.match($(".npk-payh").textContent, /novoPedido\.pay\.required/);
  assert.ok(button("novoPedido.pay.voucher") === undefined);
  await view.unmount();
});

testNovo("Ajustes em folha sobre o trilho e o cardapio, com a comanda a vista; Voltar e Esc fecham", {}, async () => {
  const np = setupNovoPedido({ products: [product("smash", "Smash Duplo", 4490)], intake: { features: ["order-discount", "manager-approval"] } });
  const view = await np.open();
  await click(tile("Smash Duplo"));
  await settle(60);
  await waitFor(() => $("#np-adj-btn"), "o botao Ajustes nao apareceu");
  assert.ok($(".npk-mini").contains($("#np-adj-btn")), "os Ajustes fora da linha pequena da doca");
  await click($("#np-adj-btn"));
  await waitFor(() => $(".npf #aj-back"), "os Ajustes nao abriram em folha");
  assert.ok($(".np-col.npf-col"), "a folha nao e a coluna do corpo");
  assert.ok($(".npc-rail") === null, "o trilho ficou ao lado da folha");
  assert.ok(comanda()?.classList.contains("npk"), "a comanda saiu de vista");
  assert.match($(".npf-t").textContent, /novoPedido\.adjust\.title/);
  assert.ok($(".npf-esc"), "a folha nao mostra o Esc");
  assert.equal($$("#aj-back").length, 1, "dois Voltar");
  await click($("#aj-back"));
  await waitFor(() => !$(".npf"), "o Voltar nao fechou a folha");
  await click($("#np-adj-btn"));
  await waitFor(() => $(".npf"));
  await key($("#aj-back"), { key: "Escape" });
  await waitFor(() => !$(".npf"), "o Esc nao fechou a folha");
  await view.unmount();
});

testNovo("muitas linhas (10 itens): so as linhas rolam; o total e o botao final ficam fora da regiao que rola", {}, async () => {
  const many = Array.from({ length: 10 }, (_, i) => product(`l${i}`, `Lanche ${String(i).padStart(2, "0")}`, 1000 + i));
  const np = setupNovoPedido({ products: many });
  const view = await np.open();
  for (const item of many) await click(tile(item.name));
  const lines = $(".npk-lines");
  await waitFor(() => lines.querySelectorAll(".np-line[data-k]").length === 10, "as 10 linhas nao entraram");
  assert.ok(!lines.querySelector("#np-total") && !lines.querySelector(".np-primary"), "o total ou o botao entraram na regiao que rola");
  const dock = $(".npk-dock");
  assert.ok(dock.contains($("#np-total")) && dock.contains($(".np-primary")), "o total e o botao sairam da doca");
  assert.ok(!lines.contains(dock) && !dock.contains(lines), "a doca e as linhas se misturaram");
  // Sem o "N acima" nem paginas: a lista inteira esta no DOM (rola).
  assert.ok($(".np-more") === null, "a comanda voltou a paginar as linhas");
  void np;
  await view.unmount();
});
