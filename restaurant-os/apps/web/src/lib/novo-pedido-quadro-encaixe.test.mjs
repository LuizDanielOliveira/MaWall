// O ENCAIXE DO QUADRO (prototipo v4 aprovado em 11/11/2026): funcao pura, sem navegador.
// Os mesmos casos de `design-escolha/src/lib/encaixe.test.mjs`, contra o porte em TypeScript.
// As larguras vem de quadro/metricas-hanken.json (medidas no navegador, com a fonte real, por
// caractere); as caixas do quadro, de quadro/caixas-quadro.json (as 9 telas de referencia); os
// cardapios, de quadro/cardapios.json (Caserita e Sabor que Vicia reais; hostil so para estresse).
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadComponent } from "./test-support/component-harness.mjs";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "test-support", "quadro");
const read = (f) => JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8"));
const MET = read("metricas-hanken.json");
const CAIXAS = read("caixas-quadro.json");
const MENUS = read("cardapios.json");
const E = loadComponent("features/novo-pedido/model/board-layout.ts");

const width = (t, wt, px) => Array.from(String(t)).reduce((n, ch) => n + ((MET.pesos[wt] || MET.pesos[700])[ch] ?? 0.56), 0) * px;
const measure = {
  nome: (w, fs) => width(w, 700, fs),
  espaco: (fs) => width(" ", 700, fs),
  preco: (t, pf) => width(String(t).replace(/\d/g, "0"), 700, pf),
  pausado: () => width("Pausado", 750, 13),
  no: (fs) => width("0", 750, fs),
};
const MF = { nome: measure.nome, espaco: measure.espaco, preco: (t, pf) => width(t.replace(/\d/g, "0"), 650, pf) };
const CFG = { padX: 7, padY: 4, lh: 1.15, slot: 16, gap: 5, colGap: 14, rowGap: 2, minRowH: 44, maxColW: 360, minColW: 118, no: 0, menos: 0, chevron: 0, maxRowExtra: 10, maisH: 30, fsMax: 20, fsMin: 15 };
const CFG_FX = { padX: 8, padY: 7, lh: 1.15, minH: 52, slot: 12, slotGap: 3, gap: 8, rowGap: 6, prGap: 6, minInner: 56 };
const piso = (mw, mh) => { const w = mw + 32, h = mh + 32; return w >= 1440 ? 17 : w >= 1366 && h >= 700 ? 16 : 15; };

const sabores = MENUS.sabores;
const itensDe = (opts) => opts.map((o) => ({ nome: E.glue(o.name), preco: o.available ? E.shortPrice(o.price) : "", pausado: !o.available, no: o.no ?? null, cat: o.cat != null ? o.cat : null }));
const conferir = (lay, caixa, cfg, n) => {
  assert.ok(lay.rows * lay.rowH + (lay.rows - 1) * cfg.rowGap <= caixa.h - (lay.mais ? cfg.maisH : 0) + 0.5, `altura ${lay.rows}x${lay.rowH} > ${caixa.h}`);
  assert.ok(lay.cols * lay.colW + (lay.cols - 1) * cfg.colGap <= caixa.w + 0.5, "largura");
  assert.ok(lay.colW >= cfg.minColW - 0.01, "coluna estreita demais");
  const mostrados = lay.colunas.flat().filter((x) => typeof x === "number");
  assert.equal(mostrados.length, n - lay.mais, "todo item na tela (ou o resto no Mais N)");
  if (!lay.colunas.some((c) => typeof c[0] === "object")) {
    const L = lay.colunas.map((c) => c.length);
    assert.ok(Math.max(...L) - Math.min(...L) <= 1, "colunas desequilibradas: " + L.join(","));
  }
};
const menuDe = (M) => {
  const idx = new Map(M.products.map((p, i) => [p.id, i]));
  return {
    itens: M.products.map((p) => ({ nome: E.glue(p.name), preco: p.price ? E.shortPrice(p.price) : "de 47", pausado: !p.available })),
    blocos: M.cats.map((c) => ({ cab: c.name, id: c.id, itens: c.items.map((id) => idx.get(id)) })),
  };
};

