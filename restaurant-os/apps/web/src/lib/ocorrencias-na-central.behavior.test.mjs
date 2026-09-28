import assert from "node:assert/strict";
import test from "node:test";
import {
  PERMISSIONS,
  RUN_B,
  RUN_C,
  dispatchSnapshot,
  json,
  loadCentral,
  text,
} from "./testing/central-dispatch-harness.mjs";

/*
 * AS OCORRENCIAS NA CENTRAL (Entregas V3 4.8) — V3-INC01, V3-INC04 e o
 * painel contextual do V3-PAY04 do lado da tela, mais o "Mercadoria voltou"
 * do Recolher com o esperado PROJETADO.
 *
 * O `RoutesDeliveries.tsx` real, com o cartao, o inspetor e o painel da
 * ocorrencia chegando por import() com a parte `deliveryIncident`, i18n pt-BR
 * real e o `api.ts` REAL: o duble e o `fetch` (`central-dispatch-harness.mjs`),
 * e cada envio fica gravado com corpo e `Idempotency-Key`. O que se prova:
 *
 *  - a pilula da doca vem do instantaneo e nao baixa nada na montagem;
 *  - os chips do cartao dizem o tipo, a parada e a idade (ou o dinheiro), e a
 *    corrida com ocorrencia nao vista sobe na doca;
 *  - "visto" (D5): so o DETALHE aberto numa aba VISIVEL por quem tem
 *    `delivery.view` manda `POST .../seen` — a lista, o aviso do socket (a
 *    releitura) e a aba escondida nao contam;
 *  - a instrucao mostra enviada / recebida no celular / vista pelo
 *    entregador sem confundir as tres, e enviar leva a versao mostrada;
 *  - resolver leva a versao; o conflito diz o que houve e o proximo toque e
 *    outro gesto; sem `delivery.dispatch` nao ha acao;
 *  - o alerta (AlertTarget `delivery`) e o endereco `?incident=` abrem a
 *    ocorrencia;
 *  - no Recolher, "Mercadoria voltou" tira do botao o dinheiro da parada
 *    (`incidentOpen[].cashCents`) e o POST leva o desfecho e o numero
 *    projetado; as linhas de custodia, parte, sem pagamento e mercadoria vem
 *    do resumo;
 *  - V3-INC02 (4.6): "Corrigir o endereco" abre, sob demanda, o formulario do
 *    destino novo, e o POST leva a versao da entrega e a chave do gesto.
 */

const { React, mount } = await loadCentral({
  stubs: {
    // O minimapa da correcao do destino (4.6) carrega Mapbox e o JSON das
    // cores do mapa: aqui ele so diz em que ponto o pino esta.
    "/components/delivery/AddressMiniMap.tsx": `
      import React from 'react';
      export function AddressMiniMap({ point }) {
        return React.createElement('div', {
          className: 'amm-test',
          'data-point': point ? point.lat + ',' + point.lng : '',
        });
      }`,
  },
});
const { formatTime } = await import("../ui/formatters.ts");

// O relogio da Central alinha ao `serverNow` do instantaneo: as idades
// sao contadas a partir dele.
const NOW = Date.parse(dispatchSnapshot().serverNow);
const iso = (minutesAgo) => new Date(NOW - minutesAgo * 60_000).toISOString();

const brief = (over = {}) => ({
  id: "inc-1",
  kind: "CUSTOMER_ABSENT",
  severity: "WARNING",
  status: "OPEN",
  deliveryId: "s3",
  runId: RUN_B,
  createdAt: iso(3),
  seenAt: null,
  version: 2,
  ...over,
});

/** A ocorrencia como `GET /delivery/incidents/:id` a devolve. */
const staff = (over = {}) => ({
  id: "inc-1",
  kind: "CUSTOMER_ABSENT",
  status: "OPEN",
  severity: "WARNING",
  source: "COURIER",
  deliveryId: "s3",
  deliveryCode: "1003",
  runId: RUN_B,
  attemptNo: 1,
  courierId: "courier-b",
  courierName: "Bruno",
  reasonCode: null,
  note: "Portão azul, interfone mudo",
  requestedAction: null,
  goodsCustody: null,
  routedTo: null,
  resolution: null,
  createdAt: iso(3),
  notifiedAt: iso(3),
  seenAt: null,
  resolvedAt: null,
  instruction: null,
  version: 2,
  ...over,
});

const thread = [
  { seq: 1, type: "REPORTED", actor: "courier:courier-b", body: "Portão azul, interfone mudo", data: null, createdAt: iso(3) },
  { seq: 2, type: "NOTIFIED", actor: "system:incident-notify", body: null, data: null, createdAt: iso(3) },
];

/** Bruno na rua com a 1003 (cliente nao atende) e a 1007. */
function incidentSnapshot({ incidents = [brief()] } = {}) {
  const snapshot = dispatchSnapshot();
  snapshot.stats.openIncidents = incidents.length;
  snapshot.incidents = incidents;
  // As duas paradas do Bruno seguem na rua: a corrida fica em "Na rua".
  const runB = snapshot.runs.find((run) => run.id === RUN_B);
  runB.collect = {
    ...runB.collect,
    eligible: false,
    blockers: [
      { code: "INCIDENT_OPEN", deliveryId: "s3", message: "ocorrencia aberta" },
      { code: "STOP_PENDING", deliveryId: "s7", message: "na rua" },
    ],
    incidentOpen: [{ deliveryId: "s3", incidentIds: ["inc-1"], cashCents: 0 }],
  };
  return snapshot;
}

