import assert from "node:assert/strict";
import test from "node:test";
import { act, click, flush, input, loadComponent, mount, React } from "./test-support/component-harness.mjs";

/**
 * O PRODUTO ABERTO DO CARDAPIO "PRATO" (pacote P4), montado de verdade (jsdom)
 * com o catalogo pt-BR real: o teste afirma a frase que o dono le.
 *  - Nome: vazio e curto sao recusados no campo sem gravar; o nome bom grava
 *    pela acao de sempre, com o antes e o depois no historico;
 *  - Descricao vazia limpa o campo (null), a escrita vai pela acao da descricao;
 *  - Etiquetas: a repetida e a quarta sao recusadas no campo, a nova grava a
 *    lista inteira e e dita ("Etiqueta posta"); "Tirar" grava sem ela;
 *  - a posicao real na loja e "Mudar a ordem", que leva a ordem da categoria
 *    (com o produto fechado, para o lugar nao voltar ao produto);
 *  - Preparo: Servico grava o tipo, o + grava o tempo de 5 em 5 e a praca
 *    grava no toque (tocar na marcada nao grava);
 *  - o rodape: "Tirar do cardapio" pergunta no lugar com o foco em "Manter",
 *    Manter volta, "Sim, tirar" tira pela acao de sempre; o "Proximo" diz a
 *    serie e vai ao seguinte com ela; o primeiro da serie nao tem "Anterior";
 *    no celular, "Tirar" e "Fazer uma copia" no fim da pagina e os passos
 *    soltos para a barra fixa;
 *  - "Fazer uma copia" pede a copia ja pausada (o original vende), pausa se o
 *    servidor a criar vendendo (antes de abrir) e abre a copia;
 *  - o preco de antes tambem na pizza cobrada pelo sabor, maior que o "a
 *    partir de" que a loja mostra;
 *  - a galeria: a gravacao que nao passa (recusa calada, a foto que subiu e
 *    nao gravou, a recusa do servidor) fica dita embaixo das casas, com
 *    "Tentar de novo" que refaz e se registra na casa;
 *  - a troca de marca com a foto subindo (a foto de verdade, `FotoPrincipal`,
 *    com o registro dos envios de verdade): a pagina se registra na casa
 *    (`gravacao.segurarTroca`); sem foto subindo, ou com o PATCH dela ja fora,
 *    a casa decide; com a foto subindo, a pergunta no lugar da foto com o foco
 *    em "Esperar"; Esperar e Esc ficam e a foto continua; "Cancelar o envio"
 *    para a capa e a galeria e segue a troca; a foto que termina com a
 *    pergunta aberta a fecha e a pessoa fica; desmontar tira o registro;
 *  - a costura i: Categoria e "Quem prepara" (o botao, com mais de 4 pracas)
 *    se nomeiam pelo rotulo e pelo valor (`aria-labelledby`, a trava do Custo
 *    e do Trazer): o leitor ouve a escolha;
 *  - o editor que alarga: aberto no celular (sem editor) e alargado, a medida
 *    segue o editor de agora, pelo ref de objeto e pelo ref de funcao: a
 *    primeira e a do desenho em que ele aparece (o clientWidth, sem esperar o
 *    observador), depois o observador segue a janela; o que desmonta deixa de
 *    ser observado.
 * So texto, numero e booleano nos asserts: elemento do DOM so por
 * `assert.ok(a === b)` (memoria assert-com-elemento-react). Arquivo so em
 * ASCII (catraca de i18n): a frase lida da tela e dobrada antes de comparar.
 */

const catalogo = loadComponent("i18n/locales/parts/pt-BR.cardapio.ts").default;

function ler(caminho) {
  return caminho.split(".").reduce((no, parte) => (no && typeof no === "object" ? no[parte] : undefined), catalogo);
}

/** O t do app sobre o catalogo real: plural por `count` e {{valores}}. */
function t(chave, opcoes = {}) {
  let texto;
  if (typeof opcoes.count === "number") texto = ler(`${chave}_${opcoes.count === 1 ? "one" : "other"}`);
  if (typeof texto !== "string") texto = ler(chave);
  if (typeof texto !== "string") return chave;
  return texto.replace(/\{\{(\w+)\}\}/g, (_tudo, nome) => String(opcoes[nome] ?? ""));
}
const i18nFalso = { useTranslation: () => ({ t, i18n: { language: "pt-BR" } }), initReactI18next: { type: "3rdParty", init: () => undefined } };

const MARCAS = new RegExp("[" + String.fromCharCode(0x300) + "-" + String.fromCharCode(0x36f) + "]", "g");
const PONTO_DO_MEIO = String.fromCharCode(0xb7);
const ORDINAL = String.fromCharCode(0xba);
const SETA = String.fromCharCode(0x2192);
const SETINHA = String.fromCharCode(0x203a);
/* Sem acento; o ponto do meio vira "-", o ordinal "o", as setas ">" e "->". */
const dobrar = (texto) =>
  String(texto ?? "")
    .normalize("NFD")
    .replace(MARCAS, "")
    .split(PONTO_DO_MEIO)
    .join("-")
    .split(ORDINAL)
    .join("o")
    .split(SETA)
    .join("->")
    .split(SETINHA)
    .join(">");
const textoDe = (elemento) => dobrar((elemento?.textContent ?? "").replace(/\s+/g, " ").trim());

