import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O PRODUTO ABERTO DO CARDAPIO "PRATO" (pacote P4, conceito 4.3 e 5.2), as
 * regras sem React:
 *  - onde o produto vende (a frase da cabeca: uma, duas, tres ou mais lojas,
 *    sem categoria, a marca de cardapio proprio; a curta do celular);
 *  - "Mudou hoje / ontem / em": a regra e o relogio de producao da cabeca
 *    (`RELOGIO_DA_FILIAL`), com o fuso da filial e o relogio parado;
 *  - a posicao real na loja (a ordem da vitrine, a mesma do servidor) e o
 *    "nao aparece" fora do cardapio;
 *  - o nome (2 a 120) e os avisos de letras do iFood (100) e da 99Food (50 e
 *    300), so para os canais que publicam a loja do produto;
 *  - as etiquetas (3 de 18, a repetida sem olhar a caixa da letra);
 *  - a parte de cada motivo que impede vender, o campo do conserto;
 *  - os banners que apontam o produto e a frase a mais do "Tirar";
 *  - as pracas do "Quem prepara" (a desligada propria fica, a padrao marcada);
 *  - a qualidade da foto (a regua da loja: 900 / 1600 / 2500 px);
 *  - o pedido ao fotografo; a serie do "Proximo" e o rotulo dele;
 *  - os valores das partes "Nome e preco" e "Preparo";
 *  - os dois catalogos do ramo com as mesmas chaves, e toda chave
 *    `cardapio.casa.produto.*` escrita na pasta existe nos dois;
 *  - a pasta sem esboco, so ASCII e so LF.
 * As frases sao conferidas pela chave (o texto mora no catalogo). Arquivo so
 * em ASCII (catraca de i18n); so texto, numero e objeto simples nos asserts.
 */
registerTsxHooks();

const formatadores = await import("../ui/formatters.ts");
formatadores.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });

const regras = await import("../features/cardapio/casa/areas/produto/regras-do-produto.ts");
const serie = await import("../features/cardapio/casa/areas/produto/serie.ts");
const { valorNome } = await import("../features/cardapio/casa/areas/produto/valor-nome.ts");
const { valorPreparo } = await import("../features/cardapio/casa/areas/produto/valor-preparo.ts");
const { MAIN_STORE_ID } = await import("./brand-lens.tsx");
const ptBR = (await import("../i18n/locales/parts/cardapio-casa/produto.pt-BR.ts")).default;
const enUS = (await import("../i18n/locales/parts/cardapio-casa/produto.en-US.ts")).default;

const PASTA = fileURLToPath(new URL("../features/cardapio/casa/areas/produto/", import.meta.url));
const juntar = (itens) => new Intl.ListFormat("pt-BR", { type: "conjunction" }).format(itens);

function produto(extra = {}) {
  return {
    id: "p1",
    name: "Calzone Tradicional",
    description: "Massa fechada",
    priceCents: 3990,
    categoryId: "c1",
    category: { id: "c1", name: "Calzones", brands: [], mainStoreHidden: false },
    isActive: true,
    isAvailable: true,
    sortOrder: 0,
    type: "SIMPLE",
    kitchenStationId: null,
    kitchenStation: null,
    fallbackStation: { id: "s1", name: "Cozinha" },
    preparationTimeMinutes: 25,
    modifierGroups: [],
    ...extra,
  };
}
const categoria = (extra = {}) => ({ id: "c1", name: "Calzones", isActive: true, brands: [], mainStoreHidden: false, ...extra });
const MARCAS = [
  { id: MAIN_STORE_ID, name: "Caserita" },
  { id: "b-dom", name: "Dom Vitorio" },
  { id: "b-sab", name: "Sabor da Casa" },
  { id: "b-qua", name: "Quarta Loja" },
];