/**
 * O servidor das ocorrencias: a lista, o detalhe (o estado muda com os
 * comandos) e os tres comandos, gravados pelo harness.
 */
function incidentServer({ detail = staff(), onResolve } = {}) {
  let current = detail;
  return (request) => {
    if (request.method === "GET" && request.path === "/delivery/incidents")
      return json({ items: [current] });
    if (request.method === "GET" && request.path === `/delivery/incidents/${current.id}`)
      return json({ incident: current, thread });
    if (request.method === "POST" && request.path === `/delivery/incidents/${current.id}/seen`) {
      current = {
        ...current,
        seenAt: current.seenAt ?? new Date(NOW).toISOString(),
        status: current.status === "OPEN" ? "IN_REVIEW" : current.status,
        version: current.version + 1,
      };
      return json({ ok: true, incidentId: current.id, status: current.status, version: current.version }, 201);
    }
    if (request.method === "POST" && request.path === `/delivery/incidents/${current.id}/instruction`) {
      current = {
        ...current,
        status: "IN_REVIEW",
        version: current.version + 1,
        instruction: {
          text: request.body.text,
          seq: (current.instruction?.seq ?? 0) + 1,
          sentAt: new Date(NOW).toISOString(),
          stage: "SENT",
          fetchedAt: null,
          ackedAt: null,
        },
      };
      return json({ ok: true, incidentId: current.id, status: current.status, version: current.version }, 201);
    }
    if (request.method === "POST" && request.path === `/delivery/incidents/${current.id}/resolve`) {
      const answer = onResolve?.(request, current);
      if (answer) return answer;
      current = { ...current, status: "RESOLVED", resolution: request.body.action, resolvedAt: new Date(NOW).toISOString(), version: current.version + 1 };
      return json({ ok: true, incidentId: current.id, status: current.status, version: current.version }, 201);
    }
    return null;
  };
}

const requestsTo = (view, method, path) =>
  view.requests.filter((request) => request.method === method && request.path === path);
const seenPosts = (view) => requestsTo(view, "POST", "/delivery/incidents/inc-1/seen");
const pill = (view) => view.$(".rd-dock-incidents");
const panel = (view) => view.$("#rd-inspector .rd-incident");
const buttonNamed = (root, name) =>
  [...(root?.querySelectorAll("button") ?? [])].find((button) => text(button) === name);

async function openList(view) {
  await view.click(pill(view));
  await view.until(() => panel(view)?.querySelector(".rd-incident-row"), "a lista de ocorrencias");
}

async function openDetail(view) {
  await openList(view);
  await view.click(panel(view).querySelector(".rd-incident-row"));
  await view.until(() => panel(view)?.querySelector(".rd-incident-detail"), "o detalhe da ocorrencia");
}

test("V3-INC01 na Central: a pilula e os chips vem do instantaneo, sem baixar nada na montagem; a lista nao da ciencia; o detalhe numa aba visivel da UMA ciencia, e o aviso do socket nao conta", async (t) => {
  const view = await mount(t, {
    snapshot: incidentSnapshot(),
    permissions: PERMISSIONS,
    route: incidentServer(),
  });

  // A PILULA, do instantaneo: nenhum chunk e nenhuma consulta de ocorrencia.
  assert.equal(text(pill(view)), "1 ocorrência");
  assert.ok(pill(view).hasAttribute("data-unseen"), "ha ocorrencia que ninguem abriu");
  assert.equal(requestsTo(view, "GET", "/delivery/incidents").length, 0);
  assert.ok(!view.$("#rd-inspector"), "o inspetor nunca abre sozinho");

  // O CHIP no cartao de "Na rua": a parada, o tipo, a idade e "nao vista".
  await view.click(view.$('.rd-tab[data-tone="dispatched"]'));
  await view.until(() => view.$(`.rd-run-card[data-run-id="${RUN_B}"] .rd-incident-chip`), "o chip da ocorrencia");
  const chip = view.$(`.rd-run-card[data-run-id="${RUN_B}"] .rd-incident-chip`);
  assert.equal(text(chip), "1003 · Cliente não atende · 3 minnão vista");
  assert.equal(chip.getAttribute("aria-label"), "Cliente não atende na parada 1003: abrir a ocorrência");

  // A LISTA: le as ativas, e abrir a lista nao e ver a ocorrencia (D5).
  await openList(view);
  assert.equal(requestsTo(view, "GET", "/delivery/incidents").at(-1).search, "?scope=active");
  const row = panel(view).querySelector(".rd-incident-row");
  assert.deepEqual(
    [...row.children].map(text),
    [
      "Cliente não atende",
      "Parada 1003 · Bruno",
      `Relatada ${formatTime(iso(3))} · Abertanão vista`,
    ],
  );
  assert.equal(text(row.querySelector(".rd-incident-unseen")), "não vista");
  assert.equal(seenPosts(view).length, 0, "a lista nao da ciencia");

  // O DETALHE numa aba visivel: UMA ciencia, com a chave do gesto.
  await view.click(panel(view).querySelector(".rd-incident-row"));
  await view.until(() => seenPosts(view).length === 1, "a ciencia do detalhe");
  assert.match(seenPosts(view)[0].key, /^delivery\.incident\.seen\.inc-1\./);
  await view.until(
    () => text(panel(view)?.querySelector('[data-fact="seen"]')).startsWith("Vista pela loja"),
    "o detalhe relido com a ciencia",
  );
  const detail = panel(view).querySelector(".rd-incident-detail");
  assert.equal(text(detail.querySelector(".rd-incident-note")), "Portão azul, interfone mudo");
  assert.equal(text(detail.querySelector(".rd-incident-state")), "Em análise");
  assert.deepEqual(
    [...detail.querySelectorAll(".rd-incident-thread li span")].map(text),
    ["Relatada", "Aviso emitido"],
  );

  // O AVISO DO SOCKET (a releitura comum) nao e uma pessoa olhando.
  await view.refetch();
  await view.refetch();
  assert.equal(seenPosts(view).length, 1, "releitura nao da ciencia de novo");
});

