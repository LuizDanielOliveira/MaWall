import assert from "node:assert/strict";
import test from "node:test";
import { React, act, click, flush, loadComponent, mount, waitFor } from "./test-support/component-harness.mjs";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * A CASCA DA CASA EM VOLTA DA BUSCA (costura KE-casca): a casa inteira
 * montada (CardapioCasa.tsx de verdade), com a busca do trilho de verdade
 * dentro. Saiu do fim de cardapio-casa-busca.test.mjs (que ficou so com a
 * busca: a conta e a busca montada sobre uma casa falsa), com o arnes de que
 * depende copiado de la: o `t` sobre o catalogo pt-BR real, a frase acentuada
 * montada por codigo (`pt`), o texto exato, a pizzaria (os mesmos produtos,
 * categorias, pracas e grupos) e o `matchMedia` do jsdom. Nenhuma prova saiu:
 * os testes de baixo sao os mesmos, na mesma ordem.
 * So texto, numero e booleano nos asserts: elemento do DOM so por
 * `assert.ok(a === b)`. Arquivo so em ASCII (catraca de i18n).
 */
registerTsxHooks();

/* ------------------------------ o catalogo ------------------------------- */

const catalogo = loadComponent("i18n/locales/parts/pt-BR.cardapio.ts").default;
const ler = (raiz, caminho) => caminho.split(".").reduce((no, parte) => (no && typeof no === "object" ? no[parte] : undefined), raiz);
const plural = new Intl.PluralRules("pt-BR");
/** O t do app sobre o catalogo real: plural por `count` (regra do pt-BR) e {{valores}}. */
function t(chave, opcoes = {}) {
  let texto;
  if (typeof opcoes.count === "number") texto = ler(catalogo, `${chave}_${plural.select(opcoes.count)}`) ?? ler(catalogo, `${chave}_other`);
  if (typeof texto !== "string") texto = ler(catalogo, chave);
  if (typeof texto !== "string") return chave;
  return texto.replace(/\{\{(\w+)\}\}/g, (_tudo, nome) => String(opcoes[nome] ?? ""));
}
const i18nFalso = { useTranslation: () => ({ t, i18n: { language: "pt-BR" } }), initReactI18next: { type: "3rdParty", init: () => undefined } };

/* A frase acentuada exata, montada por codigo: [a~] e o "a" com til e assim por diante. */
const LETRA = {
  "a~": 0xe3,
  "a'": 0xe1,
  "A'": 0xc1,
  "e'": 0xe9,
  "i'": 0xed,
  "I'": 0xcd,
  "o'": 0xf3,
  "o~": 0xf5,
  "u'": 0xfa,
  "c,": 0xe7,
  "a`": 0xe0,
  "<": 0x2039,
  ">": 0x203a,
  "<<": 0x201c,
  ">>": 0x201d,
  x: 0xd7,
  ".": 0xb7,
};
const pt = (texto) =>
  texto.replace(/\[([^\]]+)\]/g, (_tudo, codigo) => {
    assert.ok(LETRA[codigo], `codigo de letra desconhecido: ${codigo}`);
    return String.fromCharCode(LETRA[codigo]);
  });
const ESPACOS = new RegExp("[\\s" + String.fromCharCode(0xa0) + "]+", "g");
const exato = (elemento) => String(elemento?.textContent ?? "").replace(ESPACOS, " ").trim();

/* ------------------------------ a pizzaria ------------------------------- */

const mod = (id, name, extra = {}) => ({ id, name, description: null, priceCents: 1000, isActive: true, sortOrder: 0, ...extra });
const grupo = (id, name, sortOrder, opcoes, extra = {}) => ({
  id,
  name,
  description: null,
  builderRole: "STANDARD",
  minSelected: 0,
  maxSelected: 1,
  isRequired: false,
  isActive: true,
  sortOrder,
  modifiers: opcoes.map((opcao, indice) => ({ ...opcao, modifierGroupId: id, sortOrder: indice })),
  ...extra,
});
const liga = (...ids) => ids.map((id, indice) => ({ id: `l-${id}`, modifierGroupId: id, sortOrder: indice, modifierGroup: { id } }));
const prod = (id, name, extra = {}) => ({
  id,
  name,
  sku: null,
  type: "PREPARED",
  categoryId: null,
  kitchenStationId: "s1",
  isActive: true,
  isAvailable: true,
  sortOrder: 0,
  priceCents: 1000,
  modifierGroups: [],
  ...extra,
});

