import assert from "node:assert/strict";
import test from "node:test";
import {
  PERMISSIONS,
  RUN_B,
  dispatchSnapshot,
  json,
  loadCentral,
  text,
} from "./testing/central-dispatch-harness.mjs";

/*
 * O REPLANEJAMENTO NA CENTRAL (Entregas V3 5.6) — V3-RUN06/07/08 e V2-U05 do
 * lado da tela.
 *
 * O `RoutesDeliveries.tsx` real, com o cartao de corrida, o inspetor e o
 * painel da previa chegando por import() com a parte `deliveryRun`, i18n
 * pt-BR real e o `api.ts` REAL: o duble e o `fetch` (`central-dispatch-
 * harness.mjs`), e cada envio fica gravado com corpo, `Idempotency-Key` e
 * `If-Match`. O que se prova:
 *
 *  - "Rota a revisar" so quando o servidor acusou (`progress.needsReview`), e
 *    "Revisar a corrida" so para quem despacha;
 *  - a previa parte da revisao em vigor, com o motivo do que o servidor
 *    acusou, e diz de onde a rota parte, o que fica, o que sai (e que a
 *    sacola volta), a volta, que preco e repasse nao mudam e que o Maps/Waze
 *    do motoboy nao muda sozinho;
 *  - publicar manda `If-Match` com a base e a chave DA PREVIA; o conflito
 *    mostra o que mudou, pede OUTRA previa e nunca publica sozinho; a
 *    resposta perdida confirma com a MESMA chave;
 *  - sem roteador a revisao aplica a ordem e diz isso;
 *  - a corrida que saiu da rua fecha o painel (o painel nunca fica sobre
 *    nada);
 *  - o planejador mostra quem sai e quem fica e despacha a composicao que
 *    mostrou; se ela mudou, a frase do servidor e a lista nova, e o
 *    despacho seguinte e outro gesto (V2-U05).
 */

const { React, mount } = await loadCentral();
const { formatTime } = await import("../ui/formatters.ts");

const REPLAN_PREVIEW = `/delivery/runs/${RUN_B}/replan/preview`;
const REPLAN_APPLY = `/delivery/runs/${RUN_B}/replan/apply`;

/** Bruno na rua: entregou a 1003, a loja cancelou a 1008, falta a 1007. */
function replanSnapshot({ plan = {}, progress = {} } = {}) {
  const snapshot = dispatchSnapshot();
  const now = Date.parse(snapshot.serverNow);
  const at = (minutes) => new Date(now + minutes * 60_000).toISOString();
  const s3 = snapshot.deliveries.find((d) => d.id === "s3");
  Object.assign(s3, { status: "DELIVERED", deliveredAt: at(-4) });
  snapshot.deliveries.push({
    ...s3,
    id: "s8",
    code: "1008",
    customerName: "Cliente Oito",
    status: "CANCELLED",
    deliveredAt: null,
    routeSeq: 2,
  });
  const runB = snapshot.runs.find((run) => run.id === RUN_B);
  runB.stopIds = ["s3", "s8", "s7"];
  // A 1007 ainda esta na rua: o servidor nao deixa recolher (a corrida fica
  // em "Na rua", nao em "Recolher").
  runB.collect = {
    ...runB.collect,
    eligible: false,
    blockers: [{ code: "STOP_PENDING", deliveryId: "s7" }],
  };
  runB.plan = {
    revision: 1,
    appliedAt: at(-8),
    reason: "DISPATCH",
    receivedAt: null,
    acknowledgedAt: null,
    ackRequired: false,
    limitations: [],
    ...plan,
  };
  runB.progress = {
    planRevision: runB.plan.revision,
    reference: { kind: "STOP_COMPLETED", deliveryId: "s3", at: at(-4) },
    next: { kind: "STOP", deliveryId: "s7" },
    activeLeg: null,
    removed: [
      { deliveryId: "s8", reason: "CANCELLED", visited: false, goodsOnBoard: true },
    ],
    divergence: ["STOP_REMOVED"],
    needsReview: true,
    returnEstimate: null,
    ...progress,
  };
  return { snapshot, at };
}

