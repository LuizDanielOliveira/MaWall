import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O ENDERECO, A GRAVACAO E A CASCA DA CASA DO CARDAPIO "PRATO" (conceito 3.1,
 * 3.3, 3.4 e 4.11; plano 2.2 e 2.3; pacote P0):
 *  - o lugar vai e volta pelo endereco sem perder nada, so o que difere do
 *    padrao e escrito (na ordem da tabela), a entrada de antes
 *    `?tab=production` abre Producao, valor desconhecido cai no padrao, e o
 *    toque no celular leva ao lugar da tabela (a Abobrinha num grupo de
 *    Metades vai a Sabores);
 *  - o pedido de ir que nomeia a area e um destino novo (o conserto da
 *    prontidao com o produto aberto fecha o produto);
 *  - o gancho do lugar escreve no navegador de verdade: reescreve o endereco
 *    ao montar, troca de destino entra no historico, filtro nao entra, o
 *    voltar muda o lugar e o voltar de outra tela nao;
 *  - o selo nunca diz "Tudo salvo" depois de uma falha: recusa de lote, de
 *    lote de catalogo, de acao de pagina e de Desfazer acendem "Nao foi
 *    salvo", e a nova tentativa nao pisca "Tudo salvo" antes da resposta;
 *  - a guarda de saida e da casa nos tres caminhos (trilho do app, outra
 *    marca, voltar do navegador): espera ate 2 s gravando, pergunta com falha
 *    ou rascunho, e "Tentar de novo" tenta e segue;
 *  - a foto (o registro dos envios): subindo e gravacao, a que nao subiu ou
 *    nao gravou e falha contada uma vez, e "Sair sem salvar" desiste dela;
 *  - a recusa de lote (de produto e de catalogo) sai quando uma mudanca
 *    aceita mais nova grava o mesmo campo, e so nele;
 *  - a coluna: quem decide o objeto (o registro de verdade), a visita ao
 *    lugar, e nunca trocar de objeto enquanto se digita;
 *  - permissoes, conexoes e a entrada da prontidao (contador de Canais);
 *  - a casca cede o "/" so com a casa na tela, a casa foca fora do evento, e
 *    a placa do titulo nao toca no modo leve nem com movimento reduzido;
 *  - as costuras do diretor (revisao C): a chegada vale so na visita em que
 *    foi pedida (o voltar e o avancar do navegador nunca a revivem), o ir que
 *    chega com o painel ja em outra secao nao escreve no endereco dela,
 *    trocar de loja tira do endereco a lista e o grupo da loja de antes, e o
 *    dinheiro compacto manda o erro para a linha (`aoErro`), com o "Tentar de
 *    novo" so na recusa do servidor (`aoTentar`).
 * So texto e numero nos asserts (nunca elemento React nem no do DOM).
 * Comentario e texto deste arquivo sem acento (catraca de i18n).
 */
registerTsxHooks({
  stubs: {
    // O cliente HTTP le import.meta.env (Vite) ao carregar; aqui so as funcoes puras dos dados importam.
    "/lib/api.ts": "export const api = {}; export class ApiError extends Error {}",
    // O envio de midia tem propriedade de construtor (o Node puro nao carrega); o campo de dinheiro so le o "accept" da foto.
    "/lib/product-media-upload.ts": 'export const PRODUCT_PHOTO_ACCEPT = "image/jpeg,image/png,image/webp";',
  },
});
const React = await import("react");
const {
  AREAS_DA_CASA,
  BLOCOS_DA_CASA,
  FILTROS_DA_CASA,
  LUGAR_PADRAO,
  ORDENS_DA_CASA,
  baseDoLugar,
  chegadaDoPedido,
  destinoDaArea,
  destinoDaTrocaDeLoja,
  escreverLugar,
  focoDoResultado,
  idaPassaPelaGuarda,
  irAoResultado,
  lerLugar,
  lugarDoDestino,
  modoDaTroca,
  montarBusca,
  normalizarLugar,
  objetoDoLugar,
  rotearToque,
  useIrPelaGuarda,
  useLugarDaCasa,
  useLugarEChegadaDaCasa,
  useVisitaDoLugar,
} = await import("../features/cardapio/casa/casa-rota.ts");
const {
  ESPERA_DA_SAIDA_MS,
  ESPERA_DO_SELO_MS,
  LINHA_DA_RECUSA_DO_LOTE,
  criarTentativas,
  digitandoAgora,
  estadoDoSelo,
  falhasAVista,
  falhasDasFotos,
  nomesDasFalhas,
  recusasCobertas,
  resultadoDoLote,
  rumoDaSaida,
  somarFalhasDasFotos,
  useCatalogoDaCasa,
  useGravacaoDaCasa,
  useLoteDaCasa,
  usePaginaDaCasa,
  useSemTrocarDigitando,
} = await import("../features/cardapio/casa/casa-gravacao-resumo.ts");
const { SEM_ENVIO, chaveDoEnvioDaOpcao, chaveDoEnvioDoProduto, escrever, lerRegistro } = await import(
  "../features/cardapio/casa/envios-de-foto.ts"
);
const { createHistoryStore } = await import("../features/cardapio/model/historico.ts");
const { podeDaCasa } = await import("../features/cardapio/casa/casa-permissoes.ts");
const { conexaoDaCasa, conexoesComErro, entradaDaProntidao, nomeDaConexao, papelDaConexao, provedorDaConexao } = await import(
  "../features/cardapio/casa/casa-dados.ts"
);
const { askBrandSwitch } = await import("./brand-switch-guard.ts");
const { requestWorkspaceNavigation } = await import("../ui/workspace-navigation.ts");
const { retainWorkspaceHistory } = await import("../ui/workspace-history.ts");

const lugar = (extra = {}) => ({ ...LUGAR_PADRAO, ...extra });
const idaEVolta = (caso) => lerLugar(`?${escreverLugar(caso)}`);

test("o padrao abre em Produtos, na ordem da loja, e nao escreve nada", () => {
  assert.deepEqual(lerLugar(""), LUGAR_PADRAO);
  assert.equal(LUGAR_PADRAO.area, "produtos");
  assert.equal(LUGAR_PADRAO.ordem, "loja");
  assert.equal(escreverLugar(LUGAR_PADRAO), "");
  assert.equal(montarBusca("", LUGAR_PADRAO), "");
});

test("ida e volta de todos os parametros", () => {
  const casos = [
    ...AREAS_DA_CASA.map((area) => lugar({ area })),
    ...FILTROS_DA_CASA.map((filtro) => lugar({ filtro })),
    ...ORDENS_DA_CASA.map((ordem) => lugar({ ordem })),
    ...BLOCOS_DA_CASA.map((bloco) => lugar({ pagina: "produto", produto: "p-kuat", bloco })),
    lugar({ agrupar: "praca" }),
    lugar({ area: "sabores", lista: "g-metades" }),
    lugar({ area: "complementos", grupo: "g-bordas", lista: "g-sabores" }),
    lugar({ area: "categorias", categoria: "c-pizzas" }),
    lugar({ area: "categorias", pagina: "ordem", categoria: "c-pizzas" }),
    lugar({ area: "canais", pagina: "conexao", conexao: "con-ifood-caserita" }),
    lugar({ area: "produtos", pagina: "trazer" }),
    lugar({ area: "inicio", pagina: "produto", produto: "p-pizza", bloco: "complementos", grupo: "g-bordas" }),
    lugar({ area: "produtos", agrupar: "praca", filtro: "pausados", ordem: "maior-margem", categoria: "c-bebidas" }),
    lugar({ area: "canais", pagina: "produto", produto: "p-combo", bloco: "canais", conexao: "con-1" }),
    lugar({ produto: "id com espaco e/barra", pagina: "produto" }),
  ];
  for (const caso of casos) assert.deepEqual(idaEVolta(caso), caso, JSON.stringify(caso));
});

test("so o que difere do padrao, na ordem da tabela da conceito", () => {
  assert.equal(
    escreverLugar(lugar({ ordem: "novos", filtro: "fora", bloco: "custo", produto: "p-1", pagina: "produto" })),
    "produto=p-1&bloco=custo&filtro=fora&ordem=novos",
  );
  assert.equal(escreverLugar(lugar({ area: "canais", pagina: "conexao", conexao: "x" })), "area=canais&conexao=x");
  assert.equal(escreverLugar(lugar({ area: "categorias", pagina: "ordem", categoria: "c-1" })), "area=categorias&pagina=ordem&categoria=c-1");
  assert.equal(escreverLugar(lugar({ pagina: "trazer" })), "pagina=trazer");
  assert.equal(
    escreverLugar(lugar({ area: "sabores", lista: "l", grupo: "g", agrupar: "praca", conexao: "c", categoria: "k" })),
    "area=sabores&agrupar=praca&lista=l&grupo=g&categoria=k&conexao=c",
  );
});

test("a entrada de antes ?tab=production abre Producao e sai do endereco", () => {
  assert.equal(lerLugar("?tab=production").area, "producao");
  assert.equal(lerLugar("tab=production").area, "producao");
  assert.equal(lerLugar("?tab=production&area=sabores").area, "sabores");
  assert.equal(lerLugar("?tab=catalog").area, "produtos");
  assert.equal(montarBusca("?tab=production", lerLugar("?tab=production")), "?area=producao");
});

test("valor desconhecido cai no padrao", () => {
  assert.deepEqual(lerLugar("?area=cozinha&ordem=preco&filtro=todos&bloco=foto&agrupar=marca&pagina=ajuda"), LUGAR_PADRAO);
  assert.equal(lerLugar("?bloco=custo").bloco, null, "bloco sem produto aberto");
  assert.equal(lerLugar("?produto=%20%20").produto, null, "id em branco");
  assert.equal(lerLugar(`?produto=${"x".repeat(201)}`).produto, null, "id comprido demais");
  assert.equal(lerLugar("?pagina=produto").pagina, null, "pagina do produto sem produto");
  assert.equal(lerLugar("?pagina=conexao").pagina, null, "pagina da conexao sem conexao");
});

test("o lugar se arruma: cada pagina mora no seu destino", () => {
  assert.equal(normalizarLugar(lugar({ produto: "p-1" })).pagina, "produto");
  assert.equal(normalizarLugar(lugar({ area: "canais", conexao: "c-1" })).pagina, "conexao");
  assert.equal(normalizarLugar(lugar({ pagina: "conexao", conexao: "c-1" })).area, "canais");
  assert.equal(normalizarLugar(lugar({ area: "inicio", pagina: "ordem" })).area, "categorias");
  assert.equal(normalizarLugar(lugar({ area: "sabores", pagina: "trazer" })).area, "produtos");
  assert.equal(normalizarLugar(lugar({ pagina: "trazer", bloco: "nome" })).bloco, null);
  assert.equal(normalizarLugar(lugar({ area: "sabores", conexao: "c-1" })).pagina, null, "conexao fora de Canais nao abre pagina");
});

test("os parametros que nao sao da casa ficam no endereco, depois dos dela", () => {
  assert.equal(montarBusca("?tema=dark&area=inicio&perfil=gerente", lugar({ area: "sabores" })), "?area=sabores&tema=dark&perfil=gerente");
  assert.equal(montarBusca("?tema=dark", LUGAR_PADRAO), "?tema=dark");
  assert.equal(montarBusca("?cor=ce9531&tab=production&produto=p-1", lugar({ area: "producao" })), "?area=producao&cor=ce9531");
});

test("trocar de destino, pagina, produto ou conexao entra no historico; filtro e ordem nao", () => {
  assert.equal(modoDaTroca(LUGAR_PADRAO, lugar({ area: "sabores" })), "push");
  assert.equal(modoDaTroca(LUGAR_PADRAO, lugar({ pagina: "produto", produto: "p-1" })), "push");
  assert.equal(modoDaTroca(lugar({ produto: "p-1", pagina: "produto" }), lugar({ produto: "p-2", pagina: "produto" })), "push");
  assert.equal(modoDaTroca(lugar({ area: "canais" }), lugar({ area: "canais", pagina: "conexao", conexao: "c" })), "push");
  assert.equal(modoDaTroca(LUGAR_PADRAO, lugar({ filtro: "pausados" })), "replace");
  assert.equal(modoDaTroca(LUGAR_PADRAO, lugar({ ordem: "nome" })), "replace");
  assert.equal(modoDaTroca(lugar({ produto: "p-1", pagina: "produto" }), lugar({ produto: "p-1", pagina: "produto", bloco: "preparo" })), "replace");
  assert.equal(baseDoLugar(lugar({ filtro: "falta", ordem: "nome" })), baseDoLugar(LUGAR_PADRAO));
});

test("entrar num destino pelo trilho limpa a visita anterior", () => {
  assert.deepEqual(destinoDaArea("producao"), lugar({ area: "producao" }));
  assert.equal(escreverLugar(destinoDaArea("produtos")), "");
});

/* ---------- o pedido de ir (contrato de ctx.ir) ---------- */

test("o conserto da prontidao com o produto aberto fecha o produto e chega ao grupo", () => {
  const aberto = lugar({ area: "produtos", pagina: "produto", produto: "p-kuat", bloco: "preparo", filtro: "pausados", ordem: "nome" });
  const chegou = lugarDoDestino(aberto, { area: "complementos", grupo: "g9" });
  assert.equal(escreverLugar(chegou), "area=complementos&grupo=g9");
  assert.equal(chegou.produto, null);
  assert.equal(chegou.pagina, null);
  assert.equal(modoDaTroca(aberto, chegou), "push");
  assert.equal(
    escreverLugar(lugarDoDestino(aberto, { area: "produtos", filtro: "falta" })),
    "filtro=falta",
    "a mesma area com o produto aberto tambem fecha o produto: o conserto leva a lista",
  );
});

test("o conserto sai das paginas longas e nao leva filtro, ordem nem categoria de Produtos", () => {
  const ordem = lugar({ area: "categorias", pagina: "ordem", categoria: "c-1" });
  assert.equal(escreverLugar(lugarDoDestino(ordem, { area: "producao" })), "area=producao");
  const trazer = lugar({ area: "produtos", pagina: "trazer" });
  assert.equal(escreverLugar(lugarDoDestino(trazer, { area: "categorias" })), "area=categorias");
  const conexao = lugar({ area: "canais", pagina: "conexao", conexao: "con-1" });
  assert.equal(escreverLugar(lugarDoDestino(conexao, { area: "complementos", grupo: "g9" })), "area=complementos&grupo=g9");
  const filtrado = lugar({ agrupar: "praca", filtro: "pausados", ordem: "maior-preco", categoria: "c-bebidas" });
  assert.equal(escreverLugar(lugarDoDestino(filtrado, { area: "producao" })), "area=producao");
  assert.equal(escreverLugar(lugarDoDestino(filtrado, { area: "canais", conexao: "con-1" })), "area=canais&conexao=con-1");
});

