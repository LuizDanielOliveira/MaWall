// O CARDAPIO COMO QUADRO (prototipo v4 aprovado em 11/11/2026): o que e do cardapio por cima do encaixe
// (`model/catalog-board.ts`), sem navegador. O encaixe em si tem os testes dele
// (novo-pedido-quadro-encaixe.test.mjs); aqui: o "Tudo" (inteiro, parcial, marca de uma categoria so),
// a busca com UM encaixe, o preco "de R$ X", o destacado que pula o pausado e as setas pelo vizinho.
//
// A regua de fidelidade: quadro/medidas-cardapio.json foi medido NO PROTOTIPO (fonte real, Chromium) nas
// 9 telas x 4 marcas. As larguras daqui sao as de quadro/metricas-hanken.json (por caractere, sem kerning):
// onde a diferenca de regua muda o resultado, o caso esta declarado em APROXIMADOS, e o proprio encaixe
// do prototipo (7-a2-encaixe.js) da o mesmo que o porte com estas larguras (conferido em 11/11).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadComponent } from "./test-support/component-harness.mjs";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "test-support", "quadro");
const read = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8"));
const MET = read("metricas-hanken.json");
const MENUS = read("cardapios.json");
const MEDIDAS = read("medidas-cardapio.json").casos;

const C = loadComponent("features/novo-pedido/model/catalog-board.ts");
const E = loadComponent("features/novo-pedido/model/board-layout.ts");
const R = loadComponent("features/novo-pedido/ui/rove-nearest.ts");

const width = (t, wt, px) => Array.from(String(t)).reduce((n, ch) => n + ((MET.pesos[wt] || MET.pesos[700])[ch] ?? 0.56), 0) * px;
/** O `measureFor(cents)` do prototipo: com centavos, todo preco leva a largura de ",00". */
const medida = (cents) => ({
  nome: (w, fs) => width(w, 700, fs),
  espaco: (fs) => width(" ", 700, fs),
  preco: (t, pf) => {
    const m = /^(.*?)(,\d\d)?$/.exec(String(t));
    return width(m[1].replace(/\d/g, "0"), 700, pf) + (cents ? width(",00", 700, pf) : 0);
  },
  pausado: () => Math.max(width("Pausado", 750, 13), width("Outra marca", 750, 13)),
});

// O "de R$ X" das pizzas e calzones da Caserita (o menor preco pelo detalhe; fotos v4).
const DE = { c2p1: 4700, c2p2: 3200, c3p1: 5800, c3p2: 6900, c4p1: 5200, c4p2: 4300, c5p1: 4800, c5p2: 5300 };
const TODAS = MENUS.todas;
const catDe = (id) => TODAS.cats.find((c) => c.items.includes(id));
/** O cardapio de uma marca como o quadro recebe: itens, blocos e os produtos na mesma ordem. */
function cardapio(marca) {
  const cats =
    marca === "todas"
      ? TODAS.cats
      : marca === "vicia"
        ? TODAS.cats.filter((c) => c.name === "Sabor que vicia")
        : TODAS.cats.filter((c) => c.name !== "Sabor que vicia");
  const ids = cats.flatMap((c) => c.items);
  const prods = ids.map((id) => TODAS.products.find((p) => p.id === id));
  // O padrao do prototipo nao tem pausado (como o servidor): o Kuat do fixture vende aqui.
  const itens = prods.map((p) => ({ nome: E.glue(p.name), preco: E.shortPrice(p.price || DE[p.id]).replace(/^/, p.price ? "" : "de "), pausado: false }));
  const idx = new Map(ids.map((id, i) => [id, i]));
  return { prods, itens, blocos: cats.map((c) => ({ cab: c.name, id: c.id, itens: c.items.map((id) => idx.get(id)) })) };
}
const fold = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
/** A busca do real (`visibleEntries`): nome + categoria; os da marca primeiro, os de outra marca no fim, sem preco. */
function busca(marca, q) {
  const M = cardapio(marca);
  const T = cardapio("todas");
  const mine = new Set(M.prods.map((p) => p.id));
  const hit = (p) => fold(`${p.name} ${catDe(p.id)?.name ?? ""}`).includes(fold(q));
  const all = T.prods.map((p, i) => ({ p, it: T.itens[i] })).filter(({ p }) => hit(p));
  return [
    ...all.filter(({ p }) => mine.has(p.id)).map(({ it }) => it),
    ...all.filter(({ p }) => !mine.has(p.id)).map(({ it }) => ({ ...it, preco: "", pausado: true })),
  ];
}
const tela = (caso) => caso.tela.split("x").map(Number);
/** O "Tudo" do caso como a tela calcula (marca de uma categoria so tambem abre em "Tudo"). */
function tudoDo(caso) {
  const [w, h] = tela(caso);
  const M = cardapio(caso.marca);
  const cfg = C.catalogConfig(w, h);
  const lay = C.tudoLayout(M.itens, M.blocos, caso.box, cfg, medida(C.withCents(M.itens)));
  return { M, cfg, lay };
}
const fitDe = (lay) => `${lay.fs}px · ${lay.cols} col · ${lay.rows} lin · linha ${lay.rowH}`;
const nomesDe = (lay, M) =>
  lay.colunas.map((col) => col.map((x) => (typeof x === "number" ? M.prods[x].name : x.rec ? `[rec] ${x.cab}` : `[cab] ${x.cab}${x.cont ? " (cont.)" : ""}`)));

