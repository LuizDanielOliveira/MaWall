import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { React, act, flush, loadComponent, mount } from "./test-support/component-harness.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A CONTA DE PRONTIDAO DA CASA DO CARDAPIO (Prato, conceito 4.1 "Uma conta
 * so"): cada regra de "nao vende", "vende, mas confira", "falta completar" e
 * "organizacao"; a ordem dos motivos conferida contra a de
 * `resolveProductState` (a fonte, nunca uma lista copiada); "bloqueio vence
 * pausa"; "sem custo" so com custo na filial; "sem ficha" so com insumos; ids
 * estaveis; os contadores do trilho; o caso real da Caserita de 26/11 num
 * recorte congelado aqui (a bancada mora fora do git); o "a partir de" da
 * loja; o lote de "Por de volta" e de tempo; o desfazer de varias de uma vez.
 * E os ganchos montados de verdade, com uma api falsa: `restaurar`,
 * `runMany("restore")`, `runMany("prep")`, a frase de cada acao de lote nos
 * dois idiomas, e as falhas a vista (o lote resolve a do mesmo campo, o
 * Desfazer que nao volta fica fora do selo, `clearErrors` limpa).
 * As frases sao conferidas pela chave (o texto mora no catalogo); comentario
 * e texto deste arquivo sem acento (catraca de i18n). So texto, numero e
 * objeto simples nos asserts (nunca elemento React nem do DOM).
 */
registerTsxHooks();

const {
  CAMPO,
  NOME_MAX_IFOOD,
  PRONTIDAO_VAZIA,
  REGRAS,
  ROTULO_DO_NIVEL,
  linhaDaPendencia,
  maisMotivos,
  missingOf,
  motivosQueImpedem,
  primeiroMotivo,
  prontidao,
  rotuloDoConserto,
  tituloDaPendencia,
} = await import("../features/cardapio/model/completude.ts");
const { contadoresDe, inicioCompleto } = await import("../features/cardapio/model/contadores.ts");
const { aPartirDoPainel, precoNaLoja } = await import("../features/cardapio/model/a-partir-de.ts");
const { aPartirDeCents, gruposNaLoja } = await import("../features/cardapio/casa/espelho/espelho-vitrine.ts");
const { fromPriceOf, saleStates } = await import("../features/cardapio/model/venda.ts");
const { afterOf, bulkInverse, bulkItems, isAtomicUndo, tempoDeLoteValido } = await import(
  "../features/cardapio/model/lote.ts"
);
const { BULK_ACTIONS, createHistoryStore, labelOf } = await import("../features/cardapio/model/historico.ts");
const { desfazerPelaAcao, desviosEmCadeia, entradasDesde, ordemDeDesfazer } = await import(
  "../features/cardapio/hooks/use-history.ts"
);
const { indexModifierGroups, resolveProductState } = await import("./menu-product-state.js");
const ptBR = (await import("../i18n/locales/parts/cardapio-casa/completude.pt-BR.ts")).default;
const enUS = (await import("../i18n/locales/parts/cardapio-casa/completude.en-US.ts")).default;
/* Os dois agregadores da parte "cardapio": as frases da barra do lote e do historico moram neles. */
const ptBRCardapio = (await import("../i18n/locales/parts/pt-BR.cardapio.ts")).default;
const enUSCardapio = (await import("../i18n/locales/parts/en-US.cardapio.ts")).default;

const RAMO = "cardapio.casa.completude.";

/* ------------------------------ dados de mao ------------------------------ */

const cozinha = { id: "coz", name: "Cozinha", type: "KITCHEN", isActive: true, sortOrder: 1, isDefault: true };
const bar = { id: "bar", name: "Bar", type: "BAR", isActive: true, sortOrder: 2 };

function categoria(extra = {}) {
  return { id: "c1", name: "Pizzas", sortOrder: 1, isActive: true, brands: [], mainStoreHidden: false, ...extra };
}

function produto(extra = {}) {
  return {
    id: "p1",
    name: "Calabresa",
    type: "SIMPLE",
    sku: "X1",
    description: "Molho e calabresa",
    imageUrl: "https://img/x.jpg",
    priceCents: 4990,
    costCents: 1000,
    effectiveCostCents: 1000,
    costSource: "MANUAL",
    preparationTimeMinutes: 20,
    isActive: true,
    isAvailable: true,
    sortOrder: 0,
    categoryId: "c1",
    category: categoria(),
    kitchenStationId: "coz",
    kitchenStation: cozinha,
    modifierGroups: [],
    ...extra,
  };
}

function grupo(extra = {}) {
  return {
    id: "g1",
    name: "Sabores",
    description: null,
    builderRole: "HALVES",
    pricingMode: "MAX_OF_SELECTED",
    isActive: true,
    isRequired: true,
    minSelected: 1,
    maxSelected: 2,
    sortOrder: 0,
    modifiers: [
      { id: "m1", name: "Calabresa", priceCents: 5990, isActive: true, sortOrder: 1 },
      { id: "m2", name: "Portuguesa", priceCents: 6490, isActive: true, sortOrder: 2 },
    ],
    ...extra,
  };
}

/** O vinculo como a LISTA de produtos traz: o grupo sem as opcoes. */
const ligado = (alvo, sortOrder = 0) => ({
  id: `v-${alvo.id}`,
  modifierGroupId: alvo.id,
  sortOrder,
  modifierGroup: { id: alvo.id, name: alvo.name },
});

const conexao = (extra = {}) => ({
  publicId: "con1",
  provedor: "ifood",
  loja: null,
  nome: "iFood",
  papel: "publica",
  comissaoBps: null,
  comissaoEntregaIfoodBps: null,
  taxaPagamentoBps: null,
  ultimaConversa: null,
  ...extra,
});

function conta(entrada = {}) {
  const grupos = entrada.grupos ?? [];
  return prontidao({
    produtos: entrada.produtos ?? [produto()],
    categorias: entrada.categorias ?? [categoria()],
    pracas: entrada.pracas ?? [cozinha, bar],
    gruposPorId: new Map(grupos.map((item) => [item.id, item])),
    ...(entrada.views ? { views: entrada.views } : {}),
    lente: entrada.lente ?? { marca: null, nome: "Caserita" },
    conexoes: entrada.conexoes ?? [],
    temInsumos: entrada.temInsumos ?? false,
    ...(entrada.problemasNosCanais === undefined ? {} : { problemasNosCanais: entrada.problemasNosCanais }),
  });
}

const ids = (resultado) => resultado.pendencias.map((pendencia) => pendencia.id);
const achar = (resultado, id) => resultado.pendencias.find((pendencia) => pendencia.id === id);
const doProduto = (resultado, id) => (resultado.porProduto.get(id) ?? []).map((pendencia) => pendencia.id);

const NADA = { produtos: null, sabores: null, complementos: null, categorias: null, producao: null, canais: null };

/* ------------------------------- as regras -------------------------------- */

test("produto completo: nenhuma pendencia, pronto 1 de 1 e o visto no Inicio", () => {
  const resultado = conta();
  assert.equal(resultado.total, 1);
  assert.equal(resultado.pronto, 1);
  assert.deepEqual(ids(resultado), []);
  assert.deepEqual(resultado.contadores, { inicio: { fracao: [1, 1] }, ...NADA });
  assert.equal(inicioCompleto(resultado.contadores), true);
  assert.equal(resultado.usaCusto, true);
  assert.equal(resultado.temInsumos, false);
});

test("fora do cardapio e decisao, nao pendencia: fica fora da conta", () => {
  const resultado = conta({
    produtos: [produto({ id: "p1" }), produto({ id: "p2", isActive: false, isAvailable: false, imageUrl: null, priceCents: 0 })],
  });
  assert.equal(resultado.total, 1);
  assert.equal(resultado.pronto, 1);
  assert.equal(resultado.porProduto.has("p2"), false);
  assert.ok(resultado.pendencias.every((pendencia) => !pendencia.produtos.includes("p2")));
});

test("categoria desligada: uma pendencia da categoria com os produtos dela, e o conserto liga", () => {
  const bebidas = categoria({ id: "c2", name: "Bebidas", isActive: false });
  const resultado = conta({
    categorias: [categoria(), bebidas],
    produtos: [
      produto({ id: "p1", categoryId: "c2", category: bebidas }),
      produto({ id: "p2", categoryId: "c2", category: bebidas }),
      produto({ id: "p3" }),
    ],
  });
  const pendencia = achar(resultado, "c:c2:desligada");
  assert.ok(pendencia);
  assert.equal(pendencia.nivel, "naoVende");
  assert.equal(pendencia.regra, "category-inactive");
  assert.deepEqual(pendencia.alvo, { tipo: "categoria", id: "c2" });
  assert.deepEqual(pendencia.produtos, ["p1", "p2"]);
  assert.deepEqual(pendencia.conserto, { tipo: "ligar", entidade: "categoria", id: "c2" });
  assert.deepEqual(pendencia.texto, { key: `${RAMO}texto.categoriaDesligada`, params: { count: 2, nome: "Bebidas" } });
  assert.deepEqual(linhaDaPendencia(pendencia), {
    key: `${RAMO}linha.categoriaDesligada`,
    params: { nome: "Bebidas", loja: "", praca: "" },
  });
  assert.deepEqual(rotuloDoConserto(pendencia, "inicio"), { key: `${RAMO}conserto.ligar` });
  assert.deepEqual(rotuloDoConserto(pendencia, "linha"), { key: `${RAMO}conserto.ligarNaLinha` });
  assert.equal(tituloDaPendencia(pendencia), null, "o titulo e o nome da categoria");
  assert.equal(resultado.pronto, 1);
  assert.deepEqual(resultado.contadores.produtos, { n: 2, tom: "warn" });
});

test("filial sem praca ligada: o produto sem praca propria e sem padrao nao vende; servico passa", () => {
  const semPraca = { kitchenStationId: null, kitchenStation: null, fallbackStation: null };
  const resultado = conta({
    produtos: [produto({ id: "p1", ...semPraca }), produto({ id: "p2", type: "SERVICE", ...semPraca })],
  });
  const pendencia = achar(resultado, "e:*:nenhuma");
  assert.equal(pendencia.nivel, "naoVende");
  assert.equal(pendencia.regra, "no-station");
  assert.deepEqual(pendencia.alvo, { tipo: "filial", id: "*" });
  assert.deepEqual(pendencia.produtos, ["p1"]);
  assert.deepEqual(pendencia.conserto, { tipo: "ir", destino: { area: "producao" } });
  assert.deepEqual(pendencia.texto, { key: `${RAMO}texto.nenhumaPraca` });
  assert.deepEqual(rotuloDoConserto(pendencia, "inicio"), { key: `${RAMO}conserto.verEmProducao` });
  assert.deepEqual(rotuloDoConserto(pendencia, "linha"), { key: `${RAMO}conserto.producao` });
  assert.deepEqual(resultado.contadores.producao, { n: 1, tom: "warn" });
  assert.deepEqual(doProduto(resultado, "p2"), []);
});

test("praca desligada: a pendencia e da praca, e o conserto liga a praca pelo nome", () => {
  const barDesligado = { ...bar, isActive: false };
  const resultado = conta({
    pracas: [cozinha, barDesligado],
    produtos: [produto({ id: "p1", kitchenStationId: "bar", kitchenStation: barDesligado })],
  });
  const pendencia = achar(resultado, "e:bar:desligada");
  assert.equal(pendencia.nivel, "naoVende");
  assert.equal(pendencia.regra, "station-inactive");
  assert.deepEqual(pendencia.conserto, { tipo: "ligar", entidade: "praca", id: "bar" });
  assert.deepEqual(pendencia.texto, { key: `${RAMO}texto.pracaDesligada`, params: { count: 1, nome: "Bar" } });
  assert.deepEqual(rotuloDoConserto(pendencia, "inicio"), { key: `${RAMO}conserto.ligarPraca`, params: { nome: "Bar" } });
  assert.deepEqual(rotuloDoConserto(pendencia, "linha"), { key: `${RAMO}conserto.ligarPracaNaLinha`, params: { nome: "Bar" } });
  assert.deepEqual(resultado.contadores.producao, { n: 1, tom: "warn" });
});

test("grupo obrigatorio sem opcao a venda: o produto trava e o conserto abre o grupo", () => {
  const bordas = grupo({
    id: "g9",
    name: "Bordas",
    builderRole: "STANDARD",
    pricingMode: "ADDITIVE",
    maxSelected: 1,
    modifiers: [{ id: "b1", name: "Catupiry", priceCents: 900, isActive: false, sortOrder: 1 }],
  });
  const resultado = conta({ grupos: [bordas], produtos: [produto({ modifierGroups: [ligado(bordas)] })] });
  const pendencia = achar(resultado, "g:g9:sem-opcao");
  assert.equal(pendencia.nivel, "naoVende");
  assert.equal(pendencia.regra, "group-empty");
  assert.deepEqual(pendencia.alvo, { tipo: "grupo", id: "g9" });
  assert.deepEqual(pendencia.conserto, { tipo: "ir", destino: { area: "complementos", grupo: "g9" } });
  assert.deepEqual(pendencia.texto, { key: `${RAMO}texto.grupoSemOpcao`, params: { count: 1, nome: "Bordas" } });
  assert.deepEqual(rotuloDoConserto(pendencia, "inicio"), { key: `${RAMO}conserto.verGrupo`, params: { nome: "Bordas" } });
  assert.deepEqual(resultado.contadores.complementos, { n: 1, tom: "warn" });
});

test("sem preco: o produto que nao e montado nao vende; o montado nao", () => {
  const semPreco = conta({ produtos: [produto({ priceCents: 0 })] });
  const pendencia = achar(semPreco, "p:p1:sem-preco");
  assert.equal(pendencia.nivel, "naoVende");
  assert.equal(pendencia.regra, "no-price");
  assert.deepEqual(pendencia.conserto, { tipo: "campo", campo: CAMPO.preco });
  assert.deepEqual(pendencia.texto, { key: `${RAMO}texto.semPreco`, params: { nome: "Calabresa" } });
  assert.equal(rotuloDoConserto(pendencia, "inicio"), null, "o conserto e o campo de preco no lugar");
  assert.equal(semPreco.pronto, 0);

  // Pizza que cobra pelo sabor (metades com preco): montada.
  const sabores = grupo();
  const pizza = conta({ grupos: [sabores], produtos: [produto({ priceCents: 0, modifierGroups: [ligado(sabores)] })] });
  assert.deepEqual(ids(pizza), []);

  // Copo que cobra pelo tamanho (o grupo que da o preco, sem "sabor" no nome): montado.
  const copo = grupo({
    id: "g2",
    name: "Tamanho do copo",
    builderRole: "STANDARD",
    pricingMode: "ADDITIVE",
    maxSelected: 1,
    modifiers: [
      { id: "t1", name: "300 ml", priceCents: 1500, isActive: true, sortOrder: 1 },
      { id: "t2", name: "500 ml", priceCents: 2000, isActive: true, sortOrder: 2 },
    ],
  });
  const acai = conta({ grupos: [copo], produtos: [produto({ priceCents: 0, modifierGroups: [ligado(copo)] })] });
  assert.deepEqual(ids(acai), []);
});