test("preco curto, prefixo comum e hifen inquebravel", () => {
  assert.equal(E.shortPrice(4700), "47");
  assert.equal(E.shortPrice(2999), "29,99");
  assert.equal(E.shortPrice(650), "6,50");
  assert.equal(E.shortPrice(123400), "1.234");
  assert.equal(E.commonPrefix(MENUS.bordas.map((o) => o.name)), "Massa Tradicional + Borda");
  assert.equal(E.commonPrefix(["Grande"]), "");
  assert.equal(E.glue("Camarão com Alho-poró"), "Camarão com Alho‑poró");
  assert.equal(E.glue("Coca-Cola 2 litros"), "Coca‑Cola 2 litros");
  assert.equal(E.sentence("MASSA E BORDA"), "Massa e borda");
});

test("os 56 sabores reais tem preco proprio, ordem do cadastro e nenhuma faixa inventada", () => {
  assert.equal(sabores.length, 56);
  assert.equal(new Set(sabores.map((o) => o.price)).size, 25);
  assert.equal(Math.min(...sabores.map((o) => o.price)), 4700);
  assert.equal(Math.max(...sabores.map((o) => o.price)), 8300);
  assert.ok(sabores.every((o) => o.cat == null), "sem categoria de sabor");
  assert.equal(sabores.filter((o) => !o.available).length, 3, "3 pausados de demonstracao");
});

test("o quadro encaixa os 56 reais nas 9 telas: 2 linhas no maximo, piso de letra, nada fora", () => {
  assert.equal(CAIXAS.telas.length, 9);
  for (const c of CAIXAS.telas) {
    const cfg = { ...CFG, fsMin: piso(c.modal[0], c.modal[1]) };
    const lay = E.boardLayout(itensDe(sabores), c.caixa, cfg, measure);
    conferir(lay, c.caixa, cfg, 56);
    assert.equal(lay.reticencias.length, 0, `${c.tela}: reticencias`);
    assert.equal(lay.mais, 0, `${c.tela}: Mais N`);
    assert.ok(lay.fs >= piso(c.modal[0], c.modal[1]), `${c.tela}: letra ${lay.fs} < piso`);
    assert.ok(lay.linhas.every((n) => n <= 2), `${c.tela}: nome com 3 linhas`);
    if (lay.fs < CFG.fsMax) assert.ok(!E.boardAt(itensDe(sabores), c.caixa, lay.fs + 1, cfg, measure), `${c.tela}: cabia ${lay.fs + 1}`);
  }
});

test("variante com numero: o numero custa largura, mas nunca leva a letra a 14 px", () => {
  const sn = sabores.map((o, i) => ({ ...o, no: i < 22 ? i + 1 : i + 2 }));
  assert.equal(sn[22].no, 24, "o 23 foi apagado e nao volta: numero e campo, nao posicao");
  for (const c of CAIXAS.telas) {
    const cfg = { ...CFG, no: 2, fsMin: 15 };
    const lay = E.boardLayout(itensDe(sn), c.caixa, cfg, measure);
    conferir(lay, c.caixa, cfg, 56);
    assert.ok(lay.fs >= 15);
    assert.ok(lay.noW > 0, "a coluna do numero existe");
  }
});