test("o pedido sem area muda so o que nomeia, e o voltar de pagina guarda a linha aberta", () => {
  const filtrado = lugar({ agrupar: "praca", filtro: "pausados", ordem: "maior-preco", categoria: "c-bebidas" });
  assert.deepEqual(lugarDoDestino(filtrado, { filtro: "falta" }), { ...filtrado, filtro: "falta" });
  assert.equal(lugarDoDestino(filtrado, { produto: "p-1" }).filtro, "pausados", "abrir o produto nao limpa a lista de tras");
  const ordem = lugar({ area: "categorias", pagina: "ordem", categoria: "c-1" });
  assert.equal(escreverLugar(lugarDoDestino(ordem, { pagina: null, area: "categorias" })), "area=categorias&categoria=c-1");
  assert.deepEqual(lugarDoDestino(filtrado, { area: undefined, filtro: undefined }), filtrado, "chave indefinida nao apaga nada");
  const completo = lugar({ area: "sabores", lista: "g-metades" });
  assert.deepEqual(lugarDoDestino(filtrado, completo), completo, "o lugar inteiro chega inteiro");
});

/* ---------- o toque no celular ---------- */

const grupo = (id, name, builderRole = "STANDARD") => ({
  id,
  name,
  builderRole,
  pricingMode: builderRole === "HALVES" ? "MAX_OF_SELECTED" : "ADDITIVE",
  minSelected: 0,
  maxSelected: builderRole === "HALVES" ? 2 : 1,
  isRequired: builderRole !== "STANDARD",
  isActive: true,
  modifiers: [],
});
const gruposPorId = new Map([
  ["g-metades", grupo("g-metades", "Metades", "HALVES")],
  ["g-tamanho", grupo("g-tamanho", "Tamanho", "SIZE")],
  ["g-bordas", grupo("g-bordas", "Bordas")],
  ["g-sabores-calzone", grupo("g-sabores-calzone", "Sabores calzone tradicional")],
]);
const espelhoGrupo = (id, papel) => ({ id, nome: id, papel, obrigatorio: papel !== "STANDARD", min: 0, max: 1, opcoes: [] });
const produto = (id, precoCents, montador) => ({
  id,
  nome: id,
  descricao: null,
  fotoUrl: null,
  precoCents,
  vendendo: true,
  etiquetas: [],
  categoriaId: "c-1",
  montador,
});
const vitrine = {
  produtos: [produto("p-pizza", 0, true), produto("p-calzone", 0, false), produto("p-kuat", 1200, false)],
  grupos: new Map([
    ["p-pizza", [espelhoGrupo("g-tamanho", "SIZE"), espelhoGrupo("g-metades", "HALVES"), espelhoGrupo("g-bordas", "STANDARD")]],
    ["p-calzone", [espelhoGrupo("g-sabores-calzone", "STANDARD")]],
    ["p-kuat", []],
  ]),
};
const noProduto = (id, bloco, extra = {}) => ({ pagina: "produto", produto: id, bloco, grupo: null, ...extra });

test("p: com a aba foto abre o produto com o foco em Trocar foto", () => {
  assert.deepEqual(rotearToque({ produto: "p-kuat", parte: "foto" }, vitrine, gruposPorId), noProduto("p-kuat", null, { foco: "produto.foto:p-kuat" }));
});

test("p: com a aba preco vai ao campo Preco; o produto montado vai a Sabores, na lista dele", () => {
  assert.deepEqual(rotearToque({ produto: "p-kuat", parte: "preco" }, vitrine, gruposPorId), noProduto("p-kuat", "nome", { foco: "produto.preco:p-kuat" }));
  assert.deepEqual(rotearToque({ produto: "p-pizza", parte: "preco" }, vitrine, gruposPorId), { ...destinoDaArea("sabores"), lista: "g-metades" });
  assert.deepEqual(
    rotearToque({ produto: "p-calzone", parte: "preco" }, vitrine, gruposPorId),
    { ...destinoDaArea("sabores"), lista: "g-sabores-calzone" },
    "preco zero com lista de sabores pelo nome",
  );
});

test("p: so abre o produto", () => {
  assert.deepEqual(rotearToque({ produto: "p-kuat", parte: "produto" }, vitrine, gruposPorId), noProduto("p-kuat", null));
});

test("g: abre o produto no bloco Complementos com o grupo aberto", () => {
  assert.deepEqual(
    rotearToque({ produto: "p-pizza", parte: "grupo", grupo: "g-bordas" }, vitrine, gruposPorId),
    noProduto("p-pizza", "complementos", { grupo: "g-bordas" }),
  );
});

test("a Abobrinha num grupo de Metades vai a Sabores, na lista dela, com a linha do sabor", () => {
  assert.deepEqual(
    rotearToque({ produto: "p-pizza", parte: "opcao", grupo: "g-metades", opcao: "o-abobrinha" }, vitrine, gruposPorId),
    { ...destinoDaArea("sabores"), lista: "g-metades", foco: "sabores.preco:o-abobrinha" },
  );
});

test("o: no trilho de sabores da loja (montador:grupo:opcao) tambem vai a Sabores", () => {
  assert.deepEqual(
    rotearToque({ produto: "p-calzone", parte: "opcao", grupo: "g-sabores-calzone", opcao: "o-calabresa" }, vitrine, gruposPorId),
    { ...destinoDaArea("sabores"), lista: "g-sabores-calzone", foco: "sabores.preco:o-calabresa" },
  );
});

test("o: noutro grupo abre o produto em Complementos com o grupo e a opcao abertos", () => {
  assert.deepEqual(
    rotearToque({ produto: "p-pizza", parte: "opcao", grupo: "g-bordas", opcao: "o-catupiry" }, vitrine, gruposPorId),
    noProduto("p-pizza", "complementos", { grupo: "g-bordas", foco: "complementos.opcao:o-catupiry" }),
  );
  assert.deepEqual(
    rotearToque({ produto: "p-pizza", parte: "opcao", grupo: "g-tamanho", opcao: "o-grande" }, vitrine, gruposPorId),
    noProduto("p-pizza", "complementos", { grupo: "g-tamanho", foco: "complementos.opcao:o-grande" }),
    "tamanho nunca e sabor",
  );
});

test("v: so volta o celular: o palco nao muda", () => {
  assert.deepEqual(rotearToque({ produto: "p-pizza", parte: "voltar" }, vitrine, gruposPorId), {});
});

test("o destino do toque, aplicado ao lugar, vai e volta pelo endereco", () => {
  const destino = rotearToque({ produto: "p-pizza", parte: "opcao", grupo: "g-metades", opcao: "o-abobrinha" }, vitrine, gruposPorId);
  const { foco, ...semFoco } = destino;
  assert.equal(foco, "sabores.preco:o-abobrinha");
  const chegou = normalizarLugar({ ...lugar({ area: "inicio", pagina: "produto", produto: "p-pizza" }), ...semFoco });
  assert.equal(escreverLugar(chegou), "area=sabores&lista=g-metades");
  assert.deepEqual(idaEVolta(chegou), chegou);
  assert.deepEqual(lugarDoDestino(lugar({ area: "inicio", pagina: "produto", produto: "p-pizza" }), semFoco), chegou);
});

/* ---------- um navegador de verdade (JSDOM) para os ganchos ---------- */

const GLOBAIS = ["window", "document", "navigator", "HTMLElement", "Node", "Event", "IS_REACT_ACT_ENVIRONMENT"];

/** Uma janela por teste, com os globais que o React e os ganchos leem; tudo volta no fim. */
async function janela(t, endereco = "/app/menu") {
  const dom = new JSDOM('<!doctype html><html><body><div id="raiz"></div></body></html>', {
    url: `https://mawall.test${endereco}`,
    pretendToBeVisual: true,
  });
  const valores = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Node: dom.window.Node,
    Event: dom.window.Event,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const antes = new Map(GLOBAIS.map((nome) => [nome, Object.getOwnPropertyDescriptor(globalThis, nome)]));
  for (const nome of GLOBAIS) Object.defineProperty(globalThis, nome, { value: valores[nome], configurable: true, writable: true });
  const raizes = [];
  t.after(async () => {
    for (const raiz of raizes) await React.act(async () => raiz.unmount());
    dom.window.close();
    for (const [nome, descritor] of antes) {
      if (descritor) Object.defineProperty(globalThis, nome, descritor);
      else delete globalThis[nome];
    }
  });
  const { createRoot } = await import("react-dom/client");
  async function montar(Componente, props = {}) {
    const raiz = createRoot(dom.window.document.getElementById("raiz"));
    raizes.push(raiz);
    await React.act(async () => raiz.render(React.createElement(Componente, props)));
    return (novas) => React.act(async () => raiz.render(React.createElement(Componente, novas)));
  }
  return { dom, montar };
}

/** Relogio de mentira so para os prazos da casa (`window.setTimeout`); o do Node segue de verdade. */
function relogioDe(dom) {
  let agora = 0;
  let proximo = 0;
  const prazos = new Map();
  dom.window.setTimeout = (funcao, ms = 0) => {
    proximo += 1;
    prazos.set(proximo, { funcao, quando: agora + Number(ms) });
    return proximo;
  };
  dom.window.clearTimeout = (id) => {
    prazos.delete(id);
  };
  return async function avancar(ms) {
    const alvo = agora + ms;
    for (;;) {
      const vencidos = [...prazos.entries()].filter(([, prazo]) => prazo.quando <= alvo).sort((a, b) => a[1].quando - b[1].quando);
      if (!vencidos.length) break;
      const [id, prazo] = vencidos[0];
      prazos.delete(id);
      agora = prazo.quando;
      await React.act(async () => prazo.funcao());
    }
    agora = alvo;
  };
}

/** Deixa as promessas e os efeitos assentarem (o relogio do Node e de verdade). */
const assentar = () =>
  React.act(async () => {
    await new Promise((fim) => setTimeout(fim, 0));
  });

async function ate(condicao, mensagem) {
  for (let vez = 0; vez < 60 && !condicao(); vez++) await assentar();
  assert.ok(condicao(), mensagem);
}

/* ---------- useLugarDaCasa no navegador ---------- */

function espiarHistorico(dom) {
  const escritas = [];
  const historia = dom.window.history;
  const empurrar = historia.pushState.bind(historia);
  const trocar = historia.replaceState.bind(historia);
  historia.pushState = (estado, titulo, url) => {
    escritas.push(`push ${url}`);
    empurrar(estado, titulo, url);
  };
  historia.replaceState = (estado, titulo, url) => {
    escritas.push(`replace ${url}`);
    trocar(estado, titulo, url);
  };
  return { escritas, empurrar, trocar };
}

async function montarLugar(t, endereco) {
  const { dom, montar } = await janela(t, endereco);
  const espiao = espiarHistorico(dom);
  const sonda = { atual: null };
  function Sonda() {
    sonda.atual = useLugarDaCasa();
    return null;
  }
  await montar(Sonda);
  return { dom, sonda, ...espiao };
}

test("useLugarDaCasa reescreve o endereco ao montar: ?tab=production vira area=producao e o resto fica", async (t) => {
  const { dom, sonda, escritas } = await montarLugar(t, "/app/menu?tab=production&tema=dark");
  assert.equal(sonda.atual.lugar.area, "producao");
  assert.deepEqual(escritas, ["replace /app/menu?area=producao&tema=dark"]);
  assert.equal(dom.window.history.length, 1, "reescrever nao cria entrada");
  assert.equal(dom.window.location.search, "?area=producao&tema=dark");
});

test("useLugarDaCasa: destino entra no historico, filtro troca a entrada, o mesmo lugar nao escreve", async (t) => {
  const { dom, sonda, escritas } = await montarLugar(t, "/app/menu?area=producao&tema=dark");
  assert.deepEqual(escritas, [], "o endereco ja canonico nao e reescrito");
  await React.act(async () => sonda.atual.ir({ area: "sabores" }));
  assert.deepEqual(escritas, ["push /app/menu?area=sabores&tema=dark"]);
  assert.equal(dom.window.history.length, 2);
  await React.act(async () => sonda.atual.ir({ filtro: "pausados" }));
  assert.equal(escritas.at(-1), "replace /app/menu?area=sabores&filtro=pausados&tema=dark");
  assert.equal(dom.window.history.length, 2, "filtro nao cria entrada");
  await React.act(async () => sonda.atual.ir({ filtro: "pausados" }));
  assert.equal(escritas.length, 2, "ir ao lugar de agora nao escreve");
  await React.act(async () => sonda.atual.ir({ filtro: null }, "push"));
  assert.equal(escritas.at(-1), "push /app/menu?area=sabores&tema=dark", "o modo pedido vence o da troca");
  assert.equal(dom.window.history.length, 3);
});

test("useLugarDaCasa: o voltar do navegador muda o lugar; o voltar de outra tela nao", async (t) => {
  const { dom, sonda, empurrar, trocar } = await montarLugar(t, "/app/menu?area=producao&tema=dark");
  await React.act(async () => sonda.atual.ir({ area: "sabores" }));
  assert.equal(sonda.atual.lugar.area, "sabores");
  await React.act(async () => dom.window.history.back());
  await ate(() => sonda.atual.lugar.area === "producao", "o voltar devolve Producao");
  assert.equal(dom.window.location.search, "?area=producao&tema=dark");

  empurrar({}, "", "/app/menu?area=canais");
  await React.act(async () => dom.window.dispatchEvent(new dom.window.PopStateEvent("popstate", { state: {} })));
  assert.equal(sonda.atual.lugar.area, "canais", "popstate no mesmo caminho le o endereco");

  trocar({}, "", "/app/pedidos?area=inicio");
  await React.act(async () => dom.window.dispatchEvent(new dom.window.PopStateEvent("popstate", { state: {} })));
  assert.equal(sonda.atual.lugar.area, "canais", "popstate de outra tela e ignorado");
});

test("useLugarDaCasa: o conserto com o produto aberto chega a area=complementos&grupo=g9, sem produto", async (t) => {
  const { dom, sonda } = await montarLugar(t, "/app/menu?filtro=pausados");
  await React.act(async () => sonda.atual.ir({ pagina: "produto", produto: "p-kuat" }));
  assert.equal(dom.window.location.search, "?produto=p-kuat&filtro=pausados");
  await React.act(async () => sonda.atual.ir({ area: "complementos", grupo: "g9" }));
  assert.equal(dom.window.location.search, "?area=complementos&grupo=g9");
  assert.equal(sonda.atual.lugar.produto, null);
});

test("useLugarDaCasa escreve pela historia do painel: a entrada nova leva o marcador dele", async (t) => {
  const { dom, montar } = await janela(t, "/app/menu?area=producao");
  const rastro = retainWorkspaceHistory(dom.window);
  t.after(() => rastro.release());
  const sonda = { atual: null };
  function Sonda() {
    sonda.atual = useLugarDaCasa();
    return null;
  }
  await montar(Sonda);
  const antes = rastro.entry(dom.window.history.state);
  await React.act(async () => sonda.atual.ir({ area: "sabores" }));
  const depois = rastro.entry(dom.window.history.state);
  assert.ok(antes !== null && depois === antes + 1, `entrada ${antes} -> ${depois}`);
});

/* ---------- o selo do resumo (puro) ---------- */

test("o selo: falha de qualquer fonte e bad; a nova tentativa nao melhora o selo antes da resposta", () => {
  const base = { podeEditar: true, gravando: false, falhas: 0, rascunhos: 0 };
  assert.equal(estadoDoSelo(base), "ok");
  assert.equal(estadoDoSelo({ ...base, falhas: 1 }), "bad");
  assert.equal(estadoDoSelo({ ...base, rascunhos: 1 }), "warn");
  assert.equal(estadoDoSelo({ ...base, falhas: 1, gravando: true }), "busy");
  assert.equal(estadoDoSelo({ ...base, podeEditar: false, falhas: 1 }), "muted");
  assert.equal(estadoDoSelo({ ...base, antes: "bad" }), "bad", "a falha apagada pela nova tentativa segura o bad ate a resposta");
  assert.equal(estadoDoSelo({ ...base, antes: "warn" }), "warn");
  assert.equal(estadoDoSelo({ ...base, antes: "ok", falhas: 1 }), "bad", "falha nova nunca se esconde");
  assert.equal(estadoDoSelo({ ...base, antes: "warn", falhas: 1 }), "bad");
  assert.equal(estadoDoSelo({ ...base, antes: "ok" }), "ok");
});

