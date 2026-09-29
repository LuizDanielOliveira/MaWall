#!/usr/bin/env node
/**
 * CAPTURAS DE EVIDENCIA DA CENTRAL DE ENTREGAS (27/09/2026).
 *
 * O build de producao do painel, o mesmo preview e o mesmo duble de
 * `bench-delivery-dock.mjs` (instantaneo sintetico de `delivery-fixtures.mjs`,
 * sem rede), num Chromium headless real. Cada captura e um ESTADO da tela
 * alcancado por gestos de verdade (clique, tecla), nunca por DOM montado a mao;
 * as respostas que o estado pede (Sinapse em ASSIST, recolhimento pendente ou
 * recusado, motor do mapa fora do ar) vem de um duble por cima do duble,
 * declarado em cada caso no indice.
 *
 * Saida: docs/reviews/entregas-v2-2026-09-26/evidencias/<nn>-<caso>.jpg e
 * `indice.md`. Flags: --only=a,b --out=<dir>
 *
 * O RECIBO DA CORRIDA (Entregas V3 6.3/6.4): os casos `historico-corridas`,
 * `recibo-revisado` e `caixa-*` pedem ao duble o historico, o recibo canonico
 * (com revisoes) e a lista do caixa, montados por
 * `apps/web/src/lib/testing/run-receipt-fixtures.mjs` — a mesma forma que os
 * testes de tela usam. Os casos do caixa abrem `/app/cash`.
 *
 * AS OCORRENCIAS NA CENTRAL (Entregas V3 4.8 e 4.6): os casos `ocorrencias-*`,
 * `ocorrencia-detalhe*`, `destino-corrigir*` e `recolher-mercadoria-voltou*`
 * reescrevem o instantaneo como o servidor o manda com ocorrencias ativas
 * (`incidents`, `stats.openIncidents`, o bloqueio INCIDENT_OPEN do Recolher) e
 * o duble responde a lista, o detalhe, a ciencia (D5) e a localizacao da loja.
 * Saem em `--out=docs/reviews/entregas-v3-2026-09-27/evidencias/central-ocorrencias`.
 *
 * O QUE NAO PROVA: Mapbox e tiles (sem rede: Leaflet com tiles falhando),
 * aparelho real, portal do entregador e KDS (apps/rotas nao capturados aqui;
 * cobertos pelos testes de comportamento), servidor real (o instantaneo nao
 * muda depois de um comando).
 */
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { generateDeliverySnapshot } from "../apps/web/src/lib/testing/delivery-fixtures.mjs";
import {
  historyItem,
  historyPage,
  revision,
  staffReceipt,
} from "../apps/web/src/lib/testing/run-receipt-fixtures.mjs";
import {
  ROUTE,
  benchFixtureScript,
  clickSelector,
  delay,
  evaluate,
  key,
  launchChromium,
  resolveChromium,
  stopBrowser,
  storagePinScript,
  waitCount,
  waitForDocument,
  waitForMark,
  withTimeout,
} from "./bench-delivery-dock.mjs";
import {
  CdpClient,
  authenticatedQualityFixtureScript,
  availablePort,
  captureOutput,
  startCompressedPreview,
  stopPreview,
  waitForBrowserJson,
  waitForHttp,
} from "./check-web-browser-quality.mjs";
import {
  environmentInfo,
  environmentLines,
  parseFlags,
  parseList,
} from "./lib/bench-report.mjs";
import { EVIDENCE_NOW, prepareVisualCapture } from "./lib/evidence-clock.mjs";

/** O instante das fotos (V2-M16): o mesmo para o instantaneo e a pagina. */
const EVIDENCE_NOW_MS = Date.parse(EVIDENCE_NOW);

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const DEFAULT_OUT = "docs/reviews/entregas-v2-2026-09-26/evidencias";
const DESKTOP = { width: 1440, height: 900, mobile: false };

/**
 * O duble por cima do duble: so os caminhos que o caso pede.
 *
 * `refusal` (Entregas V3, 5.6): o despacho de UM entregador escolhido volta
 * 409, como o servidor do 5.1 responde — `presence` e a corrida anterior
 * VOLTANDO (`DELIVERY_COURIER_PRESENCE_REQUIRED`, que so passa com
 * `courierPresent: true`); `run-active` e a corrida ainda na rua
 * (`DELIVERY_COURIER_RUN_ACTIVE` com as paradas abertas). O entregador e
 * escolhido pelo caso (`globalThis.__evidRefusal.courierId`) no momento do
 * gesto; os demais despacham como sempre (o duble de baixo, 200).
 *
 * `sinapseApply` (Entregas V3 8.7): a resposta do duble a "Despachar esta
 * corrida" (`POST /delivery/sinapse/decisions/:id/dispatch`) — 200 com as
 * pernas e a fonte de cada uma, ou a recusa nomeada. Cada envio fica gravado
 * (corpo e chave do gesto) para os fatos da captura. Com a Sinapse ligada, o
 * instantaneo passa a dizer `sinapse.mode = ASSIST` (8.2: e ele que monta o
 * cartao).
 *
 * `sinapseResults` (Entregas V3 8.8): a configuracao da Sinapse da filial, a
 * qualidade vazia e o resumo dos resultados, para a secao Resultados das
 * Configuracoes. So agregados, como o servidor.
 */
function overrideScript({ sinapse = null, collect = null, refusal = null, couriersOf = null, receipts = null, replan = null, incidents = null, sinapseApply = null, sinapseResults = null }) {
  return `(() => {
    const REPLAN = ${JSON.stringify(replan)};
    const INCIDENTS = ${JSON.stringify(incidents)};
    const SINAPSE_APPLY = ${JSON.stringify(sinapseApply)};
    const SINAPSE_RESULTS = ${JSON.stringify(sinapseResults)};
    const SINAPSE = ${JSON.stringify(sinapse)};
    const COLLECT = ${JSON.stringify(collect)};
    const REFUSAL = ${JSON.stringify(refusal)};
    const COURIER_OF = ${JSON.stringify(couriersOf)};
    const RECEIPTS = ${JSON.stringify(receipts)};
    globalThis.__evidRefusal = { courierId: null, courierOf: COURIER_OF, sent: [] };
    const previous = globalThis.fetch;
    const json = (payload, status = 200) => Promise.resolve(new Response(JSON.stringify(payload), { status, headers: { "Content-Type": "application/json" } }));
    globalThis.fetch = (input, init = {}) => {
      const raw = typeof input === "string" ? input : input.url;
      const url = new URL(raw, globalThis.location.href);
      const method = String(init.method || "GET").toUpperCase();
      const dispatchMatch = /^\\/api\\/delivery\\/([^/]+)\\/dispatch$/.exec(url.pathname);
      if (REFUSAL && method === "POST" && dispatchMatch) {
        const id = decodeURIComponent(dispatchMatch[1]);
        const body = JSON.parse(init.body || "{}");
        const headers = init.headers || {};
        globalThis.__evidRefusal.sent.push({ id, body, key: headers["Idempotency-Key"] || null });
        const chosen = globalThis.__evidRefusal.courierId;
        if (chosen && COURIER_OF && COURIER_OF[id] === chosen) {
          if (REFUSAL === "presence" && body.courierPresent !== true) {
            return json({ statusCode: 409, code: "DELIVERY_COURIER_PRESENCE_REQUIRED", message: "O entregador ainda não voltou da corrida anterior. Registre a volta no Recolher e despache de novo.", runId: "evid-run-anterior", phase: "RETURNING" }, 409);
          }
          if (REFUSAL === "run-active") {
            return json({ statusCode: 409, code: "DELIVERY_COURIER_RUN_ACTIVE", message: "O entregador ainda está na rua com outra corrida. Conclua ou cancele as paradas dela antes de sair de novo.", runId: "evid-run-na-rua", openStops: ["evid-parada-1", "evid-parada-2"] }, 409);
          }
        }
      }
      // O REPLANEJAMENTO (Entregas V3 5.6/5.8): a previa e a publicacao pelo
      // duble do caso; cada envio fica gravado com a revisao do If-Match.
      // AS OCORRENCIAS (Entregas V3 4.8/4.6): a lista, o detalhe e a ciencia
      // (D5: o "visto" muda o detalhe que o duble devolve depois) e a
      // localizacao da loja que o formulario do destino pede.
      if (INCIDENTS) {
        const now = new Date().toISOString();
        const find = (id) => INCIDENTS.items.find((item) => item.id === decodeURIComponent(id));
        if (method === "GET" && url.pathname === "/api/delivery/incidents") {
          return json({ items: INCIDENTS.items });
        }
        const one = /^\\/api\\/delivery\\/incidents\\/([^/]+)$/.exec(url.pathname);
        if (method === "GET" && one) {
          const found = find(one[1]);
          return found ? json({ incident: found, thread: INCIDENTS.threads[found.id] }) : json({ statusCode: 404, message: "Ocorrência não encontrada" }, 404);
        }
        const seen = /^\\/api\\/delivery\\/incidents\\/([^/]+)\\/seen$/.exec(url.pathname);
        if (method === "POST" && seen) {
          const found = find(seen[1]);
          if (found && !found.seenAt) {
            found.seenAt = now;
            if (found.status === "OPEN") found.status = "IN_REVIEW";
            found.version += 1;
            const thread = INCIDENTS.threads[found.id];
            thread.push({ seq: thread.length + 1, type: "SEEN", actor: "evid-operator", body: null, data: null, createdAt: now });
          }
          return json({ ok: true, incidentId: found?.id, status: found?.status, version: found?.version }, 201);
        }
        if (method === "GET" && url.pathname === "/api/delivery/location") {
          return json(INCIDENTS.location);
        }
      }
      const replanMatch = /^\\/api\\/delivery\\/runs\\/([^/]+)\\/replan\\/(preview|apply)$/.exec(url.pathname);
      if (REPLAN && method === "POST" && replanMatch) {
        const answer = REPLAN[replanMatch[2]];
        const headers = init.headers || {};
        (globalThis.__evidReplan ||= []).push({ step: replanMatch[2], ifMatch: headers["If-Match"] || null, key: headers["Idempotency-Key"] || null });
        if (answer) return json(answer.body, answer.status);
      }
      if (SINAPSE && method === "GET" && (url.pathname === "/api/delivery/map-snapshot" || url.pathname === "/api/delivery/overview")) {
        return previous(input, init).then(async (response) => {
          if (!response.ok) return response;
          const payload = await response.json();
          return json({ ...payload, sinapse: { mode: SINAPSE.mode } }, response.status);
        });
      }
      if (SINAPSE_RESULTS && method === "GET") {
        if (url.pathname === "/api/delivery/sinapse/config") return json(SINAPSE_RESULTS.config);
        if (url.pathname === "/api/delivery/sinapse/quality") return json(SINAPSE_RESULTS.quality);
        if (url.pathname === "/api/delivery/sinapse/outcomes/summary") {
          (globalThis.__evidOutcomes ||= []).push(url.search);
          return json({ ...SINAPSE_RESULTS.summary, from: url.searchParams.get("from"), to: url.searchParams.get("to") });
        }
      }
      const applyMatch = /^\\/api\\/delivery\\/sinapse\\/decisions\\/([^/]+)\\/dispatch$/.exec(url.pathname);
      if (SINAPSE_APPLY && method === "POST" && applyMatch) {
        const headers = init.headers || {};
        const body = JSON.parse(init.body || "{}");
        (globalThis.__evidApply ||= []).push({ decisionId: decodeURIComponent(applyMatch[1]), body, key: headers["Idempotency-Key"] || null });
        if (SINAPSE_APPLY.status !== 200) return json(SINAPSE_APPLY.body, SINAPSE_APPLY.status);
        return json({
          runId: "evid-run-sinapse",
          decisionId: decodeURIComponent(applyMatch[1]),
          courierId: body.courierId,
          planDigest: "e".repeat(64),
          appliedAt: new Date().toISOString(),
          stops: (body.stopIds || []).map((id, index) => ({ id, sequence: index + 1, legSource: SINAPSE_APPLY.legSources[index] ?? "mapbox" })),
        });
      }
      if (SINAPSE && method === "GET" && url.pathname === "/api/delivery/sinapse/departures") {
        const now = Date.now();
        return json({ ...SINAPSE, basedOnNow: new Date(now).toISOString(), computedAt: new Date(now).toISOString(), expiresAt: new Date(now + 120000).toISOString() });
      }
      if (RECEIPTS && method === "GET") {
        const receipt = /^\\/api\\/delivery\\/(?:finance\\/)?runs\\/([^/]+)\\/receipt$/.exec(url.pathname);
        if (receipt) {
          const found = RECEIPTS.receipts[decodeURIComponent(receipt[1])];
          return found ? json(found) : json({ statusCode: 404, message: "Corrida não encontrada" }, 404);
        }
        if (url.pathname === "/api/delivery/runs" || url.pathname === "/api/delivery/finance/runs") {
          const state = url.searchParams.get("state") || "ALL";
          const source = url.searchParams.get("cashRegisterId") ? RECEIPTS.register : RECEIPTS.history;
          const items = source.items.filter((item) =>
            state === "ALL" ? true : state === "PENDING" ? item.financialState.startsWith("PENDING") : !item.financialState.startsWith("PENDING"),
          );
          return json({ ...source, items });
        }
      }
      if (COLLECT && method === "POST" && /^\\/api\\/delivery\\/runs\\/[^/]+\\/collect$/.test(url.pathname)) {
        const runId = decodeURIComponent(url.pathname.split("/")[4]);
        const at = new Date().toISOString();
        if (COLLECT === "pending") {
          return json({ ok: true, receiptId: "evid-" + runId, runId, collectedAt: at, returnedAt: at, settlement: "PENDING", settlementPendingReason: "CASH_REGISTER_CLOSED", cashCollectedCents: 0, changeFundReturnedCents: 0, differenceCents: 0, closed: false, stops: [] });
        }
        if (COLLECT === "conflict") {
          return json({ statusCode: 409, code: "DELIVERY_RUN_SUMMARY_CHANGED", message: "O resumo da corrida mudou." }, 409);
        }
      }
      return previous(input, init);
    };
  })();`;
}

/**
 * Uma sugestao ASSIST coerente com o instantaneo: 2 pedidos da fila.
 * `applicable` (8.7): o servidor disse que a saida pode ser aplicada.
 */
