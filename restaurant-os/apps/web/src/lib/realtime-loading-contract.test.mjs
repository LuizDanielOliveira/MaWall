import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/*
 * O QUE O COMPORTAMENTO NAO ALCANCA (auditoria de testes, item 12, fase 2,
 * continuacao). O ciclo do transporte — so com sessao, logout com o import em
 * voo, connect agendado, lote de 50 ms, pintura no maximo por segundo e a
 * ressincronizacao so depois de uma queda — e executado em
 * `realtime-transport-lifecycle.behavior.test.mjs`; a ressincronizacao so do
 * que esta observado, o chunk `realtime-transport` e a politica do Workbox,
 * em `realtime-resync-bundle.behavior.test.mjs`.
 *
 * Ficam duas perguntas de BUNDLE, que um teste em Node nao responde porque
 * carrega o modulo de qualquer jeito: o `socket.io-client` so entra por
 * `import()` (um import estatico o poria no bundle do login) e o service
 * worker e montado com a politica e o registro por pergunta. O plugin do PWA
 * nao expoe as opcoes resolvidas, entao a fiacao fica conferida no texto.
 */
const providerSource = readFileSync(
  new URL("../realtime/RealtimeProvider.tsx", import.meta.url),
  "utf8",
);
const viteSource = readFileSync(
  new URL("../../vite.config.ts", import.meta.url),
  "utf8",
);

test("realtime transport stays out of the static graph", () => {
  assert.doesNotMatch(
    providerSource,
    /import\s*\{[^}]*\bio\b[^}]*\}\s*from\s*["']socket\.io-client["']/,
  );
  assert.match(
    providerSource,
    /import type \{ Socket \} from "socket\.io-client"/,
  );
  assert.match(providerSource, /await import\("socket\.io-client"\)/);
});

test("PWA is built from the shared Workbox policy and waits for the operator", () => {
  assert.match(viteSource, /workbox: webWorkboxPolicy/);
  assert.match(viteSource, /registerType: 'prompt'/);
  assert.match(viteSource, /start_url: '\/waiter'/);
});
