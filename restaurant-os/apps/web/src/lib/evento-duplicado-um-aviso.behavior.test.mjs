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
 * V2-M14 — EVENTO DUPLICADO NA CENTRAL: UM AVISO, UM ANUNCIO, NENHUMA MUTACAO
 * EXTRA (Entregas V3, incremento 7).
 *
 * A coalescencia no roteador ja esta provada (`delivery-query-invalidation`:
 * eventos repetidos viram uma invalidacao), e o portal ja nao repete a
 * frase (`rota-atualizada`). Faltava a Central: o operador publica a rota
 * nova de uma corrida e o servidor avisa `delivery.run.updated` — DUAS vezes
 * (reconexao, duas instancias da API), cada uma fora da janela de 50 ms do
 * provedor, o pior caso. Pelo roteador de verdade
 * (`invalidateOperationalQueries`) sobre o cliente da Central:
 *  - UM aviso: o "Rota publicada as HH:MM" do toast sai uma vez, na
 *    resposta do comando, e nao volta com os eventos;
 *  - UM anuncio: a linha "Rota publicada ..." do cartao aparece uma vez, e
 *    nenhuma regiao `role="status"`/`aria-live` e reescrita pelos eventos (o
 *    leitor de tela nao repete nada);
 *  - NENHUMA mutacao extra: os eventos so releem; o unico POST de publicar e
 *    o do toque;
 *  - nenhum efeito repetido no mapa: o motor recebe o MESMO `data` (o
 *    instantaneo relido e igual, e o structural sharing o preserva).
 */
const { React, mount } = await loadCentral({
  stubs: {
    "/ui/components/index.ts":
      "export function useToast() { return { push() {}, success(message) { globalThis.__toasts?.push('success:' + message); }, danger(message) { globalThis.__toasts?.push('danger:' + message); }, info(message) { globalThis.__toasts?.push('info:' + message); } }; }",
    // O motor dublado anota o `data` de cada render.
    "/components/delivery/MapboxDeliveryMap.tsx": `
      import React from 'react';
      export const MapboxDeliveryMap = React.forwardRef(function Map(props, ref) {
        React.useImperativeHandle(ref, () => ({ recenter() {} }));
        (globalThis.__mapData ??= []).push(props.data);
        return React.createElement('div', { className: 'map-test-surface' });
      });`,
  },
});
const { invalidateOperationalQueries } = await import(
  "../realtime/realtime-query-router.ts"
);

const REPLAN_PREVIEW = `/delivery/runs/${RUN_B}/replan/preview`;
const REPLAN_APPLY = `/delivery/runs/${RUN_B}/replan/apply`;

/** Bruno na rua; a loja cancelou a 1008: a corrida pede revisao. */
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

function previewBody(at) {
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
  };
}

const card = (view) => view.$(`.rd-run-card[data-run-id="${RUN_B}"]`);
const panel = (view) => view.$("#rd-inspector .rd-replan");
const buttonNamed = (root, name) =>
  [...(root?.querySelectorAll("button") ?? [])].find(
    (button) => text(button) === name,
  );