function assistPayload(snapshot, { applicable = false } = {}) {
  const queue = snapshot.deliveries.filter((delivery) => delivery.status === "ASSIGNED").slice(0, 2);
  const courier = snapshot.couriers.find((item) => item.id === queue[0]?.courierId) ?? snapshot.couriers[0];
  const now = EVIDENCE_NOW_MS;
  const iso = (offsetMin) => new Date(now + offsetMin * 60_000).toISOString();
  return {
    mode: "ASSIST",
    decisionId: "evid-decision",
    plan: {
      id: "evid-plan",
      status: "FEASIBLE",
      runs: [
        {
          courierId: courier.id,
          departAt: iso(1),
          returnAt: iso(38),
          totalTravelSec: 1_860,
          totalLateSec: 0,
          loadUnits: queue.length,
          reasons: [`Sair agora com ${courier.name}`],
          reasonCodes: [{ code: "DEPART_NOW", params: { courierId: courier.id, count: queue.length } }],
          stops: queue.map((delivery, index) => ({
            id: delivery.id,
            sequence: index + 1,
            arriveAt: iso(12 + index * 9),
            departAt: iso(13 + index * 9),
            waitSec: 0,
            lateSec: 0,
            travelSecFromPrev: 600,
            metersFromPrev: 2_400,
          })),
        },
      ],
      unassigned: [],
      violations: [],
      dataQuality: { matrixSource: "estimate", missingArcs: 0, stopsWithoutReadyAt: 0, stopsWithoutPromise: 0 },
    },
    suggestion: {
      kind: "DEPART_NOW",
      courierId: courier.id,
      stopIds: queue.map((delivery) => delivery.id),
      departAt: iso(1),
      waitingForStopIds: [],
      reasons: [`Sair agora com ${courier.name}`],
      reasonCodes: [{ code: "DEPART_NOW", params: { courierId: courier.id, count: queue.length } }],
      ...(applicable ? { applicable: true, blockers: [] } : {}),
    },
    stops: queue.map((delivery) => ({
      id: delivery.id,
      readyAt: iso(-3),
      readyBasis: "observed",
      promisedAt: delivery.promisedAt ?? iso(40),
      quality: "HIGH",
    })),
    missing: [],
  };
}

/**
 * O RECIBO E O HISTORICO DO DUBLE (6.3/6.4): quatro corridas de entregadores
 * do instantaneo sintetico — uma acertada com revisao (R1 pendente por caixa
 * fechado, R2 acerto que manteve a contagem do R1), uma pendente, uma sem nada
 * a receber e uma acertada sem diferenca. Nomes de operador sinteticos.
 */
function receiptEvidence(snapshot) {
  const couriers = snapshot.couriers.slice(0, 4).map(({ id, name }) => ({ id, name }));
  const minutesAgo = (minutes) => new Date(EVIDENCE_NOW_MS - minutes * 60_000).toISOString();
  const operatorOf = () => ({ kind: "USER", id: "evid-operator", name: "Operadora de caixa (duble)" });
  const custodyOf = (count, over = {}) => ({
    expectedCashCents: 12350,
    cashSalesCents: 9350,
    changeFundCents: 3000,
    changeFundReturnedCents: 2000,
    count,
    ...over,
  });
  const revisedRun = "run-evid-revisado-01";
  const r1 = "rcpt-evid-rev-r1";
  const r2 = "rcpt-evid-rev-r2";
  const counted = {
    kind: "COUNTED",
    countedCashCents: 11350,
    differenceCents: -1000,
    reason: "troco dado a mais na parada FX-000061",
    hasReason: true,
    fromSeq: 1,
    fromReceiptId: r1,
  };
  const revised = staffReceipt({
    runId: revisedRun,
    receiptId: r2,
    courier: couriers[0],
    settled: true,
    at: minutesAgo(20),
    revisions: [
      revision(r1, 1, {
        at: minutesAgo(70),
        actor: operatorOf(),
        settlement: "PENDING",
        pendingReason: "CASH_REGISTER_CLOSED",
        custody: custodyOf(counted),
      }),
      revision(r2, 2, {
        kind: "SETTLEMENT",
        at: minutesAgo(20),
        actor: operatorOf(),
        supersedes: r1,
        settlement: "SETTLED",
        pendingReason: null,
        custody: custodyOf({ ...counted, kind: "CARRIED" }),
        stopsChanged: [
          { deliveryId: "s1", stopCode: "FX-000061" },
          { deliveryId: "s2", stopCode: "FX-000062" },
        ],
      }),
    ],
  });
  revised.times = { ...revised.times, collectedAt: minutesAgo(70), returnedAt: minutesAgo(72), courierReportedReturnAt: minutesAgo(74), collectedBy: operatorOf(), returnedBy: operatorOf() };
  revised.current = {
    ...revised.current,
    custody: custodyOf({ ...counted, kind: "CARRIED" }),
    stops: revised.current.stops.map((stop, index) => ({ ...stop, code: `FX-00006${index + 1}` })),
    electronic: revised.current.electronic.map((entry) => ({ ...entry, stopCode: "FX-000062" })),
  };
  revised.remuneration = {
    ...revised.remuneration,
    perStop: revised.remuneration.perStop.map((entry, index) => ({ ...entry, stopCode: `FX-00006${index + 1}` })),
  };
  const pendingRun = "run-evid-pendente-02";
  const pending = staffReceipt({ runId: pendingRun, receiptId: "rcpt-evid-pend-r1", courier: couriers[1], at: minutesAgo(35) });
  const history = historyPage([
    historyItem({ runId: pendingRun, receiptId: "rcpt-evid-pend-r1", courier: couriers[1], at: minutesAgo(35), countedCashCents: 10000, differenceCents: 0 }),
    historyItem({ runId: revisedRun, receiptId: r2, courier: couriers[0], at: minutesAgo(80), closedAt: minutesAgo(20), financialState: "SETTLED", pendingReason: null, expectedCashCents: 12350, countedCashCents: 11350, differenceCents: -1000, revisionCount: 2 }),
    historyItem({ runId: "run-evid-prepago-03", receiptId: "rcpt-evid-pre-r1", courier: couriers[2], at: minutesAgo(95), closedAt: minutesAgo(60), financialState: "SETTLED_NOTHING_TO_RECEIVE", pendingReason: null, expectedCashCents: 0, countedCashCents: null, differenceCents: null }),
    historyItem({ runId: "run-evid-acertada-04", receiptId: "rcpt-evid-ok-r1", courier: couriers[3], at: minutesAgo(130), closedAt: minutesAgo(100), financialState: "SETTLED", pendingReason: null, expectedCashCents: 8400, countedCashCents: 8400, differenceCents: 0 }),
  ], { pendingCount: 1 });
  const register = historyPage(history.items.filter((item) => item.financialState === "SETTLED"), { pendingCount: 1 });
  return {
    history,
    register,
    receipts: { [revisedRun]: revised, [pendingRun]: pending },
  };
}

async function openRunHistory(page) {
  await clickSelector(page, '.rd-tabs .rd-tab[data-tone="collect"]');
  await waitCount(page, '[data-band="collect"] .rd-band-history', (n) => n > 0, 5_000);
  await clickSelector(page, '[data-band="collect"] .rd-band-history');
  await waitCount(page, "#rd-inspector .rr-line-button", (n) => n > 0, 10_000);
  await delay(700);
}

async function openPendingReceipt(page) {
  await openRunHistory(page);
  await clickSelector(page, '#rd-inspector .rr-line-button[data-history-run="run-evid-pendente-02"]');
  await waitCount(page, "#rd-inspector .rr-receipt[data-state]", (n) => n > 0, 10_000);
  await delay(700);
}

async function openCashPanel(page) {
  await waitCount(page, ".cash-exceptions .rr-cash-panel .rr-cash-row", (n) => n > 0, 15_000);
  await evaluate(page, `document.querySelector(".rr-cash-panel").scrollIntoView({ block: "center" }), true`);
  await delay(700);
}

async function openCashDrawer(page) {
  await openCashPanel(page);
  await clickSelector(page, '.rr-cash-panel .rr-cash-row[data-history-run="run-evid-pendente-02"] .rr-btn');
  await waitCount(page, ".rr-drawer .rr-receipt[data-state]", (n) => n > 0, 15_000);
  await delay(700);
}

/**
 * "CORRIGIR CONTAGEM" (Entregas V3 6.5): o recibo pendente do duble (contagem
 * R$ 100,00 confirmada como esperado), o botao tocado e o formulario inline
 * preenchido, SEM enviar: a captura mostra o que o operador ve antes do
 * gesto. O valor e o motivo entram pelo setter nativo + evento `input`, como
 * o React os le.
 */
async function openCountCorrection(page) {
  await openPendingReceipt(page);
  await clickSelector(page, '#rd-inspector [data-section="correction"] .rr-btn');
  await waitCount(page, "#rd-inspector .rr-correction-form", (n) => n > 0, 5_000);
  await evaluate(
    page,
    `(() => {
      const inputs = document.querySelectorAll("#rd-inspector .rr-correction-form input");
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      const fill = (input, value) => {
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      };
      fill(inputs[0], "95,00");
      fill(inputs[1], "Nota de R$ 5 achada na mochila");
      document.querySelector('#rd-inspector [data-section="correction"]').scrollIntoView({ block: "center" });
      return true;
    })()`,
  );
  await delay(700);
}

async function openRevisedReceipt(page) {
  await openRunHistory(page);
  await clickSelector(page, '#rd-inspector .rr-line-button[data-history-run="run-evid-revisado-01"]');
  await waitCount(page, "#rd-inspector .rr-timeline > li", (n) => n > 1, 10_000);
  await evaluate(page, `document.querySelector('#rd-inspector [data-section="revisions"]').scrollIntoView({ block: "start" }), true`);
  await delay(700);
}

/**
 * Os casos. `run` recebe a pagina pronta (doca com cartoes) e deixa a tela no
 * estado a capturar; `note` diz o que a captura prova e o que ela NAO prova.
 */
/**
 * O REPLANEJAMENTO NAS CAPTURAS (Entregas V3 5.8, as cenas adiadas do 5.6).
 *
 * A primeira corrida PERSISTIDA na rua com quatro paradas vira a cena: o
 * instantaneo sintetico e reescrito como o servidor o mandaria depois do
 * fato (entregue, cancelada, fora de ordem), com `plan` e `progress` na forma
 * do DTO (`run-progress.ts`), e a previa/publicacao vem do duble do caso. Os
 * campos sao os mesmos que `replanejar-a-corrida.behavior.test.mjs` usa.
 */
function replanScene(snapshot, variant) {
  const now = Date.parse(snapshot.serverNow);
  const at = (minutes) => new Date(now + minutes * 60_000).toISOString();
  const run = snapshot.runs.find(
    (item) => !item.legacy && item.phase === "ON_ROUTE" && item.stopIds.length >= 4,
  );
  if (!run) throw new Error("REPLAN_SCENE_RUN_NOT_FOUND");
  const stops = run.stopIds.map((id) => snapshot.deliveries.find((delivery) => delivery.id === id));
  const [a, b, c, d] = stops;
  const deliver = (stop, minutes) =>
    Object.assign(stop, {
      status: "DELIVERED",
      deliveredAt: at(minutes),
      courierReportedDeliveredAt: at(minutes),
    });
  const cancel = (stop) =>
    Object.assign(stop, { status: "CANCELLED", deliveredAt: null, courierReportedDeliveredAt: null });
  const removed = (stop) => ({ deliveryId: stop.id, reason: "CANCELLED", visited: false, goodsOnBoard: true });
  let open;
  let progress;
  let reason;
  if (variant === "order") {
    // B relatada antes de A: a proxima continua A, pela ordem do plano.
    deliver(b, -3);
    open = [a, c, d];
    reason = "ORDER_DIFFERS";
    progress = {
      reference: { kind: "STOP_COMPLETED", deliveryId: b.id, at: at(-3) },
      next: { kind: "STOP", deliveryId: a.id },
      removed: [],
      divergence: ["ORDER_DIFFERS"],
    };
  } else if (variant === "all-cancelled") {
    // A entregue; a loja cancelou todas as outras na rua: so a volta.
    deliver(a, -6);
    for (const stop of [b, c, d]) cancel(stop);
    open = [];
    reason = "STOP_CANCELLED";
    progress = {
      reference: { kind: "STOP_COMPLETED", deliveryId: a.id, at: at(-6) },
      next: { kind: "RETURN" },
      removed: [b, c, d].map(removed),
      divergence: ["STOP_REMOVED"],
    };
  } else {
    // A entregue, B cancelada na rua, C e D pela frente.
    deliver(a, -4);
    cancel(b);
    open = [c, d];
    reason = "STOP_CANCELLED";
    progress = {
      reference: { kind: "STOP_COMPLETED", deliveryId: a.id, at: at(-4) },
      next: { kind: "STOP", deliveryId: c.id },
      removed: [removed(b)],
      divergence: ["STOP_REMOVED"],
    };
  }
  const published = variant === "published";
  run.collect = {
    ...run.collect,
    eligible: false,
    blockers: open.map((stop) => ({ code: "STOP_PENDING", deliveryId: stop.id })),
  };
  run.plan = published
    ? { revision: 2, appliedAt: at(-2), reason, receivedAt: at(-2), acknowledgedAt: null, ackRequired: true, limitations: [] }
    : { revision: 1, appliedAt: at(-30), reason: "DISPATCH", receivedAt: null, acknowledgedAt: null, ackRequired: false, limitations: [] };
  run.progress = {
    planRevision: run.plan.revision,
    activeLeg: null,
    returnEstimate: null,
    ...progress,
    needsReview: !published,
    ...(published ? { divergence: [] } : {}),
  };
  const router = variant !== "no-router";
  const start = progress.reference;
  const legsOf = () => {
    const chain = [{ kind: "STOP", deliveryId: start.deliveryId }, ...open.map((stop) => ({ kind: "STOP", deliveryId: stop.id })), { kind: "STORE" }];
    return chain.slice(1).map((to, index) => ({
      from: chain[index],
      to,
      geometry: null,
      geometrySource: router ? "osrm" : "unavailable",
      durationSec: router ? 360 + index * 120 : null,
      distanceMeters: router ? 1_400 + index * 500 : null,
      estimateBasis: router ? "ROUTER" : "NONE",
    }));
  };
  const preview = {
    previewId: `evid-prev-${variant}`,
    runId: run.id,
    baseRevision: 1,
    validUntil: at(5),
    reason,
    startPoint: { kind: "STOP", deliveryId: start.deliveryId, at: start.at },
    planStartState: "UNCERTAIN",
    keep: open.map((stop, index) => ({ deliveryId: stop.id, code: stop.code, attemptNo: 1, sequence: index + 1 })),
    remove: progress.removed.map((item) => ({
      deliveryId: item.deliveryId,
      code: snapshot.deliveries.find((delivery) => delivery.id === item.deliveryId).code,
      reason: "CANCELLED",
      disposition: "RETURN_GOODS",
    })),
    legs: legsOf(),
    estimates: open.map((stop, index) => ({
      deliveryId: stop.id,
      etaAt: router ? at(6 + index * 8) : null,
      promisedAt: null,
      lateSec: null,
    })),
    returnEtaAt: router ? at(6 + open.length * 8 + 9) : null,
    capacity: { stops: open.length, ok: true, violations: [] },
    money: { priceChanged: false, remunerationChanged: false, notes: [] },
    routerAvailable: router,
    limitations: router ? [] : ["ROUTER_UNAVAILABLE"],
    basisHash: `evid-basis-${variant}`,
  };
  const apply =
    variant === "conflict"
      ? {
          status: 409,
          body: {
            statusCode: 409,
            code: "DELIVERY_RUN_REPLAN_STALE",
            message: "A corrida mudou depois da prévia. Peça uma nova prévia.",
            changes: [{ deliveryId: c.id, field: "status", before: "DISPATCHED", after: "DELIVERED", label: `${c.code} foi entregue.` }],
            current: { planRevision: 1 },
            retry: "PREVIEW_AGAIN",
          },
        }
      : {
          status: 200,
          body: { ok: true, runId: run.id, previewId: preview.previewId, revision: 2, appliedAt: at(0), planStartState: "UNCERTAIN", keep: open.map((stop) => stop.id), remove: progress.removed.map((item) => item.deliveryId) },
        };
  return { preview: { status: 200, body: preview }, apply };
}

