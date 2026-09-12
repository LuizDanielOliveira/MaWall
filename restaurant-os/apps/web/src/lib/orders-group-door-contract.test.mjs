import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { catalogValue, loadCatalogCore } from "./locale-catalog.mjs";
import {
  findRecorded,
  filterRecorded,
  resetRecordedElements,
} from "./testing/jsx-recorder.mjs";
import { initPtBrI18n, registerTsxHooks, staticMarkup } from "./testing/mount-tsx.mjs";

/**
 * NENHUM PEDIDO SEM PORTA DE SAIDA.
 *
 * A lista da Central CLIPA o que nao cabe — o mockup nao rola a fila de
 * trabalho. Mas clipe sem caminho de volta e PIOR que a rolagem que ele veio
 * tirar: a rolagem escondia COM saida, o clipe escondia sem nenhuma. Numa tela
 * apertada a conta anterior dava o espaco inteiro ao primeiro grupo e o
 * seguinte ficava com cabecalho e ZERO linhas: comida pronta esperando saida,
 * contada no cabecalho e inalcancavel na tela.
 *
 * Duas garantias, as duas medidas aqui:
 *
 *  1. PISO DE UMA LINHA. Todo grupo com pedido leva a primeira linha antes de
 *     qualquer grupo levar a segunda (a conta pura, avaliada de verdade).
 *  2. PORTA. O cabecalho — rotulo e contagem juntos — e um BOTAO que abre o
 *     grupo INTEIRO, e o `onClick` dele e chamado para valer neste contrato
 *     (gravador de elementos), nao procurado como texto no fonte. Quando nao
 *     sobra nenhuma linha, o cabecalho deixa de ser rotulo e vira LINHA-RESUMO
 *     clicavel — cabecalho sozinho, sem linha e sem porta, e o pior dos
 *     mundos.
 */
registerTsxHooks({
  recordJsx: true,
  stubs: {
    "/lib/api.ts":
      "export const api = {}; export class ApiError extends Error {}",
  },
});

const { fitGroupRows, groupHeadKind } = await import(
  "../components/orders/orders-fit-rows.ts"
);
const { OrdersList } = await import("../components/orders/OrdersList.tsx");
const { createElement } = await import("react");
const { configureFormatting } = await import("../ui/formatters.ts");
// A regionalizacao e da FILIAL e nunca tem padrao: sem ela o cartao levanta
// `BRANCH_REGIONALIZATION_NOT_CONFIGURED` ao formatar dinheiro.
configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
await initPtBrI18n();

