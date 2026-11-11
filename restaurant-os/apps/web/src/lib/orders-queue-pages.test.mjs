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

const { GROUP_ORDER, QUEUE_TABS, groupsOfTab, paginateQueue, tabCount, tabOf } =
  await import("../components/orders/orders-queue.ts");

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

test("as abas so escolhem grupos e contam os totais, nunca a pagina", () => {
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
    { key: "concluidos", orders: rows("x", 2), total: 15 },
    { key: "decidir", orders: rows("d", 1), total: 3 },
    { key: "prontos", orders: rows("p", 2), total: 41 },
  ];
  assert.equal(tabCount(groups, "agora"), 44, "o total do servidor, nao as 3 linhas");
  assert.equal(tabCount(groups, "agendados"), 0);
  assert.equal(tabCount(groups, "concluidos"), 15);
  assert.deepEqual(
    groupsOfTab(groups, "agora").map((group) => group.key),
    ["decidir", "prontos"],
    "na ordem fixa de leitura",
  );
});
