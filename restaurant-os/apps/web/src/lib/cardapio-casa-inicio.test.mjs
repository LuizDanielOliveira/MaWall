import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import React from "react";
import { act, click, deferred, flush, input, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O INICIO (pacote P9a; conceito 4.1, 9 e 11 cena 7; plano 3, P9a "Pronto
 * quando").
 *
 * As contas, puras, com os modulos de verdade:
 *   - acabou.ts: a busca ignora acento, caixa e espaco duplo e junta as
 *     grafias de pizzaria da conceito (mussarela e mucarela, calabreza e
 *     calabresa, catupiri e catupiry), sem inventar outras: "calabresa" acha
 *     o produto, o sabor nas 3 listas e a borda (5); "calabrezza" nao acha
 *     nada; os pausados agora sao 3 linhas; o bloqueio vence a pausa; os
 *     nomes do retorno vao curtos; o gesto acha as entradas dele;
 *   - heroi.ts: as linhas do heroi saem da prontidao DE VERDADE (a mesma
 *     conta do anel e do trilho), com o texto exato da conceito; o heroi
 *     completo diz o numero de pausados que a bandeja diz (os 3 da conceito:
 *     Kuat, Alho Poro e Borda de cheddar, contados por acabou.ts, nunca a
 *     mao); quem vende vem antes de quem esta pausado, e com todos os citados
 *     pausados a frase diz "esta pausado"; o compacto diz um nome so;
 *   - falta.ts: os tres grupos na ordem, o conserto de cada regra, a porta
 *     do inventario de cada conserto e a contagem por produto (A1);
 * as frases exatas no catalogo pt-BR de verdade (e as mesmas chaves no
 * en-US), e, montado de verdade (jsdom, React real, casa falsa que tambem
 * recusa quando o teste pede):
 *   - o palco com o heroi, as duas bandejas, os pausados e os grupos; o
 *     produto pausado em "O que falta" diz "Pausado";
 *   - o heroi completo e a bandeja com o mesmo numero de pausados;
 *   - "Acabou a calabresa" (tarefa 3): "Pausar os 5", um lote do servidor e
 *     um lote de catalogo, a frase do que o servidor aceitou com o carimbo e
 *     o Desfazer de uma vez; a recusa parcial ("Pausou 3 de 5", "Nao foi
 *     salvo" com "Tentar de novo" que manda so os recusados), o lote que nem
 *     saiu (a frase "ocupado" e a falha no selo da casa), a volta parcial, o
 *     Desfazer recusado e sem rede, e o duplo clique (um lote so);
 *   - o foco: o "Pausar os N" que some leva o foco ao Desfazer; a linha de
 *     "O que falta" que sai leva o foco a vizinha;
 *   - a chegada de Produtos com o termo, e a chegada com a tela ja montada;
 *   - "Voltar todos a vender (3)" pergunta no lugar, foco em "Manter";
 *   - o bloqueio vence a pausa na tela (o pausado bloqueado nao conta nem
 *     volta; nos achados, "Nao vende" sem chave e a porta na linha);
 *   - os consertos: o preco (aceito, recusado no lugar e recusado pela casa),
 *     o tempo, ligar a categoria (na linha e no lider), o preco do sabor, por
 *     numa categoria (numa marca) e a foto que nao sobe (no lider);
 *   - a chave do sabor e da opcao (pausa em todas as listas, uma celula pelo
 *     patch, a volta so onde estava pausado, o nome que abre Sabores sem
 *     mexer na chave) e o Desfazer no lugar dela;
 *   - o anel so anima por conserto feito aqui;
 *   - o vazio (a chegada que abre a criacao de Produtos) e a marca sem
 *     categoria (nao e vazio);
 *   - sem permissao: as linhas ficam, sem chave, conserto nem gesto;
 *   - o celular e a camada 1, os tres pontos de entrada que a casa carrega
 *     (PalcoInicio, CelularInicio e InicioNaCamadaUm) e a troca de arvore
 *     com a mesma casa (a busca, o resultado e os pausados desta visita
 *     voltam; outra visita comeca do zero).
 * So texto, numero e booleano nos asserts: elemento do DOM so por
 * `assert.ok(a === b)`. Arquivo so em ASCII (catraca de i18n): a frase lida
 * da tela e dobrada, e a acentuada exata e montada por codigo (`pt`).
 */
registerTsxHooks();

const { prontidao } = await import("../features/cardapio/model/completude.ts");
const { saleStates } = await import("../features/cardapio/model/venda.ts");
const acabou = await import("../features/cardapio/casa/areas/inicio/acabou.ts");
const heroi = await import("../features/cardapio/casa/areas/inicio/heroi.ts");
const falta = await import("../features/cardapio/casa/areas/inicio/falta.ts");

/* O foco da chegada que abre a linha de criacao, lido da fonte de Produtos (o botao do Inicio vazio usa a constante dela). */
const FOCO_DA_CRIACAO = readFileSync(new URL("../features/cardapio/casa/areas/produtos/filtros.ts", import.meta.url), "utf8").match(/FOCO_DA_CRIACAO = "([^"]+)"/)?.[1];

/* ------------------------------ o catalogo ------------------------------- */

const catalogo = loadComponent("i18n/locales/parts/pt-BR.cardapio.ts").default;
const catalogoEn = loadComponent("i18n/locales/parts/en-US.cardapio.ts").default;
const ler = (raiz, caminho) => caminho.split(".").reduce((no, parte) => (no && typeof no === "object" ? no[parte] : undefined), raiz);
const plural = new Intl.PluralRules("pt-BR");
/** O t do app sobre o catalogo real: plural por `count` (regra do pt-BR), a base sem plural e {{valores}}. */
function t(chave, opcoes = {}) {
  let texto;
  if (typeof opcoes.count === "number") texto = ler(catalogo, `${chave}_${plural.select(opcoes.count)}`) ?? ler(catalogo, `${chave}_other`);
  if (typeof texto !== "string") texto = ler(catalogo, chave);
  if (typeof texto !== "string") return chave;
  return texto.replace(/\{\{(\w+)\}\}/g, (_tudo, nome) => String(opcoes[nome] ?? ""));
}
const i18nFalso = { useTranslation: () => ({ t, i18n: { language: "pt-BR" } }), initReactI18next: { type: "3rdParty", init: () => undefined } };

const LETRA = {
  "a~": 0xe3,
  "a'": 0xe1,
  "e'": 0xe9,
  "e^": 0xea,
  "o'": 0xf3,
  "o^": 0xf4,
  "u'": 0xfa,
  "c,": 0xe7,
  "a`": 0xe0,
  ".": 0xb7,
  ">": 0x203a,
  "->": 0x2192,
  "<<": 0x201c,
  ">>": 0x201d,
};
/** O texto acentuado montado por codigo: "pre[c,]o" vira o texto com a letra de verdade. */
const pt = (texto) =>
  texto.replace(/\[([^\]]+)\]/g, (_tudo, codigo) => {
    assert.ok(LETRA[codigo], `codigo de letra desconhecido: ${codigo}`);
    return String.fromCharCode(LETRA[codigo]);
  });
const MARCAS = new RegExp("[" + String.fromCharCode(0x300) + "-" + String.fromCharCode(0x36f) + "]", "g");
const ESPACOS = new RegExp("[\\s" + String.fromCharCode(0xa0) + String.fromCharCode(0x202f) + "]+", "g");
/* O hifen que nao quebra (o nome colado do heroi: "Coca-Cola", "X-Egg"). */
const HIFEN_COLADO = String.fromCharCode(0x2011);
/** A frase como o leitor ve, sem a cola: o hifen que nao quebra vira "-", o espaco duro vira espaco. */
const plano = (texto) => String(texto ?? "").split(HIFEN_COLADO).join("-").replace(ESPACOS, " ");
/** A frase sem acento; o ponto do meio vira "-", a seta "->" e o sinal de ir ">". */
const dobrar = (texto) =>
  plano(texto)
    .normalize("NFD")
    .replace(MARCAS, "")
    .split(String.fromCharCode(0xb7))
    .join("-")
    .split(String.fromCharCode(0x2192))
    .join("->")
    .split(String.fromCharCode(0x203a))
    .join(">")
    .replace(ESPACOS, " ")
    .trim();
const textoDe = (elemento) => dobrar(elemento?.textContent ?? "");
const exato = (elemento) => plano(elemento?.textContent ?? "").trim();
const tudo = (seletor, raiz = document) => [...raiz.querySelectorAll(seletor)];
const um = (seletor, raiz = document) => raiz.querySelector(seletor);
const botaoCom = (raiz, texto) => tudo("button", raiz).find((botao) => textoDe(botao).startsWith(texto)) ?? null;
const esperar = (ms) => new Promise((pronto) => setTimeout(pronto, ms));

/* ------------------------------ o cardapio ------------------------------- */

/*
 * O estado da conceito 4.1: 61 produtos no cardapio, 58 prontos (Combo X-Egg
 * sem preco; Calzone e Kuat 2 litros sem foto); Kuat pausado; o sabor
 * Calabresa nas 3 listas, Alho Poro pausado em 2 delas; a borda de calabresa
 * e a de cheddar (pausada) em Bordas; Mucarela e Frango com Catupiry nas
 * listas.
 */
const PRACAS = [
  { id: "coz", name: "Cozinha", type: "KITCHEN", isActive: true, sortOrder: 1, isDefault: true },
  { id: "bar", name: "Bar", type: "BAR", isActive: true, sortOrder: 2 },
];
const CATEGORIAS = [
  { id: "c-piz", name: "Pizzas", sortOrder: 1, isActive: true, brands: [], mainStoreHidden: false },
  { id: "c-beb", name: "Bebidas", sortOrder: 2, isActive: true, brands: [], mainStoreHidden: false },
  { id: "c-lan", name: "Lanches", sortOrder: 3, isActive: true, brands: [], mainStoreHidden: false },
];
const ALHO_PORO = pt("Alho Por[o']");
const MUCARELA = pt("Mu[c,]arela");

const opcao = (id, grupo, name, sortOrder, extra = {}) => ({ id, modifierGroupId: grupo, name, description: null, priceCents: 3990, isActive: true, sortOrder, imageUrl: null, ...extra });
const grupo = (id, name, builderRole, sortOrder, modifiers) => ({
  id,
  name,
  description: null,
  minSelected: 0,
  maxSelected: 2,
  isRequired: false,
  isActive: true,
  builderRole,
  pricingMode: "MAX_OF_SELECTED",
  sortOrder,
  modifiers,
});

function gruposDoConceito() {
  const lista = (id, nome, ordem, comAlhoPausado, extras) =>
    grupo(id, nome, "HALVES", ordem, [
      opcao(`${id}-cal`, id, "Calabresa", 1, { description: "Molho, calabresa e cebola" }),
      opcao(`${id}-alho`, id, ALHO_PORO, 2, { isActive: !comAlhoPausado }),
      ...extras,
    ]);
  return [
    lista("g-gra", "Sabores Grande", 1, true, [opcao("g-gra-muc", "g-gra", MUCARELA, 3), opcao("g-gra-fra", "g-gra", "Frango com Catupiry", 4)]),
    lista("g-peq", "Sabores Pequena", 2, true, [opcao("g-peq-muc", "g-peq", MUCARELA, 3)]),
    lista("g-czn", "Sabores Calzone", 3, false, []),
    grupo("g-bor", "Bordas", "STANDARD", 4, [opcao("b-cal", "g-bor", "Borda de calabresa", 1), opcao("b-che", "g-bor", "Borda de cheddar", 2, { isActive: false })]),
  ];
}

function produtosDoConceito(gruposPorId) {
  let ordem = 0;
  const produto = (id, name, categoria, extra = {}) => {
    ordem += 1;
    const ligados = extra.grupos ?? [];
    const praca = PRACAS.find((item) => item.id === (extra.praca ?? "coz"));
    const { grupos: _grupos, praca: _praca, ...resto } = extra;
    return {
      id,
      name,
      type: "PREPARED",
      sku: null,
      description: "Completo",
      imageUrl: `/f/${id}.jpg`,
      priceCents: 2490,
      compareAtCents: null,
      costCents: null,
      preparationTimeMinutes: 10,
      isActive: true,
      isAvailable: true,
      sortOrder: ordem,
      categoryId: categoria,
      category: CATEGORIAS.find((item) => item.id === categoria) ?? null,
      kitchenStationId: praca.id,
      kitchenStation: praca,
      builderKind: "NONE",
      tags: [],
      galleryImageUrls: [],
      createdAt: "2026-11-01T12:00:00.000Z",
      updatedAt: "2026-11-01T12:00:00.000Z",
      modifierGroups: ligados.map((grupoId, posicao) => ({
        id: `${id}-${grupoId}`,
        modifierGroupId: grupoId,
        sortOrder: posicao,
        modifierGroup: { id: grupoId, name: gruposPorId.get(grupoId)?.name ?? grupoId },
      })),
      ...resto,
    };
  };
  const lista = [
    produto("p-combo", "Combo X-Egg", "c-lan", { priceCents: 0 }),
    produto("p-calzone", "Calzone", "c-lan", { imageUrl: null }),
    produto("p-kuat", "Kuat 2 litros", "c-beb", { imageUrl: null, isAvailable: false, praca: "bar" }),
    produto("p-cal", "Calabresa acebolada", "c-lan"),
    produto("p-tg", "Tradicional Grande", "c-piz", { grupos: ["g-gra", "g-bor"] }),
    produto("p-tp", "Tradicional Pequena", "c-piz", { grupos: ["g-peq"] }),
    produto("p-ct", "Calzone tradicional", "c-piz", { grupos: ["g-czn"] }),
  ];
  for (let indice = 1; indice <= 54; indice += 1) lista.push(produto(`p-${String(indice).padStart(2, "0")}`, `Produto ${String(indice).padStart(2, "0")}`, "c-lan"));
  return lista;
}

const LENTE_DA_CASERITA = { marca: null, nome: "Caserita" };
function contaDe(produtos, gruposPorId, lente = LENTE_DA_CASERITA) {
  return prontidao({ produtos, categorias: CATEGORIAS, pracas: PRACAS, gruposPorId, lente, conexoes: [], temInsumos: false });
}
const juntar = (nomes, mais) => {
  if (mais <= 0) return new Intl.ListFormat("pt-BR", { type: "conjunction" }).format(nomes);
  return nomes.length >= 2
    ? t("cardapio.casa.inicio.heroi.nomesEMais", { a: nomes[0], b: nomes[1], count: mais })
    : t("cardapio.casa.inicio.heroi.nomeEMais", { a: nomes[0], count: mais });
};
const frase = (texto) => t(texto.key, texto.params);
const apoioDe = (resultado) => plano(resultado.apoio.map(frase).join(" "));

/** Os mapas do cardapio da conceito (com um ajuste nos produtos ou nos grupos, quando o caso pede). */
function cardapioDoConceito({ ajustar = (lista) => lista, ajustarGrupos = (lista) => lista } = {}) {
  const grupos = ajustarGrupos(gruposDoConceito());
  const gruposPorId = new Map(grupos.map((item) => [item.id, item]));
  return { grupos, gruposPorId, produtos: ajustar(produtosDoConceito(gruposPorId)) };
}
/* Muda um produto pelo id; muda uma opcao pelo id. */
const comProduto = (id, mudanca) => (lista) => lista.map((item) => (item.id === id ? { ...item, ...mudanca(item) } : item));
const comOpcao = (id, mudanca) => (grupos) => grupos.map((item) => ({ ...item, modifiers: item.modifiers.map((opcaoAgora) => (opcaoAgora.id === id ? { ...opcaoAgora, ...mudanca } : opcaoAgora)) }));
const emSequencia =
  (...passos) =>
  (lista) =>
    passos.reduce((atual, passo) => passo(atual), lista);
/* O cardapio pronto: o Combo com preco e todo produto com foto (o Kuat continua pausado). */
const tudoPronto = (lista) => lista.map((item) => ({ ...item, priceCents: item.priceCents > 0 ? item.priceCents : 2990, imageUrl: item.imageUrl ?? `/f/${item.id}.jpg` }));
/* A categoria Bebidas desligada (bloqueia o Kuat, o unico dela). */
const bebidasDesligada = comProduto("p-kuat", (item) => ({ category: { ...item.category, isActive: false } }));

/* ------------------------------ as contas -------------------------------- */

test("a busca junta as grafias de pizzaria e ignora acento, caixa e espaco duplo, sem inventar outras", () => {
  assert.equal(acabou.grafia(MUCARELA), "mussarela");
  assert.equal(acabou.grafia("MUSSARELA"), "mussarela");
  assert.equal(acabou.grafia("  Calabreza   "), "calabresa");
  assert.equal(acabou.grafia("catupiri"), "catupiry");
  assert.equal(acabou.grafia("Catupiry"), "catupiry");
  assert.deepEqual(acabou.palavrasDaBusca("  borda   de  CHEDDAR "), ["borda", "de", "cheddar"]);
  assert.deepEqual(acabou.palavrasDaBusca("   "), []);
  assert.notEqual(acabou.grafia("calabrezza"), "calabresa", "a grafia que a conceito nao junta continua outra");
});

test("calabresa acha 5 itens (o produto, o sabor nas 3 listas e a borda); calabrezza nao acha nada", () => {
  const { produtos, gruposPorId } = cardapioDoConceito();
  const itens = acabou.itensDaLente({ produtos, gruposPorId });

  const achados = acabou.achar(itens, "calabresa");
  assert.deepEqual(
    achados.map((item) => [item.tipo, item.nome, acabou.quantosDoItem(item)]),
    [
      ["produto", "Calabresa acebolada", 1],
      ["sabor", "Calabresa", 3],
      ["opcao", "Borda de calabresa", 1],
    ],
  );
  assert.equal(acabou.contaDosAchados(achados), 5, "ACHADOS - 5");
  const sabor = achados.find((item) => item.tipo === "sabor");
  assert.deepEqual(acabou.nomesDasListas(sabor, produtos, gruposPorId), ["Tradicional Grande", "Tradicional Pequena", "Calzone tradicional"]);
  assert.deepEqual(acabou.nomesDosGrupos(achados.find((item) => item.tipo === "opcao")), ["Bordas"]);
  assert.equal(acabou.aPausar(achados).total, 5, "Pausar os 5");
  assert.deepEqual(acabou.aPausar(achados).produtos.map((item) => item.id), ["p-cal"]);
  assert.deepEqual(acabou.aPausar(achados).celulas.map((celula) => celula.opcao.id), ["g-gra-cal", "g-peq-cal", "g-czn-cal", "b-cal"]);

  assert.equal(acabou.contaDosAchados(acabou.achar(itens, "  CALABREZA ")), 5, "calabreza e calabresa sao a mesma, sem caixa nem espaco");
  assert.equal(acabou.achar(itens, "calabrezza").length, 0, "calabrezza nao e grafia da conceito");
  assert.deepEqual(acabou.achar(itens, "molho").map((item) => item.nome), ["Calabresa"], "o sabor acha pelo recheio");
  for (const termo of ["mussarela", "mucarela", MUCARELA]) assert.deepEqual(acabou.achar(itens, termo).map((item) => item.nome), [MUCARELA], termo);
  assert.deepEqual(acabou.achar(itens, "catupiri").map((item) => item.nome), ["Frango com Catupiry"]);
  assert.deepEqual(acabou.achar(itens, "borda cheddar").map((item) => item.nome), ["Borda de cheddar"], "cada palavra tem de estar la");
});

test("os pausados agora: 3 linhas (o produto, o sabor em 2 listas e a borda); a volta pega o que esta pausado", () => {
  const { produtos, gruposPorId } = cardapioDoConceito();
  const itens = acabou.itensDaLente({ produtos, gruposPorId });
  const pausados = acabou.pausados(itens);
  assert.deepEqual(pausados.map((item) => item.nome), ["Kuat 2 litros", ALHO_PORO, "Borda de cheddar"], "PAUSADOS AGORA - 3");
  const alho = pausados[1];
  assert.equal(acabou.itemLigado(alho), false);
  const volta = acabou.aVoltar(pausados);
  assert.deepEqual(volta.produtos.map((item) => item.id), ["p-kuat"]);
  assert.deepEqual(volta.celulas.map((celula) => celula.opcao.id), ["g-gra-alho", "g-peq-alho", "b-che"], "o sabor volta so onde estava pausado");
  assert.deepEqual(acabou.itemDaCelula(volta.celulas[0], true), {
    entity: "modifier",
    id: "g-gra-alho",
    groupId: "g-gra",
    name: ALHO_PORO,
    before: { isActive: false },
    after: { isActive: true },
  });
  /* A lista desta visita guarda quem ja esteve pausado (a chave nao some da mao). */
  const vistos = new Set(pausados.map((item) => item.chave).concat("p:p-cal"));
  assert.deepEqual(acabou.linhasDosPausados(itens, vistos).map((item) => item.nome), ["Calabresa acebolada", "Kuat 2 litros", ALHO_PORO, "Borda de cheddar"]);
});

test("o bloqueio vence a pausa: o produto bloqueado nao conta como pausado nem volta a vender (a conta de Produtos)", () => {
  const { produtos, gruposPorId } = cardapioDoConceito({ ajustar: bebidasDesligada });
  const conta = contaDe(produtos, gruposPorId);
  const fontes = { porProduto: conta.porProduto, views: new Map() };
  const bloqueados = acabou.produtosBloqueados(produtos, fontes);
  assert.ok(bloqueados.has("p-kuat"), "a categoria desligada bloqueia o Kuat");
  assert.ok(bloqueados.has("p-combo"), "sem preco tambem e nao vende");
  assert.equal(bloqueados.has("p-calzone"), false, "sem foto vende");
  assert.equal(acabou.produtoBloqueado("p-01", { porProduto: conta.porProduto, views: new Map([["p-01", { state: { state: "BLOCKED" } }]]) }), true, "o estado de venda BLOCKED tambem");

  const itens = acabou.itensDaLente({ produtos, gruposPorId, bloqueados });
  assert.deepEqual(acabou.pausados(itens).map((item) => item.nome), [ALHO_PORO, "Borda de cheddar"], "o Kuat pausado e bloqueado nao e pausado agora");
  const comOKuatVisto = acabou.linhasDosPausados(itens, new Set(["p:p-kuat"]));
  assert.deepEqual(acabou.aVoltar(comOKuatVisto).produtos.map((item) => item.id), [], "nem volta a vender pelo Voltar todos");
});

test("os nomes do retorno no lugar vao curtos e sem repetir depois de encurtar", () => {
  const grande = "Pizza Tradicional Grande (8 pedacos) - 1 ou 2 sabores";
  const outroTamanho = "Pizza Tradicional Grande (8 pedacos) - 3 sabores";
  assert.deepEqual(acabou.nomesDaFrase([grande, outroTamanho, "Kuat 2 litros"]), { nomes: ["Pizza Tradicional Grande", "Kuat 2 litros"], mais: 0 });
  assert.deepEqual(acabou.nomesDaFrase(["A", "B", "C", "D"]), { nomes: ["A", "B"], mais: 2 });
  assert.deepEqual(acabou.nomesDaFrase(["A", "B", "C"], 1), { nomes: ["A"], mais: 2 });
});

test("o Desfazer do gesto: as entradas do lote e do catalogo depois da marca, com a acao e a frase dele", () => {
  const gesto = { acao: "pausar", desde: 7, produtos: ["p-cal"], opcoes: ["g-gra-cal", "b-cal"], rotulo: "cardapio.casa.inicio.acabou.historico.pausouComTermo" };
  const lote = (id, action, ids) => ({ id, kind: "bulk", bulk: { action, items: ids.map((productId) => ({ productId })) }, status: "open", at: 1 });
  const lista = (id, key, ids, ativo) => ({ id, kind: "catalog", catalog: { label: { key }, undoable: true, items: ids.map((item) => ({ entity: "modifier", id: item, after: { isActive: ativo } })) }, status: "open", at: 1 });
  const entradas = [
    lista(11, gesto.rotulo, ["g-gra-cal", "b-cal"], true),
    lista(10, gesto.rotulo, ["g-gra-cal", "b-cal"], false),
    lote(9, "pause", ["p-cal"]),
    lote(8, "resume", ["p-cal"]),
    lote(6, "pause", ["p-cal"]),
  ];
  assert.deepEqual(acabou.entradasDoGesto(entradas, gesto).map((item) => item.id), [9, 10], "a mais antiga depois da marca, da mesma acao");
  assert.deepEqual(acabou.entradasDoGesto(entradas, { ...gesto, acao: "voltar" }).map((item) => item.id), [8, 11]);
  assert.deepEqual(acabou.entradasDoGesto(entradas, { ...gesto, desde: 11 }), []);
});

test("o heroi diz o que a prontidao diz, com o texto exato da conceito", () => {
  const { produtos, gruposPorId } = cardapioDoConceito();

  /* Com o que nao vende. */
  const conta = contaDe(produtos, gruposPorId);
  assert.equal(conta.pronto, 58);
  assert.equal(conta.total, 61);
  const comBloqueio = heroi.heroiDoInicio({ prontidao: conta, produtos, temProdutos: true, pausados: 3, juntar });
  assert.equal(comBloqueio.tipo, "falta");
  assert.equal(comBloqueio.pronto, conta.pronto, "a manchete e a fracao da prontidao");
  assert.equal(comBloqueio.total, conta.total);
  assert.equal(frase(comBloqueio.manchete), "58 de 61 produtos prontos na loja.");
  assert.equal(apoioDe(comBloqueio), pt("Combo X-Egg n[a~]o vende: falta o pre[c,]o. Calzone e Kuat 2 litros vendem sem foto."));
  assert.equal(plano(frase(comBloqueio.lider.texto)), pt("Pr[o']ximo: p[o^]r pre[c,]o em Combo X-Egg [->]"));
  assert.equal(frase(comBloqueio.lider.curto), pt("Pr[o']ximo: p[o^]r pre[c,]o [->]"), "o rotulo curto, sem o nome");
  assert.equal(comBloqueio.lider.cabeNoPalco, true);
  assert.equal(comBloqueio.lider.tipo, "preco");
  assert.equal(comBloqueio.lider.pendencia, "p:p-combo:sem-preco", "o lider conserta a primeira linha de O que falta");
  assert.deepEqual(comBloqueio.miniaturas, ["p-combo", "p-calzone", "p-kuat"], "ate 3 miniaturas: os produtos que a frase cita");
  assert.ok(comBloqueio.apoio.some((texto) => String(texto.params?.nomes ?? "").includes(HIFEN_COLADO) || String(texto.params?.nome ?? "").includes(HIFEN_COLADO)), "o nome com hifen vai colado (nunca parte a palavra)");

  /* So foto faltando. */
  const comPreco = comProduto("p-combo", () => ({ priceCents: 2990 }))(produtos);
  const contaComPreco = contaDe(comPreco, gruposPorId);
  const soFoto = heroi.heroiDoInicio({ prontidao: contaComPreco, produtos: comPreco, temProdutos: true, pausados: 3, juntar });
  assert.equal(frase(soFoto.manchete), "59 de 61 produtos prontos na loja.");
  assert.equal(apoioDe(soFoto), "Calzone e Kuat 2 litros vendem, mas sem foto.");
  assert.equal(plano(frase(soFoto.lider.texto)), pt("Pr[o']ximo: p[o^]r foto em Calzone [->]"));

  /* Completo, com os 3 pausados da conceito (Kuat, Alho Poro nas 2 listas e Borda de cheddar), contados pela conta da bandeja. */
  const completo = tudoPronto(produtos);
  const contaCompleta = contaDe(completo, gruposPorId);
  const bloqueados = acabou.produtosBloqueados(completo, { porProduto: contaCompleta.porProduto, views: new Map() });
  const pausadosDaBandeja = acabou.pausados(acabou.itensDaLente({ produtos: completo, gruposPorId, bloqueados }));
  assert.deepEqual(pausadosDaBandeja.map((item) => item.nome), ["Kuat 2 litros", ALHO_PORO, "Borda de cheddar"], "os 3 da conceito: produto, sabor e opcao");
  const pronto = heroi.heroiDoInicio({ prontidao: contaCompleta, produtos: completo, temProdutos: true, pausados: pausadosDaBandeja.length, juntar });
  assert.equal(pronto.tipo, "pronto");
  assert.equal(frase(pronto.manchete), pt("Os 61 produtos est[a~]o prontos na loja."));
  assert.equal(frase(pronto.apoio), pt("3 est[a~]o pausados agora. O resto est[a'] [a`] venda."));
  assert.equal(pronto.lider, undefined);

  /* Vazio e tudo fora: nao ha o que medir. */
  assert.equal(heroi.heroiDoInicio({ prontidao: { pronto: 0, total: 0, pendencias: [] }, produtos: [], temProdutos: false, pausados: 0, juntar }).tipo, "vazio");
  assert.equal(heroi.heroiDoInicio({ prontidao: { pronto: 0, total: 0, pendencias: [] }, produtos, temProdutos: true, pausados: 0, juntar }).tipo, "fora");
});

test("o heroi: quem vende antes de quem esta pausado; todos pausados dizem 'esta pausado'; o compacto diz um nome so", () => {
  const { produtos, gruposPorId } = cardapioDoConceito();
  const completo = tudoPronto(produtos);

  /* Os 3 sem descricao estao pausados (o caso da bancada): a frase nunca diz que vendem. */
  const pausadosSemDescricao = completo.map((item) => (["p-kuat", "p-01", "p-02"].includes(item.id) ? { ...item, description: null, isAvailable: false } : item));
  const soPausados = heroi.heroiDoInicio({ prontidao: contaDe(pausadosSemDescricao, gruposPorId), produtos: pausadosSemDescricao, temProdutos: true, pausados: 5, juntar });
  assert.equal(soPausados.tipo, "falta");
  assert.equal(apoioDe(soPausados), pt("Kuat 2 litros, Produto 01 e mais 1 est[a~]o pausados e sem descri[c,][a~]o."));
  assert.equal(plano(frase(soPausados.lider.texto)), pt("Pr[o']ximo: escrever a descri[c,][a~]o de Kuat 2 litros [->]"));

  /* Um pausado (Kuat) e um que vende (Produto 01), os dois sem foto: quem vende vem antes, na frase e no lider. */
  const misto = completo.map((item) => (item.id === "p-kuat" || item.id === "p-01" ? { ...item, imageUrl: null } : item));
  const comMisto = heroi.heroiDoInicio({ prontidao: contaDe(misto, gruposPorId), produtos: misto, temProdutos: true, pausados: 3, juntar });
  assert.equal(apoioDe(comMisto), "Produto 01 e Kuat 2 litros vendem, mas sem foto.");
  assert.equal(plano(frase(comMisto.lider.texto)), pt("Pr[o']ximo: p[o^]r foto em Produto 01 [->]"));
  assert.deepEqual(comMisto.miniaturas, ["p-01", "p-kuat"]);

  /* O compacto: um nome so antes do "e mais" (a frase cabe em 2 linhas a 360). */
  const conta = contaDe(produtos, gruposPorId);
  const compacto = heroi.heroiDoInicio({ prontidao: conta, produtos, temProdutos: true, pausados: 3, juntar, nomesNaFrase: 1 });
  assert.equal(apoioDe(compacto), pt("Combo X-Egg n[a~]o vende: falta o pre[c,]o. Calzone e mais 1 vendem sem foto."));

  /* O nome longo demais para a pilula de uma linha so do palco: o rotulo curto. */
  const nomeLongo = "Pizza Calabresa com Catupiry e Borda Recheada Familia";
  const longo = comProduto("p-combo", () => ({ name: nomeLongo }))(produtos);
  const comNomeLongo = heroi.heroiDoInicio({ prontidao: contaDe(longo, gruposPorId), produtos: longo, temProdutos: true, pausados: 3, juntar });
  assert.equal(comNomeLongo.lider.cabeNoPalco, false);
});

test("O que falta: os tres grupos na ordem, o conserto de cada regra, a porta do inventario e a contagem por produto", () => {
  const { produtos, gruposPorId } = cardapioDoConceito();
  const conta = contaDe(produtos, gruposPorId);
  const naConta = falta.gruposDaFalta(conta.pendencias);
  assert.deepEqual(
    naConta.map((item) => [item.nivel, item.pendencias.map((pendencia) => pendencia.id).join(",")]),
    [
      ["naoVende", "p:p-combo:sem-preco"],
      ["completar", "p:p-calzone:sem-foto,p:p-kuat:sem-foto"],
    ],
  );
  assert.equal(falta.linhasDaFalta(naConta), 3, "3 linhas");
  assert.equal(falta.produtosDaFalta(naConta.flatMap((item) => item.pendencias)), 3, "3 produtos");

  /* O Calzone sem foto e sem descricao conta 1 em "Falta completar" (A1: um produto conta 1 vez por faixa). */
  const semDescricao = comProduto("p-calzone", () => ({ description: null }))(produtos);
  const completar = falta.gruposDaFalta(contaDe(semDescricao, gruposPorId).pendencias).find((item) => item.nivel === "completar");
  assert.equal(completar.pendencias.length, 3, "uma linha por pendencia");
  assert.equal(falta.produtosDaFalta(completar.pendencias), 2, "Calzone e Kuat");

  /* A frase de cada regra, como a conta escreve (o rotulo do conserto sai dela). */
  const TEXTO_DA_REGRA = {
    "no-price": "semPreco",
    "flavor-no-price": "saborSemPreco",
    "no-prep-time": "semTempo",
    "no-image": "semFoto",
    "no-description": "semDescricao",
    "category-inactive": "categoriaDesligada",
    "station-inactive": "pracaDesligada",
    "no-station": "nenhumaPraca",
    "group-empty": "grupoSemOpcao",
    "no-sku": "semCodigo",
  };
  const pendencia = (regra, nivel, alvo, conserto) => ({
    id: `${regra}:${alvo.id}`,
    nivel,
    regra,
    alvo,
    produtos: [alvo.id],
    conserto,
    texto: { key: `cardapio.casa.completude.texto.${TEXTO_DA_REGRA[regra]}`, params: { nome: "Bordas", count: 1 } },
  });
  const ordem = falta.gruposDaFalta([
    pendencia("no-image", "completar", { tipo: "produto", id: "a" }, { tipo: "campo", campo: "foto" }),
    pendencia("no-sku", "organizacao", { tipo: "filial", id: "*" }, { tipo: "ir", destino: { area: "produtos" } }),
    pendencia("no-prep-time", "confira", { tipo: "produto", id: "b" }, { tipo: "campo", campo: "tempo" }),
    pendencia("no-price", "naoVende", { tipo: "produto", id: "c" }, { tipo: "campo", campo: "preco" }),
  ]);
  assert.deepEqual(ordem.map((item) => item.nivel), ["naoVende", "confira", "completar"], "organizacao nunca e linha daqui");

  const acao = (p) => falta.acaoDaPendencia(p)?.tipo ?? null;
  assert.equal(acao(pendencia("no-price", "naoVende", { tipo: "produto", id: "c" }, { tipo: "campo", campo: "preco" })), "preco");
  assert.equal(acao(pendencia("flavor-no-price", "completar", { tipo: "sabor", id: "o", grupo: "g" }, { tipo: "campo", campo: "preco" })), "precoDoSabor");
  assert.equal(acao(pendencia("no-prep-time", "confira", { tipo: "produto", id: "b" }, { tipo: "campo", campo: "tempo" })), "tempo");
  assert.equal(acao(pendencia("no-image", "completar", { tipo: "produto", id: "a" }, { tipo: "campo", campo: "foto" })), "foto");
  assert.equal(acao(pendencia("no-description", "completar", { tipo: "produto", id: "a" }, { tipo: "campo", campo: "descricao" })), "abrir");
  assert.equal(acao(pendencia("category-inactive", "naoVende", { tipo: "categoria", id: "k" }, { tipo: "ligar", entidade: "categoria", id: "k" })), "ligar");
  assert.equal(acao(pendencia("station-inactive", "naoVende", { tipo: "praca", id: "bar" }, { tipo: "ligar", entidade: "praca", id: "bar" })), "ligar");
  assert.equal(acao(pendencia("no-station", "naoVende", { tipo: "filial", id: "*" }, { tipo: "ir", destino: { area: "producao" } })), "ir");
  assert.equal(acao(pendencia("group-empty", "naoVende", { tipo: "grupo", id: "g" }, { tipo: "ir", destino: { area: "complementos", grupo: "g" } })), "ir");

  const { REGRAS } = loadComponent("features/cardapio/model/completude.ts");
  for (const regra of REGRAS) {
    const porta = falta.PORTA_DO_CONSERTO[regra]?.["data-inv"] ?? "";
    assert.ok(porta.split(" ").includes("A1"), `${regra}: o conserto e a faixa de saude clicavel (A1)`);
  }
  assert.equal(falta.PORTA_DO_CONSERTO["category-inactive"]["data-inv"], "T1.categoria-desligada A1");
  assert.equal(falta.PORTA_DO_CONSERTO["no-image"]["data-inv"], "T1.sem-foto A1");
});

function chavesDe(no, prefixo = "") {
  if (typeof no !== "object" || no === null) return [prefixo];
  return Object.entries(no).flatMap(([chave, valor]) => chavesDe(valor, prefixo ? `${prefixo}.${chave}` : chave));
}

test("as frases da conceito, exatas, no catalogo pt-BR; o en-US tem as mesmas chaves", () => {
  const R = "cardapio.casa.inicio.";
  assert.equal(t(`${R}pergunta`), pt("O card[a']pio est[a'] pronto para vender?"));
  assert.equal(t(`${R}heroi.olho`), pt("No card[a']pio agora"));
  assert.equal(t(`${R}heroi.mancheteVazio`), pt("Seu card[a']pio ainda est[a'] vazio."));
  assert.equal(t(`${R}heroi.apoioVazio`), pt("Crie o primeiro produto ou traga o card[a']pio de uma planilha, de uma foto ou do iFood."));
  assert.equal(t(`${R}heroi.criarPrimeiro`), "Criar o primeiro produto");
  assert.equal(t(`${R}heroi.trazerCardapio`), pt("Trazer card[a']pio"));
  assert.equal(t(`${R}heroi.trazerDoIfood`), pt("Trazer do iFood [>]"));
  assert.equal(t(`${R}heroi.proximoCurto.descricao`), pt("Pr[o']ximo: escrever a descri[c,][a~]o [->]"));
  assert.equal(t(`${R}heroi.pausadosSemFoto`, { count: 1, nomes: "Kuat 2 litros" }), pt("Kuat 2 litros est[a'] pausado e sem foto."));
  assert.equal(t(`${R}acabou.titulo`), "O que acabou?");
  assert.equal(t(`${R}acabou.marcador`), "Ex.: calabresa, kuat, borda de cheddar");
  assert.equal(t(`${R}acabou.marcadorCurto`), "Ex.: calabresa, kuat", "o exemplo do celular cabe a 320");
  assert.equal(t(`${R}acabou.nadaPausado`), "Nada pausado agora.");
  assert.equal(t(`${R}acabou.pausadosAgora`, { count: 3 }), pt("Pausados agora [.] 3"));
  assert.equal(t(`${R}acabou.achados`, { count: 5 }), pt("Achados [.] 5"));
  assert.equal(t(`${R}acabou.nadaAchado`, { termo: "calabrezza" }), pt("Nada com [<<]calabrezza[>>]. Confira a escrita ou busque pelo recheio."));
  assert.equal(t(`${R}acabou.saborEmListas`, { count: 2, lista: "x" }), "sabor em 2 listas");
  assert.equal(
    t(`${R}acabou.saborNasListas`, { count: 3, listas: "Tradicional Grande, Tradicional Pequena e Calzone tradicional" }),
    "sabor em 3 listas: Tradicional Grande, Tradicional Pequena e Calzone tradicional",
  );
  assert.equal(t(`${R}acabou.opcaoEm`, { grupos: "Bordas" }), pt("op[c,][a~]o em Bordas"));
  assert.equal(t(`${R}acabou.pausaNasListas`, { count: 3 }) + " " + t(`${R}acabou.useSabores`), pt("Pausa nas 3 listas. Para pausar numa s[o'], use Sabores [>]"));
  assert.equal(t(`${R}acabou.pausarOs`, { count: 5 }), "Pausar os 5");
  assert.equal(t(`${R}acabou.voltarTodos`, { count: 3 }), "Voltar todos a vender (3)");
  assert.equal(t(`${R}acabou.perguntaVoltar`, { count: 3 }), "Voltar os 3 a vender agora?");
  assert.equal(t(`${R}acabou.simVoltar`, { count: 3 }), "Sim, voltar os 3");
  assert.equal(t(`${R}acabou.manterPausados`), "Manter pausados");
  assert.equal(t(`${R}acabou.resultado.pausou`, { count: 5, termo: "calabresa" }), "Pausou 5 itens com calabresa.");
  assert.equal(t(`${R}falta.titulo`), "O que falta");
  assert.equal(t(`${R}falta.contagem`, { count: 3 }), pt("3 produtos com pend[e^]ncia"));
  assert.equal(t(`${R}falta.nada`), pt("Nada falta. Tudo o que est[a'] no card[a']pio pode ser vendido."));
  assert.equal(t(`${R}falta.verTodos`), pt("Ver todos em Produtos [>]"));

  const pt1 = chavesDe(ler(catalogo, "cardapio.casa.inicio")).sort();
  const en1 = chavesDe(ler(catalogoEn, "cardapio.casa.inicio")).sort();
  assert.ok(pt1.length > 120, `o ramo do Inicio tem ${pt1.length} chaves`);
  assert.deepEqual(en1, pt1, "pt-BR e en-US com as mesmas chaves (plural _one/_other nos dois)");
  for (const chave of pt1.filter((c) => c.endsWith("_one"))) assert.ok(pt1.includes(chave.replace(/_one$/, "_other")), `${chave} sem o _other`);
});

/* ---------------------------- a casa falsa ------------------------------- */

let casa;

/**
 * A casa falsa: os dados da conceito (com `ajustar`/`ajustarGrupos`), numa
 * lente (`lente`), e as acoes que gravam no historico como as de verdade. As
 * recusas sao pedidas pelo teste em `casa.falhas`: `lote` e `catalogo`
 * ("ocupado" = nem saiu; ou { recusar: ids, motivo }), `preco` (o lote de
 * preco recusado), `segurar` (o lote do servidor espera esta promessa) e
 * `desfazer` ("recusa" ou "rede").
 */
function novaCasa({ pode = true, chegada = {}, ajustar = (lista) => lista, ajustarGrupos = (lista) => lista, lente = null } = {}) {
  const grupos = ajustarGrupos(gruposDoConceito());
  const rascunhos = new Map();
  const nova = {
    chamadas: { runServer: [], runMany: [], patch: [], patchMany: [], desfazerVarios: [], idas: [], aberturas: [], falhas: [], soltas: [] },
    falhas: { lote: null, catalogo: null, preco: false, segurar: null, desfazer: null },
    data: null,
    prontidao: null,
    actions: {
      setAvailability: async () => true,
      setPrice: async () => true,
      setField: async () => true,
      setImage: async () => true,
      errorOf: () => null,
      shortErrorOf: () => null,
      isPending: () => false,
    },
    bulk: {
      enabled: true,
      busy: null,
      errorKeys: [],
      hasErrors: false,
      errorOf: () => null,
      clearErrors: () => undefined,
      /* O lote do servidor (atomico, nao otimista): o que passou muda e entra no historico; o recusado volta em keepIds. */
      runServer: async (acao, lista) => {
        nova.chamadas.runServer.push([acao, lista.map((item) => item.id).join(",")]);
        if (nova.falhas.segurar) await nova.falhas.segurar;
        const falha = nova.falhas.lote;
        if (falha === "ocupado") return null;
        const recusados = new Set(falha?.recusar ?? []);
        const aceitos = lista.filter((item) => !recusados.has(item.id));
        if (aceitos.length) {
          const ids = new Set(aceitos.map((item) => item.id));
          nova.mudarProdutos((item) => (ids.has(item.id) ? { ...item, isAvailable: acao === "resume" } : item));
          nova.registrar({ kind: "bulk", bulk: { action: acao, items: aceitos.map((item) => ({ productId: item.id, productName: item.name, before: {}, after: {} })) } });
        }
        const keepIds = lista.filter((item) => recusados.has(item.id)).map((item) => item.id);
        return { keepIds, lines: keepIds.length ? [{ key: "cardapio.bulk.failed", tone: "bad", params: { reason: falha.motivo } }] : [] };
      },
      /* O lote de um produto (preco, tempo, categoria): so muda depois do servidor. */
      runMany: async (acao, lista, valor, alvo) => {
        nova.chamadas.runMany.push([acao, lista.map((item) => item.id).join(","), lista.map((item) => valor(item)).join(","), alvo ?? null]);
        if (nova.falhas.preco && acao === "price") {
          return { keepIds: lista.map((item) => item.id), lines: [{ tone: "bad", key: "cardapio.bulk.failed", params: { reason: "Sem rede" } }] };
        }
        const ids = new Set(lista.map((item) => item.id));
        if (acao === "price") nova.mudarProdutos((item) => (ids.has(item.id) ? { ...item, priceCents: Number(valor(item)) } : item));
        nova.registrar({ kind: "bulk", bulk: { action: acao, items: lista.map((item) => ({ productId: item.id, productName: item.name, before: {}, after: {} })) } });
        return { keepIds: [], lines: [] };
      },
    },
    catalog: {
      patch: async (alvo, antes, depois, campo) => {
        nova.chamadas.patch.push([alvo.entity, alvo.id, JSON.stringify(depois), campo]);
        return true;
      },
      /* O lote de catalogo: cada item vai, o historico ganha uma entrada com a frase (e o count, como o de verdade); o recusado volta em failed. */
      patchMany: async (itens, rotulo) => {
        nova.chamadas.patchMany.push([itens.map((item) => `${item.id}:${item.after.isActive ?? item.after.priceCents}`).join(","), rotulo.key, JSON.stringify(rotulo.params)]);
        const falha = nova.falhas.catalogo;
        if (falha === "ocupado") return null;
        const recusados = new Set(falha?.recusar ?? []);
        const aceitos = itens.filter((item) => !recusados.has(item.id));
        if (aceitos.length) {
          nova.mudarOpcoes(aceitos);
          nova.registrar({ kind: "catalog", catalog: { label: { ...rotulo, params: { ...rotulo.params, count: aceitos.length } }, items: aceitos, undoable: true } });
        }
        const failed = itens.filter((item) => recusados.has(item.id));
        return { failed, reason: failed.length ? falha.motivo : null };
      },
      errorOf: () => null,
      isPending: () => false,
    },
    historico: {
      entries: [],
      desfazer: () => undefined,
      desfazerVarios: async (entradas) => {
        nova.chamadas.desfazerVarios.push(entradas.map((item) => item.id));
        const ids = new Set(entradas.map((item) => item.id));
        if (nova.falhas.desfazer === "rede") return { desfeitas: 0, recusadas: [], falharam: entradas.map((item) => item.id) };
        if (nova.falhas.desfazer === "recusa") {
          nova.historico.entries = nova.historico.entries.map((item) => (ids.has(item.id) ? { ...item, status: "refused" } : item));
          return { desfeitas: 0, recusadas: entradas.map((item) => item.id), falharam: [] };
        }
        for (const entrada of entradas) {
          if (entrada.bulk) {
            const doLote = new Set(entrada.bulk.items.map((item) => item.productId));
            nova.mudarProdutos((item) => (doLote.has(item.id) ? { ...item, isAvailable: entrada.bulk.action !== "resume" ? true : false } : item));
          }
          if (entrada.catalog) nova.mudarOpcoes(entrada.catalog.items.map((item) => ({ ...item, after: item.before })));
        }
        nova.historico.entries = nova.historico.entries.map((item) => (ids.has(item.id) ? { ...item, status: "done" } : item));
        return { desfeitas: entradas.length, recusadas: [], falharam: [] };
      },
    },
    vitrine: { categorias: [] },
    pode: { ver: true, editar: pode, verEstoque: true, editarEstoque: true, marcas: true, verConfig: true, editarConfig: true, canais: true },
    conexoes: [],
    lojaDaLente: { id: lente?.marca ?? null, nome: lente?.nome ?? "Caserita", todas: false, cor: null },
    largura: "larga",
    alturaBaixa: { ate959: false, ate860: false, ate799: false },
    lugar: { area: "inicio", pagina: null, produto: null, bloco: null, agrupar: null, filtro: null, ordem: "loja", lista: null, grupo: null, categoria: null, conexao: null },
    chegada: { veioDe: null, foco: null, serie: null, miniatura: null, realcar: null, termo: null, doProduto: null, ...chegada },
    ir: (destino, opcoes) => nova.chamadas.idas.push([JSON.stringify(destino), JSON.stringify(opcoes?.chegada ?? null)]),
    abrirProduto: (id, opcoes) => nova.chamadas.aberturas.push([id, opcoes?.foco ?? null]),
    fecharProduto: () => undefined,
    preCarregar: () => undefined,
    irPeloToque: () => undefined,
    coluna: {
      objeto: "loja",
      conexaoDaFicha: null,
      escolher: () => undefined,
      recolhida: false,
      setRecolhida: () => undefined,
      marca: null,
      marcar: () => undefined,
      categoriaSeguida: null,
      seguirCategoria: () => undefined,
      previa: null,
      setPrevia: () => undefined,
      blocoAVista: null,
      setBlocoAVista: () => undefined,
      visita: 1,
    },
    gravacao: {
      estado: "ok",
      hora: null,
      falhas: [],
      terminando: false,
      saida: null,
      registrarTentativa: () => () => undefined,
      /* A falha por fora no selo: o teste le quem registrou e quem soltou. */
      registrarFalha: (chave, nome) => {
        nova.chamadas.falhas.push([chave, nome]);
        return () => nova.chamadas.soltas.push(chave);
      },
      acompanhar: async (trabalho) => trabalho(),
    },
    rascunhos: { registrar: () => () => undefined },
    campos: {
      lerRascunho: (chave) => rascunhos.get(chave),
      guardarRascunho: (chave, valor) => (valor === undefined ? rascunhos.delete(chave) : rascunhos.set(chave, valor)),
      focar: (chave) => {
        const alvo = document.querySelector(`[data-campo="${chave}"]`);
        const foco = alvo && alvo.matches("input, button") ? alvo : alvo?.querySelector("input, button");
        foco?.focus();
      },
    },
    busca: { aberta: false, abrir: () => undefined, fechar: () => undefined },
    registrar(entrada) {
      const id = (nova.historico.entries[0]?.id ?? 0) + 1;
      nova.historico.entries = [{ id, at: Date.now(), status: "open", productId: "", productName: "", before: {}, after: {}, ...entrada }, ...nova.historico.entries];
    },
    montarDados(produtos, gruposAgora) {
      const gruposPorId = new Map(gruposAgora.map((item) => [item.id, item]));
      const views = new Map([...saleStates(produtos, gruposAgora, PRACAS)].map(([id, state]) => [id, { state }]));
      const marca = lente?.marca ?? null;
      /* O recorte da lente: numa marca, so o produto cuja categoria e dela (o sem categoria fica fora do recorte e dentro da conta). */
      const daLente = marca ? produtos.filter((item) => (item.category?.brands ?? []).some((ligacao) => ligacao.brandId === marca)) : produtos;
      nova.data = {
        lens: { enabled: Boolean(marca), activeBrandId: marca, brands: [{ id: "none", name: "Caserita" }], canManage: true },
        products: daLente,
        allProducts: produtos,
        categories: CATEGORIAS,
        allCategories: CATEGORIAS,
        stations: PRACAS,
        groupsById: gruposPorId,
        views,
        sources: [],
        hasData: true,
      };
      nova.prontidao = contaDe(produtos, gruposPorId, lente ?? LENTE_DA_CASERITA);
    },
    mudarProdutos(mudar) {
      nova.montarDados(nova.data.allProducts.map(mudar), [...nova.data.groupsById.values()]);
    },
    mudarOpcoes(itens) {
      const porId = new Map(itens.map((item) => [item.id, item]));
      const gruposAgora = [...nova.data.groupsById.values()].map((item) => ({
        ...item,
        modifiers: item.modifiers.map((opcaoAgora) => (porId.has(opcaoAgora.id) ? { ...opcaoAgora, ...porId.get(opcaoAgora.id).after } : opcaoAgora)),
      }));
      nova.montarDados(nova.data.allProducts, gruposAgora);
    },
  };
  const gruposPorId = new Map(grupos.map((item) => [item.id, item]));
  nova.montarDados(ajustar(produtosDoConceito(gruposPorId)), grupos);
  return nova;
}

const contextoFalso = {
  useCasa: () => casa,
  useCasaSeHouver: () => casa,
  useSegundaOnda: () => true,
  CasaProvedor: ({ children }) => children,
};
const formatadores = loadComponent("ui/formatters.ts", { "react-i18next": i18nFalso });
formatadores.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
/* O registro de envio de foto da casa, o mesmo objeto para a tela e para o teste (a foto que nao sobe e escrita nele). */
const envios = loadComponent("features/cardapio/casa/envios-de-foto.ts");
const FRONTEIRAS = {
  "../../casa-contexto": contextoFalso,
  "../../casa-registro": { areaDe: (id) => ({ id, tom: "brand", rotulo: `cardapio.casa.${id}.rotulo`, pergunta: `cardapio.casa.${id}.pergunta` }) },
  "../../envios-de-foto": envios,
  "../../../../../ui/formatters": formatadores,
  "../../../../../auth/use-auth": { useAuth: () => ({ token: "tk" }) },
  "../../../../../lib/api": { api: { channelPrices: async () => ({ products: [] }) } },
  "@tanstack/react-query": {
    useQueries: ({ combine }) => combine([]),
    useQueryClient: () => ({ invalidateQueries: async () => undefined, setQueryData: () => undefined }),
  },
  "react-i18next": i18nFalso,
};
const { InicioDaCasa } = loadComponent("features/cardapio/casa/areas/inicio/InicioDaCasa.tsx", FRONTEIRAS);
const { desfazerDoResultado } = loadComponent("features/cardapio/casa/areas/inicio/use-acabou.ts", FRONTEIRAS);
/* Os tres pontos de entrada que a casa carrega: o `default` do palco e do celular (casa-registro.ts) e o da camada 1 (CardapioCasa.tsx). */
const PalcoFalso = ({ titulo, pergunta, notas, children, area }) =>
  React.createElement("section", { "data-casa-area": area }, React.createElement("h2", null, titulo), React.createElement("p", { className: "cda-teste-pergunta" }, pergunta), notas ?? null, children);
const PalcoInicio = loadComponent("features/cardapio/casa/areas/inicio/PalcoInicio.tsx", { ...FRONTEIRAS, "../../casa-pecas": { CasaPalco: PalcoFalso } }).default;
const CelularInicio = loadComponent("features/cardapio/casa/areas/inicio/CelularInicio.tsx", FRONTEIRAS).default;
const InicioNaCamadaUm = loadComponent("features/cardapio/casa/areas/inicio/InicioNaCamadaUm.tsx", FRONTEIRAS).default;

window.matchMedia = (consulta) => ({ matches: false, media: consulta, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined });

/** Monta com a casa de agora (sem criar outra): a troca de arvore na mesma visita. Desmontar duas vezes nao faz nada. */
async function remontar(t2, variante = "palco", Componente = InicioDaCasa, props = { variante }) {
  const montagem = await mount(Componente, props);
  let solto = false;
  const desmontar = async () => {
    if (solto) return;
    solto = true;
    await montagem.unmount();
  };
  t2.after(desmontar);
  return { ...montagem, unmount: desmontar };
}
async function montar(t2, opcoes = {}, variante = "palco") {
  casa = novaCasa(opcoes);
  return remontar(t2, variante);
}
const acabouDe = (raiz) => um(".cda-ini-bandeja--acabou", raiz);
const faltaDe = (raiz) => um(".cda-ini-bandeja--falta", raiz);
const busca = (raiz) => um('[data-campo="inicio.acabou"] input', raiz);
const linhasDe = (bandeja) => tudo(".cda-ini-linhas > .cda-ini-item", bandeja);
const nomeDa = (linha) => textoDe(um(".cdk-prow__nome", linha));
const segundaDa = (linha) => textoDe(um(".cdk-prow__segunda", linha));
const linhaChamada = (bandeja, nome) => linhasDe(bandeja).find((linha) => nomeDa(linha) === nome) ?? null;
/** O texto da recusa no lugar (sem o "Tentar de novo" que mora ao lado). */
const recusaDe = (raiz) => textoDe(um(".cda-ini-recusa > span", raiz));
const chaveDa = (linha) => um('[role="switch"], input[type="checkbox"]', linha);

/* ---------------------------- o comportamento ----------------------------- */

test("o estado do Desfazer do resultado: aberto, desfeito e recusado, pelas entradas do gesto", () => {
  assert.equal(desfazerDoResultado([]).estado, "nenhum");
  const aberta = { id: 1, at: 50, status: "open", kind: "bulk", bulk: { action: "pause", items: [{ productId: "a", productName: "A" }] } };
  const outra = { id: 2, at: 90, status: "open", kind: "catalog", catalog: { label: { key: "k" }, undoable: true, items: [{ name: "B" }] } };
  const resultado = desfazerDoResultado([aberta, outra]);
  assert.equal(resultado.estado, "aberto");
  assert.equal(resultado.desde, 90, "o pavio conta da gravacao mais nova");
  assert.equal(desfazerDoResultado([{ ...aberta, status: "done" }, { ...outra, status: "done" }]).estado, "desfeito");
  const recusado = desfazerDoResultado([{ ...aberta, status: "refused" }, outra]);
  assert.equal(recusado.estado, "recusado");
  assert.deepEqual(recusado.nomes, ["A"]);
});

test("o palco: o heroi da prontidao, os pausados agora com a chave e O que falta em grupos", async (t2) => {
  const tela = await montar(t2);
  const raiz = tela.element;
  assert.ok(um(".cda-ini-casa.cda-ini-casa--palco", raiz));
  assert.ok(!um("[data-tarefa]", raiz), "nenhum atributo sem leitor");
  assert.equal(textoDe(um(".cda-ini-olho", raiz)), "No cardapio agora");
  assert.equal(textoDe(um(".cda-ini-manchete", raiz)), "58 de 61 produtos prontos na loja.");
  assert.equal(textoDe(um(".cda-ini-apoio", raiz)), "Combo X-Egg nao vende: falta o preco. Calzone e Kuat 2 litros vendem sem foto.");
  const lider = um(".cda-ini-heroi__lider", raiz);
  assert.equal(textoDe(lider), "Proximo: por preco em Combo X-Egg ->");
  assert.equal(lider.getAttribute("aria-label"), null, "no palco o rotulo inteiro esta a vista");
  assert.ok(lider.classList.contains("ds-btn-primary"), "o lider e o dourado da vista");
  assert.equal(tudo(".cda-ini-miniaturas .cdk-ph", raiz).length, 3);
  const anel = um(".cda-ini-anel", raiz);
  assert.equal(anel.getAttribute("aria-label"), "58 de 61 produtos prontos na loja");
  assert.equal(textoDe(um(".cda-ini-anel__texto b .ros-roll-sr", raiz)), "58");
  assert.equal(textoDe(um(".cda-ini-anel__texto small", raiz)), "de 61");
  assert.ok(um(".cda-ini-anel__desenho .sfx-ring--brand circle.sfx-ring__fg", raiz), "o arco no tom da conta, com a geometria do Ring");
  assert.ok(!tudo("[aria-label]", raiz).some((elemento) => elemento.getAttribute("aria-label").startsWith("storefrontV5.")), "nenhuma chave crua da Loja publica no DOM");
  assert.equal(anel.hasAttribute("data-anima"), false, "o anel nao anima ao montar");

  const bandeja = acabouDe(raiz);
  assert.equal(textoDe(um(".cdk-tray__title", bandeja)), "O que acabou?");
  assert.equal(busca(raiz).getAttribute("placeholder"), "Ex.: calabresa, kuat, borda de cheddar");
  assert.equal(busca(raiz).getAttribute("data-barra"), "area", "a tecla / leva a esta busca");
  assert.equal(textoDe(um(".cda-ini-rotulo", bandeja)), "Pausados agora - 3");
  const pausados = linhasDe(bandeja);
  assert.deepEqual(pausados.map(nomeDa), ["Kuat 2 litros >", "Alho Poro >", "Borda de cheddar >"]);
  assert.deepEqual(pausados.map(segundaDa), ["Bebidas", "sabor em 2 listas", "opcao em Bordas"]);
  assert.ok(pausados.every((linha) => chaveDa(linha)), "cada linha com a chave");
  assert.ok(botaoCom(bandeja, "Voltar todos a vender (3)"), "o pe volta os 3");

  const falta2 = faltaDe(raiz);
  assert.equal(textoDe(um(".cdk-tray__title", falta2)), "O que falta");
  assert.equal(textoDe(um(".cdk-count", falta2).querySelector(".ros-sr-only")), "3 produtos com pendencia");
  assert.deepEqual(tudo(".cda-ini-rotulo", falta2).map(textoDe), ["Nao vende - 1", "Falta completar - 2"]);
  const linhas = linhasDe(falta2);
  assert.deepEqual(linhas.map((linha) => textoDe(um(".cda-pro-nome__texto, .cda-ini-nome__texto", linha))), ["Combo X-Egg >", "Calzone >", "Kuat 2 litros >"]);
  assert.equal(segundaDa(linhas[0]), "Nao vende: falta preco");
  assert.equal(segundaDa(linhas[1]), "Sem foto");
  assert.equal(segundaDa(linhas[2]), "Pausado - Sem foto", "o produto pausado diz a palavra do estado antes da frase");
  assert.ok(um('[data-campo="inicio.preco:p-combo"]', linhas[0]), "o preco que falta, no campo da linha");
  assert.ok(botaoCom(linhas[1], "Por foto"), "Por foto, que envia ali");
  assert.ok(um('[data-inv~="T1.sem-foto"]', linhas[1]), "a porta do conserto");
  assert.ok(um(".cda-ini-pe.cda-ini-pe--ir .cdk-go", falta2), "o pe do ir tem a altura do pe da outra bandeja");
  await click(botaoCom(falta2, "Ver todos em Produtos"));
  assert.deepEqual(casa.chamadas.idas.at(-1), [JSON.stringify({ area: "produtos", filtro: "falta" }), JSON.stringify({ veioDe: "inicio" })]);

  /* O lider de preco leva o foco ao campo da linha (o anel da falta acende quando ele chega). */
  await click(lider);
  assert.ok(document.activeElement === um('[data-campo="inicio.preco:p-combo"]', raiz), "o foco no campo de preco do Combo X-Egg");
});

test("carregando: o lugar guardado na moldura do Inicio (o heroi na largura cheia e as linhas nas bandejas), sem giro", async (t2) => {
  casa = novaCasa();
  casa.data = { ...casa.data, hasData: false };
  const palco = await remontar(t2, "palco");
  assert.ok(um(".cda-ini-casa--palco .cda-ini-guardado__heroi .ds-skeleton", palco.element), "o heroi guardado, do tamanho dele");
  assert.equal(tudo(".cda-ini-quadro .cdk-guardado", palco.element).length, 2, "as duas bandejas guardadas no quadro");
  assert.equal(tudo(".cda-ini-quadro .cdk-guardado .ds-skeleton", palco.element).length, 10, "cinco linhas de 72 em cada");
  await palco.unmount();
  const camada = await remontar(t2, "camada");
  assert.equal(tudo(".cda-ini-quadro .cdk-guardado", camada.element).length, 1, "a camada 1 so com O que acabou?");
});

test("uma conta so: o heroi completo diz o numero de PAUSADOS AGORA da bandeja (produto, sabor e opcao)", async (t2) => {
  const tela = await montar(t2, { ajustar: tudoPronto });
  const raiz = tela.element;
  assert.equal(textoDe(um(".cda-ini-manchete", raiz)), "Os 61 produtos estao prontos na loja.");
  assert.equal(textoDe(um(".cda-ini-apoio", raiz)), "3 estao pausados agora. O resto esta a venda.", "Kuat, Alho Poro e Borda de cheddar");
  assert.equal(textoDe(um(".cda-ini-rotulo", acabouDe(raiz))), "Pausados agora - 3");

  /* So um sabor pausado (o caso normal de "acabou o alho poro"): a frase nunca diz que tudo esta a venda. */
  const outra = await montar(t2, {
    ajustar: emSequencia(tudoPronto, comProduto("p-kuat", () => ({ isAvailable: true }))),
    ajustarGrupos: comOpcao("b-che", { isActive: true }),
  });
  assert.equal(textoDe(um(".cda-ini-apoio", outra.element)), "1 esta pausado agora. O resto esta a venda.");
  assert.equal(textoDe(um(".cda-ini-rotulo", acabouDe(outra.element))), "Pausado agora - 1");
});

test("Acabou a calabresa (tarefa 3): Pausar os 5, a frase do servidor com o carimbo e o Desfazer de uma vez", async (t2) => {
  const tela = await montar(t2);
  const raiz = tela.element;
  const bandeja = () => acabouDe(raiz);
  await input(busca(raiz), "calabresa");
  assert.equal(textoDe(um(".cda-ini-rotulo", bandeja())), "Achados - 5");
  const achados = linhasDe(bandeja());
  assert.deepEqual(achados.map(nomeDa), ["Calabresa acebolada >", "Calabresa >", "Borda de calabresa >"]);
  assert.equal(segundaDa(achados[1]), "sabor em 3 listas: Tradicional Grande, Tradicional Pequena e Calzone tradicional");
  assert.equal(textoDe(um(".cda-ini-dica", achados[1])), "Pausa nas 3 listas. Para pausar numa so, use Sabores >");
  assert.equal(segundaDa(achados[2]), "opcao em Bordas");
  const pausar = botaoCom(bandeja(), "Pausar os 5");
  assert.ok(pausar && pausar.classList.contains("ds-btn-primary"), "Pausar os 5 e o dourado enquanto ha texto");
  assert.ok(um(".cda-ini-heroi__lider", raiz).classList.contains("ds-btn-secondary"), "o lider da vista recua para tonal");

  /* Enter so leva o foco ao primeiro achado: nunca pausa. */
  await act(async () => {
    busca(raiz).dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await flush();
  assert.equal(casa.chamadas.runServer.length, 0, "Enter nao pausa");
  assert.ok(document.activeElement === um(".cda-pro-nome__abrir", linhasDe(bandeja())[0]), "o foco foi para o nome do primeiro achado");

  await click(botaoCom(bandeja(), "Pausar os 5"));
  await waitFor(() => um(".cda-ini-resultado", bandeja()), "a linha do resultado aparece");
  assert.deepEqual(casa.chamadas.runServer, [["pause", "p-cal"]], "o produto pelo lote do servidor");
  assert.deepEqual(casa.chamadas.patchMany, [["g-gra-cal:false,g-peq-cal:false,g-czn-cal:false,b-cal:false", "cardapio.casa.inicio.acabou.historico.pausouComTermo", JSON.stringify({ termo: "calabresa" })]]);
  const resultado = um(".cda-ini-resultado", bandeja());
  assert.equal(textoDe(um(".cda-ini-resultado__frase", resultado)), "Pausou 5 itens com calabresa.");
  assert.equal(textoDe(um(".cda-ini-carimbo", resultado)), "Acabou", "o carimbo ACABOU (caixa alta pela folha)");
  assert.ok(um(".cda-ini-carimbo", resultado).classList.contains("cda-ini-carimbo--bate"), "o carimbo bate no resultado que nasce");
  assert.equal(tudo(".cda-ini-carimbo", raiz).length, 1, "o unico carimbo da tela");
  assert.ok(um(".cda-ini-linhas[data-seco]", bandeja()), "as linhas trocam secas depois do gesto");
  assert.ok(!botaoCom(bandeja(), "Pausar os"), "nada mais a pausar");
  assert.deepEqual(casa.chamadas.falhas, [], "tudo aceito: nenhuma falha no selo");

  /* O Desfazer arma depois da guarda do polegar e desfaz as duas entradas de uma vez. */
  const desfazer = um(".cda-ini-resultado__desfazer", resultado);
  assert.equal(desfazer.getAttribute("aria-disabled"), "true", "antes de 300 ms o Desfazer nao arma");
  await act(async () => {
    await esperar(360);
  });
  await click(um(".cda-ini-resultado__desfazer", bandeja()));
  await waitFor(() => casa.chamadas.desfazerVarios.length === 1, "desfaz de uma vez");
  assert.deepEqual(casa.chamadas.desfazerVarios, [[1, 2]], "o lote e o catalogo juntos (desfazerVarios)");
  /* O historico mudou: a casa de verdade desenha de novo quem a le (aqui, a montagem). */
  await tela.render({ variante: "palco" });
  await waitFor(() => textoDe(um(".cda-ini-resultado__frase", bandeja())) === "Desfeito: os 5 voltaram a vender.", "a frase do desfeito");
  assert.ok(!um(".cda-ini-carimbo", bandeja()), "desfeito, o carimbo sai");

  /* calabrezza: a frase da conceito, sem gesto. */
  await input(busca(raiz), "calabrezza");
  assert.equal(textoDe(um(".cda-ini-nada", bandeja())), "Nada com " + String.fromCharCode(0x201c) + "calabrezza" + String.fromCharCode(0x201d) + ". Confira a escrita ou busque pelo recheio.");
  assert.ok(!um(".cda-ini-resultado", bandeja()), "outra busca limpa o resultado");
  assert.ok(!botaoCom(bandeja(), "Pausar os"));
});

test("o Pausar os N que some com o foco dentro leva o foco ao Desfazer (nunca ao body)", async (t2) => {
  const tela = await montar(t2);
  const raiz = tela.element;
  await input(busca(raiz), "calabresa");
  const pausar = botaoCom(acabouDe(raiz), "Pausar os 5");
  await act(async () => {
    pausar.focus();
  });
  await click(pausar);
  await waitFor(() => um(".cda-ini-resultado", acabouDe(raiz)), "o resultado");
  assert.ok(document.activeElement === um(".cda-ini-resultado__desfazer", acabouDe(raiz)), "o foco no Desfazer que acabou de nascer");
});

test("a recusa parcial: Pausou 3 de 5, Nao foi salvo com os nomes curtos e Tentar de novo so com os recusados", async (t2) => {
  const tela = await montar(t2);
  const raiz = tela.element;
  const bandeja = () => acabouDe(raiz);
  casa.falhas.lote = { recusar: ["p-cal"], motivo: "Sem rede" };
  casa.falhas.catalogo = { recusar: ["b-cal"], motivo: "Sem rede" };
  await input(busca(raiz), "calabresa");
  await click(botaoCom(bandeja(), "Pausar os 5"));
  await waitFor(() => um(".cda-ini-resultado", bandeja()), "o resultado");
  assert.equal(textoDe(um(".cda-ini-resultado__frase", bandeja())), "Pausou 3 de 5 itens com calabresa.", "a frase do que o servidor aceitou");
  assert.equal(recusaDe(um(".cda-ini-resultado", bandeja())), "Nao foi salvo: Calabresa acebolada e Borda de calabresa. Sem rede");
  assert.deepEqual(casa.chamadas.falhas, [], "a recusa do servidor ja mora nas recusas da casa");

  casa.falhas.lote = null;
  casa.falhas.catalogo = null;
  await click(um(".cda-ini-resultado .cda-ini-tentar", bandeja()));
  await waitFor(() => casa.chamadas.runServer.length === 2, "o reenvio");
  assert.deepEqual(casa.chamadas.runServer.at(-1), ["pause", "p-cal"], "so o produto recusado");
  assert.equal(casa.chamadas.patchMany.at(-1)[0], "b-cal:false", "so a opcao recusada");
  await waitFor(() => textoDe(um(".cda-ini-resultado__frase", bandeja())) === "Pausou 2 itens com calabresa.", "a frase do reenvio");
  assert.ok(!um(".cda-ini-resultado .cda-ini-recusa", bandeja()), "a recusa saiu");
});

test("o lote que nem saiu (outra gravacao em andamento): a frase ocupado no lugar e a falha no selo da casa, solta na troca do termo", async (t2) => {
  const tela = await montar(t2);
  const raiz = tela.element;
  const bandeja = () => acabouDe(raiz);
  casa.falhas.lote = "ocupado";
  await input(busca(raiz), "calabresa");
  await click(botaoCom(bandeja(), "Pausar os 5"));
  await waitFor(() => um(".cda-ini-resultado", bandeja()), "o resultado");
  assert.equal(textoDe(um(".cda-ini-resultado__frase", bandeja())), "Pausou 4 de 5 itens com calabresa.");
  assert.equal(recusaDe(um(".cda-ini-resultado", bandeja())), "Nao foi salvo: Calabresa acebolada. Outra mudanca ainda esta sendo salva. Espere e tente de novo.");
  assert.deepEqual(casa.chamadas.falhas, [["inicio:acabou", "Calabresa acebolada"]], "o selo diz Nao foi salvo (e a pergunta de saida sabe)");
  assert.deepEqual(casa.chamadas.soltas, []);
  await input(busca(raiz), "kuat");
  assert.deepEqual(casa.chamadas.soltas, ["inicio:acabou"], "a outra busca solta a falha do gesto anterior");
});

test("a volta parcial conta as linhas: 2 de 3 voltaram a vender", async (t2) => {
  const tela = await montar(t2);
  const raiz = tela.element;
  casa.falhas.catalogo = { recusar: ["g-gra-alho"], motivo: "Sem rede" };
  await click(botaoCom(acabouDe(raiz), "Voltar todos a vender (3)"));
  await click(botaoCom(um(".cdk-ask", acabouDe(raiz)), "Sim, voltar os 3"));
  await waitFor(() => um(".cda-ini-resultado", acabouDe(raiz)), "o resultado da volta");
  assert.equal(textoDe(um(".cda-ini-resultado__frase", acabouDe(raiz))), "2 de 3 voltaram a vender.", "o Alho Poro tem uma das 2 listas recusada");
  assert.equal(recusaDe(um(".cda-ini-resultado", acabouDe(raiz))), "Nao foi salvo: Alho Poro. Sem rede");
});

test("o Desfazer de uma vez sem rede e recusado: as duas frases no lugar", async (t2) => {
  const tela = await montar(t2);
  const raiz = tela.element;
  const bandeja = () => acabouDe(raiz);
  await input(busca(raiz), "calabresa");
  await click(botaoCom(bandeja(), "Pausar os 5"));
  await waitFor(() => um(".cda-ini-resultado", bandeja()), "o resultado");
  await act(async () => {
    await esperar(360);
  });

  casa.falhas.desfazer = "rede";
  await click(um(".cda-ini-resultado__desfazer", bandeja()));
  await waitFor(() => casa.chamadas.desfazerVarios.length === 1, "tentou desfazer");
  await waitFor(() => um(".cda-ini-resultado .cda-ini-recusa", bandeja()), "a falha no lugar");
  assert.equal(recusaDe(um(".cda-ini-resultado", bandeja())), "Nao foi desfeito. Confira a conexao e tente de novo.");
  const tentar = um(".cda-ini-resultado .cda-ini-tentar", bandeja());
  assert.ok(tentar, "Tentar de novo");

  casa.falhas.desfazer = "recusa";
  await click(tentar);
  await waitFor(() => casa.chamadas.desfazerVarios.length === 2, "tentou de novo");
  await tela.render({ variante: "palco" });
  await waitFor(() => recusaDe(um(".cda-ini-resultado", bandeja())).startsWith("Nao deu para desfazer:"), "a recusa (mudou depois)");
  assert.ok(recusaDe(um(".cda-ini-resultado", bandeja())).startsWith("Nao deu para desfazer: Calabresa acebolada, Calabresa e mais 1 mudou depois."), "com os nomes curtos");
});

test("dois cliques seguidos em Pausar os 5 mandam um lote so", async (t2) => {
  const tela = await montar(t2);
  const raiz = tela.element;
  const segurar = deferred();
  casa.falhas.segurar = segurar.promise;
  await input(busca(raiz), "calabresa");
  const pausar = botaoCom(acabouDe(raiz), "Pausar os 5");
  await act(async () => {
    pausar.click();
    pausar.click();
  });
  await flush();
  segurar.resolve();
  await waitFor(() => um(".cda-ini-resultado", acabouDe(raiz)), "o resultado");
  assert.equal(casa.chamadas.runServer.length, 1, "um lote do servidor");
  assert.equal(casa.chamadas.patchMany.length, 1, "um lote de catalogo");
});

test("a resposta que chega depois de trocar a busca e descartada: o resultado velho nunca fica sob a busca nova", async (t2) => {
  const tela = await montar(t2);
  const raiz = tela.element;
  const segurar = deferred();
  casa.falhas.segurar = segurar.promise;
  await input(busca(raiz), "calabresa");
  await click(botaoCom(acabouDe(raiz), "Pausar os 5"));
  await input(busca(raiz), "kuat");
  await act(async () => {
    segurar.resolve();
  });
  await flush();
  await flush();
  assert.equal(busca(raiz).value, "kuat");
  assert.ok(!um(".cda-ini-resultado", acabouDe(raiz)), "o resultado de calabresa foi descartado (o historico guarda as entradas)");
  assert.equal(casa.chamadas.runServer.length, 1, "o gesto saiu uma vez");
});

test("a chegada de Produtos (Pausar tudo com calabresa): a busca ja vem escrita e o campo e o foco da chegada", async (t2) => {
  const tela = await montar(t2, { chegada: { veioDe: "produtos", foco: "inicio.acabou", termo: "calabresa" } });
  const raiz = tela.element;
  assert.equal(busca(raiz).value, "calabresa");
  assert.equal(textoDe(um(".cda-ini-rotulo", acabouDe(raiz))), "Achados - 5");
  assert.ok(botaoCom(acabouDe(raiz), "Pausar os 5"));
  casa.campos.focar("inicio.acabou");
  assert.ok(document.activeElement === busca(raiz), "o data-campo da chegada leva o foco a busca");
});

test("a chegada com a tela ja montada troca o termo como a pessoa trocaria: o resultado da outra busca sai", async (t2) => {
  const tela = await montar(t2);
  const raiz = tela.element;
  await input(busca(raiz), "calabresa");
  await click(botaoCom(acabouDe(raiz), "Pausar os 5"));
  await waitFor(() => um(".cda-ini-resultado", acabouDe(raiz)), "o resultado");
  casa.chegada = { ...casa.chegada, foco: "inicio.acabou", termo: "kuat" };
  await tela.render({ variante: "palco" });
  await waitFor(() => busca(raiz).value === "kuat", "o termo da chegada");
  assert.equal(textoDe(um(".cda-ini-rotulo", acabouDe(raiz))), "Achado - 1");
  assert.ok(!um(".cda-ini-resultado", acabouDe(raiz)), "o resultado de calabresa nao fica sob a busca kuat");
});

test("Voltar todos a vender (3) pergunta no lugar, foco em Manter; Sim volta pelos dois lotes", async (t2) => {
  const tela = await montar(t2);
  const raiz = tela.element;
  await click(botaoCom(acabouDe(raiz), "Voltar todos a vender (3)"));
  const pergunta = um(".cdk-ask", acabouDe(raiz));
  assert.ok(pergunta, "pergunta no lugar");
  assert.equal(exato(um(".cdk-ask__pergunta", pergunta)), "Voltar os 3 a vender agora?");
  assert.equal(textoDe(document.activeElement), "Manter pausados", "o foco nasce em Manter");
  await click(botaoCom(pergunta, "Manter pausados"));
  assert.equal(casa.chamadas.runServer.length, 0, "Manter nao grava");

  await click(botaoCom(acabouDe(raiz), "Voltar todos a vender (3)"));
  await click(botaoCom(um(".cdk-ask", acabouDe(raiz)), "Sim, voltar os 3"));
  await waitFor(() => um(".cda-ini-resultado", acabouDe(raiz)), "o resultado da volta");
  assert.deepEqual(casa.chamadas.runServer, [["resume", "p-kuat"]]);
  assert.deepEqual(casa.chamadas.patchMany, [["g-gra-alho:true,g-peq-alho:true,b-che:true", "cardapio.casa.inicio.acabou.historico.voltou", JSON.stringify({})]]);
  assert.equal(textoDe(um(".cda-ini-resultado__frase", acabouDe(raiz))), "3 voltaram a vender.");
  assert.ok(!um(".cda-ini-carimbo", raiz), "o carimbo e so do que acabou");
  assert.deepEqual(linhasDe(acabouDe(raiz)).map(nomeDa), ["Kuat 2 litros >", "Alho Poro >", "Borda de cheddar >"], "as linhas desta visita ficam (a chave nao some da mao)");
  assert.equal(textoDe(um(".cda-ini-nada", acabouDe(raiz))), "Nada pausado agora.");
});

test("o bloqueio vence a pausa na tela: o pausado bloqueado nao conta nem volta; nos achados, Nao vende sem chave e a porta na linha", async (t2) => {
  const calabresaSemPreco = comProduto("p-02", () => ({ name: "Calabresa doce", priceCents: 0, isAvailable: false }));
  const tela = await montar(t2, { ajustar: emSequencia(bebidasDesligada, calabresaSemPreco) });
  const raiz = tela.element;
  const bandeja = () => acabouDe(raiz);
  assert.equal(textoDe(um(".cda-ini-rotulo", bandeja())), "Pausados agora - 2", "o Kuat pausado com Bebidas desligada nao e pausado agora");
  assert.deepEqual(linhasDe(bandeja()).map(nomeDa), ["Alho Poro >", "Borda de cheddar >"]);
  await click(botaoCom(bandeja(), "Voltar todos a vender (2)"));
  await click(botaoCom(um(".cdk-ask", bandeja()), "Sim, voltar os 2"));
  await waitFor(() => um(".cda-ini-resultado", bandeja()), "o resultado");
  assert.equal(casa.chamadas.runServer.length, 0, "o bloqueado nao volta a vender pelo lote");
  assert.equal(textoDe(um(".cda-ini-resultado__frase", bandeja())), "2 voltaram a vender.");

  /* O bloqueado nos achados: a linha diz Nao vende no lugar da chave e o motivo, leva a porta, e fica fora do Pausar. */
  await input(busca(raiz), "calabresa");
  assert.equal(textoDe(um(".cda-ini-rotulo", bandeja())), "Achados - 6");
  const doce = linhaChamada(bandeja(), "Calabresa doce >");
  assert.ok(doce, "o produto bloqueado aparece nos achados");
  assert.equal(chaveDa(doce), null, "sem chave");
  assert.ok(textoDe(doce).includes("Nao vende"), "Nao vende no lugar da chave");
  assert.ok(segundaDa(doce).includes("Nao vende: falta preco"), "o motivo na 2a linha");
  assert.equal(doce.getAttribute("data-inv"), "T1.bloqueio-vence-pausa", "a porta na linha que cumpre");
  assert.equal(tudo('.cda-ini-item[data-inv="T1.bloqueio-vence-pausa"]', bandeja()).length, 1, "so na linha bloqueada");
  assert.ok(botaoCom(bandeja(), "Pausar os 5"), "o bloqueado ja pausado fica fora do Pausar");
});

test("o conserto do preco grava pelo lote (nao otimista): a linha sai apagando, o foco vai a vizinha e o anel anima so por ele (cena 7)", async (t2) => {
  const tela = await montar(t2);
  const raiz = tela.element;
  const campo = um('[data-campo="inicio.preco:p-combo"]', raiz);
  await act(async () => {
    campo.focus();
  });
  await input(campo, "29,90");
  await act(async () => {
    campo.blur();
  });
  await waitFor(() => casa.chamadas.runMany.length === 1, "o lote do preco saiu");
  assert.deepEqual(casa.chamadas.runMany[0], ["price", "p-combo", "2990", null], "o lote de um produto so, com o valor digitado");
  assert.ok(um('[data-campo="inicio.preco:p-combo"]', raiz), "nada otimista: a linha so sai quando a conta da casa muda");
  /* O servidor aceitou e a conta mudou: a casa de verdade desenha de novo quem a le (aqui, a montagem). */
  await tela.render({ variante: "palco" });
  await waitFor(() => um(".cda-ini-item--saindo", faltaDe(raiz)), "a linha consertada fica apagando no lugar");
  assert.equal(um(".cda-ini-item--saindo", faltaDe(raiz)).getAttribute("aria-hidden"), "true");
  assert.ok(um('[data-ini-flip="p:p-calzone:sem-foto"]', faltaDe(raiz)).contains(document.activeElement), "o foco na linha de baixo, nunca no body");
  assert.ok(um(".cda-ini-anel", raiz).hasAttribute("data-anima"), "o conserto daqui anima o anel");
  await waitFor(() => !um(".cda-ini-item--saindo", faltaDe(raiz)), "e sai depois de 140");
  assert.deepEqual(tudo(".cda-ini-rotulo", faltaDe(raiz)).map(textoDe), ["Falta completar - 2"], "o grupo Nao vende fechou");
  assert.equal(textoDe(um(".cda-ini-manchete", raiz)), "59 de 61 produtos prontos na loja.");
  assert.equal(textoDe(um(".cda-ini-apoio", raiz)), "Calzone e Kuat 2 litros vendem, mas sem foto.");
  assert.equal(textoDe(um(".cda-ini-heroi__lider", raiz)), "Proximo: por foto em Calzone ->");
  assert.equal(um(".cda-ini-anel", raiz).getAttribute("aria-label"), "59 de 61 produtos prontos na loja");

  /* A releitura traz a foto do Calzone, feita em outro lugar: troca seca (o anel sem animar, a linha sem apagar). */
  casa.mudarProdutos((item) => (item.id === "p-calzone" ? { ...item, imageUrl: "/f/p-calzone.jpg" } : item));
  await tela.render({ variante: "palco" });
  assert.equal(textoDe(um(".cda-ini-manchete", raiz)), "60 de 61 produtos prontos na loja.");
  assert.equal(um(".cda-ini-anel", raiz).hasAttribute("data-anima"), false, "a releitura nao anima o anel");
  assert.ok(!um(".cda-ini-item--saindo", faltaDe(raiz)), "nem apaga a linha");
});

test("o conserto do preco recusado fica no lugar: Nao foi salvo com Tentar de novo, a linha nao sai; a recusa da casa aparece na linha nova", async (t2) => {
  const tela = await montar(t2);
  const raiz = tela.element;
  casa.falhas.preco = true;
  const campo = um('[data-campo="inicio.preco:p-combo"]', raiz);
  await act(async () => {
    campo.focus();
  });
  await input(campo, "29,90");
  await act(async () => {
    campo.blur();
  });
  await waitFor(() => casa.chamadas.runMany.length === 1, "o lote do preco saiu");
  await waitFor(() => um(".cda-ini-recusa", linhasDe(faltaDe(raiz))[0]), "a recusa no lugar da 2a linha");
  const combo = linhasDe(faltaDe(raiz))[0];
  assert.ok(recusaDe(combo).startsWith("Nao foi salvo"), "a recusa vence a frase");
  assert.ok(um(".cda-ini-tentar", combo), "com Tentar de novo");
  await tela.render({ variante: "palco" });
  assert.ok(!um(".cda-ini-item--saindo", faltaDe(raiz)), "a linha recusada nao sai");
  assert.equal(textoDe(um(".cda-ini-manchete", raiz)), "58 de 61 produtos prontos na loja.");

  casa.falhas.preco = false;
  await click(um(".cda-ini-tentar", linhasDe(faltaDe(raiz))[0]));
  await waitFor(() => casa.chamadas.runMany.length === 2, "o Tentar de novo manda de novo");
  assert.deepEqual(casa.chamadas.runMany[1].slice(0, 3), ["price", "p-combo", "2990"]);
  await tela.unmount();

  /* A recusa que a casa ja guarda (o lote recusou antes) aparece na linha que monta de novo. */
  const outra = await montar(t2);
  casa.bulk.errorKeys = ["price:p-combo"];
  casa.bulk.errorOf = (id) => (id === "p-combo" ? "Preco acima do limite." : null);
  await outra.render({ variante: "palco" });
  await waitFor(() => um(".cda-ini-recusa", linhasDe(faltaDe(outra.element))[0]), "a recusa da casa no lugar");
  assert.equal(recusaDe(linhasDe(faltaDe(outra.element))[0]), "Preco acima do limite.");
});

test("os tres grupos com os consertos no lugar: o tempo, ligar a categoria (na linha e no lider) e o preco do sabor", async (t2) => {
  const tela = await montar(t2, {
    ajustar: emSequencia(bebidasDesligada, comProduto("p-01", () => ({ preparationTimeMinutes: null })), comProduto("p-tp", () => ({ priceCents: 0 }))),
    ajustarGrupos: comOpcao("g-peq-muc", { priceCents: 0 }),
  });
  const raiz = tela.element;
  const bandeja = faltaDe(raiz);
  /* Nao vende: o Kuat (Bebidas desligada), o Combo X-Egg e a Tradicional Pequena (sem preco) = 3 produtos. */
  assert.deepEqual(tudo(".cda-ini-rotulo", bandeja).map(textoDe), ["Nao vende - 3", "Vende, mas confira - 1", "Falta completar - 3"], "os tres grupos, contados por produto");

  /* O lider de ligar: liga a categoria ali. */
  const lider = um(".cda-ini-heroi__lider", raiz);
  assert.equal(textoDe(lider), "Proximo: ligar a categoria Bebidas ->");
  await click(lider);
  await waitFor(() => casa.chamadas.patchMany.length === 1, "o lider ligou");
  assert.deepEqual(casa.chamadas.patchMany[0], ["c-beb:true", "cardapio.casa.inicio.falta.historico.ligouCategoria", JSON.stringify({ name: "Bebidas" })]);

  /* "Ligar" na linha da categoria. */
  const bebidas = linhasDe(bandeja).find((linha) => textoDe(um(".cda-ini-nome__texto", linha)) === "Bebidas");
  assert.ok(bebidas, "a linha da categoria desligada");
  await click(um(".cda-ini-acao button", bebidas));
  await waitFor(() => casa.chamadas.patchMany.length === 2, "a linha ligou");
  assert.deepEqual(casa.chamadas.patchMany[1], ["c-beb:true", "cardapio.casa.inicio.falta.historico.ligouCategoria", JSON.stringify({ name: "Bebidas" })]);

  /* O passo de tempo: grava minutos pelo lote de tempo (nunca como preco). */
  await click(um('[aria-label="Mais 5 minutos"]', bandeja));
  await waitFor(() => casa.chamadas.runMany.length === 1, "o tempo gravou");
  assert.deepEqual(casa.chamadas.runMany[0], ["prep", "p-01", "5", "5"]);

  /* O preco do sabor numa lista: o lote de catalogo de um item. */
  const campo = um('[data-campo="inicio.precoDoSabor:g-peq-muc"]', bandeja);
  assert.ok(campo, "o campo de preco do sabor na lista");
  await act(async () => {
    campo.focus();
  });
  await input(campo, "5,90");
  await act(async () => {
    campo.blur();
  });
  await waitFor(() => casa.chamadas.patchMany.length === 3, "o preco do sabor gravou");
  assert.deepEqual(casa.chamadas.patchMany[2], ["g-peq-muc:590", "cardapio.casa.inicio.falta.historico.precoDoSabor", JSON.stringify({ name: MUCARELA, lista: "Sabores Pequena" })]);
});

test("numa marca sem categoria ligada, o heroi nao diz vazio; Por numa categoria escolhe pelo painel preso", async (t2) => {
  const semCategoria = (lista) => lista.map((item) => (item.id === "p-calzone" || item.id === "p-cal" ? { ...item, categoryId: null, category: null } : item));
  const tela = await montar(t2, { ajustar: semCategoria, lente: { marca: "b-dom", nome: "Dom Vitorio" } });
  const raiz = tela.element;
  assert.ok(!um(".cda-ini-heroi--vazio", raiz), "os produtos sem categoria estao na conta da marca: nao e vazio");
  assert.equal(textoDe(um(".cda-ini-manchete", raiz)), "Nenhum dos 2 produtos esta pronto na loja.");
  assert.equal(textoDe(um(".cda-ini-apoio", raiz)), "Calzone nao vende na Dom Vitorio: sem categoria.");
  assert.equal(textoDe(um(".cda-ini-heroi__lider", raiz)), "Proximo: por Calzone numa categoria ->");

  const calzone = linhasDe(faltaDe(raiz)).find((linha) => textoDe(um(".cda-pro-nome__texto", linha)) === "Calzone >");
  assert.ok(calzone, "a linha do Calzone em O que falta");
  await click(botaoCom(calzone, "Por numa categoria"));
  const pizzas = tudo('[role="menuitemradio"]', document.body).find((item) => textoDe(item).startsWith("Pizzas"));
  assert.ok(pizzas, "as categorias no painel preso");
  await click(pizzas);
  await waitFor(() => casa.chamadas.runMany.length === 1, "a categoria gravou");
  assert.deepEqual(casa.chamadas.runMany[0], ["category", "p-calzone", "c-piz", "Pizzas"]);
});

test("o cardapio vazio: Criar o primeiro produto chega a Produtos com o foco da criacao de Produtos", async (t2) => {
  const tela = await montar(t2, { ajustar: () => [] });
  const raiz = tela.element;
  assert.ok(um(".cda-ini-heroi--vazio", raiz));
  assert.equal(textoDe(um(".cda-ini-manchete", raiz)), "Seu cardapio ainda esta vazio.");
  assert.ok(!um(".cda-ini-bandeja--acabou", raiz), "sem cardapio, so o heroi");
  assert.equal(FOCO_DA_CRIACAO, "produtos.criar");
  await click(botaoCom(raiz, "Criar o primeiro produto"));
  assert.deepEqual(casa.chamadas.idas.at(-1), [JSON.stringify({ area: "produtos" }), JSON.stringify({ veioDe: "inicio", foco: FOCO_DA_CRIACAO })]);
});

test("a foto que nao sobe pelo lider diz a recusa embaixo do botao, com Tentar de novo", async (t2) => {
  const tela = await montar(t2, { ajustar: comProduto("p-combo", () => ({ priceCents: 2990 })) });
  const raiz = tela.element;
  const chave = envios.chaveDoEnvioDoProduto("p-calzone");
  t2.after(() => envios.escrever(chave, envios.SEM_ENVIO));
  assert.equal(textoDe(um(".cda-ini-heroi__lider", raiz)), "Proximo: por foto em Calzone ->");
  assert.ok(!um(".cda-ini-heroi .cda-ini-recusa", raiz));
  await act(async () => {
    envios.escrever(chave, { ...envios.SEM_ENVIO, erro: "rede" });
  });
  await flush();
  const heroiNaTela = um(".cda-ini-heroi", raiz);
  assert.equal(recusaDe(heroiNaTela), "A foto nao subiu. Confira a internet e tente de novo.");
  assert.ok(um(".cda-ini-tentar", heroiNaTela), "a rede pode dar certo de novo");
});

test("a contagem e por produto (A1): o Calzone sem foto e sem descricao conta 1", async (t2) => {
  const tela = await montar(t2, { ajustar: comProduto("p-calzone", () => ({ description: null })) });
  const bandeja = faltaDe(tela.element);
  assert.deepEqual(tudo(".cda-ini-rotulo", bandeja).map(textoDe), ["Nao vende - 1", "Falta completar - 2"]);
  assert.equal(linhasDe(bandeja).length, 4, "uma linha por pendencia");
  assert.equal(textoDe(um(".cdk-count .ros-sr-only", bandeja)), "3 produtos com pendencia");
});

test("a chave do sabor pausa em todas as listas, a da borda vai pelo patch, a volta so onde estava pausado; o nome abre Sabores sem mexer na chave", async (t2) => {
  const tela = await montar(t2);
  const raiz = tela.element;
  const bandeja = () => acabouDe(raiz);
  await input(busca(raiz), "calabresa");

  /* O nome abre Sabores na linha do sabor, sem mexer na chave. */
  await click(um(".cda-ini-nome__abrir", linhaChamada(bandeja(), "Calabresa >")));
  assert.deepEqual(casa.chamadas.idas.at(-1), [JSON.stringify({ area: "sabores", lista: "g-gra" }), JSON.stringify({ veioDe: "inicio", foco: "sabores.preco:g-gra-cal" })]);
  assert.equal(casa.chamadas.patchMany.length + casa.chamadas.patch.length, 0, "o nome nao grava nada");

  /* A chave do sabor em 3 listas pausa nas 3 (a dica embaixo diz isso), e o retorno mora na linha. */
  await click(chaveDa(linhaChamada(bandeja(), "Calabresa >")));
  await waitFor(() => casa.chamadas.patchMany.length === 1, "o lote do sabor");
  assert.deepEqual(casa.chamadas.patchMany[0], ["g-gra-cal:false,g-peq-cal:false,g-czn-cal:false", "cardapio.casa.inicio.acabou.historico.saborPausou", JSON.stringify({ name: "Calabresa" })]);
  await waitFor(() => um(".cdk-undo", linhaChamada(bandeja(), "Calabresa >")), "o Desfazer no lugar da chave");
  assert.ok(textoDe(um(".cdk-undo", linhaChamada(bandeja(), "Calabresa >"))).includes("Desfazer"));

  /* Nos pausados: a borda (uma celula) vai pelo patch; o Alho Poro (2 das 3 listas pausadas) volta so nas 2. */
  await input(busca(raiz), "");
  await click(chaveDa(linhaChamada(bandeja(), "Borda de cheddar >")));
  await waitFor(() => casa.chamadas.patch.length === 1, "o patch da borda");
  assert.deepEqual(casa.chamadas.patch[0], ["modifier", "b-che", JSON.stringify({ isActive: true }), "active"]);
  await click(chaveDa(linhaChamada(bandeja(), "Alho Poro >")));
  await waitFor(() => casa.chamadas.patchMany.length === 2, "o lote do Alho Poro");
  assert.deepEqual(casa.chamadas.patchMany[1], ["g-gra-alho:true,g-peq-alho:true", "cardapio.casa.inicio.acabou.historico.saborVoltou", JSON.stringify({ name: ALHO_PORO })]);
});

test("sem permissao de editar: as linhas ficam, sem chave, sem conserto e sem gesto", async (t2) => {
  const tela = await montar(t2, { pode: false });
  const raiz = tela.element;
  assert.ok(!um(".cda-ini-heroi__lider", raiz), "o lider de preco muda o cardapio: some");
  assert.equal(linhasDe(acabouDe(raiz)).length, 3, "ver o que acabou continua");
  assert.ok(!chaveDa(acabouDe(raiz)), "sem chave");
  assert.ok(!botaoCom(acabouDe(raiz), "Voltar todos"), "sem gesto");
  assert.ok(!um('[data-campo="inicio.preco:p-combo"]', raiz), "sem conserto no lugar");
  await input(busca(raiz), "calabresa");
  assert.ok(!botaoCom(acabouDe(raiz), "Pausar os"), "a busca acha, sem Pausar");
});

test("o celular e a camada 1: o heroi compacto com o rotulo curto e um nome so; o exemplo curto; a camada so com O que acabou?", async (t2) => {
  const celular = await montar(t2, {}, "celular");
  assert.ok(um(".cda-ini-heroi--compacto", celular.element));
  assert.ok(!um(".cda-ini-miniaturas", celular.element), "sem miniaturas no compacto");
  assert.equal(tudo(".cda-ini-bandeja--inteira", celular.element).length, 2, "as duas bandejas inteiras (a pagina rola)");
  const lider = um(".cda-ini-heroi__lider", celular.element);
  assert.equal(textoDe(lider), "Proximo: por preco ->", "o rotulo curto, que cabe numa linha a 360");
  assert.equal(dobrar(lider.getAttribute("aria-label")), "Proximo: por preco em Combo X-Egg ->", "o nome acessivel e o rotulo inteiro");
  assert.equal(textoDe(um(".cda-ini-apoio", celular.element)), "Combo X-Egg nao vende: falta o preco. Calzone e mais 1 vendem sem foto.", "um nome so antes do e mais");
  assert.equal(busca(celular.element).getAttribute("placeholder"), "Ex.: calabresa, kuat", "o exemplo curto: nada cortado a 320");
  await celular.unmount();
  const camada = await montar(t2, {}, "camada");
  assert.ok(um(".cda-ini-bandeja--acabou", camada.element));
  assert.ok(!um(".cda-ini-bandeja--falta", camada.element), "a camada 1 nao tem O que falta");
  await click(um(".cda-ini-heroi__lider", camada.element));
  assert.deepEqual(casa.chamadas.aberturas, [["p-combo", "produto.preco:p-combo"]], "sem O que falta na tela, o lider abre o produto no campo");
});

test("a troca de arvore na mesma visita: a busca, o resultado e os pausados desta visita voltam, o carimbo nao bate de novo; outra visita comeca do zero", async (t2) => {
  const palco = await montar(t2);
  /* O Kuat volta a vender em outro lugar: a linha dele fica na lista desta visita (a chave nao some da mao). */
  casa.mudarProdutos((item) => (item.id === "p-kuat" ? { ...item, isAvailable: true } : item));
  await palco.render({ variante: "palco" });
  assert.equal(textoDe(um(".cda-ini-rotulo", acabouDe(palco.element))), "Pausados agora - 2");
  assert.ok(linhasDe(acabouDe(palco.element)).map(nomeDa).includes("Kuat 2 litros >"));
  await input(busca(palco.element), "calabresa");
  await click(botaoCom(acabouDe(palco.element), "Pausar os 5"));
  await waitFor(() => um(".cda-ini-resultado", acabouDe(palco.element)), "o resultado");
  await palco.unmount();

  /* Cruzar 767: o celular monta com a mesma casa. */
  const celular = await remontar(t2, "celular");
  assert.equal(busca(celular.element).value, "calabresa", "a busca volta");
  assert.equal(textoDe(um(".cda-ini-resultado__frase", acabouDe(celular.element))), "Pausou 5 itens com calabresa.", "o resultado volta");
  assert.equal(um(".cda-ini-carimbo", acabouDe(celular.element)).classList.contains("cda-ini-carimbo--bate"), false, "voltar a tela nao bate o carimbo");
  await input(busca(celular.element), "");
  assert.ok(linhasDe(acabouDe(celular.element)).map(nomeDa).includes("Kuat 2 litros >"), "os pausados desta visita voltam");
  await celular.unmount();

  /* Outra visita: tudo do zero. */
  casa.coluna.visita = 2;
  const outraVisita = await remontar(t2, "palco");
  assert.equal(busca(outraVisita.element).value, "");
  assert.ok(!um(".cda-ini-resultado", outraVisita.element), "sem o resultado da visita anterior");
  assert.equal(linhasDe(acabouDe(outraVisita.element)).map(nomeDa).includes("Kuat 2 litros >"), false, "o Kuat que vende nao e desta visita");
});

test("os tres pontos de entrada que a casa carrega: o palco com a cabeca, o celular e a camada 1; sem editar, a nota de so leitura", async (t2) => {
  casa = novaCasa();
  const palco = await remontar(t2, "palco", PalcoInicio, {});
  assert.ok(um('[data-casa-area="inicio"] .cda-ini-casa--palco', palco.element), "o palco monta o corpo do palco");
  assert.equal(textoDe(um("h2", palco.element)), "Inicio");
  assert.equal(textoDe(um(".cda-teste-pergunta", palco.element)), "O cardapio esta pronto para vender?");
  assert.ok(!um(".cda-ini-nota", palco.element), "editando, sem nota");
  await palco.unmount();

  const celular = await remontar(t2, "celular", CelularInicio, {});
  assert.ok(um('.cda-ini-celular[data-casa-area="inicio"] .cda-ini-casa--celular', celular.element), "o celular monta o corpo do celular");
  await celular.unmount();

  const camada = await remontar(t2, "camada", InicioNaCamadaUm, {});
  assert.ok(um(".cda-ini-camada .cda-ini-casa--camada", camada.element), "a camada 1 monta o corpo da camada");
  assert.ok(!um(".cda-ini-bandeja--falta", camada.element), "sem O que falta");
  await camada.unmount();

  casa = novaCasa({ pode: false });
  const soLeitura = plano(t("cardapio.casa.estado.soLeitura")).trim();
  const palcoSemEditar = await remontar(t2, "palco", PalcoInicio, {});
  assert.equal(exato(um(".cda-ini-nota", palcoSemEditar.element)), soLeitura);
  await palcoSemEditar.unmount();
  const celularSemEditar = await remontar(t2, "celular", CelularInicio, {});
  assert.equal(exato(um(".cda-ini-nota", celularSemEditar.element)), soLeitura);
});