test("cardapio hostil (80 sabores longos): nunca passa da caixa; no aperto, reticencias ou Mais N", () => {
  const hs = MENUS.hostil;
  assert.equal(hs.length, 80);
  for (const caixa of [{ w: 1214, h: 380 }, { w: 1300, h: 330 }, { w: 1446, h: 560 }, { w: 1854, h: 760 }]) {
    for (const lay of [E.boardLayout(itensDe(hs), caixa, CFG, measure), E.boardLayoutBudget(itensDe(hs), caixa, CFG, measure)]) {
      conferir(lay, caixa, CFG, 80);
      assert.ok(lay.fs >= 15, "nunca abaixo de 15");
      if (!lay.ok) assert.ok(lay.reticencias.length || lay.mais, "o recurso e explicito");
    }
  }
  // caixa minuscula: acima da capacidade, sempre "Mais N" e nunca passa da caixa
  const tiny = { w: 500, h: 200 };
  const lay = E.boardLayoutBudget(itensDe(hs), tiny, CFG, measure);
  assert.ok(lay.mais > 0, "Mais N");
  conferir(lay, tiny, CFG, 80);
});

test("categoria de sabor: cada bloco comeca no topo de uma coluna e o cabecalho se repete", () => {
  const hs = MENUS.hostilCategoria;
  const lay = E.boardLayout(itensDe(hs), { w: 1854, h: 700 }, CFG, measure);
  assert.ok(lay.colunas.every((c) => typeof c[0] === "object"), "toda coluna comeca com o cabecalho");
  lay.colunas.forEach((c) => { const cat = c[0].cab; c.slice(1).forEach((i) => assert.equal(String(hs[i].cat), cat)); });
});

test("a busca do cardapio congela a letra e as colunas da categoria aberta", () => {
  const caixa = { w: 860, h: 330 };
  const esf = MENUS.esfihas.map((p) => ({ nome: E.glue(p.name), preco: E.shortPrice(p.price), pausado: !p.available }));
  const cfgP = { ...CFG, slot: 0, chevron: 12, padX: 9, minColW: 150, maxColW: 380 };
  const cat = E.boardLayout(esf, caixa, cfgP, measure);
  const todos = MENUS.testeProdutos.map((name) => ({ nome: E.glue(name), preco: "10", pausado: false }));
  for (const n of [1, 5, 30, todos.length]) {
    const lay = E.boardFrozen(todos.slice(0, n), caixa, cat, cfgP, measure);
    assert.equal(lay.fs, cat.fs);
    assert.equal(lay.cols, cat.cols);
    assert.equal(lay.colunas.flat().length + lay.mais, n);
    if (n > 30) assert.ok(lay.mais > 0, "acima da capacidade: Mais N");
  }
});

test("a faixa de massa e borda cabe em 1 linha de 52 px com os nomes reais", () => {
  const pre = E.commonPrefix(MENUS.bordas.map((o) => o.name));
  const opts = MENUS.bordas.map((o) => ({ nome: E.glue(o.name.slice(pre.length).trim()), preco: o.price ? "+R$ " + E.shortPrice(o.price) : "sem acréscimo" }));
  assert.deepEqual(opts.map((o) => o.nome), ["Tradicional", "Cheddar Cremoso", "Chocolate Branco", "Chocolate Preto", "Cream Cheese", "Catupiry Cremoso", "Mussarela"]);
  for (const [w, fs] of [[1052, 15], [1140, 16], [1150, 17], [1290, 20], [1700, 20]]) {
    const f = E.faixaLayout(opts, w, fs, CFG_FX, MF, false);
    assert.ok(f.ok, `faixa ${w}px @${fs}`);
    assert.equal(f.rows, 1, `1 linha em ${w}px`);
    assert.ok(f.optH <= 60, "opcao baixa");
  }
  assert.equal(E.faixaLayout([], 900, 16, CFG_FX, MF, false).h, 0);
});

test("a busca do quadro: nome forte, descricao fraca, pula o pausado", () => {
  const s = E.searchBoard(sabores, "bacon", false);
  const nm = (id) => sabores.find((o) => o.id === id).name;
  assert.equal(nm(s.best), "Bacon");
  assert.deepEqual(s.name.map(nm), ["Bacon", "Brócolis com bacon"]);
  assert.ok(s.desc.length >= 10, "a descricao acha os outros");
  assert.equal(nm(E.searchBoard(sabores, "calab", false).best), "Calabresa 1");
  const p = E.searchBoard(sabores, "beringela", false);
  assert.equal(p.best, null);
  assert.equal(nm(p.bestPaused), "Beringela");
  assert.equal(E.searchBoard(sabores, "xyz", false).best, null);
  assert.equal(E.searchBoard(sabores, "  ", false).best, null);
  // sem acento e sem caixa
  assert.equal(nm(E.searchBoard(sabores, "BROCOLIS", false).best), "Brócolis com bacon");
});

