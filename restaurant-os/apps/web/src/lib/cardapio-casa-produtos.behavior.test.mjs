import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import { act, click, flush, input, loadComponent, mount, React, waitFor } from "./test-support/component-harness.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * PRODUTOS, A TELA FRIA (Prato, conceito 4.2), montada de verdade: o palco de
 * Produtos com o React real, o catalogo pt-BR real e uma casa falsa feita do
 * recorte congelado da Caserita (o do teste da prontidao) no estado do
 * conceito: as quatro pilulas com os numeros dele, a busca que acha o Kuat, os
 * nomes acessiveis da linha, a chave e o preco que gravam pelas acoes da casa,
 * o "nao vende" com o motivo, o lote com a regua que parte do campo vazio, a
 * previa que vai ao celular, o lider que recua, a falha parcial que mantem o
 * falho marcado e diz quem e por que, "Por de volta", a linha de criacao com
 * as recusas locais, o so leitura e os vazios. E mais: a previa que nao volta
 * a casa sem mudar (o laco), um dourado por vista (com e sem produto), o
 * "Trazer cardapio" que sai pelo atalho, as recusas da venda, do preco e da
 * foto na propria linha com o "Tentar de novo" e o registro para a pergunta
 * de saida, o motivo do lote que e o deste lote, a serie do "Proximo", a
 * volta do produto com a busca e o filtro, e o lote da praca no celular. E a
 * cabeca da folha de quem so ve ("Ver a ordem", "Ver categoria") e o "Nome
 * longo para canal" contra o cartao de Canais montado na mesma casa.
 * So texto, numero e booleano nos asserts: elemento do DOM nunca entra num
 * `assert.equal` (estoura a memoria quando falha); presenca por
 * `assert.ok(!um(...))` e identidade por `assert.ok(a === b)`. Arquivo so em
 * ASCII: a frase lida da tela e dobrada.
 */
registerTsxHooks();

const { prontidao } = await import("../features/cardapio/model/completude.ts");
const { saleStates } = await import("../features/cardapio/model/venda.ts");

const catalogo = loadComponent("i18n/locales/parts/pt-BR.cardapio.ts").default;
const ler = (caminho) => caminho.split(".").reduce((no, parte) => (no && typeof no === "object" ? no[parte] : undefined), catalogo);
const plural = new Intl.PluralRules("pt-BR");
/** O t do app sobre o catalogo real: plural por `count` (regra do pt-BR) e {{valores}}. */
function t(chave, opcoes = {}) {
  let texto;
  if (typeof opcoes.count === "number") texto = ler(`${chave}_${plural.select(opcoes.count)}`) ?? ler(`${chave}_other`);
  if (typeof texto !== "string") texto = ler(chave);
  if (typeof texto !== "string") return chave;
  return texto.replace(/\{\{(\w+)\}\}/g, (_tudo, nome) => String(opcoes[nome] ?? ""));
}
const i18nFalso = { useTranslation: () => ({ t, i18n: { language: "pt-BR" } }), initReactI18next: { type: "3rdParty", init: () => undefined } };

const MARCAS = new RegExp("[" + String.fromCharCode(0x300) + "-" + String.fromCharCode(0x36f) + "]", "g");
const PONTO_DO_MEIO = String.fromCharCode(0xb7);
const SETA = String.fromCharCode(0x2192);
const ASPA_ABRE = String.fromCharCode(0x201c);
const ASPA_FECHA = String.fromCharCode(0x201d);
/** A frase sem acento; o ponto do meio vira "-" e a seta vira "->". */
const dobrar = (texto) =>
  String(texto ?? "")
    .normalize("NFD")
    .replace(MARCAS, "")
    .split(PONTO_DO_MEIO)
    .join("-")
    .split(SETA)
    .join("->")
    .replace(/\s+/g, " ")
    .trim();
const textoDe = (elemento) => dobrar(elemento?.textContent ?? "");

/* ------------------------- o recorte e a casa ---------------------------- */

function recorteDaCaserita() {
  const fonte = readFileSync(new URL("./cardapio-casa-completude.test.mjs", import.meta.url), "utf8");
  const marco = fonte.indexOf("const CASERITA_26_11 = {");
  assert.ok(marco >= 0, "o recorte CASERITA_26_11 existe no teste da prontidao");
  const inicio = fonte.indexOf("{", marco);
  let nivel = 0;
  for (let indice = inicio; indice < fonte.length; indice += 1) {
    if (fonte[indice] === "{") nivel += 1;
    else if (fonte[indice] === "}" && --nivel === 0) return vm.runInNewContext(`(${fonte.slice(inicio, indice + 1)})`);
  }
  throw new Error("o recorte nao fecha");
}

const MARCA_DA_LOJA = { cas: null, sab: "b-sab", dom: "b-dom" };
const PRACAS = [
  { id: "coz", name: "Cozinha", type: "KITCHEN", isActive: true, sortOrder: 1, isDefault: true },
  { id: "bar", name: "Bar", type: "BAR", isActive: true, sortOrder: 2 },
];
const RECORTE = recorteDaCaserita();

/** O estado do conceito 4.2 (61 no cardapio, 3 pausados, 3 faltas e 2 fora). */
function dadosDoConceito() {
  const nome = (valor) => decodeURIComponent(valor);
  const categorias = RECORTE.cats.map(([id, loja, ligada, texto], indice) => ({
    id,
    name: nome(texto),
    sortOrder: indice + 1,
    isActive: ligada === 1,
    brands: MARCA_DA_LOJA[loja] ? [{ brandId: MARCA_DA_LOJA[loja] }] : [],
    mainStoreHidden: Boolean(MARCA_DA_LOJA[loja]),
  }));
  const grupos = RECORTE.groups.map(([id, texto, papel, preco, min, max, obrigatorio, ligado, opcoes]) => ({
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
      priceCents: centavos,
      isActive: ativa === 1,
      sortOrder: indice + 1,
      imageUrl: null,
    })),
  }));
  const gruposPorId = new Map(grupos.map((item) => [item.id, item]));
  const ordem = {};
  const produtos = RECORTE.products.map(([id, cat, texto, centavos, , noCardapio, praca, meio, , , tipo, codigo, custo, preparo, ligados], indice) => {
    ordem[cat] = (ordem[cat] ?? 0) + 1;
    const estacao = PRACAS.find((item) => item.id === praca);
    return {
      id,
      type: tipo,
      sku: codigo || null,
      name: nome(texto),
      description: "Completo",
      imageUrl: `/_bancada/f/${id}.jpg`,
      priceCents: centavos,
      compareAtCents: null,
      costCents: custo,
      preparationTimeMinutes: preparo,
      isActive: noCardapio === 1,
      isAvailable: true,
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
        modifierGroupId: grupoId,
        sortOrder: posicao,
        modifierGroup: { id: grupoId, name: gruposPorId.get(grupoId)?.name ?? grupoId },
      })),
    };
  });
  const porNome = (texto) => produtos.find((item) => item.name === texto);
  for (const pausado of ["Coca-Cola Zero 2 litros", "Coca-Cola 2 litros", "Kuat 2 litros"]) porNome(pausado).isAvailable = false;
  porNome("Combo X-Egg").priceCents = 0;
  porNome("Calzone Tradicional").imageUrl = null;
  porNome("Kuat 2 litros").imageUrl = null;
  const coca = porNome("Coca-Cola 2 litros");
  produtos.push(
    { ...coca, id: "fora1", name: "Pizza de Ontem", isActive: false, isAvailable: false },
    { ...coca, id: "fora2", name: "Suco de Caixinha", isActive: false, isAvailable: false },
  );
  return { produtos, categorias, gruposPorId };
}

let casa;

function montarDados(produtos, categorias, gruposPorId) {
  const views = new Map([...saleStates(produtos, [...gruposPorId.values()], PRACAS)].map(([id, state]) => [id, { state }]));
  return {
    lens: {
      enabled: true,
      activeBrandId: null,
      brands: [
        { id: "none", name: "Caserita" },
        { id: "b-sab", name: "Sabor que Vicia", ownMenuAt: null },
        { id: "b-dom", name: "Dom", ownMenuAt: null },
      ],
    },
    products: produtos,
    allProducts: produtos,
    categories: categorias,
    allCategories: categorias,
    stations: PRACAS,
    groupsById: gruposPorId,
    views,
    sources: [],
    hasData: true,
  };
}

function novaCasa(extra = {}) {
  const { produtos, categorias, gruposPorId } = dadosDoConceito();
  const rascunhos = new Map();
  const nova = {
    chamadas: { venda: [], preco: [], restaurar: [], runMany: [], runServer: [], criar: [], idas: [], chegadas: [], aberturas: [], previas: [], seguidas: [] },
    falhaNoLote: null,
    segundaOnda: true,
    data: montarDados(produtos, categorias, gruposPorId),
    actions: {
      setAvailability: async (produto, ligado) => (nova.chamadas.venda.push([produto.id, ligado]), true),
      setPrice: async (produto, centavos) => (nova.chamadas.preco.push([produto.id, centavos]), true),
      restaurar: async (produto) => (nova.chamadas.restaurar.push(produto.id), true),
      setField: async () => true,
      setImage: async () => true,
      errorOf: () => null,
      shortErrorOf: () => null,
      isPending: () => false,
    },
    bulk: {
      enabled: true,
      busy: null,
      undoNotice: null,
      errorKeys: [],
      hasErrors: false,
      errorOf: (id) => (nova.falhaNoLote && nova.falhaNoLote.id === id ? nova.falhaNoLote.motivo : null),
      clearErrors: () => undefined,
      runServer: async (acao, lista) => (nova.chamadas.runServer.push([acao, lista.map((item) => item.id)]), { keepIds: [], lines: [] }),
      runMany: async (acao, lista, valor, alvo) => {
        nova.chamadas.runMany.push([acao, lista.map((item) => [item.id, valor ? valor(item) : null]), alvo ?? null]);
        const falho = nova.falhaNoLote ? lista.find((item) => item.id === nova.falhaNoLote.id) : null;
        if (falho) {
          /* Outra pessoa mexeu no falho: a releitura traz o updatedAt novo. */
          const depois = nova.data.products.map((item) => (item.id === falho.id ? { ...item, updatedAt: "2026-11-30T23:00:00.000Z" } : item));
          nova.data = { ...nova.data, products: depois, allProducts: depois };
        }
        /* A entrada do lote leva os produtos que mudaram (o historico de verdade): o "Ver se chegou" sai deles. */
        const itens = lista.filter((item) => item !== falho).map((item) => ({ productId: item.id, productName: item.name, before: {}, after: {} }));
        nova.historico.entries = [
          { id: 41, kind: "bulk", productId: "", productName: "", before: {}, after: {}, bulk: { action: acao, items: itens }, at: Date.now(), status: "open" },
          ...nova.historico.entries,
        ];
        return { keepIds: falho ? [falho.id] : [], lines: [] };
      },
      undo: async () => true,
    },
    catalog: { patch: async () => true, errorOf: () => null, isPending: () => false },
    pagina: {
      saving: false,
      createProduct: async (categoria, nome, centavos) => {
        nova.chamadas.criar.push([categoria?.id ?? null, nome, centavos]);
        return { ok: true, value: { ...nova.data.products[0], id: `novo${nova.chamadas.criar.length}`, name: nome, priceCents: centavos, categoryId: categoria?.id ?? null } };
      },
    },
    historico: { entries: [], desfazer: () => undefined, desfazerVarios: async () => ({ desfeitas: 0, recusadas: [], falharam: [] }) },
    vitrine: { categorias: [] },
    pode: { ver: true, editar: true, verEstoque: true, editarEstoque: true, marcas: true, verConfig: true, editarConfig: true, canais: true },
    prontidao: null,
    conexoes: [],
    lojaDaLente: { id: null, nome: "Todas as marcas", todas: true, cor: null },
    largura: "larga",
    alturaBaixa: { ate959: false, ate860: false, ate799: false },
    lugar: { area: "produtos", pagina: null, produto: null, bloco: null, agrupar: null, filtro: null, ordem: "loja", lista: null, grupo: null, categoria: null, conexao: null },
    chegada: { veioDe: null, foco: null, serie: null, miniatura: null, realcar: null },
    ir: (destino, opcoes) => {
      nova.chamadas.idas.push(destino);
      nova.chamadas.chegadas.push(opcoes?.chegada ?? null);
      if (!destino.area && !destino.pagina) nova.lugar = { ...nova.lugar, ...destino };
    },
    abrirProduto: (id, opcoes) => nova.chamadas.aberturas.push([id, opcoes?.serie?.tipo ?? null, opcoes?.serie ?? null]),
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
      marcar: (marca) => {
        nova.coluna.marca = marca;
      },
      categoriaSeguida: null,
      seguirCategoria: (id) => nova.chamadas.seguidas.push(id),
      previa: null,
      setPrevia: (previa) => nova.chamadas.previas.push(previa),
      blocoAVista: null,
      setBlocoAVista: () => undefined,
      visita: 1,
    },
    gravacao: { estado: "ok", hora: null, falhas: [], terminando: false, saida: null, registrarTentativa: () => () => undefined },
    rascunhos: { registrar: () => () => undefined },
    campos: {
      lerRascunho: (chave) => rascunhos.get(chave),
      guardarRascunho: (chave, valor) => (valor === undefined ? rascunhos.delete(chave) : rascunhos.set(chave, valor)),
      focar: (chave) => document.querySelector(`[data-campo="${chave}"]`)?.focus(),
    },
    busca: { aberta: false, abrir: () => undefined, fechar: () => undefined },
    ...extra,
  };
  nova.prontidao = prontidao({
    produtos: nova.data.products,
    categorias: nova.data.categories,
    pracas: PRACAS,
    gruposPorId: nova.data.groupsById,
    lente: { marca: null, nome: "Todas as marcas" },
    conexoes: [],
    temInsumos: false,
  });
  return nova;
}