// Onde a regua por caractere difere da fonte real o bastante para mudar a grade (declarado, nao escondido).
const APROXIMADOS = {
  tudo: new Set(["1920x961 todas", "1920x1080 todas"]), // mesma letra e colunas; 14/15 linhas de 61/60 px contra 12 de 64/71
  busca: new Set(["1280x720 caserita", "1280x720 dom", "1280x720 todas", "1920x961 todas"]), // 1 coluna contra 2 a 1280; "Mais 3" a 1920
};

test("o piso de letra e o da JANELA: 15 so em 1280x720 e 1366x649, 16 no resto do 1366, 17 de 1440 para cima", () => {
  assert.equal(C.catalogFloor(1280, 720), 15);
  assert.equal(C.catalogFloor(1366, 649), 15);
  assert.equal(C.catalogFloor(1366, 700), 16);
  assert.equal(C.catalogFloor(1366, 768), 16);
  assert.equal(C.catalogFloor(1512, 867), 17);
  assert.equal(C.catalogFloor(1920, 1080), 17);
  assert.equal(C.catalogConfig(1366, 768).fsMin, 16);
  assert.equal(C.catalogConfig(1366, 768).fsMax, 24, "o teto do cardapio e 24");
});

test("Tudo nas 9 telas x 4 marcas: a mesma letra, colunas, linhas e o mesmo conteudo de cada coluna do prototipo", () => {
  assert.equal(MEDIDAS.length, 36);
  let exatos = 0;
  for (const caso of MEDIDAS) {
    const { M, lay } = tudoDo(caso);
    const nome = `${caso.tela} ${caso.marca}`;
    assert.ok(lay, `${nome}: o Tudo nao coube`);
    assert.ok(caso.fit.endsWith("blocos"), `${nome}: o prototipo abriu em blocos`);
    if (APROXIMADOS.tudo.has(nome)) {
      assert.ok(caso.fit.startsWith(`${lay.fs}px · ${lay.cols} col`), `${nome}: letra/colunas ${fitDe(lay)} x ${caso.fit}`);
      continue;
    }
    assert.ok(caso.fit.startsWith(fitDe(lay)), `${nome}: ${fitDe(lay)} x prototipo ${caso.fit}`);
    assert.deepEqual(nomesDe(lay, M), caso.cols, `${nome}: as colunas`);
    exatos += 1;
  }
  assert.equal(exatos, 34);
});

test("Sabor que Vicia (uma categoria so) abre em Tudo: um bloco com o cabecalho dela, continuado nas colunas", () => {
  const caso = MEDIDAS.find((c) => c.tela === "1366x768" && c.marca === "vicia");
  const { M, lay } = tudoDo(caso);
  assert.equal(lay.fs, 23);
  assert.equal(lay.cols, 3);
  const heads = nomesDe(lay, M).map((col) => col[0]);
  assert.deepEqual(heads, ["[cab] Sabor que vicia", "[cab] Sabor que vicia (cont.)", "[cab] Sabor que vicia (cont.)"]);
});

