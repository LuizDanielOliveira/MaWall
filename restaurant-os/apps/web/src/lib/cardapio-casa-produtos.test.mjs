import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * PRODUTOS, A TELA FRIA (Prato, conceito 4.2), as contas puras:
 *  - `filtros.ts`: o fato de cada produto, as quatro pilulas com os numeros do
 *    conceito ("Tudo 61 - Pausados 3 - Falta completar 3 - Fora do cardapio
 *    2", do recorte congelado da Caserita de 26/11 que o teste da prontidao
 *    guarda), o estado de venda conferido contra `resolveProductState` (a
 *    fonte, produto a produto), os filtros de "Filtrar e ordenar", a busca
 *    por nome, codigo e sabor, "tambem e sabor", as oito ordens, as folhas,
 *    a posicao na loja, o impacto do lote, a pizza da categoria e as lojas;
 *  - `segunda-linha.ts`: a ordem das partes, o motivo e o conserto;
 *  - `regua.ts`: a leitura do valor e a previa, contra `newPrice`;
 *  - `textos.ts`: cada chave dos mapas existe nos dois idiomas, com plural;
 *  - `coluna/ficha.ts`: a loja da lente, o limite do nome e a conta das
 *    letras, a regra unica que Produtos e o cartao de Canais leem.
 * So texto, numero e objeto simples nos asserts. Arquivo so em ASCII
 * (catraca de i18n): nome com acento vai em percent-encoding.
 */
registerTsxHooks();

const filtros = await import("../features/cardapio/casa/areas/produtos/filtros.ts");
const { segundaLinha, gruposDoProduto, nomeDaPraca, consertoDaPendencia } = await import(
  "../features/cardapio/casa/areas/produtos/segunda-linha.ts"
);
const { lerRegua, previaDaRegua, REGUA_VAZIA } = await import("../features/cardapio/casa/areas/produtos/regua.ts");
const textos = await import("../features/cardapio/casa/areas/produtos/textos.ts");
const { prontidao } = await import("../features/cardapio/model/completude.ts");
const { saleStates } = await import("../features/cardapio/model/venda.ts");
const { newPrice } = await import("../features/cardapio/model/reajuste.ts");
const { indexModifierGroups, resolveProductState } = await import("./menu-product-state.js");
const { configureFormatting } = await import("../ui/formatters.ts");
const { contasDaPraca } = await import("../features/cardapio/casa/areas/producao/publico.ts");
/* O limite do nome, a conta das letras e a loja da lente moram na ficha do canal: a regra unica de Canais e de Produtos. */
const { daLojaDaLente, letrasDoNome, limiteDaLente } = await import("../features/cardapio/casa/coluna/ficha.ts");
const ptBR = (await import("../i18n/locales/parts/cardapio-casa/produtos.pt-BR.ts")).default;
const enUS = (await import("../i18n/locales/parts/cardapio-casa/produtos.en-US.ts")).default;

configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });

const {
  SEM_CATEGORIA,
  SEM_FILTROS,
  SEM_PRACA,
  buscarNoProduto,
  categoriaSemMarca,
  compararPelaOrdem,
  contagemDasPilulas,
  criadosNoDia,
  fatosDosProdutos,
  filtroDaPilula,
  filtrosLigados,
  folhasDaLista,
  impactoDoLote,
  listaDaPizzaNaCategoria,
  listaDeSaboresDoProduto,
  lojaDonaDaCategoria,
  lojasDoProduto,
  painelComOEndereco,
  passaNaPilula,
  passaNoPainel,
  pilulaDoFiltro,
  posicaoEscrita,
  posicoesNaLoja,
  quantosLigados,
  semOFiltro,
  tambemEm,
  termoDaBusca,
} = filtros;

/* ------------------- o recorte real (Caserita, 26/11) --------------------- */

/*
 * O recorte congelado mora no teste da prontidao (o dono dele e o P0): lido
 * do texto daquele arquivo, nunca copiado. Se ele mudar de nome, este teste
 * quebra alto (e nao passa calado).
 */
function recorteDaCaserita() {
  const fonte = readFileSync(new URL("./cardapio-casa-completude.test.mjs", import.meta.url), "utf8");
  const marco = fonte.indexOf("const CASERITA_26_11 = {");
  assert.ok(marco >= 0, "o recorte CASERITA_26_11 existe no teste da prontidao");
  const inicio = fonte.indexOf("{", marco);
  let nivel = 0;
  let fim = -1;
  for (let indice = inicio; indice < fonte.length; indice += 1) {
    const letra = fonte[indice];
    if (letra === "{") nivel += 1;
    else if (letra === "}") {
      nivel -= 1;
      if (nivel === 0) {
        fim = indice;
        break;
      }
    }
  }
  assert.ok(fim > inicio, "o recorte fecha");
  return vm.runInNewContext(`(${fonte.slice(inicio, fim + 1)})`);
}

const MARCA_DA_LOJA = { cas: null, sab: "b-sab", dom: "b-dom" };

/** Os dados montados do recorte com as formas da bancada (a lista traz o grupo sem as opcoes). */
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
    ([id, cat, texto, centavos, vendendo, noCardapio, praca, meio, foto, descricao, tipo, codigo, custo, preparo, ligados], indice) => {
      ordem[cat] = (ordem[cat] ?? 0) + 1;
      const estacao = pracas.find((item) => item.id === praca);
      return {
        id,
        type: tipo,
        sku: codigo || null,
        name: nome(texto),
        description: descricao === 1 ? "Descricao da bancada" : null,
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
        createdAt: new Date(Date.UTC(2026, 10, 1, 12, indice)).toISOString(),
        updatedAt: new Date(Date.UTC(2026, 10, 1, 12, indice)).toISOString(),
        modifierGroups: ligados.map((grupoId, posicao) => ({
          id: `${id}-${grupoId}`,
          productId: id,
          modifierGroupId: grupoId,
          sortOrder: posicao,
          modifierGroup: { id: grupoId, name: gruposPorId.get(grupoId)?.name ?? grupoId },
        })),
      };
    },
  );
  return { produtos, categorias, pracas, gruposPorId };
}

const RECORTE = montarRecorte(recorteDaCaserita());
const idDe = (nome) => RECORTE.produtos.find((item) => item.name === nome)?.id;

/*
 * O ESTADO DO CONCEITO (4.2): fotos e descricoes completas, as tres faltas do
 * "58 de 61" (Combo X-Egg sem preco; Calzone Tradicional e Kuat 2 litros sem
 * foto), os tres pausados da Caserita (as duas Cocas e o Kuat) e dois
 * produtos tirados do cardapio.
 */