function novaCasa() {
  const rascunhos = new Map();
  const gravou = (chamada) => {
    casa.chamadas.push(chamada);
    return Promise.resolve(true);
  };
  const casa = {
    segundaOnda: false,
    /* O que o cache dos produtos devolve (`useProdutoDoCache`): a copia que o servidor criou, por exemplo. */
    cache: undefined,
    chamadas: [],
    idas: [],
    focados: [],
    pode: { editar: true, marcas: false, configuracoes: false },
    data: {
      groupsById: new Map(),
      allProducts: [],
      allCategories: [],
      categories: [],
      stations: [],
      lens: { enabled: false, brands: [], activeBrandId: null },
    },
    prontidao: { porProduto: new Map(), contadores: {} },
    conexoes: [],
    historico: { entries: [], desfazer: () => undefined, desfazerVarios: async () => ({ desfeitas: 0, recusadas: [], falharam: [] }) },
    campos: {
      rascunhos,
      lerRascunho: (chave) => rascunhos.get(chave),
      guardarRascunho: (chave, valor) => (valor === undefined ? rascunhos.delete(chave) : rascunhos.set(chave, valor)),
      focar: (chave) => {
        casa.focados.push(chave);
        document.querySelector(`[data-campo="${chave}"]`)?.focus();
      },
    },
    gravacao: { estado: "ok", hora: "19:41", falhas: [], terminando: false, saida: null, registrarTentativa: () => () => undefined },
    actions: {
      setField: (produto, campo, mudanca, rotulo) => gravou(["setField", produto.id, campo, mudanca, rotulo?.key ?? null]),
      setDescription: (produto, texto) => gravou(["setDescription", produto.id, texto]),
      setPrice: (produto, centavos) => gravou(["setPrice", produto.id, centavos]),
      setActive: (produto, ativo) => gravou(["setActive", produto.id, ativo]),
      setAvailability: (produto, ligado) => gravou(["setAvailability", produto.id, ligado]),
      isPending: () => false,
      errorOf: () => null,
      shortErrorOf: () => null,
    },
    pagina: { isBusy: () => false, duplicate: async () => ({ ok: false, error: null }) },
    ir: (destino) => casa.idas.push(destino),
    lugar: { area: "produtos", pagina: "produto", produto: "p1", bloco: null, agrupar: null, filtro: null, ordem: "loja", lista: null, grupo: null, categoria: null, conexao: null },
    chegada: { veioDe: null, miniatura: null, serie: null, foco: null },
    lojaDaLente: { id: null, nome: "Caserita", todas: false, cor: null },
    largura: "larga",
    catalog: null,
  };
  return casa;
}
let casa = novaCasa();
const contextoFalso = {
  useCasa: () => casa,
  useSegundaOnda: () => casa.segundaOnda === true,
  CasaProvedor: ({ children }) => children,
};

const formatadores = loadComponent("ui/formatters.ts", { "react-i18next": i18nFalso });
formatadores.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });

const STUBS = {
  "../../casa-contexto": contextoFalso,
  "react-i18next": i18nFalso,
  "../../../../../ui/formatters": formatadores,
  "@tanstack/react-query": { useQueryClient: () => ({ getQueryData: () => casa.cache }), useQuery: () => ({ data: undefined }) },
  "../../../hooks/use-cardapio-data": { PRODUCTS_KEY: ["cardapio", "products"] },
};
const PASTA = "features/cardapio/casa/areas/produto/";
const BlocoNomeEPreco = loadComponent(`${PASTA}BlocoNomeEPreco.tsx`, STUBS).default;
const BlocoPreparo = loadComponent(`${PASTA}BlocoPreparo.tsx`, STUBS).default;
const { RodapeDoProduto } = loadComponent(`${PASTA}RodapeDoProduto.tsx`, { ...STUBS, "./use-banners-da-loja": { useDestaquesDaLoja: () => null } });
const { CabecaDoProduto } = loadComponent(`${PASTA}CabecaDoProduto.tsx`, STUBS);
/* O registro dos envios de foto e um so para a foto, a pergunta e o teste (como no app). */
const envios = loadComponent("features/cardapio/casa/envios-de-foto.ts");
const { FotoPrincipal } = loadComponent(`${PASTA}FotoPrincipal.tsx`, { ...STUBS, "../../envios-de-foto": envios });
const troca = loadComponent(`${PASTA}troca-com-foto.ts`, { ...STUBS, "../../envios-de-foto": envios });
const { Galeria } = loadComponent(`${PASTA}Galeria.tsx`, { ...STUBS, "../../envios-de-foto": envios });
const { useEditorEstreito } = loadComponent(`${PASTA}use-produto-aberto.ts`, STUBS);