test("onde vende: uma, duas, tres e mais lojas; a curta do celular; sem categoria; a marca de cardapio proprio", () => {
  const uma = regras.lojasDoProduto(produto(), [categoria()], MARCAS, "Loja principal");
  assert.deepEqual(uma, { nomes: ["Caserita"], categoria: "Calzones", propria: null, principal: "Caserita" });
  assert.deepEqual(regras.fraseDasLojas(uma, juntar), {
    key: "cardapio.casa.produto.cabeca.lojasUma",
    params: { loja: "Caserita", categoria: "Calzones" },
  });
  assert.deepEqual(regras.fraseDasLojas(uma, juntar, true), { key: "cardapio.casa.produto.cabeca.curtaUma", params: { loja: "Caserita" } });

  const duas = regras.lojasDoProduto(produto(), [categoria({ brands: [{ brandId: "b-dom" }] })], MARCAS, "Loja principal");
  assert.deepEqual(duas.nomes, ["Caserita", "Dom Vitorio"]);
  assert.deepEqual(regras.fraseDasLojas(duas, (itens) => itens.join(" + ")), {
    key: "cardapio.casa.produto.cabeca.lojasDuas",
    params: { lojas: "Caserita + Dom Vitorio", categoria: "Calzones" },
  });
  assert.equal(regras.fraseDasLojas(duas, juntar, true).key, "cardapio.casa.produto.cabeca.curtaDuas");

  const tres = regras.lojasDoProduto(produto(), [categoria({ brands: [{ brandId: "b-dom" }, { brandId: "b-sab" }] })], MARCAS, "x");
  assert.equal(regras.fraseDasLojas(tres, juntar).key, "cardapio.casa.produto.cabeca.lojasTres");
  assert.equal(regras.fraseDasLojas(tres, juntar, true).key, "cardapio.casa.produto.cabeca.curtaTres");

  const todas = regras.lojasDoProduto(
    produto(),
    [categoria({ brands: [{ brandId: "b-dom" }, { brandId: "b-sab" }, { brandId: "b-qua" }] })],
    MARCAS,
    "x",
  );
  assert.deepEqual(regras.fraseDasLojas(todas, juntar), { key: "cardapio.casa.produto.cabeca.lojasMuitas", params: { quantas: 4, categoria: "Calzones" } });
  assert.deepEqual(regras.fraseDasLojas(todas, juntar, true), { key: "cardapio.casa.produto.cabeca.curtaMuitas", params: { quantas: 4 } });

  /* Sem categoria: so na principal (o nome do seletor; sem marcas, o nome da casca). */
  const solto = regras.lojasDoProduto(produto({ categoryId: null, category: null }), [], [], "Loja principal");
  assert.deepEqual(solto, { nomes: ["Loja principal"], categoria: null, propria: null, principal: "Loja principal" });
  assert.deepEqual(regras.fraseDasLojas(solto, juntar), { key: "cardapio.casa.produto.cabeca.semCategoriaNaLoja", params: { loja: "Loja principal" } });

  /* A copia de marca separada: tirada da principal e so numa marca de cardapio proprio. */
  const marcas = [...MARCAS.slice(0, 1), { id: "b-dom", name: "Dom Vitorio", ownMenuAt: "2026-11-01T00:00:00.000Z" }];
  const propria = regras.lojasDoProduto(produto(), [categoria({ mainStoreHidden: true, brands: [{ brandId: "b-dom" }] })], marcas, "x");
  assert.deepEqual(regras.fraseDasLojas(propria, juntar), {
    key: "cardapio.casa.produto.cabeca.proprio",
    params: { loja: "Dom Vitorio", principal: "Caserita" },
  });
  /* Tirada da principal e sem marca: nenhuma loja, nenhuma frase. */
  const nenhuma = regras.lojasDoProduto(produto(), [categoria({ mainStoreHidden: true })], MARCAS, "x");
  assert.equal(regras.fraseDasLojas(nenhuma, juntar), null);
});

test("Mudou hoje, ontem e em: a regra compara o dia do relogio que recebe", () => {
  const relogio = {
    diaDe: (valor) => valor.slice(0, 10),
    hoje: () => "2026-11-30",
    ontemDe: (dia) => (dia === "2026-11-30" ? "2026-11-29" : "x"),
    hora: (valor) => valor.slice(11, 16),
    data: (valor) => valor.slice(0, 10).split("-").reverse().join("/"),
  };
  assert.deepEqual(regras.quandoMudou("2026-11-30T19:41:00.000Z", relogio), { key: "cardapio.casa.produto.cabeca.mudouHoje", params: { hora: "19:41" } });
  assert.deepEqual(regras.quandoMudou("2026-11-29T08:05:00.000Z", relogio), { key: "cardapio.casa.produto.cabeca.mudouOntem", params: { hora: "08:05" } });
  assert.deepEqual(regras.quandoMudou("2026-11-27T10:00:00.000Z", relogio), { key: "cardapio.casa.produto.cabeca.mudouEm", params: { data: "27/11/2026" } });
  assert.equal(regras.quandoMudou(null, relogio), null);
  assert.equal(regras.quandoMudou("ontem", relogio), null);
});