test("a pilula: o numero e a palavra separados (a palavra some na doca estreita) e o nome acessivel inteiro", async (t) => {
  const view = await mount(t, {
    snapshot: incidentSnapshot({ incidents: [brief(), brief({ id: "inc-2", seenAt: iso(1) })] }),
    permissions: PERMISSIONS,
    route: incidentServer(),
  });
  const button = pill(view);
  assert.equal(button.getAttribute("aria-label"), "2 ocorrências");
  assert.equal(text(button.querySelector(".rd-dock-incidents-word")), "ocorrências");
  assert.equal(text(button), "2 ocorrências");
});

test("D5: com a aba ESCONDIDA o detalhe espera — a ciencia so sai quando a aba volta a ficar visivel", async (t) => {
  const view = await mount(t, {
    snapshot: incidentSnapshot(),
    permissions: PERMISSIONS,
    route: incidentServer(),
  });
  let state = "hidden";
  Object.defineProperty(view.document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
  await openDetail(view);
  await view.wait(60);
  assert.equal(seenPosts(view).length, 0, "aba escondida nao da ciencia");
  state = "visible";
  await view.React.act(async () =>
    view.document.dispatchEvent(new view.window.Event("visibilitychange")),
  );
  await view.until(() => seenPosts(view).length === 1, "a ciencia quando a aba volta");
  await view.React.act(async () =>
    view.document.dispatchEvent(new view.window.Event("visibilitychange")),
  );
  await view.wait(40);
  assert.equal(seenPosts(view).length, 1, "uma ciencia so");
});

test("D5: sem `delivery.view` ninguem da ciencia, mesmo com o detalhe aberto", async (t) => {
  const view = await mount(t, {
    snapshot: incidentSnapshot(),
    permissions: PERMISSIONS.filter((key) => key !== "delivery.view"),
    route: incidentServer(),
  });
  await openDetail(view);
  await view.wait(60);
  assert.equal(seenPosts(view).length, 0);
});

test("V3-INC04 na Central: enviada, recebida no celular e vista pelo entregador sao tres fatos; enviar leva a versao mostrada e a chave do gesto", async (t) => {
  const view = await mount(t, {
    snapshot: incidentSnapshot({ incidents: [brief({ seenAt: iso(2), status: "IN_REVIEW" })] }),
    permissions: PERMISSIONS,
    route: incidentServer({
      detail: staff({
        status: "IN_REVIEW",
        seenAt: iso(2),
        version: 4,
        instruction: {
          text: "Espere 5 minutos",
          seq: 1,
          sentAt: iso(2),
          stage: "FETCHED",
          fetchedAt: iso(1),
          ackedAt: null,
        },
      }),
    }),
  });
  await openDetail(view);
  const box = panel(view).querySelector(".rd-incident-instruction");
  assert.equal(box.getAttribute("data-stage"), "FETCHED");
  assert.equal(text(box.querySelector("p")), "Espere 5 minutos");
  assert.deepEqual(
    [...box.querySelectorAll(".rd-incident-stages li")].map(text),
    [
      `Enviada ${formatTime(iso(2))}`,
      `Recebida no celular ${formatTime(iso(1))}`,
      "o entregador ainda não confirmou",
    ],
  );
  assert.equal(seenPosts(view).length, 0, "ja vista: nada a mandar");

  const textarea = panel(view).querySelector("textarea");
  const send = buttonNamed(panel(view), "Enviar instrução");
  assert.ok(send.disabled, "instrucao vazia nao sai");
  const setter = Object.getOwnPropertyDescriptor(view.window.HTMLTextAreaElement.prototype, "value").set;
  await view.React.act(async () => {
    setter.call(textarea, "Ligue de novo e espere na portaria");
    textarea.dispatchEvent(new view.window.Event("input", { bubbles: true }));
  });
  await view.click(buttonNamed(panel(view), "Enviar instrução"));
  const [sent] = requestsTo(view, "POST", "/delivery/incidents/inc-1/instruction");
  assert.deepEqual(sent.body, { text: "Ligue de novo e espere na portaria", expectedVersion: 4 });
  assert.match(sent.key, /^delivery\.incident\.instruction\.inc-1\./);
  await view.until(
    () => text(panel(view)?.querySelector(".rd-incident-instruction p")) === "Ligue de novo e espere na portaria",
    "a instrucao nova no detalhe",
  );
  assert.equal(
    text(panel(view).querySelector(".rd-incident-instruction .rd-incident-stages li:nth-child(2)")),
    "ainda não chegou ao celular",
    "a instrucao nova ainda nao foi lida: nao herda a leitura da anterior",
  );
});

test("resolver leva a versao; o conflito diz o que houve e o proximo toque e outro gesto; sem `delivery.dispatch` nao ha acao nenhuma", async (t) => {
  let refuse = true;
  const view = await mount(t, {
    snapshot: incidentSnapshot(),
    permissions: PERMISSIONS,
    route: incidentServer({
      onResolve: () => {
        if (!refuse) return null;
        refuse = false;
        return json(
          {
            statusCode: 409,
            code: "DELIVERY_INCIDENT_VERSION_CONFLICT",
            message: "Esta ocorrência mudou. Atualize e tente de novo.",
            current: { version: 9, status: "IN_REVIEW" },
          },
          409,
        );
      },
    }),
  });
  await openDetail(view);
  // As acoes que o tipo aceita, espelho de INCIDENT_RESOLUTIONS_BY_KIND.
  assert.deepEqual(
    [...panel(view).querySelectorAll(".rd-incident-buttons button")].map(text),
    ["Tentar de novo agora", "Voltar com a mercadoria", "Encerrar sem ação"],
  );
  await view.until(() => seenPosts(view).length === 1, "a ciencia");
  await view.until(() => text(panel(view)?.querySelector(".rd-incident-state")) === "Em análise", "a versao nova");
  await view.click(buttonNamed(panel(view), "Voltar com a mercadoria"));
  const [first] = requestsTo(view, "POST", "/delivery/incidents/inc-1/resolve");
  assert.deepEqual(first.body, { action: "RETURN_TO_STORE", expectedVersion: 3 });
  await view.until(
    () => text(panel(view)?.querySelector(".rd-incident-status")) === "Esta ocorrência mudou. Confira e tente de novo.",
    "o conflito dito",
  );
  await view.click(buttonNamed(panel(view), "Voltar com a mercadoria"));
  const [, second] = requestsTo(view, "POST", "/delivery/incidents/inc-1/resolve");
  assert.notEqual(second.key, first.key, "a recusa nomeada fecha o gesto");
  await view.until(
    () => text(panel(view)?.querySelector(".rd-incident-status")) === "Ocorrência atualizada.",
    "a volta autorizada",
  );
});

test("D8: sem `delivery.dispatch` a ocorrencia se le mas nao se instrui nem se resolve", async (t) => {
  const view = await mount(t, {
    snapshot: incidentSnapshot(),
    permissions: PERMISSIONS.filter((key) => key !== "delivery.dispatch"),
    route: incidentServer(),
  });
  await openDetail(view);
  assert.ok(!panel(view).querySelector("textarea"), "sem campo de instrucao");
  assert.ok(!panel(view).querySelector(".rd-incident-buttons"), "sem acoes");
  assert.equal(
    text(panel(view).querySelector(".rd-incident-hint")),
    "Só quem despacha pode instruir ou resolver.",
  );
});

test("o alerta (AlertTarget `delivery`) abre a ocorrencia no inspetor", async (t) => {
  const pelaProp = await mount(t, {
    snapshot: incidentSnapshot(),
    permissions: PERMISSIONS,
    route: incidentServer(),
    props: { focusedIncident: "inc-1" },
  });
  await pelaProp.until(() => panel(pelaProp)?.querySelector(".rd-incident-detail"), "o detalhe pelo alerta");
  assert.ok(requestsTo(pelaProp, "GET", "/delivery/incidents/inc-1").length >= 1);
});

test("o endereco `?incident=` (o href do alvo do alerta) abre a ocorrencia no inspetor", async (t) => {
  const peloEndereco = await mount(t, {
    snapshot: incidentSnapshot(),
    permissions: PERMISSIONS,
    route: incidentServer(),
    url: `https://mawall.test/app/delivery?run=${RUN_B}&incident=inc-1`,
  });
  await peloEndereco.until(() => panel(peloEndereco)?.querySelector(".rd-incident-detail"), "o detalhe pelo endereco");
});

test("a corrida com ocorrencia NAO VISTA sobe na doca; vista, a ordem do servidor volta", async (t) => {
  const snapshot = incidentSnapshot();
  // Carla tambem na rua, antes do Bruno na ordem do servidor.
  const runC = snapshot.runs.find((run) => run.id === RUN_C);
  runC.phase = "ON_ROUTE";
  runC.returnDueAt = null;
  runC.collect = { ...runC.collect, eligible: false, blockers: [{ code: "STOP_PENDING", deliveryId: "s4" }] };
  snapshot.deliveries.find((d) => d.id === "s4").status = "DISPATCHED";
  const view = await mount(t, { snapshot, permissions: PERMISSIONS, route: incidentServer() });
  await view.click(view.$('.rd-tab[data-tone="dispatched"]'));
  await view.until(() => view.$$(".rd-run-card").length === 2, "as duas corridas");
  assert.deepEqual(
    view.$$(".rd-run-card").map((card) => card.getAttribute("data-run-id")),
    [RUN_B, RUN_C],
  );
});

test("\"Mercadoria voltou\" no Recolher: a parada presa por ocorrencia se resolve no cartao, o botao tira o dinheiro dela e o POST leva o desfecho e o esperado projetado", async (t) => {
  const snapshot = incidentSnapshot({
    incidents: [brief({ id: "inc-9", deliveryId: "s9", runId: RUN_C, seenAt: iso(1), status: "IN_REVIEW" })],
  });
  // Carla voltou (relato "Voltei") com a 1009 na moto: o cliente nao atendeu.
  const s4 = snapshot.deliveries.find((d) => d.id === "s4");
  snapshot.deliveries.push({
    ...s4,
    id: "s9",
    code: "1009",
    customerName: "Cliente Nove",
    status: "DISPATCHED",
    deliveredAt: null,
    courierReportedDeliveredAt: null,
    routeSeq: 2,
    paymentStatus: "PENDING",
    paymentMethod: "CASH",
    totalCents: 5_000,
    bill: { totalCents: 5_000, paidCents: 0, remainingCents: 5_000 },
  });
  const runC = snapshot.runs.find((run) => run.id === RUN_C);
  Object.assign(runC, {
    stopIds: ["s4", "s9"],
    changeFundCents: 3_000,
    courierReportedReturnAt: iso(1),
    phase: "ON_ROUTE",
    collect: {
      ...runC.collect,
      eligible: false,
      blockers: [{ code: "INCIDENT_OPEN", deliveryId: "s9", message: "Parada em rota com ocorrência aberta" }],
      expectedCashCents: 8_000,
      cashSalesCents: 5_000,
      changeFundCents: 3_000,
      custodyCents: 0,
      incidentOpen: [{ deliveryId: "s9", incidentIds: ["inc-9"], cashCents: 5_000 }],
    },
  });
  const view = await mount(t, {
    snapshot,
    permissions: PERMISSIONS,
    route: (request) =>
      request.method === "POST" && request.path === `/delivery/runs/${RUN_C}/collect`
        ? json({ ok: true, receiptId: "rcpt-1", runId: RUN_C, collectedAt: new Date(NOW).toISOString(), returnedAt: new Date(NOW).toISOString(), settlement: "SETTLED", settlementPendingReason: null, cashCollectedCents: 3_000, changeFundReturnedCents: 3_000, differenceCents: 0, closed: true, stops: [] }, 201)
        : null,
  });
  await view.click(view.$('.rd-tab[data-tone="collect"]'));
  const card = () => view.$(`.rd-run-card[data-run-id="${RUN_C}"]`);
  await view.until(() => card()?.querySelector(".rd-collect-goods"), "a pergunta da mercadoria");
  const goods = card().querySelector(".rd-collect-goods");
  assert.equal(
    text(goods.querySelector("legend")),
    "1009 está presa por ocorrência (Cliente não atende). A mercadoria voltou?",
  );
  // O dinheiro da parada numa linha propria, nao colado na dica (capturas).
  assert.equal(text(goods.querySelector(".rd-collect-goods-amount")), "Dinheiro desta parada: R$ 50,00.");
  const cta = () => card().querySelector(".rd-collect-cta");
  assert.equal(text(cta()), "Confirmar a mercadoria e recolher");
  assert.ok(cta().disabled, "sem a resposta, nada se recolhe");

  await view.click(goods.querySelector(".rd-collect-goods-toggle"));
  assert.equal(goods.querySelector(".rd-collect-goods-toggle").getAttribute("aria-pressed"), "true");
  assert.equal(text(cta()), "Recolher R$ 30,00", "o esperado sem os R$ 50 da parada que voltou");
  await view.click(cta());
  const [collect] = requestsTo(view, "POST", `/delivery/runs/${RUN_C}/collect`);
  assert.deepEqual(collect.body, {
    summaryVersion: "sv-cccccccc",
    expectedCashCents: 3_000,
    resolutions: [{ deliveryId: "s9", outcome: "GOODS_RETURNED" }],
  });
});

test("as linhas do Recolher vem do resumo: custodia (nunca venda), recebido em parte, sem pagamento e mercadoria a receber — e o chip diz o dinheiro em aberto", async (t) => {
  const snapshot = incidentSnapshot({
    incidents: [
      brief({ id: "inc-p", kind: "PAYMENT_NOT_RECEIVED", deliveryId: "s4", runId: RUN_C, seenAt: iso(1), status: "IN_REVIEW" }),
    ],
  });
  const runC = snapshot.runs.find((run) => run.id === RUN_C);
  Object.assign(runC, {
    phase: "AT_STORE",
    settlementPendingReason: "STOP_NOT_RECEIVED",
    collect: {
      ...runC.collect,
      expectedCashCents: 5_000,
      cashSalesCents: 2_000,
      changeFundCents: 1_000,
      custodyCents: 2_000,
      custody: [{ deliveryId: "s4", incidentId: null, amountCents: 2_000 }],
      partial: [{ deliveryId: "s4", receivedCents: 3_000, openCents: 4_000 }],
      notReceived: [{ deliveryId: "s4", openCents: 4_200, source: "DECLARATION", reasonCode: null }],
      goodsToReturn: [{ deliveryId: "s4", incidentId: null }],
    },
  });
  const view = await mount(t, { snapshot, permissions: PERMISSIONS, route: incidentServer() });
  await view.click(view.$('.rd-tab[data-tone="collect"]'));
  const card = () => view.$(`.rd-run-card[data-run-id="${RUN_C}"]`);
  await view.until(() => card()?.querySelector('[data-line="custody"]'), "as linhas do resumo");
  assert.equal(
    text(card().querySelector(".rd-collect-cash small")),
    "R$ 20,00 em vendas + R$ 10,00 de fundo + R$ 20,00 de custódia",
  );
  const line = (name) =>
    [...card().querySelectorAll(`[data-line="${name}"] dt, [data-line="${name}"] li > *`)].map(text);
  assert.deepEqual(line("custody"), ["Custódia (não é venda)", "1004", "R$ 20,00"]);
  assert.deepEqual(line("partial"), ["Recebido em parte", "1004", "recebeu R$ 30,00, faltam R$ 40,00"]);
  assert.deepEqual(line("notReceived"), ["Sem pagamento", "1004", "R$ 42,00 em aberto"]);
  assert.deepEqual(line("goods"), ["Mercadoria a receber", "", "1004", "volta para a fila"]);
  // O motivo do acerto pendente do 4.5 em texto de gente, nao em codigo.
  assert.match(text(card().querySelector(".rd-run-next")), /parada sem pagamento/);
  // O chip da ocorrencia de dinheiro diz quanto a conta ainda deve.
  assert.equal(
    text(card().querySelector(".rd-incident-chip:not([data-kind])")),
    "1004 · Entregue sem pagamento · R$ 42,00",
  );
  assert.equal(
    text(card().querySelector('.rd-incident-chip[data-kind="goods"]')),
    "1004 · mercadoria voltando",
  );
});

test("o inspetor mostra, na parada, a tentativa encerrada, a ocorrencia com \"Abrir\" e a declaracao da porta com as partes", async (t) => {
  const snapshot = incidentSnapshot();
  const s3 = snapshot.deliveries.find((d) => d.id === "s3");
  s3.attemptEndedAt = iso(1);
  const s7 = snapshot.deliveries.find((d) => d.id === "s7");
  Object.assign(s7, {
    status: "DELIVERED",
    deliveredAt: iso(2),
    doorPayment: {
      method: "CASH",
      changeForCents: null,
      totalCents: 4_500,
      needsDeclaration: false,
      state: "DUE",
      dueCents: 4_500,
      expected: "CASH",
      allowedMethods: ["CASH"],
      basis: { dueCents: 4_500, state: "DUE", declarationRevision: 1 },
      declaration: {
        id: "decl-1",
        revision: 1,
        outcome: "RECEIVED",
        reasonCode: null,
        parts: [
          { method: "CASH", amountCents: 2_500, tenderedCents: 5_000 },
          { method: "DEBIT_MACHINE", amountCents: 2_000, tenderedCents: null },
        ],
        receivedCents: 4_500,
        changeCents: 2_500,
        at: iso(2),
        correctable: false,
      },
      proven: { paidCents: 0, online: "NONE" },
    },
  });
  const view = await mount(t, { snapshot, permissions: PERMISSIONS, route: incidentServer() });
  await view.click(view.$('.rd-tab[data-tone="dispatched"]'));
  await view.until(() => view.$(`.rd-run-card[data-run-id="${RUN_B}"] .rd-run-more`), "o cartao");
  await view.click(view.$(`.rd-run-card[data-run-id="${RUN_B}"] .rd-run-more`));
  await view.until(() => view.$('#rd-inspector [data-stop-id="s3"]'), "o inspetor da corrida");
  const s3Box = view.$('#rd-inspector [data-stop-id="s3"]');
  assert.equal(text(s3Box.querySelector('[data-attempt="ended"]')), "Tentativa encerrada · mercadoria voltando");
  const incidentLine = s3Box.querySelector(".rd-inspector-incident[data-severity]");
  assert.equal(text(incidentLine.querySelector("span")), "Cliente não atende · Aberta");
  const s7Box = view.$('#rd-inspector [data-stop-id="s7"]');
  assert.equal(
    text(s7Box.querySelector(".rd-inspector-parts")),
    "Declarado na porta: recebido · Dinheiro R$ 25,00 (nota R$ 50,00) + Débito R$ 20,00",
  );
  // "Abrir" troca o inspetor para a ocorrencia.
  await view.click(buttonNamed(incidentLine, "Abrir"));
  await view.until(() => panel(view)?.querySelector(".rd-incident-detail"), "a ocorrencia pelo inspetor");
});

test("decisao 4.8: a tentativa encerrada no meio da corrida nao acusa \"Rota a revisar\" — o cartao diz \"mercadoria voltando\"; revisar pelo inspetor pede a previa com o motivo GOODS_RETURN", async (t) => {
  const snapshot = incidentSnapshot({ incidents: [] });
  const s3 = snapshot.deliveries.find((d) => d.id === "s3");
  s3.attemptEndedAt = iso(1);
  const runB = snapshot.runs.find((run) => run.id === RUN_B);
  runB.collect = {
    ...runB.collect,
    blockers: [{ code: "STOP_PENDING", deliveryId: "s7", message: "na rua" }],
    incidentOpen: [],
    goodsToReturn: [{ deliveryId: "s3", incidentId: null }],
  };
  // O servidor: a proxima e a 1007, sem divergencia nenhuma (run-progress).
  runB.plan = {
    revision: 1,
    appliedAt: iso(8),
    reason: "DISPATCH",
    receivedAt: null,
    acknowledgedAt: null,
    ackRequired: false,
    limitations: [],
  };
  runB.progress = {
    planRevision: 1,
    reference: { kind: "STORE_DEPARTURE", at: iso(8) },
    next: { kind: "STOP", deliveryId: "s7" },
    activeLeg: null,
    removed: [],
    divergence: [],
    needsReview: false,
    returnEstimate: null,
  };
  const view = await mount(t, {
    snapshot,
    permissions: PERMISSIONS,
    route: (request) =>
      request.method === "POST" && request.path === `/delivery/runs/${RUN_B}/replan/preview`
        ? json({ code: "DELIVERY_RUN_NOT_ACTIVE", message: "fora do roteiro deste teste" }, 409)
        : null,
  });
  await view.click(view.$('.rd-tab[data-tone="dispatched"]'));
  const card = () => view.$(`.rd-run-card[data-run-id="${RUN_B}"]`);
  await view.until(() => card()?.querySelector('.rd-incident-chip[data-kind="goods"]'), "o chip da mercadoria voltando");
  assert.equal(text(card().querySelector('.rd-incident-chip[data-kind="goods"]')), "1003 · mercadoria voltando");
  assert.ok(!card().querySelector(".rd-run-plan-chip"), "nenhum \"Rota a revisar\"");

  await view.click(card().querySelector(".rd-run-more"));
  await view.until(() => buttonNamed(view.$("#rd-inspector"), "Revisar a corrida"), "o revisar no inspetor");
  await view.click(buttonNamed(view.$("#rd-inspector"), "Revisar a corrida"));
  await view.until(
    () => requestsTo(view, "POST", `/delivery/runs/${RUN_B}/replan/preview`).length === 1,
    "a previa pedida",
  );
  assert.deepEqual(requestsTo(view, "POST", `/delivery/runs/${RUN_B}/replan/preview`)[0].body, {
    baseRevision: 1,
    reason: "GOODS_RETURN",
  });
});

/*
 * V3-INC02 NA CENTRAL (Entregas V3 4.6): corrigir o destino pela ocorrencia.
 * O formulario chega por import() so quando a loja pede ("Corrigir o
 * endereco"); a busca de endereco so aparece para quem pode buscar
 * (`delivery.create`, a permissao da rota de busca); o ponto se escreve ou
 * sai da busca (o pino do mapa, quando ha mapa). O POST leva o endereco, o
 * ponto, a ocorrencia, a versao da ENTREGA em `If-Match` e a chave do gesto.
 */
const LOCATION = {
  name: "Cantina",
  lat: -23.5,
  lng: -47.4,
  addressLabel: null,
  deliveryConfig: { maxKm: 10, zones: [] },
  mapboxToken: null,
};

function destinationServer({ detail = staff({ kind: "WRONG_ADDRESS" }), onCorrect } = {}) {
  const incidents = incidentServer({ detail });
  let current = detail;
  return (request) => {
    if (request.method === "GET" && request.path === "/delivery/location") return json(LOCATION);
    if (request.method === "POST" && request.path === "/delivery/address/search")
      return json({
        originConfigured: true,
        maxKm: 10,
        candidates: [
          {
            id: "c1",
            label: "Rua Nova, 200",
            fullLabel: "Rua Nova, 200 - Jardim, Sorocaba",
            lat: -23.52,
            lng: -47.43,
            precisionMeters: 10,
            street: "Rua Nova",
            houseNumber: "200",
            kind: "address",
            postalCode: null,
            city: "Sorocaba",
            state: "SP",
            district: "Jardim",
            distanceKm: 3.1,
            feeCents: 700,
            outOfRange: false,
          },
        ],
      });
    if (request.method === "POST" && request.path === "/delivery/s3/destination") {
      const answer = onCorrect?.(request);
      if (answer) return answer;
      current = {
        ...current,
        status: "RESOLVED",
        resolution: "ADDRESS_CORRECTED",
        resolvedAt: new Date(NOW).toISOString(),
        version: current.version + 2,
      };
      return json(
        {
          ok: true,
          deliveryId: "s3",
          version: 2,
          incidentId: current.id,
          incidentStatus: "RESOLVED",
          incidentVersion: current.version,
        },
        201,
      );
    }
    if (request.method === "GET" && request.path === `/delivery/incidents/${current.id}`)
      return json({ incident: current, thread });
    return incidents(request);
  };
}

const destinationPosts = (view) => requestsTo(view, "POST", "/delivery/s3/destination");
const destinationForm = (view) => panel(view)?.querySelector(".rd-destination");

async function typeInto(view, input, value) {
  const setter = Object.getOwnPropertyDescriptor(view.window.HTMLInputElement.prototype, "value").set;
  await view.React.act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new view.window.Event("input", { bubbles: true }));
  });
}