const tecla = (elemento, key) =>
  act(async () => {
    elemento.dispatchEvent(new window.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  });
const focar = (elemento) =>
  act(async () => {
    elemento.focus();
  });
const sair = (elemento) =>
  act(async () => {
    elemento.blur();
  });

async function montar(t2, componente, props = {}) {
  const montagem = await mount(componente, props);
  t2.after(() => montagem.unmount());
  return montagem;
}
const botaoCom = (raiz, texto) => [...raiz.querySelectorAll("button")].find((botao) => textoDe(botao).startsWith(texto)) ?? null;

function produto(extra = {}) {
  return {
    id: "p1",
    name: "Calzone Tradicional",
    description: "Massa fechada",
    priceCents: 3990,
    compareAtCents: null,
    categoryId: "c1",
    category: { id: "c1", name: "Calzones", brands: [], mainStoreHidden: false },
    isActive: true,
    isAvailable: true,
    sortOrder: 1,
    type: "SIMPLE",
    tags: [],
    kitchenStationId: null,
    kitchenStation: null,
    fallbackStation: { id: "s1", name: "Cozinha" },
    preparationTimeMinutes: 25,
    modifierGroups: [],
    updatedAt: "2026-11-27T10:00:00.000Z",
    ...extra,
  };
}
function casaComCalzones() {
  casa = novaCasa();
  casa.data.allCategories = [{ id: "c1", name: "Calzones", isActive: true, brands: [], mainStoreHidden: false, sortOrder: 0 }];
  casa.data.categories = casa.data.allCategories;
  casa.data.allProducts = [produto(), produto({ id: "p2", name: "Calzone Doce", sortOrder: 2 }), produto({ id: "p0", name: "Calzone Mini", sortOrder: 0 })];
  casa.data.stations = [
    { id: "s1", name: "Cozinha", isActive: true, sortOrder: 1 },
    { id: "s2", name: "Bar", isActive: true, sortOrder: 2 },
  ];
}

test("nome: vazio e curto recusados no campo, sem gravar; o nome bom grava com o antes e o depois", async (t2) => {
  casaComCalzones();
  const { element } = await montar(t2, BlocoNomeEPreco, { produto: produto() });
  const nome = () => element.querySelector('[data-campo="produto.nome:p1"]');
  assert.ok(nome(), "o campo do nome tem o data-campo da casa");
  await focar(nome());
  await input(nome(), "   ");
  await sair(nome());
  assert.equal(textoDe(element.querySelector(".cda-ed-campo [role=alert]")), "O produto precisa de um nome.");
  assert.deepEqual(casa.chamadas, [], "o nome vazio nao vai ao servidor");

  await focar(nome());
  await input(nome(), "C");
  await sair(nome());
  assert.equal(textoDe(element.querySelector(".cda-ed-campo [role=alert]")), "O nome precisa de pelo menos 2 letras.");
  assert.deepEqual(casa.chamadas, []);

  await focar(nome());
  await input(nome(), "Calzone  da Casa ");
  assert.ok(element.querySelector(".cda-ed-campo [role=alert]") === null, "digitar de novo apaga o erro");
  await sair(nome());
  await flush();
  assert.deepEqual(casa.chamadas, [["setField", "p1", "name", { name: "Calzone da Casa" }, "cardapio.casa.produto.historico.nome"]]);
});

test("descricao: a escrita vai pela acao da descricao, e a vazia limpa o campo", async (t2) => {
  casaComCalzones();
  const { element } = await montar(t2, BlocoNomeEPreco, { produto: produto() });
  const descricao = () => element.querySelector('[data-campo="produto.descricao:p1"]');
  await focar(descricao());
  await input(descricao(), "Mussarela e oregano");
  await sair(descricao());
  await flush();
  assert.deepEqual(casa.chamadas, [["setDescription", "p1", "Mussarela e oregano"]]);
  casa.chamadas.length = 0;
  await focar(descricao());
  await input(descricao(), "");
  await sair(descricao());
  await flush();
  assert.deepEqual(casa.chamadas, [["setField", "p1", "description", { description: null }, "cardapio.history.description"]]);
});

test("etiquetas: a repetida e a quarta recusadas no campo; a nova grava a lista e e dita; Tirar grava sem ela", async (t2) => {
  casaComCalzones();
  const { element, render } = await montar(t2, BlocoNomeEPreco, { produto: produto({ tags: ["Nova receita"] }) });
  const campo = () => element.querySelector('[data-campo="produto.etiquetas:p1"]');
  await focar(campo());
  await input(campo(), "nova RECEITA");
  await tecla(campo(), "Enter");
  assert.match(textoDe(element), /Esta etiqueta ja esta no produto\./);
  assert.deepEqual(casa.chamadas, []);

  await input(campo(), "Mais pedida");
  await tecla(campo(), "Enter");
  await flush();
  assert.deepEqual(casa.chamadas, [["setField", "p1", "tags", { tags: ["Nova receita", "Mais pedida"] }, "cardapio.casa.produto.historico.etiquetas"]]);
  assert.equal(textoDe(element.querySelector(".cda-ed-ajuda--viva")), "Etiqueta posta: Mais pedida.");
  assert.equal(campo().value, "", "o campo esvazia para a proxima");

  casa.chamadas.length = 0;
  await render({ produto: produto({ tags: ["A", "B", "C"] }) });
  await focar(campo());
  await input(campo(), "Quarta");
  await tecla(campo(), "Enter");
  assert.match(textoDe(element), /O produto ja tem 3 etiquetas: tire uma para por outra\./);
  assert.deepEqual(casa.chamadas, []);

  const tirarB = element.querySelector('[aria-label="Tirar a etiqueta B"]');
  assert.ok(tirarB, "cada etiqueta tem o Tirar com o nome dela");
  await click(tirarB);
  await flush();
  assert.deepEqual(casa.chamadas, [["setField", "p1", "tags", { tags: ["A", "C"] }, "cardapio.casa.produto.historico.etiquetas"]]);
});

test("posicao real na loja e Mudar a ordem, que leva a ordem da categoria com o produto fechado", async (t2) => {
  casaComCalzones();
  const { element } = await montar(t2, BlocoNomeEPreco, { produto: produto() });
  const linha = element.querySelector(".cda-ed-posicao");
  assert.equal(textoDe(linha), "Posicao: 2o de 3 em Calzones - Mudar a ordem >");
  await click(botaoCom(linha, "Mudar a ordem"));
  assert.deepEqual(casa.idas, [{ pagina: "ordem", produto: null, bloco: null, categoria: "c1" }]);
});

test("preparo: Servico grava o tipo; o + grava o tempo de 5 em 5; a praca grava no toque, a marcada nao", async (t2) => {
  casaComCalzones();
  const { element } = await montar(t2, BlocoPreparo, { produto: produto() });
  assert.match(textoDe(element), /Vai para a Cozinha, a padrao\./, "sem praca propria, a ajuda diz a padrao");
  await click(botaoCom(element, "Servico"));
  await flush();
  assert.deepEqual(casa.chamadas, [["setField", "p1", "type", { type: "SERVICE" }, "cardapio.casa.produto.historico.tipo"]]);

  casa.chamadas.length = 0;
  await click(element.querySelector('[aria-label="Mais 5 minutos"]'));
  await flush();
  assert.deepEqual(casa.chamadas, [["setField", "p1", "prep", { preparationTimeMinutes: 30 }, "cardapio.casa.produto.historico.tempo"]]);

  casa.chamadas.length = 0;
  await click(botaoCom(element.querySelector('[data-campo="produto.praca:p1"]'), "Cozinha"));
  await flush();
  assert.deepEqual(casa.chamadas, [], "a padrao marcada: tocar de novo nao grava");
  await click(botaoCom(element.querySelector('[data-campo="produto.praca:p1"]'), "Bar"));
  await flush();
  assert.deepEqual(casa.chamadas, [["setField", "p1", "station", { kitchenStationId: "s2" }, "cardapio.casa.produto.historico.praca"]]);
});

test("rodape: Tirar pergunta no lugar com o foco em Manter; Sim tira; o Proximo diz a serie e vai com ela", async (t2) => {
  casaComCalzones();
  const idas = [];
  const serie = { ids: ["p0", "p1", "p2"], tipo: "categoria" };
  const { element, render } = await montar(t2, RodapeDoProduto, { produto: produto(), serie, estreito: false, aoIrPara: (id, qual) => idas.push([id, qual]) });
  const proximo = element.querySelector(".cda-ed-proximo");
  assert.equal(textoDe(proximo), "Proximo (3 de 3): Calzone Doce ->");
  assert.ok(botaoCom(element, "Anterior"), "o segundo da serie tem Anterior");
  await click(proximo);
  assert.equal(idas.length, 1);
  assert.equal(idas[0][0], "p2");
  assert.ok(idas[0][1] === serie, "o Proximo leva a mesma serie");

  await click(botaoCom(element, "Tirar do cardapio"));
  assert.equal(textoDe(element.querySelector(".cdk-ask__pergunta")), "Tirar Calzone Tradicional do cardapio?");
  assert.equal(
    textoDe(element.querySelector(".cdk-ask__consequencia")),
    "Some da loja, do balcao e do garcom. Da para por de volta.",
    "sem sujeito: a frase vale para o Calzone, o Kuat e a Pizza",
  );
  const manter = element.querySelector("[data-manter]");
  assert.ok(document.activeElement === manter, "o foco nasce em Manter no cardapio");
  assert.equal(textoDe(manter), "Manter no cardapio");
  await click(manter);
  assert.ok(element.querySelector("[data-manter]") === null, "Manter volta ao rodape");
  assert.deepEqual(casa.chamadas, []);

  await click(botaoCom(element, "Tirar do cardapio"));
  await click(botaoCom(element, "Sim, tirar do cardapio"));
  await flush();
  assert.deepEqual(casa.chamadas, [["setActive", "p1", false]]);

  await render({ produto: produto({ id: "p0", name: "Calzone Mini" }), serie, estreito: true, aoIrPara: () => undefined });
  assert.ok(botaoCom(element, "Anterior") === null, "o primeiro da serie nao tem Anterior");
  const curto = element.querySelector(".cda-ed-proximo");
  assert.equal(textoDe(curto), "Proximo (2 de 3) ->", "no editor estreito, o curto");
  assert.equal(dobrar(curto.getAttribute("aria-label")), "Proximo: Calzone Tradicional", "com o nome no rotulo acessivel");
});

test("rodape no celular: Tirar e Fazer uma copia no fim da pagina; Anterior e Proximo soltos para a barra fixa", async (t2) => {
  casaComCalzones();
  const serie = { ids: ["p0", "p1", "p2"], tipo: "categoria" };
  const comum = { produto: produto(), serie, estreito: true, aoIrPara: () => undefined };
  const acoes = await montar(t2, RodapeDoProduto, { ...comum, parte: "acoes" });
  assert.ok(botaoCom(acoes.element, "Tirar do cardapio"), "Tirar no fim da pagina");
  assert.ok(botaoCom(acoes.element, "Fazer uma copia"), "e a copia");
  assert.ok(botaoCom(acoes.element, "Anterior") === null && botaoCom(acoes.element, "Proximo") === null, "os passos nao ficam no fim da pagina");
  const passos = await montar(t2, RodapeDoProduto, { ...comum, parte: "passos" });
  assert.ok(passos.element.querySelector(".cdk-foot") === null, "soltos: os botoes sao filhos da barra fixa da casca, que os divide");
  assert.deepEqual(
    [...passos.element.children].map((filho) => textoDe(filho)),
    ["Anterior", "Proximo (3 de 3) ->"],
  );
});

test("cabeca: o que nao vende diz o motivo uma vez e fica sem chave; os lugares da 2a onda da pausa", async (t2) => {
  casaComCalzones();
  casa.segundaOnda = true;
  const props = {
    produto: produto(),
    estreito: false,
    partes: null,
    parteAVista: null,
    aoIrParte: () => undefined,
    aoVoltar: () => undefined,
    tituloId: "cda-ed-nome-teste",
  };
  const { element, render } = await montar(t2, CabecaDoProduto, props);
  const ondas = () => [...element.querySelectorAll(".cdk-wave2__rotulo")].map((rotulo) => textoDe(rotulo));
  assert.ok(element.querySelector(".cdk-sale"), "vendendo: a chave sozinha");
  assert.deepEqual(ondas(), ["Quem mudou", "Volta quando?"], "a pausa com hora na fileira de selos; sem lojas, sem a pausa por loja");

  const bordas = {
    id: "g:g2:sem-opcao",
    nivel: "naoVende",
    regra: "group-empty",
    alvo: { tipo: "grupo", id: "g2" },
    produtos: ["p1"],
    conserto: { tipo: "ir", destino: { area: "complementos", grupo: "g2" } },
    texto: { key: "cardapio.casa.completude.texto.grupoSemOpcao", params: { count: 1, nome: "Bordas" } },
  };
  casa.prontidao = { porProduto: new Map([["p1", [bordas]]]), contadores: {} };
  await render(props);
  assert.ok(element.querySelector(".cdk-sale") === null, "nao vende: a chave sai da linha 1 ate o conserto");
  assert.match(textoDe(element.querySelector(".cda-ed-naovende")), /^Nao vende: Bordas nao tem opcao a venda - Ver Bordas >$/);
  assert.equal(textoDe(element).split("Nao vende").length - 1, 1, "o motivo e dito uma vez (o leitor de tela tambem ouve uma vez)");
  assert.deepEqual(ondas(), ["Quem mudou"], "sem chave, sem a pausa com hora");

  casa.prontidao = { porProduto: new Map(), contadores: {} };
  casa.data.lens = { enabled: true, brands: [], activeBrandId: null };
  await render({ ...props, estreito: true });
  assert.ok(element.querySelector(".cda-ed-lojas"), "com lojas, a linha Vende em");
  assert.deepEqual(
    [...element.querySelectorAll(".cda-ed-cabeca__ondas .cdk-wave2__rotulo")].map((rotulo) => textoDe(rotulo)),
    ["Volta quando?", "Pausar so numa loja"],
    "no editor estreito, as duas descem para a fileira junto da linha Vende em",
  );
});

test("Fazer uma copia: pede a copia ja pausada, pausa se o servidor a criar vendendo e so entao abre a copia", async (t2) => {
  casaComCalzones();
  const pedidos = [];
  casa.pagina = {
    isBusy: () => false,
    duplicate: async (original, nome) => {
      pedidos.push({ id: original.id, vendendo: original.isAvailable, nome: dobrar(nome) });
      return { ok: true, value: { productId: "p9", complete: true } };
    },
  };
  const idas = [];
  const serie = { ids: ["p0", "p1", "p2"], tipo: "categoria" };
  const { element } = await montar(t2, RodapeDoProduto, {
    produto: produto(),
    serie,
    estreito: false,
    aoIrPara: (id, qual) => idas.push({ id, serie: qual, chamadas: casa.chamadas.map((chamada) => chamada.join(" ")) }),
  });

  /* O original vende: a copia sai PAUSADA no pedido (o gancho da pagina so liga a copia de quem vende). */
  await click(botaoCom(element, "Fazer uma copia"));
  await flush();
  assert.deepEqual(pedidos, [{ id: "p1", vendendo: false, nome: "Calzone Tradicional (copia)" }]);
  assert.deepEqual(casa.chamadas, [], "nada a pausar depois: nenhuma pausa entra no historico (o Desfazer nao liga a copia)");
  assert.deepEqual(idas, [{ id: "p9", serie: null, chamadas: [] }], "abre a copia, fora da serie");

  /* Se mesmo assim o servidor a criou vendendo (o cache relido diz), a tela pausa antes de abrir. */
  casa.cache = [produto({ id: "p9", name: "Calzone Tradicional (copia)", isAvailable: true })];
  await click(botaoCom(element, "Fazer uma copia"));
  await flush();
  assert.equal(pedidos.length, 2);
  assert.equal(pedidos[1].vendendo, false);
  assert.deepEqual(casa.chamadas, [["setAvailability", "p9", false]]);
  assert.deepEqual(idas[1], { id: "p9", serie: null, chamadas: ["setAvailability p9 false"] }, "pausou antes de abrir a copia");
});

test("preco de antes: tambem na pizza cobrada pelo sabor, maior que o 'a partir de' que a loja mostra", async (t2) => {
  casaComCalzones();
  casa.data.groupsById = new Map([
    [
      "g1",
      {
        id: "g1",
        name: "Sabores",
        isActive: true,
        isRequired: true,
        minSelected: 1,
        maxSelected: 1,
        pricingMode: "ADDITIVE",
        builderRole: "STANDARD",
        modifiers: [
          { id: "o1", name: "Mussarela", priceCents: 6090, isActive: true, sortOrder: 0 },
          { id: "o2", name: "Atum", priceCents: 7290, isActive: true, sortOrder: 1 },
        ],
      },
    ],
  ]);
  const pizza = produto({ priceCents: 0, modifierGroups: [{ modifierGroupId: "g1", sortOrder: 0 }] });
  const { element } = await montar(t2, BlocoNomeEPreco, { produto: pizza });
  assert.match(textoDe(element), /a partir de R\$ 60,90/, "o preco da pizza e o 'a partir de', em leitura");
  const antes = () => element.querySelector('[data-campo="produto.precoAntes:p1"]');
  assert.ok(antes(), "o campo Preco de antes existe na pizza montada");

  await focar(antes());
  await input(antes(), "59,90");
  await sair(antes());
  await flush();
  assert.equal(
    textoDe(element.querySelector('[data-inv~="1.preco-antes"] [role=alert]')),
    "O preco de antes precisa ser maior que o de hoje, R$ 60,90.",
    "o de hoje e o 'a partir de' (a loja so risca acima dele)",
  );
  assert.deepEqual(casa.chamadas, []);

  await focar(antes());
  await input(antes(), "69,90");
  await sair(antes());
  await flush();
  assert.deepEqual(casa.chamadas, [["setField", "p1", "before", { compareAtCents: 6990 }, "cardapio.casa.produto.historico.precoAntes"]]);
});

test("galeria: a gravacao que nao passa fica embaixo das casas, com Tentar de novo que refaz; a foto que subiu e nao gravou tambem", async (t2) => {
  casaComCalzones();
  const registros = new Map();
  casa.gravacao = {
    ...casa.gravacao,
    registrarTentativa: (chave, tentar) => {
      registros.set(chave, tentar);
      return () => {
        if (registros.get(chave) === tentar) registros.delete(chave);
      };
    },
  };
  let aceita = false;
  casa.actions = {
    ...casa.actions,
    setField: (alvo, campo, mudanca, rotulo) => {
      casa.chamadas.push(["setField", alvo.id, campo, mudanca, rotulo?.key ?? null]);
      return Promise.resolve(aceita);
    },
  };
  const A = "https://bancada.test/g/a.webp";
  const B = "https://bancada.test/g/b.webp";
  const C = "https://bancada.test/g/c.webp";
  const props = { produto: produto({ galleryImageUrls: [A, B] }), editavel: true };
  const { element, render } = await montar(t2, Galeria, props);
  /* Depois de desmontar (os ganchos do teste correm na ordem): o registro dos envios volta limpo. */
  t2.after(() => envios.escrever("galeria:p1", { ...envios.SEM_ENVIO, vez: envios.proximaVez() }));
  const recusa = () => element.querySelector(".cda-ed-recusa");
  assert.ok(recusa() === null, "sem recusa, nada embaixo das casas");

  /* "Descer" a primeira com o produto ocupado: a acao recusa calada, e a galeria diz no lugar. */
  await click(element.querySelector(".cda-ed-casa--cheia"));
  await click([...document.querySelectorAll(".cdk-pop__item")].find((item) => textoDe(item) === "Descer"));
  await flush();
  const descer = ["setField", "p1", "gallery", { galleryImageUrls: [B, A] }, "cardapio.casa.produto.historico.galeria"];
  assert.deepEqual(casa.chamadas, [descer]);
  assert.equal(textoDe(recusa().querySelector("span")), "Nao foi salvo");
  assert.ok(registros.has("produto:p1:gallery"), "o Tentar de novo da pergunta de saida sabe refazer");

  /* "Tentar de novo" refaz o mesmo pedido; gravou, a linha sai e o registro tambem. */
  aceita = true;
  casa.chamadas.length = 0;
  await click(botaoCom(recusa(), "Tentar de novo"));
  await flush();
  assert.deepEqual(casa.chamadas, [descer]);
  assert.ok(recusa() === null);
  assert.ok(!registros.has("produto:p1:gallery"));

  /* A foto que subiu e nao foi gravada (no registro dos envios, vale numa montagem nova): o Tentar de novo a grava no fim. */
  await act(async () => {
    envios.escrever("galeria:p1", { ...envios.SEM_ENVIO, semGravar: C, vez: envios.proximaVez() });
  });
  assert.equal(textoDe(recusa().querySelector("span")), "Nao foi salvo");
  assert.ok(registros.has("produto:p1:gallery"));
  casa.chamadas.length = 0;
  await click(botaoCom(recusa(), "Tentar de novo"));
  await flush();
  assert.deepEqual(casa.chamadas, [["setField", "p1", "gallery", { galleryImageUrls: [A, B, C] }, "cardapio.casa.produto.historico.galeria"]]);
  assert.equal(envios.lerRegistro("galeria:p1").semGravar, null, "gravou: o registro esquece a foto");
  assert.ok(recusa() === null);

  /* A recusa do servidor fica dita no lugar; sem saber o que refazer, sem o botao. */
  casa.actions.errorOf = (id, campo) => (id === "p1" && campo === "gallery" ? "Seu perfil nao pode mudar isto." : null);
  await render(props);
  assert.equal(textoDe(recusa().querySelector("span")), "Seu perfil nao pode mudar isto.");
  assert.ok(botaoCom(recusa(), "Tentar de novo") === null);
});

test("so leitura: os campos viram texto e nada grava", async (t2) => {
  casaComCalzones();
  casa.pode = { editar: false, marcas: false, configuracoes: false };
  const { element } = await montar(t2, BlocoNomeEPreco, { produto: produto({ tags: ["Mais pedida"] }) });
  assert.ok(element.querySelector("textarea, input") === null, "nenhum campo de escrever");
  assert.match(textoDe(element), /Calzone Tradicional/);
  assert.match(textoDe(element), /Mais pedida/);
  const preparo = await montar(t2, BlocoPreparo, { produto: produto() });
  assert.ok(preparo.element.querySelector("button, input") === null, "o Preparo tambem e so texto");
  assert.match(textoDe(preparo.element), /25 min/);
});

test("troca de marca com a foto subindo: a pergunta no lugar da foto; Esperar fica; Cancelar o envio para a foto e segue a troca", async (t2) => {
  casaComCalzones();
  /* A costura pedida a casa: quem segura a troca se registra, e a guarda da troca de marca chama cada um. */
  const registrados = [];
  casa.gravacao = {
    ...casa.gravacao,
    segurarTroca: (segurar) => {
      registrados.push(segurar);
      return () => {
        const posicao = registrados.indexOf(segurar);
        if (posicao >= 0) registrados.splice(posicao, 1);
      };
    },
  };
  assert.deepEqual(troca.chavesDasFotos("p1"), ["produto:p1", "galeria:p1"], "contam a capa e a galeria do produto");
  const [capa, galeria] = troca.chavesDasFotos("p1");
  const subir = (chave, envio = {}) => {
    const controle = new AbortController();
    envios.guardarControle(chave, controle);
    envios.escrever(chave, { ...envios.SEM_ENVIO, envio: { fase: "enviando", porcento: 42, lento: false, ...envio }, vez: envios.proximaVez() });
    return controle;
  };
  const parar = (chave) => envios.escrever(chave, { ...envios.SEM_ENVIO, vez: envios.proximaVez() });

  const montagem = await mount(FotoPrincipal, { produto: produto({ imageUrl: "https://bancada.test/f/antes.webp" }), variante: "palco", lider: true });
  const { element } = montagem;
  let desmontou = false;
  t2.after(async () => {
    if (!desmontou) await montagem.unmount();
    parar(capa);
    parar(galeria);
  });
  assert.equal(registrados.length, 1, "a pagina se registra na casa para segurar a troca");
  const segurar = registrados[0];
  let trocou = 0;
  const pedirTroca = async () => {
    let segurou = null;
    await act(async () => {
      segurou = segurar(() => (trocou += 1));
    });
    return segurou;
  };
  const caixa = () => element.querySelector(".cda-ed-troca");

  assert.equal(await pedirTroca(), false, "sem foto subindo, a casa decide");
  assert.ok(caixa() === null);

  let controle = null;
  await act(async () => {
    controle = subir(capa);
  });
  assert.equal(troca.fotoSubindo("p1"), true);
  assert.equal(await pedirTroca(), true, "com a foto subindo, a pagina segura a troca");
  assert.equal(textoDe(caixa().querySelector(".cdk-ask__pergunta")), "A foto de Calzone Tradicional ainda esta subindo.");
  const esperar = caixa().querySelector("[data-manter]");
  assert.equal(textoDe(esperar), "Esperar");
  assert.ok(document.activeElement === esperar, "o foco nasce em Esperar");
  assert.ok(botaoCom(caixa(), "Cancelar o envio"), "e o Cancelar o envio ao lado");
  assert.ok(element.querySelector(".cda-ed-foto.cda-ed-foto--troca"), "enquanto ela pergunta, o Cancelar envio do campo sai (um cancelar so)");
  assert.equal(textoDe(element.querySelector(".cdf-photo__trocar")), "Enviando 42%", "o andamento continua no botao da foto");

  await click(esperar);
  assert.ok(caixa() === null, "Esperar fecha a pergunta");
  assert.equal(trocou, 0, "e a troca nao acontece");
  assert.equal(controle.signal.aborted, false, "e a foto continua subindo");
  assert.ok(document.activeElement === element.querySelector(".cdf-photo__trocar"), "o foco volta a foto");

  assert.equal(await pedirTroca(), true);
  await tecla(caixa().querySelector("[data-manter]"), "Escape");
  assert.ok(caixa() === null, "o Esc espera");
  assert.equal(trocou, 0);
  assert.equal(controle.signal.aborted, false);

  assert.equal(await pedirTroca(), true);
  await click(botaoCom(caixa(), "Cancelar o envio"));
  assert.equal(controle.signal.aborted, true, "Cancelar o envio para a foto");
  assert.equal(trocou, 1, "e a troca segue pela guarda da casa");
  assert.ok(caixa() === null);
  await act(async () => parar(capa));

  let daGaleria = null;
  await act(async () => {
    daGaleria = subir(galeria);
  });
  assert.equal(await pedirTroca(), true, "a foto da galeria subindo tambem segura");
  await click(botaoCom(caixa(), "Cancelar o envio"));
  assert.equal(daGaleria.signal.aborted, true, "e cancelar para a galeria");
  assert.equal(trocou, 2);
  await act(async () => parar(galeria));

  await act(async () => {
    controle = subir(capa);
  });
  assert.equal(await pedirTroca(), true);
  await act(async () => parar(capa));
  await flush();
  assert.ok(caixa() === null, "a foto terminou com a pergunta aberta: ela fecha sozinha");
  assert.equal(trocou, 2, "e a pessoa fica");

  await act(async () => {
    subir(capa, { fase: "conferindo", porcento: 100, gravando: true });
  });
  assert.equal(troca.fotoSubindo("p1"), false, "o PATCH da foto ja saiu: cancelar nao desfaz mais nada");
  assert.equal(await pedirTroca(), false, "e a casa decide");
  assert.ok(caixa() === null);
  await act(async () => parar(capa));

  await montagem.unmount();
  desmontou = true;
  assert.equal(registrados.length, 0, "fechar o produto tira o registro");
});

/* ------------------ a costura i: o leitor ouve o rotulo e o valor ------------------ */

/** O nome que o leitor de tela monta pelo `aria-labelledby`: o texto de cada id, na ordem. */
const nomePeloRotulo = (botao) =>
  (botao.getAttribute("aria-labelledby") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => textoDe(document.getElementById(id)))
    .join(" ");

/**
 * A trava da costura i (a mesma do Custo e do Trazer): os ids do
 * `aria-labelledby` existem, o primeiro e o `label[for]` do botao e o nome
 * montado e o rotulo mais o texto do botao.
 */
function conferirListaFechada(raiz, botao, esperado) {
  const rotulo = [...raiz.querySelectorAll("label")].find((no) => no.htmlFor === botao.id) ?? null;
  assert.ok(rotulo, "a lista fechada tem rotulo");
  const ids = (botao.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
  assert.deepEqual(ids, [rotulo.id, botao.id], "nomeada pelo rotulo e pelo proprio texto");
  assert.ok(
    ids.every((id) => document.getElementById(id) !== null),
    "todo id do nome existe",
  );
  assert.equal(nomePeloRotulo(botao), `${textoDe(rotulo)} ${textoDe(botao)}`);
  assert.equal(nomePeloRotulo(botao), esperado, "o leitor ouve a escolha, nao so o nome do campo");
}

test("a costura i: Categoria e Quem prepara (o botao, com mais de 4 pracas) se nomeiam pelo rotulo e pelo valor", async (t2) => {
  casaComCalzones();
  const nome = await montar(t2, BlocoNomeEPreco, { produto: produto() });
  const categoria = nome.element.querySelector('[data-campo="produto.categoria:p1"]');
  assert.ok(categoria && categoria.tagName === "BUTTON" && categoria.getAttribute("aria-haspopup") === "menu", "a categoria e lista fechada");
  conferirListaFechada(nome.element, categoria, "Categoria Calzones");

  /* Com 5 pracas o segmentado nao cabe: "Quem prepara" vira o botao com o painel preso. */
  casa.data.stations = [
    { id: "s1", name: "Cozinha", isActive: true, sortOrder: 1 },
    { id: "s2", name: "Bar", isActive: true, sortOrder: 2 },
    { id: "s3", name: "Chapa", isActive: true, sortOrder: 3 },
    { id: "s4", name: "Forno", isActive: true, sortOrder: 4 },
    { id: "s5", name: "Sobremesas", isActive: true, sortOrder: 5 },
  ];
  const preparo = await montar(t2, BlocoPreparo, { produto: produto() });
  const praca = preparo.element.querySelector('[data-campo="produto.praca:p1"]');
  assert.ok(praca && praca.tagName === "BUTTON" && praca.getAttribute("aria-haspopup") === "menu", "com 5 pracas, o botao do painel preso");
  conferirListaFechada(preparo.element, praca, "Quem prepara Cozinha");
});

/* ------------------------------ o editor que alarga ------------------------------ */

test("o editor que alarga: aberto no celular (sem editor) e alargado, a medida segue o editor de agora; o que desmonta deixa de ser observado", async (t2) => {
  const observados = new Set();
  let largura = 658;
  const temObservador = Object.hasOwn(globalThis, "ResizeObserver");
  const observadorReal = globalThis.ResizeObserver;
  /* O jsdom nao mede: o editor tem a largura do palco (658 a 1366, 1200 a 1920) no clientWidth, que o
     gancho le no desenho em que o editor aparece. Os outros elementos seguem com a medida do jsdom. */
  const doHtml = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
  const doElemento = Object.getOwnPropertyDescriptor(window.Element.prototype, "clientWidth");
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get() {
      return this.classList.contains("cdk-editor") ? largura : doElemento.get.call(this);
    },
  });
  /* O observador de mentira so guarda o alvo: ele nunca avisa ao observar (com a janela escondida, o de
     verdade nao avisa nada); so avisa quando o teste muda a largura com o editor na tela. */
  globalThis.ResizeObserver = class {
    constructor(avisar) {
      this.avisar = avisar;
      this.alvos = [];
    }
    observe(alvo) {
      this.alvos.push(alvo);
      observados.add(this);
    }
    disconnect() {
      observados.delete(this);
    }
  };
  t2.after(() => {
    if (doHtml) Object.defineProperty(HTMLElement.prototype, "clientWidth", doHtml);
    else delete HTMLElement.prototype.clientWidth;
    if (temObservador) globalThis.ResizeObserver = observadorReal;
    else delete globalThis.ResizeObserver;
  });
  const redimensionar = (nova) =>
    act(async () => {
      largura = nova;
      for (const observador of observados) observador.avisar([{ contentRect: { width: nova } }]);
    });
  const sonda = { estreito: null };
  /* A pagina do produto como ela e (o editor so existe fora do celular), pelo ref de objeto (o de hoje) e pelo ref de funcao (o de Canais). */
  function PeloObjeto({ celular }) {
    const editor = React.useRef(null);
    sonda.estreito = useEditorEstreito(editor);
    return celular ? null : React.createElement("section", { ref: editor, className: "cdk-editor" });
  }
  function PelaFuncao({ celular }) {
    const [no, setNo] = React.useState(null);
    sonda.estreito = useEditorEstreito(no);
    return celular ? null : React.createElement("section", { ref: setNo, className: "cdk-editor" });
  }
  for (const [jeito, Pagina] of [
    ["ref de objeto", PeloObjeto],
    ["ref de funcao", PelaFuncao],
  ]) {
    largura = 658;
    const montagem = await mount(Pagina, { celular: true });
    const editorNaTela = () => montagem.element.querySelector(".cdk-editor");
    assert.equal(sonda.estreito, false, `${jeito}: no celular nao ha editor para medir`);
    assert.equal(observados.size, 0);

    await montagem.render({ celular: false });
    assert.equal(sonda.estreito, true, `${jeito}: alargou, e o editor de 658 e medido no desenho em que aparece, sem esperar o observador`);
    assert.equal(observados.size, 1);
    assert.ok([...observados][0].alvos.at(-1) === editorNaTela(), `${jeito}: mede o editor que esta na tela`);

    /* Com o editor na tela, quem diz a largura nova e o observador, nos dois sentidos. */
    await redimensionar(1200);
    assert.equal(sonda.estreito, false, `${jeito}: a janela alargou com o editor aberto`);
    await redimensionar(658);
    assert.equal(sonda.estreito, true, `${jeito}: e estreitou de novo`);

    await montagem.render({ celular: true });
    assert.equal(observados.size, 0, `${jeito}: o editor que desmontou deixa de ser observado`);

    largura = 1200;
    await montagem.render({ celular: false });
    assert.equal(sonda.estreito, false, `${jeito}: o estado segue o editor novo, largo`);
    assert.equal(observados.size, 1);
    assert.ok([...observados][0].alvos.at(-1) === editorNaTela(), `${jeito}: o observador e o do editor novo`);

    await montagem.unmount();
    assert.equal(observados.size, 0, `${jeito}: fechar o produto solta o observador`);
  }
});