test("Mudou hoje e ontem pelo relogio de producao: o calendario da filial (Sao Paulo), nunca o dia em UTC", (t) => {
  /* Agora: 30/11 as 09:00 em Sao Paulo (12:00 em UTC). */
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-30T12:00:00.000Z") });
  const relogio = regras.RELOGIO_DA_FILIAL;
  /* 22:30 de 29/11 em Sao Paulo ja e 30/11 em UTC: o dia e o da filial, ontem. */
  assert.deepEqual(regras.quandoMudou("2026-11-30T01:30:00.000Z", relogio), {
    key: "cardapio.casa.produto.cabeca.mudouOntem",
    params: { hora: "22:30" },
  });
  /* 00:30 de 30/11 em Sao Paulo: hoje, com a hora da filial. */
  assert.deepEqual(regras.quandoMudou("2026-11-30T03:30:00.000Z", relogio), {
    key: "cardapio.casa.produto.cabeca.mudouHoje",
    params: { hora: "00:30" },
  });
  assert.deepEqual(regras.quandoMudou("2026-11-27T10:00:00.000Z", relogio), {
    key: "cardapio.casa.produto.cabeca.mudouEm",
    params: { data: "27/11/2026" },
  });
});

test("posicao real na loja: a ordem da vitrine entre os que estao no cardapio; fora, nao aparece", () => {
  const lista = [
    produto({ id: "a", name: "Zeta", sortOrder: 0 }),
    produto({ id: "b", name: "Alfa", sortOrder: 1 }),
    produto({ id: "c", name: "Beta", sortOrder: 1 }),
    produto({ id: "d", name: "Fora", sortOrder: 0, isActive: false }),
    produto({ id: "e", name: "Outra", sortOrder: 0, categoryId: "c2" }),
  ];
  const categorias = [categoria(), categoria({ id: "c2", name: "Bebidas" })];
  assert.deepEqual(regras.posicaoNaLoja(lista[2], lista, categorias), { tipo: "na-loja", posicao: 3, total: 3, categoria: "Calzones" });
  assert.deepEqual(regras.posicaoNaLoja(lista[0], lista, categorias), { tipo: "na-loja", posicao: 1, total: 3, categoria: "Calzones" });
  assert.deepEqual(regras.posicaoNaLoja(lista[3], lista, categorias), { tipo: "fora", categoria: "Calzones" });
  assert.deepEqual(regras.posicaoNaLoja(lista[1], lista, [categoria({ isActive: false })]), { tipo: "fora", categoria: "Calzones" });
  assert.equal(regras.posicaoNaLoja(produto({ categoryId: null }), lista, categorias), null);
});

test("nome de 2 a 120 e os avisos de letras so para os canais que publicam a loja do produto", () => {
  assert.deepEqual(regras.erroDoNome("   "), { key: "cardapio.casa.produto.campo.nomeVazio" });
  assert.deepEqual(regras.erroDoNome(" a "), { key: "cardapio.casa.produto.campo.nomeCurto" });
  assert.equal(regras.erroDoNome("Ab"), null);
  assert.equal(regras.NOME_MAX, 120);
  assert.equal(regras.DESCRICAO_MAX, 500);

  const conexoes = [
    { provedor: "ifood", papel: "publica", loja: null },
    { provedor: "99food", papel: "recebe", loja: "b-dom" },
  ];
  const canais = regras.canaisDoTexto(produto(), conexoes);
  assert.deepEqual(canais, { ifood: true, noventaENove: false }, "a 99Food da Dom nao le o produto que so vende na principal");
  const naDom = produto({ category: { id: "c1", name: "Calzones", brands: [{ brandId: "b-dom" }], mainStoreHidden: false } });
  assert.deepEqual(regras.canaisDoTexto(naDom, conexoes), { ifood: true, noventaENove: true });
  assert.deepEqual(regras.canaisDoTexto(naDom, []), { ifood: false, noventaENove: false });
  assert.deepEqual(regras.canaisDoTexto(naDom, [{ provedor: "ifood", papel: "recebe", loja: null }]).ifood, false, "o iFood que so recebe pedidos nao publica nome");

  const longo = "x".repeat(101);
  assert.deepEqual(regras.avisosDoNome(longo, { ifood: true, noventaENove: true }), [
    { key: "cardapio.casa.produto.campo.nomeIfood", params: { letras: 101, tirar: 1 } },
    { key: "cardapio.casa.produto.campo.nome99" },
  ]);
  assert.deepEqual(regras.avisosDoNome("x".repeat(51), { ifood: true, noventaENove: true }), [{ key: "cardapio.casa.produto.campo.nome99" }]);
  assert.deepEqual(regras.avisosDoNome("x".repeat(50), { ifood: true, noventaENove: true }), []);
  assert.deepEqual(regras.avisosDoNome(longo, { ifood: false, noventaENove: false }), []);
  assert.deepEqual(regras.avisoDaDescricao("y".repeat(301), { ifood: false, noventaENove: true }), { key: "cardapio.casa.produto.campo.descricao99" });
  assert.equal(regras.avisoDaDescricao("y".repeat(300), { ifood: false, noventaENove: true }), null);
});