test("Tudo parcial: Todas as marcas a 1366x768 abre com 13 produtos e a maior (Sabor que vicia, 24) recolhida", () => {
  const caso = MEDIDAS.find((c) => c.tela === "1366x768" && c.marca === "todas");
  const { M, lay } = tudoDo(caso);
  const cells = lay.colunas.flat();
  assert.equal(cells.filter((x) => typeof x === "number").length, 13);
  const rec = cells.filter((x) => typeof x === "object" && x.rec);
  assert.deepEqual(rec.map((x) => [x.cab, x.n, x.id]), [["Sabor que vicia", 24, "c7"]]);
  assert.deepEqual(lay.recolhidas, ["Sabor que vicia"]);
  // O prototipo mostra a linha recolhida no fim da 2a coluna.
  assert.equal(nomesDe(lay, M)[1].at(-1), "[rec] Sabor que vicia");
});

test("tudoBlocks: cada categoria na ordem dos chips com os indices dos seus produtos; categoria vazia nao vira bloco", () => {
  const entry = (id, cat) => ({ product: { id, name: id, category: cat ? { id: cat, name: cat } : null, categoryId: cat }, unavailable: null, hasChoices: false, otherBrand: false });
  const list = [entry("a", "x"), entry("b", "y"), entry("c", "x"), entry("d", null)];
  const chips = [{ id: "y", name: "Y" }, { id: "x", name: "X" }, { id: "z", name: "Z" }, { id: "__none", name: "" }];
  assert.deepEqual(C.tudoBlocks(list, chips, "Sem categoria"), [
    { cab: "Y", id: "y", itens: [1] },
    { cab: "X", id: "x", itens: [0, 2] },
    { cab: "Sem categoria", id: "__none", itens: [3] },
  ]);
});

test("sem Tudo que caiba: abre na 1a categoria com mais de um produto, nunca numa de 1 por falta de espaco", () => {
  const chips = [{ id: "promo", count: 1 }, { id: "pizzas", count: 2 }, { id: "bebidas", count: 4 }];
  assert.equal(C.fallbackCategory(chips), "pizzas");
  assert.equal(C.fallbackCategory([{ id: "so", count: 1 }]), "so", "so ha categorias de 1: a 1a");
  assert.equal(C.fallbackCategory([]), null);
});

test("busca tecla a tecla nas 9 telas x 4 marcas: a letra do Tudo em toda tecla, colunas e 'Mais N' do prototipo", () => {
  let exatos = 0;
  for (const caso of MEDIDAS) {
    const [w, h] = tela(caso);
    const { M, cfg, lay } = tudoDo(caso);
    const frame = C.searchFrame(M.itens, caso.box, cfg, medida(true), lay, lay);
    const nome = `${caso.tela} ${caso.marca}`;
    assert.equal(frame.fs, lay.fs, `${nome}: a busca mudou a letra da visao`);
    assert.ok(frame.cols <= lay.cols, `${nome}: a busca ganhou colunas`);
    for (const [q, medido] of Object.entries(caso.busca)) {
      const achados = busca(caso.marca, q);
      const sl = C.searchLayout(achados, caso.box, frame, cfg, medida(true));
      assert.equal(sl.fs, frame.fs, `${nome} "${q}": a letra mudou ao digitar`);
      assert.equal(sl.cols, frame.cols, `${nome} "${q}": as colunas mudaram ao digitar`);
      // O encaixe da busca garante 2 linhas aos produtos DA MARCA; o de outra marca (no fim, sem preco) pode
      // ganhar reticencias, como no prototipo ("1512x867 vicia p: 2 com reticencias", medido).
      for (const i of sl.reticencias) assert.ok(achados[i].pausado && !achados[i].preco, `${nome} "${q}": reticencias num produto da marca`);
      assert.equal(sl.colunas.flat().length + sl.mais, achados.length, `${nome} "${q}": todo achado na tela ou no Mais N`);
      if (APROXIMADOS.busca.has(nome)) continue;
      assert.ok(medido.fit.startsWith(`${sl.fs}px · ${sl.cols} col`), `${nome} "${q}": ${sl.fs}px ${sl.cols} col x ${medido.fit}`);
      assert.equal(sl.mais ? `Mais ${sl.mais} com “${q}” — continue digitando.` : null, medido.mais, `${nome} "${q}"`);
      exatos += 1;
    }
    void w;
    void h;
  }
  assert.equal(exatos, 32 * 7);
});