/** Na rua, o cartao da corrida da cena no meio da doca. */
async function showReplanCard(page) {
  await clickSelector(page, '.rd-tabs .rd-tab[data-tone="dispatched"]');
  await waitCount(page, ".rd-panel .rd-dock-scroll .rd-run-card .rd-run-plan", (n) => n > 0, 5_000);
  await evaluate(
    page,
    `document.querySelector(".rd-panel .rd-dock-scroll .rd-run-plan")?.closest(".rd-run-card")?.scrollIntoView({ block: "center" })`,
  );
  await delay(500);
}

/** "Revisar a corrida" e a previa pronta no inspetor. */
async function openReplanPreview(page) {
  await showReplanCard(page);
  await clickSelector(page, ".rd-panel .rd-dock-scroll .rd-run-replan");
  await waitCount(page, ".rd-replan .rd-replan-keep, .rd-replan .rd-replan-keep-empty", (n) => n > 0, 8_000);
  await delay(500);
}

/**
 * AS OCORRENCIAS NAS CAPTURAS (Entregas V3 4.8 e 4.6). Duas corridas
 * persistidas na rua ganham uma ocorrencia cada, na forma do servidor
 * (`DeliveryIncidentBrief` no instantaneo, `StaffDeliveryIncident` no
 * detalhe): "Endereco errado" ainda nao vista na primeira parada aberta da
 * primeira corrida, e "Cliente nao atende" ja vista, com instrucao recebida
 * no celular e ainda nao confirmada, na segunda. O Recolher de cada uma
 * ganha o bloqueio INCIDENT_OPEN, como `buildCollectSummary` o monta.
 */
function incidentScene(snapshot) {
  const now = Date.parse(snapshot.serverNow);
  const at = (minutes) => new Date(now + minutes * 60_000).toISOString();
  const onRoute = snapshot.runs.filter(
    (run) => !run.legacy && run.phase === "ON_ROUTE" && run.stopIds.length >= 2,
  );
  const openOf = (run) =>
    run.stopIds
      .map((id) => snapshot.deliveries.find((delivery) => delivery.id === id))
      .filter((stop) => stop && stop.status === "DISPATCHED" && !stop.courierReportedDeliveredAt);
  const courierName = (run) => snapshot.couriers.find((courier) => courier.id === run.courierId)?.name ?? null;
  const picked = onRoute.map((run) => [run, openOf(run)[0]]).filter(([, stop]) => stop).slice(0, 2);
  if (picked.length === 0) throw new Error("INCIDENT_SCENE_RUN_NOT_FOUND");
  const staff = ([run, stop], over) => ({
    id: "evid-inc",
    kind: "WRONG_ADDRESS",
    status: "OPEN",
    severity: "WARNING",
    source: "COURIER",
    deliveryId: stop.id,
    deliveryCode: stop.code,
    runId: run.id,
    attemptNo: 1,
    courierId: run.courierId,
    courierName: courierName(run),
    reasonCode: null,
    note: null,
    requestedAction: null,
    goodsCustody: null,
    routedTo: null,
    resolution: null,
    createdAt: at(-4),
    notifiedAt: at(-4),
    seenAt: null,
    resolvedAt: null,
    instruction: null,
    version: 2,
    ...over,
  });
  const items = [
    staff(picked[0], {
      id: "evid-inc-endereco",
      note: "O número 120 não existe na rua; cliente não atende",
    }),
    ...(picked[1]
      ? [
          staff(picked[1], {
            id: "evid-inc-ausente",
            kind: "CUSTOMER_ABSENT",
            status: "IN_REVIEW",
            note: "Interfone mudo, portão fechado",
            createdAt: at(-11),
            notifiedAt: at(-11),
            seenAt: at(-10),
            version: 4,
            instruction: {
              text: "Espere 5 minutos e ligue de novo para o cliente",
              seq: 1,
              sentAt: at(-9),
              stage: "FETCHED",
              fetchedAt: at(-8),
              ackedAt: null,
            },
          }),
        ]
      : []),
  ];
  for (const [index, [run, stop]] of picked.entries()) {
    run.collect = {
      ...run.collect,
      eligible: false,
      blockers: [
        ...(run.collect?.blockers ?? []),
        { code: "INCIDENT_OPEN", deliveryId: stop.id, message: "Parada em rota com ocorrência aberta" },
      ],
      incidentOpen: [{ deliveryId: stop.id, incidentIds: [items[index].id], cashCents: 0 }],
    };
  }
  return withIncidents(snapshot, items, at);
}

/** O instantaneo e o duble com estas ocorrencias. */
function withIncidents(snapshot, items, at) {
  snapshot.incidents = items.map(({ id, kind, severity, status, deliveryId, runId, createdAt, seenAt, version }) => ({
    id, kind, severity, status, deliveryId, runId, createdAt, seenAt, version,
  }));
  snapshot.stats = { ...snapshot.stats, openIncidents: items.length };
  const threads = Object.fromEntries(
    items.map((item) => [
      item.id,
      [
        { seq: 1, type: "REPORTED", actor: `courier:${item.courierId}`, body: item.note, data: null, createdAt: item.createdAt },
        { seq: 2, type: "NOTIFIED", actor: "system:incident-notify", body: null, data: null, createdAt: item.notifiedAt },
        ...(item.seenAt ? [{ seq: 3, type: "SEEN", actor: "evid-operator", body: null, data: null, createdAt: item.seenAt }] : []),
        ...(item.instruction
          ? [
              { seq: 4, type: "INSTRUCTION", actor: "evid-operator", body: item.instruction.text, data: null, createdAt: item.instruction.sentAt },
              { seq: 5, type: "INSTRUCTION_FETCHED", actor: `courier:${item.courierId}`, body: null, data: null, createdAt: item.instruction.fetchedAt },
            ]
          : []),
      ],
    ]),
  );
  return {
    items,
    threads,
    location: {
      name: snapshot.origin?.name ?? null,
      lat: snapshot.origin?.lat ?? null,
      lng: snapshot.origin?.lng ?? null,
      addressLabel: snapshot.origin?.addressLabel ?? null,
      deliveryConfig: snapshot.deliveryConfig ?? { zones: [], maxKm: 10 },
      mapboxToken: null,
    },
    at: at(0),
  };
}

/**
 * "MERCADORIA VOLTOU" NO RECOLHER (4.8): uma corrida que ja voltou fica com a
 * ultima parada presa por ocorrencia ("Cliente nao atende", em dinheiro): o
 * resumo traz o bloqueio INCIDENT_OPEN e a linha `incidentOpen` com o
 * dinheiro dela, que faz parte do esperado ate a loja dizer que a comida
 * voltou.
 */
function goodsScene(snapshot) {
  const now = Date.parse(snapshot.serverNow);
  const at = (minutes) => new Date(now + minutes * 60_000).toISOString();
  const run = snapshot.runs.find(
    (item) =>
      !item.legacy &&
      (item.phase === "RETURNING" || item.phase === "AT_STORE") &&
      item.stopIds.length >= 2 &&
      item.collect?.eligible,
  );
  if (!run) throw new Error("GOODS_SCENE_RUN_NOT_FOUND");
  const stop = snapshot.deliveries.find((delivery) => delivery.id === run.stopIds.at(-1));
  const cash = stop.totalCents;
  Object.assign(stop, {
    status: "DISPATCHED",
    deliveredAt: null,
    courierReportedDeliveredAt: null,
    settledAt: null,
    paymentStatus: "PENDING",
    paymentMethod: "CASH",
  });
  const courier = snapshot.couriers.find((item) => item.id === run.courierId);
  const item = {
    id: "evid-inc-voltou",
    kind: "CUSTOMER_ABSENT",
    status: "IN_REVIEW",
    severity: "WARNING",
    source: "COURIER",
    deliveryId: stop.id,
    deliveryCode: stop.code,
    runId: run.id,
    attemptNo: 1,
    courierId: run.courierId,
    courierName: courier?.name ?? null,
    reasonCode: null,
    note: "Ninguém em casa; voltei com o pedido",
    requestedAction: null,
    goodsCustody: null,
    routedTo: null,
    resolution: null,
    createdAt: at(-18),
    notifiedAt: at(-18),
    seenAt: at(-17),
    resolvedAt: null,
    instruction: null,
    version: 3,
  };
  run.collect = {
    ...run.collect,
    eligible: false,
    blockers: [{ code: "INCIDENT_OPEN", deliveryId: stop.id, message: "Parada em rota com ocorrência aberta" }],
    expectedCashCents: (run.collect.expectedCashCents ?? 0) + cash,
    cashSalesCents: (run.collect.cashSalesCents ?? 0) + cash,
    custodyCents: 0,
    incidentOpen: [{ deliveryId: stop.id, incidentIds: [item.id], cashCents: cash }],
  };
  return withIncidents(snapshot, [item], at);
}

/** Na rua: a pilula da doca e o cartao com o chip da ocorrencia no meio. */
async function showIncidentChips(page) {
  await clickSelector(page, '.rd-tabs .rd-tab[data-tone="dispatched"]');
  await waitCount(page, ".rd-panel .rd-dock-scroll .rd-run-card .rd-incident-chip", (n) => n > 0, 8_000);
  await evaluate(
    page,
    `document.querySelector(".rd-panel .rd-dock-scroll .rd-incident-chip")?.closest(".rd-run-card")?.scrollIntoView({ block: "center" }), true`,
  );
  await delay(600);
}

/** A pilula -> a lista -> a ocorrencia nao vista (a primeira da lista). */
async function openIncidentDetail(page) {
  await waitCount(page, ".rd-dock-incidents", (n) => n > 0, 8_000);
  await clickSelector(page, ".rd-dock-incidents");
  await waitCount(page, "#rd-inspector .rd-incident-row", (n) => n > 0, 10_000);
  await delay(300);
  await clickSelector(page, "#rd-inspector .rd-incident-row");
  await waitCount(page, "#rd-inspector .rd-incident-detail", (n) => n > 0, 10_000);
  // D5: a ciencia sai e o detalhe relido diz "Vista pela loja".
  await waitCount(page, '#rd-inspector .rd-incident-detail [data-fact="seen"]', (n) => n > 0, 5_000);
  await delay(900);
}

/**
 * "Corrigir o endereco" (4.6): o formulario sob demanda, preenchido SEM
 * enviar — endereco, bairro e o ponto 450 m ao norte, que acende o aviso de
 * "Rota a revisar". O setter nativo + `input`, como o React le.
 */
async function openDestinationForm(page) {
  await openIncidentDetail(page);
  await clickSelector(page, "#rd-inspector .rd-incident-destination > .rd-btn");
  await waitCount(page, "#rd-inspector .rd-destination", (n) => n > 0, 10_000);
  await evaluate(
    page,
    `(() => {
      const form = document.querySelector("#rd-inspector .rd-destination");
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
      const fill = (name, value) => {
        const input = form.querySelector('[name="' + name + '"]');
        setter.call(input, value);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      };
      const [lat, lng] = form.querySelector('[name="point"]').value.split(",").map(Number);
      fill("address", "Rua das Acácias, 102");
      fill("neighborhood", "Jardim Europa");
      fill("point", (Math.round((lat + 0.004) * 1e5) / 1e5) + ", " + lng);
      return true;
    })()`,
  );
  await delay(500);
  // O fim do formulario na tela: o ponto, o aviso de revisao, "frete e
  // repasse nao mudam" e os botoes (o endereco e a busca ficam acima).
  await evaluate(page, `document.querySelector("#rd-inspector .rd-destination .rd-incident-buttons")?.scrollIntoView({ block: "end" }), true`);
  await delay(700);
}

/** Recolher: a pergunta da mercadoria respondida ("Mercadoria voltou"). */
async function showGoodsReturned(page) {
  await clickSelector(page, '.rd-tabs .rd-tab[data-tone="collect"]');
  await waitCount(page, ".rd-panel .rd-dock-scroll .rd-collect-goods", (n) => n > 0, 8_000);
  await clickSelector(page, ".rd-panel .rd-dock-scroll .rd-collect-goods .rd-collect-goods-toggle");
  await delay(300);
  // A pergunta respondida e o botao com o esperado sem a parada, juntos.
  await evaluate(
    page,
    `document.querySelector(".rd-panel .rd-dock-scroll .rd-collect-goods")?.closest(".rd-run-card")?.querySelector(".rd-collect-cta")?.scrollIntoView({ block: "end" }), true`,
  );
  await delay(700);
}

const NOTEBOOK = { width: 1366, height: 768, mobile: false };
/*
 * O CELULAR: em pe (390 px) a operacao NAO abre, por decisao de produto
 * anterior (`ADMIN_MIN_WIDTH` = 768, o aviso "A operacao abre no tablet ou no
 * computador"; caso `celular-390`). Deitado (844x390, toque) ele passa do
 * limiar e a Central abre: e ai que as cenas das ocorrencias sao capturadas
 * no celular. O aviso em pe tem captura propria (`ocorrencias-celular-em-pe`).
 */
