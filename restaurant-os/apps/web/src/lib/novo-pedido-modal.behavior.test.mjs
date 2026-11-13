import assert from "node:assert/strict";
import test from "node:test";
import { click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, $$, button, choice, clearHeld, DESENHO_NOVO, key, OWNER, settle, setupNovoPedido, tile, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";

/** O nome para chamar do balcao: recolhido abaixo de 1280 px; aberto na Comanda viva. */
async function openCallName() {
  if (!DESENHO_NOVO) await click(button("novoPedido.who.callName"));
}

/*
 * O MODAL "NOVO PEDIDO" MONTADO DE VERDADE (W1, 08/11/2026).
 *
 * Cada caso percorre o caminho do operador (nao injeta estado): abrir, tocar
 * produto, montar, Esc em camadas (M6), por em espera e retomar, trocar o
 * canal sem perder nada, criar com a chave fixa do rascunho, a resposta que
 * nao volta congela e "Tentar de novo" reenvia a MESMA chave, e a recusa que
 * marca a linha.
 */

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

test("abre no balcao com a busca focada e o produto simples entra na sacola", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await waitFor(() => document.activeElement?.id === "np-search", "a busca nao recebeu o foco");
  assert.equal($(".np-seg [aria-checked='true']").textContent.includes("novoPedido.channel.balcao"), true);
  await click(tile("Batata Trufada"));
  const lines = $$(".np-lines .np-line");
  assert.equal(lines.length, 1);
  assert.match(lines[0].textContent, /Batata Trufada/);
  assert.match(lines[0].textContent, /R\$ 28,90/);
  await click(tile("Batata Trufada"));
  assert.equal($$(".np-lines .np-line").length, 1, "o mesmo produto soma na mesma linha");
  assert.match($(".np-lines .np-qty").textContent, /2/);
  await view.unmount();
});

test("produto com grupo abre a montagem no lugar do cardapio; Esc volta ao cardapio sem fechar", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Smash Duplo"));
  await waitFor(choice, "a montagem nao abriu");
  assert.ok($(".np-catalog") === null, "nunca modal sobre modal: o cardapio sai");
  assert.equal($("#np-build-add").getAttribute("aria-disabled"), "true");
  await click(button("Ao ponto"));
  assert.equal($("#np-build-add").getAttribute("aria-disabled"), null);
  await key(document.activeElement ?? document.body, { key: "Escape" });
  assert.ok($(".np-catalog"), "Esc fecha a montagem e volta ao cardapio");
  assert.equal(np.outcomes.length, 0, "Esc na montagem nao fecha o modal");
  await click(tile("Smash Duplo"));
  await waitFor(choice);
  await click(button("Mal passado"));
  await click($("#np-build-add"));
  const line = $(".np-lines .np-line");
  assert.match(line.textContent, /Smash Duplo/);
  assert.match(line.textContent, /Mal passado/);
  await view.unmount();
});

test("M6: Esc na observacao fecha so o editor (o texto fica); o Esc seguinte poe em espera", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Coca-Cola Lata"));
  await click($("#np-note-btn"));
  const note = await waitFor(() => $("#np-note")) ?? $("#np-note");
  await input($("#np-note"), "sem gelo");
  $("#np-note").focus();
  await key($("#np-note"), { key: "Escape" });
  assert.ok($("#np-note") === null, "o editor fechou");
  assert.match($("#np-note-btn").textContent, /sem gelo/);
  assert.equal(np.outcomes.length, 0);
  void note;
  await key(document.body, { key: "Escape" });
  assert.deepEqual(np.outcomes, [{ kind: "held" }]);
  const held = np.store.readHeld(OWNER);
  assert.equal(held.length, 1);
  assert.equal(held[0].note, "sem gelo");
  assert.equal(held[0].lines[0].name, "Coca-Cola Lata");
  await view.unmount();
});