test("sabor com preco 0 numa lista que da o preco: falta completar, sem derrubar a pizza; no combo e incluso", () => {
  const sabores = grupo({
    id: "g3",
    modifiers: [
      { id: "m1", name: "Calabresa", priceCents: 5990, isActive: true, sortOrder: 1 },
      { id: "m3", name: "Abobrinha", priceCents: 0, isActive: true, sortOrder: 2 },
    ],
  });
  const resultado = conta({ grupos: [sabores], produtos: [produto({ priceCents: 0, modifierGroups: [ligado(sabores)] })] });
  assert.equal(achar(resultado, "p:p1:sem-preco"), undefined, "a pizza continua montada");
  const pendencia = achar(resultado, "s:g3:m3:sem-preco");
  assert.equal(pendencia.nivel, "completar");
  assert.equal(pendencia.regra, "flavor-no-price");
  assert.deepEqual(pendencia.alvo, { tipo: "sabor", id: "m3", grupo: "g3" });
  assert.deepEqual(pendencia.produtos, ["p1"]);
  assert.deepEqual(pendencia.conserto, { tipo: "campo", campo: CAMPO.preco });
  assert.deepEqual(pendencia.texto, { key: `${RAMO}texto.saborSemPreco`, params: { lista: "Sabores", nome: "Abobrinha" } });
  assert.deepEqual(resultado.contadores.sabores, { n: 1, tom: "warn" });
  assert.equal(resultado.pronto, 1, "falta completar nao tira do pronto");

  // Combo de preco proprio: o sabor a zero e "incluso no preco" (conceito 6.6).
  const inclusos = grupo({
    id: "g4",
    name: "1a pizza - sabores",
    builderRole: "STANDARD",
    pricingMode: "ADDITIVE",
    maxSelected: 2,
    modifiers: [{ id: "i1", name: "Calabresa", priceCents: 0, isActive: true, sortOrder: 1 }],
  });
  const combo = conta({ grupos: [inclusos], produtos: [produto({ priceCents: 6990, modifierGroups: [ligado(inclusos)] })] });
  assert.deepEqual(ids(combo), []);
});

test("sem categoria dentro de uma marca nao vende; fora das marcas e so organizacao", () => {
  const dom = categoria({ id: "cd", name: "Pizzas da Dom", brands: [{ brandId: "b-dom" }], mainStoreHidden: true });
  const produtos = [produto({ id: "p1", categoryId: "cd", category: dom }), produto({ id: "p2", categoryId: null, category: null })];

  const naMarca = conta({ produtos, categorias: [dom], lente: { marca: "b-dom", nome: "Dom" } });
  assert.equal(naMarca.total, 2, "o sem categoria entra na conta da marca: e ela que o perde");
  const pendencia = achar(naMarca, "p:p2:sem-categoria");
  assert.equal(pendencia.nivel, "naoVende");
  assert.equal(pendencia.regra, "no-category");
  assert.deepEqual(pendencia.conserto, { tipo: "campo", campo: CAMPO.categoria });
  assert.deepEqual(pendencia.texto, { key: `${RAMO}texto.semCategoriaNaMarca`, params: { loja: "Dom", nome: "Calabresa" } });
  assert.deepEqual(linhaDaPendencia(pendencia), {
    key: `${RAMO}linha.semCategoriaNaMarca`,
    params: { nome: "Calabresa", loja: "Dom", praca: "" },
  });
  assert.deepEqual(rotuloDoConserto(pendencia, "linha"), { key: `${RAMO}conserto.porNumaCategoria` });
  assert.deepEqual(naMarca.contadores.categorias, { n: 1, tom: "warn" });
  assert.deepEqual(naMarca.contadores.produtos, { n: 1, tom: "warn" });
  assert.equal(naMarca.pronto, 1);

  const todas = conta({ produtos, categorias: [dom], lente: { marca: null, nome: "Todas" } });
  const juntos = achar(todas, "p:*:sem-categoria");
  assert.equal(juntos.nivel, "organizacao");
  assert.deepEqual(juntos.produtos, ["p2"]);
  assert.deepEqual(tituloDaPendencia(juntos), { key: `${RAMO}titulo.semCategoria`, params: { count: 1 } });
  assert.equal(todas.contadores.categorias, null);
  assert.equal(todas.pronto, 2);

  // Na loja principal: a categoria da Dom saiu dela; o sem categoria fica (vai para "Outros").
  const principal = conta({ produtos, categorias: [dom], lente: { marca: "none", nome: "Caserita" } });
  assert.equal(principal.total, 1);
  assert.equal(achar(principal, "p:*:sem-categoria").nivel, "organizacao");
});

test("as 3 atencoes viram vende, mas confira", () => {
  const semPropria = { kitchenStationId: null, kitchenStation: null, fallbackStation: { id: "coz", name: "Cozinha" } };
  const padrao = conta({ produtos: [produto({ id: "p1", ...semPropria }), produto({ id: "p2", ...semPropria })] });
  const pendencia = achar(padrao, "e:coz:sem-propria");
  assert.equal(pendencia.nivel, "confira");
  assert.equal(pendencia.regra, "station-default");
  assert.deepEqual(pendencia.alvo, { tipo: "praca", id: "coz" });
  assert.deepEqual(pendencia.produtos, ["p1", "p2"]);
  assert.deepEqual(pendencia.texto, { key: `${RAMO}texto.semPracaPropria`, params: { count: 2, praca: "Cozinha" } });
  assert.deepEqual(tituloDaPendencia(pendencia), { key: `${RAMO}titulo.semPracaPropria`, params: { count: 2 } });
  assert.deepEqual(rotuloDoConserto(pendencia, "inicio"), { key: `${RAMO}conserto.verEmProducao` });
  assert.equal(padrao.pronto, 2, "confira nao tira do pronto");
  assert.equal(padrao.contadores.produtos, null);

  const adicionais = grupo({
    id: "g5",
    name: "Adicionais",
    builderRole: "STANDARD",
    pricingMode: "ADDITIVE",
    minSelected: 2,
    maxSelected: 3,
    modifiers: [
      { id: "a1", name: "Bacon", priceCents: 500, isActive: true, sortOrder: 1 },
      { id: "a2", name: "Ovo", priceCents: 300, isActive: false, sortOrder: 2 },
    ],
  });
  const curto = achar(conta({ grupos: [adicionais], produtos: [produto({ modifierGroups: [ligado(adicionais)] })] }), "g:g5:pede-mais");
  assert.equal(curto.nivel, "confira");
  assert.equal(curto.regra, "group-short");
  assert.deepEqual(curto.texto, { key: `${RAMO}texto.pedeMais`, params: { min: 2, disponiveis: 1, nome: "Adicionais" } });
  assert.deepEqual(curto.conserto, { tipo: "ir", destino: { area: "complementos", grupo: "g5" } });

  const tempo = achar(conta({ produtos: [produto({ preparationTimeMinutes: null })] }), "p:p1:sem-tempo");
  assert.equal(tempo.nivel, "confira");
  assert.equal(tempo.regra, "no-prep-time");
  assert.deepEqual(tempo.conserto, { tipo: "campo", campo: CAMPO.tempo });
  assert.equal(rotuloDoConserto(tempo, "inicio"), null, "o conserto e o passo do tempo no lugar");
});

test("nome que trava a publicacao no iFood: so com conexao do iFood que publica para a loja do produto", () => {
  const longo = "X".repeat(112);
  const base = { produtos: [produto({ name: longo })] };
  assert.equal(achar(conta(base), "p:p1:nome-ifood"), undefined, "sem conexao");
  assert.equal(achar(conta({ ...base, conexoes: [conexao({ papel: "so-pedidos" })] }), "p:p1:nome-ifood"), undefined);
  assert.equal(achar(conta({ ...base, conexoes: [conexao({ papel: "com-erro" })] }), "p:p1:nome-ifood"), undefined);
  assert.equal(achar(conta({ ...base, conexoes: [conexao({ provedor: "99food" })] }), "p:p1:nome-ifood"), undefined);
  assert.equal(
    achar(conta({ ...base, conexoes: [conexao({ loja: "b-dom" })] }), "p:p1:nome-ifood"),
    undefined,
    "o produto nao chega a loja da conexao",
  );
  const pendencia = achar(conta({ ...base, conexoes: [conexao()] }), "p:p1:nome-ifood");
  assert.equal(pendencia.nivel, "confira");
  assert.equal(pendencia.regra, "ifood-name");
  assert.deepEqual(pendencia.texto, { key: `${RAMO}texto.nomeIfood`, params: { letras: 112, max: NOME_MAX_IFOOD, nome: longo } });
  assert.deepEqual(pendencia.conserto, { tipo: "campo", campo: CAMPO.nome });
  assert.deepEqual(rotuloDoConserto(pendencia, "inicio"), { key: `${RAMO}conserto.encurtarEmTodoLugar` });
  assert.equal(NOME_MAX_IFOOD, 100);
  assert.equal(
    achar(conta({ produtos: [produto({ name: "X".repeat(100) })], conexoes: [conexao()] }), "p:p1:nome-ifood"),
    undefined,
    "100 letras ainda publicam",
  );
});

test("sem foto e sem descricao: falta completar; pronto pede vender, foto e descricao", () => {
  const resultado = conta({
    produtos: [produto({ id: "p1", imageUrl: null }), produto({ id: "p2", description: "  " }), produto({ id: "p3" })],
  });
  const foto = achar(resultado, "p:p1:sem-foto");
  assert.equal(foto.nivel, "completar");
  assert.equal(foto.regra, "no-image");
  assert.deepEqual(foto.conserto, { tipo: "campo", campo: CAMPO.foto });
  assert.deepEqual(rotuloDoConserto(foto, "inicio"), { key: `${RAMO}conserto.porFoto` });
  assert.deepEqual(linhaDaPendencia(foto).key, `${RAMO}linha.semFoto`);
  const descricao = achar(resultado, "p:p2:sem-descricao");
  assert.equal(descricao.nivel, "completar");
  assert.equal(descricao.regra, "no-description");
  assert.deepEqual(rotuloDoConserto(descricao, "inicio"), { key: `${RAMO}conserto.escrever` });
  assert.equal(resultado.pronto, 1);
  assert.deepEqual(resultado.contadores.inicio, { fracao: [1, 3] });
  assert.equal(resultado.contadores.produtos, null, "falta completar nao e contador de Produtos");
  assert.equal(inicioCompleto(resultado.contadores), false);
});

test("sem codigo e sem custo sao organizacao; sem custo sobe com custo na filial; sem ficha so com insumos", () => {
  const crus = [
    produto({ id: "p1", sku: null, costCents: 0, effectiveCostCents: null, costSource: "UNKNOWN" }),
    produto({ id: "p2", sku: "", costCents: 0, effectiveCostCents: null, costSource: "UNKNOWN" }),
  ];
  const semUso = conta({ produtos: crus });
  assert.equal(semUso.usaCusto, false);
  const semCusto = achar(semUso, "p:*:sem-custo");
  assert.equal(semCusto.nivel, "organizacao");
  assert.equal(semCusto.regra, "no-cost");
  assert.deepEqual(semCusto.produtos, ["p1", "p2"]);
  assert.deepEqual(tituloDaPendencia(semCusto), { key: `${RAMO}titulo.semCusto`, params: { count: 2 } });
  const semCodigo = achar(semUso, "p:*:sem-codigo");
  assert.equal(semCodigo.nivel, "organizacao");
  assert.equal(semCodigo.regra, "no-sku");
  assert.equal(rotuloDoConserto(semCodigo, "inicio"), null, "organizacao nunca vira linha de O que falta");
  assert.equal(achar(semUso, "p:*:sem-ficha"), undefined, "sem insumos, nada de ficha");
  assert.equal(semUso.pronto, 2, "organizacao nunca tira do pronto");

  const comCusto = conta({ produtos: [...crus, produto({ id: "p3" })] });
  assert.equal(comCusto.usaCusto, true);
  assert.equal(achar(comCusto, "p:*:sem-custo").nivel, "completar");
  assert.deepEqual(achar(comCusto, "p:*:sem-custo").produtos, ["p1", "p2"]);
  assert.deepEqual(rotuloDoConserto(achar(comCusto, "p:*:sem-custo"), "inicio"), {
    key: `${RAMO}conserto.verOs`,
    params: { count: 2 },
  });

  const comFicha = conta({ produtos: [...crus, produto({ id: "p3", costCents: 0, effectiveCostCents: null, costSource: "RECIPE" })] });
  assert.equal(comFicha.usaCusto, true, "ficha tecnica tambem e custo em uso");
  assert.equal(achar(comFicha, "p:*:sem-custo").nivel, "completar");

  const insumos = conta({
    temInsumos: true,
    produtos: [
      produto({ id: "p1" }),
      produto({ id: "p2", costSource: "RECIPE" }),
      produto({ id: "p3", type: "SERVICE", kitchenStationId: null, kitchenStation: null }),
    ],
  });
  const semFicha = achar(insumos, "p:*:sem-ficha");
  assert.equal(semFicha.nivel, "completar");
  assert.equal(semFicha.regra, "no-recipe");
  assert.deepEqual(semFicha.produtos, ["p1"], "quem tem ficha e o servico ficam de fora");
  assert.deepEqual(semFicha.texto, { key: `${RAMO}texto.semFicha`, params: { count: 1 } });
  assert.equal(insumos.temInsumos, true);
});

/*
 * A ORDEM VEM DA FONTE: os bloqueios (ou as atencoes) de um mesmo produto na
 * ordem em que `resolveProductState` os devolve, o id sem o grupo
 * ("group-empty:g9" vira "group-empty"). Mudar a ordem em
 * `lib/menu-product-state.js` reprova aqui: a casa nao pode dizer "categoria
 * desligada" primeiro se o inspetor da tela de antes diz "praca".
 */
function regrasDaFonte(item, grupos, praca, tipo) {
  return resolveProductState(item, indexModifierGroups(grupos), praca)
    .issues.filter((motivo) => motivo.kind === tipo)
    .map((motivo) => motivo.id.split(":")[0]);
}

test("com mais de um motivo vale o primeiro, na ordem de menu-product-state", () => {
  const bebidas = categoria({ id: "c2", name: "Bebidas", isActive: false });
  const barDesligado = { ...bar, isActive: false };
  const vazio = grupo({
    id: "g9",
    name: "Bordas",
    builderRole: "STANDARD",
    pricingMode: "ADDITIVE",
    maxSelected: 1,
    modifiers: [{ id: "b1", name: "Catupiry", priceCents: 900, isActive: false, sortOrder: 1 }],
  });
  const bloqueado = produto({
    priceCents: 0,
    imageUrl: null,
    categoryId: "c2",
    category: bebidas,
    kitchenStationId: "bar",
    kitchenStation: barDesligado,
    modifierGroups: [ligado(vazio)],
  });
  const resultado = conta({ categorias: [bebidas], pracas: [cozinha, barDesligado], grupos: [vazio], produtos: [bloqueado] });
  assert.deepEqual(doProduto(resultado, "p1"), [
    "c:c2:desligada",
    "e:bar:desligada",
    "g:g9:sem-opcao",
    "p:p1:sem-preco",
    "p:p1:sem-foto",
  ]);
  assert.equal(primeiroMotivo(resultado, "p1").id, "c:c2:desligada");
  assert.equal(motivosQueImpedem(resultado, "p1").length, 4);
  assert.deepEqual(maisMotivos(resultado, "p1"), { key: `${RAMO}linha.maisMotivos`, params: { count: 3 } });
  assert.equal(maisMotivos(conta(), "p1"), null);

  // O "sem preco" e regra nova (nao existe em menu-product-state): fica fora da comparacao.
  const regrasQueImpedem = (resultadoDaConta) =>
    motivosQueImpedem(resultadoDaConta, "p1")
      .filter((pendencia) => pendencia.regra !== "no-price")
      .map((pendencia) => pendencia.regra);
  const fonte = regrasDaFonte(bloqueado, [vazio], barDesligado, "BLOCK");
  assert.equal(fonte.length, 3, "categoria, praca e grupo: os tres bloqueios no mesmo produto");
  assert.deepEqual(regrasQueImpedem(resultado), fonte);

  // A filial sem praca ligada no lugar da praca desligada (as duas nunca vem no mesmo produto).
  const semPraca = produto({
    categoryId: "c2",
    category: bebidas,
    kitchenStationId: null,
    kitchenStation: null,
    fallbackStation: null,
    modifierGroups: [ligado(vazio)],
  });
  const semNenhuma = conta({ categorias: [bebidas], grupos: [vazio], produtos: [semPraca] });
  const fonteSemPraca = regrasDaFonte(semPraca, [vazio], null, "BLOCK");
  assert.equal(fonteSemPraca.length, 3, "categoria, nenhuma praca e grupo");
  assert.deepEqual(regrasQueImpedem(semNenhuma), fonteSemPraca);

  // As 3 atencoes num produto so (o nome do iFood e regra nova e fica fora).
  const adicionais = grupo({
    id: "g5",
    name: "Adicionais",
    builderRole: "STANDARD",
    pricingMode: "ADDITIVE",
    minSelected: 2,
    maxSelected: 3,
    modifiers: [
      { id: "a1", name: "Bacon", priceCents: 500, isActive: true, sortOrder: 1 },
      { id: "a2", name: "Ovo", priceCents: 300, isActive: false, sortOrder: 2 },
    ],
  });
  const atento = produto({
    kitchenStationId: null,
    kitchenStation: null,
    fallbackStation: { id: "coz", name: "Cozinha" },
    preparationTimeMinutes: null,
    modifierGroups: [ligado(adicionais)],
  });
  const confira = conta({ grupos: [adicionais], produtos: [atento] });
  const atencoes = (confira.porProduto.get("p1") ?? [])
    .filter((pendencia) => pendencia.nivel === "confira" && pendencia.regra !== "ifood-name")
    .map((pendencia) => pendencia.regra);
  const fonteDasAtencoes = regrasDaFonte(atento, [adicionais], null, "ATTENTION");
  assert.equal(fonteDasAtencoes.length, 3, "praca padrao, grupo que pede mais e sem tempo");
  assert.deepEqual(atencoes, fonteDasAtencoes);
});