test("as falhas a vista somam produto, catalogo (lote de catalogo incluso), lote, pagina e Desfazer", () => {
  const falhas = falhasAVista({
    produtos: { errorKeys: ["p1:price"], hasErrors: true },
    catalogo: { errorKeys: ["modifier:o1:lote"], hasErrors: true },
    lote: { errorKeys: ["pause:p2"], hasErrors: true },
    pagina: { errorKeys: ["move:p3"], hasErrors: true },
    entradas: [
      { id: 7, kind: "bulk", status: "failed" },
      { id: 8, kind: "catalog", status: "failed" },
      { id: 9, kind: "price", status: "failed" },
      { id: 10, kind: "bulk", status: "done" },
      { id: 11, kind: "catalog", status: "refused" },
    ],
  });
  assert.deepEqual(falhas, ["produto:p1:price", "catalogo:modifier:o1:lote", "lote:pause:p2", "pagina:move:p3", "desfazer:7", "desfazer:8"]);
  assert.equal(estadoDoSelo({ podeEditar: true, gravando: false, falhas: falhas.length, rascunhos: 0 }), "bad");
  assert.deepEqual(falhasAVista({ produtos: { hasErrors: true }, catalogo: {} }), ["produto"], "sem chave, o nome da fonte");
  assert.deepEqual(falhasAVista({ produtos: {}, catalogo: {}, lote: { errorKeys: [] }, pagina: { errorKeys: [] } }), []);
});

test("o resultado do lote: so os recusados pelo servidor; quem ficou de fora e a validacao nao contam", () => {
  const p = (id, isActive = true) => ({ id, name: id, isActive });
  const produtos = [p("p1"), p("p2"), p("p3", false)];
  const recusa = (count) => ({ key: LINHA_DA_RECUSA_DO_LOTE, params: { count, names: "x", reason: "Sem rede" }, tone: "bad" });
  assert.deepEqual(resultadoDoLote("servidor", produtos, { keepIds: ["p3", "p2"], lines: [recusa(1)] }), {
    recusados: ["p2"],
    aceitos: ["p1"],
    motivo: "Sem rede",
  });
  assert.deepEqual(resultadoDoLote("servidor", produtos, { keepIds: ["p3"], lines: [] }), { recusados: [], aceitos: ["p1", "p2"], motivo: "" });
  assert.deepEqual(resultadoDoLote("um-por-um", produtos, { keepIds: ["p1"], lines: [recusa(1)] }), {
    recusados: ["p1"],
    aceitos: ["p2", "p3"],
    motivo: "Sem rede",
  });
  assert.equal(
    resultadoDoLote("um-por-um", produtos, { keepIds: ["p1"], lines: [{ key: "cardapio.reajuste.zeroed", params: { count: 1 }, tone: "bad" }] }),
    null,
    "zeraria o preco: nada foi enviado",
  );
  assert.equal(resultadoDoLote("servidor", produtos, null), null, "o lote que nem comecou");
});

test("o rumo da saida: espera gravando ate 2 s, pergunta com falha ou rascunho, dentro so o rascunho segura", () => {
  const fora = { fora: true, ocupado: false, falhas: 0, rascunhos: 0 };
  assert.equal(rumoDaSaida(fora), "seguir");
  assert.equal(rumoDaSaida({ ...fora, ocupado: true }), "esperar");
  assert.equal(rumoDaSaida({ ...fora, ocupado: true, venceu: true }), "seguir", "passados os 2 s sem falha, segue");
  assert.equal(rumoDaSaida({ ...fora, ocupado: true, venceu: true, falhas: 1 }), "perguntar");
  assert.equal(rumoDaSaida({ ...fora, falhas: 1 }), "perguntar");
  assert.equal(rumoDaSaida({ ...fora, rascunhos: 1 }), "perguntar");
  assert.equal(rumoDaSaida({ ...fora, fora: false, falhas: 1 }), "seguir", "andar dentro do Cardapio nao perde a falha");
  assert.equal(rumoDaSaida({ ...fora, fora: false, rascunhos: 1 }), "perguntar");
  assert.equal(ESPERA_DA_SAIDA_MS, 2000);
  assert.equal(ESPERA_DO_SELO_MS, 400);
});

test("andar dentro da casa: so a ida que troca a pagina passa pela guarda (o rascunho desmontaria); quem ja perguntou vai direto", () => {
  const produtos = lugar({ area: "produtos" });
  const aberto = lugar({ area: "produtos", pagina: "produto", produto: "p1" });
  const ordem = lugar({ area: "categorias", pagina: "ordem", categoria: "c-1" });
  /* Troca a pagina: o trilho, abrir e fechar o produto, o Proximo, a pagina da conexao. */
  assert.equal(idaPassaPelaGuarda(produtos, { area: "sabores" }), true, "o trilho");
  assert.equal(idaPassaPelaGuarda(ordem, { area: "produtos" }), true, "o trilho com a ordem aberta");
  assert.equal(idaPassaPelaGuarda(ordem, { pagina: null, area: "categorias", categoria: "c-1" }), true, "o voltar da Ordem");
  assert.equal(idaPassaPelaGuarda(aberto, { pagina: null, produto: null, bloco: null }), true, "fechar o produto");
  assert.equal(idaPassaPelaGuarda(aberto, { pagina: "produto", produto: "p2" }), true, "o Proximo");
  assert.equal(idaPassaPelaGuarda(aberto, { area: "canais", pagina: "conexao", conexao: "ifood-caserita", produto: null }), true, "Ver se chegou");
  /* Fica na mesma pagina: filtro, ordem, bloco, secao. */
  assert.equal(idaPassaPelaGuarda(produtos, { filtro: "pausados" }), false, "o filtro");
  assert.equal(idaPassaPelaGuarda(aberto, { bloco: "custo" }), false, "a parte do produto");
  assert.equal(idaPassaPelaGuarda(ordem, { categoria: "c-2" }), false, "a secao da Ordem (a pagina tem a trava dela)");
  /* Quem ja perguntou no lugar (o Descartar da Ordem, o andar do produto aberto, a troca de loja). */
  assert.equal(idaPassaPelaGuarda(ordem, { area: "produtos" }, { jaPerguntou: true }), false);
  assert.equal(idaPassaPelaGuarda(aberto, { pagina: null, produto: null }, { modo: "push", jaPerguntou: true }), false);
  /* A casa liga o seu `ir` a guarda de verdade pelo gancho que o teste seguinte monta (o comportamento
     do produto aberto, que pergunta antes de virar e destrava depois, mora no teste de Produtos). */
  const fonteDaCasaAqui = readFileSync(new URL("../features/cardapio/casa/CardapioCasa.tsx", import.meta.url), "utf8");
  assert.match(fonteDaCasaAqui, /const ir = useIrPelaGuarda\(lugarAgora, irAgora, gravacao\.andar\);/);
  /* O Descartar da Ordem que nao pergunta duas vezes e provado por comportamento em
     cardapio-casa-categorias.test.mjs (a casa falsa guarda [destino, opcoes] e afirma jaPerguntou). */
});

test("Ver se chegou: a pagina da conexao no resultado, fechando o produto (mora na rota: a coluna tambem pede)", () => {
  const pedidos = [];
  irAoResultado((destino, opcoes) => pedidos.push([destino, opcoes]), "ifood-caserita");
  assert.deepEqual(pedidos, [[{ area: "canais", pagina: "conexao", conexao: "ifood-caserita", produto: null }, { modo: "push", chegada: { foco: "canais.resultado:ifood-caserita" } }]]);
  assert.equal(focoDoResultado("x"), "canais.resultado:x");
  /* De dentro do produto aberto, a ida chega a pagina da conexao (sem produto: null, o endereco voltaria ao produto). */
  const aberto = lugar({ area: "produtos", pagina: "produto", produto: "p8" });
  const depois = lugarDoDestino(aberto, pedidos[0][0]);
  assert.deepEqual([depois.area, depois.pagina, depois.conexao, depois.produto], ["canais", "conexao", "ifood-caserita", null]);
});

test("os nomes da pergunta de saida: um por coisa, sem repetir, de cada fonte", () => {
  const entradas = [
    { id: 7, kind: "bulk", productId: "", productName: "", bulk: { action: "pause", items: [{ productName: "Suco" }, { productName: "Kuat 2 litros" }] } },
  ];
  const nomes = nomesDasFalhas(
    ["produto:p1:price", "produto:p1:description", "lote:pause:p2", "catalogo:modifier:o1:lote", "catalogo:category:c1:isActive", "pagina:move:p9", "desfazer:7"],
    {
      produtos: [
        { id: "p1", name: "Kuat 2 litros" },
        { id: "p2", name: "Agua 500 ml" },
      ],
      categorias: [{ id: "c1", name: "Bebidas" }],
      pracas: [],
      grupos: [{ id: "g1", name: "Bordas", modifiers: [{ id: "o1", name: "Catupiry" }] }],
      entradas,
      pagina: (chave) => (chave === "move:p9" ? "Pizza grande" : null),
    },
  );
  assert.deepEqual(nomes, ["Kuat 2 litros", "Agua 500 ml", "Catupiry", "Bebidas", "Pizza grande", "Suco"]);
});

test("tentar de novo: a mesma funcao uma vez so, na ordem, com reserva para quem nao registrou", async () => {
  const tentativas = criarTentativas();
  const feitas = [];
  const lote = () => feitas.push("lote");
  tentativas.registrar("lote:pause:p1", lote);
  tentativas.registrar("lote:pause:p2", lote);
  const soltarVelha = tentativas.registrar("produto:p1:price", () => feitas.push("velha"));
  tentativas.registrar("produto:p1:price", () => feitas.push("preco"));
  soltarVelha();
  assert.equal(tentativas.rodar(["produto:p9:name"]), null, "nada para tentar");
  await tentativas.rodar(["lote:pause:p1", "lote:pause:p2", "produto:p1:price", "desfazer:3"], (chave) =>
    chave === "desfazer:3" ? () => feitas.push("desfazer") : null,
  );
  assert.deepEqual(feitas, ["lote", "preco", "desfazer"], "soltar o registro velho nao apaga o novo");
});

/* ---------- a gravacao da casa montada: selo, lote, catalogo, pagina e saida ---------- */

const PRODUTOS = [
  { id: "p1", name: "Kuat 2 litros", isActive: true },
  { id: "p2", name: "Agua 500 ml", isActive: true },
  { id: "p3", name: "Suco", isActive: false },
];
const GRUPOS = new Map([["g1", { id: "g1", name: "Bordas", modifiers: [{ id: "o1", name: "Catupiry" }] }]]);
const ACOES_LIMPAS = { saving: false, errorKeys: [], hasErrors: false };

/** O gancho de lote de mentira: cada chamada devolve a proxima resposta da fila. */
function loteFalso(respostas = []) {
  const chamadas = [];
  const responder = async (acao, produtos) => {
    chamadas.push(`${acao}:${produtos.map((item) => item.id).join(",")}`);
    return respostas.shift() ?? { keepIds: [], lines: [] };
  };
  return { chamadas, bulk: { enabled: true, busy: null, undoNotice: null, runServer: responder, runMany: responder, undo: async () => false } };
}

const recusaDoLote = (ids) => ({
  keepIds: ids,
  lines: [{ key: LINHA_DA_RECUSA_DO_LOTE, params: { count: ids.length, names: "x", reason: "Sem rede" }, tone: "bad" }],
});

/** O catalogo de mentira, com o `setError` de verdade (o embrulho marca a recusa por ele). */
function useCatalogoFalso(patchMany) {
  const [erros, setErros] = React.useState({});
  const setError = React.useCallback(
    (chave, mensagem) =>
      setErros((antes) => {
        const proximo = { ...antes };
        if (mensagem) proximo[chave] = mensagem;
        else delete proximo[chave];
        return proximo;
      }),
    [],
  );
  const clearErrors = React.useCallback(() => setErros((antes) => (Object.keys(antes).length ? {} : antes)), []);
  const errorKeys = Object.keys(erros);
  return { saving: false, errorKeys, hasErrors: errorKeys.length > 0, setError, clearErrors, messageOf: () => "Nao deu", patchMany, undo: async () => false };
}

function paginaFalsa(move) {
  const nada = async () => ({ ok: true, value: true });
  return { enabled: true, isBusy: () => false, createProduct: nada, duplicate: nada, move, addCategory: nada, addOption: nada };
}

async function montarGravacao(t, { endereco = "/app/menu", relogio = false } = {}) {
  const { dom, montar } = await janela(t, endereco);
  const avancar = relogio ? relogioDe(dom) : null;
  const sonda = { atual: null };
  function Sonda({ acoes = ACOES_LIMPAS, lote, patchMany, move, entradas = [], desfazer = async () => true, historico }) {
    const [tentativas] = React.useState(criarTentativas);
    const raiz = React.useRef(null);
    const catalogoFalso = useCatalogoFalso(patchMany ?? (async () => null));
    const bulk = useLoteDaCasa(lote ?? loteFalso().bulk, PRODUTOS, tentativas, historico);
    const catalog = useCatalogoDaCasa(catalogoFalso, tentativas, historico);
    const pagina = usePaginaDaCasa(paginaFalsa(move ?? (async () => ({ ok: true, value: true }))), tentativas);
    const casa = useGravacaoDaCasa({
      pode: { editar: true },
      /* As acoes de mentira desistem caladas; quem quer ver o "Sair sem salvar" limpar passa o proprio clearErrors. */
      actions: { clearErrors: () => undefined, ...acoes },
      catalog,
      bulk,
      pagina,
      entradas,
      raiz,
      lente: null,
      tentativas,
      desfazer,
      nomes: { produtos: PRODUTOS, categorias: [], pracas: [], grupos: GRUPOS },
    });
    sonda.atual = { ...casa, bulk, catalog, pagina };
    return null;
  }
  const props = {};
  const desenharCru = await montar(Sonda, props);
  const desenhar = (novas) => desenharCru({ ...props, ...novas });
  /* A guarda da troca de marca entra num microtask depois dos efeitos. */
  await assentar();
  return { dom, sonda, desenhar, avancar, Sonda };
}

test("lote com 1 recusa: o selo diz Nao foi salvo; a recusa sai quando o produto passa no lote seguinte", async (t) => {
  const { bulk, chamadas } = loteFalso([recusaDoLote(["p3", "p2"]), { keepIds: [], lines: [] }]);
  const { sonda, desenhar } = await montarGravacao(t);
  await desenhar({ lote: bulk });
  await React.act(async () => {
    await sonda.atual.bulk.runServer("pause", PRODUTOS);
  });
  assert.deepEqual(sonda.atual.gravacao.falhas, ["lote:pause:p2"]);
  assert.equal(sonda.atual.gravacao.estado, "bad");
  assert.equal(sonda.atual.bulk.errorOf("p2"), "Sem rede");
  await React.act(async () => {
    await sonda.atual.bulk.runServer("pause", [PRODUTOS[1]]);
  });
  assert.deepEqual(sonda.atual.gravacao.falhas, []);
  assert.equal(sonda.atual.gravacao.estado, "ok");
  assert.deepEqual(chamadas, ["pause:p1,p2,p3", "pause:p2"]);
});