const GRUPOS = [
  grupo("gMetades", "Sabores tradicionais (grande)", 1, [mod("m1", "Calabresa", { description: "Calabresa fatiada e cebola" }), mod("m2", "Abobrinha"), mod("m3", pt("Mu[c,]arela"))], {
    builderRole: "HALVES",
  }),
  grupo("gPequena", "Sabores tradicionais (pequena)", 2, [mod("m4", "Calabresa"), mod("m5", "Abobrinha")]),
  grupo("gCalzone", "Sabores calzone", 3, [mod("m7", "Calabresa")]),
  grupo("gDoce", "Sabores doces", 4, [mod("m6", "Chocolate")], { builderRole: "HALVES" }),
  grupo("gBordas", "Bordas", 5, [mod("m8", "Borda de Catupiry"), mod("m9", "Borda de Cheddar"), mod("m10", "Sem borda")]),
  grupo("gBordas2", "Bordas da broto", 6, [mod("m11", "Borda de Catupiri")]),
  grupo("gRefri", "Quer adicionar refrigerante?", 7, [mod("m12", "Coca-Cola 2 L"), mod("m13", "Sem refrigerante")]),
  grupo("gTamanho", "Tamanho", 8, [mod("m14", "Broto"), mod("m15", "Grande")], { builderRole: "SIZE" }),
  grupo("gSolto", "Molhos", 9, [mod("m16", "Molho de alho")]),
];
const GRUPOS_POR_ID = new Map(GRUPOS.map((item) => [item.id, item]));

const CATEGORIAS = [
  { id: "c2", name: "Bebidas", sortOrder: 2, isActive: true },
  { id: "c1", name: "Pizzas Tradicionais", sortOrder: 1, isActive: true },
  { id: "c3", name: "Doces", sortOrder: 3, isActive: true },
  { id: "c4", name: "Calzones", sortOrder: 4, isActive: false },
];
const PRACAS = [
  { id: "s2", name: "Bar", type: "BAR", sortOrder: 2, isActive: true },
  { id: "s1", name: "Cozinha", type: "KITCHEN", sortOrder: 1, isActive: true },
  { id: "s3", name: "Forno 2", type: "KITCHEN", sortOrder: 3, isActive: false },
];
const PRODUTOS = [
  prod("p3", "Coca-Cola 2 litros", { categoryId: "c2", kitchenStationId: "s2", sortOrder: 1 }),
  prod("p1", "Pizza Tradicional Grande", { categoryId: "c1", sortOrder: 1, modifierGroups: liga("gMetades", "gBordas", "gTamanho", "gRefri") }),
  prod("p9", "Pizza Tradicional Broto", { categoryId: "c1", sortOrder: 2, modifierGroups: liga("gPequena", "gBordas2") }),
  prod("p8", "Calzone", { categoryId: "c1", sortOrder: 3, sku: "CZ-01", modifierGroups: liga("gCalzone", "gBordas2") }),
  prod("p2", "Calzone de Calabresa", { categoryId: "c1", sortOrder: 4 }),
  prod("p10", "Pizza Doce Grande", { categoryId: "c1", sortOrder: 5, modifierGroups: liga("gDoce") }),
  prod("p4", "Kuat 2 litros", { categoryId: "c2", kitchenStationId: "s2", sortOrder: 2, isAvailable: false }),
  prod("p5", pt("Vedete Guaran[a'] 2 L"), { categoryId: "c2", kitchenStationId: "s2", sortOrder: 3 }),
  prod("p6", pt("[A']gua sem g[a']s"), { categoryId: "c2", kitchenStationId: "s2", sortOrder: 4, isActive: false, isAvailable: false }),
  prod("p7", "Brownie", { categoryId: null }),
];

/* O jsdom nao tem matchMedia: sem movimento e sem ponteiro fino. */
window.matchMedia = (consulta) => ({ matches: false, media: consulta, addEventListener: () => undefined, removeEventListener: () => undefined, addListener: () => undefined, removeListener: () => undefined });

const tudo = (seletor, raiz = document) => [...raiz.querySelectorAll(seletor)];
const um = (seletor, raiz = document) => raiz.querySelector(seletor);