test("busca: a letra e as colunas ficam paradas em 'e..esfiha', 'p..pizza', 'c..coca', 'c..calz' (Caserita e Todas)", () => {
  for (const caso of MEDIDAS.filter((c) => c.marca === "caserita" || c.marca === "todas")) {
    const { M, cfg, lay } = tudoDo(caso);
    const frame = C.searchFrame(M.itens, caso.box, cfg, medida(true), lay, lay);
    for (const palavra of ["esfiha", "pizza", "coca", "calz"]) {
      for (let n = 1; n <= palavra.length; n += 1) {
        const sl = C.searchLayout(busca(caso.marca, palavra.slice(0, n)), caso.box, frame, cfg, medida(true));
        assert.equal(`${sl.fs}/${sl.cols}`, `${lay.fs}/${frame.cols}`, `${caso.tela} ${caso.marca} "${palavra.slice(0, n)}"`);
        assert.deepEqual(sl.reticencias, [], `${caso.tela} ${caso.marca} "${palavra.slice(0, n)}": reticencias`);
      }
    }
  }
});

test("busca a partir de uma categoria aberta: a letra dela; sem visao, a do Tudo; sem as duas, o piso", () => {
  const caso = MEDIDAS.find((c) => c.tela === "1512x982" && c.marca === "caserita");
  const { M, cfg, lay } = tudoDo(caso);
  // A categoria aberta com letra menor que a do Tudo: a busca fica nela (e na altura de linha dela).
  const cat = { fs: 18, cols: 2, rowH: 60 };
  const daCat = C.searchFrame(M.itens, caso.box, cfg, medida(true), cat, lay);
  assert.equal(daCat.fs, 18);
  assert.ok(daCat.cols <= 2 && daCat.rowH >= 60);
  // Letra em que nem todo nome do cardapio cabe em 2 linhas (24 px): cai na do Tudo, nunca da reticencias.
  assert.equal(C.searchFrame(M.itens, caso.box, cfg, medida(true), { fs: 24, cols: 3, rowH: 70 }, lay).fs, lay.fs);
  assert.equal(C.searchFrame(M.itens, caso.box, cfg, medida(true), null, lay).fs, lay.fs);
  assert.equal(C.searchFrame(M.itens, caso.box, cfg, medida(true), null, null).fs, cfg.fsMin);
  // Acima da capacidade: os primeiros e "Mais N"; a ultima linha fica para o aviso.
  const frame = C.searchFrame(M.itens, { w: 600, h: 200 }, cfg, medida(true), null, null);
  const sl = C.searchLayout(M.itens, { w: 600, h: 200 }, frame, cfg, medida(true));
  assert.ok(sl.mais > 0);
  assert.equal(sl.colunas.flat().length + sl.mais, M.itens.length);
});

test("boardItems: o nome de exibicao (glue); pausado e de outra marca sem preco, com o lugar do 'Pausado'", () => {
  const entry = (name, extra = {}) => ({ product: { id: name, name, priceCents: 1800 }, unavailable: null, hasChoices: false, otherBrand: false, ...extra });
  const items = C.boardItems([entry("Coca-Cola 2 litros"), entry("Kuat", { unavailable: "paused" }), entry("X-Salada", { otherBrand: true })], () => "18");
  assert.deepEqual(items, [
    { nome: E.glue("Coca-Cola 2 litros"), preco: "18", pausado: false },
    { nome: "Kuat", preco: "", pausado: true },
    { nome: E.glue("X-Salada"), preco: "", pausado: true },
  ]);
  assert.notEqual(items[0].nome, "Coca-Cola 2 litros", "o hifen e o numero colados sao so de exibicao");
  assert.equal(C.withCents([{ preco: "29,99" }, { preco: "18" }]), true);
  assert.equal(C.withCents([{ preco: "18" }, { preco: "de 47" }]), false);
});