function previewBody(at, over = {}) {
  return {
    previewId: "prev-1",
    runId: RUN_B,
    baseRevision: 1,
    validUntil: at(5),
    reason: "STOP_CANCELLED",
    startPoint: { kind: "STOP", deliveryId: "s3", at: at(-4) },
    planStartState: "UNCERTAIN",
    keep: [{ deliveryId: "s7", code: "1007", attemptNo: 1, sequence: 1 }],
    remove: [
      {
        deliveryId: "s8",
        code: "1008",
        reason: "CANCELLED",
        disposition: "RETURN_GOODS",
      },
    ],
    legs: [
      {
        from: { kind: "STOP", deliveryId: "s3" },
        to: { kind: "STOP", deliveryId: "s7" },
        geometry: null,
        geometrySource: "osrm",
        durationSec: 360,
        distanceMeters: 1400,
        estimateBasis: "ROUTER",
      },
      {
        from: { kind: "STOP", deliveryId: "s7" },
        to: { kind: "STORE" },
        geometry: null,
        geometrySource: "osrm",
        durationSec: 540,
        distanceMeters: 2100,
        estimateBasis: "ROUTER",
      },
    ],
    estimates: [
      { deliveryId: "s7", etaAt: at(6), promisedAt: null, lateSec: null },
    ],
    returnEtaAt: at(15),
    capacity: { stops: 1, ok: true, violations: [] },
    money: { priceChanged: false, remunerationChanged: false, notes: [] },
    routerAvailable: true,
    limitations: [],
    basisHash: "a".repeat(64),
    ...over,
  };
}

function applied(at, previewId = "prev-1") {
  return {
    ok: true,
    runId: RUN_B,
    previewId,
    revision: 2,
    appliedAt: at(0),
    planStartState: "UNCERTAIN",
    runVersion: 2,
    keep: ["s7"],
    remove: ["s8"],
  };
}

const posts = (view, path) =>
  view.requests.filter(
    (request) => request.method === "POST" && request.path === path,
  );
const snapshotReads = (view) =>
  view.requests.filter(
    (request) =>
      request.method === "GET" && request.path === "/delivery/map-snapshot",
  ).length;
const card = (view) => view.$(`.rd-run-card[data-run-id="${RUN_B}"]`);
const panel = (view) => view.$("#rd-inspector .rd-replan");
const buttonNamed = (root, name) =>
  [...(root?.querySelectorAll("button") ?? [])].find(
    (button) => text(button) === name,
  );

async function openOnRoad(view) {
  await view.click(view.$('.rd-tab[data-tone="dispatched"]'));
  await view.until(
    () => card(view)?.querySelector(".rd-run-plan"),
    "o cartao da corrida com a linha do plano",
  );
}

async function openReplan(view) {
  await openOnRoad(view);
  await view.click(buttonNamed(card(view), "Revisar a corrida"));
  await view.until(
    () => panel(view)?.querySelector(".rd-replan-keep, .rd-replan-keep-empty"),
    "a previa no painel",
  );
}