const field = (view, name) => destinationForm(view)?.querySelector(`[name="${name}"]`);

test("V3-INC02 na Central: \"Corrigir o endereco\" abre o formulario sob demanda; o POST leva endereco, ponto, ocorrencia, a versao da entrega em If-Match e a chave do gesto; o detalhe relido diz resolvida", async (t) => {
  const view = await mount(t, {
    snapshot: incidentSnapshot({ incidents: [brief({ kind: "WRONG_ADDRESS" })] }),
    permissions: PERMISSIONS,
    route: destinationServer(),
  });
  await openDetail(view);
  // Fechado: nada do formulario, nada do mapa, nenhuma consulta da loja.
  const toggle = buttonNamed(panel(view), "Corrigir o endereço");
  assert.ok(toggle, "o botao da correcao");
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.ok(!destinationForm(view));
  assert.equal(requestsTo(view, "GET", "/delivery/location").length, 0);

  await view.click(toggle);
  await view.until(() => destinationForm(view), "o formulario da correcao");
  assert.equal(buttonNamed(panel(view), "Corrigir o endereço").getAttribute("aria-expanded"), "true");
  const form = destinationForm(view);
  assert.equal(text(form.querySelector(".rd-destination-current")), "Hoje: Rua Um, 10 · Centro (-23.51, -47.41)");
  assert.match(text(form), /O frete e o repasse não mudam\./);
  // Sem `delivery.create` nao ha busca (a rota de busca a exige).
  assert.ok(!field(view, "search"), "sem busca para quem nao pode buscar");
  const confirm = () => buttonNamed(destinationForm(view), "Confirmar o endereço novo");
  assert.ok(confirm().disabled, "nada mudou: nada a confirmar");

  await typeInto(view, field(view, "address"), "Rua Nova, 200");
  await typeInto(view, field(view, "neighborhood"), "Jardim");
  await typeInto(view, field(view, "point"), "-23.52, -47.43");
  await view.until(() => !confirm().disabled, "o botao liberado");
  assert.match(
    text(destinationForm(view).querySelector(".rd-destination-moved")),
    /mais de 50 m.*Rota a revisar/,
  );
  // O pino do mapa acompanha o ponto escrito.
  assert.equal(destinationForm(view).querySelector(".amm-test").getAttribute("data-point"), "-23.52,-47.43");

  await view.click(confirm());
  await view.until(() => destinationPosts(view).length === 1, "a correcao enviada");
  const [sent] = destinationPosts(view);
  assert.deepEqual(sent.body, {
    address: "Rua Nova, 200",
    neighborhood: "Jardim",
    lat: -23.52,
    lng: -47.43,
    incidentId: "inc-1",
  });
  assert.equal(sent.ifMatch, '"1"');
  assert.match(sent.key, /^delivery\.destination\.s3\./);
  await view.until(
    () =>
      text(panel(view)?.querySelector(".rd-incident-status")) ===
      "Endereço corrigido. O entregador já vê o destino novo; revise a corrida para redesenhar a rota.",
    "a correcao dita",
  );
  assert.ok(!destinationForm(view), "o formulario fecha");
  await view.until(() => text(panel(view)?.querySelector(".rd-incident-state")) === "Resolvida", "o detalhe relido");
});

