import assert from "node:assert/strict";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * O NUMERO DO CABECALHO DESCREVE O QUE ESTA NA TELA — ou nao existe.
 *
 * O total de cada grupo passou a vir do agregado do servidor para que um
 * rascunho com prazo de 8 minutos na pagina 2 fosse anunciado. Mas o agregado
 * era pedido so com o PERIODO: `api.ordersSummary(token, periodRange)`, sem
 * origem, status, busca, mesa ou "so atrasados". Com "iFood" marcado, ou uma
 * busca digitada, o cabecalho dizia o numero do dia INTEIRO ao lado de uma
 * lista recortada — "3 de 47" onde nem o 47 nem a diferenca existiam.
 *
 * Mentir no numero e pior que nao ter numero: o operador sai da Central
 * convencido de que ha 44 pedidos que ele nao viu.
 *
 * Aqui a regra e avaliada de verdade — a funcao que a tela chama, com pedidos
 * de verdade —, e nao lida no texto-fonte.
 */
registerTsxHooks();

const { buildOrdersGroups, groupHeaderTotal, summaryScopeOf } = await import(
  "../components/orders/orders-summary-scope.ts"
);

const SEM_RECORTE = {
  status: "ALL",
  origin: "ALL",
  tableId: "ALL",
  search: "",
  lateOnly: false,
  chip: null,
};

const pedido = (id, extra = {}) => ({
  id,
  code: id,
  origin: "IFOOD",
  channel: "DELIVERY",
  status: "READY",
  createdAt: "2026-09-12T12:00:00.000Z",
  items: [],
  totalCents: 1000,
  delivery: null,
  channelLink: null,
  ...extra,
});

const AGORA = Date.parse("2026-09-12T12:30:00.000Z");

function grupos(entrada) {
  const scope = summaryScopeOf({ ...SEM_RECORTE, ...(entrada.scope ?? {}) });
  return buildOrdersGroups({
    orders: entrada.orders ?? [],
    readyOrders: entrada.readyOrders ?? [],
    chip: entrada.scope?.chip ?? null,
    now: AGORA,
    disputeDeadlineByOrderId: new Map(),
    summary: entrada.summary,
    coversList: scope.coversList,
  });
}

const totalDe = (lista, key) =>
  lista.find((group) => group.key === key)?.total ?? null;

test("o recorte que o servidor entende VIAJA para o resumo", () => {
  const scope = summaryScopeOf({
    ...SEM_RECORTE,
    origin: "IFOOD",
    status: "READY",
    lateOnly: true,
  });
  assert.deepEqual(scope.query, {
    status: "READY",
    origin: "IFOOD",
    lateOnly: true,
  });
  assert.equal(
    scope.coversList,
    true,
    "origem, status e atraso cabem no resumo: o agregado descreve a lista",
  );

  // Sem recorte nenhum, nada e acrescentado ao periodo — e por isso a consulta
  // do cabecalho e a das metricas compartilham a mesma entrada de cache.
  assert.deepEqual(summaryScopeOf(SEM_RECORTE).query, {});
});

test("o recorte que o servidor NAO entende derruba o agregado", () => {
  for (const recorte of [
    { search: "joao" },
    { tableId: "mesa-4" },
    { chip: "ready" },
  ]) {
    const scope = summaryScopeOf({ ...SEM_RECORTE, ...recorte });
    assert.equal(
      scope.coversList,
      false,
      `${JSON.stringify(recorte)} nao viaja para o resumo e mesmo assim o agregado foi dado por valido`,
    );
  }
});

test("sob filtro, o cabecalho conta o RECORTE — nunca o dia inteiro", () => {
  const naTela = [pedido("a"), pedido("b")];
  // O agregado global diz 47 PRONTOS no periodo; a busca deixou 2 na tela.
  const comBusca = grupos({
    orders: naTela,
    scope: { search: "joao" },
    summary: { byStatus: { READY: 47 } },
  });
  assert.equal(
    totalDe(comBusca, "prontos"),
    2,
    "o cabecalho exibiu o numero do periodo inteiro ao lado de uma lista filtrada",
  );

  /*
   * E SEM FILTRO O 47 TAMBEM NAO SERVE — mudou em 12/09/2026, depois de a
   * conferencia medir que o agregado por status SUPERESTIMA este grupo. Um
   * READY despachado foi para "Em rota" e um DELIVERED de canal nao despachado
   * VOLTOU para "Pronto para sair" (orderGroup, orders-next-action.ts:247-297),
   * entao "2 de 47" manda o operador procurar pedido que nao esta no grupo.
   * Onde o agregado e PISO — Decidir agora, que recebe todo DRAFT — ele
   * continua sendo anunciado; o teste logo abaixo prende isso.
   */
  const semBusca = grupos({
    orders: naTela,
    summary: { byStatus: { READY: 47 } },
  });
  assert.equal(
    totalDe(semBusca, "prontos"),
    2,
    "o cabecalho voltou a anunciar um agregado por status que nao descreve o grupo",
  );
});

test("a regra do total, isolada: nunca abaixo do que esta na tela", () => {
  assert.equal(
    groupHeaderTotal({ pageCount: 2, aggregate: 47, coversList: false }),
    2,
  );
  assert.equal(
    groupHeaderTotal({ pageCount: 2, aggregate: 47, coversList: true }),
    47,
  );
  assert.equal(
    groupHeaderTotal({ pageCount: 2, aggregate: null, coversList: true }),
    2,
    "sem resumo ainda, o cabecalho conta o que tem em maos",
  );
  // O caso real: o iFood de entrega que o passe antigo gravou como DELIVERED
  // cai em "Pronto para sair" e NAO esta no READY do agregado. Dizer "1 de 0"
  // seria a mesma mentira ao contrario.
  assert.equal(
    groupHeaderTotal({ pageCount: 3, aggregate: 1, coversList: true }),
    3,
  );
});

test("sem agregado, o cabecalho nao inventa: conta o que esta na tela", () => {
  const lista = grupos({ orders: [pedido("a"), pedido("b"), pedido("c")] });
  assert.equal(totalDe(lista, "prontos"), 3);
});

test("os grupos sem status proprio no servidor contam sempre a tela", () => {
  // "Em rota" sai do vinculo do canal, nao de um status: um agregado por
  // status nao sabe responder por ele, e chutar seria inventar.
  const lista = grupos({
    orders: [
      pedido("r1", {
        status: "IN_PREPARATION",
        channelLink: { externalStatus: "DSP" },
      }),
    ],
    summary: { byStatus: { SENT: 99, IN_PREPARATION: 99 } },
  });
  assert.equal(totalDe(lista, "rota"), 1);
});

test("o grupo mais urgente continua anunciando o que a pagina nao trouxe", () => {
  const lista = grupos({
    orders: [pedido("d1", { status: "DRAFT" })],
    summary: { byStatus: { DRAFT: 9 } },
  });
  assert.equal(
    totalDe(lista, "decidir"),
    9,
    "o rascunho com prazo que caiu na pagina 2 voltou a nao ser anunciado",
  );
});
