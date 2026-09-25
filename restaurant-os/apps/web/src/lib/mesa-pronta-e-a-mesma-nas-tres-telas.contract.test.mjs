import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { classifyTable } from "../features/operations/table-urgency.ts";
import { loadCompiledFixture } from "./testing/compiled-fixture.mjs";
import { tableHasReadyToServe } from "./ready-to-serve.js";

/**
 * MESA PRONTA E A MESMA NAS TRES TELAS.
 *
 * Ate 24/09/2026 o mapa (e a maquete, que le a mesma telemetria), a fila de
 * Mesas e o garcom decidiam "pronto" cada um do seu jeito. Uma mesa com um
 * pedido `PARTIALLY_READY` e um prato no passe aparecia "Em producao", em
 * azul, no mapa, e "Pronto", em Lima, na fila e no garcom.
 *
 * Este contrato monta a MESMA mesa e roda as TRES derivacoes de verdade:
 *
 *  - mapa: `buildSalonTelemetry` e `nextActionLabelOf`, compilados do fonte,
 *    com o `tableMeta` real de `floor-intel`;
 *  - fila: `classifyTable`, importada direto;
 *  - garcom: `resolveWaiterTable` e `resolveWaiterNeeds`, compilados do fonte.
 *
 * So traducao, formatacao, React e transporte sao dublados. Nenhuma regra de
 * decisao e copiada aqui: a de "pronto" vem de `lib/ready-to-serve` pelos
 * proprios modulos.
 */

const AGORA = Date.parse("2026-09-24T20:00:00.000Z");
const ha = (minutos) => new Date(AGORA - minutos * 60_000).toISOString();

/** Dublê de tradutor: devolve a chave, para a asserção comparar chaves. */
const t = (chave, valores) =>
  valores ? `${chave}:${JSON.stringify(valores)}` : chave;
const formatacao = {
  formatCurrency: (centavos) => `R$ ${centavos}`,
  formatElapsed: (minutos) => `${minutos} min`,
  minutesSince: (iso) =>
    Math.max(0, Math.floor((AGORA - Date.parse(iso)) / 60_000)),
  getActiveFormatting: () => ({ locale: "pt-BR" }),
};
const traducao = { t };

const telemetria = await loadCompiledFixture(
  new URL("../components/floor-map/salon-telemetry.ts", import.meta.url),
  { overrides: { "../../ui/formatters": formatacao } },
);
const modelo = await loadCompiledFixture(
  new URL("../components/floor-map/salon-view-model.ts", import.meta.url),
);
const intel = await loadCompiledFixture(new URL("./floor-intel.ts", import.meta.url), {
  overrides: { "../ui/formatters": formatacao, "../i18n": traducao },
});
/*
 * O feed "Atividade ao vivo" e um hook: um React sincrono de dublê guarda um
 * ref e um estado e roda o efeito na hora, para o teste andar os snapshots.
 */
const ganchos = { ref: null, estado: undefined };
const reactSincrono = {
  useRef: (inicial) => (ganchos.ref ??= { current: inicial }),
  useState: (inicial) => {
    if (ganchos.estado === undefined) {
      ganchos.estado = typeof inicial === "function" ? inicial() : inicial;
    }
    return [
      ganchos.estado,
      (novo) => {
        ganchos.estado = typeof novo === "function" ? novo(ganchos.estado) : novo;
      },
    ];
  },
  useEffect: (efeito) => {
    efeito();
  },
};
const atividade = await loadCompiledFixture(
  new URL("../components/floor-map/salon-activity.ts", import.meta.url),
  {
    overrides: {
      react: reactSincrono,
      "react-i18next": { useTranslation: () => ({ t }) },
      "../../ui/formatters": formatacao,
    },
  },
);
const garcom = await loadCompiledFixture(
  new URL("../waiter/waiter-data.ts", import.meta.url),
  {
    overrides: {
      react: {
        useState: (inicial) => [
          typeof inicial === "function" ? inicial() : inicial,
          () => {},
        ],
        useEffect: () => {},
        useMemo: (fabrica) => fabrica(),
      },
      "@tanstack/react-query": { useQuery: (consulta) => consulta },
      "../auth/use-auth": { useAuth: () => ({ token: null, user: null }) },
      "../lib/api": { api: {} },
      "../ui/formatters": formatacao,
      "../i18n": traducao,
      "../lib/waiter-app-access": { canOperateFloorApp: () => false },
      "./waiter-demo-data": {
        demoSessionById: () => null,
        useWaiterDemo: () => ({ demoMode: false, tables: [] }),
      },
    },
  },
);