test("lote que zeraria o preco nao marca nada; clearErrors esquece quem desistiu", async (t) => {
  const { bulk } = loteFalso([
    { keepIds: ["p1"], lines: [{ key: "cardapio.reajuste.zeroed", params: { count: 1, names: "x" }, tone: "bad" }] },
    recusaDoLote(["p1", "p2"]),
  ]);
  const { sonda, desenhar } = await montarGravacao(t);
  await desenhar({ lote: bulk });
  await React.act(async () => {
    await sonda.atual.bulk.runMany("price", PRODUTOS.slice(0, 2), () => 0);
  });
  assert.deepEqual(sonda.atual.gravacao.falhas, [], "nada foi enviado");
  await React.act(async () => {
    await sonda.atual.bulk.runMany("price", PRODUTOS.slice(0, 2), () => 900);
  });
  assert.deepEqual(sonda.atual.gravacao.falhas, ["lote:price:p1", "lote:price:p2"]);
  await React.act(async () => sonda.atual.bulk.clearErrors(["p1"]));
  assert.deepEqual(sonda.atual.gravacao.falhas, ["lote:price:p2"]);
  await React.act(async () => sonda.atual.bulk.clearErrors());
  assert.deepEqual(sonda.atual.gravacao.falhas, []);
});

test("lote de catalogo (Pausar os 5) com recusa acende o selo pelo setError do catalogo", async (t) => {
  const item = { entity: "modifier", id: "o1", groupId: "g1", name: "Catupiry", before: { isAvailable: true }, after: { isAvailable: false } };
  let vez = 0;
  const patchMany = async (items) => {
    vez += 1;
    return vez === 1
      ? { done: [], failed: items, reason: "Recusou", names: "Catupiry" }
      : { done: items, failed: [], reason: null, names: "" };
  };
  const { sonda, desenhar } = await montarGravacao(t);
  await desenhar({ patchMany });
  await React.act(async () => {
    await sonda.atual.catalog.patchMany([item], { key: "cardapio.history.x", params: {} });
  });
  assert.deepEqual(sonda.atual.gravacao.falhas, ["catalogo:modifier:o1:lote"]);
  assert.equal(sonda.atual.gravacao.estado, "bad");
  await React.act(async () => {
    await sonda.atual.catalog.patchMany([item], { key: "cardapio.history.x", params: {} });
  });
  assert.deepEqual(sonda.atual.gravacao.falhas, [], "o item passou no lote seguinte");
});

test("acao de pagina: o selo conta a gravacao (Salvando depois de 400 ms) e a recusa (mover deu 500)", async (t) => {
  let soltar;
  const move = () => new Promise((fim) => (soltar = fim));
  const { sonda, desenhar, avancar } = await montarGravacao(t, { relogio: true });
  await desenhar({ move });
  let pedido;
  await React.act(async () => {
    pedido = sonda.atual.pagina.move(PRODUTOS[0], ["p1", "p2"], 1);
  });
  assert.equal(sonda.atual.pagina.saving, true);
  assert.equal(sonda.atual.gravacao.estado, "ok", "antes dos 400 ms o selo nao muda");
  await avancar(ESPERA_DO_SELO_MS);
  assert.equal(sonda.atual.gravacao.estado, "busy", "a ordem gravando e gravacao");
  await React.act(async () => {
    soltar({ ok: false, error: "Nao deu para mudar a ordem." });
    await pedido;
  });
  assert.equal(sonda.atual.pagina.saving, false);
  assert.deepEqual(sonda.atual.gravacao.falhas, ["pagina:move:p1"]);
  assert.equal(sonda.atual.gravacao.estado, "bad");
  assert.equal(sonda.atual.pagina.nameOf("move:p1"), "Kuat 2 litros");
});

test("a nova tentativa apaga a falha antes de enviar e o selo segue Nao foi salvo ate a resposta", async (t) => {
  const { sonda, desenhar, avancar } = await montarGravacao(t, { relogio: true });
  await desenhar({ acoes: { saving: false, errorKeys: ["p1:price"], hasErrors: true } });
  assert.equal(sonda.atual.gravacao.estado, "bad");
  await desenhar({ acoes: { saving: true, errorKeys: [], hasErrors: false } });
  assert.equal(sonda.atual.gravacao.estado, "bad", "nunca Tudo salvo antes da resposta");
  await avancar(ESPERA_DO_SELO_MS);
  assert.equal(sonda.atual.gravacao.estado, "busy");
  await desenhar({ acoes: ACOES_LIMPAS });
  assert.equal(sonda.atual.gravacao.estado, "ok", "so a resposta boa devolve o ok");
});

test("o Desfazer de lote que falhou acende o selo e Tentar de novo desfaz a mesma entrada", async (t) => {
  const entrada = { id: 7, at: Date.now(), kind: "bulk", productId: "", productName: "", status: "failed", before: {}, after: {}, bulk: { action: "pause", items: [{ productId: "p1", productName: "Kuat 2 litros", before: {}, after: {} }] } };
  const desfeitas = [];
  const { sonda, desenhar } = await montarGravacao(t);
  await desenhar({ entradas: [entrada], desfazer: async (item) => desfeitas.push(item.id) });
  assert.deepEqual(sonda.atual.gravacao.falhas, ["desfazer:7"]);
  assert.equal(sonda.atual.gravacao.estado, "bad");
  let saiu = 0;
  await React.act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  assert.equal(saiu, 0);
  assert.deepEqual(sonda.atual.gravacao.saida.nomes, ["Kuat 2 litros"]);
  await React.act(async () => sonda.atual.gravacao.saida.tentarDeNovo());
  await assentar();
  assert.deepEqual(desfeitas, [7]);
});

test("sair pelo trilho do app com falha: a pergunta abre presa ao selo e so Sair sem salvar sai", async (t) => {
  const { sonda, desenhar } = await montarGravacao(t);
  await desenhar({ acoes: { saving: false, errorKeys: ["p1:price"], hasErrors: true } });
  let saiu = 0;
  await React.act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  assert.equal(saiu, 0, "a falha segura a saida");
  const saida = sonda.atual.gravacao.saida;
  assert.ok(saida !== null, "a pergunta de saida abriu");
  assert.equal(saida.motivo, "falha");
  assert.deepEqual(saida.falhas, ["produto:p1:price"]);
  assert.deepEqual(saida.nomes, ["Kuat 2 litros"]);
  await React.act(async () => sonda.atual.gravacao.saida.ficar());
  assert.ok(sonda.atual.gravacao.saida === null, "Continuar fecha a pergunta");
  assert.equal(saiu, 0);
  await React.act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  await React.act(async () => sonda.atual.gravacao.saida.sair());
  assert.equal(saiu, 1, "Sair sem salvar segue o pedido");
  assert.ok(sonda.atual.gravacao.saida === null);
});

test("sair gravando espera e diz Terminando de salvar; segue quando a gravacao passa", async (t) => {
  const { sonda, desenhar, avancar } = await montarGravacao(t, { relogio: true });
  await desenhar({ acoes: { saving: true, errorKeys: [], hasErrors: false } });
  let saiu = 0;
  await React.act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  assert.equal(saiu, 0);
  assert.equal(sonda.atual.gravacao.terminando, true);
  assert.equal(sonda.atual.gravacao.estado, "busy", "Terminando de salvar no selo, sem esperar os 400 ms");
  await avancar(500);
  assert.equal(saiu, 0);
  await desenhar({ acoes: ACOES_LIMPAS });
  assert.equal(saiu, 1, "a gravacao passou: a saida segue");
  assert.equal(sonda.atual.gravacao.terminando, false);
});

test("sair gravando: passados os 2 s a saida segue; se a gravacao falhar antes, pergunta", async (t) => {
  const { sonda, desenhar, avancar } = await montarGravacao(t, { relogio: true });
  await desenhar({ acoes: { saving: true, errorKeys: [], hasErrors: false } });
  let saiu = 0;
  await React.act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  await avancar(ESPERA_DA_SAIDA_MS - 10);
  assert.equal(saiu, 0);
  await avancar(20);
  assert.equal(saiu, 1, "o clique nao se perde");

  await React.act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  assert.equal(sonda.atual.gravacao.terminando, true);
  await desenhar({ acoes: { saving: false, errorKeys: ["p2:price"], hasErrors: true } });
  assert.equal(saiu, 1);
  assert.equal(sonda.atual.gravacao.saida?.motivo, "falha", "a gravacao que falhou vira a pergunta");
});

test("Tentar de novo da pergunta refaz o lote recusado e, passando, a saida segue", async (t) => {
  const { bulk, chamadas } = loteFalso([recusaDoLote(["p2"]), { keepIds: [], lines: [] }]);
  const { sonda, desenhar } = await montarGravacao(t);
  await desenhar({ lote: bulk });
  await React.act(async () => {
    await sonda.atual.bulk.runServer("pause", PRODUTOS.slice(0, 2));
  });
  let saiu = 0;
  await React.act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  assert.deepEqual(sonda.atual.gravacao.saida.nomes, ["Agua 500 ml"]);
  await React.act(async () => sonda.atual.gravacao.saida.tentarDeNovo());
  await ate(() => saiu === 1, "o lote passou e a saida seguiu");
  assert.deepEqual(chamadas, ["pause:p1,p2", "pause:p2"], "so o recusado volta, com o produto de agora");
  assert.deepEqual(sonda.atual.gravacao.falhas, []);
});

test("Tentar de novo sem nada para tentar fica e fecha a pergunta", async (t) => {
  const { sonda, desenhar } = await montarGravacao(t);
  await desenhar({ acoes: { saving: false, errorKeys: ["p1:name"], hasErrors: true } });
  let saiu = 0;
  await React.act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  await React.act(async () => sonda.atual.gravacao.saida.tentarDeNovo());
  assert.ok(sonda.atual.gravacao.saida === null);
  assert.equal(saiu, 0);
  let tentou = 0;
  await React.act(async () => {
    sonda.atual.gravacao.registrarTentativa("produto:p1:name", () => {
      tentou += 1;
    });
  });
  await React.act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  await React.act(async () => sonda.atual.gravacao.saida.tentarDeNovo());
  await assentar();
  assert.equal(tentou, 1, "o campo que registrou tenta de novo");
});

test("trocar de marca com falha pergunta pela casa; sem falha troca na hora", async (t) => {
  const { sonda, desenhar } = await montarGravacao(t);
  let trocou = 0;
  await React.act(async () => askBrandSwitch(() => (trocou += 1)));
  assert.equal(trocou, 1, "sem falha nem rascunho a troca segue");
  await desenhar({ acoes: { saving: false, errorKeys: ["p1:price"], hasErrors: true } });
  await React.act(async () => askBrandSwitch(() => (trocou += 1)));
  assert.equal(trocou, 1);
  assert.equal(sonda.atual.gravacao.saida?.motivo, "falha");
  await React.act(async () => sonda.atual.gravacao.saida.sair());
  assert.equal(trocou, 2);
});

test("quem segura a troca de marca pergunta antes da casa, o ultimo registrado primeiro; o seguir dele vai pela regra da casa", async (t) => {
  const { sonda, desenhar, avancar } = await montarGravacao(t, { relogio: true });
  const chamados = [];
  let guardado = null;
  let soltarA;
  let soltarB;
  await React.act(async () => {
    soltarA = sonda.atual.gravacao.segurarTroca((seguir) => {
      chamados.push("a");
      guardado = seguir;
      return true;
    });
    soltarB = sonda.atual.gravacao.segurarTroca(() => {
      chamados.push("b");
      return false;
    });
  });
  let trocou = 0;
  await desenhar({ acoes: { saving: true, errorKeys: [], hasErrors: false } });
  await React.act(async () => askBrandSwitch(() => (trocou += 1)));
  assert.deepEqual(chamados, ["b", "a"], "o ultimo registrado e chamado primeiro; quem devolve false passa a vez");
  assert.equal(trocou, 0, "segurou: nada troca");
  assert.equal(sonda.atual.gravacao.terminando, false, "segurou: a casa nem comeca a esperar");

  await React.act(async () => guardado());
  assert.equal(sonda.atual.gravacao.terminando, true, "o seguir dele vai pela guarda da casa: gravando, espera");
  await avancar(ESPERA_DA_SAIDA_MS + 10);
  assert.equal(trocou, 1, "passados os 2 s a troca segue");

  await desenhar({ acoes: { saving: false, errorKeys: ["p1:price"], hasErrors: true } });
  await React.act(async () => askBrandSwitch(() => (trocou += 1)));
  assert.ok(sonda.atual.gravacao.saida === null, "segurou de novo: a pergunta da casa nao abre");
  await React.act(async () => guardado());
  assert.equal(sonda.atual.gravacao.saida?.motivo, "falha", "com falha o seguir dele cai na pergunta da casa");
  await React.act(async () => sonda.atual.gravacao.saida.ficar());
  assert.equal(trocou, 1);

  await React.act(async () => {
    soltarA();
    soltarB();
  });
  await desenhar({ acoes: ACOES_LIMPAS });
  const antes = chamados.length;
  await React.act(async () => askBrandSwitch(() => (trocou += 1)));
  assert.equal(chamados.length, antes, "sem registro ninguem e chamado");
  assert.equal(trocou, 2, "sem falha nem gravacao a troca segue na hora");
});

test("rascunho e editor de antes sujo perguntam Descartar; dentro do Cardapio a falha nao segura", async (t) => {
  const { sonda, desenhar } = await montarGravacao(t);
  let soltar;
  await React.act(async () => {
    soltar = sonda.atual.rascunhos.registrar("ficha:p1", { key: "cardapio.casa.estado.semEstoque" });
  });
  assert.equal(sonda.atual.gravacao.estado, "warn");
  let saiu = 0;
  await React.act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  assert.equal(sonda.atual.gravacao.saida?.motivo, "rascunho");
  assert.equal(sonda.atual.gravacao.saida.rascunhos.length, 1);
  await React.act(async () => sonda.atual.gravacao.saida.sair());
  assert.equal(saiu, 1, "Descartar segue");
  await React.act(async () => soltar());

  await desenhar({ acoes: { saving: false, errorKeys: ["p1:price"], hasErrors: true } });
  let andou = 0;
  await React.act(async () => sonda.atual.navegacao.request(() => (andou += 1)));
  assert.equal(andou, 1, "andar dentro do Cardapio nao perde a falha: segue");
  await desenhar({ acoes: ACOES_LIMPAS });
  let sujo = true;
  const tirar = sonda.atual.navegacao.register(() => ({ dirty: sujo, busy: false }));
  await React.act(async () => sonda.atual.navegacao.request(() => (andou += 1)));
  assert.equal(andou, 1);
  assert.equal(sonda.atual.gravacao.saida?.motivo, "rascunho", "o editor de antes sujo pergunta pela casa");
  sujo = false;
  tirar();
  await React.act(async () => sonda.atual.gravacao.saida.ficar());
});

/* ---------- as costuras da etapa D (revisao D): a guarda dentro da casa e as falhas por fora ---------- */