test("bloqueio vence pausa: o pausado bloqueado nao vende; o pausado sem bloqueio esta pronto", () => {
  const bebidas = categoria({ id: "c2", name: "Bebidas", isActive: false });
  const resultado = conta({
    categorias: [categoria(), bebidas],
    produtos: [
      produto({ id: "kuat", name: "Kuat 2 litros", isAvailable: false }),
      produto({ id: "coca", isAvailable: false, categoryId: "c2", category: bebidas }),
    ],
  });
  assert.deepEqual(doProduto(resultado, "kuat"), [], "pausa nao e pendencia");
  assert.equal(primeiroMotivo(resultado, "kuat"), null);
  assert.equal(primeiroMotivo(resultado, "coca").regra, "category-inactive");
  assert.equal(resultado.pronto, 1);
  assert.deepEqual(resultado.contadores.produtos, { n: 1, tom: "warn" });
});

/* ---------------------- todas as regras numa vitrine so ------------------- */

function vitrine(renomear = "") {
  const c1 = categoria({ id: "c1", name: `Pizzas${renomear}`, brands: [{ brandId: "b-dom" }] });
  const c2 = categoria({ id: "c2", name: `Bebidas${renomear}`, isActive: false, brands: [{ brandId: "b-dom" }] });
  const barDesligado = { ...bar, name: `Bar${renomear}`, isActive: false };
  const sabores = grupo({
    id: "sabores",
    name: `Sabores${renomear}`,
    modifiers: [
      { id: "m0", name: "Abobrinha", priceCents: 0, isActive: true, sortOrder: 1 },
      { id: "m1", name: "Atum", priceCents: 5990, isActive: true, sortOrder: 2 },
    ],
  });
  const bordas = grupo({
    id: "bordas",
    name: `Bordas${renomear}`,
    builderRole: "STANDARD",
    pricingMode: "ADDITIVE",
    maxSelected: 1,
    modifiers: [{ id: "b1", name: "Catupiry", priceCents: 900, isActive: false, sortOrder: 1 }],
  });
  const adicionais = grupo({
    id: "adicionais",
    name: `Adicionais${renomear}`,
    builderRole: "STANDARD",
    pricingMode: "ADDITIVE",
    minSelected: 2,
    maxSelected: 3,
    modifiers: [
      { id: "a1", name: "Bacon", priceCents: 500, isActive: true, sortOrder: 1 },
      { id: "a2", name: "Ovo", priceCents: 300, isActive: false, sortOrder: 2 },
    ],
  });
  const em = (extra) => produto({ category: c1, ...extra, name: `${extra.name ?? "Item"}${renomear}` });
  const semPraca = { kitchenStationId: null, kitchenStation: null };
  return {
    categorias: [c1, c2],
    pracas: [cozinha, barDesligado],
    grupos: [sabores, bordas, adicionais],
    conexoes: [conexao()],
    temInsumos: true,
    produtos: [
      em({ id: "p1", priceCents: 0 }),
      em({ id: "p2", categoryId: "c2", category: c2 }),
      em({ id: "p3", kitchenStationId: "bar", kitchenStation: barDesligado }),
      em({ id: "p4", ...semPraca, fallbackStation: null }),
      em({ id: "p5", modifierGroups: [ligado(bordas)] }),
      em({ id: "p6", categoryId: null, category: null }),
      em({ id: "p7", ...semPraca, fallbackStation: { id: "coz", name: "Cozinha" } }),
      em({ id: "p8", modifierGroups: [ligado(adicionais)] }),
      em({ id: "p9", preparationTimeMinutes: null }),
      em({ id: "p10", name: "X".repeat(112) }),
      em({ id: "p11", imageUrl: null }),
      em({ id: "p12", description: null }),
      em({ id: "p13", priceCents: 0, modifierGroups: [ligado(sabores)] }),
      em({ id: "p14", sku: null, costCents: 0, effectiveCostCents: null, costSource: "UNKNOWN" }),
      em({ id: "p15", costSource: "RECIPE" }),
    ],
  };
}

const NA_DOM = [
  "c:c2:desligada",
  "e:*:nenhuma",
  "e:bar:desligada",
  "g:bordas:sem-opcao",
  "p:p1:sem-preco",
  "p:p6:sem-categoria",
  "e:coz:sem-propria",
  "g:adicionais:pede-mais",
  "p:p9:sem-tempo",
  "p:p10:nome-ifood",
  "p:p11:sem-foto",
  "p:p12:sem-descricao",
  "s:sabores:m0:sem-preco",
  "p:*:sem-custo",
  "p:*:sem-ficha",
  "p:*:sem-codigo",
];

test("cada regra numa vitrine so: nivel, regra e a ordem certa, dentro da marca e em Todas as marcas", () => {
  const dados = vitrine();
  const naDom = conta({ ...dados, lente: { marca: "b-dom", nome: "Dom" } });
  assert.deepEqual(ids(naDom), NA_DOM);
  assert.deepEqual(
    naDom.pendencias.map((pendencia) => pendencia.nivel),
    [...Array(6).fill("naoVende"), ...Array(4).fill("confira"), ...Array(5).fill("completar"), "organizacao"],
  );
  assert.equal(naDom.total, 15);
  assert.equal(naDom.pronto, 7);
  assert.deepEqual(naDom.contadores, {
    inicio: { fracao: [7, 15] },
    produtos: { n: 6, tom: "warn" },
    sabores: { n: 1, tom: "warn" },
    complementos: { n: 2, tom: "warn" },
    categorias: { n: 1, tom: "warn" },
    producao: { n: 2, tom: "warn" },
    canais: null,
  });
  const semFicha = achar(naDom, "p:*:sem-ficha");
  assert.equal(semFicha.produtos.length, 14);
  assert.ok(!semFicha.produtos.includes("p15"));

  const todas = conta({ ...dados, lente: { marca: null, nome: "Todas as marcas" } });
  assert.deepEqual(
    ids(todas),
    NA_DOM.filter((id) => id !== "p:p6:sem-categoria").map((id) => (id === "p:*:sem-codigo" ? "p:*:sem-categoria" : id)).concat("p:*:sem-codigo"),
  );
  assert.equal(todas.total, 15);
  assert.equal(todas.pronto, 8);
  assert.equal(todas.contadores.categorias, null);
  assert.deepEqual(todas.contadores.produtos, { n: 5, tom: "warn" });
  // Regra fora de REGRAS iria para o fim da fila em silencio (rank 99).
  for (const pendencia of [...naDom.pendencias, ...todas.pendencias]) assert.ok(REGRAS.includes(pendencia.regra), pendencia.regra);
});

test("as vistas de useCardapioData e a conta propria dao o mesmo resultado", () => {
  const dados = vitrine();
  const porId = new Map(dados.grupos.map((item) => [item.id, item]));
  const estados = saleStates(dados.produtos, dados.grupos, dados.pracas);
  const views = new Map(
    dados.produtos.map((item) => {
      const fromPrice = fromPriceOf(item, porId);
      return [item.id, { state: estados.get(item.id), off: false, missing: missingOf(item, fromPrice), fromPrice, flavorCount: 0 }];
    }),
  );
  const lente = { marca: "b-dom", nome: "Dom" };
  const comVistas = conta({ ...dados, lente, views });
  const semVistas = conta({ ...dados, lente });
  assert.deepEqual(ids(comVistas), ids(semVistas));
  assert.equal(comVistas.pronto, semVistas.pronto);
  assert.deepEqual(comVistas.contadores, semVistas.contadores);
});

test("ids estaveis: a mesma conta da os mesmos ids, e mudar nomes nao muda nenhum", () => {
  const lente = { marca: "b-dom", nome: "Dom" };
  const antes = conta({ ...vitrine(), lente });
  const deNovo = conta({ ...vitrine(), lente });
  const renomeado = conta({ ...vitrine(" (novo)"), lente });
  assert.deepEqual(ids(deNovo), ids(antes));
  assert.deepEqual(ids(renomeado), ids(antes));
  for (const id of ids(antes)) {
    assert.match(id, /^(p:(\*|[\w-]+):[a-z-]+|c:[\w-]+:desligada|e:(\*|[\w-]+):[a-z-]+|g:[\w-]+:(sem-opcao|pede-mais)|s:[\w-]+:[\w-]+:sem-preco)$/, id);
  }
  for (const resultado of [antes, renomeado]) {
    for (const [produtoId, lista] of resultado.porProduto) {
      for (const pendencia of lista) assert.ok(pendencia.produtos.includes(produtoId), `${pendencia.id} em ${produtoId}`);
    }
  }
});

/* ------------------------------- contadores -------------------------------- */

test("contadores: so problema, os 7 destinos e nunca mudancas a publicar", () => {
  const resultado = conta();
  assert.deepEqual(Object.keys(resultado.contadores).sort(), [
    "canais",
    "categorias",
    "complementos",
    "inicio",
    "producao",
    "produtos",
    "sabores",
  ]);
  assert.equal(resultado.contadores.canais, null, "o que depende do iFood chega pelo P7");
  assert.deepEqual(conta({ problemasNosCanais: 2 }).contadores.canais, { n: 2, tom: "warn" });
  assert.equal(conta({ problemasNosCanais: 0 }).contadores.canais, null);
  assert.equal(conta({ produtos: [] }).contadores.inicio, null, "cardapio vazio nao tem fracao");
  assert.deepEqual(PRONTIDAO_VAZIA.contadores, { inicio: null, ...NADA });
  assert.equal(PRONTIDAO_VAZIA.porProduto.size, 0);

  const pendencia = (regra, nivel, extra = {}) => ({
    id: `${regra}:${extra.alvo ?? "x"}`,
    nivel,
    regra,
    alvo: { tipo: "grupo", id: extra.alvo ?? "x" },
    produtos: extra.produtos ?? [],
    conserto: { tipo: "ir", destino: {} },
    texto: { key: "k" },
  });
  const contadores = contadoresDe({
    pronto: 3,
    total: 3,
    pendencias: [
      pendencia("flavor-no-price", "completar"),
      pendencia("flavor-no-price", "completar", { alvo: "y" }),
      pendencia("group-empty", "naoVende", { alvo: "g1", produtos: ["a", "b"] }),
      pendencia("group-short", "confira", { alvo: "g1" }),
      pendencia("group-short", "confira", { alvo: "g2" }),
      pendencia("station-inactive", "naoVende", { alvo: "bar", produtos: ["b", "c"] }),
      pendencia("no-station", "naoVende", { produtos: ["d"] }),
      pendencia("no-category", "organizacao", { produtos: ["e"] }),
    ],
  });
  assert.deepEqual(contadores, {
    inicio: { fracao: [3, 3] },
    produtos: { n: 4, tom: "warn" },
    sabores: { n: 2, tom: "warn" },
    complementos: { n: 2, tom: "warn" },
    categorias: null,
    producao: { n: 2, tom: "warn" },
    canais: null,
  });
  assert.equal(inicioCompleto(contadores), true);
});

/* ------------------------ o caso real (Caserita 26/11) --------------------- */

/*
 * O RECORTE CONGELADO da Caserita de 26/11: as 3 marcas e os 61 produtos do
 * `public/_bancada/data.json`, tirados dele em 29/11. A bancada mora fora do
 * git (`.git/info/exclude`): lido de la, o caso real era pulado justamente
 * no gate, no clone principal e depois da troca, e o pulado conta como
 * aprovado. Aqui ele roda em todo clone.
 * So o que a conta le: foto e descricao entram como "tem" (1) ou "nao tem"
 * (0); ficam de fora o texto da descricao, as fotos das opcoes, a nota e o
 * destaque da categoria, as etiquetas e o "preco de antes". Nome com acento
 * vai em percent-encoding (codigo fora de src/i18n e so ASCII) e volta por
 * `decodeURIComponent`. Onde a bancada existe, o teste logo abaixo do caso
 * real confere que este recorte e o dela, campo a campo.
 */