/* ---------------- a casa de verdade em volta da busca (costura KE-casca) ----------------
 *
 * A casa inteira montada (CardapioCasa.tsx de verdade: o lugar no endereco do
 * jsdom, a guarda de ir, a camada do celular, o atalho "/", o trilho e a busca
 * de verdade), com falsos so nas bordas: os dados e as acoes (rede), a
 * gravacao, a coluna, o resumo do trilho, a largura (escolhida por teste) e
 * os palcos e paginas do registro (marcadores; o registro real da o resto:
 * rotulos, barra "/" de cada destino, ordem do trilho). O Inicio da camada 1
 * e um falso no mesmo especificador que a casa pede sob demanda.
 * Provas de mutacao (cada uma derruba o teste que a acompanha):
 *   - tirar o `<InicioNaCamadaUm />` da CamadaDaCasa: a camada 1 sem o Inicio;
 *   - tirar o `setCamada("destino")` do irAgora: a busca, o Inicio e o toque
 *     levam ao destino e a camada 1 fica na tela;
 *   - trocar o `opcoes?.modo !== "replace"` por `true`: a troca de loja tira
 *     da camada 1;
 *   - tirar o `setCamada(camadaDaVolta)`: fechar o produto ou o Trazer
 *     abertos da camada 1 cai na camada 2;
 *   - voltar a camada em toda saida da pagina (sem olhar quem fecha): o
 *     conserto que sai do produto deixa a camada 1 na tela;
 *   - tirar a `ParteQuieta` em volta do Inicio: a camada inteira vira
 *     "Tentar de novo" e os 7 destinos somem;
 *   - tirar o ramo `buscaAbertaAgora` do "/": o foco vai a busca do destino
 *     atras da camada (Produtos) ou fica no trilho (Categorias);
 *   - tirar o `subiu` do contador (ou a chave `tranco`): sem o tranco, ou o
 *     tranco em toda troca (ao descer e ao trocar o total);
 *   - tirar o `loja === vista.loja`: a troca de loja com a fracao subindo da
 *     o tranco.
 * A folha do tranco (so tokens, seca no reduzido e no modo leve) e lida no
 * teste da rota, junto dos outros textos da casca.
 */

const contextoDaCasa = loadComponent("features/cardapio/casa/casa-contexto.tsx");
const registroReal = loadComponent("features/cardapio/casa/casa-registro.ts");
const h = React.createElement;

function palcoFalso(area) {
  return function PalcoFalso() {
    return h(
      "section",
      { className: "cdk-stage", "data-casa-area": area.id },
      area.barra === "area" ? h("input", { type: "search", "data-barra": "area", "aria-label": area.id }) : null,
    );
  };
}
function celularFalso(area) {
  return function CelularFalso() {
    const { abrirProduto } = contextoDaCasa.useCasa();
    return h("div", { "data-celular-falso": area.id }, h("button", { type: "button", "data-abrir-produto": "", onClick: () => abrirProduto("p1") }, area.id));
  };
}
function PaginaFalsa() {
  const { lugar, ir, fecharProduto } = contextoDaCasa.useCasa();
  return h(
    "section",
    { "data-pagina-falsa": lugar.produto ?? lugar.pagina },
    h("button", { type: "button", "data-fechar-produto": "", onClick: () => fecharProduto() }, "fechar"),
    /* O voltar do Trazer (PaginaTrazerCardapio): sai da pagina sem nomear destino. */
    h("button", { type: "button", "data-voltar-pagina": "", onClick: () => ir({ pagina: null }, { modo: "push" }) }, "voltar"),
    /* O conserto que sai do produto para um destino (nomeia a area, como o da prontidao). */
    h("button", { type: "button", "data-conserto": "", onClick: () => ir({ area: "sabores", lista: "gMetades" }, { modo: "push" }) }, "conserto"),
  );
}
const AREAS_FALSAS = registroReal.AREAS.map((area) => ({ ...area, Palco: palcoFalso(area), Celular: celularFalso(area) }));
const registroFalso = {
  ...registroReal,
  AREAS: AREAS_FALSAS,
  areaDe: (id) => AREAS_FALSAS.find((area) => area.id === id),
  paginaDe: (id) => ({ ...registroReal.paginaDe(id), Pagina: PaginaFalsa }),
};