test("V3-RUN06: 'Rota a revisar' no cartao; a previa parte da revisao em vigor e diz de onde parte, o que fica, o que sai e que nada de dinheiro muda; publicar manda If-Match e a chave da previa", async (t) => {
  const { snapshot, at } = replanSnapshot();
  const view = await mount(t, {
    snapshot,
    permissions: PERMISSIONS,
    route: (request) => {
      if (request.path === REPLAN_PREVIEW) return json(previewBody(at));
      if (request.path === REPLAN_APPLY) return json(applied(at));
      return null;
    },
  });
  await openOnRoad(view);

  const line = card(view).querySelector(".rd-run-plan");
  assert.equal(
    text(line.querySelector(".rd-run-plan-chip")),
    "Rota a revisar · Uma parada saiu da corrida",
  );
  assert.ok(buttonNamed(card(view), "Revisar a corrida"));
  // A corrida da Carla (voltando, sem divergencia) nao ganha chip nenhum.
  assert.equal(
    view.$$(".rd-run-card .rd-run-plan-chip").length,
    1,
    "so a corrida que o servidor acusou",
  );

  await view.click(buttonNamed(card(view), "Revisar a corrida"));
  await view.until(() => panel(view)?.querySelector(".rd-replan-keep"), "a previa");

  const [preview] = posts(view, REPLAN_PREVIEW);
  assert.deepEqual(preview.body, { baseRevision: 1, reason: "STOP_CANCELLED" });
  assert.match(preview.key, new RegExp(`^replan\\.preview\\.${RUN_B}\\.`));
  assert.equal(posts(view, REPLAN_PREVIEW).length, 1);

  const box = panel(view);
  assert.equal(
    text(box.querySelector(".rd-replan-start")),
    `Parte de 1003 · ${formatTime(at(-4))}`,
  );
  assert.equal(
    text(box.querySelector(".rd-replan-uncertain")),
    "Posição incerta: a moto não anda no mapa até o próximo fato.",
  );
  assert.deepEqual(
    [...box.querySelectorAll(".rd-replan-keep li")].map(text),
    [`1007 chega ~${formatTime(at(6))}`],
  );
  assert.deepEqual(
    [...box.querySelectorAll(".rd-replan-remove li")].map(text),
    ["1008 foi cancelada — não vá até lá. Traga o pedido de volta."],
  );
  assert.equal(
    text(box.querySelector(".rd-replan-return")),
    `Volta à loja ~${formatTime(at(15))}`,
  );
  assert.equal(text(box.querySelector(".rd-replan-money")), "Preço e repasse não mudam.");
  assert.equal(
    text(box.querySelector(".rd-replan-maps")),
    "O Maps/Waze do motoboy não é atualizado automaticamente.",
  );
  assert.equal(
    text(box.querySelector(".rd-replan-valid")),
    `Prévia válida até ${formatTime(at(5))}`,
  );
  // No inspetor, nunca um modal sobre o mapa.
  assert.ok(!view.$('[aria-modal="true"]'), "nenhum modal");
  assert.ok(view.$(".map-test-surface"), "o mapa continua na tela");

  const readsBefore = snapshotReads(view);
  const publish = buttonNamed(box, "Publicar a rota");
  // Dois toques no mesmo quadro: uma publicacao so.
  await React.act(async () => {
    publish.click();
    publish.click();
  });
  await view.until(() => !panel(view), "o painel volta para a corrida");

  const applies = posts(view, REPLAN_APPLY);
  assert.equal(applies.length, 1, "um toque, uma publicacao");
  assert.deepEqual(applies[0].body, {
    previewId: "prev-1",
    basisHash: "a".repeat(64),
  });
  assert.equal(applies[0].key, "replan.apply.prev-1");
  assert.equal(applies[0].ifMatch, '"1"');
  await view.until(
    () => snapshotReads(view) > readsBefore,
    "a Central rele o instantaneo depois de publicar",
  );
  // O inspetor voltou para a corrida (o painel da previa saiu).
  assert.ok(view.$("#rd-inspector"), "o inspetor continua aberto na corrida");
});

test("V3-RUN08: a corrida mudou desde a previa — o painel mostra o que mudou, pede OUTRA previa e nunca publica sozinho; a nova publica com a chave dela", async (t) => {
  const { snapshot, at } = replanSnapshot();
  let previews = 0;
  let applies = 0;
  const view = await mount(t, {
    snapshot,
    permissions: PERMISSIONS,
    route: (request) => {
      if (request.path === REPLAN_PREVIEW) {
        previews += 1;
        return json(
          previewBody(at, { previewId: `prev-${previews}` }),
        );
      }
      if (request.path === REPLAN_APPLY) {
        applies += 1;
        if (applies === 1)
          return json(
            {
              statusCode: 409,
              code: "DELIVERY_RUN_REPLAN_STALE",
              message: "A corrida mudou desde a prévia.",
              changes: [
                { deliveryId: "s7", field: "status", label: "1007 foi entregue." },
                { deliveryId: "s7", field: "deliveredAt", label: "1007 foi entregue." },
              ],
              current: { planRevision: 1 },
              retry: "PREVIEW_AGAIN",
            },
            409,
          );
        return json(applied(at, "prev-2"));
      }
      return null;
    },
  });
  await openReplan(view);
  const readsBefore = snapshotReads(view);
  await view.click(buttonNamed(panel(view), "Publicar a rota"));
  await view.until(
    () => panel(view)?.querySelector('.rd-replan-notice[data-notice="stale"]'),
    "o aviso do conflito",
  );
  await view.until(
    () => posts(view, REPLAN_PREVIEW).length === 2 && panel(view)?.querySelector(".rd-replan-keep"),
    "a previa nova",
  );

  const notice = panel(view).querySelector(".rd-replan-notice");
  assert.equal(notice.getAttribute("role"), "alert");
  assert.deepEqual(
    [...notice.querySelectorAll("p, li")].map(text),
    [
      "A corrida mudou desde a prévia:",
      "1007 foi entregue.",
      "Montamos uma prévia nova. Confira e publique de novo.",
    ],
  );
  const [first, second] = posts(view, REPLAN_PREVIEW);
  assert.deepEqual(second.body, first.body, "a mesma base e o mesmo motivo");
  assert.notEqual(second.key, first.key, "outra previa, outra chave");
  assert.equal(posts(view, REPLAN_APPLY).length, 1, "o conflito nao publica sozinho");
  await view.until(
    () => snapshotReads(view) > readsBefore,
    "a Central rele a corrida",
  );

  await view.click(buttonNamed(panel(view), "Publicar a rota"));
  await view.until(() => posts(view, REPLAN_APPLY).length === 2, "a segunda publicacao");
  const [, again] = posts(view, REPLAN_APPLY);
  assert.equal(again.key, "replan.apply.prev-2");
  assert.equal(again.body.previewId, "prev-2");
});