/** Um garcom com todas as permissoes: o que decide aqui e o estado, nao o cargo. */
const TODAS = [
  "table.view",
  "table.manage",
  "table.session.open",
  "table.session.close",
  "order.view",
  "order.create",
  "order.item.add",
  "bill.view",
  "bill.close",
  "bill.payment.register",
];

let sequencia = 0;
const ticket = (status) => ({
  id: `ticket-${(sequencia += 1)}`,
  status,
  createdAt: ha(25),
  readyAt: status === "READY" ? ha(4) : null,
  kitchenStation: { type: "KITCHEN" },
});
const item = (status) => ({
  id: `item-${(sequencia += 1)}`,
  quantity: 1,
  status,
  readyAt: status === "READY" ? ha(4) : null,
});
const pedido = (status, { itens = [], tickets = [] } = {}) => ({
  id: `pedido-${(sequencia += 1)}`,
  status,
  createdAt: ha(30),
  sentAt: ha(30),
  items: itens,
  kitchenTickets: tickets,
});
const contaPedida = {
  id: "conta-7",
  status: "PAYMENT_REQUESTED",
  totalCents: 8_400,
  paidCents: 0,
};

/** A mesma mesa que as tres telas leem: uma sessao aberta, a da mesa. */
function mesa({ status = "ORDER_IN_PROGRESS", pedidos = [], conta = null } = {}) {
  return {
    id: "mesa-7",
    tenantId: "tenant-1",
    branchId: "branch-1",
    floorAreaId: null,
    code: "7",
    name: null,
    capacity: 4,
    minCapacity: null,
    status,
    currentSessionId: "sessao-7",
    sortOrder: 7,
    sessions: [
      {
        id: "sessao-7",
        partySize: 2,
        waiterId: "w1",
        openedAt: ha(40),
        status: "OPEN",
        customer: null,
        bill: conta,
        orders: pedidos,
      },
    ],
  };
}

function noMapa(table) {
  const meta = intel.tableMeta(table);
  const no = telemetria
    .buildSalonTelemetry({
      rows: [
        {
          table,
          meta,
          risk: { level: "calm", score: 0 },
          heat: 0,
          prediction: null,
        },
      ],
      t,
      showTimers: true,
      showCustomerName: false,
      showReservationBadges: false,
      aiTableIds: new Set(),
      reservedTableIds: new Set(),
    })
    .get(table.id);
  return {
    estado: no.stateKey,
    tom: no.tone,
    atencao: no.attention,
    proximaAcao: modelo.nextActionLabelOf(t, table, meta),
    // O painel lateral da mesa e os alertas de prioridade moram na MESMA tela.
    painel: modelo.salonDrawerOrdersStatus(table),
    alertas: intel.buildAlerts([table]).map((alerta) => alerta.kind),
  };
}
const naFila = (table) => classifyTable(table, AGORA).reason;
const noGarcom = (table) => garcom.resolveWaiterTable(table, TODAS, AGORA);
const garcomVePronto = (table) =>
  garcom
    .resolveWaiterNeeds(table, TODAS, AGORA)
    .some((necessidade) => necessidade.state === "ready");

/* ==================================================================== */
/* A MESA DO DEFEITO                                                     */
/* ==================================================================== */

test("pedido PARTIALLY_READY com um ticket READY e 'pronto' nas tres telas", () => {
  const table = mesa({
    pedidos: [
      pedido("PARTIALLY_READY", {
        tickets: [ticket("READY"), ticket("IN_PREPARATION")],
      }),
    ],
  });
  const mapa = noMapa(table);
  assert.equal(mapa.estado, "ready", "o mapa (e a maquete) diz em producao");
  assert.equal(naFila(table), "ready", "a fila de Mesas nao diz pronto");
  assert.equal(noGarcom(table).state, "ready", "o garcom nao diz pronto");
  // E as tres pintam do mesmo token: a ponte do mapa, o tom do garcom.
  assert.equal(mapa.tom, "var(--status-ready)");
  assert.equal(noGarcom(table).tone, "ready");
  // A coluna "proxima acao", o painel lateral e os alertas do mapa acompanham
  // o no.
  assert.equal(mapa.proximaAcao, "floor.nextAction.serve");
  assert.equal(mapa.painel, "ready");
  // O ticket que ainda cozinha ha 30 min tambem gera o alerta de atraso; o
  // prato no passe vem primeiro.
  assert.equal(mapa.alertas[0], "ready");
});