const PHONE_LANDSCAPE = { width: 844, height: 390, mobile: true };
/*
 * O ZOOM DE 200% (Entregas V3, V3-UX10): a janela de 1440x900 vira 720x450 px
 * CSS com fator 2; a de 1280x800, 640x400. Nao e aparelho movel: sem toque.
 */
const ZOOM_1440 = { width: 720, height: 450, mobile: false, scale: 2 };
const ZOOM_1280 = { width: 640, height: 400, mobile: false, scale: 2 };

/** Abre a folha inferior da doca (estreito) e espera a lista. */
async function openSheet(page) {
  await clickSelector(page, '.rd-page[data-dock="closed"] .rd-dock-handle');
  await waitCount(page, '.rd-page[data-dock="open"]', (n) => n > 0, 5_000);
  await delay(600);
}

/** Os quatro perfis de cada cena das ocorrencias: 1366 e celular, claro e escuro. */
function incidentCases({ id, title, scene, run, note }) {
  return [
    ["", "notebook 1366x768", NOTEBOOK, null],
    ["-escuro", "notebook 1366x768, tema escuro", NOTEBOOK, "dark"],
    ["-celular", "celular deitado 844x390", PHONE_LANDSCAPE, null],
    ["-celular-escuro", "celular deitado 844x390, tema escuro", PHONE_LANDSCAPE, "dark"],
  ].map(([suffix, profileTitle, viewport, theme]) => ({
    id: `${id}${suffix}`,
    title: `${title} — ${profileTitle}`,
    profile: "operacao",
    viewport,
    ...(theme ? { theme } : {}),
    reducedMotion: true,
    incidents: scene,
    note,
    // O `scrollIntoView` dos gestos tambem rola o DOCUMENTO quando a janela e
    // baixa (celular deitado, 390 px): a doca subia para baixo da barra do
    // topo. As rolagens internas (doca, inspetor) ficam; o documento volta ao
    // topo antes da captura.
    run: async (page) => {
      await run(page);
      await evaluate(page, "window.scrollTo(0, 0), true");
      await delay(300);
    },
  }));
}

