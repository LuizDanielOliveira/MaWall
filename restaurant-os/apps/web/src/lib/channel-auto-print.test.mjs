import assert from "node:assert/strict";
import test from "node:test";

import {
  AUTO_PRINT_CLAIM_TTL_MS,
  AUTO_PRINT_DONE_LIMIT,
  AUTO_PRINT_MAX_AGE_MS,
  channelPrintMoment,
  planChannelAutoPrint,
  podeCarimbarImpressao,
  pruneAutoPrintClaims,
  pruneAutoPrintDone,
} from "./channel-auto-print.js";

/**
 * A impressao automatica existe para o caso em que NINGUEM esta olhando a
 * tela. Cada teste aqui e uma comanda que ja se perdeu (ou saiu em dobro) na
 * versao anterior desta regra.
 */

const NOW = Date.parse("2026-07-31T19:40:00.000Z");
const minutes = (value) => value * 60_000;

function order(overrides = {}) {
  return {
    id: "order-1",
    origin: "IFOOD",
    status: "SENT",
    sentAt: new Date(NOW - minutes(1)).toISOString(),
    kitchenTickets: [
      {
        id: "ticket-1",
        createdAt: new Date(NOW - minutes(1)).toISOString(),
        kitchenStation: { type: "KITCHEN" },
      },
    ],
    ...overrides,
  };
}

function plan(orders, options = {}) {
  const candidates = orders.flatMap((item) =>
    item.kitchenTickets.map((ticket) => ({
      ticketId: ticket.id,
      candidateAt: new Date(
        Math.max(
          Date.parse(item.sentAt ?? "") || 0,
          Date.parse(ticket.createdAt ?? "") || 0,
        ),
      ).toISOString(),
      order: item,
    })),
  );
  return planChannelAutoPrint({
    candidates,
    now: NOW,
    watchingSince: NOW - minutes(60),
    done: new Set(),
    claims: new Map(),
    canPrintKitchen: true,
    canPrintBar: true,
    ...options,
  });
}

test("pedido de canal aceito enquanto a aba estava em outra tela IMPRIME", () => {
  // O guarda antigo carimbava como impresso, para sempre, tudo o que estava
  // na tela a cada MONTAGEM — e a central e desmontada a cada troca de aba do
  // painel. Trinta segundos no mapa do salao apagavam tres comandas.
  assert.deepEqual(plan([order()]), [
    { orderId: "order-1", ticketId: "ticket-1", isBar: false },
  ]);
});

test("comanda anterior a este aparelho assumir a impressao nao sai", () => {
  // Abrir a central no meio do turno nao pode cuspir o turno inteiro em papel.
  assert.deepEqual(plan([order()], { watchingSince: NOW - minutes(0.5) }), []);
});

test("AGENDADO: a comanda que nasceu agora imprime, mesmo com o aceite de manha", () => {
  // O agendado e aceito de manha (`sentAt`) e so ganha comanda quando o tick
  // dos agendados abre a producao, horas depois. Medindo pelo `sentAt`, o
  // pedido que ninguem tem na cabeca era o unico que nunca imprimia.
  const agendado = order({
    sentAt: new Date(NOW - minutes(9 * 60 + 35)).toISOString(),
    kitchenTickets: [
      {
        id: "ticket-agendado",
        createdAt: new Date(NOW - minutes(2)).toISOString(),
        kitchenStation: { type: "KITCHEN" },
      },
    ],
  });
  assert.equal(channelPrintMoment(agendado), NOW - minutes(2));
  assert.deepEqual(plan([agendado]), [
    { orderId: "order-1", ticketId: "ticket-agendado", isBar: false },
  ]);
});

test("comanda velha demais nao volta a fila", () => {
  const antigo = order({
    sentAt: new Date(NOW - AUTO_PRINT_MAX_AGE_MS - 1).toISOString(),
    kitchenTickets: [
      {
        id: "ticket-antigo",
        createdAt: new Date(NOW - AUTO_PRINT_MAX_AGE_MS - 1).toISOString(),
        kitchenStation: { type: "KITCHEN" },
      },
    ],
  });
  assert.deepEqual(plan([antigo]), []);
});