test("etiquetas: tres de 18, a repetida sem olhar a caixa da letra, a vazia nao conta", () => {
  assert.deepEqual(regras.porEtiqueta([], "  Mais   pedida "), { ok: true, etiquetas: ["Mais pedida"], posta: "Mais pedida" });
  assert.deepEqual(regras.porEtiqueta(["Mais pedida"], "MAIS PEDIDA"), { ok: false, motivo: "repetida" });
  assert.deepEqual(regras.porEtiqueta(["a", "b", "c"], "d"), { ok: false, motivo: "cheia" });
  assert.deepEqual(regras.porEtiqueta(["a"], "   "), { ok: false, motivo: "vazia" });
  const cortada = regras.porEtiqueta([], "Receita da familia inteira");
  assert.ok(cortada.ok);
  assert.equal(cortada.posta.length, 18);
  assert.deepEqual(regras.tirarEtiqueta(["a", "b", "c"], "b"), ["a", "c"]);
});

test("a parte de cada motivo que impede vender, e o campo do conserto", () => {
  assert.equal(regras.parteDaRegra("no-price"), "nome");
  assert.equal(regras.parteDaRegra("no-category"), "nome");
  assert.equal(regras.parteDaRegra("station-inactive"), "preparo");
  assert.equal(regras.parteDaRegra("group-empty"), "complementos");
  assert.equal(regras.parteDaRegra("no-cost"), "custo");
  assert.equal(regras.parteDaRegra("no-photo"), null, "a foto mora na coluna, nao numa parte");
  const partes = regras.partesQueImpedem([
    { nivel: "naoVende", regra: "group-empty" },
    { nivel: "confira", regra: "no-price" },
    { nivel: "naoVende", regra: "no-station" },
  ]);
  assert.deepEqual([...partes].sort(), ["complementos", "preparo"]);
  assert.equal(regras.campoDoConserto("preco", "p1"), "produto.preco:p1");
});

test("tirar do cardapio: os banners que apontam o produto na loja dele e a frase a mais", () => {
  const banners = [
    { title: "Terca da pizza", active: true, targetKind: "PRODUCT", targetRef: "p1", brandId: null },
    { title: "Desligado", active: false, targetKind: "PRODUCT", targetRef: "p1", brandId: null },
    { title: "Outro produto", active: true, targetKind: "PRODUCT", targetRef: "p2", brandId: null },
    { title: "Categoria", active: true, targetKind: "CATEGORY", targetRef: "p1", brandId: null },
    { title: "Na Dom", active: true, targetKind: "PRODUCT", targetRef: "p1", brandId: "b-dom" },
  ];
  assert.deepEqual(regras.bannersDoProduto(banners, produto()), ["Terca da pizza"], "o banner da Dom nao mostra o produto que so vende na principal");
  assert.deepEqual(regras.fraseDosDestaques(["Terca da pizza"], true, juntar), {
    key: "cardapio.casa.produto.rodape.emBannerEPecaTambem",
    params: { banner: "Terca da pizza" },
  });
  assert.deepEqual(regras.fraseDosDestaques(["Terca da pizza"], false, juntar), { key: "cardapio.casa.produto.rodape.emBanner", params: { banner: "Terca da pizza" } });
  assert.deepEqual(regras.fraseDosDestaques(["A", "B"], false, (itens) => itens.join(" e ")), {
    key: "cardapio.casa.produto.rodape.emBanners",
    params: { banners: "'A' e 'B'" },
  });
  assert.equal(regras.fraseDosDestaques(["A", "B"], true, juntar).key, "cardapio.casa.produto.rodape.emBannersEPecaTambem");
  assert.deepEqual(regras.fraseDosDestaques([], true, juntar), { key: "cardapio.casa.produto.rodape.emPecaTambem" });
  assert.equal(regras.fraseDosDestaques([], false, juntar), null);
});

