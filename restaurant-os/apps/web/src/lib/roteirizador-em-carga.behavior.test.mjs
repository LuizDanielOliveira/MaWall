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
 * V3-PER11 — ROTEIRIZADOR EM CARGA E PLANO OBSOLETO VOLTANDO TARDE
 * (Entregas V3, incremento 7), do lado da Central.
 *
 * A previa do replanejamento e calculada pelo roteirizador no servidor; em
 * carga ela demora. O cenario: o operador pede a previa da corrida de Bruno
 * (base: revisao 1); enquanto ela calcula, OUTRO plano e publicado (a
 * releitura traz a revisao 2); a previa da revisao 1 volta tarde.
 *
 * O que se prova:
 *  - enquanto o roteirizador calcula, a Central responde: a busca filtra a
 *    fila, as abas trocam, nada alem do painel fica ocupado;
 *  - a previa obsoleta e DESCARTADA na chegada: o botao "Publicar a rota"
 *    nao aparece para ela, o painel diz que outro plano foi publicado e pede
 *    a previa da revisao em vigor;
 *  - so a previa nova publica, com `If-Match` da revisao 2.
 * A outra metade (o servidor nao prende comando enquanto o roteirizador
 * calcula, e recusa a aplicacao obsoleta sem escrever) esta em
 * `services/api/src/delivery/delivery-run-replan.integration.spec.ts`.
 */
const { React, mount } = await loadCentral();

const REPLAN_PREVIEW = `/delivery/runs/${RUN_B}/replan/preview`;
const REPLAN_APPLY = `/delivery/runs/${RUN_B}/replan/apply`;

function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Bruno na rua: entregou a 1003, a loja cancelou a 1008, falta a 1007. */
function replanSnapshot() {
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
  };
  runB.progress = {
    planRevision: 1,
    reference: { kind: "STOP_COMPLETED", deliveryId: "s3", at: at(-4) },
    next: { kind: "STOP", deliveryId: "s7" },
    activeLeg: null,
    removed: [
      { deliveryId: "s8", reason: "CANCELLED", visited: false, goodsOnBoard: true },
    ],
    divergence: ["STOP_REMOVED"],
    needsReview: true,
    returnEstimate: null,
  };
  return { snapshot, runB, at };
}

function previewBody(at, over) {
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
      { deliveryId: "s8", code: "1008", reason: "CANCELLED", disposition: "RETURN_GOODS" },
    ],
    legs: [],
    estimates: [{ deliveryId: "s7", etaAt: at(6), promisedAt: null, lateSec: null }],
    returnEtaAt: at(15),
    capacity: { stops: 1, ok: true, violations: [] },
    money: { priceChanged: false, remunerationChanged: false, notes: [] },
    routerAvailable: true,
    limitations: [],
    basisHash: "a".repeat(64),
    ...over,
  };
}

const card = (view) => view.$(`.rd-run-card[data-run-id="${RUN_B}"]`);
const panel = (view) => view.$("#rd-inspector .rd-replan");
const buttonNamed = (root, name) =>
  [...(root?.querySelectorAll("button") ?? [])].find(
    (button) => text(button) === name,
  );