const opcao = (id, priceCents, isActive = true) => ({ id, name: id, priceCents, isActive });
const grupo = (id, extra) => ({ id, name: id, isActive: true, isRequired: false, minSelected: 0, maxSelected: 1, pricingMode: "ADDITIVE", modifiers: [], ...extra });
const comGrupos = (priceCents, groups, extra = {}) => ({ id: "p", name: "P", priceCents, builderKind: "NONE", modifierGroups: groups.map((g) => ({ modifierGroup: g })), ...extra });

test("'de R$ X': pizza meio a meio e todo produto de base zero com grupo obrigatorio; o resto, o preco de base", () => {
  const ponto = grupo("ponto", { isRequired: true, minSelected: 1, modifiers: [opcao("mal", 0)] });
  const adicionais = grupo("add", { maxSelected: 5, modifiers: [opcao("bacon", 500)] });
  assert.equal(C.needsFromPrice(comGrupos(0, [], { builderKind: "HALF_AND_HALF" })), true, "a pizza do real");
  assert.equal(C.needsFromPrice(comGrupos(0, [ponto])), true, "base zero + obrigatorio");
  assert.equal(C.needsFromPrice(comGrupos(0, [grupo("m", { minSelected: 2 })])), true, "minimo 2 conta como obrigatorio");
  assert.equal(C.needsFromPrice(comGrupos(0, [adicionais])), false, "so opcional: o preco e o de base");
  assert.equal(C.needsFromPrice(comGrupos(3890, [ponto])), false, "com preco de base: o preco");
  assert.equal(C.needsFromPrice(comGrupos(0, [{ ...ponto, isActive: false }])), false, "grupo inativo nao conta");
});

test("fromPrice: em cada grupo obrigatorio as opcoes mais baratas no minimo; quantidade no grupo de quantidade", () => {
  const tamanho = grupo("tam", { isRequired: true, minSelected: 1, modifiers: [opcao("g", 4700), opcao("p", 3200), opcao("x", 1000, false)] });
  const molhos = grupo("molho", { minSelected: 2, maxSelected: 3, pricingMode: "ADDITIVE", modifiers: [opcao("a", 300), opcao("b", 100), opcao("c", 200)] });
  const opcional = grupo("add", { maxSelected: 5, modifiers: [opcao("bacon", 500)] });
  assert.equal(C.fromPrice(comGrupos(0, [tamanho, opcional])), 3200, "o mais barato ATIVO");
  // molhos: ate 3, com preco, ADITIVO = grupo de quantidade (stepper): 2x o mais barato.
  assert.equal(loadComponent("features/novo-pedido/model/builder-model.ts").groupStyle(molhos), "stepper");
  assert.equal(C.fromPrice(comGrupos(0, [tamanho, molhos])), 3200 + 2 * 100);
  // "o mais caro" com minimo 2: os 2 mais baratos, cobra o maior deles (100 e 200 -> 200).
  const molhosMax = { ...molhos, pricingMode: "MAX_OF_SELECTED" };
  assert.equal(C.fromPrice(comGrupos(0, [tamanho, molhosMax])), 3200 + 200);
  assert.equal(C.fromPrice(comGrupos(500, [grupo("vazio", { isRequired: true, modifiers: [opcao("z", 900, false)] })])), 500, "obrigatorio sem opcao a venda: o preco de base");
});

test("o destacado da busca pula o pausado; sem nenhum que venda, o 1o (o Enter avisa no lugar)", () => {
  const e = (unavailable) => ({ unavailable });
  const list = [e("paused"), e(null), e("paused"), e(null)];
  assert.equal(C.searchHighlight(list, 0), 1);
  assert.equal(C.searchHighlight(list, 2), 3);
  assert.equal(C.searchHighlight(list, 9), 3, "fora da lista: o ultimo");
  assert.equal(C.searchHighlight([e("paused"), e("paused")], 1), 0);
  assert.equal(C.searchHighlight([], 0), -1);
  assert.equal(C.stepHighlight(list, 1, 1), 3);
  assert.equal(C.stepHighlight(list, 3, 1), 3, "no fim, fica");
  assert.equal(C.stepHighlight(list, 3, -1), 1);
});