test("quem prepara: as pracas ligadas e a propria desligada, a padrao marcada e a ajuda certa", () => {
  const pracas = [
    { id: "s2", name: "Bar", isActive: true, sortOrder: 2 },
    { id: "s1", name: "Cozinha", isActive: true, sortOrder: 1 },
    { id: "s3", name: "Forno", isActive: false, sortOrder: 3 },
  ];
  assert.deepEqual(
    regras.pracasDoProduto(produto(), pracas).map((praca) => praca.id),
    ["s1", "s2"],
  );
  const comPropria = regras.pracasDoProduto(produto({ kitchenStationId: "s3" }), pracas);
  assert.deepEqual(comPropria.at(-1), { id: "s3", nome: "Forno", desligada: true });
  assert.equal(regras.pracasNoSegmentado(["Cozinha", "Bar"]), true);
  assert.equal(regras.pracasNoSegmentado(["A", "B", "C", "D", "E"]), false, "mais de 4 vao para o painel");
  assert.equal(regras.pracasNoSegmentado(["Cozinha quente do fundo", "Bar do salao principal"]), false, "nomes longos demais para a linha");
  assert.equal(regras.pracasNoSegmentado([]), false);

  const opcoes = regras.pracasDoProduto(produto(), pracas);
  assert.equal(regras.pracaMostrada(produto({ kitchenStationId: "s2" }), opcoes), "s2");
  assert.equal(regras.pracaMostrada(produto(), opcoes), "s1", "sem praca propria, a padrao para onde ele vai");
  assert.equal(regras.pracaMostrada(produto({ fallbackStation: null }), opcoes), "s1");

  assert.deepEqual(regras.ajudaDaPraca(produto(), pracas), { key: "cardapio.casa.produto.campo.pracaPadrao", params: { praca: "Cozinha" } });
  assert.deepEqual(regras.ajudaDaPraca(produto({ kitchenStationId: "s1" }), pracas), { key: "cardapio.casa.produto.campo.pracaAjuda" });
  assert.deepEqual(regras.ajudaDaPraca(produto({ fallbackStation: null }), pracas), { key: "cardapio.casa.produto.campo.pracaNenhuma" });
  assert.deepEqual(
    regras.ajudaDaPraca(produto({ kitchenStationId: "s1" }), pracas.map((praca) => ({ ...praca, isActive: false }))),
    { key: "cardapio.casa.produto.campo.pracaNenhuma" },
  );
});

test("qualidade da foto: so quando nao esta bem, pela regua da loja, e nunca impede salvar", () => {
  assert.equal(regras.qualidadeDaFoto(null), null);
  assert.equal(regras.qualidadeDaFoto({ width: 1200, height: 900, bytes: 200_000 }), null);
  assert.deepEqual(regras.qualidadeDaFoto({ width: 1700, height: 1275, bytes: null }), { key: "cardapio.casa.produto.foto.qualidade.maior", params: { px: 900 } });
  assert.deepEqual(regras.qualidadeDaFoto({ width: 4000, height: 3000, bytes: 3_000_000 }), { key: "cardapio.casa.produto.foto.qualidade.crua", params: { segundos: 15 } });
  assert.deepEqual(regras.qualidadeDaFoto({ width: 4000, height: 3000, bytes: null }), { key: "cardapio.casa.produto.foto.qualidade.cruaSemPeso", params: { px: 900 } });
  assert.deepEqual(regras.qualidadeDaFoto({ width: 1000, height: 750, bytes: 1_100_000 }).key, "cardapio.casa.produto.foto.qualidade.crua", "pesada pelos bytes");
});