const contextoFalso = {
  useCasa: () => casa,
  useSegundaOnda: () => casa.segundaOnda === true,
  CasaProvedor: ({ children }) => children,
};

const formatadores = loadComponent("ui/formatters.ts", { "react-i18next": i18nFalso });
formatadores.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });

const FRONTEIRAS = {
  "../../casa-contexto": contextoFalso,
  "../../casa-registro": { areaDe: () => ({ id: "produtos", tom: "cat3", rotulo: "cardapio.casa.produtos.rotulo", pergunta: "cardapio.casa.produtos.pergunta" }) },
  "../../../../../ui/formatters": formatadores,
  "../../../../../auth/use-auth": { useAuth: () => ({ token: "tk" }) },
  "../../../../../lib/api": { api: { channelPrices: async () => ({ products: [] }) } },
  "@tanstack/react-query": {
    useQueries: ({ combine }) => combine([]),
    useQueryClient: () => ({ invalidateQueries: async () => undefined }),
  },
  "react-i18next": i18nFalso,
};
const PalcoProdutos = loadComponent("features/cardapio/casa/areas/produtos/PalcoProdutos.tsx", FRONTEIRAS).default;
const CelularProdutos = loadComponent("features/cardapio/casa/areas/produtos/CelularProdutos.tsx", FRONTEIRAS).default;
const { ResultadoNaLinha } = loadComponent("features/cardapio/casa/areas/produtos/LoteDeProdutos.tsx", FRONTEIRAS);
const { consequenciaDeDesligar } = loadComponent("features/cardapio/casa/areas/producao/publico.ts");
/* As contas de Canais, de verdade: as conexoes que a tela de Canais mostra na lente, para montar o quadro dela na mesma casa. */
const contasDeCanais = loadComponent("features/cardapio/casa/areas/canais/conexoes.ts", { "../../../../../ui/formatters": formatadores });

/*
 * O produto aberto (as costuras c e e do diretor): a navegacao e as partes,
 * montadas com a casa falsa. A pagina que vira so diz que virou (o teste
 * segura a virada quando precisa), e o preco do canal conhecido mora no MESMO
 * modulo que as partes leem (o teste lembra o preco por ele).
 */
const viradas = { feitas: [], segurar: null };
const valorDosCanais = loadComponent("features/cardapio/casa/areas/canais/valor-canais.ts", { "../../../../../ui/formatters": formatadores });
const DO_PRODUTO_ABERTO = {
  "../../casa-contexto": contextoFalso,
  "react-i18next": i18nFalso,
  "../../../../../ui/formatters": formatadores,
  "@tanstack/react-query": { useQueryClient: () => ({ getQueryData: () => undefined }) },
  "../../../hooks/use-cardapio-data": { PRODUCTS_KEY: ["products", "menu", "all"] },
  "../../movimento/pagina-que-vira": {
    virarParaSair: (_pagina, jeito) => {
      viradas.feitas.push(jeito);
      return viradas.segurar ?? Promise.resolve();
    },
  },
  "../../movimento/voo": { semMovimento: () => true },
  "../canais/valor-canais": valorDosCanais,
};
const produtoAberto = loadComponent("features/cardapio/casa/areas/produto/use-produto-aberto.ts", DO_PRODUTO_ABERTO);
const { RodapeDoProduto } = loadComponent("features/cardapio/casa/areas/produto/RodapeDoProduto.tsx", {
  ...DO_PRODUTO_ABERTO,
  "@tanstack/react-query": { useQueryClient: () => ({ getQueryData: () => undefined }), useQuery: () => ({ data: undefined }) },
  "./use-banners-da-loja": { useDestaquesDaLoja: () => null },
});
/* As contas de cada parte, carregadas a parte: o valor esperado sai delas, nunca do mapa que o teste confere. */
const CONTAS_DAS_PARTES = {
  nome: loadComponent("features/cardapio/casa/areas/produto/valor-nome.ts", { "../../../../../ui/formatters": formatadores }).valorNome,
  complementos: loadComponent("features/cardapio/casa/areas/complementos/valor-complementos.ts").valorComplementos,
  preparo: loadComponent("features/cardapio/casa/areas/produto/valor-preparo.ts").valorPreparo,
  canais: valorDosCanais.valorCanais,
  custo: loadComponent("features/cardapio/casa/areas/custo/valor-custo.ts", { "../../../../../ui/formatters": formatadores }).valorCusto,
};

async function montar(t2, extra) {
  casa = novaCasa(extra);
  const montagem = await mount(PalcoProdutos);
  t2.after(() => montagem.unmount());
  return montagem;
}