function estadoDoConceito() {
  const xEgg = idDe("Combo X-Egg");
  const calzone = idDe("Calzone Tradicional");
  const kuat = idDe("Kuat 2 litros");
  const pausados = new Set([idDe("Coca-Cola Zero 2 litros"), idDe("Coca-Cola 2 litros"), kuat]);
  const faltas = { [xEgg]: { priceCents: 0 }, [calzone]: { imageUrl: null }, [kuat]: { imageUrl: null } };
  const ativos = RECORTE.produtos.map((item) => ({
    ...item,
    imageUrl: item.imageUrl ?? "/_bancada/f/completo.jpg",
    description: item.description ?? "Completo",
    isAvailable: !pausados.has(item.id),
    ...(faltas[item.id] ?? {}),
  }));
  const base = ativos.find((item) => item.id === idDe("Coca-Cola 2 litros"));
  const fora = [
    { ...base, id: "fora1", name: "Pizza de Ontem", isActive: false, isAvailable: false, modifierGroups: [] },
    { ...base, id: "fora2", name: "Suco de Caixinha", isActive: false, isAvailable: false, modifierGroups: [], priceCents: 700 },
  ];
  return { ...RECORTE, produtos: [...ativos, ...fora], ids: { xEgg, calzone, kuat } };
}

/* A lente na Caserita (a loja principal) e a 99Food dela, que recebe o cardapio. */
const LENTE_DA_CASERITA = { id: "none", todas: false };
const NOVENTA_DA_CASERITA = { provedor: "99food", papel: "so-pedidos", loja: null };

function fatosDe(dados, extra = {}) {
  const conta = prontidao({
    produtos: dados.produtos,
    categorias: dados.categorias,
    pracas: dados.pracas,
    gruposPorId: dados.gruposPorId,
    lente: extra.lente ?? { marca: null, nome: "Todas as marcas" },
    conexoes: extra.conexoes ?? [],
    temInsumos: false,
  });
  const views = new Map(
    [...saleStates(dados.produtos, [...dados.gruposPorId.values()], dados.pracas)].map(([id, state]) => [id, { state }]),
  );
  return {
    conta,
    fatos: fatosDosProdutos({
      produtos: dados.produtos,
      views: extra.semVistas ? new Map() : views,
      porProduto: conta.porProduto,
      gruposPorId: dados.gruposPorId,
      pracas: dados.pracas,
      limiteDoNome: limiteDaLente(extra.noventa === true ? [NOVENTA_DA_CASERITA] : [], LENTE_DA_CASERITA, true),
    }),
  };
}

/* --------------------------- as pilulas reais ---------------------------- */

test("as pilulas do conceito sobre o recorte real: Tudo 61, Pausados 3, Falta completar 3, Fora do cardapio 2", () => {
  const dados = estadoDoConceito();
  const { conta, fatos } = fatosDe(dados);
  assert.equal(conta.total, 61);
  assert.equal(conta.pronto, 58);
  assert.deepEqual(contagemDasPilulas(fatos.values()), { tudo: 61, pausados: 3, falta: 3, fora: 2 });
  const nomes = (pilula) =>
    [...fatos.values()]
      .filter((fato) => passaNaPilula(fato, pilula))
      .map((fato) => fato.produto.id)
      .sort();
  assert.deepEqual(nomes("pausados"), [idDe("Coca-Cola Zero 2 litros"), idDe("Coca-Cola 2 litros"), dados.ids.kuat].sort());
  assert.deepEqual(nomes("falta"), [dados.ids.xEgg, dados.ids.calzone, dados.ids.kuat].sort());
  assert.deepEqual(nomes("fora"), ["fora1", "fora2"]);
  // O X-Egg sem preco nao vende (bloqueio vence pausa) e o Kuat pausado esta nas duas pilulas.
  assert.equal(fatos.get(dados.ids.xEgg).venda, "naoVende");
  assert.equal(fatos.get(dados.ids.kuat).venda, "pausado");
  assert.equal(fatos.get(dados.ids.kuat).falta, true);
  // Sem as vistas, o fato resolve o estado pela mesma fonte e da o mesmo numero.
  assert.deepEqual(contagemDasPilulas(fatosDe(dados, { semVistas: true }).fatos.values()), { tudo: 61, pausados: 3, falta: 3, fora: 2 });
});

/*
 * A venda e a de `resolveProductState` (bloqueio e pausa) somada ao "nao
 * vende" da conta de prontidao, que e a mesma conta do anel do Inicio: o
 * produto sem preco que nao e montado vende para o estado de antes e nao vende
 * para a prontidao ("Nao vende: falta preco", conceito 4.2). Nenhuma regra
 * nova: e a uniao das duas fontes.
 */
test("o estado de venda de cada produto: resolveProductState (a fonte) mais o nao vende da prontidao, produto a produto", () => {
  const dados = estadoDoConceito();
  const { conta, fatos } = fatosDe(dados);
  const indice = indexModifierGroups([...dados.gruposPorId.values()]);
  const pracas = new Map(dados.pracas.map((praca) => [praca.id, praca]));
  let conferidos = 0;
  const soDaProntidao = [];
  for (const produto of dados.produtos) {
    const fato = fatos.get(produto.id);
    if (!produto.isActive) {
      assert.equal(fato.venda, null, `${produto.id} fora do cardapio nao tem venda`);
      continue;
    }
    const estado = resolveProductState(produto, indice, pracas.get(produto.kitchenStationId) ?? null).state;
    const naoVende = (conta.porProduto.get(produto.id) ?? []).some((pendencia) => pendencia.nivel === "naoVende");
    if (naoVende && estado !== "BLOCKED") soDaProntidao.push(produto.id);
    const esperado = estado === "BLOCKED" || naoVende ? "naoVende" : estado === "PAUSED" ? "pausado" : "vendendo";
    assert.equal(fato.venda, esperado, `${produto.id} ${produto.name}`);
    if (estado === "BLOCKED") assert.equal(fato.venda, "naoVende", "o bloqueio da fonte sempre vence");
    conferidos += 1;
  }
  assert.equal(conferidos, 61);
  assert.deepEqual(soDaProntidao, [dados.ids.xEgg], "so o X-Egg sem preco nao vende pela prontidao sem bloqueio na fonte");
});

test("o pausado bloqueado conta como nao vende; fora do cardapio so na pilula dele", () => {
  const dados = estadoDoConceito();
  const kuat = dados.produtos.find((item) => item.id === dados.ids.kuat);
  const semPreco = { ...kuat, id: "bloqueado", name: "Kuat sem preco", priceCents: 0 };
  const { fatos } = fatosDe({ ...dados, produtos: [...dados.produtos, semPreco] });
  assert.equal(fatos.get("bloqueado").venda, "naoVende");
  assert.equal(passaNaPilula(fatos.get("bloqueado"), "pausados"), false);
  assert.equal(passaNaPilula(fatos.get("bloqueado"), "falta"), true);
  assert.equal(passaNaPilula(fatos.get("fora1"), "tudo"), false);
  assert.equal(passaNaPilula(fatos.get("fora1"), "fora"), true);
  assert.equal(pilulaDoFiltro("nome-longo"), "tudo");
  assert.equal(pilulaDoFiltro("pausados"), "pausados");
  assert.equal(filtroDaPilula("tudo"), null);
  assert.equal(filtroDaPilula("fora"), "fora");
});

