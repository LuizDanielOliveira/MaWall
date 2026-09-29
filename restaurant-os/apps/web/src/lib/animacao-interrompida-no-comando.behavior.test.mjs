import assert from "node:assert/strict";
import test from "node:test";
import {
  json,
  loadCentralWithEngines,
  text,
} from "./testing/central-engines-harness.mjs";
import {
  filterSnapshotForRequest,
  generateDeliverySnapshot,
} from "./testing/delivery-fixtures.mjs";
import { createFakeMapboxGl } from "./testing/fake-mapbox-gl.mjs";

/*
 * V2-M03 — ANIMACAO LIGADA E INTERROMPIDA NO MEIO DO COMANDO (Entregas V3,
 * incremento 7).
 *
 * "Comando e propagacao continuam corretos; nao dependem de transitionend."
 * Ja provado: o comando sem animacao (U06, movimento reduzido) e a interface
 * com a API de animacao ausente ou quebrada (`operational-motion`). Faltava a
 * animacao LIGADA e INTERROMPIDA durante o comando. Aqui, na Central de
 * verdade com o motor Mapbox, movimento completo e um `startViewTransition`
 * de navegador que chama a atualizacao no microtask seguinte e so termina
 * quando o teste manda (e uma transicao nova PULA a anterior, como no
 * Chrome):
 *  1. o operador filtra por um entregador — transicao de vista em curso;
 *  2. toca "Recolher" numa corrida — o POST fica em voo;
 *  3. tira o filtro — a segunda transicao pula a primeira;
 *  4. todo efeito do mapa em curso recebe `animationcancel`;
 *  5. o servidor responde; so depois a ultima transicao termina.
 * Prova-se: UM POST de recolher, com o resumo que o cartao mostrou; a
 * corrida sai de "Recolher" pela resposta, sem nenhum `animationend` nem
 * `transitionend` disparado; nenhum `data-vt` fica preso no painel; nenhum
 * listener de `transitionend` e registrado na sessao inteira; nenhum erro.
 *
 * O DEFEITO QUE ESTE ROTEIRO ACHOU (172dd0d8): a transicao pulada, ao
 * terminar, limpava `data-vt` do painel — que a transicao NOVA acabara de
 * marcar. A troca em curso perdia os nomes de transicao (corte seco). O
 * painel agora guarda qual transicao e a dele; so ela limpa.
 */
const { openSession } = await loadCentralWithEngines();
const PERMISSIONS = [
  "delivery.view",
  "delivery.assign",
  "delivery.dispatch",
  "delivery.deliver",
  "delivery.return",
];