const CASERITA_26_11 = {
  /* [id, loja, ligada, nome] */
  cats: [
    ["casc0", "cas", 1, "Pizzas Tradicionais"],
    ["casc1", "cas", 1, "Pizzas Doces"],
    ["casc2", "cas", 1, "Calzones"],
    ["casc3", "cas", 1, "Bebidas"],
    ["sabc0", "sab", 1, "Hot Dogs"],
    ["sabc1", "sab", 1, "Lanches X"],
    ["sabc2", "sab", 1, "Artesanais"],
    ["sabc3", "sab", 1, "Combos"],
    ["sabc4", "sab", 1, "Por%C3%A7%C3%B5es"],
    ["domc0", "dom", 1, "Promo%C3%A7%C3%B5es de Pizzas"],
    ["domc1", "dom", 1, "Pizzas Salgadas"],
    ["domc2", "dom", 1, "Pizzas Doces"],
    ["domc3", "dom", 1, "Meia Portuguesa, meia Calabresa + Coca-Cola 2 L"],
    ["domc4", "dom", 1, "Bebidas"],
  ],
  /* [id, nome, papel, preco (MAX = o sabor mais caro, ADD = soma), min, max, obrigatorio, ligado, opcoes [id, nome, centavos, ligada]] */
  groups: [
    ["g0", "Sabores tradicionais (grande)", "HALVES", "MAX", 1, 2, 1, 1, [
      ["o0", "Abobrinha", 6290, 1], ["o1", "Alemanha", 6290, 1], ["o2", "Alho", 6090, 1],
      ["o3", "Alho Por%C3%B3", 4800, 0], ["o4", "Andorra", 6490, 1], ["o5", "Atum II", 7290, 1],
      ["o6", "Atum Especial", 7690, 1], ["o7", "Bacon", 6390, 1], ["o8", "Baiana", 6690, 1],
      ["o9", "Batata andina", 7090, 1], ["o10", "Batatinha cozida 1,2,3", 7290, 1], ["o11", "Bauru", 6090, 1],
      ["o12", "Bauru Especial", 7500, 1], ["o13", "Beringela", 5400, 0],
      ["o14", "Br%C3%B3colis com Mussarela", 6690, 1], ["o15", "Calabresa I", 6090, 1],
      ["o16", "Calabresa II", 6490, 1], ["o17", "Calabresa com Catupiry", 6690, 1], ["o18", "Calafrango", 7490, 1],
      ["o19", "5 Queijos", 8290, 1], ["o20", "Comendatore", 6290, 1], ["o21", "2 Queijos", 6690, 1],
      ["o22", "Caseritta", 8490, 1], ["o23", "Francesa 1", 6290, 1], ["o24", "Frango com Catupiry", 7090, 1],
      ["o25", "Frango com Mussarela", 6290, 1], ["o26", "Holanda", 6690, 1], ["o27", "Inglaterra", 7290, 1],
      ["o28", "Jardineira", 6490, 1], ["o29", "Lombo com Mussarela", 6390, 1], ["o30", "Lombo especial", 7490, 1],
      ["o31", "Marguerita", 6690, 1], ["o32", "Marseille", 6690, 1], ["o33", "Milho com Mussarela", 6090, 1],
      ["o34", "Milho verde especial", 7090, 1], ["o35", "Mussarela", 6290, 1], ["o36", "Napolitana", 6290, 1],
      ["o37", "Palmito especial", 7490, 1], ["o38", "Pepperoni com Mussarela", 7590, 1],
      ["o39", "Pepperoni especial", 7890, 1], ["o40", "Peruana", 6400, 1], ["o41", "Portugal", 7290, 1],
      ["o42", "Portuguesa com Mussarela", 6990, 1], ["o43", "Portuguesa 2", 6990, 1],
      ["o44", "Portuguesa 3", 7290, 1], ["o45", "Portuguesa especial", 7990, 1], ["o46", "Quatrino", 6400, 1],
      ["o47", "4 Queijos", 7290, 1], ["o48", "Quatro queijos com frango", 7990, 1], ["o49", "Romana", 7990, 1],
      ["o50", "San Marino", 6900, 1], ["o51", "Sorocabana", 6300, 1], ["o52", "Toscana", 6290, 1],
      ["o53", "3 Queijos", 6690, 1], ["o54", "Vars%C3%B3via", 6090, 1], ["o55", "Vegetariana", 7490, 1],
      ["o56", "Americana", 7290, 1], ["o57", "Batata Frita com Catupiry", 7090, 1],
      ["o58", "Batata Frita com Cheddar", 7090, 1], ["o59", "Br%C3%B3colis com Catupiry", 7290, 1],
      ["o60", "Doritos e Cheddar", 8490, 1], ["o61", "Franbacon", 7090, 1], ["o62", "Francheddar", 8490, 1],
      ["o63", "Hot Dog", 7290, 1], ["o64", "Milho com Catupiry", 6390, 1], ["o65", "Moda da Casa", 8290, 1],
      ["o66", "Moda do Chef", 7090, 1], ["o67", "Palmito", 6990, 1], ["o68", "Peito de Peru com Mussarela", 6690, 1],
      ["o69", "Peito de Peru Especial", 7890, 1], ["o70", "Pepperoni com Catupiry", 7590, 1],
      ["o71", "Portuguesa com Catupiry", 7490, 1], ["o72", "R%C3%BAcula", 6890, 1],
      ["o73", "Strogonoff de Frango", 7490, 1], ["o74", "Tomate Seco", 6890, 1],
    ]],
    ["g1", "Massa e borda", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o75", "Massa Tradicional + Borda Tradicional", 0, 1],
      ["o76", "Massa Tradicional + Borda Cheddar Cremoso", 1500, 1],
      ["o77", "Massa Tradicional + Borda Chocolate Branco", 1500, 1],
      ["o78", "Massa Tradicional + Borda Chocolate Preto", 1500, 1],
      ["o79", "Massa Tradicional + Borda Cream Cheese", 1500, 1],
      ["o80", "Massa Tradicional + Borda Catupiry Cremoso", 1500, 1],
      ["o81", "Massa Tradicional + Borda Mussarela", 2500, 1],
    ]],
    ["g2", "Sabores tradicionais (pequena)", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o82", "Abobrinha", 3900, 1], ["o83", "Alemanha", 4700, 1], ["o84", "Alho e %C3%B3leo", 3400, 1],
      ["o85", "Andorra", 4700, 1], ["o86", "Atum", 4600, 1], ["o87", "Atum Especial", 5000, 1],
      ["o88", "Bacon", 4200, 1], ["o89", "Baiana", 3800, 1], ["o90", "Batata andina", 5400, 1],
      ["o91", "Batatinha cozida 1,2,3", 4300, 1], ["o92", "Bauru", 4300, 1], ["o93", "Bauru Especial", 5300, 1],
      ["o94", "Beringela", 5800, 0], ["o95", "Br%C3%B3colis com bacon", 4500, 1], ["o96", "Calabresa 1", 3200, 1],
      ["o97", "Calabresa 2", 4500, 1], ["o98", "Calacatu", 4500, 1], ["o99", "Cinco queijos", 5100, 1],
      ["o100", "Comendatore", 4300, 1], ["o101", "Dois Queijos", 4000, 1], ["o102", "Caseritta", 5400, 1],
      ["o103", "Francesa", 4700, 1], ["o104", "Frango Catupiry", 4200, 1], ["o105", "Frango com Mussarela", 4400, 1],
      ["o106", "Holanda", 4900, 1], ["o107", "Inglaterra", 4900, 1], ["o108", "Jardineira", 4600, 1],
      ["o109", "Lombo", 4800, 1], ["o110", "Lombo especial", 5200, 1], ["o111", "Marguerita", 3900, 1],
      ["o112", "Marseille", 4900, 1], ["o113", "Milho verde", 3900, 1], ["o114", "Milho verde especial", 5200, 1],
      ["o115", "Mu%C3%A7arela", 3400, 1], ["o116", "Napolitana", 3700, 1], ["o117", "Palmito especial", 5700, 1],
      ["o118", "Pepperoni", 4700, 1], ["o119", "Pepperoni especial", 5700, 1], ["o120", "Peruana", 4900, 1],
      ["o121", "Portugal", 5100, 1], ["o122", "Portuguesa 1", 4600, 1], ["o123", "Portuguesa 2", 4900, 1],
      ["o124", "Portuguesa 3", 5300, 1], ["o125", "Portuguesa especial", 6400, 1], ["o126", "Quatrino", 4900, 1],
      ["o127", "Quatro queijos", 4900, 1], ["o128", "Quatro queijos com frango", 5400, 1],
      ["o129", "Romana", 5600, 1], ["o130", "San Marino", 5400, 1], ["o131", "Sorocabana", 4800, 1],
      ["o132", "Toscana", 4400, 1], ["o133", "Tr%C3%AAs queijos", 4400, 1], ["o134", "Vars%C3%B3via", 4400, 1],
      ["o135", "Vegetariana", 4700, 1],
    ]],
    ["g3", "Sabores doces (grande)", "HALVES", "MAX", 1, 2, 1, 1, [
      ["o136", "Abacaxi", 5200, 1], ["o137", "Banana especial", 8290, 1], ["o138", "Banana nevada", 6390, 1],
      ["o139", "Banoffee", 5200, 1], ["o140", "Bombocado", 5400, 1], ["o141", "Brigadeiro", 8090, 1],
      ["o142", "Caribe", 5600, 1], ["o143", "Caribe 2", 5800, 1], ["o144", "Charge", 5900, 1],
      ["o145", "Choconinho", 9600, 1], ["o146", "Kit Kat", 8790, 1], ["o147", "M&M", 7000, 1],
      ["o148", "Negresco", 8490, 1], ["o149", "Ouro Branco", 7000, 1], ["o150", "Pa%C3%A7oquita", 8490, 1],
      ["o151", "Prest%C3%ADgio", 8090, 1], ["o152", "Queijadinha", 6500, 1], ["o153", "Romeu e Julieta", 8090, 1],
      ["o154", "Sensa%C3%A7%C3%A3o", 7100, 1], ["o155", "Sonho de Valsa", 8790, 1], ["o156", "Trento", 6900, 1],
      ["o157", "Banana", 8490, 1], ["o158", "Banana com Nutella", 10490, 1], ["o159", "Bis", 8490, 1],
      ["o160", "Confeti", 8290, 1], ["o161", "Kinder Bueno", 12890, 1],
      ["o162", "Kinder Ovo Edi%C3%A7%C3%A3o Limitada", 11490, 1], ["o163", "Mineirinha", 8790, 1],
      ["o164", "Ovomaltine", 10290, 1], ["o165", "Raffaello", 8990, 1],
    ]],
    ["g4", "Sabores doces (pequena)", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o166", "Abacaxi", 4700, 1], ["o167", "Banana especial", 5100, 1], ["o168", "Banana nevada", 4700, 1],
      ["o169", "Banoffee", 4900, 1], ["o170", "Bombocado", 4300, 1], ["o171", "Brigadeiro", 4800, 1],
      ["o172", "Caribe", 5100, 1], ["o173", "Caribe 2", 5900, 1], ["o174", "Charge", 5400, 1],
      ["o175", "Choconinho", 7100, 1], ["o176", "Kitkat", 6500, 1], ["o177", "M&M", 6900, 1],
      ["o178", "Negresco", 5600, 1], ["o179", "Ouro Branco", 6500, 1], ["o180", "Pa%C3%A7oquinha", 6200, 1],
      ["o181", "Prest%C3%ADgio", 4800, 1], ["o182", "Queijadinha", 5300, 1], ["o183", "Romeu e Julieta", 5700, 1],
      ["o184", "Sensa%C3%A7%C3%A3o", 7000, 1], ["o185", "Sonho de Valsa", 6200, 1], ["o186", "Trento", 5800, 1],
    ]],
    ["g5", "Sabores calzone tradicional", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o187", "Abobrinha", 5800, 1], ["o188", "Alemanha", 6300, 1], ["o189", "Alho e %C3%B3leo", 6300, 1],
      ["o190", "Alho Por%C3%B3", 5000, 0], ["o191", "Andorra", 6200, 1], ["o192", "Atum", 4900, 1],
      ["o193", "Atum Especial", 7500, 1], ["o194", "Bacon", 5800, 1], ["o195", "Baiana", 5100, 1],
      ["o196", "Batata andina", 7000, 1], ["o197", "Batatinha cozida 1,2,3", 5900, 1], ["o198", "Bauru", 5900, 1],
      ["o199", "Bauru Especial", 7600, 1], ["o200", "Beringela", 5500, 0],
      ["o201", "Br%C3%B3colis com bacon", 6100, 1], ["o202", "Calabresa 1", 4800, 1],
      ["o203", "Calabresa 2", 6000, 1], ["o204", "Calacatu", 6000, 1], ["o205", "Calafrango", 5100, 1],
      ["o206", "Cinco queijos", 6700, 1], ["o207", "Comendatore", 5900, 1], ["o208", "Dois Queijos", 5600, 1],
      ["o209", "Caseritta", 8400, 1], ["o210", "Francesa", 6300, 1], ["o211", "Frango Catupiry", 5800, 1],
      ["o212", "Frango com Mussarela", 6000, 1], ["o213", "Holanda", 6500, 1], ["o214", "Inglaterra", 6500, 1],
      ["o215", "Jardineira", 6200, 1], ["o216", "Lombo", 6400, 1], ["o217", "Lombo especial", 6800, 1],
      ["o218", "Marguerita", 5500, 1], ["o219", "Marseille", 6500, 1], ["o220", "Milho verde", 6800, 1],
      ["o221", "Milho verde especial", 6800, 1], ["o222", "Mussarela", 5000, 1], ["o223", "Napolitana", 5300, 1],
      ["o224", "Oriental", 6900, 1], ["o225", "Palmito especial", 7300, 1], ["o226", "Pepperoni", 6300, 1],
      ["o227", "Pepperoni especial", 7300, 1], ["o228", "Peruana", 6500, 1], ["o229", "Portugal", 6700, 1],
      ["o230", "Portuguesa 1", 6200, 1], ["o231", "Portuguesa 2", 6500, 1], ["o232", "Portuguesa 3", 6900, 1],
      ["o233", "Portuguesa especial", 8000, 1], ["o234", "Quatrino", 6500, 1], ["o235", "Quatro queijos", 6500, 1],
      ["o236", "Quatro queijos com frango", 7000, 1], ["o237", "Romana", 7200, 1], ["o238", "San Marino", 7000, 1],
      ["o239", "Sorocabana", 6400, 1], ["o240", "Toscana", 6000, 1], ["o241", "Tr%C3%AAs queijos", 6000, 1],
      ["o242", "Vars%C3%B3via", 6000, 1], ["o243", "Vegetariana", 6300, 1],
    ]],
    ["g6", "Sabores calzone doce", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o244", "Banana especial", 5600, 1], ["o245", "Banana nevada", 5300, 1], ["o246", "Banoffee", 5300, 1],
      ["o247", "Bombocado", 5500, 1], ["o248", "Brigadeiro", 5300, 1], ["o249", "Caribe", 5700, 1],
      ["o250", "Caribe 2", 5900, 1], ["o251", "Charge", 6000, 1], ["o252", "Choconinho", 9700, 1],
      ["o253", "Kitkat", 7100, 1], ["o254", "M&M", 7100, 1], ["o255", "Negresco", 6200, 1],
      ["o256", "Ouro Branco", 7100, 1], ["o257", "Pa%C3%A7oquinha", 5400, 1], ["o258", "Prest%C3%ADgio", 6200, 1],
      ["o259", "Queijadinha", 6600, 1], ["o260", "Romeu e Julieta", 6100, 1], ["o261", "Sensa%C3%A7%C3%A3o", 7200, 1],
      ["o262", "Sonho de Valsa", 7400, 1], ["o263", "Trento", 7000, 1],
    ]],
    ["g7", "Pizza calabresa %E2%80%93 borda", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o264", "Borda de Catupiry", 1200, 1], ["o265", "Borda de Cheddar", 1200, 1], ["o266", "Sem borda", 0, 1],
    ]],
    ["g8", "Refrigerante Vedete 2 L", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o267", "Vedete Taubaina", 0, 1], ["o268", "Vedete Guaran%C3%A1", 0, 1],
    ]],
    ["g9", "Pizza grande cl%C3%A1ssica %E2%80%93 sabores", "STANDARD", "ADD", 1, 2, 1, 1, [
      ["o269", "Baiana", 0, 1], ["o270", "Cala Cheddar", 0, 1], ["o271", "Cala Catu", 0, 1],
      ["o272", "Marguerita", 0, 1], ["o273", "Milho", 0, 1], ["o274", "Mu%C3%A7arela", 0, 1],
      ["o275", "Presunto com Cheddar", 0, 1], ["o276", "Cala Queijo", 0, 1], ["o277", "Bauru", 0, 1],
      ["o278", "Calabresa", 0, 1],
    ]],
    ["g10", "Pizza grande cl%C3%A1ssica %E2%80%93 borda", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o279", "Borda de Cheddar", 1200, 1], ["o280", "Borda de Catupiry", 1200, 1], ["o281", "Sem borda", 0, 1],
    ]],
    ["g11", "Pizza broto doce %E2%80%93 sabor", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o282", "Doce de leite", 0, 1], ["o283", "Banana", 0, 1], ["o284", "Brigadeiro", 0, 1],
      ["o285", "Prest%C3%ADgio", 0, 1],
    ]],
    ["g12", "1%C2%AA pizza cl%C3%A1ssica %E2%80%93 sabores", "STANDARD", "ADD", 1, 2, 1, 1, [
      ["o286", "Baiana", 0, 1], ["o287", "Bauru", 0, 1], ["o288", "Cala Catu", 0, 1], ["o289", "Cala Cheddar", 0, 1],
      ["o290", "Cala Queijo", 0, 1], ["o291", "Calabresa", 0, 1], ["o292", "Marguerita", 0, 1],
      ["o293", "Milho", 0, 1], ["o294", "Mu%C3%A7arela", 0, 1], ["o295", "Presunto com Cheddar", 0, 1],
    ]],
    ["g13", "1%C2%AA pizza cl%C3%A1ssica %E2%80%93 borda", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o296", "Borda de Cheddar", 1200, 1], ["o297", "Borda de Catupiry", 1200, 1], ["o298", "Sem borda", 0, 1],
    ]],
    ["g14", "2%C2%AA pizza cl%C3%A1ssica %E2%80%93 sabores", "STANDARD", "ADD", 1, 2, 1, 1, [
      ["o299", "Baiana", 0, 1], ["o300", "Bauru", 0, 1], ["o301", "Cala Catu", 0, 1], ["o302", "Cala Cheddar", 0, 1],
      ["o303", "Marguerita", 0, 1], ["o304", "Milho", 0, 1], ["o305", "Mu%C3%A7arela", 0, 1],
      ["o306", "Presunto com Cheddar", 0, 1], ["o307", "Calabresa", 0, 1], ["o308", "Cala Queijo", 0, 1],
    ]],
    ["g15", "2%C2%AA pizza cl%C3%A1ssica %E2%80%93 borda", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o309", "Borda de Catupiry", 1200, 1], ["o310", "Borda de Cheddar", 1200, 1], ["o311", "Sem borda", 0, 1],
    ]],
    ["g16", "Coca-Cola 2 L", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o312", "Coca-Cola tradicional", 0, 1], ["o313", "Coca-Cola Zero", 0, 1],
    ]],
    ["g17", "1%C2%AA pizza tradicional %E2%80%93 sabores", "STANDARD", "ADD", 1, 2, 1, 1, [
      ["o314", "Bacon", 0, 1], ["o315", "Br%C3%B3colis", 0, 1], ["o316", "Caipira", 0, 1],
      ["o317", "Cala Frango", 0, 1], ["o318", "Dois Queijos", 0, 1], ["o319", "Frango Catupiry", 0, 1],
      ["o320", "Frango Cheddar", 0, 1], ["o321", "Frango Queijo", 0, 1], ["o322", "Lombo Catupiry", 0, 1],
      ["o323", "Lombo Cheddar", 0, 1], ["o324", "Lombo Queijo", 0, 1], ["o325", "Napolitana", 0, 1],
      ["o326", "Palmito", 0, 1], ["o327", "Portuguesa", 0, 1], ["o328", "Vegetariana", 0, 1],
    ]],
    ["g18", "1%C2%AA pizza tradicional %E2%80%93 borda", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o329", "Borda de Catupiry", 1200, 1], ["o330", "Borda de Cheddar", 1200, 1], ["o331", "Sem borda", 0, 1],
    ]],
    ["g19", "2%C2%AA pizza tradicional %E2%80%93 sabores", "STANDARD", "ADD", 1, 2, 1, 1, [
      ["o332", "Bacon", 0, 1], ["o333", "Br%C3%B3colis", 0, 1], ["o334", "Caipira", 0, 1],
      ["o335", "Cala Frango", 0, 1], ["o336", "Dois Queijos", 0, 1], ["o337", "Frango Catupiry", 0, 1],
      ["o338", "Frango Cheddar", 0, 1], ["o339", "Frango Queijo", 0, 1], ["o340", "Lombo Catupiry", 0, 1],
      ["o341", "Lombo Cheddar", 0, 1], ["o342", "Lombo Queijo", 0, 1], ["o343", "Napolitana", 0, 1],
      ["o344", "Palmito", 0, 1], ["o345", "Portuguesa", 0, 1], ["o346", "Vegetariana", 0, 1],
    ]],
    ["g20", "2%C2%AA pizza tradicional %E2%80%93 borda", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o347", "Borda de Catupiry", 1200, 1], ["o348", "Borda de Cheddar", 1200, 1], ["o349", "Sem borda", 0, 1],
    ]],
    ["g21", "1%C2%AA pizza especial %E2%80%93 sabores", "STANDARD", "ADD", 1, 2, 1, 1, [
      ["o350", "A Moda", 0, 1], ["o351", "Atum", 0, 1], ["o352", "Cala Bacon", 0, 1], ["o353", "Costela", 0, 1],
      ["o354", "Costela Especial", 0, 1], ["o355", "Crocante", 0, 1], ["o356", "Frango Bacon", 0, 1],
      ["o357", "Lombo Especial", 0, 1], ["o358", "Pepperoni", 0, 1], ["o359", "Portuguesa Especial", 0, 1],
      ["o360", "Quatro Queijos", 0, 1], ["o361", "Strogonoff Frango", 0, 0],
    ]],
    ["g22", "1%C2%AA pizza especial %E2%80%93 borda", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o362", "Borda de Catupiry", 1200, 1], ["o363", "Borda de Cheddar", 1200, 1], ["o364", "Sem borda", 0, 1],
    ]],
    ["g23", "2%C2%AA pizza especial %E2%80%93 sabores", "STANDARD", "ADD", 1, 2, 1, 1, [
      ["o365", "A Moda", 0, 1], ["o366", "Atum", 0, 1], ["o367", "Cala Bacon", 0, 1], ["o368", "Costela", 0, 1],
      ["o369", "Costela Especial", 0, 1], ["o370", "Crocante", 0, 1], ["o371", "Frango Bacon", 0, 1],
      ["o372", "Lombo Especial", 0, 1], ["o373", "Pepperoni", 0, 1], ["o374", "Portuguesa Especial", 0, 1],
      ["o375", "Quatro Queijos", 0, 1], ["o376", "Strogonoff Frango", 0, 0],
    ]],
    ["g24", "2%C2%AA pizza especial %E2%80%93 borda", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o377", "Borda de Cheddar", 1200, 1], ["o378", "Borda de Catupiry", 1200, 1], ["o379", "Sem borda", 0, 1],
    ]],
    ["g25", "Quer adicionar refrigerante?", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o380", "Vedete Guaran%C3%A1", 500, 1], ["o381", "Vedete Taubaina", 500, 1],
      ["o382", "Coca-Cola 2 L", 1000, 1], ["o383", "Coca-Cola Zero 2 L", 1000, 1], ["o384", "Sem refrigerante", 0, 1],
    ]],
    ["g26", "Broto salgada %E2%80%93 sabor", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o385", "A Moda", 4390, 1], ["o386", "Atum", 4090, 1], ["o387", "Bacon", 3890, 1], ["o388", "Baiana", 3190, 1],
      ["o389", "Bauru", 3190, 1], ["o390", "Br%C3%B3colis", 4190, 1], ["o391", "Caipira", 4190, 1],
      ["o392", "Cala Bacon", 3990, 1], ["o393", "Cala Catu", 3190, 1], ["o394", "Cala Cheddar", 3190, 1],
      ["o395", "Cala Frango", 3590, 1], ["o396", "Cala Queijo", 3190, 1], ["o397", "Calabresa", 2990, 1],
      ["o398", "Costela", 4790, 0], ["o399", "Costela Especial", 5690, 0], ["o400", "Crocante", 4190, 1],
      ["o401", "Dois Queijos", 3790, 1], ["o402", "Frango Bacon", 4290, 1], ["o403", "Frango Catupiry", 3990, 1],
      ["o404", "Frango Cheddar", 3990, 1], ["o405", "Frango Queijo", 3990, 1], ["o406", "Lombo Catupiry", 4090, 1],
      ["o407", "Lombo Cheddar", 4090, 1], ["o408", "Lombo Especial", 4690, 1], ["o409", "Lombo Queijo", 4090, 1],
      ["o410", "Marguerita", 3190, 1], ["o411", "Milho", 3190, 1], ["o412", "Mu%C3%A7arela", 3190, 1],
      ["o413", "Napolitana", 3890, 1], ["o414", "Palmito", 3190, 1], ["o415", "Pepperoni", 4090, 1],
      ["o416", "Portuguesa", 3890, 1], ["o417", "Portuguesa Especial", 4490, 1],
      ["o418", "Presunto com Cheddar", 3190, 1], ["o419", "Quatro Queijos", 4390, 1],
      ["o420", "Strogonoff Frango", 3790, 0], ["o421", "Vegetariana", 3690, 1],
    ]],
    ["g27", "Broto salgada %E2%80%93 borda", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o422", "Sem borda", 0, 1], ["o423", "Borda de Catupiry", 1000, 1], ["o424", "Borda de Cheddar", 1000, 1],
    ]],
    ["g28", "Grande salgada %E2%80%93 sabores", "HALVES", "MAX", 1, 2, 1, 1, [
      ["o425", "A Moda", 7089, 1], ["o426", "Atum", 6489, 1], ["o427", "Bacon", 6089, 1], ["o428", "Baiana", 5289, 1],
      ["o429", "Bauru", 5289, 1], ["o430", "Br%C3%B3colis", 6289, 1], ["o431", "Caipira", 6389, 1],
      ["o432", "Cala Bacon", 6189, 1], ["o433", "Cala Catu", 5289, 1], ["o434", "Cala Cheddar", 5289, 1],
      ["o435", "Cala Frango", 5789, 1], ["o436", "Cala Queijo", 5289, 1], ["o437", "Calabresa", 3999, 1],
      ["o438", "Costela", 7489, 0], ["o439", "Costela Especial", 8489, 0], ["o440", "Crocante", 6589, 1],
      ["o441", "Dois Queijos", 5989, 1], ["o442", "Frango Bacon", 6889, 1], ["o443", "Frango Catupiry", 6189, 1],
      ["o444", "Frango Cheddar", 6189, 1], ["o445", "Frango Queijo", 6189, 1], ["o446", "Lombo Catupiry", 6289, 1],
      ["o447", "Lombo Cheddar", 6289, 1], ["o448", "Lombo Especial", 6989, 1], ["o449", "Lombo Queijo", 6289, 1],
      ["o450", "Marguerita", 5289, 1], ["o451", "Milho", 5289, 1], ["o452", "Mu%C3%A7arela", 5289, 1],
      ["o453", "Napolitana", 6089, 1], ["o454", "Palmito", 5289, 1], ["o455", "Pepperoni", 6389, 1],
      ["o456", "Portuguesa", 6089, 1], ["o457", "Portuguesa Especial", 6889, 1],
      ["o458", "Presunto com Cheddar", 5289, 1], ["o459", "Quatro Queijos", 6689, 1],
      ["o460", "Strogonoff Frango", 6089, 0], ["o461", "Vegetariana", 5889, 1],
    ]],
    ["g29", "Grande salgada %E2%80%93 borda", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o462", "Sem borda", 0, 1], ["o463", "Borda de Catupiry", 1000, 1], ["o464", "Borda de Cheddar", 1000, 1],
    ]],
    ["g30", "Broto doce %E2%80%93 sabor", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o465", "Banana", 3390, 1], ["o466", "Choco Banana", 3390, 1], ["o467", "Kit Kat", 3890, 1],
      ["o468", "Brigadeiro", 3390, 1], ["o469", "Ouro Branco", 3890, 1], ["o470", "Ferrero Rocher", 4190, 1],
      ["o471", "Casadinha", 3890, 1], ["o472", "Romeu e Julieta", 3390, 1],
      ["o473", "Doce de leite com amendoim", 3390, 1], ["o474", "Doce de leite com coco", 3390, 1],
      ["o475", "Prest%C3%ADgio", 3390, 1],
    ]],
    ["g31", "Broto doce %E2%80%93 borda", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o476", "Borda de chocolate preto", 1200, 1], ["o477", "Borda de goiabada", 1200, 1],
      ["o478", "Borda de Catupiry", 1200, 1], ["o479", "Sem borda", 0, 1],
      ["o480", "Borda de chocolate branco", 1200, 1], ["o481", "Borda de doce de leite", 1200, 1],
    ]],
    ["g32", "Grande doce %E2%80%93 sabores", "HALVES", "MAX", 1, 2, 1, 1, [
      ["o482", "Kit Kat", 6189, 1], ["o483", "Ouro Branco", 6189, 1], ["o484", "Brigadeiro", 5589, 1],
      ["o485", "Choco Banana", 5589, 1], ["o486", "Casadinha", 6189, 1], ["o487", "Banana", 5589, 1],
      ["o488", "Ferrero Rocher", 6489, 1], ["o489", "Romeu e Julieta", 5589, 1],
      ["o490", "Doce de leite com amendoim", 5589, 1], ["o491", "Doce de leite com coco", 5589, 1],
      ["o492", "Prest%C3%ADgio", 5589, 1],
    ]],
    ["g33", "Grande doce %E2%80%93 borda", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o493", "Borda de chocolate preto", 1200, 1], ["o494", "Borda de goiabada", 1200, 1],
      ["o495", "Borda de Catupiry", 1200, 1], ["o496", "Borda de doce de leite", 1200, 1],
      ["o497", "Sem borda", 0, 1], ["o498", "Borda de chocolate branco", 1200, 1],
    ]],
    ["g34", "Meia Portuguesa %E2%80%93 borda", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o499", "Borda de Catupiry", 1200, 1], ["o500", "Borda de Cheddar", 1200, 1], ["o501", "Sem borda", 0, 1],
    ]],
    ["g35", "Meia Portuguesa %E2%80%93 Coca-Cola 2 L", "STANDARD", "ADD", 1, 1, 1, 1, [
      ["o502", "Coca-Cola tradicional", 0, 1], ["o503", "Coca-Cola Zero", 0, 1],
    ]],
  ],
  /* [id, categoria, nome, centavos, vendendo, no cardapio, praca, meio a meio, foto, descricao, tipo, codigo, custo, preparo, grupos] */
  products: [
    ["p0", "casc0", "Pizza Tradicional Grande (8 peda%C3%A7os) - 1 ou 2 sabores", 0, 1, 1, "coz", 1, 1, 1, "SIMPLE", "", 0, 65, ["g0", "g1"]],
    ["p1", "casc0", "Pizza Tradicional Pequena (4 peda%C3%A7os)", 0, 1, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 65, ["g2", "g1"]],
    ["p2", "casc1", "Pizza Doce Grande (8 peda%C3%A7os) - 1 ou 2 sabores", 0, 1, 1, "coz", 1, 1, 1, "SIMPLE", "", 0, 65, ["g3"]],
    ["p3", "casc1", "Pizza Doce Pequena (4 peda%C3%A7os)", 0, 1, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 65, ["g4"]],
    ["p4", "casc2", "Calzone Tradicional", 0, 1, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 65, ["g5"]],
    ["p5", "casc2", "Calzone Doce", 0, 1, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 65, ["g6"]],
    ["p6", "casc3", "Coca-Cola Zero 2 litros", 1800, 0, 1, "bar", 0, 1, 0, "SIMPLE", "", 0, 10, []],
    ["p7", "casc3", "Coca-Cola 2 litros", 1800, 0, 1, "bar", 0, 1, 0, "SIMPLE", "", 0, 10, []],
    ["p8", "casc3", "Kuat 2 litros", 1500, 0, 1, "bar", 0, 1, 0, "SIMPLE", "", 0, 10, []],
    ["p9", "sabc0", "Tradicional Calafrango", 2890, 1, 1, "coz", 0, 0, 1, "SIMPLE", "", 0, 65, []],
    ["p10", "sabc0", "Tradicional Duplo Catupiry", 2690, 1, 1, "coz", 0, 0, 1, "SIMPLE", "", 0, 65, []],
    ["p11", "sabc0", "Tradicional Duplo Cheddar", 2690, 1, 1, "coz", 0, 0, 1, "SIMPLE", "", 0, 65, []],
    ["p12", "sabc0", "Tradicional Frang%C3%A3o", 2890, 1, 1, "coz", 0, 0, 1, "SIMPLE", "", 0, 65, []],
    ["p13", "sabc0", "Tradicional Complet%C3%A3o", 3690, 1, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 65, []],
    ["p14", "sabc0", "Tradicional 2 Queijos", 2690, 1, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 65, []],
    ["p15", "sabc0", "Tradicional Calabacon", 2790, 1, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 65, []],
    ["p16", "sabc0", "Tradicional Duplo", 2290, 1, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 65, []],
    ["p17", "sabc1", "X-Calafrango", 3690, 1, 1, "coz", 0, 0, 1, "SIMPLE", "", 0, 65, []],
    ["p18", "sabc1", "X-Frang%C3%A3o", 3490, 1, 1, "coz", 0, 0, 1, "SIMPLE", "", 0, 65, []],
    ["p19", "sabc1", "X-Tud%C3%A3o", 4390, 1, 1, "coz", 0, 0, 1, "SIMPLE", "", 0, 65, []],
    ["p20", "sabc1", "X-Calabacon", 3590, 1, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 65, []],
    ["p21", "sabc1", "X-Salada", 3190, 1, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 65, []],
    ["p22", "sabc1", "X-Egg", 3190, 1, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 65, []],
    ["p23", "sabc1", "X-Burguer", 2990, 1, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 65, []],
    ["p24", "sabc2", "Artesanal Cl%C3%A1ssico", 3290, 0, 1, "coz", 0, 0, 1, "SIMPLE", "", 0, 65, []],
    ["p25", "sabc2", "Artesanal Doce de Leite", 4290, 0, 1, "coz", 0, 0, 1, "SIMPLE", "", 0, 65, []],
    ["p26", "sabc2", "Artesanal Duplo Bacon + Bacon", 6590, 0, 1, "coz", 0, 0, 1, "SIMPLE", "", 0, 65, []],
    ["p27", "sabc2", "Artesanal Duplo Cl%C3%A1ssico", 5990, 0, 1, "coz", 0, 0, 1, "SIMPLE", "", 0, 65, []],
    ["p28", "sabc2", "Artesanal Onion Ring's", 3990, 0, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 65, []],
    ["p29", "sabc2", "Artesanal Salada", 3290, 0, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 65, []],
    ["p30", "sabc2", "Artesanal Bacon", 3790, 0, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 65, []],
    ["p31", "sabc3", "Combo Artesanal Onion Ring's", 5089, 0, 1, "coz", 0, 1, 0, "COMBO", "", 0, 65, []],
    ["p32", "sabc3", "Combo Artesanal Salada", 4589, 0, 1, "coz", 0, 1, 0, "COMBO", "", 0, 65, []],
    ["p33", "sabc3", "Combo X-Calabacon", 4589, 0, 1, "coz", 0, 1, 0, "COMBO", "", 0, 65, []],
    ["p34", "sabc3", "Combo X-Salada", 4089, 0, 1, "coz", 0, 1, 0, "COMBO", "", 0, 65, []],
    ["p35", "sabc3", "Combo X-Egg", 4389, 0, 1, "coz", 0, 1, 0, "COMBO", "", 0, 65, []],
    ["p36", "sabc3", "Combo X-Burguer", 4389, 0, 1, "coz", 0, 1, 0, "COMBO", "", 0, 65, []],
    ["p37", "sabc3", "Combo Tradicional Complet%C3%A3o", 4489, 0, 1, "coz", 0, 1, 0, "COMBO", "", 0, 65, []],
    ["p38", "sabc3", "Combo Tradicional 2 Queijos", 3889, 0, 1, "coz", 0, 1, 0, "COMBO", "", 0, 65, []],
    ["p39", "sabc3", "Combo Tradicional Calabacon", 3989, 0, 1, "coz", 0, 1, 0, "COMBO", "", 0, 65, []],
    ["p40", "sabc3", "Combo Tradicional Duplo", 3589, 0, 1, "coz", 0, 1, 0, "COMBO", "", 0, 65, []],
    ["p41", "sabc3", "Combo Artesanal Bacon", 4889, 0, 1, "coz", 0, 1, 0, "COMBO", "", 0, 65, []],
    ["p42", "sabc4", "Batata Cheddar e Bacon", 1890, 0, 1, "coz", 0, 1, 0, "SIMPLE", "", 0, 65, []],
    ["p43", "sabc4", "Onion Rings", 900, 1, 1, "coz", 0, 1, 0, "SIMPLE", "", 0, 65, []],
    ["p44", "domc0", "Pizza Grande de Calabresa + Refrigerante Gr%C3%A1tis", 3990, 0, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 10, ["g7", "g8"]],
    ["p45", "domc0", "1 Pizza Grande + 1 Broto Doce + Vedete 2 L", 6990, 0, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 10, ["g9", "g10", "g11", "g8"]],
    ["p46", "domc0", "2 Pizzas Cl%C3%A1ssicas", 6990, 1, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 10, ["g12", "g13", "g14", "g15"]],
    ["p47", "domc0", "2 Pizzas Cl%C3%A1ssicas + Vedete 2 L", 7490, 0, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 10, ["g12", "g13", "g14", "g15", "g8"]],
    ["p48", "domc0", "2 Pizzas Cl%C3%A1ssicas + Coca-Cola 2 L", 7990, 0, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 10, ["g12", "g13", "g14", "g15", "g16"]],
    ["p49", "domc0", "2 Pizzas Tradicionais", 8490, 1, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 10, ["g17", "g18", "g19", "g20"]],
    ["p50", "domc0", "2 Pizzas Tradicionais + Vedete 2 L", 8990, 0, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 10, ["g17", "g18", "g19", "g20", "g8"]],
    ["p51", "domc0", "2 Super Pizzas Especiais", 12490, 0, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 10, ["g21", "g22", "g23", "g24", "g25"]],
    ["p52", "domc1", "Pizza Broto Salgada", 0, 1, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 10, ["g26", "g27"]],
    ["p53", "domc1", "Pizza Grande Salgada", 0, 1, 1, "coz", 1, 1, 1, "SIMPLE", "", 0, 10, ["g28", "g29"]],
    ["p54", "domc2", "Pizza Broto Doce", 0, 1, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 10, ["g30", "g31"]],
    ["p55", "domc2", "Pizza Grande Doce", 0, 1, 1, "coz", 1, 1, 1, "SIMPLE", "", 0, 10, ["g32", "g33"]],
    ["p56", "domc3", "Pizza Grande meia Portuguesa, meia Calabresa + Coca-Cola 2 L", 6390, 0, 1, "coz", 0, 1, 1, "SIMPLE", "", 0, 10, ["g34", "g35"]],
    ["p57", "domc4", "Coca-Cola Original 2 L", 2000, 0, 1, "bar", 0, 1, 1, "SIMPLE", "", 0, 10, []],
    ["p58", "domc4", "Coca-Cola Zero 2 L", 2000, 0, 1, "bar", 0, 1, 1, "SIMPLE", "", 0, 10, []],
    ["p59", "domc4", "Vedete Guaran%C3%A1 2 L", 1000, 0, 1, "bar", 0, 1, 1, "SIMPLE", "", 0, 10, []],
    ["p60", "domc4", "Vedete Taubaina 2 L", 1000, 0, 1, "bar", 0, 1, 1, "SIMPLE", "", 0, 10, []],
  ],
};

