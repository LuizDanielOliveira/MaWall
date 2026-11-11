import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  filterRecorded,
  findRecorded,
  resetRecordedElements,
} from "./testing/jsx-recorder.mjs";
import {
  initPtBrI18n,
  registerTsxHooks,
  staticMarkup,
} from "./testing/mount-tsx.mjs";

/**
 * NENHUM PEDIDO FICA INALCANCAVEL — e o cabecalho nao mente sobre isso.
 *
 * A entrega anterior trocou a rolagem da lista por MEDIDA e CLIPE ("a tela
 * mostra o que cabe e anuncia o resto"). Ela foi reprovada tres vezes, e
 * sempre pelo mesmo motivo: cada cura mudava o esconderijo de lugar. Primeiro
 * sumia pedido (linha montada com `hidden` e ninguem para revelar), depois
 * sumia a PORTA do grupo, depois a barra de acao do detalhe ficava fora de
 * alcance em toda tela de duas colunas.
 *
 * Esta entrega volta ao que funciona: a LISTA ROLA. O contrato abaixo prende
 * as duas metades disso.
 *
 *  1. COMPORTAMENTO: a lista e MONTADA e conferida. Todo pedido que o grupo
 *     tem em maos aparece como linha, nenhuma linha nasce escondida, e quando
 *     a pagina trouxe menos do que o grupo tem o cabecalho DIZ ("4 de 9") em
 *     vez de exibir um total que a tela nao mostra.
 *  2. GEOMETRIA: as duas rolagens de HOJE continuam declaradas (a da lista e a
 *     do painel de detalhe, que e o que mantem a barra de acao alcancavel), e a
 *     folha da rota nao redefine altura nem rolagem dessas superficies. E a
 *     regra desta entrega — "o desenho novo entra sem geometria nova" — e nao
 *     um comentario sobre ela.
 */
registerTsxHooks({ recordJsx: true });

const { OrdersList } = await import("../components/orders/OrdersList.tsx");
const { createElement } = await import("react");
const { configureFormatting } = await import("../ui/formatters.ts");
configureFormatting({
  locale: "pt-BR",
  currency: "BRL",
  timeZone: "America/Sao_Paulo",
});
const i18n = await initPtBrI18n();

const SRC = fileURLToPath(new URL("../", import.meta.url));
const AGORA = Date.parse("2026-09-12T20:00:00.000Z");

const pedido = (id, extra = {}) => ({
  id,
  code: id,
  origin: "INTERNAL",
  channel: "DINE_IN",
  status: "IN_PREPARATION",
  createdAt: new Date(AGORA - 5 * 60_000).toISOString(),
  items: [],
  totalCents: 1000,
  delivery: null,
  channelLink: null,
  ...extra,
});

async function lista(groups, extra = {}) {
  resetRecordedElements();
  const markup = await staticMarkup(
    createElement(OrdersList, {
      groups,
      selectedOrderId: null,
      now: AGORA,
      loading: false,
      doneExpanded: false,
      onToggleDone: () => {},
      onSelect: () => {},
      ...extra,
    }),
  );
  return markup;
}

/** As linhas de pedido REALMENTE montadas (o cartao, nao os filhos dele). */
const linhas = () =>
  filterRecorded((props) =>
    typeof props.className === "string" &&
    props.className.split(" ").includes("order-row"),
  );

test("todo pedido em maos vira linha — e nenhuma nasce escondida", async () => {
  const producao = [pedido("p1"), pedido("p2"), pedido("p3")];
  const prontos = [pedido("r1", { status: "READY" })];
  await lista([
    { key: "producao", orders: producao, total: 3 },
    { key: "prontos", orders: prontos, total: 1 },
  ]);

  assert.equal(
    linhas().length,
    4,
    "a lista deixou de montar algum pedido que ja tinha em maos",
  );

  /*
   * `hidden` era o instrumento do clipe: a linha era montada e escondida para
   * poder ser medida. Sem porta, ela ficava contada no cabecalho e invisivel na
   * tela. Aqui NENHUM elemento da lista pode nascer escondido.
   */
  const escondidos = filterRecorded((props) => props.hidden === true);
  assert.deepEqual(
    escondidos.map((element) => element.props.className ?? element.type),
    [],
    "a lista voltou a esconder elemento por conta propria",
  );
});

test("o cabecalho diz o que NAO esta na tela, em vez de um total sozinho", async () => {
  const markup = await lista([
    { key: "producao", orders: [pedido("p1"), pedido("p2")], total: 9 },
  ]);

  assert.ok(
    markup.includes(
      i18n.t("orders.groups.countOf", { visible: 2, total: 9 }),
    ),
    "a pagina trouxe 2 de 9 e o cabecalho nao anunciou a diferenca",
  );
  // E quando a pagina trouxe TUDO, nao ha diferenca a inventar.
  const completo = await lista([
    { key: "producao", orders: [pedido("p1"), pedido("p2")], total: 2 },
  ]);
  assert.ok(
    !completo.includes(
      i18n.t("orders.groups.countOf", { visible: 2, total: 2 }),
    ),
    "o cabecalho anuncia corte onde nao ha corte nenhum",
  );
});

