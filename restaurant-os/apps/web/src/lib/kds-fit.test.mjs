import assert from "node:assert/strict";
import test from "node:test";
import {
  arrivalKeep,
  fitCount,
  fitExtents,
  guardedIds,
  nextShownId,
  pageSlice,
  selectVisible,
  ticketFitSignature,
  zeroOverflowStep,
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

// Verificacao 2 (12/09/2026): tres linhas na janela de desfazer e uma chegada
// numa FILA de tres vagas saiam TODAS da tela ("Fila 0 de 8"), porque a
// protecao que nao cabia caia inteira. Agora cai por prioridade.
test("guardedIds: a protecao vem na ordem de prioridade, so com quem esta na zona", () => {
  // desfazer (e, c) > selecionado (a) > chegada (d); "x" e de outra zona.
  const guard = new Set(["e", "c", "x", "a", "d"]);
  assert.deepEqual([...guardedIds(ids, idOf, guard)], ["e", "c", "a", "d"]);
  assert.deepEqual([...guardedIds(ids, idOf, guard, 2)], ["e", "c"], "com duas vagas: os dois na janela de desfazer");
  assert.deepEqual([...guardedIds(ids, idOf, guard, 3)], ["e", "c", "a"], "com tres: e o selecionado");
  assert.deepEqual([...guardedIds(ids, idOf, guard, 0)], []);
  assert.deepEqual([...guard], ["e", "c", "x", "a", "d"], "o conjunto da view nao muda");
});

test("selectVisible com teto: vagas a menos que protegidos guardam os mais importantes, nunca uma fatia vazia", () => {
  const guard = arrivalKeep(ids, idOf, new Set(["e", "c", "a"]), new Set(["d"]));
  assert.deepEqual([...guard], ["e", "c", "a", "d"], "a chegada e a ultima a proteger");
  // Sem teto, todos ficam: a view ainda pode pedir altura a outra zona.
  assert.deepEqual(selectVisible(ids, idOf, 1, guard, new Set(["d"])).map(idOf), ["a", "c", "d", "e"]);
  // Com teto, os de maior prioridade ficam, na ordem da fila.
  assert.deepEqual(selectVisible(ids, idOf, 3, guard, new Set(["d"]), true).map(idOf), ["a", "c", "e"]);
  assert.deepEqual(selectVisible(ids, idOf, 2, guard, new Set(["d"]), true).map(idOf), ["c", "e"]);
  assert.deepEqual(selectVisible(ids, idOf, 1, guard, new Set(["d"]), true).map(idOf), ["e"]);
  assert.deepEqual(selectVisible(ids, idOf, 0, guard, new Set(["d"]), true).map(idOf), [], "nem a porta coube: nada");
  // Toda vaga medida e usada: com pelo menos uma vaga, a fatia nunca e vazia
  // e nunca passa do que cabe.
  for (const keep of [new Set(), new Set(["e"]), guard, new Set(["x"])]) {
    for (let limit = 1; limit <= ids.length; limit += 1) {
      const shown = selectVisible(ids, idOf, limit, keep, new Set(), true);
      assert.equal(shown.length, limit, `limite ${limit} com ${[...keep]}: ${shown.map(idOf)}`);
    }
  }
});

test("pageSlice com teto: a coluna guarda os protegidos mais importantes e a pagina nunca fica vazia", () => {
  const guard = new Set(["e", "b"]);
  // Uma vaga, dois protegidos: o de maior prioridade fica, o outro vai para a porta.
  const one = pageSlice(ids, idOf, 0, 1, guard, new Set(), true);
  assert.deepEqual(one.visible.map(idOf), ["e"]);
  assert.equal(one.hidden, 4);
  assert.equal(one.nextStart, 0, "a porta comeca no primeiro omitido, nao o pula");
  // Nem um cartao inteiro: o protegido de maior prioridade e o cartao que cede a lista.
  const zero = pageSlice(ids, idOf, 0, 0, guard, new Set(), true);
  assert.deepEqual(zero.visible.map(idOf), ["e"]);
  assert.equal(zero.fill?.id, "e");
  // Duas vagas: os dois.
  assert.deepEqual(pageSlice(ids, idOf, 0, 2, guard, new Set(), true).visible.map(idOf), ["b", "e"]);
  // O protegido de uma pagina anterior nao toma a unica vaga da pagina: a porta anda.
  const later = pageSlice(ids, idOf, 3, 1, new Set(["a"]), new Set(), true);
  assert.deepEqual(later.visible.map(idOf), ["d"]);
  assert.equal(later.nextStart, 4);
  // Sem teto (ainda ha de onde tirar altura), nada muda.
  assert.deepEqual(pageSlice(ids, idOf, 3, 1, new Set(["a"])).visible.map(idOf), ["a", "d"]);
  // Nunca mais cartoes que vagas, nunca uma pagina vazia.
  for (let offset = 0; offset < ids.length; offset += 1) {
    for (let limit = 0; limit <= ids.length; limit += 1) {
      const page = pageSlice(ids, idOf, offset, limit, new Set(["e", "a", "c"]), new Set(["d"]), true);
      assert.ok(page.visible.length >= 1, `offset ${offset} limite ${limit}: pagina vazia`);
      assert.ok(page.visible.length <= Math.max(1, limit), `offset ${offset} limite ${limit}: ${page.visible.map(idOf)}`);
    }
  }
});

test("pageSlice: paginar depois de selecionar o ultimo ticket nunca pula os primeiros", () => {
  for (const limit of [0, 1, 2]) {
    for (const keep of [new Set(["e"]), new Set(["e", "c"])]) {
      let page = pageSlice(ids, idOf, 0, limit, keep, new Set(["e"]), true);
      const seen = new Set(page.visible.map(idOf));
      for (let turn = 0; !page.atEnd && turn < ids.length; turn += 1) {
        page = pageSlice(ids, idOf, page.nextStart, limit, keep, new Set(["e"]), true, true);
        for (const id of page.visible.map(idOf)) seen.add(id);
      }
      assert.equal(page.atEnd, true);
      assert.deepEqual([...seen].sort(), ids.map(idOf));
    }
  }
});

test("zeroOverflowStep: altura vem primeiro de quem nao protege nada, a protecao cai por ultimo", () => {
  const queue = { axis: "y", compact: false, compacted: false, guard: 2, capped: false };
  const next = (limit) => ({ name: "next", axis: "y", limit, held: 0, capped: false, helps: true });
  const pass = (limit, held, capped = false, helps = true) => ({ name: "pass", axis: "x", limit, held, capped, helps });
  // 1. A SEGUIR cede uma vaga.
  assert.deepEqual(zeroOverflowStep(queue, [next(2), pass(4, 0)]), { kind: "give", donor: "next" });
  // 2. Sem A SEGUIR, o trilho que nao guarda nenhum pedido tocado esvazia.
  assert.deepEqual(zeroOverflowStep(queue, [next(0), pass(4, 0)]), { kind: "empty", donor: "pass" });
  // 3. O trilho guarda um pedido na janela de desfazer: a FILA limita a propria
  //    protecao por prioridade antes de tirar o pedido tocado da tela.
  assert.deepEqual(zeroOverflowStep(queue, [next(0), pass(4, 1)]), { kind: "cap" });
  // 4. Ja limitada e ainda sem caber (nem a porta): so entao o trilho cede.
  assert.deepEqual(zeroOverflowStep({ ...queue, capped: true }, [next(0), pass(4, 1)]), { kind: "empty", donor: "pass" });
  // Trilho livre cuja altura nao poe mais uma linha protegida na tela (quiosque
  // 1280x640: a chegada nao caberia nem com o trilho vazio): a FILA limita a
  // protecao e o trilho fica; so se ainda assim nao couber o trilho cede.
  assert.deepEqual(zeroOverflowStep(queue, [next(0), pass(4, 0, false, false)]), { kind: "cap" });
  assert.deepEqual(zeroOverflowStep({ ...queue, capped: true }, [next(0), pass(4, 0, false, false)]), { kind: "empty", donor: "pass" });
  // Trilho ja vazio: nada mais a pedir.
  assert.equal(zeroOverflowStep({ ...queue, capped: true }, [next(0), pass(0, 1, true)]), null);
  // AGORA (sem protecao propria) com o trilho segurando o desfazer: uma linha antes de esvaziar o trilho.
  const now = { axis: "y", compact: true, compacted: false, guard: 0, capped: false };
  assert.deepEqual(zeroOverflowStep(now, [pass(4, 1)]), { kind: "compact" });
  assert.deepEqual(zeroOverflowStep({ ...now, compacted: true }, [pass(4, 1)]), { kind: "empty", donor: "pass" });
  // Trilho sem pedido tocado: esvazia antes de apertar o AGORA (a cozinha ve mais itens).
  assert.deepEqual(zeroOverflowStep(now, [pass(4, 0)]), { kind: "empty", donor: "pass" });
  // O trilho que so mostra o protegido (limite 0) ainda ocupa altura enquanto a protecao nao caiu.
  assert.deepEqual(zeroOverflowStep({ ...now, compacted: true }, [pass(0, 1)]), { kind: "empty", donor: "pass" });
  // AGORA sem nada a pedir e sem coluna que o hospede: o corte fica (null), como antes.
  assert.equal(zeroOverflowStep({ ...now, compacted: true }, [pass(0, 0, true)]), null);
});

test("zeroOverflowStep: o cartao que enche a coluna sem caber nem a casca faz a coluna limitar a protecao", () => {
  // Verificacao 4 (Fluxo 1366x768): chegada iniciada ao lado de um cartao na
  // janela de desfazer; a lista da chegada nao cabia nem com zero itens e o
  // cartao ficava um toco com "Marcar pronto" cortado pela propria borda.
  const fill = { axis: "y", compact: false, compacted: false, guard: 0, capped: false };
  const column = (guard, capped = false) => ({ name: "col:IN_PREPARATION", guard, capped });
  assert.deepEqual(zeroOverflowStep({ ...fill, host: column(2) }, []), { kind: "cap-host", host: "col:IN_PREPARATION" });
  // A coluna ja limitada (o mais importante nao cabe nem sozinho): nada mais a pedir.
  assert.equal(zeroOverflowStep({ ...fill, host: column(2, true) }, []), null);
  // Pedido grande sem protecao (o piso de um cartao por pagina): nao ha o que ceder.
  assert.equal(zeroOverflowStep({ ...fill, host: column(0) }, []), null);
  assert.equal(zeroOverflowStep({ ...fill, host: null }, []), null);
  // A coluna so e pedida por ultimo: um doador que ainda tem altura vem antes.
  const pass = { name: "pass", axis: "x", limit: 4, held: 0, capped: false, helps: true };
  assert.deepEqual(zeroOverflowStep({ ...fill, host: column(2) }, [pass]), { kind: "empty", donor: "pass" });
});

test("nextShownId: o 'n' pula o que nao cabe na tela, na ordem da fila, e nunca volta ao mesmo", () => {
  const ids = ["a", "b", "c", "d"];
  const onScreen = (visible) => (id) => visible.includes(id);
  // Verificacao 3: 'b' ficou atras da porta (o cartao na janela de desfazer
  // ocupa a coluna); a selecao anda para o proximo que esta na tela.
  assert.equal(nextShownId(ids, "b", onScreen(["a", "c", "d"])), "c");
  // Da volta pela fila.
  assert.equal(nextShownId(ids, "d", onScreen(["a", "b"])), "a");
  assert.equal(nextShownId(ids, "c", onScreen(["b"])), "b");
  // Sem selecao (ou selecao que saiu da lista): comeca do primeiro.
  assert.equal(nextShownId(ids, null, onScreen(["c"])), "c");
  assert.equal(nextShownId(ids, "zz", onScreen(["b", "c"])), "b");
  // O proprio escondido nunca e a resposta, e sem nada na tela nao ha selecao.
  assert.equal(nextShownId(ids, "b", onScreen(["b"])), null);
  assert.equal(nextShownId(ids, "b", onScreen([])), null);
  assert.equal(nextShownId([], null, onScreen(["a"])), null);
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
    ticketFitSignature({ ...vm, allergy: "sem gluten" }),
    ticketFitSignature({ ...vm, allergy: "sem gluten e sem leite; usar utensilios separados" }),
  );
  const instructions = (extra) => ({ ...vm, ticket: { items: [{ orderItem: { status: "SENT", ...extra } }] } });
  for (const extra of [
    { notes: "Sem sal; molho a parte; embalar separado" },
    { product: { name: "Prato com nome que ocupa varias linhas" } },
    { modifiers: [{ nameSnapshot: "Acrescentar molho separado" }] },
    { quantity: 100 },
  ]) {
    assert.notEqual(ticketFitSignature(instructions(extra)), base);
  }
  assert.notEqual(
    ticketFitSignature({
      ...vm,
      ticket: { items: [{ orderItem: { status: "READY", cancelledAt: null } }] },
    }),
    base,
  );
});