/* O Inicio da camada que quebra ao desenhar (o pedaco que nao chegou cai na mesma fronteira). */
const inicioDaTela = { quebra: false };
function InicioFalso() {
  const { ir, abrirProduto } = contextoDaCasa.useCasa();
  if (inicioDaTela.quebra) throw new Error("o Inicio da camada quebrou");
  return h(
    "div",
    { className: "cda-ini-camada", "data-inicio-falso": "" },
    h("button", { type: "button", "data-inicio": "sabores", onClick: () => ir({ area: "sabores", lista: "gMetades" }, { chegada: { veioDe: "inicio" } }) }, "sabores"),
    h("button", { type: "button", "data-inicio": "lider", onClick: () => abrirProduto("p1", { bloco: "nome" }) }, "lider"),
    /* O "Trazer cardapio" do heroi do Inicio (HeroiDoInicio). */
    h("button", { type: "button", "data-inicio": "trazer", onClick: () => ir({ pagina: "trazer" }, { modo: "push" }) }, "trazer"),
  );
}

/* A prontidao e a lente da tela: o teste troca a fracao do Inicio como o
   conserto gravado trocaria, e a loja como a barra de cima trocaria (dados,
   loja e prontidao no mesmo desenho, como o useBrandLens de verdade). */
const prontidaoDaTela = { valor: null, marca: null, ouvintes: new Set() };
const CONTADORES_VAZIOS = { inicio: null, produtos: null, sabores: null, complementos: null, categorias: null, producao: null, canais: null };
function prontidaoCom(fracao) {
  return { contadores: { ...CONTADORES_VAZIOS, inicio: fracao ? { fracao } : null } };
}
async function trocarProntidao(fracao) {
  await act(async () => {
    prontidaoDaTela.valor = prontidaoCom(fracao);
    for (const ouvinte of prontidaoDaTela.ouvintes) ouvinte();
  });
  await flush();
}
/* Troca a loja da lente; com `fracao`, a prontidao da outra loja chega no mesmo desenho. */
async function trocarLoja(marca, fracao) {
  await act(async () => {
    prontidaoDaTela.marca = marca;
    if (fracao !== undefined) prontidaoDaTela.valor = prontidaoCom(fracao);
    for (const ouvinte of prontidaoDaTela.ouvintes) ouvinte();
  });
  await flush();
}
const ouvirATela = (ouvinte) => {
  prontidaoDaTela.ouvintes.add(ouvinte);
  return () => prontidaoDaTela.ouvintes.delete(ouvinte);
};
function useProntidaoFalsa() {
  return React.useSyncExternalStore(ouvirATela, () => prontidaoDaTela.valor);
}
const useMarcaDaTela = () => React.useSyncExternalStore(ouvirATela, () => prontidaoDaTela.marca);
const DADOS_DA_MARCA = new Map();
const LOJA_DA_MARCA = new Map();
function useDadosFalsos() {
  const marca = useMarcaDaTela();
  if (marca === null) return DADOS;
  if (!DADOS_DA_MARCA.has(marca)) DADOS_DA_MARCA.set(marca, { ...DADOS, lens: { enabled: true, activeBrandId: marca } });
  return DADOS_DA_MARCA.get(marca);
}
function useLojaFalsa() {
  const marca = useMarcaDaTela();
  if (marca === null) return LOJA;
  if (!LOJA_DA_MARCA.has(marca)) LOJA_DA_MARCA.set(marca, { id: marca, nome: "Dom Vitorio", todas: false, cor: null });
  return LOJA_DA_MARCA.get(marca);
}

const telaDaCasa = { largura: "larga" };
const errosDaCasa = [];
const DADOS = {
  allProducts: PRODUTOS,
  products: PRODUTOS,
  allCategories: CATEGORIAS,
  categories: CATEGORIAS,
  stations: PRACAS,
  groupsById: GRUPOS_POR_ID,
  lens: { enabled: false, activeBrandId: null },
  hasData: true,
  sources: [],
};
const HISTORICO = { entries: [], store: {}, last: null };
const DESFAZER_VARIOS = async () => ({ ok: true });
const ACOES = { lock: null };
const LOTE = { busy: null };
const NADA = {};
const PODE = { ver: true, editar: true, verEstoque: true, editarEstoque: true, marcas: true, verConfig: true, editarConfig: true, canais: true };
const LOJA = { id: null, nome: "Caserita", todas: false, cor: null };
const SEM_CONEXOES = [];
const GRAVACAO = {
  gravacao: { andar: (seguir) => seguir(), falhas: [], registrarTentativa: () => () => undefined },
  rascunhos: NADA,
  campos: { focar: () => undefined, lerRascunho: () => undefined, guardarRascunho: () => undefined },
  navegacao: null,
};