test("G: colunas equilibradas (12,11,11,11,11 e nao 12,12,12,12,8)", () => {
  assert.deepEqual(E.balance(56, 5).map((c) => c.length), [12, 11, 11, 11, 11]);
  assert.deepEqual(E.balance(9, 2).map((c) => c.length), [5, 4]);
  assert.deepEqual(E.balance(57, 6).map((c) => c.length), [10, 10, 10, 9, 9, 9]);
  assert.deepEqual(E.balance(56, 5).flat(), Array.from({ length: 56 }, (_, i) => i), "a ordem do cadastro, de cima para baixo");
  for (const caixa of [{ w: 1446, h: 560 }, { w: 1854, h: 650 }]) {
    const lay = E.boardLayout(itensDe(sabores), caixa, { ...CFG, fsMin: 17 }, measure);
    const L = lay.colunas.map((c) => c.length);
    assert.ok(Math.max(...L) - Math.min(...L) <= 1, "equilibradas: " + L.join(","));
  }
});

test("J: numero final nunca orfao; travessao fica no fim da linha", () => {
  assert.equal(E.glue("Calabresa 1"), "Calabresa 1");
  assert.equal(E.glue("Batatinha cozida 1,2,3"), "Batatinha cozida 1,2,3");
  assert.equal(E.wordsOf(E.glue("Portuguesa 3")).length, 1, "medido como uma palavra so");
  assert.ok(E.glue("Pizza Doce Grande (8 pedaços) - 1 ou 2 sabores").includes(" - "));
  assert.ok(E.glue("Pizza Doce Grande (8 pedaços) - 1 ou 2 sabores").includes("8 pedaços"));
});

test("J: faixa ate 8 opcoes numa linha; 9 e 12 vao para 2 linhas", () => {
  const nomes = ["Catupiry", "Cheddar", "Chocolate", "Doce de leite", "Cream cheese", "Mussarela", "Goiabada", "Nutella", "Prestígio", "Banana", "Requeijão", "Brigadeiro"];
  const opt = (n) => Array.from({ length: n }, (_, i) => ({ nome: "Borda " + nomes[i], preco: "+R$ 15" }));
  for (const n of [8, 9, 12]) {
    const f = E.faixaLayout(opt(n), 1600, 17, CFG_FX, MF, false);
    assert.ok(f.ok, `faixa ${n}`);
    assert.equal(f.rows, n <= 8 ? 1 : 2, `${n} opcoes`);
  }
  for (const n of [9, 12]) assert.equal(E.faixaLayout(opt(n), 1300, 15, CFG_FX, MF, true).rows, 2);
});

const CFG_TUDO = { padX: 7, padY: 4, lh: 1.15, slot: 0, gap: 5, colGap: 14, rowGap: 2, minRowH: 44, maxColW: 420, minColW: 150, no: 0, menos: 0, chevron: 22, maxRowExtra: 12, maisH: 30, fsMax: 22, fsMin: 15, headHs: [[30, 2], [22, 2], [22, 0]] };