const tudo = (seletor, raiz = document) => [...raiz.querySelectorAll(seletor)];
const um = (seletor, raiz = document) => raiz.querySelector(seletor);
const linhaDe = (nome) => tudo(".cda-pro-nome__abrir").find((botao) => botao.getAttribute("aria-label") === nome)?.closest(".cdk-prow") ?? null;
const botaoComTexto = (seletor, texto, raiz = document) => tudo(seletor, raiz).find((botao) => textoDe(botao).startsWith(texto)) ?? null;
const teclar = (elemento, key) =>
  act(async () => {
    elemento.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
const esperarUmPouco = (ms) => act(async () => new Promise((fim) => setTimeout(fim, ms)));

/* -------------------------------- a tela fria ------------------------------ */

test("a tela fria com o recorte real: as 4 pilulas do conceito, o cabecalho, o indice e as folhas com a posicao", async (t2) => {
  await montar(t2);
  assert.deepEqual(
    tudo(".cda-pro-barra__pilulas .cdk-pills__item").map((pilula) => [textoDe(um(".cdk-pills__rotulo", pilula)), textoDe(um(".cdk-pills__conta", pilula))]),
    [
      ["Tudo", "61"],
      ["Pausados", "3"],
      ["Falta completar", "3"],
      ["Fora do cardapio", "2"],
    ],
  );
  assert.equal(textoDe(um(".cdk-ahead h2")), "Produtos");
  assert.equal(textoDe(um(".cdk-ahead p")), "O que voce vende e por quanto?");
  const novo = um(".cda-pro-cabeca__novo");
  assert.equal(textoDe(novo), "Novo produto");
  assert.ok(novo.className.includes("ds-btn-primary"), "o lider dourado");
  assert.equal(um(".cda-pro-barra__busca input").getAttribute("placeholder"), "Buscar produto ou c" + String.fromCharCode(0xf3) + "digo");
  // 14 categorias, cada uma com a folha; a posicao que o cliente ve em dois digitos.
  assert.equal(tudo(".cda-pro-lista .cdk-folha").length, 14);
  assert.equal(tudo(".cda-pro-indice__item").length, 14);
  const primeira = um(".cda-pro-lista .cdk-folha");
  assert.equal(textoDe(um(".cdk-folha__pos", primeira)), "01");
  assert.equal(textoDe(um(".cda-pro-folha__nome-larga", primeira)), "Pizzas Tradicionais");
  assert.equal(tudo(".cda-pro-lista .cdk-prow").length, 61);
  // Um dourado so na vista: o lider.
  assert.equal(tudo(".ds-btn-primary").length, 1, "um fundo dourado por vista");
  // A regua de simetria confere o que mora dentro da folha e da linha do indice ("propria"), nunca "livre".
  assert.ok(tudo(".cda-pro-folha").every((folha) => folha.getAttribute("data-simetria") === "propria"), "a folha e propria");
  assert.ok(tudo(".cda-pro-indice__linha").every((linha) => linha.getAttribute("data-simetria") === "propria"), "a linha do indice e propria");
  assert.ok(!um("[data-simetria='livre']"), "nada de livre em Produtos");
  // "Trazer cardapio": o botao fantasma que abre o importador como pagina do palco (P8).
  const trazer = um(".cda-pro-cabeca__sobe .cda-pro-trazer");
  assert.ok(trazer, "o Trazer cardapio mora no cabecalho");
  assert.ok(trazer.classList.contains("ds-btn-ghost"), "o botao fantasma da casa");
  assert.equal(textoDe(trazer), "Trazer cardapio");
  assert.ok(!um(".cda-pro-cabeca__sobe a"), "fica no Cardapio: nenhum link para fora");
  assert.ok(trazer.getAttribute("data-inv").includes("12.importar"), "a porta do inventario fica");
  await click(trazer);
  assert.deepEqual(casa.chamadas.idas.at(-1), { pagina: "trazer" }, "abre a pagina do importador");
});

test("a busca acha o Kuat pelo nome sem acento; a linha tem os nomes acessiveis e a chave grava; a pilula vai ao endereco", async (t2) => {
  const montagem = await montar(t2);
  await input(um(".cda-pro-barra__busca input"), "KUAT");
  assert.deepEqual(tudo(".cda-pro-nome__abrir").map((botao) => botao.getAttribute("aria-label")), ["Kuat 2 litros"]);
  const linha = linhaDe("Kuat 2 litros");
  assert.ok(linha.className.includes("cdk-prow--pausado"), "o Kuat pausado risca o nome");
  assert.equal(dobrar(um(".cdk-ph__botao", linha).getAttribute("aria-label")), "Por foto em Kuat 2 litros");
  assert.ok(!um(".cda-pro-trocar", linha), "a foto e o botao (decisao 2)");
  assert.equal(um(".cda-pro-editar", linha).getAttribute("aria-label"), "Editar Kuat 2 litros");
  assert.equal(um(".cda-pro-chave input", linha).getAttribute("aria-label"), "Vender Kuat 2 litros");
  assert.equal(dobrar(um(".cda-pro-campo input", linha).getAttribute("aria-label")), "Preco de Kuat 2 litros");
  // A 2a linha em "Todas as marcas": a loja, a praca e o tempo; no fim, em suave, o que falta.
  assert.equal(textoDe(um(".cda-pro-segunda", linha)), "Caserita - Bar - 10 min - Falta: foto");
  // A linha tocada vira a atual e o celular a marca.
  await act(async () => {
    um(".cda-pro-campo input", linha).focus();
  });
  assert.deepEqual(casa.coluna.marca, { tipo: "produto", produto: linha.getAttribute("data-produto") });
  await click(um(".cda-pro-chave input", linha));
  assert.deepEqual(casa.chamadas.venda, [[linha.getAttribute("data-produto"), true]]);
  // A pilula vai ao endereco (?filtro=) e a lista segue o endereco.
  await input(um(".cda-pro-barra__busca input"), "");
  await click(botaoComTexto(".cdk-pills__item", "Pausados"));
  assert.deepEqual(casa.chamadas.idas.at(-1), { filtro: "pausados" });
  await montagem.render();
  assert.deepEqual(
    tudo(".cda-pro-nome__abrir").map((botao) => botao.getAttribute("aria-label")),
    ["Coca-Cola Zero 2 litros", "Coca-Cola 2 litros", "Kuat 2 litros"],
  );
});

test("o preco da linha grava no Enter; o produto sem preco nao vende, com o motivo, e a frase leva ao campo", async (t2) => {
  await montar(t2);
  await input(um(".cda-pro-barra__busca input"), "x-egg");
  const xEgg = linhaDe("Combo X-Egg");
  assert.ok(xEgg.className.includes("cdk-prow--naoVende"));
  assert.equal(textoDe(um(".cda-pro-segunda", xEgg)), "Nao vende: falta preco");
  assert.ok(!um(".cda-pro-chave input", xEgg), "bloqueio nao ganha chave");
  assert.equal(textoDe(um(".cdk-sale__palavra", xEgg)), "Nao vende");
  const campo = um(".cda-pro-campo input", xEgg);
  assert.equal(campo.value, "", "sem preco, o campo nasce vazio");
  await click(um(".cda-pro-motivo--botao", xEgg));
  assert.ok(document.activeElement === campo, "tocar na frase leva o foco ao campo ao lado");
  await input(campo, "36,90");
  await teclar(campo, "Enter");
  await flush();
  assert.deepEqual(casa.chamadas.preco, [[xEgg.getAttribute("data-produto"), 3690]]);
});

test("Selecionar: o impacto, a regua que parte do campo vazio com a previa, o lider que recua e a falha parcial que mantem o falho marcado", async (t2) => {
  const montagem = await montar(t2);
  await input(um(".cda-pro-barra__busca input"), "2 litros");
  await click(um(".cda-pro-selecionar"));
  assert.equal(textoDe(um(".cdk-lote__quantos")), "Nenhum selecionado");
  assert.ok(!um(".cda-pro-barra"), "a barra do lote esconde a busca e os filtros");
  const nomes = ["Coca-Cola Zero 2 litros", "Coca-Cola 2 litros", "Kuat 2 litros"];
  for (const nome of nomes) await click(um(".cda-pro-marcar input", linhaDe(nome)));
  assert.equal(textoDe(um(".cdk-lote__quantos")), "3 selecionados");
  assert.equal(textoDe(um(".cdk-lote__impacto")), "3 produtos - Bar");
  await click(botaoComTexto(".cda-pro-lote .ds-btn", "Mudar preco"));
  const campo = um(".cda-pro-regua__valor input");
  assert.equal(campo.value, "", "a regua nunca comeca com 10");
  assert.ok(um(".cda-pro-cabeca__novo").className.includes("ds-btn-secondary"), "Novo produto recua para tonal");
  assert.ok(um(".cda-pro-regua__aplicar").className.includes("ds-btn-primary"), "Aplicar e o dourado");
  await input(campo, "10");
  // A previa no lugar do campo: "de R$ 15,00" em cima e o preco novo na letra do campo; o leitor ouve a frase inteira.
  const previaDoKuat = um(".cda-pro-previa", linhaDe("Kuat 2 litros"));
  assert.equal(textoDe(um(".cda-pro-previa__de", previaDoKuat)), "de R$ 15,00");
  assert.equal(textoDe(um(".cda-pro-previa__para", previaDoKuat)), "R$ 16,50");
  assert.equal(textoDe(um(".ros-sr-only", previaDoKuat)), "Previa: de R$ 15,00 para R$ 16,50");
  assert.equal(
    textoDe(um(".cda-pro-regua__impacto")),
    "3 precos vao mudar: de R$ 15,00 a R$ 18,00 para R$ 16,50 a R$ 19,80. Precos proprios do iFood nao mudam.",
  );
  const previa = casa.chamadas.previas.filter(Boolean).at(-1);
  assert.equal(previa.origem, "lote");
  assert.deepEqual([...previa.precos.values()].sort(), [1650, 1980, 1980]);
  // A casa desenha de novo com um `data` novo (como o gancho da casa faz a cada desenho): a previa nao volta
  // a casa se os precos sao os mesmos (o laco que travava a tela).
  const previasAntes = casa.chamadas.previas.length;
  casa.data = { ...casa.data };
  await montagem.render();
  casa.data = { ...casa.data };
  await montagem.render();
  assert.equal(casa.chamadas.previas.length, previasAntes, "a previa so vai a casa quando os precos mudam");
  assert.equal(textoDe(um(".cda-pro-regua__aplicar")), "Aplicar nos 3");
  // O Kuat falha: outra pessoa mudou agora.
  const kuat = linhaDe("Kuat 2 litros").getAttribute("data-produto");
  casa.falhaNoLote = { id: kuat, motivo: "O produto mudou enquanto a alteracao era aplicada." };
  await click(um(".cda-pro-regua__aplicar"));
  await flush();
  const [acao, itens] = casa.chamadas.runMany.at(-1);
  assert.equal(acao, "price");
  assert.deepEqual(itens.map(([, valor]) => valor).sort(), [1650, 1980, 1980]);
  assert.ok(!um(".cda-pro-regua"), "a regua fecha depois de aplicar");
  const resultado = textoDe(um(".cda-pro-lote__resultado"));
  assert.ok(resultado.startsWith("2 de 3 feitos. Kuat 2 litros: alguem mudou agora; confira."), resultado);
  assert.ok(resultado.includes("Os que nao mudaram continuam marcados."), resultado);
  assert.ok(resultado.includes("Desfazer"), "o Desfazer do lote mora no lugar");
  assert.equal(textoDe(um(".cdk-lote__quantos")), "1 selecionado");
  assert.deepEqual(
    nomes.map((nome) => um(".cda-pro-marcar input", linhaDe(nome)).checked),
    [false, false, true],
    "so o que nao mudou continua marcado",
  );
  // Limpar selecao sai do modo e a barra volta.
  await click(um(".cdk-lote__limpar"));
  assert.ok(um(".cda-pro-barra"), "a barra volta");
  assert.equal(casa.chamadas.previas.at(-1), null, "a previa sai do celular");
});

test("o lote vai ao iFood: o resultado ganha Ver se chegou com a conexao; Tirar do cardapio pergunta antes", async (t2) => {
  await montar(t2, {
    conexoes: [{ publicId: "con-cas", provedor: "ifood", loja: null, nome: "iFood", papel: "publica" }],
    lojaDaLente: { id: null, nome: "Caserita", todas: false, cor: null },
  });
  casa.data = { ...casa.data, lens: { ...casa.data.lens, enabled: false } };
  await input(um(".cda-pro-barra__busca input"), "kuat");
  await click(um(".cda-pro-selecionar"));
  await click(um(".cda-pro-marcar input", linhaDe("Kuat 2 litros")));
  await click(botaoComTexto(".cda-pro-lote .ds-btn", "Mudar preco"));
  await click(botaoComTexto(".cda-pro-regua [role=radio]", "Mesmo preco"));
  await input(um(".cda-pro-regua__valor input"), "16,90");
  await click(um(".cda-pro-regua__aplicar"));
  await flush();
  const ir = um(".cda-pro-lote__resultado .cdk-go");
  assert.ok(ir, "o resultado tem o Ver se chegou");
  assert.equal(dobrar(ir.textContent), "Ver se chegou " + String.fromCharCode(0x203a));
  assert.ok(!um(".cda-pro-lote__resultado a"), "fica no Cardapio: nenhum link para fora");
  assert.ok(textoDe(um(".cda-pro-lote__resultado")).startsWith("Mudou 1 preco."));
  // Leva a pagina da conexao no resultado da publicacao (fecha o produto; nada le o iFood).
  await click(ir);
  assert.deepEqual(casa.chamadas.idas.at(-1), { area: "canais", pagina: "conexao", conexao: "con-cas", produto: null });
  assert.deepEqual(casa.chamadas.chegadas.at(-1), { foco: "canais.resultado:con-cas" });
  // Tirar do cardapio usa a confirmacao da casa, com o foco em Manter.
  await click(um(".cda-pro-marcar input", linhaDe("Kuat 2 litros")));
  await click(botaoComTexto(".cda-pro-lote .ds-btn", "Tirar do cardapio"));
  const dialogo = um("[role=dialog]");
  assert.ok(dialogo, "a confirmacao abriu");
  assert.ok(textoDe(dialogo).includes("Tirar 1 produto do cardapio?"), textoDe(dialogo));
  await click(botaoComTexto("[role=dialog] .ds-btn", "Sim, tirar o produto"));
  assert.deepEqual(casa.chamadas.runServer.at(-1)[0], "deactivate");
});

test("Fora do cardapio: a linha troca o preco e a chave por Por de volta, que responde no palco", async (t2) => {
  const montagem = await montar(t2);
  casa.lugar = { ...casa.lugar, filtro: "fora" };
  await montagem.render();
  assert.deepEqual(tudo(".cda-pro-nome__abrir").map((botao) => botao.getAttribute("aria-label")), ["Pizza de Ontem", "Suco de Caixinha"]);
  const linha = linhaDe("Pizza de Ontem");
  assert.equal(textoDe(um(".cda-pro-fora", linha)), "Fora do cardapio");
  assert.ok(!um(".cda-pro-campo", linha), "fora do cardapio nao tem o campo de preco");
  assert.ok(!um(".cda-pro-chave", linha), "nem a chave de venda");
  await click(botaoComTexto(".ds-btn", "Por de volta", linha));
  assert.deepEqual(casa.chamadas.restaurar, ["fora1"]);
  assert.equal(textoDe(um(".cda-pro-aviso")), "Voltou ao cardapio, pausado. Ligue a venda quando estiver pronto.");
});

test("a linha de criacao: nome curto e preco zero recusados aqui; Enter cria, sem preco pausado, e a linha continua aberta", async (t2) => {
  await montar(t2);
  await click(um(".cda-pro-cabeca__novo"));
  const nome = um(".cda-pro-criar__nome input");
  const preco = um(".cda-pro-criar__preco input");
  assert.equal(dobrar(nome.getAttribute("placeholder")), "Ex.: Batata Rustica");
  assert.equal(textoDe(um(".cda-pro-criar__categoria")), "em Pizzas Tradicionais " + String.fromCharCode(0x25be));
  assert.ok(um(".cda-pro-criar").closest(".cdk-folha"), "a linha mora no topo da categoria");
  await input(nome, "B");
  await teclar(nome, "Enter");
  assert.equal(textoDe(um(".cda-pro-criar__retorno")), "O nome precisa de pelo menos 2 letras.");
  await input(nome, "Batata Rustica");
  await input(preco, "0");
  await teclar(preco, "Enter");
  assert.equal(textoDe(um(".cda-pro-criar__retorno")), "Preco zero nao vale aqui. Para parar de vender, desligue a chave.");
  assert.equal(casa.chamadas.criar.length, 0, "nada foi ao servidor");
  await input(preco, "");
  await teclar(nome, "Enter");
  await flush();
  assert.deepEqual(casa.chamadas.criar.at(-1), ["casc0", "Batata Rustica", 0]);
  assert.equal(textoDe(um(".cda-pro-criar__retorno")), "Criou Batata Rustica. Esta em pausa: falta o preco.");
  assert.equal(um(".cda-pro-criar__nome input").value, "", "pronta para o proximo");
  await input(um(".cda-pro-criar__nome input"), "Batata Frita");
  await input(um(".cda-pro-criar__preco input"), "24,90");
  await teclar(um(".cda-pro-criar__nome input"), "Enter");
  await flush();
  assert.deepEqual(casa.chamadas.criar.at(-1), ["casc0", "Batata Frita", 2490]);
  assert.equal(textoDe(um(".cda-pro-criar__retorno")), "Criou Batata Frita. Escreva o proximo ou feche.");
  assert.ok(um(".cda-pro-criar"), "a linha continua aberta");
  // "Criar como sabor" leva o nome a Sabores e nao deixa rascunho: o proximo "Novo produto" nasce limpo.
  await input(um(".cda-pro-criar__nome input"), "Frango Especial");
  await input(um(".cda-pro-criar__preco input"), "39,90");
  assert.equal(casa.campos.lerRascunho("produtos.criar.nome"), "Frango Especial");
  const comoSabor = botaoComTexto(".cda-pro-criar__sabor .cdk-go", "Criar como sabor");
  assert.ok(comoSabor, "Pizzas Tradicionais tem pizza meio a meio: a linha oferece Criar como sabor");
  await click(comoSabor);
  assert.equal(casa.chamadas.idas.at(-1).area, "sabores");
  assert.equal(casa.chamadas.chegadas.at(-1).termo, "Frango Especial", "o nome vai junto");
  assert.equal(casa.campos.lerRascunho("produtos.criar.nome"), undefined, "o rascunho do nome sai");
  assert.equal(casa.campos.lerRascunho("produtos.criar.preco"), undefined, "e o do preco");
  await click(um(".cda-pro-criar__fechar"));
  assert.ok(!um(".cda-pro-criar"), "Fechar fecha a linha");
});

test("so leitura: Ver, o preco em texto, sem Selecionar, Novo produto nem Trazer cardapio, e a nota do perfil", async (t2) => {
  await montar(t2, { pode: { ver: true, editar: false, verEstoque: false, editarEstoque: false, marcas: false, verConfig: false, editarConfig: false, canais: false } });
  await input(um(".cda-pro-barra__busca input"), "kuat");
  const linha = linhaDe("Kuat 2 litros");
  assert.equal(textoDe(um(".cda-pro-editar", linha)), "Ver " + String.fromCharCode(0x203a));
  assert.equal(um(".cda-pro-editar", linha).getAttribute("aria-label"), "Ver Kuat 2 litros");
  assert.equal(textoDe(um(".cda-pro-preco-leitura", linha)), "R$ 15,00");
  assert.ok(!um(".cda-pro-campo", linha), "sem o campo de preco");
  assert.ok(!um(".cda-pro-chave input", linha), "sem a chave");
  assert.ok(!um(".cda-pro-trocar", linha), "sem Trocar foto");
  assert.ok(!um(".cda-pro-selecionar"), "sem Selecionar");
  assert.ok(!um(".cda-pro-cabeca__novo"), "sem Novo produto");
  assert.ok(!um(".cda-pro-trazer"), "sem Trazer cardapio");
  assert.equal(textoDe(um("[data-inv='R6']")), "So leitura: seu perfil nao muda o cardapio.");
});

test("os vazios: sem produto nenhum, e a busca que nao acha nada (com as aspas do conceito)", async (t2) => {
  const montagem = await montar(t2);
  await input(um(".cda-pro-barra__busca input"), "kuatt");
  assert.equal(textoDe(um(".cda-pro-nada__texto")), `Nada com ${ASPA_ABRE}kuatt${ASPA_FECHA}. Confira a escrita ou busque pelo codigo.`);
  await input(um(".cda-pro-barra__busca input"), "");
  casa.data = { ...casa.data, products: [], allProducts: [] };
  await montagem.render();
  const vazio = um(".cda-pro-nada");
  assert.ok(vazio, "o vazio de verdade");
  assert.equal(textoDe(um(".ds-empty-title", vazio)), "Nenhum produto ainda.");
  assert.equal(textoDe(um(".ds-empty-desc", vazio)), "Crie o primeiro ou traga o cardapio de uma planilha ou foto.");
  assert.deepEqual(tudo(".ds-empty-actions .ds-btn", vazio).map((botao) => textoDe(botao)), ["Novo produto", "Trazer cardapio"]);
  const trazerNoVazio = um(".ds-empty-actions .cda-pro-trazer", vazio);
  assert.ok(trazerNoVazio, "Trazer cardapio no vazio: o importador do palco");
  assert.ok(trazerNoVazio.getAttribute("data-inv").includes("A12"), "a porta do vazio");
  await click(trazerNoVazio);
  assert.deepEqual(casa.chamadas.idas.at(-1), { pagina: "trazer" }, "abre a pagina do importador");
  // Um dourado so: o do vazio. O cabecalho fica so com o nome e a pergunta.
  assert.equal(tudo(".ds-btn-primary").length, 1, "um fundo dourado por vista");
  assert.ok(um(".ds-btn-primary", vazio), "e ele mora no vazio");
  assert.ok(!um(".cda-pro-cabeca__novo"), "sem o lider do cabecalho");
  assert.ok(!um(".cda-pro-cabeca__sobe") && !um(".cda-pro-cabeca-baixa"), "sem Lista | Fotos e Trazer repetidos");
  // Abrir a criacao pelo vazio: a tarefa local abre, e o vazio sai.
  await click(um(".ds-btn-primary", vazio));
  assert.ok(um(".cda-pro-criar"), "a linha de criacao abriu");
  assert.ok(!um(".cda-pro-nada"), "o vazio sai enquanto a linha esta aberta");
  assert.equal(tudo(".ds-btn-primary").length, 0, "nenhum dourado a mais");
  await click(um(".cda-pro-criar__fechar"));
  // A categoria vazia, na propria folha, com "Novo produto aqui".
  const sobremesas = um(".cda-pro-vazia");
  assert.ok(sobremesas, "a categoria vazia diz que esta vazia");
  assert.equal(textoDe(um(".cda-pro-vazia__texto", sobremesas)), "Nenhum produto em Pizzas Tradicionais.");
  assert.equal(textoDe(um(".cda-pro-vazia__criar", sobremesas)), "Novo produto aqui");
  await esperarUmPouco(0);
});

/* --------------------------- as recusas no lugar --------------------------- */

const ENTRADA_DO_LOTE = { id: 51, kind: "bulk", productId: "", productName: "", before: {}, after: {} };

test("o lote que falha diz o motivo DESTE lote (a linha do gancho), nunca a recusa velha que a casa guardava", async (t2) => {
  await montar(t2);
  await input(um(".cda-pro-barra__busca input"), "2 litros");
  await click(um(".cda-pro-selecionar"));
  for (const nome of ["Coca-Cola Zero 2 litros", "Coca-Cola 2 litros", "Kuat 2 litros"]) await click(um(".cda-pro-marcar input", linhaDe(nome)));
  const kuat = linhaDe("Kuat 2 litros").getAttribute("data-produto");
  // A recusa de um lote de antes ainda mora na casa; o servidor recusa de novo, por outro motivo, sem ninguem mexer no produto.
  casa.bulk.errorOf = (id) => (id === kuat ? "Recusa velha de outro lote." : null);
  casa.bulk.runMany = async (acao, lista) => {
    casa.chamadas.runMany.push([acao, lista.map((item) => item.id)]);
    casa.historico.entries = [{ ...ENTRADA_DO_LOTE, bulk: { action: acao, items: [] }, at: Date.now(), status: "open" }, ...casa.historico.entries];
    return { keepIds: [kuat], lines: [{ key: "cardapio.bulk.failed", params: { count: 1, names: "Kuat 2 litros", reason: "Sem rede" }, tone: "bad" }] };
  };
  await click(botaoComTexto(".cda-pro-lote .ds-btn", "Mudar preco"));
  await input(um(".cda-pro-regua__valor input"), "10");
  await click(um(".cda-pro-regua__aplicar"));
  await flush();
  const resultado = textoDe(um(".cda-pro-lote__resultado"));
  assert.ok(resultado.startsWith("2 de 3 feitos. Kuat 2 litros: Sem rede"), resultado);
  assert.ok(!resultado.includes("Recusa velha"), "o retrato de antes do lote nao entra na frase");
  assert.ok(!resultado.includes("alguem mudou"), "ninguem mexeu no Kuat: o motivo e o do servidor");
});

test("a venda recusada fala na propria linha, com Tentar de novo, e a pergunta de saida sabe tentar de novo", async (t2) => {
  const registros = new Map();
  let falhar = true;
  await montar(t2, {
    gravacao: {
      estado: "ok",
      hora: null,
      falhas: [],
      terminando: false,
      saida: null,
      registrarTentativa: (chave, tentar) => {
        registros.set(chave, tentar);
        return () => registros.delete(chave);
      },
    },
  });
  casa.actions.setAvailability = async (produto, ligado) => {
    casa.chamadas.venda.push([produto.id, ligado]);
    return !falhar;
  };
  casa.actions.errorOf = (_id, campo) => (falhar && campo === "availability" ? "Nao deu para salvar. Confira a internet." : null);
  await input(um(".cda-pro-barra__busca input"), "kuat");
  const id = linhaDe("Kuat 2 litros").getAttribute("data-produto");
  await click(um(".cda-pro-chave input", linhaDe("Kuat 2 litros")));
  await waitFor(() => um(".cda-pro-segunda--erro", linhaDe("Kuat 2 litros")), "a recusa da venda aparece na linha");
  const segunda = um(".cda-pro-segunda--erro", linhaDe("Kuat 2 litros"));
  assert.equal(segunda.getAttribute("role"), "alert");
  assert.ok(textoDe(segunda).startsWith("Nao deu para salvar. Confira a internet."), textoDe(segunda));
  assert.ok(registros.has(`produto:${id}:availability`), "a pergunta de saida tem o que tentar de novo");
  // A pergunta de saida tenta de novo pelo mesmo caminho da linha.
  falhar = false;
  await act(async () => {
    registros.get(`produto:${id}:availability`)();
  });
  await waitFor(() => !um(".cda-pro-segunda--erro", linhaDe("Kuat 2 litros")), "passou: a frase sai da linha");
  assert.deepEqual(casa.chamadas.venda, [
    [id, true],
    [id, true],
  ]);
  assert.ok(!registros.has(`produto:${id}:availability`), "e o registro sai junto");
});

test("o preco recusado pelo servidor ganha Tentar de novo na 2a linha; o formato errado, nao", async (t2) => {
  const registros = new Map();
  let falhar = true;
  await montar(t2, {
    gravacao: {
      estado: "ok",
      hora: null,
      falhas: [],
      terminando: false,
      saida: null,
      registrarTentativa: (chave, tentar) => {
        registros.set(chave, tentar);
        return () => registros.delete(chave);
      },
    },
  });
  casa.actions.setPrice = async (produto, centavos) => {
    casa.chamadas.preco.push([produto.id, centavos]);
    return !falhar;
  };
  casa.actions.errorOf = (_id, campo) => (falhar && campo === "price" ? "O servidor recusou o preco." : null);
  await input(um(".cda-pro-barra__busca input"), "kuat");
  const id = linhaDe("Kuat 2 litros").getAttribute("data-produto");
  const campo = um(".cda-pro-campo input", linhaDe("Kuat 2 litros"));
  // O formato errado e daqui: a frase, sem Tentar de novo (nada foi ao servidor).
  await input(campo, "abc");
  await act(async () => {
    campo.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }));
  });
  await flush();
  let segunda = um(".cda-pro-segunda--erro", linhaDe("Kuat 2 litros"));
  assert.ok(segunda, "o formato errado fala na linha");
  assert.ok(!um(".cdf-field__retry", segunda), "sem Tentar de novo: nada foi ao servidor");
  // O servidor recusa: a frase dele e o Tentar de novo, que manda de novo.
  await input(campo, "16,90");
  await act(async () => {
    campo.dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }));
  });
  await waitFor(() => textoDe(um(".cda-pro-segunda--erro", linhaDe("Kuat 2 litros"))).startsWith("O servidor recusou o preco."), "a frase do servidor");
  segunda = um(".cda-pro-segunda--erro", linhaDe("Kuat 2 litros"));
  const tentar = um(".cdf-field__retry", segunda);
  assert.ok(tentar, "com Tentar de novo");
  assert.equal(textoDe(tentar), "Tentar de novo");
  assert.ok(registros.has(`produto:${id}:price`), "a pergunta de saida tem o que tentar de novo");
  falhar = false;
  await click(tentar);
  await waitFor(() => !um(".cda-pro-segunda--erro", linhaDe("Kuat 2 litros")), "passou: a frase sai");
  assert.deepEqual(casa.chamadas.preco, [
    [id, 1690],
    [id, 1690],
  ]);
});