const MARCA_DA_LOJA = { cas: null, sab: "b-sab", dom: "b-dom" };
const DESCRICAO_DO_RECORTE = "Descricao da bancada";

/**
 * Os dados da conta montados do recorte, com as formas de
 * `bancada/servidor.ts` (`semear` e `hydrate`) e a lista como a real: o
 * vinculo traz o grupo SEM as opcoes.
 */
function montarRecorte(recorte) {
  const nome = (valor) => decodeURIComponent(valor);
  const pracas = [
    { id: "coz", name: "Cozinha", type: "KITCHEN", isActive: true, sortOrder: 1, isDefault: true },
    { id: "bar", name: "Bar", type: "BAR", isActive: true, sortOrder: 2 },
  ];
  const categorias = recorte.cats.map(([id, loja, ligada, texto], indice) => ({
    id,
    name: nome(texto),
    sortOrder: indice + 1,
    isActive: ligada === 1,
    brands: MARCA_DA_LOJA[loja] ? [{ brandId: MARCA_DA_LOJA[loja] }] : [],
    mainStoreHidden: Boolean(MARCA_DA_LOJA[loja]),
  }));
  const grupos = recorte.groups.map(([id, texto, papel, preco, min, max, obrigatorio, ligado, opcoes]) => ({
    id,
    name: nome(texto),
    description: null,
    minSelected: min,
    maxSelected: max,
    isRequired: obrigatorio === 1,
    isActive: ligado === 1,
    builderRole: papel,
    pricingMode: preco === "MAX" ? "MAX_OF_SELECTED" : "ADDITIVE",
    sortOrder: 0,
    modifiers: opcoes.map(([opcaoId, opcaoNome, centavos, ativa], indice) => ({
      id: opcaoId,
      modifierGroupId: id,
      name: nome(opcaoNome),
      description: null,
      priceCents: centavos,
      isActive: ativa === 1,
      sortOrder: indice + 1,
      imageUrl: null,
    })),
  }));
  const gruposPorId = new Map(grupos.map((item) => [item.id, item]));
  const ordem = {};
  const produtos = recorte.products.map(
    ([id, cat, texto, centavos, vendendo, noCardapio, praca, meio, foto, descricao, tipo, codigo, custo, preparo, ligados]) => {
      ordem[cat] = (ordem[cat] ?? 0) + 1;
      const estacao = pracas.find((item) => item.id === praca);
      return {
        id,
        type: tipo,
        sku: codigo || null,
        name: nome(texto),
        description: descricao === 1 ? DESCRICAO_DO_RECORTE : null,
        imageUrl: foto === 1 ? `/_bancada/f/${id}.jpg` : null,
        priceCents: centavos,
        compareAtCents: null,
        costCents: custo,
        preparationTimeMinutes: preparo,
        isActive: noCardapio === 1,
        isAvailable: vendendo === 1,
        sortOrder: ordem[cat],
        categoryId: cat,
        category: categorias.find((candidata) => candidata.id === cat) ?? null,
        kitchenStationId: estacao.id,
        kitchenStation: estacao,
        builderKind: meio === 1 ? "HALF_AND_HALF" : "NONE",
        tags: [],
        galleryImageUrls: [],
        modifierGroups: ligados.map((grupoId, indice) => ({
          id: `${id}-${grupoId}`,
          productId: id,
          modifierGroupId: grupoId,
          sortOrder: indice,
          modifierGroup: { id: grupoId, name: gruposPorId.get(grupoId)?.name ?? grupoId },
        })),
      };
    },
  );
  return { produtos, categorias, pracas, gruposPorId };
}