const CASES = [
  {
    id: "saidas-desktop-claro",
    title: "Saidas (fila de despacho), desktop, tema claro",
    profile: "operacao",
    note: "Fila de Saidas com o motivo curto por pedido (U04), fichas dos entregadores e o mapa. Leaflet sem tiles (sem rede).",
    run: async () => {},
  },
  {
    id: "saidas-desktop-escuro",
    title: "Saidas, desktop, tema escuro",
    profile: "operacao",
    theme: "dark",
    note: "Mesma tela no tema escuro (tokens V2). Nao prova contraste medido; o gate de acessibilidade cobre os contratos deterministas.",
    run: async () => {},
  },
  {
    id: "na-rua-corridas",
    title: "Na rua: cartoes de corrida com a linha A -> B -> volta",
    profile: "operacao",
    note: "Cartoes por CORRIDA com as paradas na ordem da rua (2-3 paradas), fase e relogio do servidor.",
    run: async (page) => {
      await clickSelector(page, '.rd-tabs .rd-tab[data-tone="dispatched"]');
      await waitCount(page, ".rd-panel .rd-dock-scroll .rd-run-card", (n) => n > 0, 5_000);
      await delay(700);
    },
  },
  {
    id: "inspetor-corrida",
    title: "Inspetor da corrida aberto sobre o mapa",
    profile: "operacao",
    note: "Inspetor sobreposto ao mapa (M12), paradas com relato e posicao. O foco vai ao painel; Escape fecha e devolve o foco (P21 no bench).",
    run: async (page) => {
      await clickSelector(page, '.rd-tabs .rd-tab[data-tone="dispatched"]');
      await waitCount(page, ".rd-panel .rd-dock-scroll .rd-run-card", (n) => n > 0, 5_000);
      await delay(400);
      await clickSelector(page, ".rd-panel .rd-dock-scroll .rd-run-card .rd-run-more");
      await waitCount(page, "#rd-inspector", (n) => n > 0, 5_000);
      await delay(600);
    },
  },
  {
    id: "recolher-lista",
    title: "Recolher: corridas na loja esperando o balcao",
    profile: "operacao",
    note: "Aba Recolher com o resumo do que o motoboy deve (dinheiro esperado, eletronico, ja acertado) e o botao unico Recolher.",
    run: async (page) => {
      await clickSelector(page, '.rd-tabs .rd-tab[data-tone="collect"]');
      await waitCount(page, ".rd-panel .rd-dock-scroll .rd-run-card", (n) => n > 0, 5_000);
      await delay(700);
    },
  },
  {
    id: "recolher-sucesso",
    title: "Recolher concluido (servidor simulado: SETTLED)",
    profile: "operacao",
    mutations: true,
    note: "Depois do toque: 'Recolhido' no cartao e o recibo da sessao. O servidor e o duble (200 SETTLED); o instantaneo nao muda.",
    run: async (page) => collectOnce(page),
  },
  {
    id: "recolher-pendente",
    title: "Recolher com acerto pendente (caixa fechado)",
    profile: "operacao",
    mutations: true,
    collect: "pending",
    note: "200 com settlement PENDING e motivo CASH_REGISTER_CLOSED: a tela diz retorno registrado e acerto adiado — nunca 'recolhido'.",
    run: async (page) => collectOnce(page),
  },
  {
    id: "recolher-erro",
    title: "Recolher recusado: o resumo mudou (409)",
    profile: "operacao",
    mutations: true,
    collect: "conflict",
    note: "409 DELIVERY_RUN_SUMMARY_CHANGED: a tela explica que a base mudou e pede conferir de novo; nada e dado como recolhido.",
    run: async (page) => collectOnce(page),
  },
  {
    id: "planejador-rota",
    title: "Planejador de rota aberto (despachar)",
    profile: "operacao",
    mutations: true,
    note: "Do toque em 'Saiu' na linha: a doca da lugar ao planejador com a rota sintetica do duble e o confirmar habilitado.",
    run: async (page) => {
      await clickSelector(page, ".rd-panel .rd-dock-scroll .rd-row .rd-btn-act:not([aria-expanded])");
      await waitCount(page, ".rd-route-planner footer .is-primary:not([disabled])", (n) => n > 0, 5_000);
      await delay(600);
    },
  },
  {
    id: "sinapse-sair-agora",
    title: "Sinapse em ASSIST: cartao 'Sair agora'",
    profile: "operacao",
    sinapse: true,
    note: "Resposta ASSIST montada pelo duble a partir do instantaneo (2 pedidos da fila, motivo DEPART_NOW traduzido). Nao prova a conta do planejador — essa e das suites da API.",
    run: async (page) => {
      await waitCount(page, ".rd-sinapse-head", (n) => n > 0, 8_000);
      await delay(800);
    },
  },
  {
    id: "modo-leve-pico",
    title: "Modo leve fixado, perfil pico (250 entregas)",
    profile: "pico",
    quality: "lite",
    note: "rd-map-quality=lite: marcadores leves e o selo do modo. Mesmos comandos na doca (P28 no bench).",
    run: async () => {
      await delay(1_500);
    },
  },
  {
    id: "mapa-indisponivel",
    title: "Motor do mapa fora do ar (chunk do Leaflet bloqueado)",
    profile: "operacao",
    blockMap: true,
    note: "Network.setBlockedURLs no chunk do motor: a doca, a fila e os comandos continuam; o lugar do mapa diz que ele esta indisponivel e oferece 'Tentar carregar o mapa' (P40). Antes da correcao de 27/09 a Central inteira caia no 'modo seguro'. Nao prova falha do SDK do Mapbox real.",
    run: async (page) => {
      await waitCount(page, '[data-map-unavailable="true"] [role="alert"]', (n) => n > 0, 10_000);
      await delay(800);
    },
  },
  {
    id: "mapa-recuperado",
    title: "Mapa de volta: chunk desbloqueado + 'Tentar carregar o mapa'",
    profile: "operacao",
    blockMap: true,
    note: "Mesmo bloqueio do caso anterior; o bloqueio sai e o operador toca 'Tentar carregar o mapa'. No Chromium a falha do import() fica guardada por endereco e a tentativa falha de novo: o aviso passa a 'Recarregar a tela' e, tocado, o mapa volta. A captura e o estado DEPOIS da recarga.",
    run: async (page) => {
      await waitCount(page, '[data-map-unavailable="true"] [role="alert"]', (n) => n > 0, 10_000);
      await page.send("Network.setBlockedURLs", { urls: [] });
      await clickSelector(page, '[data-map-unavailable="true"] .rd-map-retry');
      await delay(1_500);
      const still = await evaluate(page, `Boolean(document.querySelector('[data-map-unavailable="true"]'))`);
      if (still) {
        await clickSelector(page, '[data-map-unavailable="true"] .rd-map-retry');
        await delay(1_000);
        await waitForDocument(page);
      }
      await waitCount(page, ".leaflet-container", (n) => n > 0, 20_000);
      await delay(1_500);
    },
  },
  {
    id: "notebook-1366",
    title: "Notebook 1366x768",
    profile: "operacao",
    viewport: { width: 1366, height: 768, mobile: false },
    note: "Largura de notebook: doca, mapa e ilha de busca sem sobreposicao.",
    run: async () => {},
  },
  {
    id: "tablet-820",
    title: "Tablet 820x1180 (retrato)",
    profile: "operacao",
    viewport: { width: 820, height: 1180, mobile: true },
    note: "Tablet em retrato.",
    run: async () => {},
  },
  {
    id: "zoom-200",
    title: "Zoom de 200% (1440x900 com fator 2)",
    profile: "operacao",
    viewport: ZOOM_1440,
    note: "Mesma janela de 1440x900 com zoom de 200% (720x450 px CSS, fator 2). Ate o incremento 7 o painel caia no aviso de largura minima (768 px, global) com o titulo sobre a marca (achado de U17/F02). Desde o 7 a Central tem piso proprio de 600 px (`ZOOMED_MIN_WIDTH`): abre com a doca em folha inferior fechada, as tres etapas contadas.",
    run: async () => {},
  },
  {
    id: "celular-390",
    title: "Celular 390x844: folha inferior",
    profile: "operacao",
    viewport: { width: 390, height: 844, mobile: true },
    gate: true,
    note: "No celular a operacao nao abre por decisao de produto anterior (largura minima do painel; o celular usa o modo garcom e o portal do entregador): a captura mostra o aviso que o operador ve.",
    run: async () => {},
  },
  // A DOCA REORGANIZADA (27/09/2026): o historico no cabecalho e a equipe em
  // grade. Casos no FIM da lista para nao renumerar as capturas anteriores.
  {
    id: "entregues-historico",
    title: "Entregues: o livro do dia, aberto pela pilula do cabecalho",
    profile: "operacao",
    note: "A pilula 'Entregues' no cabecalho alterna o historico do dia; as tres etapas ficam sem pressionar e a faixa diz 'N entregues hoje'. Tocar de novo volta para Saidas (coberto pelos testes de comportamento).",
    run: async (page) => {
      await clickSelector(page, '.rd-dock-header .rd-tab[data-tone="delivered"]');
      await waitCount(page, '.rd-panel [data-band="delivered"]', (n) => n > 0, 5_000);
      await delay(700);
    },
  },
  {
    id: "equipe-aberta",
    title: "Entregadores abertos: barra de acoes e grade de fichas",
    profile: "operacao",
    note: "Resumo e Cadastrar na barra da equipe (antes eram fichas tracejadas no fim da lista); as pessoas em grade de duas colunas, com anel de estado, nome e noticia.",
    run: async (page) => {
      await clickSelector(page, ".rd-team > summary");
      await waitCount(page, ".rd-team[open] .rd-fiches .rd-courier", (n) => n > 0, 5_000);
      await delay(700);
    },
  },
  {
    id: "equipe-aberta-escuro",
    title: "Entregadores abertos, tema escuro",
    profile: "operacao",
    theme: "dark",
    note: "Mesma secao no tema escuro (tokens V2).",
    run: async (page) => {
      await clickSelector(page, ".rd-team > summary");
      await waitCount(page, ".rd-team[open] .rd-fiches .rd-courier", (n) => n > 0, 5_000);
      await delay(700);
    },
  },
  {
    id: "fila-vazia-escuro",
    title: "Fila vazia, tema escuro, equipe aberta (o estado das fotos do dono em producao)",
    profile: "vazio",
    theme: "dark",
    emptyQueue: true,
    note: "Sem entrega nenhuma: sem 'R$ 0,00', sem ordenar o nada, sem pilula de contagem; a pilula 'Entregues' fica no cabecalho e a equipe abre com a barra de acoes e a grade. O perfil sintetico tem 3 entregadores e nenhuma entrega no dia (a foto do dono tinha 1 e 2 entregues).",
    run: async (page) => {
      await clickSelector(page, ".rd-team > summary");
      await waitCount(page, ".rd-team[open] .rd-fiches .rd-courier", (n) => n > 0, 5_000);
      await delay(700);
    },
  },
  // A RECUSA DO DESPACHO PELA CORRIDA ANTERIOR (Entregas V3, 5.6). No fim da
  // lista pelo mesmo motivo dos casos acima.
  {
    id: "despacho-confirmar-presenca",
    title: "Despacho recusado: o entregador ainda esta VOLTANDO (409), confirmar presenca no planejador",
    profile: "operacao",
    mutations: true,
    refusal: "presence",
    note: "O duble recusa com 409 DELIVERY_COURIER_PRESENCE_REQUIRED o despacho do entregador da primeira linha (e so dele). A pergunta toma o lugar do rodape do planejador, sem modal sobre o mapa: '<Nome> ja voltou para a loja?', a frase de que nenhum dinheiro e recebido (o acerto segue no Recolher), 'Agora nao' e 'Confirmar presenca e despachar'. O reenvio com courierPresent e coberto pelos testes de comportamento; aqui e so a tela.",
    run: async (page) => refusedDispatch(page),
  },
  {
    id: "despacho-confirmar-presenca-escuro",
    title: "Despacho recusado (entregador voltando), tema escuro",
    profile: "operacao",
    theme: "dark",
    mutations: true,
    refusal: "presence",
    note: "Mesma pergunta no tema escuro (tokens V2).",
    run: async (page) => refusedDispatch(page),
  },
  {
    id: "despacho-confirmar-presenca-notebook",
    title: "Despacho recusado (entregador voltando), notebook 1366x768",
    profile: "operacao",
    viewport: { width: 1366, height: 768, mobile: false },
    mutations: true,
    refusal: "presence",
    note: "A janela mais baixa de uso real: a pergunta ocupa mais altura que o rodape de sempre e o corpo do planejador cede (rola), sem cortar a pergunta nem os botoes.",
    run: async (page) => refusedDispatch(page),
  },
  {
    id: "despacho-corrida-ativa",
    title: "Despacho recusado: o entregador ainda esta NA RUA (409), sem atalho",
    profile: "operacao",
    mutations: true,
    refusal: "run-active",
    note: "409 DELIVERY_COURIER_RUN_ACTIVE com duas paradas abertas: a recusa diz o nome e o numero de paradas, em tom de atencao, e so oferece 'Entendi' — nenhum botao de confirmar.",
    run: async (page) => refusedDispatch(page),
  },
  // O RECIBO DA CORRIDA (Entregas V3 6.3): o historico substitui "Recolhidas
  // nesta sessao" e o recibo canonico abre no inspetor. Casos no FIM.
  {
    id: "historico-corridas",
    title: "Historico de corridas no inspetor (aba Recolher), tema claro",
    profile: "operacao",
    receipts: true,
    note: "Botao 'Historico de corridas' ao lado do fio de Recolher: filtros (Pendentes com o selo do servidor, entregador, busca, periodo) e uma linha por corrida com estado do acerto e os numeros da revisao cabeca. O historico vem do duble (forma de `GET /delivery/runs`); nada e lido antes do toque.",
    run: openRunHistory,
  },
  {
    id: "historico-corridas-escuro",
    title: "Historico de corridas, tema escuro",
    profile: "operacao",
    theme: "dark",
    receipts: true,
    note: "Mesmo estado no tema escuro (tokens V2).",
    run: openRunHistory,
  },
  {
    id: "recibo-pendente",
    title: "Recibo de corrida recolhida com acerto pendente (caixa fechado), topo",
    profile: "operacao",
    receipts: true,
    note: "O topo do recibo canonico: codigo do recibo e da corrida, estado 'Recolhida · acerto pendente (caixa fechado)' (FIN05: nunca 'acertada'), revisao 1 de 1, 'Recebido por' com o NOME do operador, os quatro horarios (volta, balcao, acerto pendente, fechamento em aberto) e a especie com o fundo como 'custodia, fora do caixa'.",
    run: openPendingReceipt,
  },
  {
    id: "recibo-revisado",
    title: "Recibo com revisoes: R1 pendente (caixa fechado) e R2 acerto que manteve a contagem",
    profile: "operacao",
    receipts: true,
    note: "Recibo canonico (6.2) aberto pelo historico, rolado ate a linha do tempo: R1 como foi gravado (acerto pendente, contado R$ 113,50, diferenca -R$ 10,00, motivo), R2 'mantido da contagem R1' e as paradas acertadas; a remuneracao vem num bloco separado, 'calculada · nao descontada do dinheiro da loja'. Revisoes montadas pelo duble — a correcao de contagem (R3) e do 6.5.",
    run: openRevisedReceipt,
  },
  {
    id: "recibo-revisado-escuro",
    title: "Recibo com revisoes, tema escuro",
    profile: "operacao",
    theme: "dark",
    receipts: true,
    note: "Mesmo estado no tema escuro.",
    run: openRevisedReceipt,
  },
  // AS CORRIDAS NO CAIXA (Entregas V3 6.4): a rota /app/cash com o duble do
  // gate de navegador (caixa fechado) e a lista do caixa pelo duble daqui.
  {
    id: "caixa-corridas-pendentes",
    title: "Caixa: corridas com acerto pendente em 'O que precisa de voce'",
    profile: "operacao",
    route: "/app/cash",
    ready: ".cash-center",
    receipts: true,
    note: "Painel das corridas recolhidas que esperam o caixa (forma de `GET /delivery/finance/runs?state=PENDING`): entregador, codigo, estado com o motivo, esperado/contado/diferenca e 'Ver recibo'; o link 'Acertar na Central de Entregas (aba Recolher)' aparece porque o usuario do duble tem as permissoes da Central. Sem pendente o painel nao aparece (testes de tela).",
    run: openCashPanel,
  },
  {
    id: "caixa-corridas-pendentes-escuro",
    title: "Caixa: corridas pendentes, tema escuro",
    profile: "operacao",
    theme: "dark",
    route: "/app/cash",
    ready: ".cash-center",
    receipts: true,
    note: "Mesmo estado no tema escuro.",
    run: openCashPanel,
  },
  {
    id: "caixa-recibo-gaveta",
    title: "Caixa: 'Ver recibo' abre a gaveta com o MESMO recibo da doca",
    profile: "operacao",
    route: "/app/cash",
    ready: ".cash-center",
    receipts: true,
    note: "Gaveta modal a direita com o `RunReceiptView` pela rota do caixa (`/delivery/finance/runs/:id/receipt`); o texto e o mesmo da doca para a mesma resposta (teste de tela V3-FIN02 6.4).",
    run: openCashDrawer,
  },
  {
    id: "caixa-recibo-gaveta-escuro",
    title: "Caixa: gaveta do recibo, tema escuro",
    profile: "operacao",
    theme: "dark",
    route: "/app/cash",
    ready: ".cash-center",
    receipts: true,
    note: "Mesmo estado no tema escuro.",
    run: openCashDrawer,
  },
  // CORRIGIR CONTAGEM (Entregas V3 6.5): o formulario inline no fim do
  // recibo, para quem tem delivery.deliver + cash_register.adjust (o dono do
  // duble tem as duas). Casos no FIM, para nao renumerar os anteriores.
  {
    id: "recibo-corrigir-contagem",
    title: "Recibo: 'Corrigir contagem' aberto e preenchido, antes do envio",
    profile: "operacao",
    receipts: true,
    note: "Formulario inline no fim do recibo (nenhum modal): o esperado e o contado atual vindos do servidor, o valor corrigido, o motivo obrigatorio e a frase de que a diferenca e calculada pelo sistema. Nao envia: o POST (If-Match + chave do gesto), o duplo toque, a incerteza e o 'Conferir envio' estao nos testes de tela (V3-FIN03 6.5).",
    run: openCountCorrection,
  },
  {
    id: "recibo-corrigir-contagem-escuro",
    title: "Recibo: 'Corrigir contagem', tema escuro",
    profile: "operacao",
    theme: "dark",
    receipts: true,
    note: "Mesmo estado no tema escuro.",
    run: openCountCorrection,
  },
  // O REPLANEJAMENTO (Entregas V3 5.8: as capturas adiadas do 5.6). No fim
  // da lista; movimento reduzido para capturar o estado em repouso (V2-M16).
  {
    id: "corrida-revisar",
    title: "Na rua: 'Rota a revisar' e 'Revisar a corrida' (parada cancelada na rua)",
    profile: "operacao",
    reducedMotion: true,
    replan: (snapshot) => replanScene(snapshot, "cancelled"),
    note: "Corrida persistida: A entregue, B cancelada pela loja na rua, C e D pela frente. O servidor acusou (`progress.needsReview`, `STOP_REMOVED`): o chip diz o motivo e o botao so aparece para quem despacha. Instantaneo reescrito pelo caso (`replanScene`).",
    run: showReplanCard,
  },
  {
    id: "replan-previa",
    title: "Previa do replanejamento no inspetor",
    profile: "operacao",
    reducedMotion: true,
    replan: (snapshot) => replanScene(snapshot, "cancelled"),
    note: "De onde a rota parte (a entrega de A, posicao incerta), as proximas paradas com a chegada, a cancelada com 'nao va ate la. Traga o pedido de volta.', a volta, 'Preco e repasse nao mudam.' e o aviso de que o Maps/Waze do motoboy nao muda sozinho. A previa vem do duble na forma do servidor (5.5).",
    run: openReplanPreview,
  },
  {
    id: "replan-conflito",
    title: "Publicar recusado: a corrida mudou depois da previa (409 STALE)",
    profile: "operacao",
    reducedMotion: true,
    replan: (snapshot) => replanScene(snapshot, "conflict"),
    note: "O duble responde 409 DELIVERY_RUN_REPLAN_STALE com a frase do servidor ('<C> foi entregue.'): o painel mostra o que mudou, pede OUTRA previa e espera outro toque — nada e publicado sozinho. O If-Match enviado aparece nos fatos.",
    run: async (page) => {
      await openReplanPreview(page);
      await clickSelector(page, ".rd-replan .rd-replan-actions .is-primary:not([disabled])");
      await waitCount(page, '.rd-replan .rd-replan-notice[data-notice="stale"]', (n) => n > 0, 8_000);
      await delay(600);
    },
  },
  {
    id: "replan-sem-roteador",
    title: "Previa sem roteador: a ordem vale, sem horarios inventados",
    profile: "operacao",
    reducedMotion: true,
    replan: (snapshot) => replanScene(snapshot, "no-router"),
    note: "`routerAvailable: false` e `ROUTER_UNAVAILABLE`: a previa aplica a ordem e diz a limitacao; sem chegada nem volta calculadas.",
    run: openReplanPreview,
  },
  {
    id: "volta-fora-de-ordem",
    title: "B relatada antes de A: 'Rota a revisar' pela ordem da rua",
    profile: "operacao",
    reducedMotion: true,
    replan: (snapshot) => replanScene(snapshot, "order"),
    note: "V3-RUN05 na central: a proxima continua A (ordem do plano), e o servidor acusa `ORDER_DIFFERS`. A previa parte do ultimo fato (B).",
    run: openReplanPreview,
  },
  {
    id: "corrida-toda-cancelada",
    title: "Todas as paradas restantes canceladas: so a volta",
    profile: "operacao",
    reducedMotion: true,
    replan: (snapshot) => replanScene(snapshot, "all-cancelled"),
    note: "V3-RUN07 na central: A entregue, B, C e D canceladas na rua. A previa nao mantem parada nenhuma, lista as tres com a sacola voltando e a volta a loja a partir de A — sem afirmar visita as canceladas.",
    run: openReplanPreview,
  },
  {
    id: "corrida-publicada",
    title: "Depois de publicar: 'Rota publicada · recebida no celular · ciencia pendente'",
    profile: "operacao",
    reducedMotion: true,
    replan: (snapshot) => replanScene(snapshot, "published"),
    note: "Revisao 2 publicada, o portal carimbou o recebido (5.7) e a ciencia ainda nao veio: a linha do plano diz os tres fatos, com destaque na ciencia pendente (sacola a bordo). O titulo lembra que o Maps/Waze do motoboy nao e atualizado sozinho.",
    run: showReplanCard,
  },
  // AS OCORRENCIAS NA CENTRAL (Entregas V3 4.8 e 4.6): cada cena em 1366 e
  // no celular, claro e escuro; movimento reduzido (estado em repouso).
  ...incidentCases({
    id: "ocorrencias-doca",
    title: "Na rua: a pilula de ocorrencias na doca e os chips no cartao da corrida",
    scene: incidentScene,
    run: showIncidentChips,
    note: "A pilula e os chips vem do instantaneo (`incidents`, `stats.openIncidents`), sem baixar nada na montagem: a parada, o tipo, a idade e 'nao vista'. A corrida com ocorrencia nao vista sobe na doca. Nao prova o aviso do socket (testes de tela).",
  }),
  ...incidentCases({
    id: "ocorrencia-detalhe",
    title: "A ocorrencia aberta no inspetor (pilula -> lista -> detalhe), ja com a ciencia",
    scene: incidentScene,
    run: openIncidentDetail,
    note: "D5: a ciencia sai do detalhe numa aba visivel (o duble muda o detalhe depois do POST); a nota do entregador, o que a loja ja fez, a instrucao, as acoes que o tipo aceita e a linha do tempo. Estorno e estoque nao aparecem como acao.",
  }),
  ...incidentCases({
    id: "destino-corrigir",
    title: "'Corrigir o endereco' (4.6): o formulario sob demanda, preenchido sem enviar",
    scene: incidentScene,
    run: openDestinationForm,
    note: "O endereco de hoje, a busca (quem tem `delivery.create`), o minimapa em croqui (sem token Mapbox no duble), o ponto escrito, o aviso de que o ponto andou mais de 50 m e a corrida vai pedir 'Rota a revisar', e 'O frete e o repasse nao mudam.'. Nao envia: o POST (If-Match da entrega e chave do gesto) esta nos testes de tela e na integracao V3-INC02.",
  }),
  ...incidentCases({
    id: "recolher-mercadoria-voltou",
    title: "Recolher: a parada presa por ocorrencia com 'Mercadoria voltou' marcado",
    scene: goodsScene,
    run: showGoodsReturned,
    note: "O resumo traz INCIDENT_OPEN e `incidentOpen[].cashCents`: marcada a volta, o botao tira o dinheiro da parada do esperado (o mesmo numero que o servidor confere, 6.0 D-A). Nao envia o Recolher.",
  }),
  ...[
    ["", null],
    ["-escuro", "dark"],
  ].map(([suffix, theme]) => ({
    id: `ocorrencias-celular-em-pe${suffix}`,
    title: `Celular em pe 390x844 com ocorrencias ativas${theme ? ", tema escuro" : ""}`,
    profile: "operacao",
    viewport: { width: 390, height: 844, mobile: true },
    ...(theme ? { theme } : {}),
    gate: true,
    incidents: incidentScene,
    note: "Em pe, abaixo de 768 px, a Central nao abre (decisao de produto anterior; o celular usa o modo garcom e o portal do entregador): a captura mostra o aviso. As cenas das ocorrencias no celular sao as do aparelho deitado.",
    run: async () => {},
  })),
  // "DESPACHAR ESTA CORRIDA" (Entregas V3 8.7). No fim da lista, para nao
  // renumerar as anteriores. A sugestao e a do caso `sinapse-sair-agora`, com
  // `applicable` do servidor; o duble responde a aplicacao pelo caso.
  {
    id: "sinapse-despachar-cartao",
    title: "Sinapse: cartao com 'Despachar esta corrida' (saida aplicavel)",
    profile: "operacao",
    sinapse: true,
    sinapseApply: { status: 200, legSources: ["mapbox", "straight"] },
    reducedMotion: true,
    note: "Com `applicable: true` o cartao oferece 'Despachar esta corrida' e 'Agora nao'; nada foi enviado. O chunk da confirmacao ainda nao foi buscado.",
    run: async (page) => {
      await waitCount(page, ".rd-sinapse-actions .rd-btn-primary", (n) => n > 0, 8_000);
      await delay(600);
    },
  },
  {
    id: "sinapse-despachar-confirmar",
    title: "Sinapse: a confirmacao aberta no toque (entregador, ordem aprovada, carga, fundo)",
    profile: "operacao",
    sinapse: true,
    sinapseApply: { status: 200, legSources: ["mapbox", "straight"] },
    reducedMotion: true,
    note: "O painel chega por import() no toque, dentro do cartao, sem cobrir o mapa: o entregador, as paradas na ordem aprovada, 'Sai tudo ou nada' e o fundo de troco opcional. Nada foi enviado ainda.",
    run: openSinapseDispatch,
  },
  {
    id: "sinapse-despachar-feito",
    title: "Sinapse: corrida despachada — a fonte de cada perna",
    profile: "operacao",
    sinapse: true,
    sinapseApply: { status: 200, legSources: ["mapbox", "straight"] },
    reducedMotion: true,
    note: "Um envio com a chave do gesto; a resposta (duble) diz a fonte de cada perna: rua para a primeira, linha reta (estimativa) para a segunda. O instantaneo do duble nao muda depois do comando.",
    run: async (page) => {
      await openSinapseDispatch(page);
      await clickSelector(page, ".rd-sinapse-dispatch .rd-btn-primary");
      await waitCount(page, '.rd-sinapse-dispatch[data-phase="done"]', (n) => n > 0, 8_000);
      await delay(600);
    },
  },
  {
    id: "sinapse-despachar-recusa",
    title: "Sinapse: recusa sob a trava — cada parada nomeada, nada despachado",
    profile: "operacao",
    sinapse: true,
    sinapseApply: sinapseApplyConflict,
    reducedMotion: true,
    note: "409 SINAPSE_APPLY_CONFLICT do duble (a forma do servidor): a primeira parada deixou de estar pronta e o entregador ganhou outra parada atribuida. 'Nada foi despachado', uma linha por conflito e 'Ver a sugestao nova'; nunca a queda para atribuir parada a parada.",
    run: async (page) => {
      await openSinapseDispatch(page);
      await clickSelector(page, ".rd-sinapse-dispatch .rd-btn-primary");
      await waitCount(page, ".rd-sinapse-dispatch-refusal", (n) => n > 0, 8_000);
      await delay(600);
    },
  },
  {
    id: "sinapse-despachar-confirmar-escuro",
    title: "Sinapse: a confirmacao, tema escuro",
    profile: "operacao",
    theme: "dark",
    sinapse: true,
    sinapseApply: { status: 200, legSources: ["mapbox", "straight"] },
    reducedMotion: true,
    note: "Mesmo estado no tema escuro.",
    run: openSinapseDispatch,
  },
  // OS RESULTADOS DA SINAPSE (Entregas V3 8.8), nas Configuracoes. A secao
  // chega no toque em "Ver os resultados"; o resumo vem do duble.
  {
    id: "sinapse-resultados",
    title: "Configuracoes > Sinapse Chegada: a secao Resultados aberta no toque",
    profile: "operacao",
    route: "/app/settings",
    ready: ".set-page .set-nav",
    sinapseResults: true,
    reducedMotion: true,
    note: "Resumo do duble na forma do servidor (so agregados): o que foi feito com a sugestao, o erro da previsao em minutos com sinal por base e por fonte da matriz, a faixa P80 como 'N de M' e as paradas, com a entrega pela hora do 'Entreguei'. Nenhum percentual, nenhuma economia. Os numeros sao do duble; a conta e das suites da API.",
    run: openSinapseResults,
  },
  {
    id: "sinapse-resultados-escuro",
    title: "Configuracoes > Sinapse Chegada: Resultados, tema escuro",
    profile: "operacao",
    theme: "dark",
    route: "/app/settings",
    ready: ".set-page .set-nav",
    sinapseResults: true,
    reducedMotion: true,
    note: "Mesmo estado no tema escuro.",
    run: openSinapseResults,
  },
  /*
   * O ZOOM DE 200% (Entregas V3, incremento 7, V3-UX10): a Central com o piso
   * proprio de 600 px, a folha inferior aberta nas tres etapas, o inspetor, o
   * tema escuro, a janela de 1280 e, para provar que as outras rotas nao
   * pioraram, o aviso de Pedidos na mesma janela. No FIM para nao renumerar.
   */
  {
    id: "zoom-200-folha-aberta",
    title: "Zoom de 200% (720x450): a folha da doca aberta em Saidas",
    profile: "operacao",
    viewport: ZOOM_1440,
    reducedMotion: true,
    note: "A alca abre a folha: o titulo com Entregues, as tres etapas, a fila rolavel e a equipe. Nenhum controle textual encoberto (medido).",
    run: openSheet,
  },
  {
    id: "zoom-200-na-rua",
    title: "Zoom de 200% (720x450): Na rua, com a folha aberta",
    profile: "operacao",
    viewport: ZOOM_1440,
    reducedMotion: true,
    note: "A etapa Na rua na folha aberta: o cartao da corrida com a linha das paradas.",
    run: async (page) => {
      await openSheet(page);
      await clickSelector(page, '.rd-tabs .rd-tab[data-tone="dispatched"]');
      await waitCount(page, ".rd-panel .rd-dock-scroll .rd-run-card", (n) => n > 0, 5_000);
      await delay(700);
    },
  },
  {
    id: "zoom-200-inspetor",
    title: "Zoom de 200% (720x450): o inspetor da corrida",
    profile: "operacao",
    viewport: ZOOM_1440,
    reducedMotion: true,
    note: "'Mais' no cartao da corrida abre o inspetor; o foco vai ao painel e o fechar fica a vista.",
    run: async (page) => {
      await openSheet(page);
      await clickSelector(page, '.rd-tabs .rd-tab[data-tone="dispatched"]');
      await waitCount(page, ".rd-panel .rd-dock-scroll .rd-run-card", (n) => n > 0, 5_000);
      await clickSelector(page, ".rd-panel .rd-dock-scroll .rd-run-card .rd-run-more");
      await waitCount(page, "#rd-inspector", (n) => n > 0, 5_000);
      await delay(700);
    },
  },
  {
    id: "zoom-200-escuro",
    title: "Zoom de 200% (720x450), tema escuro, folha aberta",
    profile: "operacao",
    viewport: ZOOM_1440,
    theme: "dark",
    reducedMotion: true,
    note: "A mesma folha aberta no tema escuro.",
    run: openSheet,
  },
  {
    id: "zoom-200-1280",
    title: "Zoom de 200% numa janela de 1280x800 (640x400 px CSS)",
    profile: "operacao",
    viewport: ZOOM_1280,
    reducedMotion: true,
    note: "A janela de notebook mais estreita que o piso de 600 px cobre com 200%: a folha aberta.",
    run: openSheet,
  },
  {
    id: "zoom-200-pedidos",
    title: "Zoom de 200% (720x450) em Pedidos: as outras rotas continuam no aviso, agora sem sobreposicao",
    profile: "operacao",
    viewport: ZOOM_1440,
    route: "/app/orders",
    ready: ".ros-screen-gate",
    reducedMotion: true,
    note: "O piso de 600 px e so da Central: Pedidos, em 720 px, continua no aviso de largura minima (768). A grade do aviso deixou de espremer o palco: a marca, o titulo e o diagnostico nao se sobrepoem (medido) e a rolagem e so vertical.",
    run: async () => {},
  },
  {
    id: "celular-deitado",
    title: "Celular deitado 844x390 (toque)",
    profile: "operacao",
    viewport: PHONE_LANDSCAPE,
    reducedMotion: true,
    note: "Deitado o celular passa do limiar de 768: a doca lateral estreita e o mapa.",
    run: async (page) => {
      await evaluate(page, "window.scrollTo(0, 0), true");
      await delay(300);
    },
  },
  /*
   * O EFEITO COLATERAL DO PISO DE 600 PX: o celular deitado estreito (740x360,
   * Android comum) passou a abrir a Central, que antes caia no aviso. A mesma
   * folha da janela do zoom, com a pagina mais baixa.
   */
  {
    id: "celular-deitado-estreito",
    title: "Celular deitado estreito 740x360 (toque): a folha aberta",
    profile: "operacao",
    viewport: { width: 740, height: 360, mobile: true },
    reducedMotion: true,
    note: "Entre 600 e 767 px so a Central abre (piso da janela do zoom). A folha aberta cobre a pagina, a fila tem piso de 12rem e a folha rola; nenhum controle textual encoberto (medido).",
    run: openSheet,
  },
  /*
   * A NAVEGACAO DE DENTRO DO PAINEL: com zoom de 200%, o toque em "Pedidos" na
   * barra de baixo da Central troca de secao por `history.pushState`. A trava
   * tem de valer tambem ai, e nao so na carga da URL.
   */
  {
    id: "zoom-200-navegar-pedidos",
    title: "Zoom de 200% (720x450): da Central, o toque em Pedidos na barra de baixo",
    profile: "operacao",
    viewport: ZOOM_1440,
    reducedMotion: true,
    note: "A secao muda dentro do painel (pushState). Pedidos exige 768 px: o aviso de largura minima tem de aparecer, como na carga direta de /app/orders (caso 67).",
    run: async (page) => {
      await clickSelector(page, '.ros-bottom-bar a[href="/app/orders"]');
      await delay(1_500);
    },
  },
];