test("V3-INC02: a busca (com `delivery.create`) preenche endereco, bairro e ponto; a entrega mudada (412) e dita e o proximo toque e outro gesto", async (t) => {
  let refuse = true;
  const view = await mount(t, {
    snapshot: incidentSnapshot({ incidents: [brief({ kind: "WRONG_ADDRESS" })] }),
    permissions: [...PERMISSIONS, "delivery.create"],
    route: destinationServer({
      onCorrect: () => {
        if (!refuse) return null;
        refuse = false;
        return json(
          {
            statusCode: 412,
            code: "DELIVERY_VERSION_MISMATCH",
            message: "A entrega mudou. Recarregue antes de corrigir o destino.",
            currentVersion: 2,
          },
          412,
        );
      },
    }),
  });
  await openDetail(view);
  await view.click(buttonNamed(panel(view), "Corrigir o endereço"));
  await view.until(() => field(view, "search"), "a busca");
  await typeInto(view, field(view, "search"), "rua nova 200");
  await view.until(() => destinationForm(view)?.querySelector(".rd-destination-candidate"), "os candidatos");
  assert.equal(requestsTo(view, "POST", "/delivery/address/search").at(-1).body.query, "rua nova 200");
  await view.click(destinationForm(view).querySelector(".rd-destination-candidate"));
  assert.equal(field(view, "address").value, "Rua Nova, 200");
  assert.equal(field(view, "neighborhood").value, "Jardim");
  assert.equal(field(view, "point").value, "-23.52, -47.43");

  await view.click(buttonNamed(destinationForm(view), "Confirmar o endereço novo"));
  await view.until(
    () => text(destinationForm(view)?.querySelector(".rd-destination-error")) === "A entrega mudou. Confira o endereço e tente de novo.",
    "a entrega mudada dita",
  );
  await view.click(buttonNamed(destinationForm(view), "Confirmar o endereço novo"));
  await view.until(() => destinationPosts(view).length === 2, "o segundo envio");
  const [first, second] = destinationPosts(view);
  assert.notEqual(second.key, first.key, "a recusa nomeada fecha o gesto");
});