/* A barra invertida pelo codigo da letra: este arquivo nunca a escreve junto de uma letra. */
const BARRA = String.fromCharCode(92);

/** O nome em ASCII: fora de 0x20-0x7e, o "%", a aspa e a barra vao em percent-encoding. */
function codificar(texto) {
  return [...String(texto)]
    .map((letra) => {
      const codigo = letra.codePointAt(0);
      return codigo < 0x20 || codigo > 0x7e || letra === "%" || letra === '"' || letra === BARRA
        ? encodeURIComponent(letra)
        : letra;
    })
    .join("");
}

/** A projecao do `data.json` cru que gerou o recorte (so os campos que a conta le). */
function recorteDoCru(cru) {
  return {
    cats: cru.cats.map((item) => [item.id, item.store, item.on ? 1 : 0, codificar(item.name)]),
    groups: cru.groups.map((item) => [
      item.id,
      codificar(item.name),
      item.role === "HALVES" ? "HALVES" : item.role === "SIZE" ? "SIZE" : "STANDARD",
      item.pricing === "MAX" ? "MAX" : "ADD",
      item.min,
      item.max,
      (item.required ?? item.min >= 1) ? 1 : 0,
      item.on !== false ? 1 : 0,
      item.opts.map((opcao) => [opcao.id, codificar(opcao.name), opcao.price, opcao.on ? 1 : 0]),
    ]),
    products: cru.products.map((item) => [
      item.id,
      item.cat,
      codificar(item.name),
      item.price,
      item.on ? 1 : 0,
      item.active !== false ? 1 : 0,
      item.station === "bar" ? "bar" : "coz",
      item.half ? 1 : 0,
      item.img ? 1 : 0,
      item.desc ? 1 : 0,
      item.type ?? "SIMPLE",
      item.sku || "",
      item.cost ?? 0,
      item.prep ?? null,
      item.groups,
    ]),
  };
}

const DADOS_DA_BANCADA = new URL("../../public/_bancada/data.json", import.meta.url);

function contaDaBancada(dados, lente) {
  return prontidao({ ...dados, lente, conexoes: [], temInsumos: false });
}

/*
 * POR QUE 34 E NAO 58: o "58 de 61" do conceito e a Caserita de producao em
 * 26/11 (Combo X-Egg sem preco; Calzone e Kuat 2 litros sem foto). O recorte
 * (o `data.json` da bancada) guarda as mesmas 3 marcas e os mesmos 61
 * produtos, mas com 27 faltas a mais: 11 lanches do Sabor que Vicia sem foto
 * e 16 produtos sem descricao (3 bebidas da Caserita, os 11 combos e as 2
 * porcoes do Sabor). Por isso ele fecha 34 de 61 (6 de 9 na Caserita, 11 de
 * 35 no Sabor, 17 de 17 na Dom). O 58 de 61 sai do MESMO recorte: completa
 * fotos e descricoes e repoe as tres faltas do conceito.
 */
test(
  "o caso real: a Caserita das 3 marcas fecha 34 de 61; o 58 de 61 do conceito sai do mesmo recorte",
  () => {
    const dados = montarRecorte(CASERITA_26_11);
    assert.equal(dados.produtos.length, 61);
    assert.equal(dados.categorias.length, 14);
    assert.equal(dados.gruposPorId.size, 36);
    // O nome com acento volta inteiro do percent-encoding (e codificar de novo da o mesmo texto).
    const nomes = dados.produtos.map((item) => item.name);
    assert.ok(nomes.some((nome) => nome !== codificar(nome)), "algum nome tem letra fora do ASCII");
    for (const [, , texto] of CASERITA_26_11.products) assert.equal(codificar(decodeURIComponent(texto)), texto);
    const todas = contaDaBancada(dados, { marca: null, nome: "Todas as marcas" });
    const porRegra = (resultado, regra) => resultado.pendencias.filter((pendencia) => pendencia.regra === regra);
    assert.equal(todas.total, 61);
    assert.equal(todas.pronto, 34);
    assert.equal(porRegra(todas, "no-image").length, 11);
    assert.equal(porRegra(todas, "no-description").length, 16);
    assert.deepEqual(
      todas.pendencias.filter((pendencia) => pendencia.nivel === "naoVende" || pendencia.nivel === "confira"),
      [],
      "todos os produtos da bancada vendem: pizzas e calzones cobram pelo sabor",
    );
    assert.equal(porRegra(todas, "flavor-no-price").length, 0, "os sabores a zero da Dom sao inclusos nos combos");
    assert.equal(achar(todas, "p:*:sem-codigo").produtos.length, 61);
    assert.equal(achar(todas, "p:*:sem-custo").nivel, "organizacao", "ninguem na bancada usa custo");
    assert.deepEqual(todas.contadores, { inicio: { fracao: [34, 61] }, ...NADA });

    const porLoja = [
      ["none", "Caserita"],
      ["b-sab", "Sabor que Vicia"],
      ["b-dom", "Dom"],
    ].map(([marca, nome]) => {
      const resultado = contaDaBancada(dados, { marca, nome });
      return [marca, resultado.pronto, resultado.total];
    });
    assert.deepEqual(porLoja, [
      ["none", 6, 9],
      ["b-sab", 11, 35],
      ["b-dom", 17, 17],
    ]);

    const idDe = (nome) => dados.produtos.find((item) => item.name === nome)?.id;
    const xEgg = idDe("Combo X-Egg");
    const calzone = idDe("Calzone Tradicional");
    const kuat = idDe("Kuat 2 litros");
    assert.ok(xEgg && calzone && kuat);
    const completos = dados.produtos.map((item) => ({
      ...item,
      imageUrl: item.imageUrl ?? "/_bancada/f/completo.jpg",
      description: item.description ?? "Completo",
    }));
    const faltas = { [xEgg]: { priceCents: 0 }, [calzone]: { imageUrl: null }, [kuat]: { imageUrl: null } };
    const conceito = contaDaBancada(
      { ...dados, produtos: completos.map((item) => ({ ...item, ...(faltas[item.id] ?? {}) })) },
      { marca: null, nome: "Todas as marcas" },
    );
    assert.equal(conceito.total, 61);
    assert.equal(conceito.pronto, 58);
    assert.deepEqual(
      conceito.pendencias.filter((pendencia) => pendencia.nivel !== "organizacao").map((pendencia) => pendencia.id),
      [`p:${xEgg}:sem-preco`, `p:${calzone}:sem-foto`, `p:${kuat}:sem-foto`],
    );
    assert.deepEqual(conceito.contadores.inicio, { fracao: [58, 61] });
    assert.deepEqual(conceito.contadores.produtos, { n: 1, tom: "warn" });
    assert.equal(primeiroMotivo(conceito, xEgg).regra, "no-price");
    assert.equal(primeiroMotivo(conceito, kuat), null, "o Kuat esta pausado e vende sem foto");
  },
);