test("sem comanda ainda: nao imprime E nao carimba (ela nasce no instante seguinte)", () => {
  assert.equal(channelPrintMoment(order({ kitchenTickets: [] })), null);
});

test("DRAFT e cancelado ficam de fora; pedidos internos entram na central", () => {
  assert.equal(channelPrintMoment(order({ status: "DRAFT" })), null);
  assert.equal(channelPrintMoment(order({ status: "CANCELLED" })), null);
  assert.notEqual(channelPrintMoment(order({ origin: "INTERNAL" })), null);
  for (const origin of ["INTERNAL", "PUBLIC_LINK", "IFOOD"]) {
    assert.deepEqual(plan([order({ origin })]), [
      { orderId: "order-1", ticketId: "ticket-1", isBar: false },
    ]);
  }
});

test("a cancelada nao impede a comanda ativa do mesmo pedido de chegar a sua estacao", () => {
  const current = order({ origin: "INTERNAL", kitchenTickets: [
    { id: "cancelled", status: "CANCELLED", createdAt: new Date(NOW - minutes(1)).toISOString(), kitchenStation: { type: "KITCHEN" } },
    { id: "active-bar", status: "QUEUED", createdAt: new Date(NOW - minutes(1)).toISOString(), kitchenStation: { type: "BAR" } },
  ] });
  assert.deepEqual(plan([current]), [{ orderId: "order-1", ticketId: "active-bar", isBar: true }]);
});

test("uma entrada por COMANDA, so das estacoes que o operador pode imprimir", () => {
  const misto = order({
    kitchenTickets: [
      {
        id: "ticket-cozinha",
        createdAt: new Date(NOW - minutes(1)).toISOString(),
        kitchenStation: { type: "KITCHEN" },
      },
      {
        id: "ticket-bar",
        createdAt: new Date(NOW - minutes(1)).toISOString(),
        kitchenStation: { type: "BAR" },
      },
    ],
  });
  assert.deepEqual(plan([misto]), [
    { orderId: "order-1", ticketId: "ticket-cozinha", isBar: false },
    { orderId: "order-1", ticketId: "ticket-bar", isBar: true },
  ]);
  // Sem permissao a previa nem renderiza — e a fila, que so anda quando a
  // previa fecha, travaria no primeiro item invisivel.
  assert.deepEqual(plan([misto], { canPrintBar: false }), [
    { orderId: "order-1", ticketId: "ticket-cozinha", isBar: false },
  ]);
});

test("comanda ja impressa NESTE aparelho nao sai de novo", () => {
  assert.deepEqual(plan([order()], { done: new Set(["ticket-1"]) }), []);
});

test("ticket novo do mesmo pedido imprime mesmo depois do primeiro", () => {
  const doisTickets = order({
    kitchenTickets: [
      {
        id: "ticket-1",
        createdAt: new Date(NOW - minutes(2)).toISOString(),
        kitchenStation: { type: "KITCHEN" },
      },
      {
        id: "ticket-2",
        createdAt: new Date(NOW - minutes(1)).toISOString(),
        kitchenStation: { type: "BAR" },
      },
    ],
  });
  assert.deepEqual(plan([doisTickets], { done: new Set(["ticket-1"]) }), [
    { orderId: "order-1", ticketId: "ticket-2", isBar: true },
  ]);
});

test("migracao por pedido bloqueia so tickets anteriores ao corte", () => {
  const cutoff = NOW - minutes(1.5);
  const doisTickets = order({
    sentAt: new Date(NOW - minutes(10)).toISOString(),
    kitchenTickets: [
      {
        id: "ticket-antigo",
        createdAt: new Date(NOW - minutes(2)).toISOString(),
        kitchenStation: { type: "KITCHEN" },
      },
      {
        id: "ticket-novo",
        createdAt: new Date(NOW - minutes(1)).toISOString(),
        kitchenStation: { type: "KITCHEN" },
      },
    ],
  });
  assert.deepEqual(
    plan([doisTickets], {
      legacyDoneOrders: new Set(["order-1"]),
      legacyCutoff: cutoff,
    }),
    [{ orderId: "order-1", ticketId: "ticket-novo", isBar: false }],
  );
});