test("o unico grupo recolhido tem porta, e a porta funciona", async () => {
  /*
   * "Concluidos hoje" nasce recolhido — e historico, nao decisao. Recolher e
   * legitimo porque tem BOTAO de volta, com a contagem dentro: e o contrario do
   * clipe, que escondia sem saida.
   */
  const cliques = [];
  const markup = await lista(
    [
      {
        key: "concluidos",
        orders: [pedido("c1", { status: "DELIVERED" })],
        total: 47,
      },
    ],
    { onToggleDone: () => cliques.push(true) },
  );

  assert.equal(linhas().length, 0, "o grupo recolhido montou linha");
  assert.ok(
    markup.includes(i18n.t("orders.groups.show", { count: 47 })),
    "o grupo recolhido nao diz quantos pedidos ha do outro lado",
  );
  const porta = findRecorded(
    (props) => props.className === "orders-group-toggle",
  );
  assert.ok(porta, "o grupo recolhido ficou sem porta");
  porta.props.onClick();
  assert.deepEqual(cliques, [true], "a porta do grupo nao esta ligada a nada");
});

/* ========================================================================== */
/* GEOMETRIA — as duas rolagens de hoje                                       */
/* ========================================================================== */

/** Regras `seletor { corpo }` de uma folha, ja sem comentarios. */
function regras(rel) {
  const css = readFileSync(SRC + rel, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((hit) => ({
    seletor: hit[1].trim().replace(/\s+/g, " "),
    corpo: hit[2],
  }));
}

const declara = (corpo, propriedade) =>
  new RegExp(`(^|[\\s;])${propriedade}\\s*:`).test(corpo);

test("a fila PAGINA (nada corta, nada some) e o painel de detalhe rola", async () => {
  /*
   * ONDA 1 (11/11/2026): a lista deixou de rolar. Ela nao clipa: o paginador
   * da Central so poe na pagina as linhas que cabem INTEIRAS, e toda linha
   * carregada cai em exatamente uma pagina, a uma seta de distancia.
   */
  const bancada = regras("components/orders/orders-workbench.css");
  const daLista = bancada.filter((regra) =>
    regra.seletor
      .split(",")
      .some((parte) => parte.trim() === ".orders-workbench .orders-list"),
  );
  assert.ok(daLista.length > 0, "a regra da lista sumiu da bancada");
  for (const regra of daLista) {
    for (const propriedade of ["max-height", "max-block-size", "height", "block-size"]) {
      // `none` apenas desliga o teto do substrato (styles.css).
      const valor = new RegExp(`(^|[\\s;])${propriedade}\\s*:\\s*([^;]+);`).exec(regra.corpo);
      assert.ok(
        !valor || valor[2].trim() === "none",
        `a lista ganhou \`${propriedade}\`: altura fixa e o instrumento do clipe`,
      );
    }
  }
  const central = readFileSync(SRC + "components/orders/OrdersCenter.tsx", "utf8");
  assert.match(central, /useOrdersQueuePages\(/, "a Central perdeu o paginador");
  assert.match(central, /visibleIds=\{queue\.visibleIds\}/);
  assert.match(central, /<div className="orders-pagination">/);

  const { paginateQueue } = await import("../components/orders/orders-queue.ts");
  const grupos = [
    { key: "decidir", orders: [pedido("d1"), pedido("d2")] },
    { key: "producao", orders: Array.from({ length: 9 }, (_, i) => pedido(`p${i}`)) },
  ];
  const paginas = paginateQueue({
    groups: grupos,
    rowHeight: () => 64,
    headHeight: 30,
    available: 260,
  });
  assert.deepEqual(
    paginas.flat(),
    grupos.flatMap((grupo) => grupo.orders.map((order) => order.id)),
    "uma linha carregada ficou fora de todas as paginas",
  );

  /*
   * A BARRA DE ACAO do detalhe e alcancavel porque o PAINEL rola por dentro.
   * Esta metade e do detalhe do pedido e continua a de hoje.
   */
  const substrato = regras("styles.css");
  const doPainel = substrato.filter((regra) =>
    regra.seletor
      .split(",")
      .some((parte) => parte.trim() === ".order-detail-panel"),
  );
  assert.ok(doPainel.length > 0, "a regra do painel sumiu do substrato");
  assert.ok(
    doPainel.some((regra) => /overflow-y:\s*auto/.test(regra.corpo)),
    "o painel de detalhe deixou de rolar: a barra de acao pode ficar fora de alcance",
  );
});

test("a folha da rota nao redefine altura nem rolagem das superficies", () => {
  const folha = regras("components/orders/orders-v3.css");
  assert.ok(folha.length > 20, `leitura vazia: ${folha.length} regras`);

  /** As superficies cuja altura/rolagem decide se algo fica inalcancavel. */
  const superficies =
    /\.orders-list\b|\.orders-workspace\b|\.orders-shell\b|\.order-detail-panel\b|\.order-detail-actions\b|\.orders-center\s*$/;
  /** O que produz esconderijo: altura fixa, clipe, contencao, ancoragem. */
  const proibidas = [
    "block-size",
    "height",
    "max-block-size",
    "max-height",
    "min-block-size",
    "min-height",
    "overflow",
    "overflow-y",
    "overflow-x",
    "container-type",
    "position",
  ];

  for (const regra of folha) {
    if (!superficies.test(regra.seletor)) continue;
    for (const propriedade of proibidas) {
      assert.ok(
        !declara(regra.corpo, propriedade),
        `${regra.seletor} redefine \`${propriedade}\`: a geometria da Central e a de hoje, medida e aprovada em operacao`,
      );
    }
  }
});