/* ------------------------ a serie e a volta do produto ------------------------ */

test("a serie do Proximo segue a lista de onde se veio: com busca, a lista inteira e o nome da busca; com uma pilula, o nome dela", async (t2) => {
  const montagem = await montar(t2);
  await input(um(".cda-pro-barra__busca input"), "2 litros");
  const naTela = tudo(".cda-pro-nome__abrir").map((botao) => botao.closest(".cdk-prow").getAttribute("data-produto"));
  assert.equal(naTela.length, 3);
  await click(um(".cda-pro-editar", linhaDe("Kuat 2 litros")));
  const [, tipo, serie] = casa.chamadas.aberturas.at(-1);
  assert.equal(tipo, "busca");
  assert.deepEqual([...serie.ids], naTela, "a lista inteira a vista, na ordem da tela");
  assert.equal(serie.nome, `com ${ASPA_ABRE}2 litros${ASPA_FECHA}`);
  // Sem busca, so a pilula "Pausados": a serie e a da pilula, com o nome dela.
  await input(um(".cda-pro-barra__busca input"), "");
  casa.lugar = { ...casa.lugar, filtro: "pausados" };
  await montagem.render();
  await click(um(".cda-pro-editar", linhaDe("Kuat 2 litros")));
  const [, tipoDaPilula, serieDaPilula] = casa.chamadas.aberturas.at(-1);
  assert.equal(tipoDaPilula, "filtro");
  assert.equal(serieDaPilula.nome, "pausado");
  assert.equal(serieDaPilula.ids.length, 3);
  // Sem filtro nem busca: a categoria da folha do Kuat, com o nome dela.
  casa.lugar = { ...casa.lugar, filtro: null };
  await montagem.render();
  const kuat = linhaDe("Kuat 2 litros");
  const folhaDoKuat = kuat.closest(".cdk-folha");
  await click(um(".cda-pro-editar", kuat));
  const [idAberto, tipoDaFolha, daFolha] = casa.chamadas.aberturas.at(-1);
  assert.equal(tipoDaFolha, "categoria");
  assert.deepEqual(
    [...daFolha.ids],
    tudo(".cdk-prow", folhaDoKuat).map((linha) => linha.getAttribute("data-produto")),
    "as linhas da folha do Kuat",
  );
  assert.ok(daFolha.ids.includes(idAberto));
  assert.equal(dobrar(daFolha.nome), textoDe(um(".cda-pro-folha__nome-larga", folhaDoKuat)), "o nome da categoria");
});