test("V2-M03: recolher com a transicao de vista interrompida e os efeitos do mapa cancelados — um POST, a corrida sai pela resposta, nada preso e nada depende de transitionend", async (t) => {
  const T0 = Math.floor(Date.now() / 1000) * 1000;
  const snapshot = {
    ...filterSnapshotForRequest(
      generateDeliverySnapshot("operacao", 11, { now: new Date(T0).toISOString() }),
      false,
    ),
    mapboxToken: "pk.fixture-token",
  };
  let release = null;
  const collects = [];
  const session = await openSession(t, {
    snapshot,
    route: (request) => {
      const match = /^\/delivery\/runs\/([^/]+)\/collect$/.exec(request.path);
      if (request.method !== "POST" || !match) return null;
      const runId = decodeURIComponent(match[1]);
      collects.push({ runId, body: request.body });
      return new Promise((resolve) => {
        release = () => {
          // O servidor fechou a corrida: ela e as paradas saem do instantaneo.
          const current = session.session.snapshot;
          const run = current.runs.find((entry) => entry.id === runId);
          session.session.snapshot = {
            ...current,
            runs: current.runs.filter((entry) => entry.id !== runId),
            deliveries: current.deliveries.filter(
              (delivery) => !run.stopIds.includes(delivery.id),
            ),
          };
          resolve(
            json({
              ok: true,
              receiptId: "rcpt_000000M03XYZ",
              runId,
              collectedAt: new Date(T0).toISOString(),
              returnedAt: new Date(T0).toISOString(),
              settlement: "SETTLED",
              settlementPendingReason: null,
              cashCollectedCents: request.body.expectedCashCents ?? 0,
              changeFundReturnedCents: 0,
              differenceCents: 0,
              closed: true,
              stops: [],
            }),
          );
        };
      });
    },
  });
  session.mediaState.reducedMotion = false;
  const realNow = Date.now;
  Date.now = () => T0;
  t.after(() => {
    Date.now = realNow;
  });
  const win = session.window;

  // Nenhum `transitionend` registrado pelo app na sessao. A raiz do React
  // (`#root`) registra TODOS os eventos que ele delega (captura e bolha) no
  // `createRoot` — isso e o `onTransitionEnd` do React disponivel, nao uso;
  // o que conta e listener em qualquer outro alvo.
  const listened = new Map();
  const addEventListener = win.EventTarget.prototype.addEventListener;
  win.EventTarget.prototype.addEventListener = function (type, ...rest) {
    if (!(this instanceof win.Element && this.id === "root"))
      listened.set(type, (listened.get(type) ?? 0) + 1);
    return addEventListener.call(this, type, ...rest);
  };
  t.after(() => {
    win.EventTarget.prototype.addEventListener = addEventListener;
  });
  // A transicao de vista do navegador: atualiza no microtask seguinte e
  // termina quando o teste manda; a nova pula a anterior.
  const transitions = [];
  session.document.startViewTransition = (update) => {
    let finish;
    const finished = new Promise((resolve) => {
      finish = resolve;
    });
    transitions.at(-1)?.finish("skipped");
    const entry = { finish, updated: false };
    transitions.push(entry);
    queueMicrotask(() => {
      update();
      entry.updated = true;
    });
    return { finished, skipTransition: () => finish("skipped") };
  };
  const errors = [];
  const consoleError = console.error;
  console.error = (...args) => errors.push(args.map(String).join(" "));
  t.after(() => {
    console.error = consoleError;
  });

  const stage = session.document.createElement("div");
  stage.className = "fake-map-stage";
  session.document.body.append(stage);
  const fake = createFakeMapboxGl({ stage });
  win.mapboxgl = fake.gl;
  await session.mount({ permissions: PERMISSIONS });
  await session.until(() => fake.aliveMaps().length === 1, "o Map");
  const map = fake.aliveMaps()[0];
  await session.React.act(async () => map.fire("style.load"));
  await session.flush();
  await session.click(session.$('.rd-tab[data-tone="collect"]'));
  const cta = session.$$(".rd-run-card .rd-collect-cta").find((button) => !button.disabled);
  assert.ok(cta, "uma corrida pronta para recolher");
  const card = cta.closest(".rd-run-card");
  const runId = card.getAttribute("data-run-id");
  const run = snapshot.runs.find((entry) => entry.id === runId);
  // A ficha do entregador DESTA corrida: o filtro a mantem na faixa.
  const courierName = snapshot.couriers.find((courier) => courier.id === run.courierId).name;
  const fiche = session
    .$$(".rd-fiches > button")
    .find((button) => button.title.includes(courierName));
  assert.ok(fiche, "a ficha do entregador da corrida");

  // 1. Filtrar pelo entregador: transicao de vista em curso.
  await session.click(fiche);
  assert.equal(transitions.length, 1, "o filtro nao passou pela transicao de vista");
  assert.equal(session.$$('[data-vt="on"]').length, 1, "o painel nao marcou a transicao");
  // 2. "Recolher": o comando sai com a transicao ainda em curso.
  const liveCta = session.$(`.rd-run-card[data-run-id="${runId}"] .rd-collect-cta`);
  assert.ok(liveCta && !liveCta.disabled, "o cartao da corrida com o botao");
  await session.click(liveCta);
  assert.equal(collects.length, 1, "o POST de recolher nao saiu");
  // 3. Tirar o filtro: a transicao nova pula a anterior (interrompida). A
  // anterior termina ("skipped") e a limpeza dela NAO pode apagar a marca da
  // que esta em curso — sem `data-vt` o navegador fotografa a lista sem os
  // nomes de transicao e a troca vira um corte seco.
  await session.click(fiche);
  assert.equal(transitions.length, 2);
  await session.flush();
  const markedDuringSecond = session.$$('[data-vt="on"]').length;
  // 4. Todo efeito do mapa em curso e cancelado.
  let cancelled = 0;
  for (const element of session.$$(".is-dispatch-ping, .is-new, .is-arrived-burst, .is-moving")) {
    element.dispatchEvent(new win.Event("animationcancel", { bubbles: true }));
    cancelled += 1;
  }
  // Duplo toque no botao em voo nao manda outro.
  const busy = session.$(`.rd-run-card[data-run-id="${runId}"] .rd-collect-cta`);
  if (busy) await session.click(busy);
  assert.equal(collects.length, 1, "duplo envio com a animacao interrompida");
  // 5. O servidor responde; so depois a ultima transicao termina.
  await session.React.act(async () => release());
  await session.flush();
  await session.flush();
  const stuckBeforeFinish = session.$$('[data-vt="on"]').length;
  for (const entry of transitions) entry.finish("finished");
  await session.flush();

  console.log(
    `[V2-M03] ${JSON.stringify({
      transitions: transitions.length,
      updated: transitions.filter((entry) => entry.updated).length,
      collects: collects.length,
      cancelled,
      markedDuringSecond,
      stuckBeforeFinish,
      transitionend: listened.get("transitionend") ?? 0,
      animationend: listened.get("animationend") ?? 0,
      errors: errors.length,
    })}`,
  );
  assert.equal(collects.length, 1);
  assert.equal(collects[0].runId, runId);
  assert.equal(collects[0].body.summaryVersion, run.collect.summaryVersion, "o resumo mostrado nao viajou");
  assert.equal(
    Boolean(session.$(`.rd-run-card[data-run-id="${runId}"]`)),
    false,
    "a corrida recolhida ficou em Recolher",
  );
  assert.equal(
    transitions.every((entry) => entry.updated),
    true,
    "uma transicao pulada nao aplicou a atualizacao",
  );
  assert.equal(
    markedDuringSecond,
    1,
    "a transicao pulada apagou a marca da transicao em curso",
  );
  assert.equal(stuckBeforeFinish, 1, "a marca saiu antes de a transicao em curso terminar");
  assert.deepEqual(session.$$("[data-vt]"), [], "o painel ficou com data-vt preso");
  assert.equal(listened.get("transitionend") ?? 0, 0, "listener de transitionend registrado");
  assert.deepEqual(
    errors.filter((line) => !/act\(|not wrapped in act/.test(line)),
    [],
    "erro no console",
  );
  assert.ok(text(session.$(".rd-panel")).length > 0, "a doca sumiu");
});