const { CardapioCasa } = loadComponent("features/cardapio/casa/CardapioCasa.tsx", {
  "react-i18next": i18nFalso,
  "./casa-contexto": contextoDaCasa,
  "./casa-registro": registroFalso,
  "./areas/inicio/InicioNaCamadaUm": { __esModule: true, default: InicioFalso },
  "../../../components/menu/CatalogIdentityBoundary": { CatalogIdentityBoundary: ({ children }) => children },
  "../../../components/remote-data/RemoteDataGroup": { RemoteDataGroup: ({ children }) => children },
  "../../../lib/client-error-telemetry": { reportClientError: (erro) => errosDaCasa.push(erro) },
  "../hooks/use-cardapio-data": { useCardapioData: useDadosFalsos },
  "../hooks/use-cardapio-actions": { useCardapioActions: () => ACOES },
  "../hooks/use-bulk-actions": { useBulkActions: () => LOTE },
  "../hooks/use-catalog-actions": { useCatalogActions: () => NADA },
  "../hooks/use-history": { useHistory: () => HISTORICO, desfazerPelaAcao: async () => true, useDesfazerVarios: () => DESFAZER_VARIOS },
  "../pagina/use-pagina-actions": { usePaginaActions: () => NADA },
  "./casa-dados": {
    useConexoes: () => SEM_CONEXOES,
    useTemInsumos: () => false,
    useSemConfirmacaoNosCanais: () => 0,
    useLojaDaLente: useLojaFalsa,
    useProntidao: useProntidaoFalsa,
  },
  "./casa-gravacao-resumo": {
    criarTentativas: () => NADA,
    focarCampo: () => () => undefined,
    useCatalogoDaCasa: (catalogo) => catalogo,
    useGravacaoDaCasa: () => GRAVACAO,
    useLoteDaCasa: (lote) => lote,
    usePaginaDaCasa: (pagina) => pagina,
    useSemTrocarDigitando: (valor) => valor,
  },
  "./casa-largura": { useLarguraDaCasa: () => ({ largura: telaDaCasa.largura, alturaBaixa: false }) },
  "./casa-permissoes": { usePodeDaCasa: () => PODE },
  "./coluna/ColunaDaCasa": { ColunaDaCasa: () => null },
  "./espelho/use-vitrine": { useVitrine: () => NADA },
  "./movimento/voo": { semMovimento: () => true },
  "./trilho/ResumoDoTrilho": { ResumoDoTrilho: () => null, PerguntaDeSaida: () => null, TopoDoCelular: () => null },
  "./trilho/tons": { useTonsDoTrilho: () => NADA },
  "./use-gravacao": { useFotoDoProduto: () => ({ tentar: () => undefined }) },
});

async function montarCasa(t2, { largura = "larga", fracao = null } = {}) {
  telaDaCasa.largura = largura;
  prontidaoDaTela.valor = prontidaoCom(fracao);
  prontidaoDaTela.marca = null;
  inicioDaTela.quebra = false;
  errosDaCasa.length = 0;
  window.history.replaceState(null, "", "/");
  const tela = await mount(CardapioCasa, { token: null, realtimeActive: false });
  t2.after(async () => {
    await tela.unmount();
    window.history.replaceState(null, "", "/");
  });
  return tela;
}
const celularDe = (tela, area) => um(`[data-celular-falso="${area}"]`, tela.element);
const camadaUm = (tela) => um(".cdk-mhome", tela.element);
const campoDoIndice = (tela) => um('.cdk-index input[type="search"]', tela.element);
async function voltarACamadaUm(tela) {
  await click(um(".cdk-mahead__voltar", tela.element));
  await waitFor(() => camadaUm(tela) && um("[data-inicio-falso]", tela.element), "a camada 1 com o Inicio");
}
async function abrirABusca(tela) {
  await click(um(".cdk-busca", tela.element));
  await waitFor(() => campoDoIndice(tela), "a busca do trilho abre");
}
async function barra(alvo) {
  await act(async () => {
    alvo.dispatchEvent(new window.KeyboardEvent("keydown", { key: "/", bubbles: true, cancelable: true }));
  });
  /* A casa foca no quadro seguinte (fora do evento da tecla). */
  await act(async () => {
    await new Promise((fim) => setTimeout(fim, 60));
  });
}