/* ==================================================================== */
/* A PRECEDENCIA QUE O DONO DECIDIU (24/09/2026)                         */
/* ==================================================================== */

/**
 * PRONTO VENCE CONTA PEDIDA E CHAMADO, NO MAPA TAMBEM.
 *
 * A fila ja punha pronto na frente; o mapa punha o chamado e a conta. O dono
 * escolheu a ordem da fila para as duas. A conta e o chamado nao somem do
 * mapa: o anel de atencao le o status da mesa, nao o estado.
 */
test("mesa que pediu a conta com prato no passe: pronto nas tres, com o anel de atencao", () => {
  const table = mesa({
    status: "WAITING_PAYMENT",
    conta: contaPedida,
    pedidos: [pedido("PARTIALLY_READY", { tickets: [ticket("READY")] })],
  });
  const mapa = noMapa(table);
  assert.equal(mapa.estado, "ready");
  assert.equal(mapa.atencao, true, "a conta pedida sumiu do mapa");
  assert.equal(mapa.proximaAcao, "floor.nextAction.serve");
  // Os alertas de prioridade dizem as duas coisas, pronto primeiro.
  assert.equal(mapa.alertas[0], "ready");
  assert.ok(mapa.alertas.includes("payment"), "a conta sumiu dos alertas");
  assert.equal(naFila(table), "ready");
  assert.equal(noGarcom(table).state, "ready");
});

test("mesa que chamou o garcom com prato no passe: pronto nas tres, com o anel de atencao", () => {
  const table = mesa({
    status: "WAITING_SERVICE",
    pedidos: [pedido("READY", { tickets: [ticket("READY")] })],
  });
  const mapa = noMapa(table);
  assert.equal(mapa.estado, "ready");
  assert.equal(mapa.atencao, true, "o chamado sumiu do mapa");
  // Antes o chamado APAGAVA o alerta de pronto. Agora os dois aparecem, com o
  // prato no passe na frente, como na fila.
  assert.deepEqual(mapa.alertas, ["ready", "service"]);
  assert.equal(naFila(table), "ready");
  assert.equal(noGarcom(table).state, "ready");
});

test("sem prato no passe, a conta pedida continua sendo a conta nas tres", () => {
  const table = mesa({
    status: "WAITING_PAYMENT",
    conta: contaPedida,
    pedidos: [pedido("DELIVERED", { tickets: [ticket("DELIVERED")] })],
  });
  const mapa = noMapa(table);
  assert.equal(mapa.estado, "payment");
  assert.equal(mapa.proximaAcao, "floor.nextAction.closeBill");
  assert.equal(naFila(table), "payment");
  assert.equal(noGarcom(table).state, "payment");
});

/* ==================================================================== */
/* AS BORDAS DA REGRA                                                    */
/* ==================================================================== */

test("sem detalhe nenhum, o status do pedido e a unica noticia — e as tres a leem", () => {
  for (const status of ["READY", "PARTIALLY_READY"]) {
    const table = mesa({ pedidos: [pedido(status)] });
    assert.equal(noMapa(table).estado, "ready", `${status} sem detalhe no mapa`);
    assert.equal(naFila(table), "ready", `${status} sem detalhe na fila`);
    assert.equal(noGarcom(table).state, "ready", `${status} sem detalhe no garcom`);
  }
});

/**
 * O DETALHE VENCE O AGREGADO. Um pedido `READY` com todos os tickets ja
 * entregues e um status atrasado, nao um prato esperando — e o mapa antigo o
 * pintava de pronto so pelo status do pedido.
 */
test("pedido READY com tudo entregue nao e pronto em tela nenhuma", () => {
  const table = mesa({
    pedidos: [
      pedido("READY", {
        itens: [item("DELIVERED")],
        tickets: [ticket("DELIVERED")],
      }),
    ],
  });
  assert.notEqual(noMapa(table).estado, "ready");
  assert.notEqual(naFila(table), "ready");
  assert.equal(garcomVePronto(table), false);
});

test("pedido cancelado com ticket READY nao e pronto em tela nenhuma", () => {
  const table = mesa({
    pedidos: [pedido("CANCELLED", { tickets: [ticket("READY")] })],
  });
  assert.notEqual(noMapa(table).estado, "ready");
  assert.notEqual(naFila(table), "ready");
  assert.equal(garcomVePronto(table), false);
});

