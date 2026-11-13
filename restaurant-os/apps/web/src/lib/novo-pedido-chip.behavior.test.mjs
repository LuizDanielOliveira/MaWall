import assert from "node:assert/strict";
import test from "node:test";
import { act, click, waitFor } from "./test-support/component-harness.mjs";
import { $, clearHeld, DESENHO_NOVO, key, setupNovoPedido, tile, unmountAll } from "./test-support/novo-pedido-fixture.mjs";

/*
 * A QUANTIDADE DA LINHA PELO TECLADO E PELO TOQUE.
 *
 * Abaixo de 1280 px (revisao W0-W3, achado 57): Enter no "1x" abre o -/+ e
 * leva o foco ao "+": Enter de novo soma um (o Tab caia na lixeira e o Enter
 * seguinte TIRAVA o item). Esc fecha e devolve o foco ao chip.
 *
 * Na Comanda viva (>= 1280 px, prototipo aprovado em 13/11/2026): o "- qtd +"
 * fica SEMPRE a vista; no 1 o "-" vira a lixeira (com o Desfazer de sempre);
 * as teclas +, - e Delete na linha seguem valendo.
 */

test.beforeEach(() => {
  clearHeld();
  document.body.innerHTML = "";
});

test.afterEach(async () => {
  await unmountAll();
});

// Abaixo de 1280 px so: na Comanda viva o -/+ fica sempre a vista (o caso
// seguinte prova a regra de la). Desregistrado, nunca pulado.
if (!DESENHO_NOVO) test("57: Enter no chip leva o foco ao '+'; Enter soma um; Esc devolve o foco ao chip", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Batata Trufada"));
  const chip = await waitFor(() => $(".np-lines .np-qbtn"), "a linha nao entrou") ?? $(".np-lines .np-qbtn");
  void chip;
  const qbtn = $(".np-lines .np-qbtn");
  await act(async () => qbtn.focus());
  // Enter num botao e um clique de teclado (detail 0).
  await click(qbtn);
  await waitFor(() => document.activeElement?.classList.contains("np-qp"), "o foco nao foi ao '+'");
  await click(document.activeElement);
  await waitFor(() => /novoPedido\.cart\.qty Batata Trufada 2/.test($(".np-lines .np-qbtn")?.getAttribute("aria-label") ?? ""), "o Enter no '+' nao somou um");
  assert.ok($(".np-removed") === null, "o item foi tirado");
  await key(document.activeElement, { key: "Escape" });
  await waitFor(() => document.activeElement?.classList.contains("np-qbtn"), "o Esc nao devolveu o foco ao chip");
  assert.equal(np.calls.direct.length, 0);
  await view.unmount();
});

// So de 1280 px para cima (abaixo, desregistrado; nunca pulado).
if (DESENHO_NOVO) test("Comanda viva: o '- qtd +' sempre a vista; no 1 o '-' e a lixeira (com Desfazer); +, - e Delete na linha", async () => {
  const np = setupNovoPedido();
  const view = await np.open();
  await click(tile("Batata Trufada"));
  const group = () => $(".np-lines .npk-st[role='group']");
  await waitFor(group, "a linha nao entrou com o -/+ a vista");
  assert.ok($(".np-lines .np-qbtn") === null, "o chip que abre o -/+ voltou");
  assert.match(group().getAttribute("aria-label"), /novoPedido\.cart\.qtyGroup Batata Trufada 1/);
  // No 1, o "-" e a lixeira.
  assert.equal($(".np-lines .np-qm").getAttribute("data-v"), "danger");
  assert.match($(".np-lines .np-qm").getAttribute("aria-label"), /novoPedido\.cart\.remove Batata Trufada/);
  // O "+" soma, sem abrir nada antes (o 1o toque vale).
  await click($(".np-lines .np-qp"));
  await waitFor(() => /qtyGroup Batata Trufada 2/.test(group()?.getAttribute("aria-label") ?? ""), "o '+' nao somou um");
  assert.equal($(".np-lines .np-qm").getAttribute("data-v"), null, "no 2 o '-' continuou lixeira");
  assert.match($(".np-lines .npk-q").textContent, /^2$/);
  // As teclas da linha: "-" tira um, "+" soma um.
  await key($(".np-lines .np-qp"), { key: "-" });
  await waitFor(() => /qtyGroup Batata Trufada 1/.test(group()?.getAttribute("aria-label") ?? ""), "a tecla '-' nao tirou um");
  await key($(".np-lines .np-qp"), { key: "+" });
  await waitFor(() => /qtyGroup Batata Trufada 2/.test(group()?.getAttribute("aria-label") ?? ""), "a tecla '+' nao somou um");
  // O valor da linha fica na coluna da direita.
  assert.match($(".np-lines .npk-v").textContent, /R\$/);
  // Delete tira a linha, com o Desfazer de sempre.
  await key($(".np-lines .np-qp"), { key: "Delete" });
  await waitFor(() => $("#np-undo-line"), "o Desfazer da linha nao apareceu");
  assert.ok($(".np-lines .np-line[data-k]") === null);
  await click($("#np-undo-line"));
  await waitFor(() => group(), "o Desfazer nao trouxe a linha");
  assert.match(group().getAttribute("aria-label"), /qtyGroup Batata Trufada 2/);
  assert.equal(np.calls.direct.length, 0);
  await view.unmount();
});
