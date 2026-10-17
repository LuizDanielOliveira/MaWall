import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { QueryClient } from "@tanstack/react-query";
import { loadCjs } from "./testing/load-cjs.mjs";

const require = createRequire(import.meta.url);
const operationalRefresh = loadCjs("realtime/operational-query-refresh.ts");
function load(path, bindings = {}) {
  const source = readFileSync(new URL(path, import.meta.url), "utf8");
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(output, {
    module,
    exports: module.exports,
    setTimeout,
    ...bindings,
    require: (name) => name === "./operational-query-refresh"
      ? operationalRefresh
      : (bindings.require ?? require)(name),
  });
  return module.exports;
}

test("operational echoes coalesce and leave reachability/configuration fresh", async () => {
  const timers = [];
  const { invalidateDeliveryQueries } = load(
    "../realtime/delivery-query-invalidation.ts",
    {
      setTimeout: (callback) => timers.push(callback),
    },
  );
  const client = new QueryClient();
  const operational = [
    "overview",
    "map-snapshot",
    "summary",
    "couriers",
    "route-options",
  ];
  const unchanged = ["reachability", "location", "config"];
  for (const kind of [...operational, ...unchanged])
    client.setQueryData(["delivery", kind], { id: kind });
  const first = invalidateDeliveryQueries(client);
  const echo = invalidateDeliveryQueries(client);
  assert.equal(first, echo);
  assert.equal(timers.length, 1);
  timers.shift()();
  await first;
  for (const kind of operational)
    assert.equal(
      client.getQueryState(["delivery", kind]).isInvalidated,
      true,
      kind,
    );
  for (const kind of unchanged)
    assert.equal(
      client.getQueryState(["delivery", kind]).isInvalidated,
      false,
      kind,
    );
  // A later event may have happened after the first response snapshot began.
  const later = invalidateDeliveryQueries(client);
  assert.notEqual(later, first);
  assert.equal(timers.length, 1);
  timers.shift()();
  await later;
  client.clear();
});

test("delivery event batching uses precise invalidation; settings and reconnection include geometry inputs", () => {
  let operationalCalls = 0;
  const router = load("../realtime/realtime-query-router.ts", {
    require: (name) =>
      name === "./delivery-query-invalidation"
        ? {
            invalidateDeliveryQueries: () => {
              operationalCalls += 1;
              return Promise.resolve();
            },
          }
        : require(name),
  });
  const calls = [];
  const client = {
    getQueryCache: () => ({ findAll: () => [] }),
    invalidateQueries: (filters) => {
      calls.push(Array.from(filters.queryKey));
      return Promise.resolve();
    },
  };
  router.invalidateOperationalQueries(
    ["delivery.updated", "delivery.created"],
    client,
  );
  assert.equal(operationalCalls, 1);
  assert.deepEqual(calls, [["channel-shipping"]]);
  /*
   * O RELATO DO MOTOBOY PELO LINK (18/09/2026) chega como `delivery.updated`
   * com transition `courier_report`: e assim que o painel descobre que ele
   * disse "entreguei" ou "voltei" sem esperar o poll de 30 s. O roteador
   * decide pelo PREFIXO do evento, nunca por uma lista de transitions — uma
   * lista teria deixado justamente esta de fora, e "Retorno atrasado,
   * confirmar" apareceria minutos depois do carimbo.
   */
  operationalCalls = 0;
  calls.length = 0;
  router.invalidateOperationalQueries(["delivery.updated"], client, {
    transition: "courier_report",
  });
  assert.equal(operationalCalls, 1);
  assert.deepEqual(calls, [["channel-shipping"]]);
  assert.doesNotMatch(
    readFileSync(
      new URL("../realtime/realtime-query-router.ts", import.meta.url),
      "utf8",
    ),
    /transition/,
    "filtrar por transition faria o relato do motoboy chegar so no proximo poll",
  );
  calls.length = 0;
  router.invalidateOperationalQueries("settings.updated", client);
  assert.ok(calls.some((key) => key[0] === "delivery"));
  calls.length = 0;
  router.resyncOperationalQueries(client);
  assert.ok(calls.some((key) => key[0] === "delivery"));
  assert.ok(calls.some((key) => key[0] === "channel-shipping"));
});

