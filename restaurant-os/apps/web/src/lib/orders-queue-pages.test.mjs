import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A FILA PAGINA E NAO ROLA: a aritmetica, avaliada de verdade.
 *
 * A coluna da fila mostra so as linhas que cabem inteiras; o resto vai para a
 * pagina seguinte. O que este arquivo prova: nenhuma linha carregada some,
 * nenhuma aparece duas vezes, toda pagina tem ao menos uma linha e o rotulo
 * do grupo e pago de novo quando o grupo continua na pagina seguinte.
 */
registerTsxHooks();

const {
  GROUP_ORDER,
  QUEUE_TABS,
  exactQueueCounts,
  groupsOfTab,
  isViewUnsupported,
  paginateQueue,
  queueGroupsOf,
  searchQueueCount,
  tabOf,
  viewOfTab,
  viewQueueCounts,
  withQueueView,
} = await import("../components/orders/orders-queue.ts");

const rows = (prefix, count) =>
  Array.from({ length: count }, (_, index) => ({ id: `${prefix}${index + 1}` }));

const flat = (pages) => pages.flat();

test("toda linha carregada cai em exatamente uma pagina", () => {
  const groups = [
    { key: "decidir", orders: rows("d", 3) },
    { key: "prontos", orders: rows("p", 4) },
    { key: "producao", orders: rows("c", 6) },
  ];
  const pages = paginateQueue({
    groups,
    rowHeight: () => 64,
    headHeight: 30,
    available: 300,
  });
  const ids = groups.flatMap((group) => group.orders.map((order) => order.id));
  assert.deepEqual(flat(pages), ids, "mesma ordem, nenhuma perdida");
  assert.equal(new Set(flat(pages)).size, ids.length, "nenhuma repetida");
  assert.ok(pages.length > 1, "13 linhas de 64 px nao cabem em 300 px");
  for (const page of pages) assert.ok(page.length >= 1);
});

test("a pagina nunca passa da altura quando as linhas cabem", () => {
  const groups = [
    { key: "decidir", orders: rows("d", 2) },
    { key: "producao", orders: rows("c", 5) },
  ];
  const head = 30;
  const row = 64;
  const available = 260;
  const pages = paginateQueue({
    groups,
    rowHeight: () => row,
    headHeight: head,
    available,
  });
  const groupOf = (id) => (id.startsWith("d") ? "decidir" : "producao");
  for (const page of pages) {
    const heads = new Set(page.map(groupOf)).size;
    assert.ok(heads * head + page.length * row <= available, page.join(","));
  }
  // O rotulo e repetido: a pagina 2 comeca no meio de "Na cozinha" e paga o
  // rotulo dele de novo (2 linhas + rotulo nao cabem com a terceira).
  assert.deepEqual(pages[0], ["d1", "d2", "c1"]);
  assert.deepEqual(pages[1], ["c2", "c3", "c4"]);
  assert.deepEqual(pages[2], ["c5"]);
});

test("uma linha maior que a coluna ainda ganha pagina propria", () => {
  const pages = paginateQueue({
    groups: [{ key: "decidir", orders: rows("d", 2) }],
    rowHeight: () => 500,
    headHeight: 30,
    available: 200,
  });
  assert.deepEqual(pages, [["d1"], ["d2"]]);
});

test("sem medida (teste sem layout, aba escondida) e uma pagina so", () => {
  const groups = [{ key: "decidir", orders: rows("d", 40) }];
  for (const available of [0, -1, Number.NaN]) {
    const pages = paginateQueue({
      groups,
      rowHeight: () => 64,
      headHeight: 30,
      available,
    });
    assert.equal(pages.length, 1);
    assert.equal(pages[0].length, 40);
  }
  assert.deepEqual(
    paginateQueue({ groups: [], rowHeight: () => 1, headHeight: 1, available: 100 }),
    [[]],
  );
});