test("V3-INC02: sem a correcao onde ela nao cabe — tipo que nao aceita, entrega ja dada por entregue e quem nao despacha", async (t) => {
  const dinheiro = await mount(t, {
    snapshot: incidentSnapshot({ incidents: [brief({ kind: "PAYMENT_NOT_RECEIVED" })] }),
    permissions: PERMISSIONS,
    route: destinationServer({ detail: staff({ kind: "PAYMENT_NOT_RECEIVED" }) }),
  });
  await openDetail(dinheiro);
  assert.ok(!buttonNamed(panel(dinheiro), "Corrigir o endereço"), "dinheiro pendente nao se corrige pelo endereco");
});

test("V3-INC02: entrega dada por entregue pelo motoboy e operador sem `delivery.dispatch` nao veem a correcao", async (t) => {
  const snapshot = incidentSnapshot({ incidents: [brief({ kind: "WRONG_ADDRESS" })] });
  snapshot.deliveries.find((d) => d.id === "s3").courierReportedDeliveredAt = iso(1);
  const entregue = await mount(t, {
    snapshot,
    permissions: PERMISSIONS,
    route: destinationServer(),
  });
  await openDetail(entregue);
  assert.ok(!buttonNamed(panel(entregue), "Corrigir o endereço"), "entregue: o destino fechou");
});

test("V3-INC02: quem nao despacha le a ocorrencia mas nao corrige o destino", async (t) => {
  const view = await mount(t, {
    snapshot: incidentSnapshot({ incidents: [brief({ kind: "WRONG_ADDRESS" })] }),
    permissions: PERMISSIONS.filter((key) => key !== "delivery.dispatch"),
    route: destinationServer(),
  });
  await openDetail(view);
  assert.ok(!buttonNamed(panel(view), "Corrigir o endereço"));
});