test("sem roteador: a previa aplica so a ordem, diz isso, e a parada fica sem previsao", async (t) => {
  const { snapshot, at } = replanSnapshot();
  const view = await mount(t, {
    snapshot,
    permissions: PERMISSIONS,
    route: (request) =>
      request.path === REPLAN_PREVIEW
        ? json(
            previewBody(at, {
              routerAvailable: false,
              limitations: ["ROUTER_UNAVAILABLE", "STRAIGHT_LINE_ESTIMATE"],
              estimates: [
                { deliveryId: "s7", etaAt: null, promisedAt: null, lateSec: null },
              ],
              returnEtaAt: null,
            }),
          )
        : null,
  });
  await openReplan(view);
  const box = panel(view);
  assert.deepEqual(
    [...box.querySelectorAll(".rd-replan-limits li")].map(text),
    [
      "Sem roteador agora: a revisão aplica só a ordem; o mapa não desenha rua; entregas continuam registráveis.",
      "Tempos estimados em linha reta.",
    ],
  );
  assert.deepEqual(
    [...box.querySelectorAll(".rd-replan-keep li")].map(text),
    ["1007 sem previsão"],
  );
  assert.equal(text(box.querySelector(".rd-replan-return")), "Volta à loja sem previsão");
  assert.ok(buttonNamed(box, "Publicar a rota"), "publicar continua possivel");
});

test("resposta perdida na publicacao: 'Confirmar publicacao' repete com a MESMA chave e a mesma base", async (t) => {
  const { snapshot, at } = replanSnapshot();
  let applies = 0;
  const view = await mount(t, {
    snapshot,
    permissions: PERMISSIONS,
    route: (request) => {
      if (request.path === REPLAN_PREVIEW) return json(previewBody(at));
      if (request.path === REPLAN_APPLY) {
        applies += 1;
        if (applies === 1) throw new TypeError("rede caiu");
        return json(applied(at));
      }
      return null;
    },
  });
  await openReplan(view);
  await view.click(buttonNamed(panel(view), "Publicar a rota"));
  await view.until(
    () => buttonNamed(panel(view), "Confirmar publicação"),
    "a pergunta depois da resposta perdida",
  );
  assert.equal(
    text(panel(view).querySelector(".rd-replan-uncertain-apply")),
    "Não deu para confirmar se a rota foi publicada. Confirme de novo: ela não é publicada duas vezes.",
  );
  await view.click(buttonNamed(panel(view), "Confirmar publicação"));
  await view.until(() => !panel(view), "publicada");
  const sent = posts(view, REPLAN_APPLY);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].key, "replan.apply.prev-1");
  assert.equal(sent[1].key, sent[0].key, "a mesma chave: o servidor devolve o gravado");
  assert.equal(sent[1].ifMatch, '"1"');
  assert.equal(posts(view, REPLAN_PREVIEW).length, 1, "sem outra previa");
});

test("a corrida saiu da rua com o painel aberto — o servidor recusa a previa, a Central rele e o painel fecha com a corrida", async (t) => {
  const { snapshot } = replanSnapshot();
  const view = await mount(t, {
    snapshot,
    permissions: PERMISSIONS,
    route: (request) => {
      if (request.path !== REPLAN_PREVIEW) return null;
      // Entre o toque e a previa, a corrida saiu de `runs[]` no servidor.
      snapshot.runs = snapshot.runs.filter((run) => run.id !== RUN_B);
      return json(
        {
          statusCode: 409,
          code: "DELIVERY_RUN_NOT_ACTIVE",
          message: "A corrida não está mais na rua.",
        },
        409,
      );
    },
  });
  await openOnRoad(view);
  await view.click(buttonNamed(card(view), "Revisar a corrida"));
  await view.until(
    () => posts(view, REPLAN_PREVIEW).length === 1,
    "a previa pedida",
  );
  await view.until(() => !view.$("#rd-inspector"), "o inspetor fechou com a corrida");
  assert.ok(!view.$(".rd-replan"), "nenhum painel sobre nada");
  assert.equal(posts(view, REPLAN_APPLY).length, 0);
});