test("as abas so escolhem grupos; com busca, todos os grupos na ordem fixa", () => {
  assert.deepEqual(QUEUE_TABS.agora, ["decidir", "prontos", "producao", "rota"]);
  assert.equal(tabOf("rota"), "agora");
  assert.equal(tabOf("agendados"), "agendados");
  assert.equal(tabOf("concluidos"), "concluidos");
  // Cada grupo pertence a uma aba so.
  for (const key of GROUP_ORDER) {
    const tabs = Object.entries(QUEUE_TABS).filter(([, keys]) => keys.includes(key));
    assert.equal(tabs.length, 1, key);
  }
  const groups = [
    { key: "concluidos", orders: rows("x", 2) },
    { key: "decidir", orders: rows("d", 1) },
    { key: "prontos", orders: rows("p", 2) },
  ];
  assert.deepEqual(
    groupsOfTab(groups, "agora").map((group) => group.key),
    ["decidir", "prontos"],
    "na ordem fixa de leitura",
  );
  assert.deepEqual(
    queueGroupsOf(groups, "concluidos", true).map((group) => group.key),
    ["decidir", "prontos", "concluidos"],
    "a busca ignora a aba",
  );
});

/*
 * O NUMERO DA ABA, PELO CAMINHO REAL. A prova antiga somava um `total` de
 * grupo que a producao nunca entrega (os grupos fora de "Precisa de voce"
 * contam so a pagina): ela afirmava "o total do servidor" sobre um numero que
 * era o tamanho da pagina. Aqui entram as mesmas fontes que a Central passa:
 * os grupos, os pedidos em maos, o resumo do recorte e se a lista veio inteira.
 */
const pedido = (id, status) => ({ id, status });

test("o numero da aba vem do resumo ou da lista inteira, nunca de uma pagina parcial", () => {
  const groups = [
    { key: "producao", orders: [pedido("a1", "IN_PREPARATION")] },
    { key: "concluidos", orders: Array.from({ length: 29 }, (_, i) => pedido(`c${i}`, "DELIVERED")) },
  ];
  const loaded = groups.flatMap((group) => group.orders);
  // Resumo do recorte: 1 ativo (em maos) e 30 concluidos (29 na pagina).
  assert.deepEqual(
    exactQueueCounts({
      groups,
      loaded,
      summary: { byStatus: { IN_PREPARATION: 1, DELIVERED: 28, CANCELLED: 2 } },
      wholeLoaded: false,
    }),
    { agora: 1, agendados: 0, concluidos: 30 },
  );
  // 40 ativos no resumo, 1 em maos: Agora e Agendados nao tem numero.
  assert.deepEqual(
    exactQueueCounts({
      groups,
      loaded,
      summary: { byStatus: { IN_PREPARATION: 40, DELIVERED: 30 } },
      wholeLoaded: false,
    }),
    { agora: null, agendados: null, concluidos: 30 },
  );
  // Sem resumo que descreva o recorte (busca, mesa, atalho) e sem a lista inteira: nada.
  assert.deepEqual(
    exactQueueCounts({ groups, loaded, summary: null, wholeLoaded: false }),
    { agora: null, agendados: null, concluidos: null },
  );
  // A lista inteira em maos: conta no cliente, aba por aba.
  const whole = exactQueueCounts({ groups, loaded, summary: null, wholeLoaded: true });
  assert.deepEqual(whole, { agora: 1, agendados: 0, concluidos: 29 });
  assert.equal(searchQueueCount(whole), 30);
  assert.equal(searchQueueCount({ agora: 1, agendados: null, concluidos: 29 }), null);
});