test("voltando do produto: a busca e o Filtrar e ordenar continuam, e a linha de onde se veio vira a atual (sem mudanca tambem)", async (t2) => {
  casa = novaCasa();
  const antes = await mount(PalcoProdutos);
  await input(um(".cda-pro-barra__busca input"), "kuat");
  await click(um(".cda-pro-filtrar"));
  await click(botaoComTexto("[role=radio]", "Sem foto"));
  assert.ok(botaoComTexto(".cda-pro-filtros__tirar", "Sem foto"), "o filtro ligado aparece na linha dos filtros");
  const id = linhaDe("Kuat 2 litros").getAttribute("data-produto");
  await click(um(".cda-pro-editar", linhaDe("Kuat 2 litros")));
  // O produto cobre o palco: o palco desmonta e volta depois, sem realce (nada mudou).
  await antes.unmount();
  casa.coluna.marca = null;
  const depois = await mount(PalcoProdutos);
  t2.after(() => depois.unmount());
  assert.equal(um(".cda-pro-barra__busca input").value, "kuat", "a busca volta como estava");
  assert.ok(botaoComTexto(".cda-pro-filtros__tirar", "Sem foto"), "e o filtro tambem");
  assert.deepEqual(casa.coluna.marca, { tipo: "produto", produto: id }, "a linha de onde se veio vira a atual");
  assert.equal(casa.campos.lerRascunho("produtos.aberto"), undefined, "o lugar guardado e esquecido depois da volta");
});

/* ------------------------------ o celular ------------------------------ */

/** Os que vendem na praca, contados aqui: no cardapio, sem ser servico, da praca e vendendo (a conta da cabeca da Producao). */
function vendemNaPraca(dados, pracaId) {
  return dados.products.filter(
    (produto) => produto.isActive && produto.type !== "SERVICE" && produto.kitchenStationId === pracaId && dados.views.get(produto.id)?.state?.state === "SELLING",
  ).length;
}

test("celular com Pracas: a chave da praca e a da casa e Pausar os N roda o lote e diz o resultado", async (t2) => {
  casa = novaCasa();
  casa.lugar = { ...casa.lugar, agrupar: "praca" };
  const montagem = await mount(CelularProdutos);
  t2.after(() => montagem.unmount());
  const chave = um(".cda-pro-praca__chave .cdk-sale--sozinha input");
  assert.ok(chave, "a chave da praca e a chave da casa, sozinha");
  assert.equal(dobrar(chave.getAttribute("aria-label")), "Ligar a praca Cozinha");
  assert.equal(textoDe(um(".cda-pro-praca__chave .cdk-sale__palavra")), "Ligada");
  const pausar = um(".cda-pro-praca__pausar");
  assert.ok(pausar, "Pausar os N aparece com quem saiba rodar o lote");
  await click(pausar);
  await flush();
  assert.equal(casa.chamadas.runServer.at(-1)[0], "pause");
  assert.ok(textoDe(um(".cda-pro-aviso")).startsWith("Pausou "), textoDe(um(".cda-pro-aviso")));
});

test("a chave da praca pergunta com a frase da Producao (a padrao passa o papel) e diz a recusa no lugar com Tentar de novo", async (t2) => {
  casa = novaCasa();
  casa.lugar = { ...casa.lugar, agrupar: "praca" };
  /* Um produto do cardapio sem praca propria: ele vai para a padrao (e e para la que vai depois de desligar a Cozinha). */
  const solto = casa.data.products.find((produto) => produto.isActive && produto.type !== "SERVICE");
  assert.ok(solto, "ha produto no cardapio para ficar sem praca");
  casa.data = { ...casa.data, products: casa.data.products.map((produto) => (produto === solto ? { ...produto, kitchenStationId: null } : produto)) };
  const tentativas = [];
  casa.gravacao = { ...casa.gravacao, registrarTentativa: (chave, tentar) => (tentativas.push([chave, tentar]), () => undefined) };
  let recusar = true;
  const pedidos = [];
  casa.catalog = {
    isPending: () => false,
    errorOf: (entidade, id, campo) => (recusar && entidade === "station" && id === "coz" && campo === "active" ? "Alguem mudou a praca agora." : null),
    patch: async (alvo, _antes, depois) => (pedidos.push([alvo.id, depois.isActive]), !recusar),
  };
  const montagem = await mount(CelularProdutos);
  t2.after(() => montagem.unmount());
  const chaveDa = (nome) => tudo(".cda-pro-praca__chave .cdk-sale--sozinha input").find((chave) => dobrar(chave.getAttribute("aria-label")).endsWith(nome));
  await click(chaveDa("Cozinha"));
  /* A frase EXATA da Producao com a conta da praca inteira (contada aqui, na mao): os dela param e o solto vai para o Bar. */
  const naCozinha = vendemNaPraca(casa.data, "coz");
  assert.ok(naCozinha > 0, "a Cozinha tem produto vendendo");
  const esperada = consequenciaDeDesligar(PRACAS[0], PRACAS, naCozinha, 1);
  const consequencia = textoDe(um(".cda-pro-praca__pergunta .cdk-ask__consequencia"));
  assert.equal(consequencia, dobrar(t(esperada.key, esperada.params)));
  assert.ok(consequencia.includes("Bar"), "a padrao passa o papel ao Bar");
  assert.ok(!consequencia.includes("tambem"), "os sem praca propria nao param: vao para a nova padrao");
  await click(botaoComTexto(".cda-pro-praca__pergunta .ds-btn", "Sim, desligar"));
  await flush();
  assert.deepEqual(pedidos, [["coz", false]]);
  /* A recusa mora ao lado da chave, com Tentar de novo, e a pergunta de saida sabe tentar pela chave da falha. */
  const erro = um(".cda-pro-praca__erro");
  assert.ok(erro && textoDe(erro).startsWith("Alguem mudou a praca agora."), textoDe(erro));
  assert.ok(tentativas.some(([chave]) => chave === "catalogo:station:coz:active"), "registrada pela chave da falha");
  recusar = false;
  await click(um(".cda-pro-praca__tentar", erro));
  await flush();
  assert.deepEqual(pedidos, [["coz", false], ["coz", false]], "o Tentar de novo manda o mesmo pedido");
  assert.ok(!um(".cda-pro-praca__erro"), "e a recusa sai");
});

test("a chave da ultima praca ligada diz que a loja inteira esgota (a frase da Producao)", async (t2) => {
  casa = novaCasa();
  casa.lugar = { ...casa.lugar, agrupar: "praca" };
  casa.data = { ...casa.data, stations: PRACAS.map((praca) => (praca.id === "bar" ? { ...praca, isActive: false } : praca)) };
  const montagem = await mount(CelularProdutos);
  t2.after(() => montagem.unmount());
  const cozinha = tudo(".cda-pro-praca__chave .cdk-sale--sozinha input").find((chave) => dobrar(chave.getAttribute("aria-label")).endsWith("Cozinha"));
  await click(cozinha);
  const pergunta = textoDe(um(".cda-pro-praca__pergunta"));
  assert.ok(pergunta.includes("E a ultima praca ligada: a loja publica fica toda esgotada"), pergunta);
});

/* ------------------- as costuras da etapa D (revisao D) ------------------- */

const chaveDaPraca = (nome) => tudo(".cda-pro-praca__chave .cdk-sale--sozinha input").find((chave) => dobrar(chave.getAttribute("aria-label")).endsWith(nome)) ?? null;

test("a pergunta da praca conta a praca inteira: com Pausados ou com a busca, a frase diz todos os que param (a da Producao)", async (t2) => {
  casa = novaCasa();
  casa.lugar = { ...casa.lugar, agrupar: "praca", filtro: "pausados" };
  const montagem = await mount(PalcoProdutos);
  t2.after(() => montagem.unmount());
  const noBar = vendemNaPraca(casa.data, "bar");
  assert.equal(noBar, 4, "o Bar vende 4 (as bebidas da Dom); a pilula so mostra os 3 pausados da Caserita");
  const folhaDoBar = () => chaveDaPraca("Bar")?.closest(".cdk-folha") ?? null;
  assert.ok(folhaDoBar(), "com Pausados, a folha do Bar aparece");
  const vistasComPausados = tudo(".cdk-prow", folhaDoBar());
  assert.equal(vistasComPausados.length, 3);
  assert.ok(vistasComPausados.every((linha) => linha.className.includes("cdk-prow--pausado")), "so os pausados a vista");
  const osQueParam = dobrar(t("cardapio.casa.producao.perguntas.normal", { count: noBar }));
  await click(chaveDaPraca("Bar"));
  assert.equal(textoDe(um(".cda-pro-praca__pergunta .cdk-ask__pergunta")), dobrar(t("cardapio.casa.produtos.praca.pergunta", { nome: "Bar" })));
  assert.equal(textoDe(um(".cda-pro-praca__pergunta .cdk-ask__consequencia")), osQueParam, "nunca 'Nenhum produto dela esta vendendo agora.'");
  await click(um(".cda-pro-praca__pergunta [data-manter]"));
  assert.ok(!um(".cda-pro-praca__pergunta"), "Manter ligada fecha a pergunta");
  /* A busca deixa so as duas Vedete (que vendem) a vista: a frase continua dizendo os 4. */
  casa.lugar = { ...casa.lugar, filtro: null };
  await montagem.render();
  await input(um(".cda-pro-barra__busca input"), "vedete");
  assert.equal(tudo(".cdk-prow", folhaDoBar()).length, 2, "a busca deixa as duas Vedete");
  await click(chaveDaPraca("Bar"));
  assert.equal(textoDe(um(".cda-pro-praca__pergunta .cdk-ask__consequencia")), osQueParam, "nunca 'Os 2 produtos dela'");
});

test("Ver se chegou do lote vai ao iFood da loja dos produtos do lote; com duas lojas, pergunta Qual iFood; sem iFood da loja, nada", async (t2) => {
  casa = novaCasa({
    conexoes: [
      { publicId: "ifood-caserita", provedor: "ifood", loja: null, nome: "iFood - Caserita", papel: "publica" },
      { publicId: "ifood-dom", provedor: "ifood", loja: "b-dom", nome: "iFood - Dom", papel: "publica" },
    ],
  });
  const porNome = (nome) => casa.data.products.find((produto) => produto.name === nome);
  const daDom = [porNome("Vedete Taubaina 2 L"), porNome("Coca-Cola Zero 2 L")];
  assert.ok(daDom.every(Boolean), "as bebidas da Dom estao no recorte");
  const lista = { fatos: new Map(casa.data.products.map((produto) => [produto.id, { produto }])) };
  const resultado = { acao: "pause", desde: 0, feitos: 2, total: 2, falhos: [], motivo: null, pulados: 0, alvo: null };
  const entradaDoLote = (produtos) => ({
    id: 77,
    kind: "bulk",
    productId: "",
    productName: "",
    before: {},
    after: {},
    at: Date.now(),
    status: "open",
    bulk: { action: "pause", items: produtos.map((produto) => ({ productId: produto.id, productName: produto.name, before: {}, after: {} })) },
  });
  casa.historico.entries = [entradaDoLote(daDom)];
  const montagem = await mount(ResultadoNaLinha, { resultado, lista });
  t2.after(() => montagem.unmount());
  const ver = um(".cda-pro-lote__canal .cdk-go");
  assert.ok(ver, "o lote foi ao iFood da Dom: Ver se chegou");
  assert.equal(ver.getAttribute("aria-haspopup"), null, "uma conexao so: vai direto");
  await click(ver);
  assert.deepEqual(casa.chamadas.idas.at(-1), { area: "canais", pagina: "conexao", conexao: "ifood-dom", produto: null }, "o lote da Dom nunca vai ao primeiro iFood da lente");

  /* Produtos de duas lojas: "Qual iFood?" com o nome de cada conexao. */
  casa.historico.entries = [entradaDoLote([...daDom, porNome("Kuat 2 litros")])];
  await montagem.render({ resultado, lista });
  const qual = um(".cda-pro-lote__canal .cdk-go");
  assert.equal(qual.getAttribute("aria-haspopup"), "menu");
  await click(qual);
  const itens = tudo("[role=menuitemradio]");
  assert.deepEqual(
    itens.map((item) => textoDe(item)),
    ["iFood - Caserita", "iFood - Dom"],
  );
  await click(itens[0]);
  assert.equal(casa.chamadas.idas.at(-1).conexao, "ifood-caserita");

  /* Nenhum iFood que publica vende a loja do lote: sem atalho. */
  casa.conexoes = [casa.conexoes[0]];
  casa.historico.entries = [entradaDoLote(daDom)];
  await montagem.render({ resultado, lista });
  assert.ok(!um(".cda-pro-lote__canal"), "o iFood da Caserita nao recebe as bebidas da Dom");
});

