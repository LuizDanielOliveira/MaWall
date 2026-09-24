import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { webWorkboxPolicy } from "../../pwa-policy.mjs";

const providerSource = readFileSync(
  new URL("../realtime/RealtimeProvider.tsx", import.meta.url),
  "utf8",
);
const viteSource = readFileSync(
  new URL("../../vite.config.ts", import.meta.url),
  "utf8",
);
const queryRouterSource = readFileSync(
  new URL("../realtime/realtime-query-router.ts", import.meta.url),
  "utf8",
);

test("realtime transport loads only for an authenticated non-support session", () => {
  const tokenGate = providerSource.indexOf("if (!socketAllowed)");
  const dynamicImport = providerSource.indexOf(
    'await import("socket.io-client")',
  );

  assert.ok(tokenGate >= 0, "authenticated token gate must exist");
  assert.match(
    providerSource,
    /Boolean\(token && user && !user\.supportSession\)/,
  );
  assert.ok(
    dynamicImport > tokenGate,
    "socket transport import must remain behind the token gate",
  );
  assert.doesNotMatch(
    providerSource,
    /import\s*\{[^}]*\bio\b[^}]*\}\s*from\s*["']socket\.io-client["']/,
  );
  assert.match(
    providerSource,
    /import type \{ Socket \} from "socket\.io-client"/,
  );
  assert.match(
    providerSource,
    /await import\("socket\.io-client"\);\s*if \(cancelled\) return;/,
  );
});

test("logout during transport loading cannot create or retain a socket", () => {
  assert.match(providerSource, /let cancelled = false/);
  assert.match(
    providerSource,
    /if \(cancelled\) \{\s*activeSocket\.disconnect\(\);\s*return;/,
  );
  assert.match(
    providerSource,
    /if \(!cancelled && socket === activeSocket\) activeSocket\.connect\(\)/,
  );

  const finalCleanup = providerSource.lastIndexOf("return () => {");
  const cancellation = providerSource.indexOf("cancelled = true", finalCleanup);
  const disposal = providerSource.indexOf("disposeSocket?.()", finalCleanup);
  assert.ok(finalCleanup >= 0 && cancellation > finalCleanup);
  assert.ok(
    disposal > cancellation,
    "cleanup must cancel before disconnecting",
  );
  assert.match(providerSource.slice(finalCleanup), /socket = null/);
});

test("dynamic loading preserves realtime lifecycle and query invalidation", () => {
  for (const event of [
    '"connect"',
    '"realtime.connected"',
    '"disconnect"',
    '"connect_error"',
    '"realtime.error"',
    '"reconnect_attempt"',
  ]) {
    assert.ok(
      providerSource.includes(event),
      `missing realtime event ${event}`,
    );
  }
  assert.match(providerSource, /activeSocket\.onAny\(handleAnyEvent\)/);
  assert.match(providerSource, /activeSocket\.offAny\(handleAnyEvent\)/);
  assert.match(
    providerSource,
    /invalidateOperationalQueries\(eventNames, queryClient\)/,
  );
  assert.match(providerSource, /window\.setTimeout\(flushInvalidations, 50\)/);
  assert.match(
    providerSource,
    /const eventsRef = useRef<RealtimeEvent\[]>\(\[]\)/,
  );
  assert.doesNotMatch(providerSource, /setEvents\(/);
  assert.match(providerSource, /scheduleEventRender\(emittedAt\)/);
  assert.match(providerSource, /1_000 - elapsed/);
  assert.match(
    providerSource,
    /window\.clearTimeout\(lastEventRenderTimerRef\.current\)/,
  );
});

test("reconnection refreshes active operational truth after missed events", () => {
  assert.match(providerSource, /let connectionNeedsResync = false/);
  assert.match(
    providerSource,
    /const handleDisconnect[\s\S]*?connectionNeedsResync = true/,
  );
  assert.match(
    providerSource,
    /const handleReconnectAttempt[\s\S]*?connectionNeedsResync = true/,
  );
  assert.match(
    providerSource,
    /if \(connectionNeedsResync\)[\s\S]*?resyncOperationalQueries\(queryClient\)/,
  );
  assert.match(queryRouterSource, /export function resyncOperationalQueries/);
  assert.match(queryRouterSource, /refetchType: "active"/);
});

test("PWA preserves the complete code graph until its last client leaves", () => {
  assert.match(viteSource, /workbox: webWorkboxPolicy/);
  assert.match(viteSource, /registerType: 'prompt'/);
  assert.deepEqual(webWorkboxPolicy.globPatterns, ['index.html', 'registerSW.js', 'theme-boot.js', 'assets/*.{js,css}']);
  assert.equal(webWorkboxPolicy.skipWaiting, false);
  assert.equal(webWorkboxPolicy.clientsClaim, false);
  assert.equal(webWorkboxPolicy.navigateFallback, undefined);
  assert.deepEqual(webWorkboxPolicy.importScripts, ['/push-sw.js']);
  assert.match(viteSource, /start_url: '\/waiter'/);
  assert.match(viteSource, /name: 'realtime-transport'/);
  assert.match(
    viteSource,
    /codeSplitting: \{ groups: \[REALTIME_TRANSPORT_CHUNK(?:, \.\.\.STUDIO_RUNTIME_CHUNKS)?\] \}/,
    "o transporte do realtime continua num chunk proprio (Rolldown: codeSplitting.groups)",
  );
});