/**
 * O DESPACHO RECUSADO PELA CORRIDA ANTERIOR (Entregas V3, 5.6): o entregador
 * escolhido e o da primeira linha com "Despachar" na doca; o duble recusa o
 * despacho dele (e so dele). Abre o planejador, espera a rota, toca
 * "Confirmar saida" e espera a recusa tomar o lugar do rodape.
 */
async function refusedDispatch(page) {
  const trigger = ".rd-panel .rd-dock-scroll .rd-row .rd-btn-act:not([aria-expanded])";
  const courierId = await evaluate(
    page,
    `(() => {
      const button = document.querySelector(${JSON.stringify(trigger)});
      const id = button?.closest("[data-delivery-id]")?.dataset.deliveryId ?? null;
      const courierId = id ? globalThis.__evidRefusal.courierOf[id] ?? null : null;
      globalThis.__evidRefusal.courierId = courierId;
      return courierId;
    })()`,
  );
  if (!courierId) throw new Error("REFUSAL_COURIER_NOT_FOUND");
  await clickSelector(page, trigger);
  await waitCount(page, ".rd-route-planner footer .is-primary:not([disabled])", (n) => n > 0, 5_000);
  await delay(300);
  await clickSelector(page, ".rd-route-planner footer .is-primary:not([disabled])");
  await waitCount(page, ".rd-route-planner footer.rd-presence", (n) => n > 0, 5_000);
  await delay(700);
}

/**
 * A RECUSA SOB A TRAVA DO DUBLE (8.7), na forma do servidor: a primeira parada
 * sugerida deixou de estar pronta e o entregador ganhou outra parada
 * atribuida (a primeira do instantaneo que nao esta na sugestao).
 */
function sinapseApplyConflict(snapshot) {
  const suggested = assistPayload(snapshot).suggestion.stopIds;
  const outside = snapshot.deliveries.find((delivery) => !suggested.includes(delivery.id));
  return {
    status: 409,
    body: {
      statusCode: 409,
      code: "SINAPSE_APPLY_CONFLICT",
      message: "A corrida mudou desde a sugestao; nada foi despachado.",
      conflicts: [
        { code: "ORDER_NOT_READY", stopId: suggested[0] },
        { code: "COMPOSITION_CHANGED", current: { extraStopIds: outside ? [outside.id] : [] } },
      ],
    },
  };
}

/**
 * "DESPACHAR ESTA CORRIDA" (8.7): espera o cartao aplicavel, toca o botao e
 * espera a confirmacao (o chunk chega so agora).
 */
async function openSinapseDispatch(page) {
  await waitCount(page, ".rd-sinapse-actions .rd-btn-primary", (n) => n > 0, 8_000);
  await delay(300);
  await clickSelector(page, ".rd-sinapse-actions .rd-btn-primary");
  await waitCount(page, ".rd-sinapse-dispatch", (n) => n > 0, 8_000);
  await delay(600);
}

/** O retrato de Configuracoes da Sinapse do duble (8.8): modo ASSIST. */
function sinapseResultsPayload() {
  const rules = {
    waitAtStoreForReadyMaxSec: 900,
    serviceSec: 180,
    pickupSlackSec: 120,
    returnToStore: true,
    stationParallelism: 2,
    prepFallbackMinutes: 15,
    estimateSpeedKmh: 25,
    defaultCapacityUnits: 6,
    defaultMaxStops: 4,
    qualityLimitPolicy: "WARN",
    loadCompatibilityPolicy: "WARN",
    matrixProvider: "OFF",
    matrixDailyElementBudget: 0,
  };
  const band = (n, p50Sec, p90Sec) => ({ n, p50Sec, p90Sec });
  return {
    config: {
      revision: 4,
      source: "BRANCH",
      mode: { effective: "ASSIST", limitedBy: null, env: "ASSIST", tenantAssist: true, branch: "ASSIST", ceiling: "ASSIST", ceilingLimitedBy: null },
      rules,
      defaults: rules,
      matrix: null,
      updatedAt: null,
    },
    quality: { packaging: [], rules: [], targets: { categories: [], products: [], truncated: false } },
    summary: {
      truncated: false,
      decisions: 42,
      final: 38,
      open: 4,
      followed: { APPLIED: 17, MANUAL_SAME: 6, MANUAL_DIFFERENT: 9, NOT_DISPATCHED: 8, UNKNOWN: 2 },
      readyErrorByBasis: { observed: band(31, 0, 60), forecast: band(24, 120, 480), unknown: band(0, null, null) },
      arriveErrorByMatrixSource: { estimate: band(40, 180, 540), provider: band(12, 60, 240) },
      departError: band(29, 60, 300),
      p80: { covered: 19, total: 24, rate: 0.792 },
      stops: { total: 96, deliveredWithPhysicalTime: 71, physicalTimeUnknown: 6, cancelled: 4, notDispatched: 15 },
    },
  };
}

/**
 * OS RESULTADOS DA SINAPSE (8.8): abre a aba da Sinapse nas Configuracoes,
 * rola ate Resultados, toca "Ver os resultados" e espera a secao.
 */