test("fechar vazio nao guarda nada; fechar com conteudo guarda e retomar devolve tudo", async () => {
  const empty = setupNovoPedido();
  const first = await empty.open();
  await click($("#np-close"));
  assert.deepEqual(empty.outcomes, [{ kind: "empty" }]);
  assert.equal(empty.store.readHeld(OWNER).length, 0);
  await first.unmount();

  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Batata Trufada"));
  await openCallName();
  await input($("#np-who-name"), "Rita");
  await click($("#np-close"));
  assert.deepEqual(np.outcomes, [{ kind: "held" }]);
  await view.unmount();
  document.body.innerHTML = "";

  const [saved] = np.store.readHeld(OWNER);
  const again = setupNovoPedido();
  const resumed = await again.open({ resumeKey: saved.key });
  assert.equal($("#np-who-name").value, "Rita");
  assert.match($(".np-lines .np-line").textContent, /Batata Trufada/);
  // Retomado vira o vivo desta aba: some da espera (sem dobro). A fixture le
  // o armazenamento por outra copia do modulo (outra aba), entao a prova e o
  // registro cru e o "Em espera" do proprio modal.
  const stored = () => JSON.parse(window.localStorage.getItem("mawall:novo-pedido:v1:t1:b1:u1")).drafts;
  assert.ok($("#np-espera") === null, "o retomado continua contado em 'Em espera'");
  assert.equal(stored().length, 1);
  assert.equal(stored()[0].key, saved.key);
  assert.equal(typeof stored()[0].live, "string", "o retomado nao virou o vivo desta aba");
  // Fechar o retomado o devolve a espera com a MESMA chave, sem duplicar.
  await click($("#np-close"));
  assert.deepEqual(again.outcomes, [{ kind: "held" }]);
  assert.equal(stored().length, 1);
  assert.equal(stored()[0].key, saved.key);
  assert.equal(stored()[0].live, undefined);
  await resumed.unmount();
});

test("trocar de canal nunca apaga: balcao -> retirada -> balcao mantem itens e nome", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Coca-Cola Lata"));
  await openCallName();
  await input($("#np-who-name"), "Paulo");
  await click(button("novoPedido.channel.retirada"));
  assert.equal($(".np-seg [aria-checked='true']").textContent.includes("retirada"), true);
  // No largo a retirada mostra quem retira no resumo da sacola (prototipo); na
  // Comanda viva, o proprio campo no cartao da comanda.
  if (DESENHO_NOVO) assert.equal($("#np-who-name").value, "Paulo");
  else assert.match($("#np-who-sum").textContent, /Paulo/);
  assert.equal($$(".np-lines .np-line").length, 1);
  await click(button("novoPedido.channel.balcao"));
  assert.equal($("#np-who-name").value, "Paulo");
  assert.equal($$(".np-lines .np-line").length, 1);
  await view.unmount();
});

test("cria o balcao com a chave fixa do rascunho; sem resposta congela e Tentar de novo manda a MESMA chave", async () => {
  const networkDown = Object.assign(new Error("Sem conexao"), { status: 0 });
  const np = setupNovoPedido({ directResults: [{ error: networkDown }, { ok: true }] });
  const view = await np.open();
  await click(tile("Batata Trufada"));
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 1 && $(".np-falta.np-err"), "o envio nao saiu");
  assert.match($(".np-falta").textContent, /novoPedido\.submit\.unknown/);
  assert.match($(".np-primary").textContent, /novoPedido\.primary\.retry/);
  // Congelado: tocar produto nao muda o corpo que precisa ser reenviado.
  await click(tile("Coca-Cola Lata"));
  assert.equal($$(".np-lines .np-line").length, 1);
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 2, "o reenvio nao saiu");
  assert.equal(np.calls.direct[1].key, np.calls.direct[0].key, "a retentativa leva a mesma chave");
  assert.deepEqual(np.calls.direct[1].body, np.calls.direct[0].body);
  assert.deepEqual(np.calls.direct[0].body, {
    channel: "COUNTER",
    items: [{ productId: "trufada", quantity: 1 }],
  });
  await waitOutcome(np, 1, "o modal nao fechou depois de criar");
  assert.equal(np.outcomes[0].kind, "created");
  assert.equal(np.outcomes[0].orderId, "order-1");
  assert.equal(np.store.readHeld(OWNER).length, 0, "criado: o rascunho some da espera");
  await view.unmount();
});

test("dois toques no botao nao criam dois pedidos", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Batata Trufada"));
  $(".np-primary").click();
  $(".np-primary").click();
  await waitOutcome(np, 1);
  assert.equal(np.calls.direct.length, 1);
  await view.unmount();
});

test("recusa sem linha nomeada: reenviar sem editar leva a MESMA chave e o MESMO corpo", async () => {
  const refused = Object.assign(new Error("Pedido recusado pela filial."), { status: 400 });
  const np = setupNovoPedido({ directResults: [{ error: refused }, { ok: true }] });
  const view = await np.open();
  await click(tile("Batata Trufada"));
  await click($(".np-primary"));
  await waitFor(() => /Pedido recusado pela filial\./.test($(".np-falta")?.textContent ?? ""), "a recusa nao apareceu");
  assert.equal($(".np-primary").getAttribute("aria-disabled"), null, "sem linha nomeada o reenvio fica livre");
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 2, "o reenvio nao saiu");
  assert.equal(np.calls.direct[1].key, np.calls.direct[0].key, "o mesmo corpo mudou de chave");
  assert.deepEqual(np.calls.direct[1].body, np.calls.direct[0].body);
  await waitOutcome(np, 1);
  assert.equal(np.outcomes[0].kind, "created");
  await view.unmount();
});