/*
 * O recorte e o da bancada, campo a campo. So confere onde a bancada existe
 * (ela mora fora do git); o caso real acima roda sempre, com o recorte.
 */
test(
  "o recorte congelado e o mesmo do data.json da bancada",
  { skip: existsSync(DADOS_DA_BANCADA) ? false : "sem a bancada neste clone: o caso real ja rodou com o recorte" },
  () => {
    assert.deepEqual(recorteDoCru(JSON.parse(readFileSync(DADOS_DA_BANCADA, "utf8"))), CASERITA_26_11);
  },
);

/* --------------------------------- frases --------------------------------- */

function folhas(valor, prefixo = "", saida = []) {
  for (const [chave, filho] of Object.entries(valor)) {
    const caminho = prefixo ? `${prefixo}.${chave}` : chave;
    if (filho && typeof filho === "object") folhas(filho, caminho, saida);
    else saida.push(caminho);
  }
  return saida.sort();
}

test("frases: as mesmas chaves nos dois idiomas, todas com texto, e toda chave do modelo existe", () => {
  assert.deepEqual(folhas(ptBR), folhas(enUS));
  for (const catalogo of [ptBR, enUS]) {
    for (const chave of folhas(catalogo)) {
      const valor = chave.split(".").reduce((no, parte) => no[parte], catalogo);
      assert.ok(typeof valor === "string" && valor.trim().length > 0, chave);
    }
  }
  const existentes = new Set(folhas(ptBR));
  const semPlural = new Set([...existentes].map((chave) => chave.replace(/_(one|other)$/, "")));
  const fonte = readFileSync(new URL("../features/cardapio/model/completude.ts", import.meta.url), "utf8");
  const literais = [...fonte.matchAll(/"cardapio\.casa\.completude\.([\w.]+)"/g)].map((achado) => achado[1]);
  assert.ok(literais.length > 40, `${literais.length} literais`);
  for (const literal of literais) assert.ok(semPlural.has(literal), literal);
  for (const nivel of Object.values(ROTULO_DO_NIVEL)) assert.ok(existentes.has(nivel.slice(RAMO.length)), nivel);

  // Quem recebe `count` tem as duas formas; quem nao recebe tem a chave sem sufixo.
  const existe = (mensagem) => {
    assert.ok(mensagem.key.startsWith(RAMO), mensagem.key);
    const caminho = mensagem.key.slice(RAMO.length);
    if (mensagem.params && "count" in mensagem.params) {
      assert.ok(existentes.has(`${caminho}_one`) && existentes.has(`${caminho}_other`), `${caminho} sem plural`);
    } else {
      assert.ok(existentes.has(caminho), caminho);
    }
  };
  const lente = { marca: "b-dom", nome: "Dom" };
  for (const resultado of [conta({ ...vitrine(), lente }), conta({ ...vitrine(), lente: { marca: null, nome: "Todas" } })]) {
    for (const pendencia of resultado.pendencias) {
      existe(pendencia.texto);
      const linha = linhaDaPendencia(pendencia);
      assert.ok(linha, pendencia.id);
      existe(linha);
      const titulo = tituloDaPendencia(pendencia);
      if (titulo) existe(titulo);
      for (const onde of ["inicio", "linha"]) {
        const rotulo = rotuloDoConserto(pendencia, onde);
        if (rotulo) existe(rotulo);
      }
      const mais = maisMotivos(resultado, pendencia.produtos[0] ?? "");
      if (mais) existe(mais);
    }
  }
});

/* ------------------------------ a partir de -------------------------------- */

test("a partir de do painel = a regra da loja (gruposNaLoja + aPartirDeCents), sem regra nova", () => {
  const metades = grupo({
    id: "g0",
    name: "Sabores tradicionais (grande)",
    modifiers: [
      { id: "o0", name: "Abobrinha", priceCents: 6290, isActive: true, sortOrder: 1 },
      { id: "o2", name: "Alho", priceCents: 6090, isActive: true, sortOrder: 2 },
      { id: "o3", name: "Alho Poro", priceCents: 4800, isActive: false, sortOrder: 3 },
    ],
  });
  const massa = grupo({
    id: "g1",
    name: "Massa e borda",
    builderRole: "STANDARD",
    pricingMode: "ADDITIVE",
    maxSelected: 1,
    modifiers: [
      { id: "o75", name: "Tradicional", priceCents: 0, isActive: true, sortOrder: 1 },
      { id: "o76", name: "Cheddar", priceCents: 1500, isActive: true, sortOrder: 2 },
    ],
  });
  const tamanho = grupo({
    id: "gt",
    name: "Tamanho",
    builderRole: "STANDARD",
    pricingMode: "ADDITIVE",
    maxSelected: 1,
    modifiers: [
      { id: "tp", name: "P", priceCents: 1000, isActive: true, sortOrder: 1 },
      { id: "tg", name: "G", priceCents: 1800, isActive: true, sortOrder: 2 },
    ],
  });
  const quebrado = grupo({ id: "gx", maxSelected: 3 });
  const porId = new Map([metades, massa, tamanho, quebrado].map((item) => [item.id, item]));

  const pizza = { priceCents: 0, builderKind: "HALF_AND_HALF", modifierGroups: [ligado(metades, 0), ligado(massa, 1)] };
  assert.deepEqual(precoNaLoja(pizza, porId), { centavos: 6090, aPartir: true, monta: true, vemDasEscolhas: true });
  assert.equal(aPartirDoPainel(pizza, porId), 6090, "o sabor ativo mais barato; o pausado de 48,00 nao conta");
  assert.equal(aPartirDeCents(pizza.priceCents, gruposNaLoja(pizza, porId), pizza.builderKind), 6090);

  const combo = { priceCents: 6990, builderKind: "NONE", modifierGroups: [ligado(massa)] };
  assert.deepEqual(precoNaLoja(combo, porId), { centavos: 6990, aPartir: false, monta: true, vemDasEscolhas: false });
  assert.equal(aPartirDoPainel(combo, porId), null);

  const comTamanho = { priceCents: 2000, builderKind: "NONE", modifierGroups: [ligado(tamanho)] };
  assert.deepEqual(precoNaLoja(comTamanho, porId), { centavos: 3000, aPartir: true, monta: true, vemDasEscolhas: false });

  const invalido = { priceCents: 0, builderKind: "HALF_AND_HALF", modifierGroups: [ligado(quebrado)] };
  assert.deepEqual(precoNaLoja(invalido, porId), { centavos: 0, aPartir: false, monta: false, vemDasEscolhas: false });
});

/* --------------------------------- o lote ---------------------------------- */

test("lote: por de volta so pega quem esta fora e volta pausado; tempo em lote de 1 a 240", () => {
  assert.deepEqual(afterOf("restore"), { isActive: true, isAvailable: false });
  assert.deepEqual(afterOf("prep", 20), { preparationTimeMinutes: 20 });
  const lista = [
    { id: "1", name: "P1", isActive: false, isAvailable: false, preparationTimeMinutes: null },
    { id: "2", name: "P2", isActive: true, isAvailable: true, preparationTimeMinutes: 15 },
    { id: "3", name: "P3", isActive: true, isAvailable: false, preparationTimeMinutes: 20 },
  ];
  const deVolta = bulkItems(lista, "restore");
  assert.deepEqual(
    deVolta.map((item) => [item.productId, item.before, item.after]),
    [["1", { isActive: false, isAvailable: false }, { isActive: true, isAvailable: false }]],
    "so quem esta fora; nunca pausa quem vende",
  );
  const tempo = bulkItems(lista, "prep", () => 20);
  assert.deepEqual(
    tempo.map((item) => [item.productId, item.before, item.after]),
    [
      ["1", { preparationTimeMinutes: null }, { preparationTimeMinutes: 20 }],
      ["2", { preparationTimeMinutes: 15 }, { preparationTimeMinutes: 20 }],
    ],
    "quem ja tem 20 minutos nao entra",
  );
  assert.deepEqual(
    bulkInverse({ action: "restore", items: deVolta }).calls.map((call) => call.body),
    [{ isActive: false }],
  );
  assert.deepEqual(
    bulkInverse({ action: "prep", items: tempo }).calls.map((call) => call.body),
    [{ preparationTimeMinutes: null }, { preparationTimeMinutes: 15 }],
  );
  assert.equal(isAtomicUndo("restore"), false);
  assert.equal(isAtomicUndo("prep"), false);
  for (const bom of [1, 20, 240, "45"]) assert.equal(tempoDeLoteValido(bom), true, String(bom));
  for (const ruim of [0, 241, 2.5, -5, "", " ", null, undefined, "abc", Number.NaN]) {
    assert.equal(tempoDeLoteValido(ruim), false, String(ruim));
  }
});

/* ------------------------- desfazer varias de uma vez ---------------------- */

test("desfazer varias: da mais nova para a mais velha, e a cadeia conferida com as inversas", () => {
  const historico = createHistoryStore();
  const preco1 = historico.push({ kind: "price", productId: "p1", productName: "Kuat", before: { priceCents: 1000 }, after: { priceCents: 1200 } });
  const preco2 = historico.push({ kind: "price", productId: "p1", productName: "Kuat", before: { priceCents: 1200 }, after: { priceCents: 1500 } });
  const pausa = historico.push({
    kind: "availability",
    productId: "p2",
    productName: "Coca",
    before: { isAvailable: true },
    after: { isAvailable: false },
  });
  const lote = historico.push({
    kind: "bulk",
    productId: "",
    productName: "",
    before: {},
    after: {},
    bulk: {
      action: "pause",
      items: [{ productId: "p3", productName: "Guarana", before: { isActive: true, isAvailable: true }, after: { isActive: true, isAvailable: false } }],
    },
  });
  const sabor = historico.push({
    kind: "catalog",
    productId: "",
    productName: "",
    before: {},
    after: {},
    catalog: {
      label: { key: "cardapio.history.optionOff", params: { name: "Calabresa" } },
      undoable: true,
      items: [{ entity: "modifier", id: "m1", groupId: "g1", name: "Calabresa", before: { isActive: true }, after: { isActive: false } }],
    },
  });
  const todas = historico.snapshot();
  assert.deepEqual(
    ordemDeDesfazer([preco1, pausa, preco2, preco1, lote, sabor]).map((entrada) => entrada.id),
    [sabor.id, lote.id, pausa.id, preco2.id, preco1.id],
  );
  assert.deepEqual(
    entradasDesde(todas, pausa.id).map((entrada) => entrada.id).sort(),
    [lote.id, sabor.id].sort(),
  );

  const agora = {
    produtos: [
      { id: "p1", priceCents: 1500 },
      { id: "p2", isAvailable: false },
      { id: "p3", isActive: true, isAvailable: false },
    ],
    categorias: [],
    pracas: [],
    grupos: [{ id: "g1", name: "Sabores", modifiers: [{ id: "m1", name: "Calabresa", isActive: false }] }],
  };
  assert.deepEqual(desviosEmCadeia(todas, agora), [], "a mais velha confere com o que a mais nova deixa ao voltar");

  const mexido = { ...agora, produtos: [{ id: "p1", priceCents: 1600 }, ...agora.produtos.slice(1)] };
  assert.deepEqual(
    desviosEmCadeia(todas, mexido).map((entrada) => entrada.id),
    [preco2.id, preco1.id],
    "alguem mudou o preco depois: as duas do Kuat nao voltam",
  );
  const saborVoltou = { ...agora, grupos: [{ id: "g1", name: "Sabores", modifiers: [{ id: "m1", name: "Calabresa", isActive: true }] }] };
  assert.deepEqual(desviosEmCadeia(todas, saborVoltou).map((entrada) => entrada.id), [sabor.id]);

  historico.update(pausa.id, "done");
  assert.deepEqual(
    ordemDeDesfazer(historico.snapshot()).map((entrada) => entrada.id),
    [sabor.id, lote.id, preco2.id, preco1.id],
    "a ja desfeita nao volta duas vezes",
  );
});

test("desfazer varias: cada uma volta pelo Desfazer de quem a fez", async () => {
  const historico = createHistoryStore();
  const produtoDeUm = historico.push({ kind: "price", productId: "p1", productName: "Kuat", before: { priceCents: 1 }, after: { priceCents: 2 } });
  const deLote = historico.push({ kind: "bulk", productId: "", productName: "", before: {}, after: {}, bulk: { action: "pause", items: [] } });
  const deCatalogo = historico.push({
    kind: "catalog",
    productId: "",
    productName: "",
    before: {},
    after: {},
    catalog: { label: { key: "k", params: {} }, undoable: true, items: [] },
  });
  const chamadas = [];
  const quem = (nome) => ({
    undo: async (entrada) => {
      chamadas.push([nome, entrada.id]);
      return true;
    },
  });
  const desfazedores = { produto: quem("produto"), lote: quem("lote"), catalogo: quem("catalogo") };
  for (const entrada of [produtoDeUm, deLote, deCatalogo]) assert.equal(await desfazerPelaAcao(entrada, desfazedores), true);
  assert.deepEqual(chamadas, [
    ["produto", produtoDeUm.id],
    ["lote", deLote.id],
    ["catalogo", deCatalogo.id],
  ]);
});

/* ------------------ os ganchos de acao e de lote, montados ------------------ */

/*
 * `useCardapioActions`, `useBulkActions` e `useCatalogActions` de verdade
 * (React e react-query reais, jsdom), com uma api falsa que grava cada
 * chamada e recusa o que o teste mandar. So a rede e o texto sao falsos.
 */
const requireDoTeste = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = requireDoTeste("@tanstack/react-query");

class Recusa extends Error {}

/** O servidor falso: os produtos, as chamadas na ordem e o que ele recusa agora ("get", "patch", "availability", "bulk", "category"). */
const servidor = { produtos: new Map(), chamadas: [], recusar: new Set() };

function semear(...lista) {
  servidor.produtos = new Map(lista.map((item) => [item.id, structuredClone(item)]));
  servidor.chamadas = [];
  servidor.recusar = new Set();
}

const noServidor = (id) => ({ ...servidor.produtos.get(id) });

function gravarNoServidor(id, mudanca) {
  Object.assign(servidor.produtos.get(id), mudanca, { updatedAt: "2026-11-29T10:05:00.000Z" });
  return noServidor(id);
}