async function openSinapseResults(page) {
  await evaluate(
    page,
    `(() => {
      const tab = [...document.querySelectorAll(".set-nav button")].find((button) => button.textContent.includes("Sinapse"));
      if (!tab) throw new Error("SINAPSE_TAB_NOT_FOUND");
      tab.click();
      return true;
    })()`,
  );
  await waitCount(page, "#sinapse-outcomes-title", (n) => n > 0, 15_000);
  await evaluate(
    page,
    `(() => {
      const title = document.querySelector("#sinapse-outcomes-title");
      const button = title.parentElement.querySelector("button");
      button.click();
      return true;
    })()`,
  );
  await waitCount(page, '.sinapse-outcome [data-outcome="followed"]', (n) => n > 0, 15_000);
  // O titulo no alto, abaixo do cabecalho fixo da pagina: sobe o rolador
  // mais proximo 96 px depois de alinhar.
  await evaluate(
    page,
    `(() => {
      const title = document.querySelector("#sinapse-outcomes-title");
      title.scrollIntoView({ block: "start" });
      let node = title.parentElement;
      while (node && node.scrollTop === 0) node = node.parentElement;
      (node ?? document.scrollingElement).scrollBy(0, -96);
      return true;
    })()`,
  );
  await delay(700);
}

async function collectOnce(page) {
  await clickSelector(page, '.rd-tabs .rd-tab[data-tone="collect"]');
  await waitCount(page, ".rd-panel .rd-dock-scroll .rd-run-card .rd-collect-cta:not([disabled])", (n) => n > 0, 5_000);
  await delay(400);
  await clickSelector(page, ".rd-panel .rd-dock-scroll .rd-run-card .rd-collect-cta:not([disabled])");
  await delay(1_600);
}

async function capture(context, testCase, outDir, index) {
  const { browserCdp, port, previewUrl } = context;
  const viewport = testCase.viewport ?? DESKTOP;
  const snapshot = generateDeliverySnapshot(testCase.profile, 1, { now: EVIDENCE_NOW });
  // O caso pode reescrever o instantaneo (o replanejamento, 5.8) e dizer as
  // respostas do duble para a previa e a publicacao.
  const replan = testCase.replan ? testCase.replan(snapshot) : null;
  // As ocorrencias (4.8/4.6): o caso reescreve o instantaneo e diz o duble.
  const incidents = testCase.incidents ? testCase.incidents(snapshot) : null;
  const { targetId } = await browserCdp.send("Target.createTarget", { url: "about:blank" });
  const page = await CdpClient.connect(`ws://127.0.0.1:${port}/devtools/page/${targetId}`);
  try {
    await page.send("Page.enable");
    await page.send("Runtime.enable");
    await page.send("Network.enable");
    await page.send("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: viewport.scale ?? 1,
      mobile: viewport.mobile,
    });
    if (viewport.mobile) {
      await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    }
    // Captura de ESTADO, nao de movimento (V2-M16): TODO caso roda com
    // movimento reduzido, o fuso da loja e o relogio parado em
    // EVIDENCE_NOW (o mesmo do instantaneo) — a foto se repete byte a byte.
    // A prova de movimento ligado e dos testes de tempo
    // (o-mapa-*-mostra-agora), nunca destas imagens.
    await prepareVisualCapture(page, { now: EVIDENCE_NOW });
    if (testCase.blockMap) {
      await page.send("Network.setBlockedURLs", { urls: ["*LeafletDeliveryMap-*", "*MapboxDeliveryMap-*"] });
    }
    await page.send("Storage.clearDataForOrigin", {
      origin: new URL(previewUrl).origin,
      storageTypes: "local_storage",
    });
    const scripts = [
      storagePinScript({ quality: testCase.quality ?? null }),
      ...(testCase.theme === "dark"
        ? [`try { localStorage.setItem("ros-theme", "dark"); } catch {}`]
        : []),
      context.fixtureScript,
      benchFixtureScript(snapshot, { mutations: Boolean(testCase.mutations) }),
      overrideScript({
        sinapse: testCase.sinapse ? assistPayload(snapshot, { applicable: Boolean(testCase.sinapseApply) }) : null,
        sinapseApply: typeof testCase.sinapseApply === "function" ? testCase.sinapseApply(snapshot) : (testCase.sinapseApply ?? null),
        sinapseResults: testCase.sinapseResults ? sinapseResultsPayload() : null,
        collect: testCase.collect ?? null,
        refusal: testCase.refusal ?? null,
        couriersOf: testCase.refusal
          ? Object.fromEntries(
              snapshot.deliveries
                .filter((delivery) => delivery.status === "ASSIGNED" && delivery.courierId)
                .map((delivery) => [delivery.id, delivery.courierId]),
            )
          : null,
        receipts: testCase.receipts ? receiptEvidence(snapshot) : null,
        replan,
        incidents,
      }),
    ];
    for (const source of scripts) {
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source });
    }
    await page.send("Page.navigate", { url: `${previewUrl}${testCase.route ?? ROUTE}` });
    await waitForDocument(page);
    if (testCase.route) {
      // Outra rota do painel (o caixa): sem os marcos da doca.
      await waitCount(page, testCase.ready, (n) => n > 0, 20_000);
      await delay(1_200);
      await testCase.run(page);
    } else if (testCase.gate) {
      await delay(3_000);
    } else {
      await waitForMark(page, "page", "READY_SELECTOR_TIMEOUT");
      // Fila vazia nao tem cartao para esperar: espera a frase da fila limpa.
      if (testCase.emptyQueue) {
        await waitCount(page, '.rd-panel .rd-empty[data-empty="queue"]', (n) => n > 0, 10_000);
      } else {
        await waitForMark(page, "dockCards", "DOCK_CARDS_TIMEOUT");
      }
      if (!testCase.blockMap) {
        await waitForMark(page, "leaflet", "MAP_READY_TIMEOUT", { optional: true });
      }
      await delay(1_200);
      await testCase.run(page);
    }
    const facts = await evaluate(
      page,
      `JSON.stringify({
        theme: document.documentElement.dataset.theme ?? null,
        mapQuality: document.querySelector(".rd-page")?.dataset.mapQuality ?? null,
        leaflet: document.querySelectorAll(".leaflet-container").length,
        runCards: document.querySelectorAll(".rd-run-card").length,
        rows: document.querySelectorAll(".rd-row").length,
        planner: Boolean(document.querySelector(".rd-route-planner")),
        // A recusa do despacho (5.6): o texto que o operador le, o foco, e se
        // algo dela sai da caixa do planejador ou do rodape.
        refusal: (() => {
          const box = document.querySelector(".rd-route-planner footer.rd-presence");
          if (!box) return null;
          const planner = box.closest(".rd-route-planner").getBoundingClientRect();
          const clipped = [...box.querySelectorAll("strong, small, button")].filter((node) => {
            const r = node.getBoundingClientRect();
            return r.left < planner.left - 0.5 || r.right > planner.right + 0.5 || r.bottom > planner.bottom + 0.5 || node.scrollWidth > node.clientWidth + 1;
          }).length;
          return {
            kind: box.dataset.refusal,
            text: box.textContent.replace(/\\s+/g, " ").trim(),
            focused: document.activeElement === box,
            clipped,
          };
        })(),
        inspector: Boolean(document.querySelector("#rd-inspector")),
        // O replanejamento (5.6/5.8): o chip, a linha do plano, o painel e o
        // que foi enviado ao duble.
        replan: (() => {
          const chip = document.querySelector(".rd-run-plan-chip");
          const status = document.querySelector(".rd-run-plan-status");
          const panel = document.querySelector(".rd-replan");
          if (!chip && !status && !panel) return null;
          return {
            chip: chip ? chip.textContent.replace(/\\s+/g, " ").trim() : null,
            status: status ? status.textContent.replace(/\\s+/g, " ").trim() : null,
            panel: panel ? (panel.querySelector(".rd-replan-notice")?.dataset.notice ?? (panel.querySelector(".rd-replan-keep, .rd-replan-keep-empty") ? "previa" : "aberto")) : null,
            reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
            sent: (globalThis.__evidReplan || []).map((item) => item.step + (item.ifMatch ? " If-Match " + item.ifMatch : "")),
          };
        })(),
        // As ocorrencias (4.8/4.6): a pilula, os chips, o detalhe, a ciencia,
        // o formulario do destino e a pergunta da mercadoria.
        incidents: (() => {
          const pill = document.querySelector(".rd-dock-incidents");
          const detail = document.querySelector(".rd-incident-detail");
          const form = document.querySelector(".rd-destination");
          const goods = document.querySelector(".rd-collect-goods");
          const chips = document.querySelectorAll(".rd-incident-chip").length;
          if (!pill && !detail && !form && !goods && !chips) return null;
          const clean = (node) => node ? node.textContent.replace(/\\s+/g, " ").trim() : null;
          return {
            pill: clean(pill),
            chips,
            detail: detail ? detail.dataset.status : null,
            seen: clean(document.querySelector('.rd-incident-detail [data-fact="seen"]')),
            form: form ? (form.querySelector(".rd-destination-moved") ? "formulario com aviso de revisao" : "formulario aberto") : null,
            goods: goods ? (goods.querySelector('.rd-collect-goods-toggle[aria-pressed="true"]') ? "mercadoria voltou marcada" : "pergunta aberta") : null,
            cta: clean(goods?.closest(".rd-run-card")?.querySelector(".rd-collect-cta")),
          };
        })(),
        // "Despachar esta corrida" (8.7): a fase do painel, o que ele diz e o
        // que foi enviado ao duble.
        sinapseDispatch: (() => {
          const panel = document.querySelector(".rd-sinapse-dispatch");
          if (!panel) return null;
          const card = document.querySelector(".rd-sinapse").getBoundingClientRect();
          // Cortado = sai da caixa do cartao, ou o TEXTO passa da caixa dele
          // (o nome de quem passou vai junto, para a leitura do indice). Botao
          // e campo so pela caixa: o brilho do toque (\`.rd-btn::after\`, 9rem,
          // recortado por overflow hidden) infla o scrollWidth de todo botao.
          const clipped = [...panel.querySelectorAll("h4, li, p, button, input")].filter((node) => {
            const r = node.getBoundingClientRect();
            const text = !["BUTTON", "INPUT"].includes(node.tagName);
            return r.left < card.left - 0.5 || r.right > card.right + 0.5 || (text && node.scrollWidth > node.clientWidth + 1);
          }).map((node) => node.tagName.toLowerCase() + (node.className ? "." + String(node.className).split(" ")[0] : "") + " (" + node.scrollWidth + "/" + node.clientWidth + ")");
          return {
            phase: panel.dataset.phase,
            title: panel.querySelector(".rd-sinapse-dispatch-title")?.textContent.replace(/\\s+/g, " ").trim() ?? null,
            legs: [...panel.querySelectorAll(".rd-sinapse-dispatch-stops em")].map((node) => node.textContent.trim()),
            refusal: [...panel.querySelectorAll(".rd-sinapse-dispatch-refusal p, .rd-sinapse-dispatch-refusal li")].map((node) => node.textContent.replace(/\\s+/g, " ").trim()),
            focusedInside: panel.contains(document.activeElement),
            clipped,
            sent: (globalThis.__evidApply || []).map((item) => ({ stops: item.body.stopIds?.length ?? 0, key: Boolean(item.key) })),
          };
        })(),
        // Os resultados da Sinapse (8.8): o que a secao diz e os pedidos ao
        // resumo.
        sinapseResults: (() => {
          const section = document.querySelector(".sinapse-outcome");
          if (!section) return null;
          return {
            status: section.querySelector('[role="status"]')?.textContent.replace(/\\s+/g, " ").trim() ?? null,
            p80: section.querySelector('[data-outcome="p80"]')?.textContent.replace(/\\s+/g, " ").trim() ?? null,
            percent: section.textContent.includes("%"),
            requests: (globalThis.__evidOutcomes || []).length,
          };
        })(),
        collectDone: document.querySelectorAll(".rd-collect-done").length,
        status: [...document.querySelectorAll(".rd-run-card [role=status], .rd-run-card [role=alert]")].map((n) => n.textContent.replace(/\\s+/g, " ").trim()).slice(0, 3),
        errors: globalThis.__mawallBench?.errors?.length ?? null,
        mapUnavailable: Boolean(document.querySelector('[data-map-unavailable="true"]')),
        // O recibo e o historico (6.3/6.4): o que esta aberto e se algum
        // painel rola na horizontal (texto cortado ou sobreposto).
        receiptState: document.querySelector(".rr-receipt[data-state]")?.dataset.state ?? null,
        historyRows: document.querySelectorAll(".rr-line-button").length,
        cashRuns: document.querySelectorAll(".rr-cash-row").length,
        // "Corrigir contagem" (6.5): o formulario aberto e se o envio esta
        // liberado (valor e motivo validos).
        correction: (() => {
          const form = document.querySelector(".rr-correction-form");
          if (!form) return null;
          const submit = form.querySelector('button[type="submit"]');
          return submit && !submit.disabled ? "formulario pronto para enviar" : "formulario aberto";
        })(),
        panelOverflowPx: Math.max(0, ...[...document.querySelectorAll(".rd-inspector-body, .rr-drawer-body, .rr-cash-panel")].map((node) => node.scrollWidth - node.clientWidth)),
        // Cartao de corrida: a linha das paradas comeca DEPOIS do cabecalho
        // (sobreposicao vista nas capturas de 27/09/2026).
        runCardOverlap: [...document.querySelectorAll(".rd-run-card")].filter((card) => {
          const head = card.querySelector(".rd-run-head")?.getBoundingClientRect();
          const line = card.querySelector(".rd-runline")?.getBoundingClientRect();
          return head && line && line.width > 0 && line.top < head.bottom - 1;
        }).length,
        horizontalOverflowPx: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
        // A doca em andares (27/09/2026): as tres etapas numa fileira so e a
        // linha de contexto sem quebrar (1 = uma linha; 0 = nao montou).
        stageRows: new Set([...document.querySelectorAll(".rd-panel .rd-tabs .rd-tab")].map((tab) => Math.round(tab.getBoundingClientRect().top))).size,
        // Linhas de verdade: um item so abre linha nova se comeca abaixo do
        // fundo da linha atual (alturas diferentes nao contam como quebra).
        contextRows: [...document.querySelectorAll(".rd-panel .rd-dock-overview > *")]
          .map((node) => node.getBoundingClientRect())
          .sort((a, b) => a.top - b.top)
          .reduce((line, box) => box.top >= line.bottom - 1 ? { rows: line.rows + 1, bottom: box.bottom } : { rows: line.rows, bottom: Math.max(line.bottom, box.bottom) }, { rows: 0, bottom: -Infinity }).rows,
        gate: (document.querySelector("main")?.innerText || "").includes("Tela pequena") ? (document.body.innerText.match(/Largura atual[^\\n]*/)?.[0] ?? "aviso de tela pequena") : null,
        // O aviso de largura minima (V3-UX10): se ele esta na tela e se a
        // marca, o titulo, o palco e o diagnostico se sobrepoem.
        screenGate: (() => {
          const gate = document.querySelector(".ros-screen-gate");
          if (!gate) return null;
          const boxes = [".ros-screen-gate-brand", ".ros-screen-gate-title", ".ros-screen-gate-stage", ".ros-screen-gate-foot"]
            .map((selector) => [selector, document.querySelector(selector)?.getBoundingClientRect()])
            .filter(([, box]) => box && box.width > 0);
          const pairs = [];
          for (let i = 0; i < boxes.length; i += 1)
            for (let j = i + 1; j < boxes.length; j += 1) {
              const [a, ra] = boxes[i];
              const [b, rb] = boxes[j];
              if (a === ".ros-screen-gate-title" && b === ".ros-screen-gate-stage") continue;
              if (ra.left < rb.right - 1 && rb.left < ra.right - 1 && ra.top < rb.bottom - 1 && rb.top < ra.bottom - 1) pairs.push(a + " x " + b);
            }
          // So conta a rolagem que o operador consegue fazer: o "OS" fantasma
          // sai pela direita de proposito, cortado por overflow-x: hidden.
          const scrollable = ["auto", "scroll"].includes(getComputedStyle(gate).overflowX);
          return { overlaps: pairs, horizontalScrollPx: scrollable ? Math.max(0, gate.scrollWidth - gate.clientWidth) : 0 };
        })(),
        // A doca por dentro (V3-UX10): a altura da pagina, da folha e da
        // fila, para ler o que sobra para a lista numa janela baixa.
        dock: (() => {
          const page = document.querySelector(".rd-page")?.getBoundingClientRect();
          const panel = document.querySelector(".rd-panel")?.getBoundingClientRect();
          const list = document.querySelector(".rd-dock-scroll")?.getBoundingClientRect();
          if (!page || !panel) return null;
          return {
            page: Math.round(page.height),
            panel: Math.round(panel.height),
            list: list ? Math.round(list.height) : null,
            state: document.querySelector(".rd-page")?.dataset.dock ?? null,
          };
        })(),
        // CONTROLES ENCOBERTOS (V3-UX10): todo botao, link, campo ou resumo
        // visivel na janela cujo centro nao e ele mesmo no hit-test (outro
        // elemento por cima). Os pinos do mapa ficam de fora: eles se
        // sobrepoem por desenho e tem a lista textual.
        covered: (() => {
          const out = [];
          for (const node of document.querySelectorAll('button, a[href], select, input, summary, [role="button"]')) {
            if (node.closest(".leaflet-marker-pane, .leaflet-tooltip-pane, .leaflet-popup-pane, .ros-sr-only")) continue;
            const box = node.getBoundingClientRect();
            if (box.width < 1 || box.height < 1) continue;
            const style = getComputedStyle(node);
            if (style.visibility === "hidden" || Number(style.opacity) === 0) continue;
            if (node.closest('[inert], [aria-hidden="true"]')) continue;
            // O conteudo de um <details> fechado nao esta na tela (o Chromium
            // ainda mede a caixa dele): so o proprio <summary> conta.
            let folded = false;
            for (let up = node.closest("details:not([open])"); up; up = up.parentElement?.closest("details:not([open])")) {
              const summary = up.querySelector(":scope > summary");
              if (!summary || !summary.contains(node)) { folded = true; break; }
            }
            if (folded) continue;
            let faded = false;
            for (let up = node.parentElement; up; up = up.parentElement) if (Number(getComputedStyle(up).opacity) === 0) { faded = true; break; }
            if (faded) continue;
            const x = box.left + box.width / 2;
            const y = box.top + box.height / 2;
            if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue;
            // Rolado para fora de uma caixa com overflow nao e "encoberto":
            // so nao esta a vista, e a rolagem o alcanca.
            let away = false;
            for (let box = node.parentElement; box && box !== document.documentElement; box = box.parentElement) {
              const clip = getComputedStyle(box);
              if (clip.overflowX === "visible" && clip.overflowY === "visible") continue;
              const edge = box.getBoundingClientRect();
              if (x < edge.left || x >= edge.right || y < edge.top || y >= edge.bottom) { away = true; break; }
            }
            if (away) continue;
            const hit = document.elementFromPoint(x, y);
            if (!hit || hit === node || node.contains(hit) || hit.contains(node)) continue;
            out.push(node.tagName.toLowerCase() + " '" + (node.getAttribute("aria-label") || node.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 40) + "' sob " + hit.tagName.toLowerCase() + "." + String(hit.className?.baseVal ?? hit.className ?? "").split(" ")[0]);
          }
          return out;
        })(),
      })`,
    );
    const { data } = await page.send("Page.captureScreenshot", { format: "jpeg", quality: 78 });
    const file = `${String(index + 1).padStart(2, "0")}-${testCase.id}.jpg`;
    await writeFile(join(outDir, file), Buffer.from(data, "base64"));
    return { ...testCase, file, viewport, facts: JSON.parse(facts) };
  } finally {
    page.close();
    await withTimeout(browserCdp.send("Target.closeTarget", { targetId }), 5_000, "TARGET_CLOSE").catch(() => {});
  }
}