test("rastro temporal preserva mais de 200 comandas e respeita o budget", () => {
  const done = new Map(
    Array.from({ length: 201 }, (_, index) => [`ticket-${index}`, NOW - index]),
  );
  assert.equal(pruneAutoPrintDone(done, NOW).size, 201);

  const overflow = new Map(
    Array.from({ length: AUTO_PRINT_DONE_LIMIT + 1 }, (_, index) => [
      `ticket-${index}`,
      NOW - index,
    ]),
  );
  assert.equal(pruneAutoPrintDone(overflow, NOW).size, AUTO_PRINT_DONE_LIMIT);
});

test("comanda reservada por OUTRA aba nao sai em dobro", () => {
  // As duas abas do mesmo navegador enxergam o mesmo localStorage; sem a
  // reserva, as duas imprimiam a mesma comanda na mesma impressora termica.
  const claims = new Map([["ticket-1", NOW + AUTO_PRINT_CLAIM_TTL_MS]]);
  assert.deepEqual(plan([order()], { claims }), []);
});

test("reserva VENCIDA devolve a comanda para a fila", () => {
  // E o que faz a comanda perdida num F5 no meio da fila voltar a ser
  // impressa, em vez de sumir para sempre com o carimbo antecipado.
  const claims = new Map([["ticket-1", NOW - 1]]);
  assert.deepEqual(plan([order()], { claims }), [
    { orderId: "order-1", ticketId: "ticket-1", isBar: false },
  ]);
  assert.equal(pruneAutoPrintClaims(claims, NOW).size, 0);
  assert.equal(
    pruneAutoPrintClaims(new Map([["ticket-1", NOW + 1]]), NOW).size,
    1,
  );
});

/**
 * O CARIMBO SO COM PAPEL.
 *
 * Estes casos existem porque o consumidor (OrdersCenter) gravava o carimbo
 * permanente em QUALQUER fechamento da previa. Fechar com Esc marcava a
 * comanda de um pedido de delivery como impressa para sempre naquele aparelho,
 * sem papel nenhum ter saido — e o planejador nunca mais a oferecia.
 */
test("fechar a previa SEM imprimir nao carimba (comanda volta pela reserva)", () => {
  assert.equal(
    podeCarimbarImpressao({ impresso: false, aindaNaFila: false }),
    false,
  );
});

test("imprimiu e nao ha outra comanda do mesmo pedido: carimba", () => {
  assert.equal(
    podeCarimbarImpressao({ impresso: true, aindaNaFila: false }),
    true,
  );
});

test("imprimiu a comanda da cozinha, mas a do bar ainda esta na fila: NAO carimba", () => {
  // Um pedido pode ter duas comandas. Carimbar na primeira esconderia a
  // segunda, que ainda nao saiu — o pedido sumiria do planejador pela metade.
  assert.equal(
    podeCarimbarImpressao({ impresso: true, aindaNaFila: true }),
    false,
  );
});

test("o pedido nao carimbado volta a fila quando a reserva vence", () => {
  // Prova o caminho de recuperacao inteiro: sem carimbo e sem baixa do claim,
  // o planejador reoferece assim que a reserva de 2 minutos expira.
  assert.equal(
    podeCarimbarImpressao({ impresso: false, aindaNaFila: false }),
    false,
  );
  const claims = new Map([["ticket-1", NOW - 1]]);
  assert.deepEqual(plan([order()], { claims }), [
    { orderId: "order-1", ticketId: "ticket-1", isBar: false },
  ]);
});

test("o AVISO da alteracao imprime mesmo com o pedido cancelado; a comanda comum nao", () => {
  const aviso = order({
    origin: "INTERNAL",
    status: "CANCELLED",
    kitchenTickets: [
      { id: "aviso", status: "CANCELLED", changeKind: "CANCELLATION", createdAt: new Date(NOW - minutes(1)).toISOString(), kitchenStation: { type: "KITCHEN" } },
      { id: "velha", status: "CANCELLED", changeKind: null, createdAt: new Date(NOW - minutes(1)).toISOString(), kitchenStation: { type: "KITCHEN" } },
    ],
  });
  assert.deepEqual(plan([aviso]), [{ orderId: "order-1", ticketId: "aviso", isBar: false }]);
});
