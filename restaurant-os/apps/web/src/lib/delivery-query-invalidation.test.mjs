import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import vm from "node:vm";
import test from "node:test";
import ts from "typescript";
import { QueryClient } from "@tanstack/react-query";

const require = createRequire(import.meta.url);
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
    require,
    setTimeout,
    ...bindings,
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
