import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O REAJUSTE E O LOTE DO CARDAPIO NOVO (onda 3), contas puras:
 * - `newPrice` bate com o `newPrice` do prototipo aprovado (copiado aqui como
 *   referencia) numa grade de precos e regras, e com casos escritos a mao;
 * - produto com preco que vem do sabor fica fora do reajuste;
 * - o lote separa quem esta fora do cardapio, corta de 100 em 100, guarda so
 *   quem muda e sabe o contrario de cada acao.
 */
registerTsxHooks();

// O valor do reajuste e lido pelo leitor de dinheiro da casa: precisa da regionalizacao.
const formatting = await import("../ui/formatters.ts");
formatting.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
const { averageChange, newPrice, splitReajuste, zeroedRows } = await import("../features/cardapio/model/reajuste.ts");
const { bulkInverse, bulkItems, chunk, isAtomicUndo, runPool, splitForBulk } = await import(
  "../features/cardapio/model/lote.ts"
);

/** O `newPrice` do prototipo (src.html), com o estado R passado por parametro. */
function prototypeNewPrice(o, R) {
  const v = parseFloat(R.val.replace(",", ".")) || 0;
  let n = R.mode === "pct" ? o * (1 + (R.sign === "+" ? v : -v) / 100) : o + (R.sign === "+" ? v : -v) * 100;
  n = Math.max(0, Math.round(n));
  if (R.round) n = Math.max(90, Math.round(n / 100) * 100 - 10);
  return n;
}

/*
 * A paridade com o prototipo deixou de valer em DOIS pontos, de proposito
 * (revisao de 19/11):
 * - o ",90" (o prototipo arredondava para o ,90 mais perto, e um aumento de 1%
 *   em R$ 20,00 dava R$ 19,90): a grade compara so `round: false`;
 * - a leitura do valor (o prototipo usava `parseFloat`, e "1.000" virava 1;
 *   "3.25" e "-5" nao se leem no leitor da casa): a grade fica nos textos que
 *   os dois leem igual.
 */
test("newPrice sem ,90 e identico ao do prototipo nos textos que os dois leem igual", () => {
  let compared = 0;
  for (const old of [0, 1, 90, 99, 450, 999, 1000, 2590, 4990, 5490, 12345, 99990]) {
    for (const val of ["10", "7,5", "0", "", "abc", "100", "150"]) {
      for (const sign of ["+", "-"]) {
        for (const mode of ["pct", "abs"]) {
          const expected = prototypeNewPrice(old, { val, sign, mode, round: false });
          assert.equal(newPrice(old, { value: val, sign, mode, round: false }), expected, `${old} ${sign}${val}${mode}`);
          compared += 1;
        }
      }
    }
  }
  assert.equal(compared, 12 * 7 * 2 * 2);
});

test("newPrice: casos escritos a mao", () => {
  const rule = (value, sign = "+", mode = "pct", round = false) => ({ value, sign, mode, round });
  assert.equal(newPrice(4990, rule("10")), 5489);
  assert.equal(newPrice(4990, rule("10", "+", "pct", true)), 5490);
  assert.equal(newPrice(4990, rule("5", "+", "abs")), 5490);
  assert.equal(newPrice(4990, rule("60", "-", "abs")), 0, "nunca negativo");
  assert.equal(newPrice(3333, rule("7,5")), 3583, "virgula como decimal e arredonda o centavo");
});

test("terminar em ,90 respeita o sentido: subir nunca fica abaixo do preco de antes, baixar nunca acima", () => {
  const rule = (value, sign, mode = "pct") => ({ value, sign, mode, round: true });
  // Os casos da revisao: o prototipo dava 19,90 num aumento e 19,90 numa reducao de R$ 20,00.
  assert.equal(newPrice(2000, rule("1", "+")), 2090, "subir 1%: 20,20 vai ao ,90 de cima");
  assert.equal(newPrice(2000, rule("1", "-")), 1890, "baixar 1%: 19,80 vai ao ,90 de baixo");
  assert.equal(newPrice(1990, rule("0", "+")), 1990, "ja termina em ,90: fica");
  assert.equal(newPrice(1990, rule("0", "-")), 1990);
  assert.equal(newPrice(50, rule("10", "-")), 0, "baixar R$ 0,50 com ,90 nao sobe para 0,90: zera (e o dialogo trava)");
  for (const old of [90, 450, 999, 1000, 2000, 2590, 4990, 12345]) {
    for (const val of ["0", "1", "5", "10", "33"]) {
      for (const mode of ["pct", "abs"]) {
        const up = newPrice(old, rule(val, "+", mode));
        const down = newPrice(old, rule(val, "-", mode));
        assert.ok(up >= old, `subir ${val}${mode} de ${old} deu ${up}`);
        assert.equal(up % 100, 90);
        assert.ok(down <= old, `baixar ${val}${mode} de ${old} deu ${down}`);
        assert.ok(down === 0 || down % 100 === 90);
      }
    }
  }
});