async function main() {
  const flags = parseFlags(process.argv.slice(2), ["only", "out"]);
  const only = parseList(flags.only);
  const outDir = resolve(root, typeof flags.out === "string" ? flags.out : DEFAULT_OUT);
  await mkdir(outDir, { recursive: true });
  const distIndex = resolve(root, "apps/web/dist/index.html");
  if (!existsSync(distIndex)) {
    process.stderr.write("WEB_BUILD_MISSING: gere o build antes (pnpm --filter web build)\n");
    process.exitCode = 2;
    return;
  }
  const distMtime = (await stat(distIndex)).mtime.toISOString();
  const environment = environmentInfo(root);
  const executable = resolveChromium();
  let preview = null;
  let browser = null;
  let browserCdp = null;
  let profileDirectory = null;
  let browserVersion = null;
  const results = [];
  try {
    const previewPort = await availablePort();
    const previewUrl = `http://127.0.0.1:${previewPort}`;
    preview = await startCompressedPreview(previewPort);
    await waitForHttp(`${previewUrl}/login`, 20_000, "PREVIEW_NOT_READY");
    const port = await availablePort();
    profileDirectory = await mkdtemp(join(tmpdir(), "restaurant-os-evidencias-"));
    browser = launchChromium({
      executable,
      debuggingPort: port,
      userDataDirectory: profileDirectory,
      headful: false,
      viewport: DESKTOP,
    });
    const browserOutput = captureOutput(browser);
    browserVersion = await waitForBrowserJson({
      url: `http://127.0.0.1:${port}/json/version`,
      timeoutMs: 60_000,
      code: "BROWSER_NOT_READY",
      browser,
      browserOutput,
    });
    browserCdp = await CdpClient.connect(browserVersion.webSocketDebuggerUrl);
    const context = { browserCdp, port, previewUrl, fixtureScript: authenticatedQualityFixtureScript() };
    const selected = CASES.filter((item) => !only || only.includes(item.id));
    for (const [index, testCase] of CASES.entries()) {
      if (!selected.includes(testCase)) continue;
      try {
        const result = await capture(context, testCase, outDir, index);
        results.push(result);
        process.stdout.write(`[evidencia] ${result.file}: ${JSON.stringify(result.facts)}\n`);
      } catch (error) {
        results.push({ ...testCase, file: null, error: String(error?.message ?? error).slice(0, 300) });
        process.stdout.write(`[evidencia] ${testCase.id}: FALHOU ${String(error?.message ?? error).slice(0, 200)}\n`);
      }
    }
  } finally {
    if (browserCdp) browserCdp.close();
    await stopBrowser(browser);
    await stopPreview(preview);
    if (profileDirectory) await rm(profileDirectory, { recursive: true, force: true }).catch(() => {});
  }
  const lines = [
    "# Evidencias visuais da Central de Entregas",
    "",
    "Capturas do build de producao do painel num Chromium headless real, geradas por `scripts/capture-delivery-evidence.mjs` com o instantaneo sintetico de `apps/web/src/lib/testing/delivery-fixtures.mjs` (semente 1, sem dados de clientes). Cada estado foi alcancado por gestos (clique, tecla); o que o estado pede do servidor vem do duble e esta dito em cada linha.",
    "",
    "## Ambiente",
    "",
    environmentLines(environment, {
      Chromium: `${browserVersion?.Browser ?? "?"} (${executable})`,
      "Build (dist/index.html)": distMtime,
      "Modo do mapa": "leaflet (sem token Mapbox; tiles indisponiveis sem rede — o fundo do mapa aparece vazio)",
    }),
    "",
    "## Capturas",
    "",
    "| # | arquivo | estado | perfil | viewport | fatos lidos na pagina | o que prova / o que nao prova |",
    "| --- | --- | --- | --- | --- | --- | --- |",
    ...results.map((item, index) => {
      const facts = item.facts
        ? `cartoes ${item.facts.runCards}, linhas ${item.facts.rows}, leaflet ${item.facts.leaflet}${item.facts.planner ? ", planejador" : ""}${item.facts.refusal ? `, recusa ${item.facts.refusal.kind} ("${item.facts.refusal.text}"), foco na recusa ${item.facts.refusal.focused ? "sim" : "nao"}, elementos cortados ${item.facts.refusal.clipped}` : ""}${item.facts.inspector ? ", inspetor" : ""}${item.facts.replan ? `, replanejamento: ${[item.facts.replan.chip && `chip "${item.facts.replan.chip}"`, item.facts.replan.status && `linha "${item.facts.replan.status}"`, item.facts.replan.panel && `painel ${item.facts.replan.panel}`, item.facts.replan.sent.length ? `enviado ${item.facts.replan.sent.join(" -> ")}` : null, item.facts.replan.reducedMotion ? "movimento reduzido" : null].filter(Boolean).join(", ")}` : ""}${item.facts.incidents ? `, ocorrencias: ${[item.facts.incidents.pill && `pilula "${item.facts.incidents.pill}"`, item.facts.incidents.chips ? `${item.facts.incidents.chips} chip(s)` : null, item.facts.incidents.detail && `detalhe ${item.facts.incidents.detail}`, item.facts.incidents.seen && `"${item.facts.incidents.seen}"`, item.facts.incidents.form, item.facts.incidents.goods, item.facts.incidents.cta && `botao "${item.facts.incidents.cta}"`].filter(Boolean).join(", ")}` : ""}${item.facts.sinapseDispatch ? `, confirmacao da Sinapse: fase ${item.facts.sinapseDispatch.phase}, "${item.facts.sinapseDispatch.title}"${item.facts.sinapseDispatch.legs.length ? `, pernas ${item.facts.sinapseDispatch.legs.join(" / ")}` : ""}${item.facts.sinapseDispatch.refusal.length ? `, recusa "${item.facts.sinapseDispatch.refusal.join(" / ")}"` : ""}, foco no painel ${item.facts.sinapseDispatch.focusedInside ? "sim" : "nao"}, cortados ${item.facts.sinapseDispatch.clipped.length}${item.facts.sinapseDispatch.clipped.length ? ` (${item.facts.sinapseDispatch.clipped.join(", ")})` : ""}, envios ${item.facts.sinapseDispatch.sent.length}${item.facts.sinapseDispatch.sent.length ? ` (${item.facts.sinapseDispatch.sent.map((sent) => `${sent.stops} paradas, chave ${sent.key ? "sim" : "nao"}`).join("; ")})` : ""}` : ""}${item.facts.sinapseResults ? `, resultados: "${item.facts.sinapseResults.status}", P80 "${item.facts.sinapseResults.p80}", percentual ${item.facts.sinapseResults.percent ? "SIM" : "nenhum"}, pedidos ao resumo ${item.facts.sinapseResults.requests}` : ""}${item.facts.collectDone ? `, recolhido ${item.facts.collectDone}` : ""}${item.facts.mapQuality ? `, modo ${item.facts.mapQuality}` : ""}${item.facts.theme ? `, tema ${item.facts.theme}` : ""}${item.facts.status?.length ? `, status: "${item.facts.status.join(" / ")}"` : ""}${item.facts.runCards ? `, cartoes com a linha sobre o cabecalho ${item.facts.runCardOverlap}` : ""}${item.facts.mapUnavailable ? ", mapa indisponivel com a doca na tela" : ""}${item.facts.receiptState ? `, recibo ${item.facts.receiptState}` : ""}${item.facts.historyRows ? `, historico ${item.facts.historyRows} linha(s)` : ""}${item.facts.cashRuns ? `, caixa ${item.facts.cashRuns} corrida(s)` : ""}${item.facts.correction ? `, ${item.facts.correction}` : ""}${item.facts.receiptState || item.facts.historyRows || item.facts.cashRuns ? `, rolagem horizontal do painel ${item.facts.panelOverflowPx} px` : ""}${item.facts.gate ? `, aviso: ${item.facts.gate}` : ""}${item.facts.screenGate ? `, aviso de largura minima na tela (sobreposicoes: ${item.facts.screenGate.overlaps.length ? item.facts.screenGate.overlaps.join("; ") : "nenhuma"}; rolagem horizontal do aviso ${item.facts.screenGate.horizontalScrollPx} px)` : ""}, controles encobertos ${item.facts.covered.length}${item.facts.covered.length ? ` (${item.facts.covered.join("; ").replace(/\|/g, "/")})` : ""}${item.facts.stageRows ? `, etapas em ${item.facts.stageRows} fileira(s), linha de contexto em ${item.facts.contextRows} linha(s)` : ""}, rolagem horizontal ${item.facts.horizontalOverflowPx} px, erros de runtime ${item.facts.errors}`
        : `FALHOU: ${item.error}`;
      return `| ${index + 1} | ${item.file ? `[${item.file}](${item.file})` : "—"} | ${item.title} | ${item.profile} | ${(item.viewport ?? DESKTOP).width}x${(item.viewport ?? DESKTOP).height} | ${facts} | ${item.note} |`;
    }),
    "",
    "## Fora destas capturas",
    "",
    "- Portal do entregador (`apps/menu`) e KDS com a dica de saida: cobertos pelos testes de comportamento do portal e do KDS, nao capturados aqui.",
    "- Mapbox real, tiles, GPU e aparelho de loja: pendentes de validacao em aparelho (ver `procedimentos-de-validacao-externa.md`).",
    "- Servidor real: os comandos sao respondidos pelo duble; o instantaneo nao muda depois deles.",
  ];
  await writeFile(join(outDir, "indice.md"), `${lines.join("\n")}\n`);
  process.stdout.write(`\nindice: ${join(outDir, "indice.md")}\n`);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
  process.exitCode = 1;
});