test("setas pelo vizinho mais perto: num quadro de colunas desencontradas a seta vai ao mais perto na direcao", () => {
  // Coluna A: linhas de 50 px a partir de 0; coluna B comeca 30 px abaixo (o cabecalho do bloco).
  const r = (left, top) => ({ left, top, width: 300, height: 44 });
  const rects = [r(0, 0), r(0, 50), r(0, 100), r(320, 30), r(320, 80)];
  assert.equal(R.nearestIndex(rects, 1, [1, 0]), 3, "a direita de A2 (50): B1 (30) e mais perto que B2 (80)");
  assert.equal(R.nearestIndex(rects, 2, [1, 0]), 4);
  assert.equal(R.nearestIndex(rects, 3, [-1, 0]), 1, "de B1 (30) para a esquerda: A2 (50) e mais perto que A1 (0)");
  assert.equal(R.nearestIndex(rects, 0, [0, 1]), 1, "para baixo fica na coluna");
  assert.equal(R.nearestIndex(rects, 2, [0, 1]), -1, "sem ninguem a frente");
  assert.equal(R.nearestIndex(rects, 4, [0, -1]), 3);
});

test("a caixa do encaixe: a medida no real (0925cc0a) trocava a grade; a de agora da a do prototipo", () => {
  // Sonda q2/sonda-caixa.cjs, 11/11 12:55, painel 0925cc0a x prototipo, a mesma tela: a area do encaixe no real era
  // 8 px mais larga (a margem -4 px da .np-qwrap) e 11 px mais alta (os 8 px da margem, 1 px dos chips com 6 px de
  // vao em vez de 5, e 4 px da barra de cima da casca, 68 x 72). Com a margem 0 e os chips do prototipo sobram os 4 px
  // da casca (pedido ao Q1). Por tela: [area do prototipo, area do real antes].
  const MEDIDO = {
    "1366x649": [[854, 396], [862, 407]],
    "1366x700": [[854, 447], [862, 458]],
    "1366x768": [[854, 515], [862, 526]],
    "1280x720": [[768, 467], [776, 478]],
  };
  const grade = (l) => `${l.fs}/${l.cols}/${l.recolhidas.length}`;
  for (const [tela, [proto, antes]] of Object.entries(MEDIDO)) {
    const caso = MEDIDAS.find((c) => c.tela === tela && c.marca === "todas");
    assert.deepEqual([caso.box.w, caso.box.h], proto, `${tela}: a caixa do fixture e a medida`);
    const { M, cfg, lay } = tudoDo(caso);
    const agora = C.tudoLayout(M.itens, M.blocos, { w: proto[0], h: proto[1] + 4 }, cfg, medida(true));
    assert.equal(grade(agora), grade(lay), `${tela}: com so os 4 px da casca a grade ja e a do prototipo`);
    if (tela === "1366x649") {
      const velha = C.tudoLayout(M.itens, M.blocos, { w: antes[0], h: antes[1] }, cfg, medida(true));
      assert.equal(grade(velha), "16/2/1", "a caixa de antes dava o que a bancada mediu (16 px, 2 colunas)");
      assert.equal(grade(lay), "15/3/1");
    }
  }
});

test("Mesa = o cardapio de todas as marcas: na caixa do prototipo da a mesma grade do 02 (a diferenca da 13a e a caixa)", () => {
  // 13a no prototipo (medido pela bancada): 1366x768 22 px [7,6], 1366x700 18 px [7,6] com 1 recolhida.
  for (const [tela, fs] of [["1366x768", 22], ["1366x700", 18], ["1280x720", 20]]) {
    const caso = MEDIDAS.find((c) => c.tela === tela && c.marca === "todas");
    const { lay } = tudoDo(caso);
    assert.equal(lay.fs, fs, tela);
    assert.equal(lay.recolhidas.length, 1, tela);
    // 50 px de passo "Mesa · Trocar  2 Itens" acima dos chips (o real de hoje) ja tiram a letra do prototipo.
    const [w, h] = tela.split("x").map(Number);
    const menor = C.tudoLayout(cardapio("todas").itens, cardapio("todas").blocos, { w: caso.box.w, h: caso.box.h - 50 }, C.catalogConfig(w, h), medida(true));
    assert.ok(!menor || menor.fs < fs - 1 || menor.recolhidas.length > 1, `${tela}: sem o passo da Mesa a grade nao muda?`);
  }
});