test("o ir da casa passa pela guarda de verdade: com rascunho, a troca de pagina pergunta antes e o lugar nao muda; a mesma pagina e o jaPerguntou vao direto", async (t) => {
  const { montar } = await janela(t, "/app/menu?area=categorias&pagina=ordem&categoria=c1");
  const sonda = { atual: null };
  function Sonda() {
    const [tentativas] = React.useState(criarTentativas);
    const raiz = React.useRef(null);
    const catalogo = useCatalogoFalso(async () => null);
    const bulk = useLoteDaCasa(loteFalso().bulk, PRODUTOS, tentativas);
    const catalog = useCatalogoDaCasa(catalogo, tentativas);
    const pagina = usePaginaDaCasa(paginaFalsa(async () => ({ ok: true, value: true })), tentativas);
    const casa = useGravacaoDaCasa({
      pode: { editar: true },
      actions: { ...ACOES_LIMPAS, clearErrors: () => undefined },
      catalog,
      bulk,
      pagina,
      entradas: [],
      raiz,
      lente: null,
      tentativas,
      desfazer: async () => true,
      nomes: { produtos: PRODUTOS, categorias: [], pracas: [], grupos: GRUPOS },
    });
    /* O ir da casa como o CardapioCasa monta: o lugar do ultimo pedido, a ida no endereco e a guarda. */
    const { lugar, ir: irNaRota } = useLugarEChegadaDaCasa();
    const lugarAgora = React.useRef(lugar);
    lugarAgora.current = lugar;
    const irAgora = React.useCallback(
      (destino, opcoes) => {
        const troca = irNaRota(destino, opcoes);
        if (troca) lugarAgora.current = troca.depois;
      },
      [irNaRota],
    );
    const ir = useIrPelaGuarda(lugarAgora, irAgora, casa.gravacao.andar);
    sonda.atual = { ...casa, lugar, ir };
    return null;
  }
  await montar(Sonda);
  await assentar();
  assert.equal(sonda.atual.lugar.pagina, "ordem");
  let soltar;
  await React.act(async () => {
    soltar = sonda.atual.rascunhos.registrar("ordem:c1", { key: "cardapio.casa.categorias.ordem.rascunho" });
  });
  await React.act(async () => sonda.atual.ir({ area: "produtos" }));
  assert.equal(sonda.atual.gravacao.saida?.motivo, "rascunho", "o trilho com a ordem em rascunho pergunta antes");
  assert.equal(sonda.atual.gravacao.saida.fora, false);
  assert.equal(sonda.atual.lugar.pagina, "ordem", "e o lugar nao mudou: a pergunta vem antes");
  await React.act(async () => sonda.atual.gravacao.saida.ficar());
  assert.equal(sonda.atual.lugar.pagina, "ordem", "Continuar editando fica");
  await React.act(async () => sonda.atual.ir({ categoria: "c2" }));
  assert.equal(sonda.atual.lugar.categoria, "c2", "a secao da Ordem fica na mesma pagina: vai direto");
  assert.ok(sonda.atual.gravacao.saida === null, "sem pergunta");
  await React.act(async () => sonda.atual.ir({ area: "produtos" }));
  await React.act(async () => sonda.atual.gravacao.saida.sair());
  assert.deepEqual([sonda.atual.lugar.area, sonda.atual.lugar.pagina], ["produtos", null], "Descartar segue a ida pedida");
  await React.act(async () => sonda.atual.ir({ area: "sabores" }, { jaPerguntou: true }));
  assert.equal(sonda.atual.lugar.area, "sabores", "quem ja perguntou no lugar vai direto, mesmo com o rascunho registrado");
  assert.ok(sonda.atual.gravacao.saida === null);
  await React.act(async () => sonda.atual.ir({ area: "inicio" }));
  assert.equal(sonda.atual.gravacao.saida?.motivo, "rascunho", "sem o jaPerguntou, a guarda pergunta de novo");
  assert.equal(sonda.atual.lugar.area, "sabores");
  await React.act(async () => sonda.atual.gravacao.saida.ficar());
  await React.act(async () => soltar());
});

test("a pergunta por rascunho mora no lugar registrado (o rodape do produto); a por falha fica no selo; sem lugar, a do rascunho volta ao selo", async (t) => {
  const { sonda, desenhar } = await montarGravacao(t);
  let soltarRascunho;
  let soltarLugar;
  await React.act(async () => {
    soltarRascunho = sonda.atual.rascunhos.registrar("custo:ficha:p1", { key: "cardapio.casa.custo.ficha.rascunho" });
    soltarLugar = sonda.atual.gravacao.receberSaida();
  });
  let andou = 0;
  await React.act(async () => sonda.atual.navegacao.request(() => (andou += 1)));
  assert.ok(sonda.atual.gravacao.saida === null, "o selo do resumo nao desenha a pergunta do rascunho");
  const noLugar = sonda.atual.gravacao.saidaNoLugar;
  assert.equal(noLugar?.motivo, "rascunho");
  assert.equal(noLugar.fora, false);
  assert.equal(noLugar.rascunhos.length, 1);
  await React.act(async () => sonda.atual.gravacao.saidaNoLugar.ficar());
  assert.ok(sonda.atual.gravacao.saidaNoLugar === null, "Continuar editando fecha");
  assert.equal(andou, 0);
  /* Sair do Cardapio so com o rascunho: tambem no lugar (conceito 4.11, "Sair com rascunho de ficha ou fiscal: pergunta no lugar"). */
  let saiu = 0;
  await React.act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  assert.equal(sonda.atual.gravacao.saidaNoLugar?.fora, true);
  assert.ok(sonda.atual.gravacao.saida === null);
  await React.act(async () => sonda.atual.gravacao.saidaNoLugar.ficar());
  /* Com falha, a pergunta de sair do Cardapio e a do selo (conceito 4.11, "Sair com Nao foi salvo"). */
  await desenhar({ acoes: { saving: false, errorKeys: ["p2:price"], hasErrors: true } });
  await React.act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  assert.equal(sonda.atual.gravacao.saida?.motivo, "falha");
  assert.ok(sonda.atual.gravacao.saidaNoLugar === null);
  await React.act(async () => sonda.atual.gravacao.saida.ficar());
  await desenhar({ acoes: ACOES_LIMPAS });
  /* Sem lugar registrado (a pagina Ordem, o celular), a do rascunho volta ao selo. */
  await React.act(async () => soltarLugar());
  await React.act(async () => soltarLugar());
  await React.act(async () => sonda.atual.navegacao.request(() => (andou += 1)));
  assert.equal(sonda.atual.gravacao.saida?.motivo, "rascunho", "soltar duas vezes nao deixa a conta negativa");
  assert.ok(sonda.atual.gravacao.saidaNoLugar === null);
  await React.act(async () => sonda.atual.gravacao.saida.sair());
  assert.equal(andou, 1, "Descartar segue");
  assert.equal(saiu, 0);
  await React.act(async () => soltarRascunho());
});

test("andar dentro com rascunho espera a gravacao da casa: segue sozinho se ela limpou o rascunho, senao pergunta; sem rascunho, nao espera", async (t) => {
  const { sonda, desenhar } = await montarGravacao(t, { relogio: true });
  let andou = 0;
  await desenhar({ acoes: { saving: true, errorKeys: [], hasErrors: false } });
  await React.act(async () => sonda.atual.navegacao.request(() => (andou += 1)));
  assert.equal(andou, 1, "sem rascunho a gravacao fica no selo e a ida nao espera");
  let soltar;
  await React.act(async () => {
    soltar = sonda.atual.rascunhos.registrar("custo:ficha:p1", { key: "cardapio.casa.custo.ficha.rascunho" });
  });
  await React.act(async () => sonda.atual.navegacao.request(() => (andou += 1)));
  assert.equal(andou, 1, "com a ficha salvando ('Salvar ficha' e logo '< Produtos'), a ida espera");
  assert.equal(sonda.atual.gravacao.terminando, true, "Terminando de salvar no selo");
  assert.ok(sonda.atual.gravacao.saida === null, "nada de Descartar sobre o que esta sendo salvo");
  /* A ficha salvou: o rascunho sai e a ida segue sozinha. */
  await React.act(async () => soltar());
  await desenhar({ acoes: ACOES_LIMPAS });
  await ate(() => andou === 2, "a gravacao limpou o rascunho: a ida seguiu");
  assert.equal(sonda.atual.gravacao.terminando, false);
  /* Gravou outra coisa e o rascunho continuou: ai pergunta. */
  await React.act(async () => {
    soltar = sonda.atual.rascunhos.registrar("custo:ficha:p1", { key: "cardapio.casa.custo.ficha.rascunho" });
  });
  await desenhar({ acoes: { saving: true, errorKeys: [], hasErrors: false } });
  await React.act(async () => sonda.atual.navegacao.request(() => (andou += 1)));
  assert.ok(sonda.atual.gravacao.saida === null);
  await desenhar({ acoes: ACOES_LIMPAS });
  await ate(() => sonda.atual.gravacao.saida?.motivo === "rascunho", "o rascunho continuou: pergunta");
  assert.equal(andou, 2);
  await React.act(async () => sonda.atual.gravacao.saida.ficar());
  await React.act(async () => soltar());
});

test("a falha por fora (registrarFalha) acende o selo, entra na pergunta com o nome e o Tentar de novo roda o dela; so o registro de agora sai", async (t) => {
  const { sonda } = await montarGravacao(t);
  let soltar;
  let tentou = 0;
  await React.act(async () => {
    soltar = sonda.atual.gravacao.registrarFalha("praca:nova", "Chapa", () => {
      tentou += 1;
      /* Passou: a area solta o registro. */
      soltar();
    });
  });
  assert.deepEqual(sonda.atual.gravacao.falhas, ["praca:nova"]);
  assert.equal(sonda.atual.gravacao.estado, "bad", "nunca Tudo salvo ao lado da recusa");
  let saiu = 0;
  await React.act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  assert.equal(sonda.atual.gravacao.saida?.motivo, "falha");
  assert.deepEqual(sonda.atual.gravacao.saida.nomes, ["Chapa"]);
  await React.act(async () => sonda.atual.gravacao.saida.tentarDeNovo());
  await ate(() => saiu === 1, "passou: a saida seguiu sozinha");
  assert.equal(tentou, 1);
  assert.deepEqual(sonda.atual.gravacao.falhas, []);
  assert.equal(sonda.atual.gravacao.estado, "ok");
  let soltarVelho;
  let soltarNovo;
  await React.act(async () => {
    soltarVelho = sonda.atual.gravacao.registrarFalha("custo:fiscal:p1", "Kuat 2 litros", () => undefined);
  });
  await React.act(async () => {
    soltarNovo = sonda.atual.gravacao.registrarFalha("custo:fiscal:p1", "Kuat 2 litros", () => undefined);
  });
  await React.act(async () => soltarVelho());
  assert.deepEqual(sonda.atual.gravacao.falhas, ["custo:fiscal:p1"], "o registro velho nao tira o novo");
  await React.act(async () => soltarNovo());
  assert.deepEqual(sonda.atual.gravacao.falhas, []);
});

test("Sair sem salvar para fora (a troca de marca nao desmonta a casa) desiste de tudo e a proxima troca nao pergunta; Descartar dentro nao limpa", async (t) => {
  const desfeitaQueFalhou = {
    id: 7,
    at: Date.now(),
    kind: "bulk",
    productId: "",
    productName: "",
    status: "failed",
    before: {},
    after: {},
    bulk: { action: "pause", items: [{ productId: "p1", productName: "Kuat 2 litros", before: {}, after: {} }] },
  };
  const item = { entity: "modifier", id: "o1", groupId: "g1", name: "Catupiry", before: { isAvailable: true }, after: { isAvailable: false } };
  const { bulk } = loteFalso([recusaDoLote(["p2"])]);
  let limpouAcoes = 0;
  const base = {
    lote: bulk,
    patchMany: async (itens) => ({ done: [], failed: itens, reason: "Recusou", names: "Catupiry" }),
    move: async () => ({ ok: false, error: "Nao deu para mudar a ordem." }),
    entradas: [desfeitaQueFalhou],
  };
  const { sonda, desenhar } = await montarGravacao(t);
  await desenhar({ ...base, acoes: { saving: false, errorKeys: ["p1:price"], hasErrors: true, clearErrors: () => (limpouAcoes += 1) } });
  await React.act(async () => {
    await sonda.atual.bulk.runServer("pause", PRODUTOS.slice(0, 2));
    await sonda.atual.catalog.patchMany([item], { key: "cardapio.history.x", params: {} });
    await sonda.atual.pagina.move(PRODUTOS[0], ["p1", "p2"], 1);
    sonda.atual.gravacao.registrarFalha("praca:nova", "Chapa", () => undefined);
  });
  const todas = ["catalogo:modifier:o1:lote", "desfazer:7", "lote:pause:p2", "pagina:move:p1", "praca:nova", "produto:p1:price"];
  assert.deepEqual([...sonda.atual.gravacao.falhas].sort(), todas);
  /* Descartar o rascunho DENTRO do Cardapio nao desiste das falhas. */
  let soltar;
  await React.act(async () => {
    soltar = sonda.atual.rascunhos.registrar("ordem:c1", { key: "cardapio.casa.categorias.ordem.rascunho" });
  });
  let andou = 0;
  await React.act(async () => sonda.atual.navegacao.request(() => (andou += 1)));
  await React.act(async () => sonda.atual.gravacao.saida.sair());
  assert.equal(andou, 1);
  assert.equal(limpouAcoes, 0, "andar dentro nao limpa nada");
  assert.deepEqual([...sonda.atual.gravacao.falhas].sort(), todas);
  await React.act(async () => soltar());
  /* Outra marca com falha: a pergunta presa ao selo; "Sair sem salvar" troca e desiste de tudo. */
  let trocou = 0;
  await React.act(async () => askBrandSwitch(() => (trocou += 1)));
  assert.equal(sonda.atual.gravacao.saida?.motivo, "falha");
  await React.act(async () => sonda.atual.gravacao.saida.sair());
  assert.equal(trocou, 1);
  assert.equal(limpouAcoes, 1, "as recusas dos campos saem pelo clearErrors do gancho");
  /* O gancho de verdade esvazia o errorKeys dele: a casa le de novo. */
  await desenhar({ ...base, acoes: { ...ACOES_LIMPAS, clearErrors: () => (limpouAcoes += 1) } });
  assert.deepEqual(sonda.atual.gravacao.falhas, [], "o lote, o catalogo, a pagina, a falha por fora e o Desfazer que falhou saem junto");
  assert.equal(sonda.atual.gravacao.estado, "ok");
  await React.act(async () => askBrandSwitch(() => (trocou += 1)));
  assert.equal(trocou, 2, "a proxima troca nao pergunta de novo");
  /* O Desfazer dispensado volta a contar se sair da lista e falhar de novo. */
  await desenhar({ ...base, acoes: ACOES_LIMPAS, entradas: [] });
  await desenhar({ ...base, acoes: ACOES_LIMPAS, entradas: [{ ...desfeitaQueFalhou }] });
  assert.deepEqual(sonda.atual.gravacao.falhas, ["desfazer:7"]);
});