/* ------------------------------- os filtros ------------------------------- */

test("filtrar: venda, o que falta, foto, tipo, praca, categoria, escolhas, nome longo e marca", () => {
  const dados = estadoDoConceito();
  const { fatos } = fatosDe(dados);
  const todos = [...fatos.values()].filter((fato) => fato.noCardapio);
  const quantos = (parcial) => todos.filter((fato) => passaNoPainel(fato, { ...SEM_FILTROS, ...parcial })).length;
  assert.equal(quantos({}), 61);
  assert.equal(quantos({ venda: "pausado" }), 3);
  assert.equal(quantos({ venda: "naoVende" }), 1);
  assert.equal(quantos({ venda: "vendendo" }), 57);
  assert.equal(quantos({ falta: "naoVende" }), 1);
  assert.equal(quantos({ falta: "completar" }), 2);
  assert.equal(quantos({ falta: "confira" }), 0);
  assert.equal(quantos({ falta: "semCodigo" }), 61, "ninguem da bancada tem codigo");
  assert.equal(quantos({ foto: "sem" }), 2);
  assert.equal(quantos({ foto: "com" }), 59);
  assert.equal(quantos({ tipo: "SIMPLE" }), todos.filter((fato) => fato.produto.type === "SIMPLE").length);
  const noBar = todos.filter((fato) => fato.produto.kitchenStationId === "bar").length;
  assert.ok(noBar > 0);
  assert.equal(quantos({ praca: "bar" }), noBar);
  assert.equal(quantos({ praca: SEM_PRACA }), 0, "todo produto do recorte tem praca propria");
  assert.equal(quantos({ categoria: "casc3" }), 3);
  assert.equal(quantos({ categoria: SEM_CATEGORIA }), 0);
  assert.equal(quantos({ escolhas: "com" }) + quantos({ escolhas: "sem" }), 61);
  // Marca: so pela loja concreta (storeOfSaved), nunca "Todas".
  assert.equal(quantos({ marca: "b-dom" }), 17);
  assert.equal(quantos({ marca: "b-sab" }), 35);
  // Nome longo: o limite do iFood (100) e o da 99Food (50).
  const longo = { ...dados.produtos[0], id: "longo", name: "Pizza ".repeat(10).trim() };
  const doIfood = fatosDe({ ...dados, produtos: [longo] }).fatos.get("longo");
  const da99 = fatosDe({ ...dados, produtos: [longo] }, { noventa: true }).fatos.get("longo");
  assert.equal(longo.name.length, 59);
  assert.equal(doIfood.nomeLongo, false);
  assert.equal(da99.nomeLongo, true);
  assert.equal(passaNoPainel(da99, { ...SEM_FILTROS, nomeLongo: true }), true);
  // A conta e por letra, sem o espaco das pontas (a do cartao de Canais): 49 letras e um desenho cabem nas 50.
  const pontas = { ...longo, id: "pontas", name: "  " + "C".repeat(49) + String.fromCodePoint(0x1f355) + "  " };
  assert.equal(pontas.name.length, 55, "em unidades de texto passaria das 50");
  assert.equal(letrasDoNome(pontas.name), 50);
  assert.equal(fatosDe({ ...dados, produtos: [pontas] }, { noventa: true }).fatos.get("pontas").nomeLongo, false);
});

test("a loja da lente e o limite do nome (a regra unica, na ficha): a conexao sem marca e da principal, a de outra loja nao corta, a desconectada tambem nao", () => {
  const caserita = { id: "none", todas: false };
  const dom = { id: "b-dom", todas: false };
  const todas = { id: null, todas: true };
  const semMarca = { loja: null };
  const daDom = { loja: "b-dom" };
  assert.equal(daLojaDaLente(semMarca, caserita, true), true, "a conexao sem marca e da loja principal");
  assert.equal(daLojaDaLente(semMarca, { id: null, todas: false }, true), true, "a lente sem loja e a principal");
  assert.equal(daLojaDaLente(daDom, caserita, true), false, "a da Dom nao e da Caserita");
  assert.equal(daLojaDaLente(daDom, dom, true), true);
  assert.equal(daLojaDaLente(semMarca, dom, true), false, "a da principal nao e da Dom");
  assert.equal(daLojaDaLente(daDom, todas, true), true, "em Todas as marcas, todas");
  assert.equal(daLojaDaLente(daDom, caserita, false), true, "sem marcas, todas");
  const noventaDaDom = { provedor: "99food", papel: "so-pedidos", loja: "b-dom" };
  assert.equal(limiteDaLente([noventaDaDom], dom, true), 50, "a 99Food da Dom corta a Dom na 50");
  assert.equal(limiteDaLente([noventaDaDom], todas, true), 50, "e Todas as marcas");
  assert.equal(limiteDaLente([noventaDaDom], caserita, true), 100, "nunca a Caserita: vale o teto do iFood");
  assert.equal(limiteDaLente([{ ...noventaDaDom, papel: "desconectada" }], dom, true), 100, "a desconectada nao corta");
  assert.equal(limiteDaLente([{ ...noventaDaDom, provedor: "ifood" }], dom, true), 100, "o iFood nao corta na 50");
});

test("os filtros ligados, o botao da linha dos filtros e o nome longo do endereco", () => {
  const painel = { ...SEM_FILTROS, praca: "bar", foto: "sem" };
  assert.deepEqual(filtrosLigados(painel), ["foto", "praca"]);
  assert.deepEqual(filtrosLigados(semOFiltro(painel, "praca")), ["foto"]);
  assert.equal(quantosLigados(painel, null), 2);
  assert.equal(quantosLigados(painel, "nome-longo"), 3);
  assert.equal(painelComOEndereco(SEM_FILTROS, "nome-longo").nomeLongo, true);
  assert.equal(painelComOEndereco(SEM_FILTROS, "pausados"), SEM_FILTROS);
  assert.deepEqual(filtrosLigados(semOFiltro({ ...SEM_FILTROS, nomeLongo: true }, "nomeLongo")), []);
});