const apiFalsa = {
  product: async (_token, id) => {
    servidor.chamadas.push(["get", id]);
    if (servidor.recusar.has("get")) throw new Recusa("sem rede");
    return noServidor(id);
  },
  products: async () => {
    servidor.chamadas.push(["list"]);
    return [...servidor.produtos.keys()].map(noServidor);
  },
  updateProduct: async (_token, id, body) => {
    servidor.chamadas.push(["patch", id, body]);
    if (servidor.recusar.has("patch")) throw new Recusa("recusado");
    // Quem sai do cardapio sai sem disponibilidade (o servidor zera junto).
    return gravarNoServidor(id, body.isActive === false && body.isAvailable === undefined ? { ...body, isAvailable: false } : body);
  },
  updateProductAvailability: async (_token, id, isAvailable) => {
    servidor.chamadas.push(["availability", id, isAvailable]);
    if (servidor.recusar.has("availability")) throw new Recusa("recusado");
    return gravarNoServidor(id, { isAvailable });
  },
  // Sem grupo ligado: religar o meio a meio e recusado (falta o grupo de metades pronto).
  productModifierGroups: async () => [],
  modifierGroups: async () => [],
  categories: async () => [],
  kitchenStations: async () => [],
};

const clienteFalso = {
  bulkProducts: async (_token, ids, action) => {
    servidor.chamadas.push(["bulk", [...ids], action]);
    if (servidor.recusar.has("bulk")) throw new Recusa("recusado");
    for (const id of ids) gravarNoServidor(id, afterOf(action));
    return { updatedIds: [...ids], unchangedIds: [] };
  },
  patchCategory: async (_token, id, body) => {
    servidor.chamadas.push(["category", id, body]);
    if (servidor.recusar.has("category")) throw new Recusa("recusado");
    return { id, ...body };
  },
  patchGroup: async () => ({}),
};

const traduzir = (chave, opcoes) => (opcoes && opcoes.name !== undefined ? `${chave}:${opcoes.name}` : chave);

const STUBS_DOS_GANCHOS = {
  "react-i18next": { useTranslation: () => ({ t: traduzir, i18n: { language: "pt-BR" } }) },
  "../../../lib/api": { api: apiFalsa },
  "../../../lib/authorization-session": { authenticationTransitionPending: () => false },
  "../../../lib/operator-error": {
    i18nTranslate: () => traduzir,
    operatorErrorMessage: (erro, _traduzir, reserva) => (erro instanceof Error && erro.message ? erro.message : reserva),
  },
  "../api/cardapio-client": clienteFalso,
  "./use-cardapio-data": { PRODUCTS_KEY: ["products", "menu", "all"] },
};
const { useCardapioActions } = loadComponent("features/cardapio/hooks/use-cardapio-actions.ts", STUBS_DOS_GANCHOS);
const { useBulkActions } = loadComponent("features/cardapio/hooks/use-bulk-actions.ts", STUBS_DOS_GANCHOS);
const { useCatalogActions } = loadComponent("features/cardapio/hooks/use-catalog-actions.ts", STUBS_DOS_GANCHOS);

/** Monta os tres ganchos sobre um historico so, como a casa faz (`lock` das acoes no lote). */
async function montarGanchos(t) {
  const historico = createHistoryStore();
  const sonda = { acoes: null, lote: null, catalogo: null };
  function Sonda() {
    sonda.acoes = useCardapioActions({ token: "tk", canManage: true, history: historico });
    sonda.lote = useBulkActions({ token: "tk", canManage: true, history: historico, lock: sonda.acoes.lock });
    sonda.catalogo = useCatalogActions({ token: "tk", canManage: true, history: historico });
    return null;
  }
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const vista = await mount(Sonda, {}, (filho) => React.createElement(QueryClientProvider, { client: cliente }, filho));
  t.after(async () => {
    await vista.unmount();
    cliente.clear();
  });
  /** Roda o gesto dentro do `act` e devolve o que ele devolveu. */
  const fazer = async (gesto) => {
    let saida;
    await act(async () => {
      saida = await gesto(sonda);
    });
    await flush();
    return saida;
  };
  return { sonda, historico, fazer };
}

/** A frase existe com texto nos dois agregadores; com `count`, nas duas formas do plural. */
function temTexto(mensagem) {
  const sufixos = mensagem.params && "count" in mensagem.params ? ["_one", "_other"] : [""];
  for (const catalogo of [ptBRCardapio, enUSCardapio]) {
    for (const sufixo of sufixos) {
      const chave = `${mensagem.key}${sufixo}`;
      const valor = chave.split(".").reduce((no, parte) => (no && typeof no === "object" ? no[parte] : undefined), catalogo);
      assert.ok(typeof valor === "string" && valor.trim().length > 0, `sem texto: ${chave}`);
    }
  }
}

test("acoes: Por de volta manda isActive verdadeiro e isAvailable falso, entra como active e o Desfazer manda isActive falso", async (t) => {
  semear(produto({ id: "p4", name: "Bolo", isActive: false, isAvailable: false }), produto({ id: "p2", name: "Suco" }));
  const { sonda, historico, fazer } = await montarGanchos(t);
  assert.equal(await fazer((s) => s.acoes.restaurar(noServidor("p2"))), false, "quem ja esta no cardapio fica como esta");
  assert.deepEqual(servidor.chamadas, []);
  assert.equal(await fazer((s) => s.acoes.restaurar(noServidor("p4"))), true);
  assert.deepEqual(servidor.chamadas, [["patch", "p4", { isActive: true, isAvailable: false }]]);
  const [entrada] = historico.snapshot();
  assert.equal(entrada.kind, "active");
  assert.equal(entrada.productId, "p4");
  assert.deepEqual(entrada.before, { isActive: false, isAvailable: false });
  assert.deepEqual(entrada.after, { isActive: true, isAvailable: false });
  temTexto(labelOf(entrada, String));
  servidor.chamadas = [];
  assert.equal(await fazer((s) => s.acoes.undo(entrada)), true);
  assert.deepEqual(servidor.chamadas, [
    ["get", "p4"],
    ["patch", "p4", { isActive: false }],
  ]);
  assert.equal(historico.snapshot()[0].status, "done");
  assert.equal(noServidor("p4").isActive, false);
  assert.deepEqual(sonda.acoes.errorKeys, []);
});

test("lote: Por de volta so pega quem esta fora, volta pausado, e o Desfazer do lote manda isActive falso", async (t) => {
  semear(produto({ id: "p4", name: "Bolo", isActive: false, isAvailable: false }), produto({ id: "p2", name: "Suco" }));
  const { historico, fazer } = await montarGanchos(t);
  const saida = await fazer((s) => s.lote.runMany("restore", [noServidor("p4"), noServidor("p2")]));
  assert.deepEqual(servidor.chamadas, [["patch", "p4", { isActive: true, isAvailable: false }]], "nunca pausa quem vende");
  assert.deepEqual(saida, {
    keepIds: [],
    lines: [{ key: "cardapio.bulk.done.restore", params: { count: 1, target: "" }, tone: "ok" }],
  });
  const [entrada] = historico.snapshot();
  assert.equal(entrada.kind, "bulk");
  assert.equal(entrada.bulk.action, "restore");
  assert.deepEqual(
    entrada.bulk.items.map((item) => item.productId),
    ["p4"],
  );
  servidor.chamadas = [];
  assert.equal(await fazer((s) => s.lote.undo(entrada)), true);
  assert.deepEqual(servidor.chamadas, [["list"], ["patch", "p4", { isActive: false }]]);
  assert.equal(noServidor("p4").isActive, false);
  assert.equal(noServidor("p4").isAvailable, false);
  assert.equal(historico.snapshot()[0].status, "done");
});

test("lote: tempo fora de 1 a 240 nunca chega a api; dentro, grava so o tempo de quem muda", async (t) => {
  semear(produto({ id: "p1", preparationTimeMinutes: 15 }), produto({ id: "p2", preparationTimeMinutes: 20 }));
  const { historico, fazer } = await montarGanchos(t);
  for (const ruim of [0, 241, "", 2.5, null]) {
    const saida = await fazer((s) => s.lote.runMany("prep", [noServidor("p1")], () => ruim));
    assert.deepEqual(saida, { keepIds: ["p1"], lines: [{ key: "cardapio.bulk.prepRange", tone: "bad" }] }, String(ruim));
    temTexto(saida.lines[0]);
  }
  assert.deepEqual(servidor.chamadas, [], "nenhum tempo fora do passo foi ao servidor");
  assert.equal(historico.snapshot().length, 0);
  const saida = await fazer((s) => s.lote.runMany("prep", [noServidor("p1"), noServidor("p2")], () => 20, "20"));
  assert.deepEqual(servidor.chamadas, [["patch", "p1", { preparationTimeMinutes: 20 }]], "quem ja tem 20 minutos nao entra");
  assert.deepEqual(saida.lines, [{ key: "cardapio.bulk.done.prep", params: { count: 1, target: "20" }, tone: "ok" }]);
});

/* Como rodar cada acao de lote num produto que muda de fato. */
const COMO_RODAR_O_LOTE = {
  pause: { antes: {}, rodar: (lote, lista) => lote.runServer("pause", lista) },
  resume: { antes: { isAvailable: false }, rodar: (lote, lista) => lote.runServer("resume", lista) },
  deactivate: { antes: {}, rodar: (lote, lista) => lote.runServer("deactivate", lista) },
  price: { antes: {}, rodar: (lote, lista) => lote.runMany("price", lista, () => 5500) },
  category: { antes: {}, rodar: (lote, lista) => lote.runMany("category", lista, () => "c9", "Bebidas") },
  station: { antes: {}, rodar: (lote, lista) => lote.runMany("station", lista, () => "bar", "Bar") },
  restore: { antes: { isActive: false, isAvailable: false }, rodar: (lote, lista) => lote.runMany("restore", lista) },
  prep: { antes: {}, rodar: (lote, lista) => lote.runMany("prep", lista, () => 25, "25") },
};

test("lote: cada acao tem a frase da barra e a do historico, nos dois idiomas e nas duas formas do plural", async (t) => {
  // A lista vem do codigo (`BULK_ACTIONS`): acao nova sem frase reprova aqui.
  assert.deepEqual(Object.keys(COMO_RODAR_O_LOTE).sort(), [...BULK_ACTIONS].sort());
  const { historico, fazer } = await montarGanchos(t);
  for (const acao of BULK_ACTIONS) {
    semear(produto({ id: "p1", name: "Kuat", ...COMO_RODAR_O_LOTE[acao].antes }));
    const saida = await fazer((s) => COMO_RODAR_O_LOTE[acao].rodar(s.lote, [noServidor("p1")]));
    assert.equal(saida.lines[0].key, `cardapio.bulk.done.${acao}`, acao);
    temTexto(saida.lines[0]);
    const [entrada] = historico.snapshot();
    assert.equal(entrada.bulk.action, acao);
    const frase = labelOf(entrada, String);
    assert.equal(frase.key, `cardapio.history.bulk.${acao}`);
    temTexto(frase);
  }
});

test("falhas: o lote resolve a do mesmo campo; o Desfazer que nao volta fica no campo e fora do selo; clearErrors limpa", async (t) => {
  semear(
    produto({ id: "p1", name: "Kuat" }),
    produto({ id: "p2", name: "Suco" }),
    produto({ id: "p3", name: "Pizza", builderKind: "HALF_AND_HALF" }),
  );
  const { sonda, historico, fazer } = await montarGanchos(t);

  // O preco do lote grava por cima da falha de preco do mesmo produto, e so dela.
  servidor.recusar = new Set(["patch", "availability"]);
  assert.equal(await fazer((s) => s.acoes.setPrice(noServidor("p1"), 5500)), false);
  assert.equal(await fazer((s) => s.acoes.setAvailability(noServidor("p1"), false)), false);
  assert.deepEqual([...sonda.acoes.errorKeys].sort(), ["p1:availability", "p1:price"]);
  assert.equal(sonda.acoes.hasErrors, true);
  servidor.recusar = new Set();
  await fazer((s) => s.lote.runMany("price", [noServidor("p1")], () => 5600));
  assert.equal(noServidor("p1").priceCents, 5600);
  assert.deepEqual(sonda.acoes.errorKeys, ["p1:availability"], "a falha da chave nao e do campo que o lote gravou");
  assert.equal(sonda.acoes.errorOf("p1", "price"), null);
  assert.equal(sonda.acoes.errorOf("p1", "availability"), "recusado");

  // O Desfazer que nao conseguiu ler o produto: a frase fica no lugar, fora do selo.
  assert.equal(await fazer((s) => s.acoes.setAvailability(noServidor("p2"), false)), true);
  const pausa = historico.snapshot()[0];
  servidor.recusar = new Set(["get"]);
  assert.equal(await fazer((s) => s.acoes.undo(pausa)), false);
  assert.equal(sonda.acoes.errorOf("p2", "undo"), "sem rede");
  assert.equal(sonda.acoes.undoNotice?.key, "cardapio.undoFailed");
  assert.deepEqual(sonda.acoes.errorKeys, ["p1:availability"], "o Desfazer que nao leu nao e gravacao perdida");

  // O Desfazer que leu, mas o servidor nao aceitou a volta: o que foi salvo continua salvo.
  servidor.recusar = new Set(["availability"]);
  assert.equal(await fazer((s) => s.acoes.undo(pausa)), false);
  assert.equal(sonda.acoes.errorOf("p2", "undo"), "recusado");
  assert.equal(noServidor("p2").isAvailable, false);
  assert.deepEqual(sonda.acoes.errorKeys, ["p1:availability"]);

  // O Desfazer recusado do meio a meio: a frase fica no campo do meio a meio (a pagina de hoje a mostra ali).
  servidor.recusar = new Set();
  assert.equal(await fazer((s) => s.acoes.setBuilderKind(noServidor("p3"), "NONE")), true);
  const meio = historico.snapshot()[0];
  assert.equal(await fazer((s) => s.acoes.undo(meio)), false);
  assert.equal(sonda.acoes.errorOf("p3", "builder"), "cardapio.undoHalves:Pizza");
  assert.equal(sonda.acoes.undoNotice?.key, "cardapio.undoHalves");
  assert.equal(historico.snapshot()[0].status, "refused");
  assert.deepEqual(sonda.acoes.errorKeys, ["p1:availability"]);
  assert.equal(sonda.acoes.hasErrors, true, "so a gravacao que nao passou acende o Nao foi salvo");

  // Troca de loja, Descartar, Sair sem salvar: `clearErrors` limpa produto e catalogo.
  servidor.recusar = new Set(["category"]);
  const pizzas = { entity: "category", id: "c1", name: "Pizzas" };
  const rotulo = { key: "cardapio.history.categoryName", params: { from: "Pizzas", to: "Massas" } };
  assert.equal(await fazer((s) => s.catalogo.patch(pizzas, { name: "Pizzas" }, { name: "Massas" }, "name", rotulo)), false);
  assert.deepEqual(sonda.catalogo.errorKeys, ["category:c1:name"]);
  assert.equal(sonda.catalogo.hasErrors, true);
  await fazer((s) => {
    s.acoes.clearErrors();
    s.catalogo.clearErrors();
  });
  assert.deepEqual(sonda.acoes.errorKeys, []);
  assert.equal(sonda.acoes.hasErrors, false);
  for (const [id, campo] of [
    ["p1", "availability"],
    ["p2", "undo"],
    ["p3", "builder"],
  ]) {
    assert.equal(sonda.acoes.errorOf(id, campo), null, `${id}:${campo}`);
  }
  assert.deepEqual(sonda.catalogo.errorKeys, []);
  assert.equal(sonda.catalogo.hasErrors, false);
  assert.equal(sonda.catalogo.errorOf("category", "c1", "name"), null);
});