test("celular: a camada 1 traz o Inicio sob demanda, depois de Buscar no cardapio e antes dos destinos", async (t2) => {
  const tela = await montarCasa(t2, { largura: "celular" });
  assert.ok(celularDe(tela, "produtos"), "abre no destino do endereco (camada 2)");
  await voltarACamadaUm(tela);
  const inicio = um("[data-inicio-falso]", tela.element);
  const busca = um(".cdk-mhome > .cdk-busca", tela.element);
  assert.ok(busca, "a busca do trilho na camada 1");
  assert.ok(busca.nextElementSibling === inicio, "o Inicio vem logo depois da busca");
  assert.ok(inicio.nextElementSibling === um(".cdk-mhome > .cdk-mnav", tela.element), "e antes dos 7 destinos");
  assert.equal(busca.hasAttribute("aria-keyshortcuts"), false, "sem a tecla / no celular");
  assert.equal(errosDaCasa.length, 0);
});

test("celular: a busca aberta na camada 1 leva ao destino e mostra a camada 2, tambem no mesmo destino", async (t2) => {
  const tela = await montarCasa(t2, { largura: "celular" });
  await voltarACamadaUm(tela);
  await abrirABusca(tela);
  await click(um('[data-busca="destino:sabores"]', tela.element));
  assert.ok(celularDe(tela, "sabores"), "Sabores aparece");
  assert.ok(!camadaUm(tela), "a camada 1 saiu");
  assert.ok(!um(".cdk-index", tela.element), "a busca fechou");
  assert.equal(window.location.search, "?area=sabores");
  /* A mesma base (o lugar ja era Sabores): a ida tambem mostra o destino. */
  await voltarACamadaUm(tela);
  await abrirABusca(tela);
  await click(um('[data-busca="destino:sabores"]', tela.element));
  assert.ok(celularDe(tela, "sabores"), "Sabores de novo, na camada 2");
  assert.ok(!camadaUm(tela));
  assert.ok(!um(".cdk-index", tela.element), "a busca fechou tambem sem trocar de base");
  assert.equal(errosDaCasa.length, 0);
});

test("celular: o Inicio da camada 1 leva ao destino; o produto aberto dela volta a camada 1, o da camada 2 volta a 2", async (t2) => {
  const tela = await montarCasa(t2, { largura: "celular" });
  await voltarACamadaUm(tela);
  await click(um('[data-inicio="sabores"]', tela.element));
  assert.ok(celularDe(tela, "sabores"), "o Inicio da camada 1 mostra o destino que pediu");
  assert.ok(!camadaUm(tela));
  await voltarACamadaUm(tela);
  await click(um('[data-inicio="sabores"]', tela.element));
  assert.ok(celularDe(tela, "sabores") && !camadaUm(tela), "na mesma base tambem");
  /* O produto aberto da camada 1 cobre a tela; fechar volta a camada 1. */
  await voltarACamadaUm(tela);
  await click(um('[data-inicio="lider"]', tela.element));
  await waitFor(() => um('[data-pagina-falsa="p1"]', tela.element), "o produto abre");
  await click(um("[data-fechar-produto]", tela.element));
  await waitFor(() => !um("[data-pagina-falsa]", tela.element), "o produto fecha");
  assert.ok(camadaUm(tela), "volta a camada 1, de onde abriu");
  assert.ok(!celularDe(tela, "sabores"));
  /* Aberto da camada 2 (o destino), fechar volta a camada 2. */
  await click(um('[data-inicio="sabores"]', tela.element));
  assert.ok(celularDe(tela, "sabores") && !camadaUm(tela));
  await click(um("[data-abrir-produto]", celularDe(tela, "sabores")));
  await waitFor(() => um('[data-pagina-falsa="p1"]', tela.element), "o produto abre da camada 2");
  await click(um("[data-fechar-produto]", tela.element));
  await waitFor(() => !um("[data-pagina-falsa]", tela.element));
  assert.ok(celularDe(tela, "sabores"), "volta a camada 2, de onde abriu");
  assert.ok(!camadaUm(tela));
  assert.equal(errosDaCasa.length, 0);
});