test("o Ver os 23 do Inicio chega so com os sem ficha tecnica (ou so com os sem custo), nunca na pilula Falta completar", () => {
  /* O endereco liga o filtro do painel, e vence a falta que o painel tinha; a pilula fica em Tudo. */
  assert.equal(painelComOEndereco(SEM_FILTROS, "sem-ficha").falta, "semFicha");
  assert.equal(painelComOEndereco({ ...SEM_FILTROS, falta: "naoVende" }, "sem-custo").falta, "semCusto");
  assert.equal(quantosLigados({ ...SEM_FILTROS, foto: "sem" }, "sem-ficha"), 2);
  assert.equal(pilulaDoFiltro("sem-ficha"), "tudo");
  assert.equal(pilulaDoFiltro("sem-custo"), "tudo");
  assert.deepEqual(
    ["nome-longo", "sem-ficha", "sem-custo", "falta", "pausados", null].map(filtros.filtroDoEndereco),
    ["nomeLongo", "falta", "falta", null, null, null],
    "so os filtros do painel saem do endereco quando desligados",
  );
  /* O filtro: so quem tem a pendencia da regra (a conta unica da prontidao). */
  const fato = (regras) => ({ produto: { type: "SIMPLE" }, venda: "vendendo", pendencias: regras.map((regra) => ({ regra, nivel: "completar" })) });
  assert.equal(passaNoPainel(fato(["no-recipe"]), { ...SEM_FILTROS, falta: "semFicha" }), true);
  assert.equal(passaNoPainel(fato(["no-image"]), { ...SEM_FILTROS, falta: "semFicha" }), false, "outra falta de completar nao entra");
  assert.equal(passaNoPainel(fato(["no-cost"]), { ...SEM_FILTROS, falta: "semCusto" }), true);
  assert.equal(passaNoPainel(fato(["no-recipe"]), { ...SEM_FILTROS, falta: "semCusto" }), false);
  /* E a conta da prontidao manda o conserto para la (o recorte: ninguem com custo nem ficha; a filial com insumos). */
  const dados = estadoDoConceito();
  const conta = prontidao({
    produtos: dados.produtos,
    categorias: dados.categorias,
    pracas: dados.pracas,
    gruposPorId: dados.gruposPorId,
    lente: { marca: null, nome: "Todas as marcas" },
    conexoes: [],
    temInsumos: true,
  });
  const destinoDa = (regra) => conta.pendencias.find((pendencia) => pendencia.regra === regra)?.conserto.destino;
  assert.deepEqual(destinoDa("no-recipe"), { area: "produtos", filtro: "sem-ficha" });
  assert.deepEqual(destinoDa("no-cost"), { area: "produtos", filtro: "sem-custo" });
});

/* -------------------------------- a busca --------------------------------- */

test("a busca acha pelo nome e pelo codigo sem acento, e a pizza pelo sabor", () => {
  const dados = estadoDoConceito();
  const porcao = dados.produtos.find((item) => item.categoryId === "sabc4");
  assert.ok(porcao);
  assert.deepEqual(buscarNoProduto(porcao, termoDaBusca(porcao.name.toUpperCase()), dados.gruposPorId), { direto: true, sabor: null, sabores: 0 });
  const comCodigo = { ...porcao, sku: "BAT-01" };
  assert.equal(buscarNoProduto(comCodigo, termoDaBusca("bat-01"), dados.gruposPorId)?.direto, true);
  assert.equal(buscarNoProduto(porcao, termoDaBusca("kuatt"), dados.gruposPorId), null);
  // "brocolis" sem acento acha o sabor "Brocolis com Mussarela" na pizza grande.
  const grande = dados.produtos.find((item) => item.name.startsWith("Pizza Tradicional Grande"));
  const achado = buscarNoProduto(grande, termoDaBusca("brocolis"), dados.gruposPorId);
  assert.equal(achado?.direto, false);
  assert.equal(termoDaBusca(achado?.sabor), "brocolis com mussarela");
  assert.ok(achado.sabores >= 1);
  // A linha de "tambem": as listas de sabores e os grupos que nao sao de sabor.
  const tambem = tambemEm(termoDaBusca("calabresa"), dados.produtos, dados.gruposPorId);
  assert.ok(tambem && tambem.listas >= 1, "calabresa e sabor em alguma lista");
  assert.equal(tambemEm("", dados.produtos, dados.gruposPorId), null);
  assert.equal(tambemEm(termoDaBusca("zzzz"), dados.produtos, dados.gruposPorId), null);
});

/* -------------------------------- as ordens ------------------------------- */

test("as oito ordens: a da loja desempata todas, e sem margem vai para o fim nas duas", () => {
  const base = { id: "a", name: "Alfa", priceCents: 1000, costCents: 0, sortOrder: 1, createdAt: "2026-11-01T10:00:00.000Z", modifierGroups: [] };
  const fato = (produto, extra = {}) => ({
    produto,
    noCardapio: true,
    venda: "vendendo",
    pendencias: [],
    falta: false,
    temFoto: true,
    temEscolhas: false,
    nomeLongo: false,
    preco: produto.priceCents,
    montado: false,
    margem: null,
    criadoEm: Date.parse(produto.createdAt),
    ...extra,
  });
  const a = fato(base, { margem: 40 });
  const b = fato({ ...base, id: "b", name: "beta", priceCents: 3000, sortOrder: 2, createdAt: "2026-11-03T10:00:00.000Z" }, { margem: null, pendencias: [{ nivel: "naoVende" }] });
  const c = fato({ ...base, id: "c", name: "Gama", priceCents: 2000, sortOrder: 3, createdAt: "2026-11-02T10:00:00.000Z" }, { margem: 70, pendencias: [{ nivel: "completar" }] });
  const ordenar = (ordem) => [c, a, b].sort(compararPelaOrdem(ordem, "pt-BR")).map((item) => item.produto.id);
  assert.deepEqual(ordenar("loja"), ["a", "b", "c"]);
  assert.deepEqual(ordenar("falta"), ["b", "c", "a"]);
  assert.deepEqual(ordenar("nome"), ["a", "b", "c"], "sem caixa: beta entre Alfa e Gama");
  assert.deepEqual(ordenar("maior-preco"), ["b", "c", "a"]);
  assert.deepEqual(ordenar("menor-preco"), ["a", "c", "b"]);
  assert.deepEqual(ordenar("maior-margem"), ["c", "a", "b"]);
  assert.deepEqual(ordenar("menor-margem"), ["a", "c", "b"]);
  assert.deepEqual(ordenar("novos"), ["b", "c", "a"]);
});

/* -------------------------------- as folhas ------------------------------- */