test("V2-M11: a corrida sai de `runs[]` numa releitura comum com a previa aberta — o inspetor e o painel fecham com ela, e nada e publicado", async (t) => {
  const { snapshot, at } = replanSnapshot();
  const view = await mount(t, {
    snapshot,
    permissions: PERMISSIONS,
    route: (request) =>
      request.path === REPLAN_PREVIEW ? json(previewBody(at)) : null,
  });
  await openOnRoad(view);
  await view.click(buttonNamed(card(view), "Revisar a corrida"));
  await view.until(() => view.$(".rd-replan .rd-replan-keep"), "a previa na tela");
  const reads = () =>
    view.requests.filter((request) => request.path === "/delivery/map-snapshot")
      .length;
  const before = reads();
  // Entre um toque e outro, a corrida foi recolhida em outro tablet: a
  // proxima leitura (tempo real, foco) ja nao a traz.
  snapshot.runs = snapshot.runs.filter((run) => run.id !== RUN_B);
  await view.refetch();
  await view.until(() => reads() > before, "a releitura comum");
  await view.until(() => !view.$("#rd-inspector"), "o inspetor fechou com a corrida");
  assert.ok(!view.$(".rd-replan"), "nenhum painel sobre nada");
  assert.equal(posts(view, REPLAN_APPLY).length, 0, "nada publicado");
  assert.equal(posts(view, REPLAN_PREVIEW).length, 1, "nenhuma previa nova");
});

test("sem `delivery.dispatch`: o chip avisa, mas nem o cartao nem o inspetor oferecem revisar", async (t) => {
  const { snapshot } = replanSnapshot();
  const view = await mount(t, {
    snapshot,
    permissions: PERMISSIONS.filter((key) => key !== "delivery.dispatch"),
  });
  await openOnRoad(view);
  assert.equal(
    text(card(view).querySelector(".rd-run-plan-chip")),
    "Rota a revisar · Uma parada saiu da corrida",
  );
  assert.ok(!buttonNamed(card(view), "Revisar a corrida"));
  await view.click(card(view).querySelector(".rd-run-more"));
  await view.until(() => view.$("#rd-inspector .rd-run-plan"), "o inspetor da corrida");
  assert.ok(!buttonNamed(view.$("#rd-inspector"), "Revisar a corrida"));
});

test("depois da publicacao: 'Rota publicada · ainda nao recebida no celular · ciencia pendente', e os carimbos do portal quando chegam", async (t) => {
  const { snapshot, at } = replanSnapshot({
    plan: { revision: 2, appliedAt: "", reason: "STOP_CANCELLED", ackRequired: true },
    progress: { needsReview: false, divergence: [] },
  });
  const runB = snapshot.runs.find((run) => run.id === RUN_B);
  runB.plan.appliedAt = at(-2);
  const view = await mount(t, { snapshot, permissions: PERMISSIONS });
  await openOnRoad(view);
  const status = card(view).querySelector(".rd-run-plan-status");
  assert.equal(
    text(status),
    `Rota publicada ${formatTime(at(-2))} · ainda não recebida no celular · ciência pendente`,
  );
  assert.equal(status.dataset.ack, "pending");
  assert.equal(
    status.getAttribute("title"),
    "O Maps/Waze do motoboy não é atualizado automaticamente.",
  );
  assert.ok(!card(view).querySelector(".rd-run-plan-chip"), "sem divergencia, sem chip");
  assert.ok(!buttonNamed(card(view), "Revisar a corrida"), "o cartao so oferece com divergencia");

  // O inspetor oferece revisar mesmo sem divergencia (pedido da loja).
  await view.click(card(view).querySelector(".rd-run-more"));
  await view.until(() => view.$("#rd-inspector .rd-run-plan"), "o inspetor da corrida");
  assert.ok(buttonNamed(view.$("#rd-inspector"), "Revisar a corrida"));
});