test("recusa com linha nomeada: marca a linha (Acabou · Tirar / Trocar); tirar e reenviar leva chave NOVA e corpo sem a linha", async () => {
  const refused = Object.assign(new Error("Produto indisponível: Batata Trufada."), { status: 400 });
  const np = setupNovoPedido({ directResults: [{ error: refused }, { ok: true }] });
  const view = await np.open();
  await click(tile("Coca-Cola Lata"));
  await click(tile("Batata Trufada"));
  await click($(".np-primary"));
  await waitFor(() => $(".np-line[data-bad]"), "a linha recusada nao foi marcada");
  const bad = $(".np-line[data-bad]");
  assert.match(bad.textContent, /Batata Trufada/);
  assert.match(bad.textContent, /novoPedido\.cart\.soldout/);
  assert.match($(".np-falta").textContent, /Produto indisponível: Batata Trufada\./);
  assert.equal($(".np-primary").getAttribute("aria-disabled"), "true", "falta resolver a linha");
  await click(button("novoPedido.cart.fixRemove", bad));
  assert.ok($(".np-line[data-bad]") === null);
  assert.equal($(".np-primary").getAttribute("aria-disabled"), null);
  await click($(".np-primary"));
  await waitFor(() => np.calls.direct.length === 2, "o reenvio nao saiu");
  assert.notEqual(np.calls.direct[1].key, np.calls.direct[0].key, "o corpo editado levou a chave velha");
  assert.deepEqual(np.calls.direct[1].body.items, [{ productId: "coca", quantity: 1 }]);
  await waitOutcome(np, 1);
  assert.equal(np.outcomes[0].kind, "created");
  await settle();
  await view.unmount();
});

test("retirada pede nome ou telefone; letras no Telefone vao para o Nome (M5)", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(button("novoPedido.channel.retirada"));
  // Largo: a retirada abre no passo 1 "Para quem", com o foco no Telefone.
  await waitFor(() => document.activeElement?.id === "np-who-phone", "o passo 1 da retirada nao pos o foco no Telefone");
  // Comanda viva: sem passo 1, o foco vai ao Telefone do cartao da comanda.
  if (!DESENHO_NOVO) await click($("#np-skip"));
  await waitFor(() => tile("Coca-Cola Lata"));
  await click(tile("Coca-Cola Lata"));
  assert.match($(".np-falta").textContent, /novoPedido\.missing\.nameOrPhone/);
  if (DESENHO_NOVO) {
    // O botao final nunca fica morto: diz o que falta, em tracejado ambar.
    assert.ok($(".np-primary").hasAttribute("data-need"), "o botao nao mostrou o que falta");
    assert.match($(".np-primary .npk-need").textContent, /novoPedido\.missing\.nameOrPhone/);
    assert.ok($("#np-skip") === null, "a retirada ainda tem passo 1 na Comanda viva");
  } else await click($("#np-who-sum"));
  await waitFor(() => $("#np-who-phone"));
  await input($("#np-who-phone"), "Marcos");
  assert.equal($("#np-who-name").value, "Marcos");
  assert.equal($("#np-who-phone").value, "");
  assert.equal($(".np-falta").textContent, "");
  // 73: Enter no Nome com a retirada pronta vai aos itens (a busca).
  $("#np-who-name").focus();
  await key($("#np-who-name"), { key: "Enter" });
  await waitFor(() => document.activeElement?.id === "np-search", "Enter no Nome pronto nao foi aos itens");
  await view.unmount();
});

test("Entrega (W3) abre no MESMO dialogo, no passo 1; a sacola fica", async () => {
  const np = setupNovoPedido({ delivery: true });
  const view = await np.open();
  await click(tile("Coca-Cola Lata"));
  await click(button("novoPedido.channel.entrega"));
  assert.deepEqual(np.outcomes, [], "a entrega nao passa mais a vez para outro formulario");
  await waitFor(() => document.querySelector("#np-phone"), "o passo 1 da entrega nao abriu");
  assert.equal(document.querySelectorAll(".np-modal[role='dialog']").length, 1);
  assert.match(document.querySelector(".np-lines").textContent, /Coca-Cola Lata/);
  await view.unmount();
});