test("as folhas: por categoria na ordem da loja, a vazia so sem filtro, Sem categoria no fim so quando existe; por praca", () => {
  const dados = estadoDoConceito();
  const { fatos } = fatosDe(dados);
  const todos = [...fatos.values()];
  const noCardapio = todos.filter((fato) => fato.noCardapio);
  const comparar = compararPelaOrdem("loja", "pt-BR");
  const vazia = { id: "vazia", name: "Sobremesas", sortOrder: 99, isActive: true, brands: [], mainStoreHidden: false };
  const categorias = [...dados.categorias, vazia];
  const folhas = folhasDaLista({ visiveis: noCardapio, todos, categorias, pracas: dados.pracas, agrupar: null, filtrando: false, comparar });
  assert.equal(folhas.length, 15);
  assert.equal(folhas.at(-1).id, "vazia");
  assert.equal(folhas.at(-1).fatos.length, 0);
  assert.equal(folhas[0].id, "casc0");
  assert.equal(folhas.find((folha) => folha.id === "casc3").total, 3);
  const filtrando = folhasDaLista({
    visiveis: noCardapio.filter((fato) => fato.venda === "pausado"),
    todos,
    categorias,
    pracas: dados.pracas,
    agrupar: null,
    filtrando: true,
    comparar,
  });
  assert.deepEqual(filtrando.map((folha) => [folha.id, folha.fatos.length, folha.total]), [["casc3", 3, 3]]);
  // Sem categoria: so quando existe, e no fim.
  const solto = { ...noCardapio[0], produto: { ...noCardapio[0].produto, id: "solto", categoryId: null } };
  const comSolto = folhasDaLista({ visiveis: [...noCardapio, solto], todos: [...todos, solto], categorias, pracas: dados.pracas, agrupar: null, filtrando: false, comparar });
  assert.equal(comSolto.at(-1).id, SEM_CATEGORIA);
  assert.deepEqual(comSolto.at(-1).fatos.map((fato) => fato.produto.id), ["solto"]);
  // Por praca: Cozinha e Bar na ordem delas; "Sem praca propria" so com quem nao tem praca.
  const porPraca = folhasDaLista({ visiveis: noCardapio, todos, categorias, pracas: dados.pracas, agrupar: "praca", filtrando: false, comparar });
  assert.deepEqual(porPraca.map((folha) => folha.id), ["coz", "bar"]);
  assert.equal(porPraca[0].total + porPraca[1].total, 61);
});

test("a posicao na loja: a vitrine de cada loja em Todas as marcas, em dois digitos", () => {
  const dados = estadoDoConceito();
  const posicoes = posicoesNaLoja({ produtos: dados.produtos, categorias: dados.categorias, gruposPorId: dados.gruposPorId, pracas: dados.pracas, lojas: [null, "b-sab", "b-dom"] });
  assert.equal(posicoes.get("casc0"), 1);
  assert.equal(posicoes.get("casc3"), 4);
  assert.equal(posicoes.get("sabc0"), 1, "a categoria da marca leva a posicao da loja dela");
  assert.equal(posicoes.get("domc0"), 1);
  assert.equal(posicaoEscrita(1), "01");
  assert.equal(posicaoEscrita(12), "12");
});

/* -------------------------------- o lote ---------------------------------- */

test("o impacto do lote: quantos, as pracas na ordem delas e quem continua sem vender com o motivo comum", () => {
  const dados = estadoDoConceito();
  const { fatos } = fatosDe(dados);
  const marcados = [dados.ids.kuat, idDe("Calzone Tradicional"), dados.ids.xEgg].map((id) => fatos.get(id));
  const impacto = impactoDoLote(marcados, dados.pracas);
  assert.equal(impacto.quantos, 3);
  assert.deepEqual(impacto.pracas, ["Cozinha", "Bar"]);
  assert.equal(impacto.travados, 1);
  assert.equal(impacto.motivo?.regra, "no-price");
  assert.deepEqual(textos.motivoDoImpacto(impacto.motivo), { key: "cardapio.casa.produtos.lote.motivo.semPreco", params: { nome: "Combo X-Egg", loja: "" } });
  const hoje = new Date(Date.UTC(2026, 10, 1, 15, 0));
  const criados = criadosNoDia([...fatos.values()], hoje);
  assert.equal(criados.length, 63, "o recorte (e os dois fora do cardapio) nasce todo em 01/11");
  assert.equal(criadosNoDia([...fatos.values()], new Date(Date.UTC(2026, 10, 5, 15))).length, 0);
});

/* -------------------------- a pizza e as lojas ---------------------------- */

test("a lista de sabores do produto montado, a pizza da categoria, a copia da marca e o sem marca", () => {
  const dados = estadoDoConceito();
  const grande = dados.produtos.find((item) => item.name.startsWith("Pizza Tradicional Grande"));
  const lista = listaDeSaboresDoProduto(grande, dados.gruposPorId);
  assert.ok(lista && dados.gruposPorId.get(lista).builderRole === "HALVES");
  assert.equal(listaDaPizzaNaCategoria("casc0", dados.produtos, dados.gruposPorId), lista);
  assert.equal(listaDaPizzaNaCategoria("casc3", dados.produtos, dados.gruposPorId), null, "Bebidas nao tem pizza");
  assert.equal(listaDaPizzaNaCategoria(null, dados.produtos, dados.gruposPorId), null);
  const marcas = [
    { id: "b-sab", name: "Sabor que Vicia", ownMenuAt: "2026-10-01T00:00:00.000Z" },
    { id: "b-dom", name: "Dom", ownMenuAt: null },
  ];
  const doSabor = dados.categorias.find((item) => item.id === "sabc0");
  const daDom = dados.categorias.find((item) => item.id === "domc0");
  assert.equal(lojaDonaDaCategoria(doSabor, marcas), "Sabor que Vicia");
  assert.equal(lojaDonaDaCategoria(daDom, marcas), null, "sem cardapio proprio nao e copia");
  assert.equal(lojaDonaDaCategoria(dados.categorias[0], marcas), null);
  assert.equal(categoriaSemMarca(dados.categorias[0], true), true);
  assert.equal(categoriaSemMarca(dados.categorias[0], false), false);
  assert.equal(categoriaSemMarca(doSabor, true), false);
  /* A lente traz a loja principal com o id "none" (MAIN_STORE_ID). */
  assert.deepEqual(lojasDoProduto(grande, [{ id: "none", name: "Caserita" }, ...marcas]), ["Caserita"]);
  const doDom = dados.produtos.find((item) => item.categoryId === "domc4");
  assert.deepEqual(lojasDoProduto(doDom, [{ id: "none", name: "Caserita" }, ...marcas]), ["Dom"]);
});

/* ----------------------------- a 2a linha --------------------------------- */