test("Ligar na linha liga a categoria ali mesmo (nunca leva a outro destino); a recusa fica na linha com Tentar de novo, pela chave da falha", async (t2) => {
  casa = novaCasa();
  const bebidas = casa.data.categories.find((categoria) => categoria.id === "casc3");
  bebidas.isActive = false;
  casa.data = montarDados(casa.data.products, casa.data.categories, casa.data.groupsById);
  casa.prontidao = prontidao({
    produtos: casa.data.products,
    categorias: casa.data.categories,
    pracas: PRACAS,
    gruposPorId: casa.data.groupsById,
    lente: { marca: null, nome: "Todas as marcas" },
    conexoes: [],
    temInsumos: false,
  });
  const registros = new Map();
  casa.gravacao = { ...casa.gravacao, registrarTentativa: (chave, tentar) => (registros.set(chave, tentar), () => registros.delete(chave)) };
  let recusar = true;
  const pedidos = [];
  casa.catalog = {
    isPending: () => false,
    errorOf: (entidade, id, campo) => (recusar && entidade === "category" && id === "casc3" && campo === "active" ? "Alguem mudou a categoria agora." : null),
    patch: async (alvo, _antes, depois, campo, rotulo) => (pedidos.push([alvo.entity, alvo.id, depois.isActive, campo, rotulo.key]), !recusar),
  };
  const montagem = await mount(PalcoProdutos);
  t2.after(() => montagem.unmount());
  await input(um(".cda-pro-barra__busca input"), "kuat");
  const ligar = botaoComTexto(".cdk-go", "Ligar", linhaDe("Kuat 2 litros"));
  assert.ok(ligar, "o nao vende pela categoria desligada tem o Ligar");
  await click(ligar);
  await flush();
  assert.deepEqual(pedidos, [["category", "casc3", true, "active", "cardapio.casa.produtos.historico.categoriaLigou"]], "liga ali mesmo pelo catalogo da casa (entra no historico)");
  assert.deepEqual(casa.chamadas.idas, [], "e nao leva a outro destino");
  const recusa = um(".cda-pro-recusado", linhaDe("Kuat 2 litros"));
  assert.ok(recusa && textoDe(recusa).startsWith("Alguem mudou a categoria agora."), textoDe(recusa));
  assert.equal(recusa.getAttribute("role"), "alert");
  assert.ok(registros.has("catalogo:category:casc3:active"), "a pergunta de saida tenta pela chave da falha");
  recusar = false;
  await click(um(".cda-pro-tentar", recusa));
  await flush();
  assert.equal(pedidos.length, 2, "o Tentar de novo manda o mesmo pedido");
  assert.ok(!um(".cda-pro-recusado", linhaDe("Kuat 2 litros")), "passou: a recusa sai da linha");
  assert.ok(!registros.has("catalogo:category:casc3:active"), "e o registro sai junto");
});

test("o gesto do produto aberto destrava depois de virar: Proximo, Proximo e o voltar seguem, cada um pela guarda e com jaPerguntou", async (t2) => {
  casa = novaCasa();
  const [primeiro, segundo, terceiro] = casa.data.products;
  const aberturas = [];
  const fechamentos = [];
  let andadas = 0;
  casa.lugar = { ...casa.lugar, pagina: "produto", produto: primeiro.id };
  casa.abrirProduto = (id, opcoes) => aberturas.push([id, opcoes?.jaPerguntou === true]);
  casa.fecharProduto = (opcoes) => fechamentos.push(opcoes?.jaPerguntou === true);
  casa.gravacao = {
    ...casa.gravacao,
    andar: (seguir) => {
      andadas += 1;
      seguir();
    },
  };
  viradas.feitas.length = 0;
  viradas.segurar = null;
  const sonda = { atual: null };
  function Sonda() {
    const pagina = React.useRef(null);
    sonda.atual = produtoAberto.useNavegacaoDoProduto(primeiro, pagina);
    return null;
  }
  const montagem = await mount(Sonda);
  t2.after(() => montagem.unmount());
  await act(async () => sonda.atual.irPara(segundo.id, null));
  await flush();
  await act(async () => sonda.atual.irPara(terceiro.id, null));
  await flush();
  await act(async () => sonda.atual.fechar());
  await flush();
  assert.deepEqual(aberturas, [[segundo.id, true], [terceiro.id, true]], "a mesma montagem segue: o segundo Proximo nao morre calado");
  assert.deepEqual(fechamentos, [true], "e o voltar tambem");
  assert.equal(andadas, 3, "cada gesto passou pela guarda da casa antes de virar");
  assert.deepEqual(viradas.feitas, ["proximo", "proximo", "fechar"]);

  /* Quem ja perguntou (a copia, que pergunta antes de criar) vira sem passar pela guarda de novo. */
  await act(async () => sonda.atual.irPara(primeiro.id, null, { jaPerguntou: true }));
  await flush();
  assert.equal(andadas, 3);
  assert.deepEqual(aberturas.at(-1), [primeiro.id, true]);

  /* Enquanto a pagina vira, o toque seguinte nao faz nada; quando ela termina, o gesto destrava. */
  let soltar;
  viradas.segurar = new Promise((fim) => (soltar = fim));
  await act(async () => sonda.atual.irPara(segundo.id, null));
  await act(async () => sonda.atual.irPara(terceiro.id, null));
  await act(async () => sonda.atual.fechar());
  assert.equal(aberturas.length, 3, "nada abre antes de a pagina terminar de virar");
  viradas.segurar = null;
  await act(async () => soltar());
  await flush();
  assert.deepEqual(aberturas.at(-1), [segundo.id, true], "so o primeiro toque valeu");
  assert.equal(fechamentos.length, 1);
  await act(async () => sonda.atual.fechar());
  await flush();
  assert.equal(fechamentos.length, 2, "destravou: o voltar seguinte segue");
});

test("Fazer uma copia pergunta ANTES de criar, e a pergunta mora no rodape: Continuar editando nao cria nada; Descartar cria e abre a copia sem perguntar de novo", async (t2) => {
  casa = novaCasa();
  const kuat = casa.data.products.find((produto) => produto.name === "Kuat 2 litros");
  const pedidos = [];
  casa.pagina = {
    isBusy: () => false,
    duplicate: async (original) => (pedidos.push([original.id, original.isAvailable]), { ok: true, value: { productId: "copia1", complete: true } }),
  };
  /* A casa com a ficha em rascunho: a guarda guarda a ida e abre a pergunta (o seguir roda no Descartar). */
  let pendente = null;
  let lugares = 0;
  casa.gravacao = {
    ...casa.gravacao,
    saidaNoLugar: null,
    andar: (seguir) => {
      pendente = seguir;
    },
    receberSaida: () => {
      lugares += 1;
      return () => {
        lugares -= 1;
      };
    },
  };
  const idas = [];
  const props = { produto: kuat, serie: { ids: [kuat.id], tipo: "categoria" }, estreito: false, aoIrPara: (id, qual, opcoes) => idas.push([id, qual, opcoes?.jaPerguntou === true]) };
  const montagem = await mount(RodapeDoProduto, props);
  let desmontado = false;
  t2.after(() => (desmontado ? undefined : montagem.unmount()));
  assert.equal(lugares, 1, "o rodape inteiro diz a casa que desenha a pergunta por rascunho");
  await click(botaoComTexto(".ds-btn", "Fazer uma copia", montagem.element));
  await flush();
  assert.deepEqual(pedidos, [], "a pergunta vem antes: nenhuma copia nasce no servidor");
  assert.equal(typeof pendente, "function", "a ida esperou pela guarda");
  /* A casa manda a pergunta para ca: ela toma o rodape, com o foco em Continuar editando. */
  let ficou = 0;
  casa.gravacao = {
    ...casa.gravacao,
    saidaNoLugar: {
      motivo: "rascunho",
      fora: false,
      falhas: [],
      nomes: [],
      rascunhos: [{ key: "cardapio.casa.custo.ficha.rascunho" }],
      tentarDeNovo: () => undefined,
      sair: () => pendente(),
      ficar: () => (ficou += 1),
    },
  };
  await montagem.render(props);
  const pergunta = um(".cdk-foot--pergunta", montagem.element);
  assert.ok(pergunta, "a pergunta toma o rodape (GUIA 5.2)");
  assert.equal(textoDe(um(".cdk-ask__pergunta", pergunta)), "Descartar as alteracoes que nao foram salvas?");
  assert.equal(textoDe(um("[data-manter]", pergunta)), "Continuar editando");
  assert.ok(document.activeElement === um("[data-manter]", pergunta), "o foco nasce em Continuar editando");
  assert.ok(!botaoComTexto(".ds-btn", "Fazer uma copia", montagem.element), "os botoes do rodape saem enquanto ela esta aberta");
  await click(um("[data-manter]", pergunta));
  assert.equal(ficou, 1);
  assert.deepEqual(pedidos, [], "Continuar editando: nada nasce");
  await click(botaoComTexto(".ds-btn", "Descartar", pergunta));
  await flush();
  assert.deepEqual(pedidos, [[kuat.id, false]], "Descartar: a copia nasce, pedida pausada");
  assert.deepEqual(idas, [["copia1", null, true]], "e abre sem perguntar de novo (jaPerguntou)");
  /* Sem rascunho (a guarda segue na hora), a copia nasce no toque. */
  casa.gravacao = { ...casa.gravacao, saidaNoLugar: null, andar: (seguir) => seguir() };
  await montagem.render(props);
  await click(botaoComTexto(".ds-btn", "Fazer uma copia", montagem.element));
  await flush();
  assert.equal(pedidos.length, 2);
  desmontado = true;
  await montagem.unmount();
  assert.equal(lugares, 0, "ao sair da tela o rodape tira o registro");
});

test("Partes deste produto: o valor de cada bloco na ordem; o preco do canal que chega muda so Canais; nao salvo pelo rascunho DESTE produto", async (t2) => {
  casa = novaCasa({ conexoes: [{ publicId: "ifood-caserita", provedor: "ifood", loja: null, nome: "iFood", papel: "publica" }] });
  const kuat = casa.data.products.find((produto) => produto.name === "Kuat 2 litros");
  const outro = casa.data.products.find((produto) => produto.name === "Coca-Cola 2 litros");
  let registrados = new Map();
  const ouvintes = new Set();
  casa.rascunhos = {
    registrar: () => () => undefined,
    assinar: (ouvir) => (ouvintes.add(ouvir), () => ouvintes.delete(ouvir)),
    ler: () => registrados,
  };
  const registrar = (id) =>
    act(async () => {
      registrados = new Map(registrados).set(id, { key: "cardapio.casa.custo.ficha.rascunho" });
      for (const ouvir of [...ouvintes]) ouvir();
    });
  const sonda = { atual: null };
  function Sonda() {
    sonda.atual = produtoAberto.usePartesDoProduto(kuat);
    return null;
  }
  const montagem = await mount(Sonda);
  t2.after(() => montagem.unmount());
  const ORDEM = ["nome", "complementos", "preparo", "canais", "custo"];
  const esperado = (bloco) => {
    const valor = CONTAS_DAS_PARTES[bloco](kuat, casa);
    return valor ? t(valor.key, valor.params) : null;
  };
  assert.deepEqual(
    sonda.atual.map((parte) => [parte.id, parte.nome, parte.valor]),
    ORDEM.map((bloco) => [bloco, t(`cardapio.casa.produto.parte.${bloco}`), esperado(bloco)]),
    "cada parte com o valor da conta do proprio bloco",
  );
  assert.equal(new Set(sonda.atual.map((parte) => parte.valor)).size, ORDEM.length, "valores distintos: trocar duas contas nao passaria calado");
  assert.equal(sonda.atual[3].valor, "iFood", "o preco do iFood ainda nao foi lido");
  const antes = sonda.atual.map((parte) => parte.valor);
  await act(async () => valorDosCanais.lembrarPrecosDoCanal("ifood-caserita", [{ productId: kuat.id, channelPriceCents: 6990 }]));
  const depois = sonda.atual.map((parte) => parte.valor);
  assert.equal(dobrar(depois[3]), "iFood R$ 69,90", "o preco que chegou redesenha a lista na hora");
  assert.deepEqual(
    depois.filter((_valor, indice) => indice !== 3),
    antes.filter((_valor, indice) => indice !== 3),
    "so a parte Canais mudou",
  );

  /* "nao salvo" pelo rascunho DESTE produto, nunca pelo selo da casa inteira. */
  const estados = () => Object.fromEntries(sonda.atual.map((parte) => [parte.id, parte.estado]));
  casa.gravacao = { ...casa.gravacao, estado: "warn" };
  await registrar(`custo:ficha:${outro.id}`);
  assert.equal(estados().custo, "normal", "a ficha de outro produto em rascunho nao acende o Custo deste");
  await registrar(`canal:ifood-caserita:${kuat.id}:price`);
  assert.deepEqual([estados().canais, estados().custo], ["rascunho", "normal"], "o preco do canal recusado acende Canais, nunca Custo");
  casa.gravacao = { ...casa.gravacao, estado: "bad", falhas: ["produto:x:price"] };
  await registrar(`custo:ficha:${kuat.id}`);
  assert.equal(estados().custo, "rascunho", "com outra falha a vista (selo bad), a ficha deste produto continua dizendo nao salvo");
  assert.deepEqual(
    [...produtoAberto.partesNaoSalvas(kuat.id, [`custo:fiscal:${kuat.id}`, `custo:copia:x`, `fora:canal:c:${kuat.id}:price`])],
    ["custo"],
    "o codigo fiscal deste produto e do Custo; o de outro produto e a chave estranha nao",
  );
  assert.deepEqual([...produtoAberto.partesNaoSalvas(kuat.id, [`canal:ifood-dom:${kuat.id}:price`])], ["canais"], "a falha de preco do canal registrada pela casa tambem");
});