test("A: visao Tudo em blocos por categoria; bloco inteiro nao se parte; cabe na largura", () => {
  const { itens, blocos } = menuDe(MENUS.caserita);
  assert.equal(itens.length, 13, "Caserita: 13 produtos reais");
  for (const caixa of [{ w: 854, h: 517 }, { w: 934, h: 730 }, { w: 768, h: 442 }]) {
    const lay = E.boardBlocks(itens, blocos, caixa, CFG_TUDO, measure);
    assert.ok(lay, `coube em ${caixa.w}x${caixa.h}`);
    assert.equal(lay.colunas.flat().filter((x) => typeof x === "number").length, 13, "todos a vista");
    assert.ok(lay.linhas.every((n) => n <= 2), "nome em ate 2 linhas");
    assert.ok(lay.colWs.reduce((a, b) => a + b, 0) + CFG_TUDO.colGap * (lay.cols - 1) <= caixa.w + 1, "cabe na largura");
    const onde = new Map();
    lay.colunas.forEach((c, ci) => c.forEach((x) => { if (typeof x === "number") onde.set(x, ci); }));
    blocos.forEach((b) => assert.equal(new Set(b.itens.map((i) => onde.get(i))).size, 1, b.cab + " partido"));
  }
  assert.ok(!E.boardBlocks(itens, blocos, { w: 400, h: 200 }, CFG_TUDO, measure), "nada cabe: null");
  // bloco maior que uma coluna se parte com o cabecalho repetido (cont)
  const longo = Array.from({ length: 30 }, (_, i) => ({ nome: "Item " + (i + 1), preco: "10" }));
  const part = E.boardBlocks(longo, [{ cab: "Longa", itens: longo.map((_, i) => i) }], { w: 900, h: 400 }, CFG_TUDO, measure);
  assert.ok(part && part.cols > 1, "partiu");
  assert.ok(part.colunas.slice(1).every((c) => typeof c[0] === "object" && c[0].cont), "cabecalho repetido na continuacao");
});

test("A: Todas as marcas = 37 produtos; Dom Vitorio 13; Sabor que Vicia 24", () => {
  assert.equal(MENUS.todas.products.length, 37);
  assert.equal(MENUS.contagens.dom, 13);
  assert.equal(MENUS.contagens.vicia, 24);
  assert.equal(MENUS.contagens.todas50, 50);
});

test("B: busca congelada no encaixe do recorte inteiro: letra e colunas fixas, sem reticencias", () => {
  const caixa = { w: 854, h: 517 };
  const cfgP = { ...CFG_TUDO, fsMax: 16, fsMin: 16 };
  const { itens: all } = menuDe(MENUS.caserita);
  const frame = E.boardLayout(all, caixa, cfgP, measure);
  for (const q of ["p", "pi", "piz", "pizza", "c", "co", "coc", "coca"]) {
    const hits = all.filter((it) => E.fold(it.nome).includes(q));
    const lay = E.boardFrozen(hits, caixa, frame, cfgP, measure);
    assert.equal(lay.fs, frame.fs);
    assert.equal(lay.cols, frame.cols);
    assert.equal(lay.reticencias.length, 0, q + ": reticencias");
    assert.equal(lay.colunas.flat().length + lay.mais, hits.length);
  }
});

test("1: orcamento de quebras: a maior letra entre os candidatos com no maximo 10% de nomes em 2 linhas", () => {
  const cfg = { ...CFG, fsMax: 22, fsMin: 17, maxColWSmall: 420 };
  const caixa = { w: 1446, h: 640 };
  const it = itensDe(sabores);
  const antigo = E.boardLayout(it, caixa, cfg, measure);
  const novo = E.boardLayoutBudget(it, caixa, cfg, measure);
  assert.ok(E.quebras(novo) <= 5, "no orcamento: " + E.quebras(novo));
  assert.ok(E.quebras(novo) <= E.quebras(antigo), "nunca mais quebras que a regra antiga");
  for (let fs = novo.fs + 1; fs <= 22; fs++) for (const c of E.boardCandidates(it, caixa, fs, cfg, measure)) assert.ok(E.quebras(c) > 5, `${fs}px/${c.cols} cabia no orcamento`);
  // dentro do orcamento: a letra maior vence
  const fake = [{ fs: 20, cols: 6, linhas: [2, 2, 2, 1] }, { fs: 18, cols: 7, linhas: [2, 1, 1, 1] }, { fs: 19, cols: 5, linhas: [2, 1, 1, 1] }];
  assert.equal(E.pickBudget(fake, 4, 0).fs, 19, "sem candidato: o de menos quebras; empate, letra maior");
  assert.equal(E.pickBudget(fake, 20, 0.1).fs, 19, "dentro (2 de 20): 18 e 19 tem 1 quebra, 20 tem 3: a maior letra dentro");
  assert.equal(E.pickBudget(fake, 40, 0.1).fs, 20, "dentro (4 de 40): todos; a maior letra");
  assert.equal(E.pickBudget([], 4), null);
});