/*
 * UM GPS NAO INVALIDA O APLICATIVO INTEIRO (26/09/2026).
 *
 * `courier.position` e a batida do portal, a cada 30 s por entregador. Antes
 * ele nao casava com prefixo nenhum e nao invalidava NADA (a posicao real so
 * chegava no poll seguinte). O conserto nao pode ser trata-lo como evento de
 * entrega: isso refaria overview, summary e a cotacao do roteirizador a cada
 * quarteirao. Posicao refaz o instantaneo do mapa e a lista de entregadores —
 * e so isso, coalescido numa janela mais larga porque GPS chega em rajada.
 */
test("courier.position refaz so mapa e entregadores; um lote com entrega refaz o operacional", () => {
  let operationalCalls = 0;
  let positionCalls = 0;
  const router = load("../realtime/realtime-query-router.ts", {
    require: (name) =>
      name === "./delivery-query-invalidation"
        ? {
            invalidateDeliveryQueries: () => {
              operationalCalls += 1;
              return Promise.resolve();
            },
            invalidateCourierPositionQueries: () => {
              positionCalls += 1;
              return Promise.resolve();
            },
          }
        : require(name),
  });
  const calls = [];
  const client = {
    getQueryCache: () => ({ findAll: () => [] }),
    invalidateQueries: (filters) => {
      calls.push(Array.from(filters.queryKey));
      return Promise.resolve();
    },
  };
  router.invalidateOperationalQueries(["courier.position"], client);
  assert.equal(positionCalls, 1);
  assert.equal(operationalCalls, 0, "GPS nao refaz overview/summary/cotacao");
  assert.deepEqual(calls, [], "GPS nao toca channel-shipping nem nada fora do delivery");

  // Posicao e entrega no MESMO lote: o operacional ja cobre mapa e
  // entregadores; a invalidacao estreita nao roda por cima.
  positionCalls = 0;
  operationalCalls = 0;
  router.invalidateOperationalQueries(
    ["courier.position", "delivery.updated"],
    client,
  );
  assert.equal(operationalCalls, 1);
  assert.equal(positionCalls, 0);
});

test("a invalidacao de posicao alcanca so map-snapshot e couriers, coalescida", async () => {
  const timers = [];
  const { invalidateCourierPositionQueries, invalidateDeliveryQueries } = load(
    "../realtime/delivery-query-invalidation.ts",
    {
      setTimeout: (callback, delay) => timers.push({ callback, delay }),
    },
  );
  const client = new QueryClient();
  for (const kind of [
    "overview",
    "map-snapshot",
    "summary",
    "couriers",
    "route-options",
    "reachability",
  ])
    client.setQueryData(["delivery", kind], { id: kind });
  const first = invalidateCourierPositionQueries(client);
  const burst = invalidateCourierPositionQueries(client);
  assert.equal(first, burst, "a rajada coalesce numa invalidacao");
  assert.equal(timers.length, 1);
  assert.ok(timers[0].delay >= 250, "GPS coalesce numa janela mais larga que a de entrega");
  // A fila de posicao e a fila operacional sao independentes: uma entrega no
  // meio da rajada nao espera a janela do GPS.
  const operational = invalidateDeliveryQueries(client);
  assert.notEqual(operational, first);
  assert.equal(timers.length, 2);
  timers.shift().callback();
  await first;
  for (const kind of ["map-snapshot", "couriers"])
    assert.equal(client.getQueryState(["delivery", kind]).isInvalidated, true, kind);
  for (const kind of ["overview", "summary", "route-options", "reachability"])
    assert.equal(client.getQueryState(["delivery", kind]).isInvalidated, false, kind);
  timers.shift().callback();
  await operational;
  client.clear();
});