test("a 2a linha: escolhas (2 e mais), praca e tempo, margem, iFood, preco de antes, sabor e o que falta no fim", () => {
  const dados = estadoDoConceito();
  const { fatos } = fatosDe(dados);
  const grande = fatos.get(dados.produtos.find((item) => item.name.startsWith("Pizza Tradicional Grande")).id);
  const produto = {
    ...grande.produto,
    compareAtCents: 99990,
    modifierGroups: [
      { modifierGroupId: "x1", sortOrder: 0, modifierGroup: { id: "x1", name: "Sabores" } },
      { modifierGroupId: "x2", sortOrder: 1, modifierGroup: { id: "x2", name: "Borda" } },
      { modifierGroupId: "x3", sortOrder: 2, modifierGroup: { id: "x3", name: "Bebida" } },
    ],
  };
  const fato = { ...grande, produto, margem: 67.6, preco: 6090 };
  const linha = segundaLinha({
    fato,
    pracas: dados.pracas,
    lojas: ["Caserita", "Dom"],
    precosNoCanal: [{ loja: "Dom", centavos: 6990 }],
    achado: { direto: false, sabor: "Calabresa I", sabores: 3 },
  });
  assert.equal(linha.tipo, "normal");
  assert.deepEqual(
    linha.partes.map((parte) => parte.tipo),
    ["lojas", "escolhas", "praca", "margem", "canal", "antes", "sabor"],
  );
  assert.deepEqual(linha.partes[1], { tipo: "escolhas", grupos: ["Sabores", "Borda"], mais: 1 });
  assert.deepEqual(linha.partes[2], { tipo: "praca", nome: "Cozinha", minutos: produto.preparationTimeMinutes });
  assert.deepEqual(linha.partes[3], { tipo: "margem", porcento: 68 });
  assert.deepEqual(linha.partes[6], { tipo: "sabor", nome: "Calabresa I", mais: 2 });
  assert.equal(linha.falta, null);
  assert.deepEqual(gruposDoProduto(produto), ["Sabores", "Borda", "Bebida"]);
  // A falta mora no fim, em suave: o Calzone sem foto.
  const calzone = segundaLinha({ fato: fatos.get(dados.ids.calzone), pracas: dados.pracas, lojas: [], precosNoCanal: [], achado: null });
  assert.equal(calzone.tipo, "normal");
  assert.equal(calzone.falta?.key, "cardapio.casa.completude.linha.semFoto");
  // Servico nao mostra praca.
  assert.equal(nomeDaPraca({ ...produto, type: "SERVICE" }, dados.pracas), null);
});

test("nao vende: a 2a linha vira o motivo (o primeiro, na ordem de menu-product-state) e o conserto", () => {
  const dados = estadoDoConceito();
  const { fatos } = fatosDe(dados);
  const xEgg = segundaLinha({ fato: fatos.get(dados.ids.xEgg), pracas: dados.pracas, lojas: [], precosNoCanal: [], achado: null });
  assert.equal(xEgg.tipo, "motivo");
  assert.equal(xEgg.frase.key, "cardapio.casa.completude.linha.semPreco");
  assert.deepEqual(xEgg.conserto, { tipo: "campo", campo: "preco" });
  // Categoria desligada: "Ligar" na hora; praca desligada: "Ligar o Bar".
  const desligadas = {
    ...dados,
    categorias: dados.categorias.map((item) => (item.id === "casc3" ? { ...item, isActive: false } : item)),
    produtos: dados.produtos.map((item) => (item.categoryId === "casc3" ? { ...item, category: { ...item.category, isActive: false } } : item)),
  };
  const bebida = fatosDe(desligadas).fatos.get(idDe("Coca-Cola 2 litros"));
  const motivo = segundaLinha({ fato: bebida, pracas: desligadas.pracas, lojas: [], precosNoCanal: [], achado: null });
  assert.equal(motivo.tipo, "motivo");
  assert.equal(motivo.conserto?.tipo, "ligar");
  assert.equal(motivo.conserto?.entidade, "categoria");
  const barDesligado = { ...dados, pracas: dados.pracas.map((praca) => (praca.id === "bar" ? { ...praca, isActive: false } : praca)) };
  const noBar = fatosDe(barDesligado).fatos.get(idDe("Coca-Cola 2 litros"));
  const doBar = segundaLinha({ fato: noBar, pracas: barDesligado.pracas, lojas: [], precosNoCanal: [], achado: null });
  assert.equal(doBar.conserto?.tipo, "ligar");
  assert.equal(doBar.conserto?.entidade, "praca");
  assert.equal(doBar.conserto?.id, "bar");
  // O conserto de cada pendencia, sem rotulo nenhum o campo fica.
  assert.deepEqual(consertoDaPendencia({ ...doBar.pendencia, conserto: { tipo: "campo", campo: "preco" } }), { tipo: "campo", campo: "preco" });
});

/* -------------------------------- a regua --------------------------------- */

test("a regua le o valor: vazio, invalido, zero no mesmo preco, sinal no proprio valor e o ,90", () => {
  assert.equal(REGUA_VAZIA.valor, "", "nunca comeca com 10");
  assert.deepEqual(lerRegua(REGUA_VAZIA), { tipo: "vazia" });
  assert.deepEqual(lerRegua({ ...REGUA_VAZIA, valor: "abc" }), { tipo: "invalida" });
  assert.deepEqual(lerRegua({ ...REGUA_VAZIA, valor: "-" }), { tipo: "invalida" });
  assert.deepEqual(lerRegua({ ...REGUA_VAZIA, valor: "0" }), { tipo: "invalida" });
  assert.deepEqual(lerRegua({ ...REGUA_VAZIA, valor: "10" }), { tipo: "ok", regra: { value: "10", sign: "+", mode: "pct", round: false } });
  assert.deepEqual(lerRegua({ ...REGUA_VAZIA, valor: "-7,5", unidade: "abs", noventa: true }), {
    tipo: "ok",
    regra: { value: "7,5", sign: "-", mode: "abs", round: true },
  });
  assert.deepEqual(lerRegua({ ...REGUA_VAZIA, jeito: "mesmo", valor: "39,90" }), { tipo: "ok", centavos: 3990 });
  assert.deepEqual(lerRegua({ ...REGUA_VAZIA, jeito: "mesmo", valor: "0" }), { tipo: "zero" });
  assert.deepEqual(lerRegua({ ...REGUA_VAZIA, jeito: "mesmo", valor: "x" }), { tipo: "invalida" });
});

test("a previa da regua: a conta e a do reajuste (newPrice), o montado e o sem preco de fora, o zerado trava", () => {
  const itens = [
    { id: "a", nome: "Coca", antes: 3490, montado: false },
    { id: "b", nome: "Kuat", antes: 4389, montado: false },
    { id: "c", nome: "Pizza", antes: 6090, montado: true },
    { id: "d", nome: "Sem preco", antes: 0, montado: false },
  ];
  const leitura = lerRegua({ jeito: "mudar", unidade: "pct", valor: "10", noventa: false });
  const previa = previaDaRegua(itens, leitura);
  assert.deepEqual([...previa.precos], [
    ["a", newPrice(3490, leitura.regra)],
    ["b", newPrice(4389, leitura.regra)],
  ]);
  assert.deepEqual(previa.deFora.map((item) => item.id), ["c", "d"]);
  assert.deepEqual(previa.faixa, { deMin: 3490, deMax: 4389, paraMin: newPrice(3490, leitura.regra), paraMax: newPrice(4389, leitura.regra) });
  // ",90" no sentido pedido.
  const noventa = previaDaRegua(itens, lerRegua({ jeito: "mudar", unidade: "pct", valor: "10", noventa: true }));
  assert.ok([...noventa.precos.values()].every((centavos) => centavos % 100 === 90));
  // Mesmo preco: o sem preco ganha o preco; o montado fica de fora; quem ja custa isso nao muda.
  const mesmo = previaDaRegua([...itens, { id: "e", nome: "Ja", antes: 3990, montado: false }], lerRegua({ jeito: "mesmo", unidade: "pct", valor: "39,90", noventa: false }));
  assert.deepEqual(mesmo.mudam.map((item) => item.id), ["a", "b", "d"]);
  assert.deepEqual(mesmo.deFora.map((item) => item.id), ["c"]);
  // Baixar 100%: ninguem fica com preco zero (o Aplicar trava).
  const zerou = previaDaRegua(itens, lerRegua({ jeito: "mudar", unidade: "pct", valor: "-100", noventa: false }));
  assert.deepEqual(zerou.zerados.map((item) => item.id), ["a", "b"]);
  assert.equal(zerou.precos.size, 0);
  // Sem leitura, sem previa.
  assert.equal(previaDaRegua(itens, { tipo: "vazia" }).precos.size, 0);
});