test("o valor do reajuste e lido pelo leitor de dinheiro da casa: 1.000 e mil", () => {
  const rule = (value, mode = "abs") => ({ value, sign: "+", mode, round: false });
  assert.equal(newPrice(1000, rule("1.000")), 1000 + 100000, "R$ 1.000 a mais, nao R$ 1");
  assert.equal(newPrice(1000, rule("1.000,50")), 1000 + 100050);
  assert.equal(newPrice(1000, rule("1.000", "pct")), 11000, "1.000% = 11 vezes");
  assert.equal(newPrice(1000, rule("1e3")), 1000, "texto que nao se le nao muda nada");
  assert.equal(newPrice(1000, rule("3.25")), 1000, "milhar ambiguo nao se le");
});

test("nenhum preco sai <= 0: zeroedRows aponta quem zeraria", () => {
  const rule = { value: "100", sign: "-", mode: "pct", round: false };
  const rows = [1000, 450].map((old) => ({ old, next: newPrice(old, rule) }));
  assert.deepEqual(rows.map((row) => row.next), [0, 0]);
  assert.equal(zeroedRows(rows).length, 2);
  assert.equal(zeroedRows([{ next: 1 }, { next: 0 }, { next: -5 }]).length, 2);
});

test("reajuste deixa de fora quem tem preco do sabor; a media vem dos totais", () => {
  const { items, skipped } = splitReajuste([
    { id: "a", priceCents: 1000 },
    { id: "b", priceCents: 0 },
    { id: "c", priceCents: 500 },
  ]);
  assert.deepEqual(items.map((item) => item.id), ["a", "c"]);
  assert.deepEqual(skipped.map((item) => item.id), ["b"]);
  assert.equal(averageChange([{ old: 1000, next: 1100 }, { old: 1000, next: 1000 }]).toFixed(2), "5.00");
  assert.equal(averageChange([]), 0);
});

const product = (id, extra = {}) => ({
  id,
  name: `P${id}`,
  isActive: true,
  isAvailable: true,
  priceCents: 1000,
  categoryId: "c1",
  kitchenStationId: null,
  ...extra,
});

test("lote: fora do cardapio sai antes; 100 por vez; so entra quem muda", () => {
  const list = [product("1"), product("2", { isAvailable: false }), product("3", { isActive: false, isAvailable: false })];
  const { targets, skipped } = splitForBulk(list);
  assert.deepEqual(targets.map((item) => item.id), ["1", "2"]);
  assert.deepEqual(skipped.map((item) => item.id), ["3"]);
  assert.deepEqual(
    bulkItems(targets, "resume").map((item) => [item.productId, item.before, item.after]),
    [["2", { isActive: true, isAvailable: false }, { isActive: true, isAvailable: true }]],
    "quem ja vende nao entra",
  );
  assert.deepEqual(chunk(Array.from({ length: 205 }, (_, index) => index)).map((part) => part.length), [100, 100, 5]);
  assert.deepEqual(
    bulkItems([product("1"), product("4", { kitchenStationId: "s2" })], "station", () => "s2").map((item) => [
      item.productId,
      item.before,
      item.after,
    ]),
    [["1", { kitchenStationId: null }, { kitchenStationId: "s2" }]],
  );
});

test("lote: o contrario de cada acao", () => {
  const pause = { action: "pause", items: [{ productId: "1", productName: "P1", before: { isActive: true, isAvailable: true }, after: { isActive: true, isAvailable: false } }] };
  assert.deepEqual(bulkInverse(pause), { mode: "atomic", action: "resume", ids: ["1"] });
  assert.deepEqual(bulkInverse({ ...pause, action: "resume" }), { mode: "atomic", action: "pause", ids: ["1"] });
  assert.equal(isAtomicUndo("pause"), true);
  assert.equal(isAtomicUndo("price"), false);
  const off = { action: "deactivate", items: [{ productId: "2", productName: "P2", before: { isActive: true, isAvailable: false }, after: { isActive: false, isAvailable: false } }] };
  assert.deepEqual(bulkInverse(off).calls.map((call) => call.body), [{ isActive: true, isAvailable: false }]);
  const price = { action: "price", items: [{ productId: "3", productName: "P3", before: { priceCents: 1000 }, after: { priceCents: 1100 } }] };
  assert.deepEqual(bulkInverse(price).calls.map((call) => call.body), [{ priceCents: 1000 }]);
  const category = { action: "category", items: [{ productId: "4", productName: "P4", before: { categoryId: null }, after: { categoryId: "c9" } }] };
  assert.deepEqual(bulkInverse(category).calls.map((call) => call.body), [{ categoryId: null }]);
});

test("runPool: no maximo 4 ao mesmo tempo, resultado na ordem, falha nao derruba o resto", async () => {
  let live = 0;
  let peak = 0;
  const results = await runPool([1, 2, 3, 4, 5, 6, 7, 8, 9], 4, async (value) => {
    live += 1;
    peak = Math.max(peak, live);
    await new Promise((done) => setTimeout(done, 2));
    live -= 1;
    if (value === 5) throw new Error("cinco");
    return value * 10;
  });
  assert.equal(peak, 4);
  assert.deepEqual(
    results.map((result) => (result.status === "fulfilled" ? result.value : result.reason.message)),
    [10, 20, 30, 40, "cinco", 60, 70, 80, 90],
  );
});