test("1: a caixa do 1512x982 (56 sabores): nenhum candidato de letra maior cumpre o orcamento", () => {
  const c = CAIXAS.telas.find((t) => t.tela === "1512x982");
  const cfg = { ...CFG, fsMax: 24, fsMin: piso(c.modal[0], c.modal[1]), maxColWSmall: 420 };
  const it = itensDe(sabores);
  const lay = E.boardLayoutBudget(it, c.caixa, cfg, measure);
  conferir(lay, c.caixa, cfg, 56);
  assert.ok(E.quebras(lay) <= Math.floor(56 * 0.1), "no orcamento");
  for (let fs = lay.fs + 1; fs <= 24; fs++) for (const k of E.boardCandidates(it, c.caixa, fs, cfg, measure)) assert.ok(E.quebras(k) > 5);
});

test("grupo pequeno (9 sabores): 2 ou 3 colunas com teto de largura, nunca uma coluna perdida", () => {
  const nove = itensDe(sabores.filter((o) => o.available).slice(0, 9));
  const cfg = { ...CFG, fsMax: 22, fsMin: 17, maxColWSmall: 420 };
  for (const caixa of [{ w: 1300, h: 492 }, { w: 1854, h: 680 }]) {
    const lay = E.boardLayoutBudget(nove, caixa, cfg, measure);
    assert.ok(lay.cols >= 2 && lay.cols <= 3, "colunas: " + lay.cols);
    assert.ok(lay.colW <= 420, "teto de largura");
    conferir(lay, caixa, cfg, 9);
  }
});

test("3: Tudo parcial recolhe a MAIOR categoria ate caber; a ordem se mantem", () => {
  const { itens, blocos } = menuDe(MENUS.todas);
  const cfgP = { ...CFG_TUDO, fsMin: 16, recH: 46 };
  const caixa = { w: 854, h: 517 };
  assert.ok(!E.boardBlocks(itens, blocos, caixa, cfgP, measure), "inteiro nao cabe");
  const lay = E.boardTudo(itens, blocos, caixa, cfgP, measure);
  assert.ok(lay, "parcial cabe");
  assert.deepEqual(lay.recolhidas, ["Sabor que vicia"], "recolhe a maior (24)");
  const visiveis = lay.colunas.flat().filter((x) => typeof x === "number").length;
  assert.equal(visiveis, 13, "13 a vista");
  const rec = lay.colunas.flat().find((x) => typeof x === "object" && x.rec);
  assert.equal(rec.n, 24);
  const ordem = lay.colunas.flat().filter((x) => typeof x === "object" && !x.cont).map((x) => x.cab);
  assert.deepEqual(ordem, MENUS.todas.cats.map((c) => c.name), "a ordem do cardapio");
  // o Tudo inteiro cabe: nada recolhido
  const inteiro = E.boardTudo(itens, blocos, { w: 1854, h: 760 }, cfgP, measure);
  assert.deepEqual(inteiro.recolhidas, []);
  // nem recolhendo cabe: null
  assert.equal(E.boardTudo(itens, blocos, { w: 200, h: 100 }, cfgP, measure), null);
});

test("chipsRows conta as linhas das fichas", () => {
  assert.equal(E.chipsRows([100, 100, 100], 320, 8), 1);
  assert.equal(E.chipsRows([100, 100, 100], 300, 8), 2);
  assert.equal(E.chipsRows([], 300, 8), 0);
});