test("pedido ao fotografo: as oito linhas, com o que faltou dito como a combinar", () => {
  const linhas = regras.linhasDoPedido("  Calzone ", { marca: "Fundo de madeira", capa: "  ", detalhe: "" }, "a combinar");
  assert.equal(linhas.length, 8);
  assert.deepEqual(linhas[0], { key: "cardapio.casa.produto.foto.pedido.linha.prato", params: { nome: "Calzone" } });
  assert.deepEqual(linhas[5], { key: "cardapio.casa.produto.foto.pedido.linha.marca", params: { texto: "Fundo de madeira" } });
  assert.deepEqual(linhas[6].params, { texto: "a combinar" });
  assert.deepEqual(linhas[7].params, { texto: "a combinar" });
  assert.equal(regras.PEDIDO_MAX, 200);
});

test("a serie do Proximo: a da chegada quando o produto esta nela; senao a categoria na ordem da loja", () => {
  const lista = [
    produto({ id: "a", name: "Beta", sortOrder: 0 }),
    produto({ id: "b", name: "Alfa", sortOrder: 0 }),
    produto({ id: "c", name: "Gama", sortOrder: 2 }),
    produto({ id: "d", name: "Fora", sortOrder: 0, isActive: false }),
    produto({ id: "e", name: "Outra", categoryId: "c2" }),
  ];
  assert.deepEqual(serie.serieDaCategoria(lista[0], lista), { ids: ["b", "a", "c"], tipo: "categoria" });
  assert.deepEqual(serie.serieDaCategoria(lista[3], lista).ids, ["d"], "fora do cardapio, a serie e a dos que estao fora");
  const daBusca = { ids: ["c", "a"], tipo: "busca", nome: "sem foto" };
  assert.ok(serie.serieDoProduto(lista[0], daBusca, lista) === daBusca);
  assert.deepEqual(serie.serieDoProduto(lista[1], daBusca, lista).tipo, "categoria", "o produto fora da serie da chegada cai na categoria");

  const passo = serie.passoNaSerie({ ids: ["x", "a", "y", "c"], tipo: "categoria" }, "a", (id) => id !== "y");
  assert.deepEqual(passo, { posicao: 2, total: 3, anterior: "x", proximo: "c" }, "o que sumiu nao conta");
  assert.equal(serie.passoNaSerie({ ids: ["x"], tipo: "categoria" }, "a", () => true), null);

  const naCategoria = { ids: ["b", "a", "c"], tipo: "categoria" };
  const passoA = serie.passoNaSerie(naCategoria, "a", () => true);
  assert.deepEqual(serie.rotuloDoProximo(naCategoria, passoA, "Gama", false), {
    key: "cardapio.casa.produto.rodape.proximo",
    params: { posicao: 3, total: 3, nome: "Gama" },
  });
  assert.deepEqual(serie.rotuloDoProximo(naCategoria, passoA, "Gama", true), { key: "cardapio.casa.produto.rodape.proximoCurto", params: { posicao: 3, total: 3 } });
  const semFoto = { ids: ["a", "c"], tipo: "filtro", nome: "sem foto" };
  const passoSemFoto = serie.passoNaSerie(semFoto, "a", () => true);
  assert.deepEqual(serie.rotuloDoProximo(semFoto, passoSemFoto, "Gama", false), {
    key: "cardapio.casa.produto.rodape.proximoDa",
    params: { posicao: 2, total: 2, serie: "sem foto", nome: "Gama" },
  });
  assert.equal(serie.rotuloDoProximo(semFoto, passoSemFoto, "Gama", true).key, "cardapio.casa.produto.rodape.proximoDaCurto");
});