const css = readFileSync(
  new URL("../components/orders/orders-v3.css", import.meta.url),
  "utf8",
).replace(/\/\*[\s\S]*?\*\//g, "");

/** As declaracoes da regra cujo seletor e exatamente o dado. */
function regra(seletor) {
  for (const achado of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (achado[1].trim().replace(/\s+/g, " ") !== seletor) continue;
    const declaracoes = new Map();
    for (const parte of achado[2].split(";")) {
      const dois = parte.indexOf(":");
      if (dois === -1) continue;
      declaracoes.set(parte.slice(0, dois).trim(), parte.slice(dois + 1).trim());
    }
    return declaracoes;
  }
  return null;
}

const grupo = (key, linhas, headerExtent = 36) => ({
  key,
  headerExtent,
  rowExtents: Array.from({ length: linhas }, () => 68),
});

const pedido = (id, code) => ({
  id,
  code,
  origin: "INTERNAL",
  channel: "COUNTER",
  status: "READY",
  createdAt: "2026-09-12T12:00:00.000Z",
  items: [],
  totalCents: 1000,
  delivery: null,
  channelLink: null,
});

function listaComGrupos(props) {
  resetRecordedElements();
  return staticMarkup(
    createElement(OrdersList, {
      groups: props.groups,
      selectedOrderId: null,
      now: Date.parse("2026-09-12T12:30:00.000Z"),
      loading: false,
      doneExpanded: props.doneExpanded ?? false,
      onToggleDone: () => {},
      onSelect: () => {},
      openGroup: props.openGroup ?? null,
      onOpenGroup: props.onOpenGroup ?? (() => {}),
    }),
  );
}

test("piso de uma linha: nenhum grupo com pedido some inteiro para o vizinho", () => {
  /*
   * 36 + 36 de cabecalho = 72; sobram 228 para linhas de 68.
   *
   * A conta gulosa dava 3 linhas ao primeiro grupo e ZERO ao segundo — e o
   * segundo e "Pronto para sair". Agora cada um leva a primeira linha (136) e
   * o resto (92) vai para o mais urgente: 2 e 1.
   */
  const conta = fitGroupRows({
    available: 300,
    groups: [grupo("decidir", 5), grupo("prontos", 5)],
  });
  assert.ok(
    conta.prontos >= 1,
    "o grupo seguinte ficou com cabecalho e zero linhas: comida pronta invisivel",
  );
  assert.ok(conta.decidir >= 1, "o grupo urgente perdeu o piso");
  assert.equal(conta.decidir, 2);
  assert.equal(conta.prontos, 1);
  // O piso nunca inventa espaco: a soma das linhas continua cabendo.
  assert.ok((conta.decidir + conta.prontos) * 68 + 72 <= 300);
});

test("o piso vale para TODOS os grupos com pedido, nao so para os dois primeiros", () => {
  const chaves = ["decidir", "prontos", "producao", "rota", "agendados"];
  const conta = fitGroupRows({
    available: 5 * 36 + 5 * 68,
    groups: chaves.map((key) => grupo(key, 7)),
  });
  for (const key of chaves) {
    assert.ok(conta[key] >= 1, `${key} ficou sem nenhuma linha a vista`);
  }
});

test("grupo que nao coube nenhuma linha vira LINHA-RESUMO, nunca cabecalho solto", () => {
  // A regra pura que a tela publica no atributo do cabecalho.
  assert.equal(groupHeadKind({ shown: 3, total: 9 }), "rows");
  assert.equal(groupHeadKind({ shown: 0, total: 9 }), "summary");
  assert.equal(groupHeadKind({ shown: 0, total: 0 }), "rows");

  // E a folha desenha essa linha como ALVO, nao como rotulo de 11px.
  const resumo = regra('.orders-center .orders-group-head[data-head="summary"]');
  assert.ok(resumo, "a folha nao desenha a linha-resumo");
  assert.match(
    resumo.get("min-block-size") ?? "",
    /^2(\.\d+)?rem$/,
    "a linha-resumo precisa ter tamanho de alvo de toque",
  );
});

test("o cabecalho e um BOTAO e o clique abre o grupo INTEIRO", async () => {
  const abertos = [];
  await listaComGrupos({
    groups: [
      { key: "decidir", orders: [pedido("a", "1001")], total: 9 },
      { key: "prontos", orders: [pedido("b", "1002")], total: 40 },
    ],
    onOpenGroup: (key) => abertos.push(key),
  });

  const porta = findRecorded(
    (props) => props["data-open-group"] === "prontos",
  );
  assert.ok(porta, "o cabecalho de 'Pronto para sair' nao e uma porta");
  assert.equal(porta.type, "button", "a porta tem de ser um botao de verdade");
  assert.equal(
    porta.props.type,
    "button",
    "botao sem type dentro de formulario submete a pagina",
  );
  assert.equal(
    typeof porta.props["aria-label"],
    "string",
    "a porta precisa de nome acessivel: o rotulo dela e so o kicker",
  );
  assert.match(porta.props["aria-label"], /40/, "o nome nao diz quantos ha la");

  // O CLIQUE, chamado de verdade.
  porta.props.onClick();
  assert.deepEqual(abertos, ["prontos"]);
});

test("aberta a porta, TODOS os pedidos do grupo aparecem, com caminho de volta", async () => {
  const todos = Array.from({ length: 12 }, (_, i) =>
    pedido(`p${i}`, `20${i}`),
  );
  const fechados = [];
  const markup = await listaComGrupos({
    groups: [
      { key: "decidir", orders: [pedido("a", "1001")], total: 1 },
      { key: "prontos", orders: todos, total: 12 },
    ],
    openGroup: "prontos",
    onOpenGroup: (key) => fechados.push(key),
  });

  const codigo = (code) => `class="order-row-code">${code}<`;
  for (const order of todos) {
    assert.ok(
      markup.includes(codigo(order.code)),
      `o pedido ${order.code} nao aparece na vista do grupo inteiro`,
    );
  }
  // Os outros grupos saem de cena: a vista e daquele estado.
  assert.ok(!markup.includes(codigo("1001")));
  // E nada fica escondido por `hidden`: a vista existe para mostrar TUDO.
  // (`hidden=""` e o atributo booleano; `aria-hidden="true"` e outra coisa.)
  assert.ok(
    !markup.includes('hidden=""'),
    "a vista do grupo inteiro voltou a esconder linha",
  );

  const volta = findRecorded(
    (props) => props.className === "orders-group-back",
  );
  assert.ok(volta, "a vista de grupo nao tem caminho de volta");
  volta.props.onClick();
  assert.deepEqual(fechados, [null], "o voltar nao fecha a vista");

  const rotulo = catalogValue(await loadCatalogCore("pt-BR"), "orders.groups.backToAll");
  assert.ok(markup.includes(rotulo), "o caminho de volta nao tem PALAVRA");
});

test("a PORTA nao vira esconderijo: a decisao pendente atravessa a vista de grupo", async () => {
  /*
   * O que a propria cura pode esconder.
   *
   * A vista de grupo mostra um estado so. Enquanto o operador le "Concluidos
   * hoje", pode chegar um pedido com prazo de 8 minutos correndo — e ele nao
   * estaria em lugar nenhum daquela tela. A regra e a mesma da lista: o que
   * nao esta a vista e ANUNCIADO, e o anuncio e PORTA.
   */
  const abertos = [];
  const markup = await listaComGrupos({
    groups: [
      { key: "decidir", orders: [pedido("d1", "9001")], total: 4 },
      { key: "concluidos", orders: [pedido("c1", "9002")], total: 40 },
    ],
    openGroup: "concluidos",
    onOpenGroup: (key) => abertos.push(key),
  });

  assert.ok(
    markup.includes("4"),
    "a vista do grupo nao diz quantos pedidos esperam decisao",
  );
  const faixa = findRecorded(
    (props) => props.className === "orders-group-urgent",
  );
  assert.ok(faixa, "a decisao pendente sumiu atras da porta");
  assert.equal(faixa.type, "button", "o anuncio tem de ser PORTA, nao rotulo");
  faixa.props.onClick();
  assert.deepEqual(abertos, ["decidir"], "a faixa nao leva ao grupo urgente");

  // Ela nao aparece quando nao ha nada a decidir — nem dentro do proprio
  // grupo urgente, onde seria um aviso sobre a tela que o operador ja esta
  // olhando.
  await listaComGrupos({
    groups: [{ key: "concluidos", orders: [pedido("c1", "9002")], total: 40 }],
    openGroup: "concluidos",
  });
  assert.equal(
    filterRecorded((props) => props.className === "orders-group-urgent").length,
    0,
  );
  await listaComGrupos({
    groups: [{ key: "decidir", orders: [pedido("d1", "9001")], total: 4 }],
    openGroup: "decidir",
  });
  assert.equal(
    filterRecorded((props) => props.className === "orders-group-urgent").length,
    0,
  );
});

test("a vista de grupo rola por dentro — e so ela", () => {
  const vista = regra(".orders-center .orders-group-view");
  assert.ok(vista, "a vista de grupo nao existe na folha");
  assert.match(
    vista.get("overflow-y") ?? "",
    /auto|scroll/,
    "a vista existe para mostrar TUDO: sem rolagem ela volta a clipar",
  );

  const lista = regra(".orders-center .orders-list");
  assert.ok(lista);
  assert.doesNotMatch(
    `${lista.get("overflow") ?? ""} ${lista.get("overflow-y") ?? ""}`,
    /auto|scroll/,
    "a fila de trabalho voltou a rolar: rolagem ali e esconderijo",
  );
});

test("a porta tem foco visivel: o teclado nao pode perder o caminho", () => {
  const foco = regra(".orders-center .orders-group-open:focus-visible");
  assert.ok(foco, "a porta do grupo nao acende no foco do teclado");
  assert.ok(
    foco.has("box-shadow") || foco.has("outline-color") || foco.has("outline"),
    "foco sem anel visivel e foco invisivel",
  );
  const voltaFoco = regra(".orders-center .orders-group-back:focus-visible");
  assert.ok(voltaFoco, "o caminho de volta nao acende no foco do teclado");
});

test("as duas chaves da porta existem nos DOIS catalogos", async () => {
  for (const locale of ["pt-BR", "en-US"]) {
    const catalogo = await loadCatalogCore(locale);
    for (const chave of ["orders.groups.openGroup", "orders.groups.backToAll"]) {
      const texto = catalogValue(catalogo, chave);
      assert.equal(typeof texto, "string", `${locale} sem ${chave}`);
      assert.ok(texto.trim().length >= 4, `${locale}: ${chave} curto demais`);
    }
    assert.match(
      catalogValue(catalogo, "orders.groups.openGroup"),
      /\{\{count\}\}/,
      `${locale}: a porta nao diz quantos pedidos ha do outro lado`,
    );
  }
});

test("todo grupo desenhado tem porta — nenhum fica so com rotulo", async () => {
  await listaComGrupos({
    groups: [
      { key: "decidir", orders: [pedido("a", "1")], total: 3 },
      { key: "prontos", orders: [pedido("b", "2")], total: 5 },
      { key: "producao", orders: [pedido("c", "3")], total: 7 },
      { key: "concluidos", orders: [pedido("d", "4")], total: 40 },
    ],
  });
  const portas = filterRecorded((props) =>
    Boolean(props["data-open-group"]),
  ).map((el) => el.props["data-open-group"]);
  assert.deepEqual(portas.sort(), [
    "concluidos",
    "decidir",
    "producao",
    "prontos",
  ]);
});