test("o objeto dos rascunhos nunca muda (quem o poe nas dependencias de um efeito nao entra em laco); assinar e ler dizem quais estao registrados", async (t) => {
  const { sonda } = await montarGravacao(t);
  const antes = sonda.atual.rascunhos;
  let avisos = 0;
  const parar = antes.assinar(() => (avisos += 1));
  let soltar;
  await React.act(async () => {
    soltar = antes.registrar("custo:ficha:p1", { key: "cardapio.casa.custo.ficha.rascunho" });
  });
  assert.ok(sonda.atual.rascunhos === antes, "o mesmo objeto depois de registrar");
  assert.deepEqual([...antes.ler().keys()], ["custo:ficha:p1"]);
  assert.equal(avisos, 1);
  await React.act(async () => soltar());
  assert.deepEqual([...antes.ler().keys()], []);
  parar();
});

test("o voltar do navegador para fora do Cardapio com falha e desfeito e pergunta; Sair sem salvar sai", async (t) => {
  const { dom, montar } = await janela(t, "/app/estoque");
  const rastro = retainWorkspaceHistory(dom.window);
  t.after(() => rastro.release());
  dom.window.history.pushState({}, "", "/app/menu");
  const sonda = { atual: null };
  function Sonda() {
    const [tentativas] = React.useState(criarTentativas);
    const raiz = React.useRef(null);
    const catalogo = useCatalogoFalso(async () => null);
    const bulk = useLoteDaCasa(loteFalso().bulk, PRODUTOS, tentativas);
    const catalog = useCatalogoDaCasa(catalogo, tentativas);
    const pagina = usePaginaDaCasa(paginaFalsa(async () => ({ ok: true, value: true })), tentativas);
    sonda.atual = useGravacaoDaCasa({
      pode: { editar: true },
      actions: { saving: false, errorKeys: ["p1:price"], hasErrors: true, clearErrors: () => undefined },
      catalog,
      bulk,
      pagina,
      entradas: [],
      raiz,
      lente: null,
      tentativas,
      desfazer: async () => true,
      nomes: { produtos: PRODUTOS, categorias: [], pracas: [], grupos: GRUPOS },
    });
    return null;
  }
  await montar(Sonda);
  await React.act(async () => dom.window.history.back());
  await ate(() => sonda.atual.gravacao.saida !== null, "o voltar com falha pergunta");
  assert.equal(dom.window.location.pathname, "/app/menu", "o passo foi desfeito");
  assert.equal(sonda.atual.gravacao.saida.motivo, "falha");
  await React.act(async () => sonda.atual.gravacao.saida.sair());
  await ate(() => dom.window.location.pathname === "/app/estoque", "Sair sem salvar refaz o voltar");
});

/* ---------- permissoes, conexoes e a entrada da prontidao ---------- */

test("permissoes: editarConfig e settings.manage sozinho, como a rota das conexoes", () => {
  const props = { canView: true, canManage: true, canViewInventory: true, canManageInventory: true, canManageBrands: true };
  const so = (...lista) => (permissao) => lista.includes(permissao);
  assert.deepEqual(podeDaCasa(props, so("settings.manage")), {
    ver: true,
    editar: true,
    verEstoque: true,
    editarEstoque: true,
    marcas: true,
    verConfig: false,
    editarConfig: true,
    canais: false,
  });
  assert.equal(podeDaCasa(props, so("settings.view")).editarConfig, false);
  assert.equal(podeDaCasa(props, so("settings.view")).verConfig, true);
  assert.equal(podeDaCasa(props, so("menu.manage")).canais, true);
  assert.equal(podeDaCasa({ ...props, canView: false }, so()).editar, false, "sem ver produto nao edita produto");
  assert.equal(podeDaCasa({ ...props, canViewInventory: false }, so()).editarEstoque, false);
  assert.equal(podeDaCasa({ ...props, canManageBrands: undefined }, so()).marcas, false);
});

test("o papel da conexao: so o iFood que roda publica; a que nao roda e com erro ou desconectada", () => {
  const papel = (provider, status, lastErrorCode = null) => papelDaConexao({ provider, status, lastErrorCode });
  assert.equal(papel("ifood", "ACTIVE"), "publica");
  assert.equal(papel("ifood", "DEGRADED"), "publica");
  assert.equal(papel("ninetynine-food", "ACTIVE"), "so-pedidos");
  assert.equal(papel("anota-ai", "DEGRADED"), "so-pedidos");
  assert.equal(papel("ifood", "DISCONNECTED", "token_expired"), "com-erro");
  assert.equal(papel("ifood", "PAUSED", "rate_limit"), "com-erro");
  assert.equal(papel("ifood", "DISCONNECTED"), "desconectada");
  assert.equal(papel("ninetynine-food", "DRAFT"), "desconectada");
  assert.equal(provedorDaConexao("ninetynine-food"), "99food");
  assert.equal(provedorDaConexao("anota-ai"), "outro");
});

test("a conexao como a casa le: comissao ausente e nula, zero continua zero, nome e loja", () => {
  const nomes = [];
  const conexao = conexaoDaCasa(
    {
      publicId: "con-1",
      provider: "ifood",
      brandId: "b-sab",
      displayName: "iFood Sabor",
      status: "ACTIVE",
      lastErrorCode: null,
      config: { commissionBps: 0, paymentFeeBps: Number.NaN },
      lastSuccessfulSyncAt: null,
      lastHealthAt: "2026-11-29T10:00:00Z",
    },
    (provedor, loja, nomeDaConexao) => {
      nomes.push([provedor, loja, nomeDaConexao].join("|"));
      return "iFood - Sabor";
    },
  );
  assert.equal(conexao.comissaoBps, 0, "zero nunca vira nao configurada");
  assert.equal(conexao.comissaoEntregaIfoodBps, null);
  assert.equal(conexao.taxaPagamentoBps, null, "numero invalido e nao configurada");
  assert.equal(conexao.ultimaConversa, "2026-11-29T10:00:00Z");
  assert.equal(conexao.loja, "b-sab");
  assert.equal(conexao.nome, "iFood - Sabor");
  assert.equal(conexao.papel, "publica");
  assert.deepEqual(nomes, ["ifood|b-sab|iFood Sabor"]);
  const semMarca = conexaoDaCasa({ publicId: "c2", provider: "ninetynine-food", displayName: "99", status: "ACTIVE", config: null }, () => "99Food");
  assert.equal(semMarca.loja, null);
  assert.equal(semMarca.comissaoBps, null);
});

test("o nome da conexao: canal e loja juntos com a loja conhecida; senao o nome de Integracoes ou o canal", () => {
  const juntar = (canal, loja) => `${canal} + ${loja}`;
  const nome = (extra) => nomeDaConexao({ provedor: "ifood", nomeDaConexao: "Minha conta", canal: "iFood", nomeDaLoja: null, ...extra }, juntar);
  assert.equal(nome({ nomeDaLoja: "Caserita" }), "iFood + Caserita", "com a marca");
  assert.equal(nome({}), "Minha conta", "sem o nome da loja");
  assert.equal(nome({ nomeDaConexao: "" }), "iFood", "sem nome nenhum, o canal");
  assert.equal(nome({ provedor: "outro", canal: "Anota", nomeDaConexao: "Anota Centro", nomeDaLoja: "Caserita" }), "Anota Centro", "canal desconhecido fica com o nome dele");
});

test("a entrada da prontidao le TODOS os produtos e categorias e conta as conexoes com erro em Canais", () => {
  const todos = [{ id: "a" }, { id: "b" }];
  const categorias = [{ id: "c" }];
  const conexoes = [{ papel: "com-erro" }, { papel: "publica" }, { papel: "com-erro" }, { papel: "desconectada" }];
  const data = {
    allProducts: todos,
    products: [todos[0]],
    allCategories: categorias,
    categories: [],
    stations: [],
    groupsById: new Map(),
    views: new Map(),
    lens: { activeBrandId: "b-dom" },
    hasData: true,
  };
  const entrada = entradaDaProntidao(data, { conexoes, temInsumos: true, nomeDaLente: "Dom Vitorio" });
  assert.ok(entrada.produtos === todos, "o recorte da marca perderia o produto sem categoria");
  assert.ok(entrada.categorias === categorias);
  assert.deepEqual(entrada.lente, { marca: "b-dom", nome: "Dom Vitorio" });
  assert.equal(entrada.problemasNosCanais, 2);
  assert.equal(entrada.temInsumos, true);
  assert.equal(conexoesComErro(conexoes), 2);
  /* As alteracoes sem confirmacao (lidas do nosso banco, a mesma consulta do cartao da conexao) somam no contador. */
  const comPendencias = entradaDaProntidao(data, { conexoes, temInsumos: true, nomeDaLente: "Dom Vitorio", semConfirmacao: 3 });
  assert.equal(comPendencias.problemasNosCanais, 5, "2 conexoes com erro e 3 alteracoes sem confirmacao");
  assert.equal(entradaDaProntidao(data, { conexoes: [], temInsumos: true, nomeDaLente: "x", semConfirmacao: 2 }).problemasNosCanais, 2, "so as sem confirmacao");
  assert.equal(entradaDaProntidao({ ...data, hasData: false }, { conexoes, temInsumos: true, nomeDaLente: "x" }), null, "sem as quatro leituras");
  /* A casa le pela MESMA chave e a mesma leitura do cartao da conexao (dividem cache), so com settings.manage e product.view. */
  const fonteDosDados = readFileSync(new URL("../features/cardapio/casa/casa-dados.ts", import.meta.url), "utf8");
  assert.match(fonteDosDados, /queryKey: \["catalog-command-resolutions", conexao\.publicId, 1\]/);
  assert.match(fonteDosDados, /api\.catalogUncertainCommands\(token as string, conexao\.publicId, 1\)/);
  assert.match(fonteDosDados, /const ligado = Boolean\(token\) && pode\.editarConfig && pode\.ver;/);
  const fonteDoCartao = readFileSync(new URL("../features/cardapio/casa/areas/canais/use-sem-confirmacao.ts", import.meta.url), "utf8");
  assert.match(fonteDoCartao, /\["catalog-command-resolutions", publicId, pagina\]/, "a chave do cartao e a mesma");
  const fonteDaCasaAqui = readFileSync(new URL("../features/cardapio/casa/CardapioCasa.tsx", import.meta.url), "utf8");
  assert.match(fonteDaCasaAqui, /useSemConfirmacaoNosCanais\(\{ token, pode, conexoes \}\)/);
  assert.match(fonteDaCasaAqui, /useProntidao\(\{ data, conexoes, temInsumos, nomeDaLente: lojaDaLente\.nome, semConfirmacao \}\)/);
});

/* ---------- a casca: a barra "/" e a placa do titulo ---------- */

const fonteDaCasa = readFileSync(new URL("../features/cardapio/casa/CardapioCasa.tsx", import.meta.url), "utf8");
const fonteDaCasca = readFileSync(new URL("../components/layout/AppShell.tsx", import.meta.url), "utf8");

test("a casca cede o / na secao menu so com a casa na tela, antes do preventDefault; Ctrl/Cmd+K segue", () => {
  const de = fonteDaCasca.indexOf('if (!isTyping && event.key === "/") {');
  assert.notEqual(de, -1, "o ramo da barra sumiu da casca");
  const ramo = fonteDaCasca.slice(de, fonteDaCasca.indexOf("\n      }", de));
  const cessao = 'if (activeSection === "menu" && document.querySelector("[data-cardapio-barra]")) return;';
  assert.ok(ramo.includes(cessao), "sem o seletor, o Cardapio de antes perderia a paleta no /");
  assert.ok(ramo.indexOf(cessao) < ramo.indexOf("event.preventDefault();"), "ceder depois do preventDefault engoliria a barra");
  const topo = fonteDaCasca.slice(fonteDaCasca.indexOf("const openCommand = (event: KeyboardEvent) => {"), de);
  assert.doesNotMatch(topo, /activeSection === "menu"/, "ceder no topo tiraria tambem o Ctrl/Cmd+K");
  assert.match(fonteDaCasa, /data-cardapio-barra=""/, "a casa marca o hospedeiro que a casca procura");
  assert.match(fonteDaCasca, /window\.addEventListener\(PAGE_ICON_REPLAY_EVENT, replay\)/, "a casca ouve a placa de novo");
});