/* ------------------------------- os textos -------------------------------- */

const folhas = (no, prefixo = "") =>
  Object.entries(no).flatMap(([chave, valor]) => (valor && typeof valor === "object" ? folhas(valor, `${prefixo}${chave}.`) : [`${prefixo}${chave}`]));

test("os mapas de chaves apontam chaves dos dois idiomas, com o plural onde a frase conta", () => {
  const pt = new Set(folhas(ptBR).map((chave) => `cardapio.casa.produtos.${chave}`));
  const en = new Set(folhas(enUS).map((chave) => `cardapio.casa.produtos.${chave}`));
  assert.deepEqual([...pt].sort(), [...en].sort(), "as mesmas chaves nos dois idiomas");
  const existe = (chave) => pt.has(chave) || (pt.has(`${chave}_one`) && pt.has(`${chave}_other`));
  const mapas = [
    textos.ROTULO_DA_PILULA,
    textos.VAZIO_DA_PILULA,
    textos.SERIE_DA_PILULA,
    textos.ROTULO_DA_ORDEM,
    textos.ROTULO_DA_VENDA,
    textos.ROTULO_DA_FALTA,
    textos.ROTULO_DO_TIPO,
    textos.ROTULO_DA_FOTO,
    textos.ROTULO_DAS_ESCOLHAS,
    textos.TITULO_DO_FILTRO,
  ];
  for (const mapa of mapas) for (const chave of Object.values(mapa)) assert.ok(existe(chave), chave);
  for (const chave of ["lote.quantos", "lote.impacto", "lote.travados", "lote.feito.preco", "lote.saiuDaSelecao", "lote.tirarPergunta", "lote.simTirar", "regua.aplicar", "regua.impacto", "folha.selecionarOs", "praca.pausarOs"]) {
    assert.ok(pt.has(`cardapio.casa.produtos.${chave}_one`) && pt.has(`cardapio.casa.produtos.${chave}_other`), `${chave} com plural`);
  }
  // As frases do conceito, letra a letra (dobradas para o arquivo ficar em ASCII).
  const MARCAS = new RegExp("[" + String.fromCharCode(0x300) + "-" + String.fromCharCode(0x36f) + "]", "g");
  const dobrar = (texto) => String(texto).normalize("NFD").replace(MARCAS, "");
  assert.equal(dobrar(ptBR.barra.buscar), "Buscar produto ou codigo");
  assert.equal(dobrar(ptBR.vazio.titulo), "Nenhum produto ainda.");
  assert.equal(dobrar(ptBR.vazio.texto), "Crie o primeiro ou traga o cardapio de uma planilha ou foto.");
  assert.equal(dobrar(ptBR.voltouAoCardapio), "Voltou ao cardapio, pausado. Ligue a venda quando estiver pronto.");
  assert.equal(dobrar(ptBR.lote.falhosMarcados), "Os que nao mudaram continuam marcados.");
  assert.equal(dobrar(ptBR.regua.canal), "Precos proprios do iFood nao mudam.");
  assert.equal(dobrar(ptBR.criar.criou), "Criou {{nome}}. Escreva o proximo ou feche.");
  assert.equal(dobrar(ptBR.criar.criouPausada), "Criou {{nome}}. Esta em pausa: falta o preco.");
  assert.equal(dobrar(ptBR.criar.nomeCurto), "O nome precisa de pelo menos 2 letras.");
  assert.equal(dobrar(ptBR.lote.parcial), "{{feitos}} de {{total}} feitos. {{nomes}}: {{motivo}}");
  assert.equal(dobrar(ptBR.lote.mudouAgora), "alguem mudou agora; confira.");
});

test("o que mudou na volta do produto, numa palavra e sem repetir", () => {
  const entradas = [
    { kind: "field", after: { description: "x" } },
    { kind: "price", after: { priceCents: 10 } },
    { kind: "field", after: { name: "y", priceCents: 1 } },
  ];
  assert.deepEqual(textos.palavrasDaVolta(entradas), [
    "cardapio.casa.produtos.volta.campo.nome",
    "cardapio.casa.produtos.volta.campo.preco",
    "cardapio.casa.produtos.volta.campo.descricao",
  ]);
  assert.equal(textos.chaveDoErroDoDinheiro("ZERO"), "cardapio.casa.comum.dinheiro.zero");
  assert.equal(textos.chaveDoErroDoDinheiro("NADA"), "cardapio.casa.comum.dinheiro.formato");
});

/* ------------------------- a folha e a simetria -------------------------- */

const PASTA = "../features/cardapio/casa/areas/produtos/";
const lerDaPasta = (arquivo) => readFileSync(new URL(PASTA + arquivo, import.meta.url), "utf8");
/** O corpo da regra cujo seletor e exatamente este (a primeira). */
function regraDe(css, seletor) {
  const escapado = seletor.replace(/[.*+?^${}()|[\]\\]/g, (letra) => String.fromCharCode(92) + letra);
  const achada = new RegExp("(?:^|[}\\s])" + escapado + "\\s*\\{([^}]*)\\}", "m").exec(css);
  return achada ? achada[1] : null;
}

