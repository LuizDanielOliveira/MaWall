import assert from "node:assert/strict";
import test from "node:test";
import {
  arrivalKeep,
  fitCount,
  fitExtents,
  pageSlice,
  selectVisible,
  ticketFitSignature,
} from "../kds/kds-fit.ts";

/**
 * O QUE CABE NA TELA DA COZINHA (12/09/2026): regra do dono, sem rolagem; o
 * que nao cabe e cortado e ANUNCIADO. A conta e pura: o hook mede os
 * retangulos e entrega aqui. Sem medida, nada e cortado.
 */

const rows = (tops, height) => tops.map((start) => ({ start, end: start + height }));

test("fitExtents: a folga viaja com o item (topo a topo); o ultimo e o proprio tamanho", () => {
  assert.deepEqual(fitExtents(rows([100, 158, 216], 54)), [58, 58, 54]);
  assert.deepEqual(fitExtents([]), []);
  // Alturas diferentes (cartao de dois itens entre cartoes de um).
  assert.deepEqual(
    fitExtents([
      { start: 0, end: 150 },
      { start: 160, end: 340 },
      { start: 350, end: 500 },
    ]),
    [160, 190, 150],
  );
});

test("fitCount: o maior k em que os itens E a porta cabem", () => {
  const extents = fitExtents(rows([0, 58, 116, 174], 54)); // 4 linhas de 54 com folga 4
  // Tudo cabe sem porta: 3*58 + 54 = 228.
  assert.equal(fitCount(228, extents, (k) => (k < 4 ? 44 : 0)), 4);
  // 227: a quarta nao cabe; 3 linhas (174) + porta (44) = 218 cabe.
  assert.equal(fitCount(227, extents, (k) => (k < 4 ? 44 : 0)), 3);
  // A porta sozinha precisa caber: com 50 px so a porta, 0 linhas.
  assert.equal(fitCount(50, extents, (k) => (k < 4 ? 44 : 0)), 0);
  // Nem a porta cabe: nunca devolve negativo.
  assert.equal(fitCount(10, extents, (k) => (k < 4 ? 44 : 0)), 0);
  // Sem itens medidos: zero.
  assert.equal(fitCount(500, []), 0);
  // Meio pixel de arredondamento nao derruba um item.
  assert.equal(fitCount(227.6, extents, (k) => (k < 4 ? 44 : 0)), 4);
});

test("fitCount: o espaco depois dos itens pode depender de k (A SEGUIR guarda a FILA)", () => {
  const cards = fitExtents([
    { start: 0, end: 150 },
    { start: 158, end: 308 },
  ]);
  // Depois de k cartoes, a FILA precisa do cabecalho (28) e, se sobrar ticket
  // para ela, da porta (44). Com 3 ativos alem do AGORA: k=2 deixa 1 na fila.
  const reserve = (k) => 28 + (3 - k > 0 ? 44 : 0);
  assert.equal(fitCount(308 + 72, cards, reserve), 2);
  assert.equal(fitCount(308 + 71, cards, reserve), 1);
  assert.equal(fitCount(150, cards, reserve), 0);
});

const ids = ["a", "b", "c", "d", "e"].map((id) => ({ id }));
const idOf = (entry) => entry.id;

