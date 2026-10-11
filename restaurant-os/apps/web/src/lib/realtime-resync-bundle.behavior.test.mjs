import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { webWorkboxPolicy } from "../../pwa-policy.mjs";
import { loadCjs } from "./testing/load-cjs.mjs";

/*
 * A RESSINCRONIZACAO REFAZ SO O QUE ESTA NA TELA, E O TRANSPORTE TEM CHUNK
 * PROPRIO — executados (auditoria de testes, item 12, fase 2, continuacao).
 *
 * `realtime-loading-contract.test.mjs` procurava `refetchType: "active"` no
 * roteador e `name: 'realtime-transport'` / `codeSplitting: { groups: [...] }`
 * no texto do `vite.config.ts`. Aqui o roteador real roda sobre um
 * QueryClient real (a consulta observada e refeita; a que ninguem observa so
 * fica velha, para ser lida quando voltar), e o proprio Vite carrega a config
 * do painel: o grupo `realtime-transport` existe e pega os modulos do
 * socket.io e do engine.io, e nada do app. A politica do Workbox continua
 * conferida pelos valores, como estava.
 */
const require = createRequire(import.meta.url);
const { QueryClient, QueryObserver } = require("@tanstack/react-query");
const router = loadCjs("realtime/realtime-query-router.ts", {
  stubs: {
    "./delivery-query-invalidation": {
      invalidateDeliveryQueries: () => Promise.resolve(),
      invalidateCourierPositionQueries: () => Promise.resolve(),
    },
  },
});

test("depois de uma queda, so a consulta observada e refeita; a outra fica velha", async () => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  });
  const fetched = { tables: 0, orders: 0 };
  const observer = new QueryObserver(client, {
    queryKey: ["tables"],
    queryFn: async () => {
      fetched.tables += 1;
      return [];
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  try {
    await client.fetchQuery({
      queryKey: ["orders"],
      queryFn: async () => {
        fetched.orders += 1;
        return [];
      },
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const before = { ...fetched };

    router.resyncOperationalQueries(client);
    await new Promise((resolve) => setTimeout(resolve, 0));

    assert.equal(
      fetched.tables,
      before.tables + 1,
      "a tela aberta volta ao servidor na hora",
    );
    assert.equal(
      fetched.orders,
      before.orders,
      "o que ninguem observa nao sai pela rede agora",
    );
    assert.equal(
      client.getQueryState(["orders"]).isInvalidated,
      true,
      "mas fica marcada para a proxima leitura",
    );
  } finally {
    unsubscribe();
    client.clear();
  }
});

test("o transporte do tempo real sai num chunk proprio, que so leva socket.io e engine.io", async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  // No Windows o import() do ESM so aceita URL file://, nao `C:\...`.
  const { loadConfigFromFile } = await import(
    pathToFileURL(require.resolve("vite")).href
  );
  const { config } = await loadConfigFromFile(
    { command: "build", mode: "production" },
    `${root}vite.config.ts`,
    root,
    "silent",
  );
  const groups =
    config.build?.rolldownOptions?.output?.codeSplitting?.groups ?? [];
  const transport = groups.filter(
    (group) => group.name === "realtime-transport",
  );
  assert.equal(transport.length, 1);
  const takes = (id) => transport[0].test.test(id);
  for (const id of [
    "/app/node_modules/socket.io-client/build/esm/index.js",
    "/app/node_modules/engine.io-client/build/esm/socket.js",
    "/app/node_modules/@socket.io/component-emitter/lib/esm/index.js",
    "C:\\app\\node_modules\\socket.io-parser\\build\\esm\\index.js",
  ]) {
    assert.equal(takes(id), true, id);
  }
  for (const id of [
    "/app/src/realtime/RealtimeProvider.tsx",
    "/app/node_modules/react/index.js",
  ]) {
    assert.equal(takes(id), false, id);
  }
});

test("o service worker guarda o grafo inteiro e so troca quando o ultimo cliente sai", () => {
  assert.deepEqual(webWorkboxPolicy.globPatterns, [
    "index.html",
    "registerSW.js",
    "theme-boot.js",
    "assets/*.{js,css}",
  ]);
  assert.equal(webWorkboxPolicy.skipWaiting, false);
  assert.equal(webWorkboxPolicy.clientsClaim, false);
  assert.equal(webWorkboxPolicy.navigateFallback, null);
  assert.deepEqual(webWorkboxPolicy.importScripts, ["/push-sw.js"]);
});