test("V3-PER11: a previa da revisao 1 volta tarde, depois de outro plano publicado — descartada na chegada; a Central responde enquanto o roteirizador calcula; so a previa nova publica", async (t) => {
  const { snapshot, runB, at } = replanSnapshot();
  const late = deferred();
  const fresh = deferred();
  const previews = [];
  const view = await mount(t, {
    snapshot,
    permissions: PERMISSIONS,
    route: (request) => {
      if (request.path === REPLAN_PREVIEW) {
        previews.push(request.body);
        // O roteirizador em carga: a primeira previa (revisao 1) so volta
        // quando o teste manda; a segunda tambem, para o teste ver o painel
        // ENTRE as duas.
        if (previews.length === 1)
          return late.promise.then(() =>
            json(previewBody(at, { previewId: "prev-velha", baseRevision: 1 })),
          );
        return fresh.promise.then(() =>
          json(
            previewBody(at, {
              previewId: "prev-nova",
              baseRevision: request.body.baseRevision,
              basisHash: "b".repeat(64),
            }),
          ),
        );
      }
      if (request.path === REPLAN_APPLY)
        return json({
          ok: true,
          runId: RUN_B,
          previewId: "prev-nova",
          revision: 3,
          appliedAt: at(0),
          planStartState: "UNCERTAIN",
          runVersion: 3,
          keep: ["s7"],
          remove: ["s8"],
        });
      return null;
    },
  });
  await view.click(view.$('.rd-tab[data-tone="dispatched"]'));
  await view.until(() => card(view)?.querySelector(".rd-run-plan"), "o cartao da corrida");
  await view.click(buttonNamed(card(view), "Revisar a corrida"));
  await view.until(() => panel(view)?.querySelector(".rd-replan-loading"), "a previa calculando");
  assert.deepEqual(previews, [{ baseRevision: 1, reason: "STOP_CANCELLED" }]);

  // A CENTRAL RESPONDE enquanto o roteirizador calcula: so o painel esta
  // ocupado, as abas trocam e a busca filtra a fila.
  assert.deepEqual(
    view.$$('[aria-busy="true"]').map((element) => element.className),
    ["rd-replan"],
    "algo alem do painel ficou ocupado",
  );
  await view.click(view.$('.rd-tab[data-tone="pending"]'));
  const search = view.$('input[type="search"]');
  const setter = Object.getOwnPropertyDescriptor(
    view.window.HTMLInputElement.prototype,
    "value",
  ).set;
  await React.act(async () => {
    setter.call(search, "1005");
    search.dispatchEvent(new view.window.Event("input", { bubbles: true }));
  });
  await view.flush();
  assert.deepEqual(
    view.$$(".rd-page [data-delivery-id]").map((row) => row.getAttribute("data-delivery-id")),
    ["s5"],
    "a busca nao filtrou a fila com a previa em calculo",
  );
  await React.act(async () => {
    setter.call(search, "");
    search.dispatchEvent(new view.window.Event("input", { bubbles: true }));
  });
  await view.click(view.$('.rd-tab[data-tone="dispatched"]'));
  await view.until(() => panel(view), "o painel continua com a corrida");

  // OUTRO PLANO E PUBLICADO: a releitura traz a revisao 2 da corrida.
  runB.plan = { ...runB.plan, revision: 2, reason: "OPERATOR", appliedAt: at(-1) };
  runB.progress = { ...runB.progress, planRevision: 2 };
  runB.version += 1;
  await view.refetch();

  // A PREVIA DA REVISAO 1 VOLTA TARDE.
  late.resolve();
  await view.flush();
  await view.flush();
  // (Booleano antes do `assert`: o diff de um no do jsdom percorre a janela.)
  assert.equal(
    Boolean(buttonNamed(panel(view), "Publicar a rota")),
    false,
    "a previa obsoleta ficou publicavel",
  );
  await view.until(() => previews.length === 2, "a previa da revisao em vigor");
  assert.deepEqual(previews[1], { baseRevision: 2, reason: "STOP_CANCELLED" });
  assert.equal(
    panel(view).querySelector(".rd-replan-notice")?.getAttribute("data-notice"),
    "conflict",
    "o painel nao disse que outro plano foi publicado",
  );

  // A previa nova chega e so ela publica, com a base dela.
  fresh.resolve();
  await view.until(() => buttonNamed(panel(view), "Publicar a rota"), "a previa nova");
  await view.click(buttonNamed(panel(view), "Publicar a rota"));
  await view.until(() => !panel(view), "o painel fecha depois de publicar");
  const applies = view.requests.filter(
    (request) => request.method === "POST" && request.path === REPLAN_APPLY,
  );
  assert.equal(applies.length, 1);
  assert.equal(applies[0].body.previewId, "prev-nova");
  assert.equal(applies[0].ifMatch, '"2"');
});