test("a casa foca a busca FORA do evento da tecla / e cancela o quadro pendente", () => {
  const de = fonteDaCasa.indexOf('if (evento.key !== "/"');
  assert.notEqual(de, -1, "o atalho da casa sumiu");
  const efeito = fonteDaCasa.slice(de, fonteDaCasa.indexOf('window.addEventListener("keydown"', de));
  const evitar = efeito.indexOf("evento.preventDefault();");
  const quadro = efeito.indexOf("requestAnimationFrame(");
  assert.ok(evitar !== -1 && quadro > evitar, "o foco sai para o quadro seguinte");
  assert.ok(efeito.indexOf(".focus()") > quadro, "focar dentro do keydown deixa a barra pousar no campo");
  assert.ok(efeito.indexOf("abrirBusca()") > quadro, "a busca do trilho tambem abre fora do evento");
  assert.match(efeito, /if \(quadroDoFoco !== null\) window\.cancelAnimationFrame\(quadroDoFoco\);\s*quadroDoFoco = window\.requestAnimationFrame/);
  const limpeza = fonteDaCasa.slice(de, fonteDaCasa.indexOf("}, [abrirBusca]);", de));
  assert.match(limpeza, /return \(\) => \{[\s\S]*cancelAnimationFrame\(quadroDoFoco\)/, "desmontar com quadro pendente rouba o foco");
});

/* O comportamento do tranco (so na subida, na mesma loja) e provado com a casa
   montada, em cardapio-casa-casca.test.mjs; aqui, a folha. Os indexOf e as
   regex abaixo procuram "\n": a folha vem sem CR (clone com CRLF passa igual). */
test("o tranco do contador e o do sistema, so com tokens, e fica seco no movimento reduzido e no modo leve", () => {
  const folha = readFileSync(new URL("../features/cardapio/casa/trilho/trilho.css", import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const regra = folha.indexOf(".cdk-count--tranco {\n  animation: cdk-tranco var(--ros-duration-spring) var(--ros-ease-spring) both;\n}");
  assert.notEqual(regra, -1, "o tranco na mola de 480 do sistema (o tudo-bump)");
  const quadros = folha.slice(folha.indexOf("@keyframes cdk-tranco"), folha.indexOf("}\n}", folha.indexOf("@keyframes cdk-tranco")) + 3);
  assert.match(quadros, /from \{\s*transform: scale\(1\.07\);\s*\}/);
  assert.doesNotMatch(quadros, /opacity|infinite/, "so transform, nunca nasce transparente");
  const reduzido = folha.indexOf("@media (prefers-reduced-motion: reduce)");
  assert.ok(reduzido > regra, "o reduzido vem depois da regra");
  assert.ok(folha.indexOf(".cdk-count--tranco {\n    animation: none;\n  }", reduzido) > reduzido, "seco no movimento reduzido");
  const leve = folha.indexOf('html[data-ros-power="lite"] .cdk-count--tranco {\n  animation: none;\n}');
  assert.ok(leve > regra, "seco no modo leve, depois da regra");
});

test("a placa do titulo toca de novo, nunca no modo leve nem com movimento reduzido", async (t) => {
  const { dom } = await janela(t);
  const { PAGE_ICON_REPLAY_EVENT, replayPageIcon } = await import("../features/shell/page-icon-replay.ts");
  let toques = 0;
  dom.window.addEventListener(PAGE_ICON_REPLAY_EVENT, () => (toques += 1));
  let reduzido = false;
  dom.window.matchMedia = (consulta) => ({
    matches: consulta === "(prefers-reduced-motion: reduce)" && reduzido,
    addEventListener() {},
    removeEventListener() {},
  });
  replayPageIcon();
  assert.equal(toques, 1);
  dom.window.document.documentElement.setAttribute("data-ros-power", "lite");
  replayPageIcon();
  assert.equal(toques, 1, "modo leve: a placa fica parada");
  dom.window.document.documentElement.removeAttribute("data-ros-power");
  reduzido = true;
  replayPageIcon();
  assert.equal(toques, 1, "movimento reduzido: a placa fica parada");
  reduzido = false;
  replayPageIcon();
  assert.equal(toques, 2);
});

/* ---------- a foto no selo e na saida (revisao B, achado 51) ---------- */

test("a falha da foto conta uma vez e so quando ha o que tentar de novo", () => {
  const daCasa = ["produto:p1:image", "produto:p2:price", "catalogo:modifier:o1:image", "lote:pause:p3"];
  const fotos = ["foto:produto:p1", "foto:opcao:g1:o1"];
  assert.deepEqual(somarFalhasDasFotos(daCasa, fotos), ["produto:p2:price", "lote:pause:p3", "foto:produto:p1", "foto:opcao:g1:o1"]);
  assert.ok(somarFalhasDasFotos(daCasa, []) === daCasa, "sem foto, a mesma lista");
  const arquivo = { name: "kuat.jpg" };
  const casos = [
    [{ ...SEM_ENVIO, erro: "grande", vez: 1 }, false, "recusada antes de enviar: so o campo diz"],
    [{ ...SEM_ENVIO, cancelado: true, arquivo, vez: 1 }, false, "cancelada: a foto de antes continua"],
    [{ ...SEM_ENVIO, envio: { fase: "enviando", porcento: 5, lento: false }, erro: "rede", arquivo, vez: 1 }, false, "ainda subindo"],
    [{ ...SEM_ENVIO, erro: "rede", arquivo, vez: 1 }, true, "falhou com o arquivo guardado"],
    [{ ...SEM_ENVIO, semGravar: "https://fotos.test/kuat.webp", vez: 1 }, true, "subiu e nao foi gravada"],
  ];
  const chave = chaveDoEnvioDoProduto("p9");
  try {
    for (const [registro, conta, porque] of casos) {
      escrever(chave, registro);
      assert.deepEqual(falhasDasFotos([{ id: "p9" }], []), conta ? ["foto:produto:p9"] : [], porque);
    }
  } finally {
    escrever(chave, SEM_ENVIO);
  }
});

test("a galeria e o video que subiram e nao gravaram acendem o selo com o produto fechado, contam uma vez e dizem o nome", () => {
  const galeria = "galeria:p9";
  const video = "video:p9";
  try {
    escrever(galeria, { ...SEM_ENVIO, semGravar: "https://fotos.test/kuat-2.webp", vez: 1 });
    escrever(video, { ...SEM_ENVIO, erro: "rede", arquivo: { name: "kuat.mp4" }, vez: 1 });
    const fotos = falhasDasFotos([{ id: "p9" }], []);
    assert.deepEqual(fotos, ["foto:galeria:p9", "foto:video:p9"], "a galeria que subiu sem gravar e o video que falhou com o arquivo guardado");
    assert.deepEqual(
      somarFalhasDasFotos(["produto:p9:gallery", "produto:p9:video", "produto:p9:price"], fotos),
      ["produto:p9:price", "foto:galeria:p9", "foto:video:p9"],
      "a recusa do PATCH da galeria e do video sai: a falha do envio ja conta",
    );
    const nomes = nomesDasFalhas(fotos, { produtos: [{ id: "p9", name: "Kuat 2 litros" }], categorias: [], pracas: [], grupos: [], entradas: [] });
    assert.deepEqual(nomes, ["Kuat 2 litros"], "a pergunta de saida diz o produto uma vez");
    escrever(video, { ...SEM_ENVIO, envio: { fase: "enviando", porcento: 40, lento: false }, erro: null, arquivo: { name: "kuat.mp4" }, vez: 2 });
    assert.deepEqual(falhasDasFotos([{ id: "p9" }], []), ["foto:galeria:p9"], "o video que sobe de novo nao e falha");
  } finally {
    escrever(galeria, SEM_ENVIO);
    escrever(video, SEM_ENVIO);
  }
});

test("foto subindo e gravacao: o selo diz Salvando depois de 400 ms e sair espera a foto terminar", async (t) => {
  const chave = chaveDoEnvioDoProduto("p1");
  t.after(() => escrever(chave, SEM_ENVIO));
  const { sonda, avancar } = await montarGravacao(t, { relogio: true });
  await React.act(async () => escrever(chave, { ...SEM_ENVIO, envio: { fase: "enviando", porcento: 30, lento: false }, vez: 901 }));
  assert.equal(sonda.atual.gravacao.estado, "ok", "antes dos 400 ms o selo nao muda");
  await avancar(ESPERA_DO_SELO_MS);
  assert.equal(sonda.atual.gravacao.estado, "busy", "a foto subindo e gravacao");
  let saiu = 0;
  await React.act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  assert.equal(saiu, 0, "sair espera a foto");
  assert.equal(sonda.atual.gravacao.terminando, true);
  await React.act(async () => escrever(chave, { ...SEM_ENVIO, vez: 901 }));
  assert.equal(saiu, 1, "a foto subiu e gravou: a saida segue");
  assert.equal(sonda.atual.gravacao.terminando, false);
});

test("foto que nao subiu e falha: Nao foi salvo, a saida pergunta com o nome, e Sair sem salvar desiste dela", async (t) => {
  const chave = chaveDoEnvioDoProduto("p1");
  const daOpcao = chaveDoEnvioDaOpcao("g1", "o1");
  t.after(() => {
    escrever(chave, SEM_ENVIO);
    escrever(daOpcao, SEM_ENVIO);
  });
  const { sonda } = await montarGravacao(t);
  await React.act(async () => escrever(chave, { ...SEM_ENVIO, erro: "rede", arquivo: { name: "kuat.jpg" }, vez: 902 }));
  assert.deepEqual(sonda.atual.gravacao.falhas, ["foto:produto:p1"]);
  assert.equal(sonda.atual.gravacao.estado, "bad");
  await React.act(async () => escrever(daOpcao, { ...SEM_ENVIO, semGravar: "https://fotos.test/catupiry.webp", vez: 903 }));
  assert.deepEqual(sonda.atual.gravacao.falhas, ["foto:produto:p1", "foto:opcao:g1:o1"], "a foto que subiu e nao foi gravada tambem conta");
  let saiu = 0;
  await React.act(async () => requestWorkspaceNavigation(() => (saiu += 1)));
  assert.equal(saiu, 0, "a falha da foto segura a saida");
  assert.equal(sonda.atual.gravacao.saida.motivo, "falha");
  assert.deepEqual(sonda.atual.gravacao.saida.nomes, ["Kuat 2 litros", "Catupiry"]);
  await React.act(async () => sonda.atual.gravacao.saida.sair());
  assert.equal(saiu, 1, "Sair sem salvar segue");
  assert.equal(lerRegistro(chave).erro, null, "o registro mora fora da casa: sem isto o selo acenderia na volta");
  assert.equal(lerRegistro(chave).arquivo, null);
  assert.equal(lerRegistro(daOpcao).semGravar, null);
  assert.deepEqual(sonda.atual.gravacao.falhas, []);
});

/* ---------- a recusa coberta pela mudanca mais nova (revisao B, achado 46) ---------- */

test("a mudanca aceita mais nova cobre a recusa do lote no mesmo campo, e so nele", () => {
  const ordenar = (lista) => [...lista].sort();
  assert.deepEqual(
    ordenar(recusasCobertas({ kind: "availability", productId: "p1", after: { isAvailable: true } })),
    ["pause:p1", "resume:p1"],
    "a venda trocada a mao cobre a pausa e a volta",
  );
  assert.deepEqual(recusasCobertas({ kind: "price", productId: "p1", after: { priceCents: 900 } }), ["price:p1"]);
  assert.deepEqual(recusasCobertas({ kind: "field", productId: "p1", after: { name: "Kuat" } }), [], "o nome nao cobre acao de lote");
  assert.deepEqual(
    ordenar(recusasCobertas({ kind: "bulk", productId: "", after: {}, bulk: { action: "deactivate", items: [{ productId: "p1" }, { productId: "p2" }] } })),
    ordenar(["pause:p1", "resume:p1", "deactivate:p1", "restore:p1", "pause:p2", "resume:p2", "deactivate:p2", "restore:p2"]),
    "tirar do cardapio leva a venda junto",
  );
  assert.deepEqual(
    recusasCobertas({ kind: "catalog", productId: "", after: {}, catalog: { label: { key: "x", params: {} }, items: [], undoable: true } }),
    [],
    "a mudanca de catalogo nao cobre produto",
  );
});

test("a recusa do lote sai quando a mudanca mais nova grava o mesmo campo; o nome novo nao a tira e nada e reenviado", async (t) => {
  const historico = createHistoryStore();
  const { bulk, chamadas } = loteFalso([recusaDoLote(["p2"])]);
  const { sonda, desenhar } = await montarGravacao(t);
  await desenhar({ lote: bulk, historico });
  await React.act(async () => {
    await sonda.atual.bulk.runServer("pause", PRODUTOS.slice(0, 2));
  });
  assert.deepEqual(sonda.atual.gravacao.falhas, ["lote:pause:p2"]);
  await React.act(async () => {
    historico.push({ kind: "field", productId: "p2", productName: "Agua 500 ml", before: {}, after: { name: "Agua" } });
  });
  assert.deepEqual(sonda.atual.gravacao.falhas, ["lote:pause:p2"], "o nome novo nao salva a pausa que falhou");
  await React.act(async () => {
    historico.push({ kind: "availability", productId: "p2", productName: "Agua 500 ml", before: { isAvailable: true }, after: { isAvailable: false } });
  });
  assert.deepEqual(sonda.atual.gravacao.falhas, [], "a venda trocada a mao cobre a pausa recusada");
  assert.equal(sonda.atual.gravacao.estado, "ok");
  assert.deepEqual(chamadas, ["pause:p1,p2"], "o lote velho nao foi reenviado por cima");
});

test("a recusa do lote de catalogo sai so quando a mudanca mais nova grava o mesmo campo do mesmo item", async (t) => {
  const historico = createHistoryStore();
  const item = { entity: "modifier", id: "o1", groupId: "g1", name: "Catupiry", before: { isAvailable: true }, after: { isAvailable: false } };
  const patchMany = async (items) => ({ done: [], failed: items, reason: "Recusou", names: "Catupiry" });
  const { sonda, desenhar } = await montarGravacao(t);
  await desenhar({ patchMany, historico });
  await React.act(async () => {
    await sonda.atual.catalog.patchMany([item], { key: "cardapio.history.x", params: {} });
  });
  assert.deepEqual(sonda.atual.gravacao.falhas, ["catalogo:modifier:o1:lote"]);
  const mudanca = (after) => ({
    kind: "catalog",
    productId: "",
    productName: "",
    before: {},
    after: {},
    catalog: { label: { key: "x", params: {} }, items: [{ ...item, before: {}, after }], undoable: true },
  });
  await React.act(async () => historico.push(mudanca({ name: "Catupiry cremoso" })));
  assert.deepEqual(sonda.atual.gravacao.falhas, ["catalogo:modifier:o1:lote"], "renomear nao salva a pausa que falhou");
  await React.act(async () => historico.push(mudanca({ isAvailable: false })));
  assert.deepEqual(sonda.atual.gravacao.falhas, [], "a pausa gravada por outro caminho tira a recusa");
});

/* ---------- as regras da coluna (revisao B, achado 54) ---------- */

test("quem decide o objeto da coluna (conceito 3.4), com o registro de verdade", () => {
  const registro = readFileSync(new URL("../features/cardapio/casa/casa-registro.ts", import.meta.url), "utf8");
  const tabela = (tipo) =>
    Object.fromEntries([...registro.matchAll(new RegExp(`: ${tipo} = \\{\\s*id: "(\\w+)"[\\s\\S]*?objeto: "(\\w+)"`, "g"))].map((m) => [m[1], m[2]]));
  const daArea = tabela("CasaAreaDef");
  const doBloco = tabela("CasaBlocoDef");
  assert.deepEqual(daArea, { inicio: "loja", produtos: "loja", sabores: "loja", complementos: "loja", categorias: "loja", producao: "cozinha", canais: "canal" });
  assert.deepEqual(doBloco, { nome: "loja", complementos: "loja", preparo: "cozinha", canais: "canal", custo: "loja" });
  const objetos = { daArea: (area) => daArea[area], doBloco: (bloco) => doBloco[bloco] };
  const produto = lugar({ area: "produtos", pagina: "produto", produto: "p1" });
  assert.equal(objetoDoLugar(produto, null, objetos), "loja", "sem bloco: o de Nome e preco");
  assert.equal(objetoDoLugar({ ...produto, bloco: "preparo" }, null, objetos), "cozinha", "o bloco do endereco");
  assert.equal(objetoDoLugar({ ...produto, bloco: "preparo" }, "canais", objetos), "canal", "o bloco a vista vence o do endereco");
  assert.equal(objetoDoLugar(lugar({ area: "canais", pagina: "conexao", conexao: "c1" }), "preparo", objetos), "canal", "na conexao, sempre o canal");
  assert.equal(objetoDoLugar(lugar({ area: "producao" }), "canais", objetos), "cozinha", "fora do produto o bloco a vista nao conta");
  assert.equal(objetoDoLugar(lugar({ area: "sabores" }), null, objetos), "loja");
});

test("a visita ao lugar muda a cada troca de base, tambem voltando a mesma base", async (t) => {
  const { montar } = await janela(t);
  const vistas = [];
  function Sonda({ base }) {
    vistas.push(useVisitaDoLugar(base));
    return null;
  }
  const desenhar = await montar(Sonda, { base: "produtos|||" });
  await desenhar({ base: "produtos|||" });
  assert.deepEqual([...new Set(vistas)], [0], "a mesma base e a mesma visita");
  await desenhar({ base: "produtos|produto|p1|" });
  await desenhar({ base: "produtos|||" });
  assert.deepEqual([...new Set(vistas)], [0, 1, 2], "voltar a base de antes e outra visita: o guardado nao ressuscita");
});

/** Os campos do navegador que `digitandoAgora` le (o JSDOM nao os poe no global). */
function comCamposDoNavegador(t, dom) {
  const nomes = ["HTMLInputElement", "HTMLTextAreaElement"];
  const antes = new Map(nomes.map((nome) => [nome, Object.getOwnPropertyDescriptor(globalThis, nome)]));
  for (const nome of nomes) Object.defineProperty(globalThis, nome, { value: dom.window[nome], configurable: true, writable: true });
  t.after(() => {
    for (const [nome, descritor] of antes) {
      if (descritor) Object.defineProperty(globalThis, nome, descritor);
      else delete globalThis[nome];
    }
  });
}

test("a coluna nunca troca de objeto enquanto se digita: espera o campo perder o foco; a caixa de marcar troca na hora", async (t) => {
  const { dom, montar } = await janela(t);
  comCamposDoNavegador(t, dom);
  const documento = dom.window.document;
  const sair = (campo) => campo.dispatchEvent(new dom.window.FocusEvent("focusout", { bubbles: true }));
  const campo = documento.createElement("input");
  campo.type = "text";
  const marcar = documento.createElement("input");
  marcar.type = "checkbox";
  const nota = documento.createElement("textarea");
  documento.body.append(campo, marcar, nota);
  const sonda = { atual: null };
  function Sonda({ alvo }) {
    sonda.atual = useSemTrocarDigitando(alvo);
    return null;
  }
  const desenhar = await montar(Sonda, { alvo: "loja" });
  await desenhar({ alvo: "cozinha" });
  assert.equal(sonda.atual, "cozinha", "sem campo em foco, troca na hora");

  campo.focus();
  assert.equal(digitandoAgora(), true);
  await desenhar({ alvo: "canal" });
  await assentar();
  assert.equal(sonda.atual, "cozinha", "digitando: a coluna espera");
  marcar.focus();
  sair(campo);
  await ate(() => sonda.atual === "canal", "o foco foi para a caixa de marcar: a coluna troca");

  assert.equal(digitandoAgora(), false, "a caixa de marcar nao e digitar");
  await desenhar({ alvo: "loja" });
  assert.equal(sonda.atual, "loja", "com a caixa de marcar em foco, troca na hora");

  nota.focus();
  await desenhar({ alvo: "cozinha" });
  await assentar();
  assert.equal(sonda.atual, "loja", "na caixa de texto tambem espera");
  campo.focus();
  sair(nota);
  await assentar();
  await assentar();
  assert.equal(sonda.atual, "loja", "passar de um campo de texto a outro ainda e digitar");
  campo.blur();
  sair(campo);
  await ate(() => sonda.atual === "cozinha", "saiu do campo: a coluna troca");
});

/* ---------- a chegada vale so na visita dela (revisao C, costura a) ---------- */

const CHEGADA_SEM_NADA = { veioDe: null, foco: null, serie: null, miniatura: null, realcar: null, termo: null, doProduto: null };

test("a chegada de cada pedido de ir: so o que foi pedido; de onde veio e a serie seguem so na mesma base", () => {
  const produtos = lugar();
  const aberto = lugar({ pagina: "produto", produto: "p-kuat" });
  const serie = { ids: ["p-kuat", "p-agua"], tipo: "categoria" };
  assert.equal(chegadaDoPedido(produtos, lugar({ filtro: "pausados" }), CHEGADA_SEM_NADA), null, "mesma base sem pedido: fica a de agora");
  assert.deepEqual(chegadaDoPedido(produtos, aberto, CHEGADA_SEM_NADA, { serie }), { ...CHEGADA_SEM_NADA, veioDe: "produtos", serie });
  const noKuat = { ...CHEGADA_SEM_NADA, veioDe: "produtos", serie, foco: "produto.preco:p-kuat" };
  assert.deepEqual(
    chegadaDoPedido(aberto, lugar({ pagina: "produto", produto: "p-agua" }), noKuat, { serie }),
    { ...CHEGADA_SEM_NADA, veioDe: "produtos", serie },
    "de produto a produto o voltar segue dizendo Produtos; o foco nao vai junto",
  );
  assert.deepEqual(
    chegadaDoPedido(aberto, lugar({ pagina: "produto", produto: "p-kuat", bloco: "preparo" }), noKuat, { foco: "produto.tempo:p-kuat" }),
    { ...noKuat, foco: "produto.tempo:p-kuat" },
    "na mesma base o pedido troca o foco e guarda de onde veio e a serie",
  );
  const realcar = { produto: "p-kuat", entradas: [3] };
  assert.deepEqual(chegadaDoPedido(aberto, produtos, noKuat, { realcar }), { ...CHEGADA_SEM_NADA, realcar }, "fechar o produto: so o realce");
});

/** A casa no endereco como o CasaCorpo a usa: o lugar, a visita e a chegada. */
async function montarCasaNoEndereco(t, endereco) {
  const { dom, montar } = await janela(t, endereco);
  const espiao = espiarHistorico(dom);
  const sonda = { atual: null };
  function Sonda() {
    sonda.atual = useLugarEChegadaDaCasa();
    return null;
  }
  await montar(Sonda);
  return { dom, sonda, ...espiao };
}

test("a chegada de Criar como sabor vale na visita dela e nao revive no voltar e avancar do navegador", async (t) => {
  const { dom, sonda } = await montarCasaNoEndereco(t, "/app/menu");
  const pedida = { veioDe: "produtos", foco: "sabores.novo", termo: "Frango Especial" };
  await React.act(async () => sonda.atual.ir({ area: "sabores", lista: "g-grande" }, { chegada: pedida }));
  assert.equal(dom.window.location.search, "?area=sabores&lista=g-grande");
  assert.equal(sonda.atual.chegada.termo, "Frango Especial", "a chegada vale na visita em que foi pedida");
  assert.equal(sonda.atual.chegada.foco, "sabores.novo");
  await React.act(async () => sonda.atual.ir({ ordem: "nome" }));
  assert.equal(sonda.atual.chegada.termo, "Frango Especial", "trocar so a ordem nao e outra visita: a chegada fica");
  const visitaDaChegada = sonda.atual.visita;
  await React.act(async () => dom.window.history.back());
  await ate(() => sonda.atual.lugar.area === "produtos", "o voltar devolve Produtos");
  assert.equal(sonda.atual.chegada.termo, null);
  await React.act(async () => dom.window.history.forward());
  await ate(() => sonda.atual.lugar.area === "sabores", "o avancar devolve Sabores");
  assert.equal(sonda.atual.lugar.lista, "g-grande", "na mesma lista");
  assert.ok(sonda.atual.visita !== visitaDaChegada, "voltar a uma base ja vista e outra visita");
  assert.equal(sonda.atual.chegada.termo, null, "o nome do sabor ja criado nao volta a linha de criacao");
  assert.equal(sonda.atual.chegada.foco, null, "nem o foco no preco da lista");
  assert.equal(sonda.atual.chegada.veioDe, null);
});

test("o voltar do navegador na mesma base tambem tira a chegada; a proxima chegada vale", async (t) => {
  const { dom, sonda } = await montarCasaNoEndereco(t, "/app/menu?area=sabores&lista=g-grande");
  await React.act(async () => sonda.atual.ir({ lista: "g-broto" }, { modo: "push", chegada: { foco: "sabores.preco:o-calabresa" } }));
  assert.equal(sonda.atual.chegada.foco, "sabores.preco:o-calabresa");
  const visita = sonda.atual.visita;
  await React.act(async () => dom.window.history.back());
  await ate(() => sonda.atual.lugar.lista === "g-grande", "o voltar devolve a lista de antes");
  assert.equal(sonda.atual.visita, visita, "a mesma base e a mesma visita");
  assert.equal(sonda.atual.chegada.foco, null, "o lugar mudou por fora do ir: o foco do toque antigo nao vale mais");
  await React.act(async () => sonda.atual.ir({ area: "complementos", grupo: "g-bordas" }, { chegada: { doProduto: "p-pizza" } }));
  assert.equal(sonda.atual.chegada.doProduto, "p-pizza", "tirar a chegada velha nao trava a proxima");
});

/* ---------- o ir atrasado nao escreve no endereco de outra secao (revisao C) ---------- */

test("o ir que chega com o painel ja em outra secao nao escreve no endereco dela nem muda a casa", async (t) => {
  const { dom, sonda, escritas, empurrar } = await montarCasaNoEndereco(t, "/app/menu");
  await React.act(async () => sonda.atual.ir({ pagina: "produto", produto: "p-kuat" }, { chegada: { veioDe: "produtos" } }));
  assert.equal(dom.window.location.search, "?produto=p-kuat");
  /* O painel trocou de secao (pushState, sem popstate) enquanto a copia terminava de gravar. */
  empurrar({}, "", "/app/pedidos");
  const entradas = dom.window.history.length;
  const escritasAntes = escritas.length;
  let troca;
  await React.act(async () => {
    troca = sonda.atual.ir({ pagina: "produto", produto: "p-copia" }, { chegada: { foco: "produto.nome:p-copia" } });
  });
  assert.equal(troca, null, "o ir atrasado diz que nao foi");
  assert.equal(dom.window.location.pathname, "/app/pedidos");
  assert.equal(dom.window.location.search, "", "nada de ?produto= no endereco de Pedidos");
  assert.equal(dom.window.history.length, entradas, "nenhuma entrada a mais no historico de Pedidos");
  assert.equal(escritas.length, escritasAntes, "nem push nem replace");
  assert.equal(sonda.atual.lugar.produto, "p-kuat", "o lugar da casa fica onde estava");
  assert.equal(sonda.atual.chegada.foco, null, "a chegada do ir atrasado nao vale");
  assert.equal(sonda.atual.chegada.veioDe, "produtos", "e a de antes continua");
});

test("a casa le o lugar, a visita e a chegada pelo gancho testado aqui, e a coluna guarda pela mesma visita", () => {
  assert.match(fonteDaCasa, /const \{ lugar, visita, chegada, ir: irNaRota \} = useLugarEChegadaDaCasa\(\);/);
  assert.match(fonteDaCasa, /useColunaDaCasa\(lugar, largura, visita\)/);
  assert.match(fonteDaCasa, /const troca = irNaRota\(destino, opcoes\);\s*if \(!troca\) return;/, "o ir atrasado nao mexe na abertura do produto nem na busca");
});

/* ---------- trocar de loja (revisao C) ---------- */

test("trocar de loja tira do lugar a lista e o grupo da loja de antes e fecha o produto, a Ordem e o Trazer; o resto fica", () => {
  const depois = (antes) => escreverLugar(lugarDoDestino(antes, destinoDaTrocaDeLoja(antes)));
  assert.equal(depois(lugar({ area: "sabores", lista: "g-grande-caserita" })), "area=sabores", "a grade da outra loja nao recebe a lista pedida");
  assert.equal(depois(lugar({ area: "complementos", grupo: "g-bordas", lista: "g-sabores" })), "area=complementos");
  assert.equal(
    depois(lugar({ area: "produtos", pagina: "produto", produto: "p-kuat", bloco: "complementos", grupo: "g-bordas", filtro: "pausados" })),
    "filtro=pausados",
    "o produto aberto fecha e a lista de tras continua",
  );
  /* A troca ja perguntou "Descartar": a pagina que guardava o rascunho fecha (montada, ela o manteria na tela e o registraria de novo). */
  assert.equal(depois(lugar({ area: "categorias", pagina: "ordem", categoria: "c-1" })), "area=categorias&categoria=c-1", "a Ordem volta a Categorias, na linha da categoria");
  assert.equal(depois(lugar({ area: "produtos", pagina: "trazer", filtro: "fora" })), "filtro=fora", "o Trazer volta a Produtos");
  assert.equal(depois(lugar({ area: "canais", pagina: "conexao", conexao: "ifood-caserita" })), "area=canais&conexao=ifood-caserita", "a pagina da conexao nao guarda rascunho: fica");
  assert.equal(depois(lugar({ area: "categorias", categoria: "c-1" })), "area=categorias&categoria=c-1", "a linha aberta de Categorias fica");
  assert.match(
    fonteDaCasa,
    /ir\(destinoDaTrocaDeLoja\(lugarAgora\.current\), \{ modo: "replace", chegada: \{\}, jaPerguntou: true \}\);/,
    "o efeito da troca de lente usa esta regra, tira tambem a chegada da loja de antes e nao pergunta de novo (a troca de marca ja passou pela guarda)",
  );
});

/* ---------- o dinheiro compacto: a recusa vai para a linha (revisao C, costura g) ---------- */

/** Escreve no campo como a pessoa (pelo setter do prototipo, para o React ver a mudanca) e sai dele. */
async function digitarESair(dom, campo, texto) {
  const escrever = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value").set;
  await React.act(async () => {
    campo.focus();
    escrever.call(campo, texto);
    campo.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  await React.act(async () => campo.blur());
}

test("dinheiro compacto: o erro vai para a linha (aoErro), nunca embaixo do campo, e so a recusa do servidor traz o Tentar de novo", async (t) => {
  const { dom, montar } = await janela(t);
  const { clearFormatting, configureFormatting } = await import("../ui/formatters.ts");
  configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });
  t.after(() => clearFormatting());
  const { CasaCampoDinheiro } = await import("../features/cardapio/casa/casa-campos.tsx");
  const ZERO = "Preco zero nao vale aqui. Para parar de vender, desligue a chave.";
  const avisos = [];
  const tentativas = [];
  const gravados = [];
  const props = {
    variante: "compacto",
    rotuloAcessivel: "Preco de Kuat 2 litros",
    centavos: 3490,
    prefixo: "R$",
    textos: { sujo: "Nao salvo", gravando: "Salvando", salvo: "Salvo", naoSalvo: "Nao foi salvo", tentar: "Tentar de novo" },
    erroDe: (codigo) => (codigo === "ZERO" ? ZERO : `erro ${codigo}`),
    onGravar: (centavos) => gravados.push(centavos),
    aoErro: (mensagem) => avisos.push(mensagem),
    aoTentar: (deNovo) => tentativas.push(deNovo),
  };
  const desenhar = await montar(CasaCampoDinheiro, props);
  const raiz = dom.window.document.getElementById("raiz");
  const campo = raiz.querySelector("input");
  assert.equal(campo.value, "34,90");

  await digitarESair(dom, campo, "0");
  assert.equal(avisos.at(-1), ZERO, "o zero vai para a linha (a 2a linha de Produtos, a linha do erro da opcao e do sabor)");
  assert.ok(tentativas.at(-1) === null, "erro de formato: digitar de novo e o que resolve, sem Tentar de novo");
  assert.ok(raiz.querySelector(".cdf-money__erro") === null, "nada embaixo do campo de 148");
  assert.equal(raiz.querySelector(".ros-sr-only")?.textContent, ZERO, "o leitor de tela ouve a frase pelo proprio campo");
  assert.equal(campo.getAttribute("aria-invalid"), "true");
  assert.deepEqual(gravados, [], "zero nao grava");

  await digitarESair(dom, campo, "38,40");
  assert.deepEqual(gravados, [3840]);
  assert.equal(avisos.at(-1), null);

  await desenhar({ ...props, gravacao: { estado: "gravando" } });
  await desenhar({ ...props, gravacao: { estado: "erro", mensagem: "Sem conexao com o servidor." } });
  assert.equal(avisos.at(-1), "Sem conexao com o servidor.", "a recusa do servidor tambem vai para a linha");
  const deNovo = tentativas.at(-1);
  assert.ok(deNovo !== null && typeof deNovo?.tentar === "function", "e com ela, como tentar de novo");
  assert.ok(raiz.querySelector(".cdf-money__erro") === null);
  await React.act(async () => deNovo.tentar());
  assert.deepEqual(gravados, [3840, 3840], "Tentar de novo manda o mesmo preco outra vez (o rascunho ficou no campo)");

  await desenhar({ ...props, centavos: 3840, gravacao: { estado: "salvo" } });
  assert.equal(avisos.at(-1), null, "passou: a linha volta ao normal");
  assert.ok(tentativas.at(-1) === null, "e o Tentar de novo sai");
  assert.equal(campo.value, "38,40");
});