test("sem product.manage, a folha diz Ver a ordem e Ver categoria e leva as mesmas paginas (que abrem em leitura); quem edita le Mudar a ordem e Editar categoria", async (t2) => {
  const montagem = await montar(t2, { pode: { ver: true, editar: false, verEstoque: false, editarEstoque: false, marcas: false, verConfig: false, editarConfig: false, canais: false } });
  const folhas = tudo(".cda-pro-lista .cdk-folha[data-categoria]");
  assert.equal(folhas.length, 14);
  assert.equal(tudo(".cda-pro-lista .cda-pro-folha__ordem").length, folhas.length, "toda folha de categoria leva a ordem, tambem para quem so ve");
  assert.equal(tudo(".cda-pro-lista .cda-pro-folha__editar").length, folhas.length, "e toda folha leva a categoria");
  const primeira = folhas[0];
  const categoria = primeira.getAttribute("data-categoria");
  const ver = um(".cda-pro-folha__ordem", primeira);
  assert.equal(textoDe(ver), "Ver a ordem " + String.fromCharCode(0x203a));
  assert.equal(textoDe(ver), dobrar(t("cardapio.casa.produtos.folha.verOrdem")));
  assert.ok(!botaoComTexto(".ds-btn", "Mudar a ordem"), "ninguem oferece mudar a ordem a quem so ve");
  await click(ver);
  assert.deepEqual(casa.chamadas.idas.at(-1), { pagina: "ordem", categoria }, "a mesma pagina da ordem, da categoria da folha");
  assert.deepEqual(casa.chamadas.chegadas.at(-1), { veioDe: "produtos" }, "e a volta e para Produtos");
  /* Na mesma cabeca, "Editar categoria" tambem vira "Ver" (conceito 4.11, "Editar" vira "Ver" em toda a tela). */
  const verCategoria = um(".cda-pro-folha__editar", um(`.cda-pro-lista .cdk-folha[data-categoria="${categoria}"]`));
  assert.equal(textoDe(verCategoria), "Ver categoria " + String.fromCharCode(0x203a));
  assert.equal(textoDe(verCategoria), dobrar(t("cardapio.casa.produtos.folha.verCategoria")));
  assert.ok(!botaoComTexto(".ds-btn", "Editar categoria"), "ninguem oferece editar a categoria a quem so ve");
  await click(verCategoria);
  assert.deepEqual(casa.chamadas.idas.at(-1), { area: "categorias", categoria }, "a mesma categoria em Categorias (que abre em leitura)");
  assert.deepEqual(casa.chamadas.chegadas.at(-1), { veioDe: "produtos" }, "e a volta e para Produtos");
  casa.pode = { ...casa.pode, editar: true };
  await montagem.render();
  const cabeca = um(".cda-pro-lista .cdk-folha[data-categoria]");
  assert.equal(textoDe(um(".cda-pro-folha__ordem", cabeca)), "Mudar a ordem " + String.fromCharCode(0x203a), "quem edita muda a ordem");
  assert.equal(textoDe(um(".cda-pro-folha__editar", cabeca)), "Editar categoria " + String.fromCharCode(0x203a), "e edita a categoria");
});

/*
 * O cartao "Nomes que nao cabem" de Canais, o de verdade (`QuadroDosCanais`,
 * o mesmo do palco e do celular de Canais), na mesma casa: a regra do limite e
 * uma so (`limiteDaLente`, coluna/ficha.ts), entao comparar so a conta pura
 * seria comparar a funcao com ela mesma. Montado, o cartao prova o que a tela
 * de Canais promete: o numero, o "Ver os N", os nomes que ele mostra e para
 * onde leva, sobre o universo dele (`produtosDaLente`, coluna/ficha.ts, a mesma conta da lista). As leituras do
 * servidor ficam de fora (o cartao dos nomes nao le nada).
 */
const DO_CARTAO = {
  "../../casa-contexto": contextoFalso,
  "react-i18next": i18nFalso,
  "../../../../../ui/formatters": formatadores,
  "../../../../../auth/use-auth": { useAuth: () => ({ token: "tk" }) },
  "../../../../../lib/api": { api: {} },
  "@tanstack/react-query": {
    useQuery: () => ({ data: undefined, isError: false }),
    useQueries: ({ queries, combine }) => {
      const lidas = queries.map(() => ({ data: undefined, isError: false }));
      return combine ? combine(lidas) : lidas;
    },
  },
  "./use-sem-confirmacao": { chaveDasPendencias: (conexao, pagina) => ["cardapio-canais", "sem-confirmacao", conexao, pagina] },
  "./use-preco-no-canal": { chaveDosPrecos: (conexao) => ["channel-prices", conexao] },
};

test("Nome longo para canal e a regra do cartao de Canais: a 99Food desconectada ou de outra loja nao corta; a conta e por letra, sem as pontas", async (t2) => {
  const { QuadroDosCanais } = loadComponent("features/cardapio/casa/areas/canais/CartoesDosCanais.tsx", DO_CARTAO);
  const noventa = (publicId, loja, papel) => ({ publicId, provedor: "99food", loja, nome: publicId, papel, comissaoBps: null, taxaPagamentoBps: null, ultimaConversa: null });
  const ifood = (publicId, loja, papel) => ({ ...noventa(publicId, loja, papel), provedor: "ifood" });
  casa = novaCasa({ conexoes: [noventa("99-cas", null, "desconectada")] });
  casa.lugar = { ...casa.lugar, filtro: "nome-longo" };
  const [sessenta, cento, pontas] = casa.data.products.filter((produto) => produto.isActive).slice(0, 3);
  sessenta.name = "Pizza " + "a".repeat(54);
  cento.name = "B".repeat(101);
  /* 49 letras e um desenho (duas unidades de texto) entre espacos: 55 unidades, 50 letras. */
  pontas.name = "  " + "C".repeat(49) + String.fromCodePoint(0x1f355) + "  ";
  assert.deepEqual([sessenta.name.length, cento.name.length, pontas.name.length], [60, 101, 55]);
  const montagem = await mount(PalcoProdutos);
  t2.after(() => montagem.unmount());
  /* As conexoes que a tela de Canais mostra na lente (`useConexoesDaLente`). */
  const propsDoQuadro = () => ({ visiveis: contasDeCanais.conexoesDaLente(casa.conexoes, casa.lojaDaLente, casa.data.lens.enabled), aoEscolher: () => undefined });
  const quadro = await mount(QuadroDosCanais, propsDoQuadro());
  t2.after(() => quadro.unmount());
  /* O toque no quadro guarda o controle tocado (`instanceof Element`): o harness nao poe o Element no global. */
  const tinhaElement = Object.hasOwn(globalThis, "Element");
  if (!tinhaElement) globalThis.Element = window.Element;
  t2.after(() => {
    if (!tinhaElement) delete globalThis.Element;
  });
  const renderizar = async () => {
    await montagem.render();
    await quadro.render(propsDoQuadro());
  };
  const naLista = () => tudo(".cda-pro-lista .cdk-prow").map((linha) => linha.getAttribute("data-produto")).sort();
  const nomeDe = (id) => dobrar(casa.data.products.find((produto) => produto.id === id)?.name ?? "");
  const conferir = (lista, mostra, esconde, porque) => {
    for (const produto of mostra) assert.ok(lista.includes(produto.id), `${porque}: ${produto.id} aparece`);
    for (const produto of esconde) assert.ok(!lista.includes(produto.id), `${porque}: ${produto.id} nao aparece`);
  };
  /* O cartao de verdade diz o mesmo que a lista: o numero com o limite certo, o "Ver os N" e os nomes que mostra (ate 2, inteiros: o que fica e o que o canal perde). */
  const conferirOCartao = (limite, porque) => {
    const lista = naLista();
    const cartao = tudo("article.cdk-card", quadro.element).find((item) => textoDe(um(".cdk-card__open", item)) === dobrar(t("cardapio.casa.canais.regra.nomes.titulo")));
    assert.ok(cartao, `${porque}: o cartao dos nomes esta no quadro de Canais`);
    const frase = limite === 50 ? "cardapio.casa.canais.regra.nomes.passam99" : "cardapio.casa.canais.regra.nomes.passamIfood";
    assert.equal(textoDe(um(".cdk-card__val", cartao)), dobrar(t(frase, { count: lista.length })), `${porque}: o cartao conta os ${lista.length} da lista, no limite de ${limite}`);
    assert.equal(textoDe(um(".cdk-card__go", cartao)), dobrar(t("cardapio.casa.canais.regra.verCartao", { count: lista.length })), `${porque}: o Ver os N promete os ${lista.length} da lista`);
    const nomesDoCartao = tudo(".cda-can-nomes__item .cda-can-mini__nome", cartao).map(textoDe);
    assert.equal(nomesDoCartao.length, Math.min(2, lista.length), `${porque}: o cartao mostra ate 2 nomes`);
    const daLista = lista.map(nomeDe);
    for (const nome of nomesDoCartao) assert.ok(daLista.includes(nome), `${porque}: o nome do cartao esta na lista (${nome.slice(0, 12)})`);
    return cartao;
  };

  /* Todas as marcas, com a 99Food da Caserita desconectada: ninguem corta na 50, vale o teto do iFood. */
  conferir(naLista(), [cento], [sessenta, pontas], "99Food desconectada");
  const cartao = conferirOCartao(100, "99Food desconectada");
  await click(um(".cdk-card__open", cartao));
  assert.deepEqual(casa.chamadas.idas.at(-1), { area: "produtos", filtro: "nome-longo" }, "o cartao leva a esta lista, com o nome longo");

  /* A 99Food da Dom recebe o cardapio: em Todas as marcas ela corta na 50, contando letra (o desenho e um) e sem as pontas. */
  casa.conexoes = [noventa("99-dom", "b-dom", "so-pedidos"), ifood("ifood-cas", null, "publica")];
  await renderizar();
  conferir(naLista(), [sessenta, cento], [pontas], "Todas as marcas com a 99Food da Dom");
  conferirOCartao(50, "Todas as marcas com a 99Food da Dom");

  /* A lente na Caserita: a 99Food de outra loja (a Dom) nao corta o nome da Caserita (o cartao aparece pelo iFood dela). */
  casa.lojaDaLente = { id: "none", nome: "Caserita", todas: false, cor: null };
  casa.data = { ...casa.data, lens: { ...casa.data.lens, activeBrandId: "none" } };
  casa.lugar = { ...casa.lugar, filtro: "nome-longo" };
  await renderizar();
  conferir(naLista(), [cento], [sessenta, pontas], "a 99Food de outra loja");
  conferirOCartao(100, "Caserita com a 99Food da Dom");

  /* A 99Food da propria Caserita (a conexao sem marca e da principal) corta na 50. */
  casa.conexoes = [noventa("99-cas", null, "so-pedidos")];
  await renderizar();
  conferir(naLista(), [sessenta, cento], [pontas], "a 99Food da Caserita");
  conferirOCartao(50, "Caserita com a 99Food dela");
});

/* ------------------- as chegadas do Inicio e da busca (etapa E) ------------------- */

/*
 * A chegada da casa como o `ir` a entrega: o foco pedido e o resto vazio.
 * Prova de mutacao: sem o efeito das chegadas no PalcoProdutos (e sem o
 * modo inicial que le a chegada), a linha de criacao nao abre e o modo fica
 * "lista" (os dois testes caem); sem o `CHEGADAS_LIDAS`, o palco que remonta
 * com a mesma chegada reabre a linha e volta a Fotos (caem os asserts de
 * "uma vez so"); sem o `temDados` na espera, a linha abriria sem a leitura
 * (cai o "espera a leitura"); sem o `pode.editar`, a linha abriria no so
 * leitura (cai o teste do perfil que so ve).
 */
const chegadaCom = (foco) => ({ veioDe: "inicio", foco, serie: null, miniatura: null, realcar: null, termo: null, doProduto: null });