test("item READY num ticket ainda em preparo tambem e pronto nas tres", () => {
  const table = mesa({
    pedidos: [
      pedido("PARTIALLY_READY", {
        itens: [item("READY"), item("IN_PREPARATION")],
        tickets: [ticket("IN_PREPARATION")],
      }),
    ],
  });
  assert.equal(noMapa(table).estado, "ready");
  assert.equal(naFila(table), "ready");
  assert.equal(noGarcom(table).state, "ready");
});

/**
 * O FEED FALA QUANDO O NO FICA PRONTO. Ele contava so tickets inteiros: com
 * um item pronto num ticket ainda em preparo, o no ja estava em Lima e o feed
 * "Atividade ao vivo" ficava calado ate o ultimo item sair.
 */
test("o feed 'Atividade ao vivo' fala quando o no fica pronto, mesmo por um item", () => {
  const passo = (statusPedido, itens, statusTicket) =>
    mesa({
      pedidos: [
        pedido(statusPedido, {
          itens: itens.map(item),
          tickets: [ticket(statusTicket)],
        }),
      ],
    });
  ganchos.ref = null;
  ganchos.estado = undefined;
  const linha = [];
  for (const [nome, table] of [
    ["tudo em preparo", passo("IN_PREPARATION", ["IN_PREPARATION", "IN_PREPARATION"], "IN_PREPARATION")],
    ["um item pronto", passo("PARTIALLY_READY", ["READY", "IN_PREPARATION"], "IN_PREPARATION")],
    ["o ticket inteiro pronto", passo("READY", ["READY", "READY"], "READY")],
  ]) {
    atividade.useSalonActivity([table]);
    const prontos = ganchos.estado.filter((entrada) => entrada.kind === "ready").length;
    linha.push([nome, noMapa(table).estado, prontos]);
  }
  assert.deepEqual(linha, [
    ["tudo em preparo", "producing", 0],
    ["um item pronto", "ready", 1],
    ["o ticket inteiro pronto", "ready", 2],
  ]);
});

/* ==================================================================== */
/* A MATRIZ                                                              */
/* ==================================================================== */

/**
 * AS TRES CONCORDAM EM TODA COMBINACAO, NAO SO NAS ESCOLHIDAS.
 *
 * Status de mesa com sessao aberta x status de pedido x tickets x itens. Em
 * cada uma, "o mapa diz pronto", "a fila diz pronto", "o garcom tem pronto na
 * lista dele" e a regra compartilhada dizem a mesma coisa, e a coluna de
 * proxima acao do mapa diz "servir" exatamente quando o no diz pronto.
 *
 * O garcom e medido pela LISTA de necessidades: ele mostra primeiro o que pode
 * cumprir, e sem ticket `READY` nao existe entrega para confirmar — ai a conta
 * ou o chamado, que ele resolve, vem antes. Com ticket `READY` e todas as
 * permissoes, o pronto e o primeiro dele tambem.
 */