test("V2-U05: o planejador mostra quem sai e quem fica e despacha a composicao que mostrou; se ela mudou, a frase do servidor, a lista nova e outro gesto", async (t) => {
  const { snapshot } = replanSnapshot();
  let optionsCalls = 0;
  let dispatches = 0;
  const composition = () =>
    optionsCalls === 1
      ? {
          stops: [{ id: "s5", code: "1005", customerName: "Cliente Cinco" }],
          skipped: [
            {
              id: "s9",
              code: "1009",
              customerName: "Cliente Nove",
              reason: "ORDER_NOT_READY",
            },
          ],
        }
      : {
          stops: [
            { id: "s5", code: "1005", customerName: "Cliente Cinco" },
            { id: "s9", code: "1009", customerName: "Cliente Nove" },
          ],
          skipped: [],
        };
  const view = await mount(t, {
    snapshot,
    permissions: PERMISSIONS,
    route: (request) => {
      const options = /^\/delivery\/([^/]+)\/route-options$/.exec(request.path);
      if (options) {
        optionsCalls += 1;
        return json({
          deliveryId: options[1],
          computedAt: snapshot.serverNow,
          composition: composition(),
          options: [
            {
              index: 0,
              label: "Rota principal",
              geometry: [
                [-47.4, -23.5],
                [-47.41, -23.51],
              ],
              durationSec: 600,
              distanceMeters: 1800,
              source: "osrm",
              liveTraffic: false,
              congestion: "UNKNOWN",
              trafficDelaySec: null,
              deltaMinutes: 0,
            },
          ],
        });
      }
      if (/\/dispatch$/.test(request.path)) {
        dispatches += 1;
        if (dispatches === 1)
          return json(
            {
              statusCode: 409,
              code: "DELIVERY_DISPATCH_COMPOSITION_CHANGED",
              message:
                "As entregas desta saída mudaram desde que você conferiu. Confira de novo e despache.",
              current: ["s5", "s9"],
              skipped: [],
            },
            409,
          );
        return json({ ok: true, deliveryId: "s5", courierId: "courier-c", stops: [], skipped: [] });
      }
      return null;
    },
  });
  const planner = () => view.$(".rd-route-planner");
  await view.click(view.$('[data-delivery-id="s5"] .rd-btn-act'));
  await view.until(
    () => planner()?.querySelector(".rd-route-composition"),
    "a composicao no planejador",
  );
  const list = () => planner().querySelector(".rd-route-composition");
  assert.deepEqual(
    [...list().querySelectorAll("strong, li")].map(text),
    [
      "Sai nesta corrida (1 entrega)",
      "1005 Cliente Cinco",
      "Ficam na bancada",
      "1009 pedido ainda não está pronto",
    ],
  );
  const confirm = () => planner().querySelector("footer .is-primary");
  // Sem ritual de modais (5.8): a composicao e o despacho moram no proprio
  // planejador, e a recusa tambem.
  const dialogs = () => view.$$('[role="dialog"], [aria-modal="true"], dialog[open]');
  assert.equal(dialogs().length, 0, "nenhum modal para conferir a composicao");
  await view.until(() => !confirm().disabled, "o despacho liberado");
  await view.click(confirm());
  await view.until(
    () => planner()?.querySelector('.rd-route-error[role="alert"]'),
    "a frase do servidor no planejador",
  );
  assert.equal(dialogs().length, 0, "nem a recusa abre modal");
  assert.equal(
    text(planner().querySelector('.rd-route-error[role="alert"]')),
    "As entregas desta saída mudaram desde que você conferiu. Confira de novo e despache.",
  );
  await view.until(
    () => list()?.querySelectorAll("ol li").length === 2 && !confirm().disabled,
    "a lista nova, relida",
  );
  assert.equal(view.dispatches().length, 1, "nenhum despacho sozinho");
  assert.deepEqual(view.toasts, [], "a recusa fica no planejador, sem toast");

  await view.click(confirm());
  await view.until(() => view.dispatches().length === 2, "o segundo gesto");
  const [first, second] = view.dispatches();
  assert.deepEqual(first.body, { routeIndex: 0, expectedStopIds: ["s5"] });
  assert.deepEqual(second.body, { routeIndex: 0, expectedStopIds: ["s5", "s9"] });
  assert.notEqual(second.key, first.key, "outro gesto, outra chave");
});