test("a chegada do Inicio vazio (produtos.criar) abre a linha de criacao com o foco no nome, uma vez so; espera a leitura; nao abre no so leitura", async (t2) => {
  casa = novaCasa({ chegada: chegadaCom("produtos.criar") });
  casa.data = { ...casa.data, hasData: false };
  const montagem = await mount(PalcoProdutos);
  t2.after(() => montagem.unmount());
  assert.ok(!um(".cda-pro-criar"), "sem a leitura, a linha espera (a categoria sai das categorias lidas)");
  casa.data = { ...casa.data, hasData: true };
  await montagem.render();
  await flush();
  const nome = um(".cda-pro-criar__nome input");
  assert.ok(nome, "com a leitura, a linha de criacao abre");
  assert.ok(document.activeElement === nome, "o foco esta no nome");
  assert.equal(nome.getAttribute("data-campo"), "produtos.criar", "o nome leva o data-campo do foco pedido (a casa o acha pelo foco)");
  assert.equal(textoDe(um(".cda-pro-criar__categoria")), "em Pizzas Tradicionais " + String.fromCharCode(0x25be), "na primeira categoria");
  assert.equal(um(".cda-pro-cabeca__novo").getAttribute("aria-expanded"), "true", "o Novo produto sabe que a linha esta aberta");
  await click(um(".cda-pro-criar__fechar"));
  await montagem.render();
  await flush();
  assert.ok(!um(".cda-pro-criar"), "Fechar vale: o proximo desenho nao reabre a linha");
  /* O palco que remonta com a mesma chegada (a casa ainda a guarda) tambem nao reabre. */
  await montagem.unmount();
  const outra = await mount(PalcoProdutos);
  t2.after(() => outra.unmount());
  await flush();
  assert.ok(!um(".cda-pro-criar"), "a mesma chegada vale uma vez so, tambem depois de remontar");
});

test("a chegada do Inicio vazio com o perfil que so ve: a linha de criacao nao abre", async (t2) => {
  await montar(t2, {
    chegada: chegadaCom("produtos.criar"),
    pode: { ver: true, editar: false, verEstoque: false, editarEstoque: false, marcas: false, verConfig: false, editarConfig: false, canais: false },
  });
  await flush();
  assert.ok(!um(".cda-pro-criar"), "sem product.manage, nada a criar");
  assert.equal(um(".cda-pro-area").getAttribute("data-modo"), "lista", "e o modo nao muda");
});

/* Vigia uma mudanca da tela enquanto `faz` roda: os registros que a janela anotou (o callback e o que sobrou). */
async function vigiar(opcoes, faz) {
  const registros = [];
  const vigia = new MutationObserver((novos) => registros.push(...novos));
  vigia.observe(document.body, { subtree: true, ...opcoes });
  try {
    await faz();
    registros.push(...vigia.takeRecords());
  } finally {
    vigia.disconnect();
  }
  return registros;
}

/*
 * O caso para o qual a chegada existe: Produtos sem produto nenhum. Prova de
 * mutacao: com o inicializador da criacao em `null` (so o efeito abrindo), o
 * vazio com o "Novo produto" dourado e desenhado primeiro e sai em seguida
 * (cai o primeiro assert); no inicializador da lista de fotos, o mesmo vale
 * para o `data-modo` (o teste de baixo).
 */
test("a chegada do Inicio vazio de verdade (sem produto nenhum): a linha nasce aberta, o vazio dourado nunca pisca antes", async (t2) => {
  casa = novaCasa({ chegada: chegadaCom("produtos.criar") });
  casa.data = { ...casa.data, products: [], allProducts: [] };
  let montagem = null;
  const registros = await vigiar({ childList: true }, async () => {
    montagem = await mount(PalcoProdutos);
    await flush();
  });
  t2.after(() => montagem.unmount());
  /* O vazio que saiu da tela teria ido nos nos removidos (o no removido guarda o que tinha dentro). */
  const vazioQueSaiu = registros.flatMap((registro) => [...registro.removedNodes]).filter((no) => no.nodeType === 1 && (no.matches(".cda-pro-nada") || no.querySelector(".cda-pro-nada")));
  assert.equal(vazioQueSaiu.length, 0, "o vazio com o Novo produto dourado nao foi desenhado antes da linha");
  assert.ok(!um(".cda-pro-nada"), "e nao esta na tela");
  const nome = um(".cda-pro-criar__nome input");
  assert.ok(nome, "a linha de criacao esta aberta desde o primeiro desenho");
  assert.ok(document.activeElement === nome, "com o foco no nome");
  assert.equal(textoDe(um(".cda-pro-criar__categoria")), "em Pizzas Tradicionais " + String.fromCharCode(0x25be), "na primeira categoria");
  /* A chegada ficou lida: Fechar vale e o palco que remonta nao reabre. */
  await click(um(".cda-pro-criar__fechar"));
  assert.ok(um(".cda-pro-nada"), "fechada a linha, o vazio aparece");
  await montagem.unmount();
  montagem = await mount(PalcoProdutos);
  await flush();
  assert.ok(!um(".cda-pro-criar") && um(".cda-pro-nada"), "a mesma chegada vale uma vez so");
});

test("a chegada pela busca (o sinonimo foto, produtos.fotos) abre no modo Fotos, uma vez so; Lista volta a lista", async (t2) => {
  let montagem = null;
  const mudancas = await vigiar({ attributes: true, attributeFilter: ["data-modo"], attributeOldValue: true }, async () => {
    montagem = await montar(t2, { chegada: chegadaCom("produtos.fotos") });
    await flush();
  });
  const daArea = mudancas.filter((registro) => registro.target.classList?.contains("cda-pro-area")).map((registro) => registro.oldValue);
  assert.deepEqual(daArea, [], "a area nasce em Fotos: a lista nao e desenhada antes");
  assert.equal(um(".cda-pro-area").getAttribute("data-modo"), "fotos", "a area esta no modo Fotos");
  assert.ok(tudo(".cda-pro-fotos .cda-pro-ladrilho").length > 0, "as folhas mostram os ladrilhos");
  assert.ok(!um(".cda-pro-lista .cda-pro-linha"), "e nenhuma linha da lista");
  const radio = (rotulo) => tudo(".cda-pro-cabeca__sobe .cdf-seg button").find((botao) => textoDe(botao) === rotulo) ?? null;
  assert.equal(radio("Fotos").getAttribute("aria-checked"), "true", "o segmentado marca Fotos");
  /* Lista volta a lista, e a mesma chegada nao a troca de novo (o modo vale na sessao: os testes de baixo esperam a lista). */
  await click(radio("Lista"));
  await montagem.render();
  await flush();
  assert.equal(um(".cda-pro-area").getAttribute("data-modo"), "lista", "a mesma chegada nao volta a Fotos");
  assert.ok(tudo(".cda-pro-lista .cda-pro-linha").length > 0, "as linhas voltaram");
  /* O palco que remonta com a mesma chegada fica na lista (a chegada ja foi lida). */
  await montagem.unmount();
  const outra = await mount(PalcoProdutos);
  t2.after(() => outra.unmount());
  await flush();
  assert.equal(um(".cda-pro-area").getAttribute("data-modo"), "lista", "a mesma chegada vale uma vez so, tambem depois de remontar");
});

/*
 * A busca aberta por cima de Produtos: o palco ja esta montado e so a chegada
 * muda. Prova de mutacao: sem o `setModoCru("fotos")` do efeito, a area fica
 * na lista (cai o primeiro "fotos"); sem o `modoGuardado = "fotos"`, sair e
 * voltar sem tocar em Lista cai na lista (cai o do remonte); sem o quadro do
 * foco, ou focando a primeira copia em vez da que esta a vista, cai o assert
 * do foco (a janela do teste so da caixa a copia da linha de cima).
 */
test("a chegada pelas fotos com o palco ja montado troca o modo, poe o foco no Fotos a vista e o modo vale na volta", async (t2) => {
  let montagem = await montar(t2, { chegada: chegadaCom(null) });
  t2.after(() => montagem.unmount());
  assert.equal(um(".cda-pro-area").getAttribute("data-modo"), "lista", "chega pela lista");
  const proto = window.Element.prototype;
  const caixasDeVerdade = proto.getClientRects;
  /* So a copia da linha de cima tem caixa (a da cabeca esta escondida pela folha nesta largura). */
  proto.getClientRects = function caixas() {
    return this.closest(".cda-pro-cabeca-baixa") ? [{ width: 80, height: 44 }] : [];
  };
  try {
    casa.chegada = chegadaCom("produtos.fotos");
    await montagem.render();
    await flush();
    assert.equal(um(".cda-pro-area").getAttribute("data-modo"), "fotos", "a chegada com a tela montada troca o modo");
    assert.ok(tudo(".cda-pro-fotos .cda-pro-ladrilho").length > 0 && !um(".cda-pro-lista .cda-pro-linha"), "os ladrilhos no lugar das linhas");
    const fotosAVista = um('.cda-pro-cabeca-baixa .cda-pro-cabeca__modo [role="radio"][aria-checked="true"]');
    assert.equal(textoDe(fotosAVista), "Fotos", "o Fotos marcado da copia a vista");
    await waitFor(() => document.activeElement === fotosAVista, "o foco vai ao Fotos que esta a vista (nao ao corpo da pagina nem a copia escondida)");
  } finally {
    proto.getClientRects = caixasDeVerdade;
  }
  /* Sair e voltar sem tocar em Lista: o modo da sessao e Fotos. */
  await montagem.unmount();
  casa.chegada = chegadaCom(null);
  montagem = await mount(PalcoProdutos);
  await flush();
  assert.equal(um(".cda-pro-area").getAttribute("data-modo"), "fotos", "voltar a Produtos volta em Fotos");
  /* Lista devolve a lista (e o modo da sessao, para os testes de baixo). */
  await click(tudo(".cda-pro-cabeca__sobe .cdf-seg button").find((botao) => textoDe(botao) === "Lista"));
  assert.equal(um(".cda-pro-area").getAttribute("data-modo"), "lista", "Lista volta a lista");
});

/*
 * A troca seca da linha curta (a do Inicio): a peca tira o movimento do risco
 * e da foto pela `cdk-prow--seco`. Prova de mutacao (feita a mao, descrita):
 * sem o `trocaSeca={props.trocaSeca}` no ramo `encurtada` da LinhaDoProduto,
 * o primeiro assert de "seca" cai.
 */
const { LinhaDoProduto: LinhaPublica } = loadComponent("features/cardapio/casa/areas/produtos/publico.ts", FRONTEIRAS);

test("a linha curta (a do Inicio, pelo publico.ts) troca seca com trocaSeca, como a comprida; sem ela, com movimento", async (t2) => {
  casa = novaCasa();
  const produto = casa.data.products.find((item) => item.name === "Kuat 2 litros");
  const montagem = await mount(LinhaPublica, { produto, encurtada: true, trocaSeca: true });
  t2.after(() => montagem.unmount());
  const linha = () => um(".cdk-prow", montagem.element);
  assert.ok(linha().classList.contains("cda-pro-linha--curta"), "e a linha curta");
  assert.ok(linha().classList.contains("cdk-prow--seco"), "a curta troca seca depois do gesto de varias linhas");
  assert.ok(linha().classList.contains("cdk-prow--pausado"), "o Kuat esta pausado: o risco e a foto a 55% sao os que trocam secos");
  await montagem.render({ produto, encurtada: true, trocaSeca: false });
  assert.ok(!linha().classList.contains("cdk-prow--seco"), "sem trocaSeca, a curta tem movimento");
  await montagem.render({ produto, encurtada: true });
  assert.ok(!linha().classList.contains("cdk-prow--seco"), "e o padrao e com movimento");
  await montagem.render({ produto, trocaSeca: true });
  assert.ok(linha().classList.contains("cdk-prow--seco") && !linha().classList.contains("cda-pro-linha--curta"), "a comprida, a mesma regra");
});

/* A foto recusada fica por ultimo: o registro dos envios e do modulo e o erro fica nele. */
test("a foto recusada fala na propria linha (o arquivo que nao e foto), sem Tentar de novo: e escolher outra", async (t2) => {
  await montar(t2);
  await input(um(".cda-pro-barra__busca input"), "calzone trad");
  /* No computador a foto e o botao: o campo de arquivo e o da FotoMini (o receber() dela) e e o unico da linha. */
  const entrada = um(".cda-pro-foto .cdk-ph__arquivo", linhaDe("Calzone Tradicional"));
  assert.ok(entrada, "a foto da linha tem o campo de arquivo");
  assert.ok(tudo("input[type='file']", linhaDe("Calzone Tradicional")).length === 1, "um campo de arquivo so na linha do computador");
  Object.defineProperty(entrada, "files", { configurable: true, value: [{ name: "foto.heic", type: "image/heic", size: 2048 }] });
  await act(async () => {
    entrada.dispatchEvent(new window.Event("change", { bubbles: true }));
  });
  await waitFor(() => um(".cda-pro-segunda--erro", linhaDe("Calzone Tradicional")), "a recusa da foto aparece na linha");
  const segunda = um(".cda-pro-segunda--erro", linhaDe("Calzone Tradicional"));
  assert.equal(segunda.getAttribute("role"), "alert");
  assert.equal(textoDe(segunda), "Este arquivo nao e uma foto. Use JPG, PNG, WebP ou AVIF.");
  assert.ok(!um(".cdf-field__retry", segunda), "mandar o mesmo arquivo de novo nao adianta");
});