test("a folha de Produtos: o foco e um anel so, o dourado so nos seis usos, a foto no recorte 4:3 e nada rola de lado", () => {
  const css = lerDaPasta("produtos.css");
  // `--ros-focus-ring` e sombra (lista de box-shadow): como cor de contorno, o navegador joga a regra fora.
  assert.doesNotMatch(css, /outline\s*:[^;]*--ros-focus-ring/, "outline nunca com --ros-focus-ring");
  for (const seletor of [
    ".cda-pro-filtros__tirar:focus-visible",
    ".cda-pro-indice__item:focus-visible",
    ".cda-pro-compacta:focus-visible",
    ".cda-pro-nome__abrir:focus-visible",
    ".cda-pro-painel__abre:focus-visible",
    ".cda-pro-ladrilho__foto:focus-visible",
    ".cda-pro-ladrilho__nome:focus-visible",
  ]) {
    const corpo = regraDe(css, seletor);
    assert.ok(corpo, seletor);
    assert.match(corpo, /outline:\s*2px solid var\(--ros-focus-color\)/, seletor);
    assert.match(corpo, /box-shadow:\s*none/, `${seletor}: um anel so`);
  }
  // O visto da caixa de marcar e estado: nunca dourado.
  assert.match(regraDe(css, ".cda-pro-marcar input"), /accent-color:\s*var\(--ros-text\)/);
  // O "Cancelar" do envio e acao no lugar: texto da casa, nunca o dourado do "ir".
  assert.doesNotMatch(css, /\.cda-pro-acao-texto\s*\{[^}]*--ros-brand/);
  assert.match(css, /\.cda-pro-acao-texto\s*\{[^}]*color:\s*var\(--ros-text\)/);
  // A previa do lote: o preco novo e numero lido, o papel P da regua unica
  // (Hanken tabular 16/700); o mono fica so no numero digitado e na contagem.
  const para = regraDe(css, ".cda-pro-previa__para");
  assert.ok(para, ".cda-pro-previa__para");
  assert.doesNotMatch(para, /--ros-font-mono/, "a previa do lote nao e mono (papel P, numero lido)");
  assert.match(para, /font-size:\s*var\(--ros-text-md\)/);
  assert.match(para, /font-weight:\s*700/);
  assert.match(para, /font-variant-numeric:\s*tabular-nums/);
  // O ladrilho: a foto no recorte da pagina do produto (4:3), sem altura fixa.
  const foto = regraDe(css, ".cda-pro-ladrilho__foto");
  assert.match(foto, /aspect-ratio:\s*4 \/ 3/);
  assert.doesNotMatch(foto, /block-size/);
  // Os paineis cartao cabem no miolo do cartao (100vw - 50 no celular): nunca 100vw - 3rem.
  assert.doesNotMatch(css, /calc\(100vw - 3rem\)/);
  assert.equal((css.match(/calc\(100vw - 3\.25rem\)/g) ?? []).length, 2);
  // As chaves de opcao: a palavra antes do trilho, numa linha de 44 (o alvo
  // da regua unica, com o piso e a reserva: var(--cdk-alvo, 2.75rem)).
  const chave = regraDe(css, ".cda-pro-painel__chave .ds-toggle");
  assert.match(chave, /flex-direction:\s*row-reverse/);
  assert.match(chave, /min-height:\s*var\(--cdk-alvo,\s*2\.75rem\)/);
  // As fileiras iguais: as linhas na lista e os ladrilhos no modo Fotos.
  assert.match(regraDe(css, ".cda-pro-folha--igual .cdk-folha__corpo"), /grid-auto-rows:\s*1fr/);
  assert.match(regraDe(css, ".cda-pro-fotos"), /grid-auto-rows:\s*1fr/);
});

/* ------- a pergunta da praca em Produtos: as contas da Producao (revisao D, costura f) ------- */

test("a pergunta da praca conta a FILIAL (a conta da cabeca da Producao), nunca o recorte da lista nem o da lente", () => {
  const pracas = [
    { id: "coz", name: "Cozinha", type: "KITCHEN", isActive: true, sortOrder: 1, isDefault: true },
    { id: "bar", name: "Bar", type: "BAR", isActive: true, sortOrder: 2 },
  ];
  const daPrincipal = { id: "c-cas", name: "Bebidas", isActive: true, brands: [], mainStoreHidden: false };
  const daDom = { id: "c-dom", name: "Bebidas da Dom", isActive: true, brands: [{ brandId: "b-dom" }], mainStoreHidden: true };
  const produto = (id, categoria, praca, extra = {}) => ({
    id,
    name: id,
    type: "SIMPLE",
    isActive: true,
    isAvailable: true,
    priceCents: 1000,
    categoryId: categoria.id,
    category: categoria,
    kitchenStationId: praca,
    modifierGroups: [],
    ...extra,
  });
  const todos = [
    produto("p1", daPrincipal, "bar"),
    produto("p2", daDom, "bar"),
    produto("p3", daDom, "bar", { isAvailable: false }),
    produto("p4", daPrincipal, null),
    produto("p5", daDom, "coz"),
    produto("p6", daPrincipal, "bar", { isActive: false }),
    produto("p7", daPrincipal, "bar", { type: "SERVICE" }),
  ];
  const vendas = (lista) => new Map([...saleStates(lista, [], pracas)].map(([id, state]) => [id, { state }]));
  const semLente = { products: todos, allProducts: todos, stations: pracas, views: vendas(todos), groupsById: new Map(), lens: { activeBrandId: null } };
  assert.deepEqual(
    contasDaPraca(semLente, "bar"),
    { vendendo: 2, soltos: 1, todasAsLojas: false },
    "o Bar vende 2 (o pausado, o fora do cardapio e o servico nao contam); 1 sem praca propria",
  );
  /* A lente na Dom: a tela mostra so a Dom, mas desligar o Bar trava os da principal tambem. */
  const daLente = todos.filter((item) => item.category === daDom);
  const naDom = { ...semLente, products: daLente, views: vendas(daLente), lens: { activeBrandId: "b-dom" } };
  assert.deepEqual(contasDaPraca(naDom, "bar"), { vendendo: 2, soltos: 1, todasAsLojas: true }, "a conta e da filial, nao a da lente (1)");
  assert.equal(contasDaPraca(naDom, "coz").vendendo, 1);
  assert.equal(contasDaPraca(semLente, "nenhuma").vendendo, 0);
  /* A chave da praca em Produtos usa estas contas, nunca os fatos da folha (o recorte da pilula e da busca). */
  const folha = lerDaPasta("FolhaDeProdutos.tsx");
  assert.match(folha, /const contas = perguntando \? contasDaPraca\(data, praca\.id\) : null;/);
  assert.match(folha, /consequenciaDeDesligar\(praca, data\.stations, contas\.vendendo, contas\.soltos\)/);
  assert.doesNotMatch(folha, /ChaveDaPraca praca=\{praca\} vendem=/, "o numero da lista nao entra mais na pergunta");
});

test("a regua de simetria confere o que mora na folha e no indice: nada de livre em Produtos", () => {
  for (const arquivo of ["FolhaDeProdutos.tsx", "IndiceDeProdutos.tsx", "ModoFotos.tsx", "LinhaDoProduto.tsx", "PalcoProdutos.tsx", "CelularProdutos.tsx"]) {
    assert.doesNotMatch(lerDaPasta(arquivo), /data-simetria="livre"/, arquivo);
  }
  assert.match(lerDaPasta("FolhaDeProdutos.tsx"), /data-simetria="propria"/);
  assert.match(lerDaPasta("IndiceDeProdutos.tsx"), /data-simetria="propria"/);
});