test("o valor das partes Nome e preco e Preparo: o que falta vence o valor", () => {
  const ctx = {
    data: {
      groupsById: new Map(),
      allCategories: [categoria()],
      stations: [
        { id: "s1", name: "Cozinha", isActive: true, sortOrder: 1 },
        { id: "s2", name: "Bar", isActive: true, sortOrder: 2 },
      ],
    },
  };
  assert.deepEqual(valorNome(produto(), ctx), { key: "cardapio.casa.produto.valor.nome", params: { preco: formatadores.formatCurrency(3990), categoria: "Calzones" } });
  assert.deepEqual(valorNome(produto({ priceCents: 0 }), ctx), { key: "cardapio.casa.produto.valor.semPreco" });
  assert.deepEqual(valorNome(produto({ description: "  " }), ctx), { key: "cardapio.casa.produto.valor.faltaDescricao" });
  assert.deepEqual(valorNome(produto({ categoryId: null, category: null }), ctx), {
    key: "cardapio.casa.produto.valor.nomeSemCategoria",
    params: { preco: formatadores.formatCurrency(3990) },
  });

  assert.deepEqual(valorPreparo(produto(), ctx), { key: "cardapio.casa.produto.valor.preparo", params: { praca: "Cozinha", minutos: 25 } });
  assert.deepEqual(valorPreparo(produto({ kitchenStationId: "s2" }), ctx), { key: "cardapio.casa.produto.valor.preparo", params: { praca: "Bar", minutos: 25 } });
  assert.deepEqual(valorPreparo(produto({ preparationTimeMinutes: null }), ctx), { key: "cardapio.casa.produto.valor.preparoSemTempo", params: { praca: "Cozinha" } });
  assert.deepEqual(valorPreparo(produto({ type: "SERVICE" }), ctx), { key: "cardapio.casa.produto.valor.servico" });
  assert.deepEqual(valorPreparo(produto({ fallbackStation: null }), ctx), { key: "cardapio.casa.produto.valor.preparoSemPraca" });
});

/* ---------- os catalogos e a pasta ---------- */

function folhas(no, prefixo = "") {
  return Object.entries(no).flatMap(([chave, valor]) => (valor && typeof valor === "object" ? folhas(valor, `${prefixo}${chave}.`) : [`${prefixo}${chave}`]));
}
function ler(no, caminho) {
  return caminho.split(".").reduce((atual, parte) => (atual && typeof atual === "object" ? atual[parte] : undefined), no);
}
function arquivosDaPasta() {
  return readdirSync(PASTA)
    .filter((nome) => /\.(tsx?|css)$/.test(nome))
    .map((nome) => ({ nome, texto: readFileSync(join(PASTA, nome), "utf8") }));
}

test("os dois catalogos do ramo tem as mesmas chaves, todas com texto, e os mesmos {{valores}}", () => {
  const pt = folhas(ptBR).sort();
  const en = folhas(enUS).sort();
  assert.deepEqual(pt, en);
  assert.ok(pt.length > 180, `o ramo tem ${pt.length} frases`);
  const valores = (texto) => [...String(texto).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();
  for (const chave of pt) {
    assert.equal(typeof ler(ptBR, chave), "string", chave);
    assert.ok(ler(ptBR, chave).trim().length > 0, `${chave} vazia em pt-BR`);
    assert.ok(ler(enUS, chave).trim().length > 0, `${chave} vazia em en-US`);
    assert.deepEqual(valores(ler(enUS, chave)), valores(ler(ptBR, chave)), `${chave}: os {{valores}} das duas linguas`);
  }
});

test("toda chave cardapio.casa.produto escrita na pasta existe nos dois catalogos", () => {
  const usadas = new Set();
  for (const { texto } of arquivosDaPasta()) {
    for (const achado of texto.matchAll(/"cardapio\.casa\.produto\.([A-Za-z0-9_.]+)"/g)) usadas.add(achado[1]);
  }
  assert.ok(usadas.size > 120, `a pasta usa ${usadas.size} chaves do ramo`);
  const faltam = [...usadas].filter((chave) => typeof ler(ptBR, chave) !== "string" || typeof ler(enUS, chave) !== "string");
  assert.deepEqual(faltam, []);
});

test("a pasta do produto aberto: sem esboco, so ASCII, so LF", () => {
  const arquivos = arquivosDaPasta();
  assert.ok(arquivos.length >= 20, `${arquivos.length} arquivos`);
  for (const { nome, texto } of arquivos) {
    assert.ok(!texto.includes("casa:stub"), `${nome} ainda e esboco`);
    const linha = texto.split("\n").findIndex((trecho) => /[^\x00-\x7F]/.test(trecho));
    assert.equal(linha, -1, `${nome}:${linha + 1} tem caractere fora do ASCII`);
    assert.ok(!texto.includes("\r"), `${nome} tem CR`);
  }
});