test("V2-M14: delivery.run.updated duplicado depois de publicar a rota — um aviso, um anuncio, nenhuma mutacao extra e o mapa com o mesmo dado", async (t) => {
  globalThis.__mapData = [];
  const { snapshot, runB, at } = replanSnapshot();
  const view = await mount(t, {
    snapshot,
    permissions: PERMISSIONS,
    route: (request) => {
      if (request.path === REPLAN_PREVIEW) return json(previewBody(at));
      if (request.path === REPLAN_APPLY) {
        // O servidor publica a revisao 2: e o que as releituras trazem.
        runB.plan = {
          ...runB.plan,
          revision: 2,
          reason: "OPERATOR",
          appliedAt: at(0),
        };
        runB.progress = {
          ...runB.progress,
          planRevision: 2,
          divergence: [],
          needsReview: false,
        };
        runB.version += 1;
        return json({
          ok: true,
          runId: RUN_B,
          previewId: "prev-1",
          revision: 2,
          appliedAt: at(0),
          planStartState: "UNCERTAIN",
          runVersion: runB.version,
          keep: ["s7"],
          remove: ["s8"],
        });
      }
      return null;
    },
  });
  await view.click(view.$('.rd-tab[data-tone="dispatched"]'));
  await view.until(() => card(view)?.querySelector(".rd-run-plan"), "o cartao da corrida");
  await view.click(buttonNamed(card(view), "Revisar a corrida"));
  await view.until(() => buttonNamed(panel(view), "Publicar a rota"), "a previa");
  await view.click(buttonNamed(panel(view), "Publicar a rota"));
  await view.until(() => !panel(view), "o painel fecha depois de publicar");
  await view.until(
    () => card(view)?.querySelector(".rd-run-plan-status"),
    "a linha da rota publicada no cartao",
  );
  await view.flush();

  // O estado depois do comando: um toast, um POST de publicar, uma linha.
  const published = view.toasts.filter((entry) => entry.startsWith("success:"));
  assert.equal(published.length, 1, `toasts: ${JSON.stringify(view.toasts)}`);
  assert.match(published[0], /Rota publicada/);
  const mutations = () =>
    view.requests
      .filter((request) => request.method !== "GET")
      .map((request) => `${request.method} ${request.path}`);
  const mutationsAfterCommand = mutations();
  assert.deepEqual(mutationsAfterCommand, [
    `POST ${REPLAN_PREVIEW}`,
    `POST ${REPLAN_APPLY}`,
  ]);
  const statusLine = () =>
    [...card(view).querySelectorAll(".rd-run-plan-status")].map(text);
  const lineAfterCommand = statusLine();
  assert.equal(lineAfterCommand.length, 1);
  assert.match(lineAfterCommand[0], /Rota publicada/);
  const snapshotReads = () =>
    view.requests.filter(
      (request) => request.method === "GET" && request.path === "/delivery/map-snapshot",
    ).length;
  const readsAfterCommand = snapshotReads();
  const mapDataAfterCommand = globalThis.__mapData.at(-1);

  // Toda escrita em regiao anunciada (role=status / aria-live) durante os
  // eventos: o leitor de tela repetiria o que mudasse ali.
  const announced = [];
  const observer = new view.window.MutationObserver((records) => {
    for (const record of records) {
      const target =
        record.target.nodeType === 1 ? record.target : record.target.parentElement;
      const region = target?.closest?.('[role="status"], [role="alert"], [aria-live]');
      if (region) announced.push(`${record.type}:${text(region)}`);
    }
  });
  observer.observe(view.document.body, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
  });
  t.after(() => observer.disconnect());

  // O SERVIDOR AVISA DUAS VEZES, em janelas separadas do provedor.
  for (let i = 0; i < 2; i += 1) {
    await React.act(async () =>
      invalidateOperationalQueries(["delivery.run.updated"], view.client),
    );
    await view.flush();
    await view.flush();
  }
  await view.flush();

  const reads = snapshotReads() - readsAfterCommand;
  console.log(
    `[V2-M14] ${JSON.stringify({
      toasts: view.toasts,
      mutations: mutations(),
      snapshotReadsFromEvents: reads,
      announced,
      mapRenders: globalThis.__mapData.length,
    })}`,
  );
  assert.ok(reads >= 1, "os eventos nem releram o instantaneo");
  assert.deepEqual(
    view.toasts.filter((entry) => entry.startsWith("success:")),
    published,
    "o aviso voltou com o evento",
  );
  assert.deepEqual(mutations(), mutationsAfterCommand, "o evento gerou mutacao");
  assert.deepEqual(statusLine(), lineAfterCommand, "a linha do cartao mudou ou duplicou");
  assert.deepEqual(announced, [], "regiao anunciada reescrita pelo evento");
  assert.ok(
    globalThis.__mapData.slice(globalThis.__mapData.indexOf(mapDataAfterCommand))
      .every((data) => data === mapDataAfterCommand),
    "o mapa recebeu outro `data` com o instantaneo igual",
  );
});