test("selectVisible: sem medida mostra tudo; com medida corta pelo fim", () => {
  assert.deepEqual(selectVisible(ids, idOf, null, new Set()).map(idOf), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(selectVisible(ids, idOf, 2, new Set()).map(idOf), ["a", "b"]);
  assert.deepEqual(selectVisible(ids, idOf, 9, new Set()).map(idOf), ["a", "b", "c", "d", "e"]);
  assert.deepEqual(selectVisible(ids, idOf, 0, new Set()).map(idOf), []);
});

test("selectVisible: o protegido (tocado, selecionado, novo) fica na tela sem furar a ordem", () => {
  assert.deepEqual(selectVisible(ids, idOf, 2, new Set(["d"])).map(idOf), ["a", "d"]);
  assert.deepEqual(selectVisible(ids, idOf, 3, new Set(["e", "b"])).map(idOf), ["a", "b", "e"]);
  // Mais protegidos que vagas: todos ficam (o operador tocou neles).
  assert.deepEqual(selectVisible(ids, idOf, 1, new Set(["c", "e"])).map(idOf), ["c", "e"]);
});

test("selectVisible: o que acabou de chegar ganha as vagas livres primeiro, sem inventar vaga", () => {
  assert.deepEqual(selectVisible(ids, idOf, 2, new Set(), new Set(["e"])).map(idOf), ["a", "e"]);
  // Tres chegadas e duas vagas: duas entram, a terceira fica na porta "+K".
  assert.deepEqual(selectVisible(ids, idOf, 2, new Set(), new Set(["c", "d", "e"])).map(idOf), ["c", "d"]);
  // O tocado vence a chegada.
  assert.deepEqual(selectVisible(ids, idOf, 2, new Set(["b"]), new Set(["d", "e"])).map(idOf), ["b", "d"]);
});

test("arrivalKeep: a primeira chegada da zona e protegida como o tocado; a rajada nao estoura a zona", () => {
  const keep = new Set(["b"]);
  // A chegada no fim da fila vira protegida: com zero vagas ela continua na
  // tela (a view abre espaco: A SEGUIR cede) e o resto e anunciado.
  const one = arrivalKeep(ids, idOf, keep, new Set(["e"]));
  assert.deepEqual([...one].sort(), ["b", "e"]);
  assert.deepEqual(selectVisible(ids, idOf, 0, arrivalKeep(ids, idOf, new Set(), new Set(["e"])), new Set(["e"])).map(idOf), ["e"]);
  // Rajada (a fila inteira chegou junta, como na demonstracao): so a primeira
  // e protegida; as outras ocupam as vagas que existem, nunca mais que elas.
  const burst = new Set(["a", "b", "c", "d", "e"]);
  const zone = arrivalKeep(ids, idOf, new Set(), burst);
  assert.deepEqual([...zone], ["a"]);
  assert.deepEqual(selectVisible(ids, idOf, 2, zone, burst).map(idOf), ["a", "b"]);
  assert.deepEqual(selectVisible(ids, idOf, 0, zone, burst).map(idOf), ["a"], "zero vagas: um so fica, nao cinco");
  // Chegada de outra zona nao protege nada aqui; o conjunto do operador nao muda.
  assert.deepEqual([...arrivalKeep(ids, idOf, keep, new Set(["x"]))], ["b"]);
  assert.deepEqual([...keep], ["b"]);
});

test("pageSlice: a coluna pagina no lugar e, da ultima fatia, volta ao inicio", () => {
  const first = pageSlice(ids, idOf, 0, 2, new Set());
  assert.deepEqual(first.visible.map(idOf), ["a", "b"]);
  assert.equal(first.hidden, 3);
  assert.equal(first.nextStart, 2);
  assert.equal(first.atEnd, false);

  const second = pageSlice(ids, idOf, first.nextStart, 2, new Set());
  assert.deepEqual(second.visible.map(idOf), ["c", "d"]);
  assert.equal(second.hidden, 3, "o que ficou antes da pagina tambem esta fora da tela");
  assert.equal(second.nextStart, 4);

  const last = pageSlice(ids, idOf, second.nextStart, 2, new Set());
  assert.deepEqual(last.visible.map(idOf), ["e"]);
  assert.equal(last.atEnd, true, "a porta desta fatia leva de volta ao inicio");
  assert.equal(last.hidden, 4);

  // Uma pagina alem do fim (a coluna encolheu) recomeca do zero.
  assert.equal(pageSlice(ids, idOf, 9, 2, new Set()).start, 0);
  // Sem medida: a pagina inteira a partir do deslocamento.
  assert.deepEqual(pageSlice(ids, idOf, 3, null, new Set()).visible.map(idOf), ["d", "e"]);
});

test("pageSlice: o protegido de antes da pagina continua na tela", () => {
  const page = pageSlice(ids, idOf, 2, 2, new Set(["a"]));
  assert.deepEqual(page.visible.map(idOf), ["a", "c"]);
  assert.equal(page.hidden, 3);
  assert.equal(page.nextStart, 3);
  assert.equal(page.fill, null, "tudo o que esta na pagina cabe inteiro");
});

test("pageSlice: nem um cartao inteiro cabe (pedido de 9 itens): a pagina mostra um, a porta anda", () => {
  // Limite 0 em toda pagina: cada pagina mostra UM cartao (que cede a lista)
  // e a porta leva ao seguinte; da ultima volta ao inicio. Nunca "0 de N" e
  // nunca uma porta que clica e fica no mesmo lugar.
  const seen = [];
  let offset = 0;
  for (let turn = 0; turn < ids.length; turn += 1) {
    const page = pageSlice(ids, idOf, offset, 0, new Set());
    assert.equal(page.visible.length, 1, `pagina ${turn}: um cartao na tela`);
    assert.equal(page.fill, page.visible[0], "o cartao da pagina e o que cede a lista");
    assert.ok(page.nextStart > page.start, "a porta sempre anda para frente");
    seen.push(idOf(page.visible[0]));
    offset = page.atEnd ? 0 : page.nextStart;
  }
  assert.deepEqual(seen, ["a", "b", "c", "d", "e"], "todo cartao aparece em alguma pagina");
  assert.equal(offset, 0, "da ultima pagina a porta volta ao inicio");

  // Coluna de um cartao so, grande: ele aparece e a porta nao existe.
  const single = pageSlice([{ id: "big" }], idOf, 0, 0, new Set());
  assert.deepEqual(single.visible.map(idOf), ["big"]);
  assert.equal(single.hidden, 0);
  assert.equal(single.atEnd, true);

  // Coluna vazia: nada a mostrar, nada a cortar.
  const empty = pageSlice([], idOf, 0, 0, new Set());
  assert.deepEqual(empty.visible, []);
  assert.equal(empty.fill, null);
});

test("pageSlice: o que acabou de chegar esta na pagina; protegido demais faz o ultimo ceder", () => {
  // Rajada numa coluna de uma vaga: a primeira chegada fica, a porta anuncia o resto.
  const burst = new Set(["a", "b", "c", "d", "e"]);
  const crowd = pageSlice(ids, idOf, 0, 0, arrivalKeep(ids, idOf, new Set(), burst), burst);
  assert.deepEqual(crowd.visible.map(idOf), ["a"]);
  assert.equal(crowd.hidden, 4);
  const page = pageSlice(ids, idOf, 0, 2, new Set(["e"]));
  assert.deepEqual(page.visible.map(idOf), ["a", "e"]);
  assert.equal(page.nextStart, 1, "a proxima pagina recomeca do primeiro que ficou de fora");
  assert.equal(page.fill, null);
  const crowded = pageSlice(ids, idOf, 0, 1, new Set(["c", "e"]));
  assert.deepEqual(crowded.visible.map(idOf), ["c", "e"]);
  assert.equal(crowded.fill?.id, "e", "mais protegidos que vagas: o ultimo e o que cede a lista");
});

test("ticketFitSignature: muda com o que muda a ALTURA, nao com o relogio", () => {
  const vm = {
    id: "t1",
    status: "IN_PREPARATION",
    priority: false,
    allergy: null,
    changedAfterSend: false,
    orderStations: [{}],
    ticket: { items: [{ orderItem: { status: "SENT", cancelledAt: null } }] },
    deadlineMs: 1,
  };
  const base = ticketFitSignature(vm);
  assert.equal(ticketFitSignature({ ...vm, deadlineMs: 999 }), base);
  assert.notEqual(ticketFitSignature({ ...vm, status: "READY" }), base);
  assert.notEqual(ticketFitSignature({ ...vm, allergy: "sem gluten" }), base);
  assert.notEqual(
    ticketFitSignature({
      ...vm,
      ticket: { items: [{ orderItem: { status: "READY", cancelledAt: null } }] },
    }),
    base,
  );
});