test("celular: o Trazer aberto do Inicio da camada 1 volta a camada 1; o conserto que sai do produto mostra o destino", async (t2) => {
  const tela = await montarCasa(t2, { largura: "celular" });
  await voltarACamadaUm(tela);
  await click(um('[data-inicio="trazer"]', tela.element));
  await waitFor(() => um('[data-pagina-falsa="trazer"]', tela.element), "o Trazer abre");
  assert.ok(window.location.search.includes("pagina=trazer"));
  await click(um("[data-voltar-pagina]", tela.element));
  await waitFor(() => !um("[data-pagina-falsa]", tela.element), "o Trazer fecha");
  assert.ok(camadaUm(tela), "o voltar do Trazer volta a camada 1, de onde ele abriu");
  assert.ok(!tela.element.querySelector("[data-celular-falso]"));
  /* O produto aberto da camada 1 que sai por um conserto para o mesmo destino de antes: o destino aparece. */
  await click(um('[data-inicio="sabores"]', tela.element));
  await voltarACamadaUm(tela);
  await click(um('[data-inicio="lider"]', tela.element));
  await waitFor(() => um('[data-pagina-falsa="p1"]', tela.element), "o produto abre");
  await click(um("[data-conserto]", tela.element));
  await waitFor(() => !um("[data-pagina-falsa]", tela.element), "o conserto fecha o produto");
  assert.ok(celularDe(tela, "sabores"), "o conserto mostra o destino que pediu");
  assert.ok(!camadaUm(tela));
  assert.equal(errosDaCasa.length, 0);
});

test("celular: a arrumacao em replace (a troca de loja) nao tira da camada 1", async (t2) => {
  const tela = await montarCasa(t2, { largura: "celular" });
  await click(um(".cdk-mahead__voltar", tela.element));
  await waitFor(() => camadaUm(tela), "a camada 1");
  await click(um('[data-inicio="sabores"]', tela.element));
  assert.ok(window.location.search.includes("lista="), "a lista da loja de antes no endereco");
  await voltarACamadaUm(tela);
  await trocarLoja("b-dom");
  assert.ok(!window.location.search.includes("lista="), "a troca de loja arrumou o lugar (replace)");
  assert.ok(camadaUm(tela), "a camada 1 continua na tela");
  assert.ok(um("[data-inicio-falso]", tela.element));
  assert.ok(!tela.element.querySelector("[data-celular-falso]"), "nenhum destino aparece");
  assert.equal(errosDaCasa.length, 0);
});

test("celular: o Inicio da camada 1 que quebra some sozinho; a busca e os 7 destinos ficam, e voltar tenta de novo", async (t2) => {
  const tela = await montarCasa(t2, { largura: "celular" });
  const erroDoConsole = console.error;
  console.error = () => undefined;
  t2.after(() => {
    console.error = erroDoConsole;
  });
  inicioDaTela.quebra = true;
  await click(um(".cdk-mahead__voltar", tela.element));
  await waitFor(() => camadaUm(tela), "a camada 1");
  await waitFor(() => errosDaCasa.length >= 1, "o erro do Inicio chega a telemetria");
  assert.ok(!um("[data-inicio-falso]", tela.element), "o Inicio quebrado nao aparece");
  assert.ok(!um(".remote-data-state", tela.element), "sem o Tentar de novo da camada inteira");
  assert.ok(um(".cdk-mhome > .cdk-busca", tela.element), "a busca fica");
  assert.equal(tudo(".cdk-mhome > .cdk-mnav .cdk-mcard", tela.element).length, 7, "os 7 destinos ficam");
  await click(tudo(".cdk-mhome > .cdk-mnav .cdk-mcard", tela.element)[2]);
  assert.ok(tela.element.querySelector("[data-celular-falso]"), "o destino abre");
  inicioDaTela.quebra = false;
  await voltarACamadaUm(tela);
  assert.ok(um("[data-inicio-falso]", tela.element), "voltar a camada 1 tenta o Inicio de novo");
});