test("com o recorte do servidor, o numero e o total de cada recorte; Agora e Agendados so com todo o open em maos", () => {
  assert.equal(viewOfTab("agora"), "open");
  assert.equal(viewOfTab("agendados"), "open");
  assert.equal(viewOfTab("concluidos"), "done");
  const agendado = pedido("ag1", "SENT");
  const groups = [
    { key: "decidir", orders: [pedido("d1", "CANCELLED")] },
    { key: "producao", orders: [pedido("a1", "IN_PREPARATION"), pedido("a2", "SENT")] },
    { key: "agendados", orders: [agendado] },
    // Um encerrado em maos (de outra fonte) nao conta como aberto.
    { key: "concluidos", orders: [pedido("c1", "DELIVERED")] },
  ];
  // Todo o open em maos (4 de 4): cada aba conta nos grupos; Concluidos e o total de done.
  assert.deepEqual(
    viewQueueCounts({ groups, openTotal: 4, doneTotal: 57, openWholeLoaded: false, screenOnly: false }),
    { agora: 3, agendados: 1, concluidos: 57 },
  );
  // O servidor tem 5 abertos e a tela 4 (o encerrado em maos nao completa a conta).
  assert.deepEqual(
    viewQueueCounts({ groups, openTotal: 5, doneTotal: 57, openWholeLoaded: false, screenOnly: false }),
    { agora: null, agendados: null, concluidos: 57 },
  );
  // O servidor tem 9 abertos e a tela 4: Agora e Agendados sem numero.
  assert.deepEqual(
    viewQueueCounts({ groups, openTotal: 9, doneTotal: 57, openWholeLoaded: false, screenOnly: false }),
    { agora: null, agendados: null, concluidos: 57 },
  );
  // A lista de open inteira na pagina 1 vale sozinha.
  assert.deepEqual(
    viewQueueCounts({ groups, openTotal: null, doneTotal: null, openWholeLoaded: true, screenOnly: false }),
    { agora: 3, agendados: 1, concluidos: null },
  );
  // Atalho de tela: o total do servidor nao descreve a tela.
  assert.deepEqual(
    viewQueueCounts({ groups, openTotal: 4, doneTotal: 57, openWholeLoaded: false, screenOnly: true }),
    { agora: null, agendados: null, concluidos: null },
  );
  // A marca do recorte viaja com a resposta, e a ausencia vira null.
  const page = { data: [], total: 3 };
  assert.deepEqual(withQueueView(page, "done"), { data: [], total: 3, queueView: "done" });
  assert.equal(withQueueView(page, undefined).queueView, null);
  assert.ok(!("queueView" in page), "a marca alterou a resposta original");
});

test("so o 400 do parametro desconhecido e 'API antiga'; outro 400, outro status ou erro de rede, nao", () => {
  const erro = (status, payload) => Object.assign(new Error("x"), { status, payload });
  // O corpo do ValidationPipe da API sem `view` (forbidNonWhitelisted).
  assert.equal(
    isViewUnsupported(erro(400, { statusCode: 400, message: ["property view should not exist"], error: "Bad Request" })),
    true,
  );
  // Junto de outro parametro recusado, ainda e a API antiga.
  assert.equal(
    isViewUnsupported(erro(400, { message: ["property foo should not exist", "property view should not exist"] })),
    true,
  );
  assert.equal(isViewUnsupported(erro(400, { message: "property view should not exist" })), true);
  // Os 400 do servidor NOVO tem outra causa.
  assert.equal(isViewUnsupported(erro(400, { code: "ORDER_VIEW_REQUIRES_FROM", message: "O recorte view exige o inicio do periodo (from)." })), false);
  assert.equal(isViewUnsupported(erro(400, { code: "ORDER_CURSOR_VIEW_UNSUPPORTED", message: "x" })), false);
  assert.equal(isViewUnsupported(erro(400, { message: ["view must be one of the following values: open, done"] })), false);
  // Outro parametro desconhecido nao e o `view`.
  assert.equal(isViewUnsupported(erro(400, { message: ["property foo should not exist"] })), false);
  // A mesma frase com outro status, sem corpo, ou nada de erro.
  assert.equal(isViewUnsupported(erro(500, { message: ["property view should not exist"] })), false);
  assert.equal(isViewUnsupported(erro(400, null)), false);
  assert.equal(isViewUnsupported(new Error("property view should not exist")), false);
  assert.equal(isViewUnsupported(null), false);
});

