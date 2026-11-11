import assert from "node:assert/strict";
import test from "node:test";
import { click, input, waitFor } from "./test-support/component-harness.mjs";
import { $, button, clearHeld, key, settle, setupNovoPedido, tile, unmountAll, waitOutcome } from "./test-support/novo-pedido-fixture.mjs";

/*
 * O QUE O SERVIDOR ANUNCIA (`intake-context`) E QUANDO ELE NAO RESPONDE
 * (revisao W0-W3, achados 1, 5, 6, 42, 45 e 54).
 *
 * Tres estados: conhecido (inclusive o 404 de API antiga = "sem recursos"),
 * carregando e sem contato. So o conhecido decide o corpo. Sem contato:
 * - uma faixa no topo diz o que nao foi conferido e tem "Tentar de novo";
 * - o campo da observacao continua (so o 404 resolvido o esconde);
 * - o pedido COM observacao espera (Falta), o pedido sem observacao sai;
 * - 5xx tenta mais duas vezes sozinho; 4xx nao repete.
 */

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

const NOTES = { features: ["item-notes", "delivery-note"], store: null, prepMinutes: null, brands: [] };

/** As duas tentativas a mais levam ~1,5 s (500 + 1000 ms): espera ate 4 s. */
async function waitLong(check, message) {
  for (let round = 0; round < 40 && !check(); round += 1) await settle(100);
  assert.ok(check(), message);
}
const down = () => {
  throw Object.assign(new Error("Servico indisponivel"), { status: 503 });
};

async function smashWithNote(note) {
  await click(tile("Smash Duplo"));
  await waitFor(() => $(".np-build .np-chip"), "a montagem nao abriu");
  await click(button("Ao ponto"));
  await waitFor(() => $("#np-inote"), "o campo da observacao do item sumiu sem o servidor dizer");
  await input($("#np-inote"), note);
  await click($("#np-build-add"));
}

test("sem contato (503): faixa com Tentar de novo, o campo fica, a nota trava o envio; voltou, o corpo leva a nota", async () => {
  let up = false;
  const np = setupNovoPedido({ intake: () => (up ? NOTES : down()) });
  const view = await np.open();
  await waitLong(() => $("#np-intake-down"), "a faixa de sem contato nao apareceu");
  assert.equal(np.calls.intake, 3, "5xx devia tentar mais duas vezes, e so");
  assert.match($("#np-intake-down").textContent, /novoPedido\.banner\.intakeDown/);
  await smashWithNote("sem cebola");
  await click($(".np-primary"));
  assert.equal(np.calls.direct.length, 0, "saiu sem saber se a nota vai");
  assert.match($("#np-falta").textContent, /novoPedido\.missing\.intakeFailed/);
  up = true;
  await click($("#np-intake-retry"));
  await waitFor(() => !$("#np-intake-down"), "Tentar de novo nao refez o intake");
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(np.calls.direct[0].body.items[0].notes, "sem cebola", "a nota do item nao foi");
  await view.unmount();
});

test("sem contato e sem observacao: o pedido sai (o envio nao espera o que nao vai perder)", async () => {
  const np = setupNovoPedido({ intake: down });
  const view = await np.open();
  await waitLong(() => $("#np-intake-down"), "a faixa de sem contato nao apareceu");
  await click(tile("Batata Trufada"));
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(np.calls.direct.length, 1);
  await view.unmount();
});

test("carregando: a nota no item espera o servidor responder, e entao vai no corpo", async () => {
  let answer;
  const late = new Promise((done) => {
    answer = done;
  });
  const np = setupNovoPedido({ intake: () => late });
  const view = await np.open();
  await smashWithNote("sem picles");
  await click($(".np-primary"));
  assert.equal(np.calls.direct.length, 0, "saiu antes de o servidor dizer se guarda a nota");
  assert.match($("#np-falta").textContent, /novoPedido\.missing\.intakeLoading/);
  assert.equal($("#np-intake-down"), null, "carregando nao e sem contato");
  answer(NOTES);
  await waitFor(() => !/intakeLoading/.test($("#np-falta")?.textContent ?? ""), "a resposta do servidor nao liberou");
  await click($(".np-primary"));
  await waitOutcome(np, 1);
  assert.equal(np.calls.direct[0].body.items[0].notes, "sem picles");
  await view.unmount();
});

test("4xx nao repete; 404 (API antiga) e 'sem recursos': sem faixa e sem o campo", async () => {
  const refused = setupNovoPedido({
    intake: () => {
      throw Object.assign(new Error("Filial ativa obrigatoria"), { status: 400 });
    },
  });
  const first = await refused.open();
  await waitLong(() => $("#np-intake-down"), "o 400 nao deu sem contato");
  await settle(1_200);
  assert.equal(refused.calls.intake, 1, "o 400 foi repetido");
  await first.unmount();
  document.body.innerHTML = "";

  const old = setupNovoPedido();
  const view = await old.open();
  await settle(60);
  assert.equal($("#np-intake-down"), null, "o 404 de API antiga virou sem contato");
  await click(tile("Smash Duplo"));
  await waitFor(() => $(".np-build .np-chip"));
  assert.equal($("#np-inote"), null, "o 404 devia esconder o campo");
  await view.unmount();
});

test("a nota da entrega escrita antes de o servidor dizer que nao a guarda fica visivel e avisa que nao sai", async () => {
  let answer;
  const late = new Promise((done) => {
    answer = done;
  });
  const np = setupNovoPedido({ delivery: true, intake: () => late });
  const view = await np.open();
  await click(button("novoPedido.channel.entrega"));
  await waitFor(() => $("#np-phone"));
  await waitFor(() => $("#np-note-btn"), "o botao da observacao sumiu sem o servidor dizer");
  await click($("#np-note-btn"));
  await waitFor(() => $("#np-note"));
  await input($("#np-note"), "deixar na portaria");
  $("#np-note").focus();
  await key($("#np-note"), { key: "Escape" });
  answer(null);
  await waitFor(() => $("#np-note-btn")?.getAttribute("data-tone") === "warn", "a nota que nao sai nao avisou");
  assert.match($("#np-note-btn").textContent, /novoPedido\.extras\.noteNotSent/);
  await view.unmount();
});