test("o / com a busca aberta e o foco no trilho volta ao campo da busca, nunca a busca do destino atras dela", async (t2) => {
  const tela = await montarCasa(t2);
  await waitFor(() => um('[data-barra="area"]', tela.element), "Produtos tem busca propria");
  const trilho = um(".cdk-nav .cdk-busca", tela.element);
  /* Sem a busca aberta, o / de Produtos e a busca do destino (como antes). */
  trilho.focus();
  await barra(trilho);
  assert.ok(document.activeElement === um('[data-barra="area"]', tela.element), "sem a busca aberta: a busca de Produtos");
  await abrirABusca(tela);
  assert.ok(document.activeElement === campoDoIndice(tela), "a busca abre com o foco no campo");
  trilho.focus();
  assert.ok(document.activeElement === trilho);
  await barra(trilho);
  assert.ok(document.activeElement === campoDoIndice(tela), "o / volta ao campo da busca aberta");
  assert.ok(document.activeElement !== um('[data-barra="area"]', tela.element));
  assert.equal(trilho.getAttribute("aria-expanded"), "true", "a busca continua aberta");
  /* Num destino sem busca propria (Categorias), o mesmo: o foco vai ao campo. */
  const categorias = tudo(".cdk-navi", tela.element).find((botao) => exato(um(".cdk-navi__t", botao)) === t("cardapio.casa.categorias.rotulo"));
  await click(categorias);
  assert.ok(!um(".cdk-index", tela.element), "trocar de destino fecha a busca");
  await abrirABusca(tela);
  trilho.focus();
  await barra(trilho);
  assert.ok(document.activeElement === campoDoIndice(tela), "Categorias: o / volta ao campo da busca aberta");
  assert.equal(errosDaCasa.length, 0);
});

test("o tranco do contador do Inicio: so quando a fracao sobe; montar, descer e trocar o total ficam quietos", async (t2) => {
  const tela = await montarCasa(t2, { fracao: [58, 61] });
  const contador = () => um(".cdk-navi .cdk-count--fracao", tela.element);
  const comTranco = () => contador()?.classList.contains("cdk-count--tranco") === true;
  assert.equal(exato(um('[aria-hidden="true"]', contador())), "58/61");
  assert.ok(!comTranco(), "montar e silencio");
  const antes = contador();
  await trocarProntidao([59, 61]);
  assert.ok(comTranco(), "58/61 vira 59/61: o tranco");
  const doTranco = contador();
  assert.ok(doTranco !== antes, "o no novo faz a animacao correr");
  await trocarProntidao([59, 61]);
  assert.ok(contador() === doTranco, "a mesma fracao relida nao repete o tranco");
  await trocarProntidao([58, 61]);
  assert.ok(!comTranco(), "descer nao da o tranco");
  await trocarProntidao([58, 62]);
  assert.ok(!comTranco(), "trocar o total nao da o tranco");
  const semTranco = contador();
  await trocarProntidao([59, 62]);
  assert.ok(comTranco(), "subir de novo: o tranco de novo");
  assert.ok(contador() !== semTranco && contador() !== doTranco, "noutro no");
  await trocarProntidao([62, 62]);
  assert.ok(!contador() && um(".cdk-navi .cdk-okmark", tela.element), "tudo pronto vira o visto, sem tranco");
});

test("o tranco nao vem da abertura nem da troca de loja: so da subida na mesma loja", async (t2) => {
  const tela = await montarCasa(t2, { fracao: null });
  const contador = () => um(".cdk-navi .cdk-count--fracao", tela.element);
  const comTranco = () => contador()?.classList.contains("cdk-count--tranco") === true;
  assert.ok(!contador(), "sem as quatro leituras, sem fracao");
  await trocarProntidao([58, 61]);
  assert.ok(contador() && !comTranco(), "a primeira fracao, ao assentar a abertura, nao da o tranco");
  await trocarLoja("b-dom", [59, 61]);
  assert.equal(exato(um('[aria-hidden="true"]', contador())), "59/61");
  assert.ok(!comTranco(), "58/61 numa loja e 59/61 na outra nao e conserto");
  await trocarProntidao([60, 61]);
  assert.ok(comTranco(), "a subida na loja nova da o tranco");
  await trocarLoja(null, [60, 61]);
  assert.ok(!comTranco(), "voltar a loja de antes com a mesma fracao tambem nao");
  assert.equal(errosDaCasa.length, 0);
});