test("em toda a matriz, as tres telas concordam sobre 'pronto'", () => {
  const statusDeMesa = [
    "OCCUPIED",
    "ORDER_IN_PROGRESS",
    "WAITING_SERVICE",
    "WAITING_PAYMENT",
  ];
  const statusDePedido = [
    "SENT",
    "IN_PREPARATION",
    "PARTIALLY_READY",
    "READY",
    "DELIVERED",
    "CANCELLED",
  ];
  const conjuntosDeTickets = [
    [],
    ["READY"],
    ["IN_PREPARATION"],
    ["READY", "IN_PREPARATION"],
    ["DELIVERED"],
  ];
  const conjuntosDeItens = [[], ["READY"], ["IN_PREPARATION"], ["DELIVERED"]];

  let casos = 0;
  let prontos = 0;
  for (const status of statusDeMesa) {
    for (const statusPedido of statusDePedido) {
      for (const tickets of conjuntosDeTickets) {
        for (const itens of conjuntosDeItens) {
          const table = mesa({
            status,
            conta: status === "WAITING_PAYMENT" ? contaPedida : null,
            pedidos: [
              pedido(statusPedido, {
                tickets: tickets.map(ticket),
                itens: itens.map(item),
              }),
            ],
          });
          const caso = `${status} / ${statusPedido} / tickets ${JSON.stringify(tickets)} / itens ${JSON.stringify(itens)}`;
          const regra = tableHasReadyToServe(table);
          const mapa = noMapa(table);
          assert.equal(mapa.estado === "ready", regra, `mapa diverge: ${caso}`);
          assert.equal(naFila(table) === "ready", regra, `fila diverge: ${caso}`);
          assert.equal(garcomVePronto(table), regra, `garcom diverge: ${caso}`);
          assert.equal(
            mapa.proximaAcao === "floor.nextAction.serve",
            regra,
            `proxima acao do mapa diverge do no: ${caso}`,
          );
          assert.equal(mapa.painel === "ready", regra, `painel lateral diverge: ${caso}`);
          assert.equal(
            mapa.alertas.includes("ready"),
            regra,
            `alertas de prioridade divergem: ${caso}`,
          );
          if (regra) {
            assert.equal(mapa.alertas[0], "ready", `pronto nao vem primeiro nos alertas: ${caso}`);
          }
          if (regra && tickets.includes("READY") && statusPedido !== "CANCELLED") {
            assert.equal(noGarcom(table).state, "ready", `garcom nao poe pronto primeiro: ${caso}`);
          }
          casos += 1;
          if (regra) prontos += 1;
        }
      }
    }
  }
  // A matriz precisa ter os dois lados, senao ela prova so metade.
  assert.equal(casos, 4 * 6 * 5 * 4);
  assert.ok(prontos > 0 && prontos < casos, `${prontos} de ${casos} prontos`);
});

/* ==================================================================== */
/* UMA REGRA SO, NO FONTE                                                */
/* ==================================================================== */

const fonte = (caminho) =>
  readFileSync(new URL(caminho, import.meta.url), "utf8");

/**
 * Uma segunda copia da regra e o que causou o defeito. Cada tela importa a
 * compartilhada, e as tres derivacoes antigas nao voltam.
 */
test("as tres telas leem lib/ready-to-serve, e as copias antigas nao voltam", () => {
  const telemetriaFonte = fonte("../components/floor-map/salon-telemetry.ts");
  const modeloFonte = fonte("../components/floor-map/salon-view-model.ts");
  const salaoFonte = fonte("../components/floor-map/SalonView.tsx");
  const atividadeFonte = fonte("../components/floor-map/salon-activity.ts");
  const intelFonte = fonte("./floor-intel.ts");
  const filaFonte = fonte("../features/operations/table-urgency.ts");
  const garcomFonte = fonte("../waiter/waiter-data.ts");

  for (const [arquivo, texto] of [
    ["salon-telemetry.ts", telemetriaFonte],
    ["salon-view-model.ts", modeloFonte],
    ["salon-activity.ts", atividadeFonte],
    ["floor-intel.ts", intelFonte],
    ["table-urgency.ts", filaFonte],
    ["waiter-data.ts", garcomFonte],
  ]) {
    assert.match(
      texto,
      /from ["'](?:\.\.?\/)+(?:lib\/)?ready-to-serve\.js["']/,
      `${arquivo} nao le a regra compartilhada`,
    );
  }
  // Mapa e painel lateral: "pronto" nao e mais so o pedido inteiro READY. O
  // painel pergunta ao modelo, que o contrato executa acima.
  assert.doesNotMatch(
    telemetriaFonte,
    /openOrders\.some\(\(order\) => order\.status === "READY"\)/,
  );
  assert.doesNotMatch(
    modeloFonte,
    /orders\.some\(\(order\) => order\.status === "READY"\)/,
  );
  assert.match(salaoFonte, /salonDrawerOrdersStatus\(selectedTable\)/);
  assert.doesNotMatch(salaoFonte, /order\.status === "READY"/);
  // Alertas de prioridade: nem so contagem de tickets, nem apagados pelo
  // chamado.
  assert.doesNotMatch(intelFonte, /if \(meta\.ready > 0\) \{\s*alerts\.push/);
  // Fila: "pronto" nao e mais so a contagem de tickets READY.
  assert.doesNotMatch(filaFonte, /if \(tickets\.ready > 0\) return entry/);
  // Garcom: a funcao local saiu; ficou a compartilhada.
  assert.doesNotMatch(garcomFonte, /function hasReadyWork/);
  // A maquete 3D desenha o estado da MESMA telemetria do mapa 2D.
  assert.match(
    fonte("../components/floor-map/StudioTableBadge.tsx"),
    /telemetry\?\.stateKey/,
  );
});
