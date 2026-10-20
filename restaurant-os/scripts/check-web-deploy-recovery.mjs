#!/usr/bin/env node
/**
 * Real Chromium, Vite dynamic imports and the web app's real PWA policy.
 * The HTTP origin switches A -> B -> C and stops serving old hashed assets.
 * This reduced fixture imports the production recovery/lazy/error components;
 * it is not a backend, payment, full app, or physical iPhone certification.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { dirname, extname, resolve, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  availablePort, captureOutput, CdpClient, launchBrowser, requestJson,
  waitForBrowserJson,
} from "./check-web-browser-quality.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const webRoot = resolve(root, "apps/web");
const fixtureRoot = resolve(webRoot, "test-fixtures/deploy-recovery");
const webRequire = createRequire(resolve(webRoot, "package.json"));
const releases = { A: "a".repeat(40), B: "b".repeat(40), C: "c".repeat(40) };
const pause = ms => new Promise(done => setTimeout(done, ms));
const timeout = 12_000;
const commandOption = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const reportPath = resolve(root, commandOption("report") ?? ".tmp/web-deploy-recovery.json");
const baselineRef = commandOption("baseline-ref");
const legacyRef = commandOption("legacy-ref");

/** Compile actual historical source without checking it out over current work. */
async function historicalSource(directory, ref) {
  const snapshotRoot = resolve(directory, "historical-web");
  const files = [
    "vite.config.ts", "src/lib/public-config-fingerprint.mjs",
    "src/lib/stale-bundle-recovery.ts", "src/lib/retryable-lazy.ts",
    "src/lib/client-error-telemetry.ts",
    "src/components/errors/SafeErrorBoundary.tsx",
    "src/components/errors/safe-error-boundary.css",
  ];
  const fingerprints = {};
  for (const file of files) {
    let source = execFileSync("git", ["show", `${ref}:restaurant-os/apps/web/${file}`], { cwd: root, encoding: "utf8" });
    fingerprints[file] = createHash("sha256").update(source).digest("hex");
    if (file === "vite.config.ts") {
      for (const dependency of ["@vitejs/plugin-react", "vite", "vite-plugin-pwa"]) {
        source = source.replace(`from '${dependency}'`, `from ${JSON.stringify(pathToFileURL(webRequire.resolve(dependency)).href)}`);
      }
      source = source.replaceAll("createRequire(import.meta.url)", `createRequire(${JSON.stringify(resolve(webRoot, "package.json"))})`);
    }
    const path = resolve(snapshotRoot, file);
    await mkdir(dirname(path), { recursive: true }); await writeFile(path, source);
  }
  const fixture = resolve(snapshotRoot, "test-fixtures/deploy-recovery");
  await mkdir(fixture, { recursive: true });
  for (const file of await readdir(fixtureRoot)) await writeFile(resolve(fixture, file), await readFile(resolve(fixtureRoot, file)));
  const commit = execFileSync("git", ["rev-parse", `${ref}^{commit}`], { cwd: root, encoding: "utf8" }).trim();
  return { webRoot: snapshotRoot, fixtureRoot: fixture, fingerprints, ref, commit };
}

async function evaluate(cdp, expression) {
  let timer;
  const response = await Promise.race([
    cdp.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }),
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("BROWSER_EVALUATION_TIMEOUT")), 15_000); }),
  ]).finally(() => clearTimeout(timer));
  if (response.exceptionDetails) throw new Error(`BROWSER_EVALUATION:${response.exceptionDetails.text}:${response.result?.description}`);
  return response.result?.value;
}

async function until(cdp, expression, label, limit = timeout) {
  const deadline = Date.now() + limit;
  let lastError;
  while (Date.now() < deadline) {
    try { const value = await evaluate(cdp, expression); if (value) return value; }
    catch (error) { lastError = error.message; }
    await pause(50);
  }
  const state = await evaluate(cdp, `({url:location.href,text:document.body?.innerText?.slice(0,900)})`).catch(() => null);
  throw new Error(`${label}:${JSON.stringify({ state, lastError })}`);
}

async function tap(cdp, selector) {
  const point = await evaluate(cdp, `(() => {
    const element = document.querySelector(${JSON.stringify(selector)});
    if (!element) throw new Error('CONTROL_MISSING');
    element.scrollIntoView({block:'center'});
    const rect=element.getBoundingClientRect(), x=rect.x+rect.width/2, y=rect.y+rect.height/2;
    if (!element.contains(document.elementFromPoint(x,y))) throw new Error('CONTROL_OBSCURED');
    return {x,y};
  })()`);
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", clickCount: 1, ...point });
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...point });
}

async function state(cdp) {
  return evaluate(cdp, `({
    release:document.querySelector('h1[data-release]')?.dataset.release,
    screen:document.querySelector('[data-screen]')?.dataset.screen,
    screenRelease:document.querySelector('[data-screen]')?.dataset.release,
    draft:document.querySelector('#draft')?.value,
    error:Boolean(document.querySelector('[role="alert"]')),
    controller:Boolean(navigator.serviceWorker?.controller),
    url:location.href
  })`);
}

async function buildReleases(directory, sources = { webRoot, fixtureRoot }, only = Object.keys(releases)) {
  const { build, loadConfigFromFile } = await import(pathToFileURL(webRequire.resolve("vite")).href);
  const previousCwd = process.cwd();
  const priorSha = process.env.APP_GIT_SHA;
  const priorPlatformSha = process.env.RAILWAY_GIT_COMMIT_SHA;
  const outputs = {};
  try {
    delete process.env.RAILWAY_GIT_COMMIT_SHA;
    for (const [name, sha] of Object.entries(releases)) {
      if (!only.includes(name)) continue;
      const outputParent = resolve(directory, name);
      await mkdir(outputParent, { recursive: true });
      process.chdir(outputParent); // The production manifest transform reads cwd/dist.
      process.env.APP_GIT_SHA = sha;
      const configPath = resolve(sources.webRoot, "vite.config.ts");
      // Native TS stripping avoids rebundling Vite/PWA themselves after their
      // imports were redirected to the existing pinned dependency tree.
      const loaded = sources.ref
        ? { config: (await import(`${pathToFileURL(configPath).href}?release=${name}`)).default({ command: "build", mode: "production" }) }
        : await loadConfigFromFile({ command: "build", mode: "production" }, configPath);
      assert.ok(loaded, "the production Vite config must load");
      // These plugins require the COMPLETE app's fonts/catalog/module graph.
      // Ownership remains verified by the real app build and bundle budget;
      // none changes SW/recovery policy. Retain every other production plugin.
      const omitted = new Set(["html-font-preload", "html-locale-modulepreload", "html-locale-preload", "lazy-boundary-ownership"]);
      const plugins = loaded.config.plugins.filter(plugin => !omitted.has(plugin?.name));
      const reactRoot = resolve(webRoot, "node_modules/react");
      const reactDomRoot = resolve(webRoot, "node_modules/react-dom");
      await build({
        ...loaded.config, configFile: false, root: sources.fixtureRoot, envDir: outputParent,
        publicDir: resolve(webRoot, "public"), plugins, logLevel: "error",
        resolve: { ...loaded.config.resolve, alias: [
          ...(loaded.config.resolve?.alias ?? []),
          { find: "react", replacement: reactRoot },
          { find: "react-dom", replacement: reactDomRoot },
          { find: "i18next", replacement: webRequire.resolve("i18next") },
          { find: "react-i18next", replacement: webRequire.resolve("react-i18next") },
        ] },
        build: {
          ...loaded.config.build, target: "es2022", emptyOutDir: true,
          outDir: resolve(outputParent, "dist"),
        },
      });
      outputs[name] = resolve(outputParent, "dist");
    }
  } finally {
    process.chdir(previousCwd);
    if (priorSha === undefined) delete process.env.APP_GIT_SHA; else process.env.APP_GIT_SHA = priorSha;
    if (priorPlatformSha === undefined) delete process.env.RAILWAY_GIT_COMMIT_SHA; else process.env.RAILWAY_GIT_COMMIT_SHA = priorPlatformSha;
  }
  return outputs;
}

async function origin(outputs, { worker = true } = {}) {
  let release = "A", offline = false;
  const requests = [];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const record = { path: url.pathname + url.search, release, status: 0, destination: request.headers["sec-fetch-dest"] ?? null };
    requests.push(record);
    if (offline) { record.status = "NETWORK_FAILURE"; response.destroy(); return; }
    // Workbox fetchOptions can turn navigation into a fetch whose destination
    // is empty. Serve SPA routes by path like Caddy, not by browser headers.
    const isDocument = request.headers["sec-fetch-dest"] === "document"
      || url.pathname === "/api/app-recovery" || url.pathname.startsWith("/app/");
    const requested = isDocument ? "index.html" : decodeURIComponent(url.pathname).replace(/^\//, "");
    const path = resolve(outputs[release], requested || "index.html");
    const scoped = relative(outputs[release], path);
    if (scoped.startsWith(`..${sep}`) || scoped === "..") { response.writeHead(400).end(); return; }
    try {
      let body = await readFile(path);
      if (requested === "index.html" && !worker) {
        body = Buffer.from(body.toString().replace(/<script\b[^>]*src=["']\/registerSW\.js["'][^>]*><\/script>/g, ""));
      }
      const type = ({ ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".webmanifest": "application/manifest+json" })[extname(path)] ?? "application/octet-stream";
      record.status = 200;
      response.writeHead(200, { "content-type": type, "cache-control": /\/assets\//.test(url.pathname) ? "public,max-age=31536000,immutable" : "no-store" }).end(body);
    } catch {
      record.status = 404;
      response.writeHead(404, { "content-type": "text/plain", "cache-control": "no-store" }).end("Asset absent from this release");
    }
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${server.address().port}`, requests,
    publish(value) { release = value; }, offline(value) { offline = value; },
    close: () => { server.closeAllConnections(); return new Promise(done => server.close(done)); },
  };
}

async function open(browserUrl, url) {
  const target = await requestJson(`${browserUrl}/json/new?about:blank`, { method: "PUT" });
  const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
  const workerErrors = [];
  const workerVersions = new Map();
  cdp.socket.addEventListener("message", event => {
    const message = JSON.parse(String(event.data));
    if (message.method === "ServiceWorker.workerErrorReported") workerErrors.push(message.params.errorMessage);
    if (message.method === "ServiceWorker.workerVersionUpdated") {
      for (const version of message.params.versions) workerVersions.set(version.versionId, version);
    }
  });
  await Promise.all([cdp.send("Page.enable"), cdp.send("Runtime.enable"), cdp.send("Network.enable"), cdp.send("ServiceWorker.enable")]);
  await cdp.send("Page.navigate", { url });
  return { cdp, workerErrors, workerVersions, close: async () => { cdp.close(); await fetch(`${browserUrl}/json/close/${target.id}`).catch(() => {}); } };
}

async function waitRelease(cdp, release) {
  return until(cdp, `document.querySelector('h1[data-release]')?.dataset.release === ${JSON.stringify(releases[release])}`, `RELEASE_${release}_NOT_READY`);
}

async function writeDraft(cdp, text) {
  await tap(cdp, "#draft");
  await cdp.send("Input.insertText", { text });
}

async function seedData(cdp) {
  await evaluate(cdp, `(async () => {
    document.cookie='fixture_session=preserved;path=/;SameSite=Lax';
    localStorage.setItem('fixture-cart', JSON.stringify({item:'fixture-item',quantity:2}));
    sessionStorage.setItem('fixture-session', 'preserved');
    await new Promise((resolve,reject) => {
      const request=indexedDB.open('fixture-offline',1);
      request.onupgradeneeded=() => request.result.createObjectStore('pending');
      request.onerror=()=>reject(request.error);
      request.onsuccess=()=>{const db=request.result,tx=db.transaction('pending','readwrite');
        tx.objectStore('pending').put({id:'fixture-command',status:'pending'},'command');
        tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error);};
    });
  })()`);
}

async function verifyData(cdp) {
  const result = await evaluate(cdp, `(async () => ({
    cookie:document.cookie.includes('fixture_session=preserved'),
    cart:JSON.parse(localStorage.getItem('fixture-cart')),
    session:sessionStorage.getItem('fixture-session'),
    pending:await new Promise((resolve,reject)=>{const request=indexedDB.open('fixture-offline',1);
      request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result;
        const read=db.transaction('pending').objectStore('pending').get('command');
        read.onsuccess=()=>{db.close();resolve(read.result)};read.onerror=()=>reject(read.error);};})
  }))()`);
  assert.deepEqual(result, { cookie: true, cart: { item: "fixture-item", quantity: 2 }, session: "preserved", pending: { id: "fixture-command", status: "pending" } });
  return result;
}

async function updateWorker(cdp) {
  return evaluate(cdp, `(async () => {
    const registration=await navigator.serviceWorker.ready, prior=registration.active;
    await registration.update();
    const start=Date.now();
    while(Date.now()-start<12000){
      if(registration.waiting || (registration.active!==prior && registration.active?.state==='activated'))
        return {waiting:Boolean(registration.waiting),controller:Boolean(navigator.serviceWorker.controller)};
      await new Promise(resolve=>setTimeout(resolve,50));
    }
    throw new Error('WORKER_UPDATE_NOT_OBSERVED');
  })()`);
}

async function screen(cdp, name, release) {
  await tap(cdp, `[data-open="${name}"]`);
  await until(cdp, `Boolean(document.querySelector('[data-screen="${name}"]') || document.querySelector('[role="alert"]') || document.querySelector('h1[data-release]')?.dataset.release !== ${JSON.stringify(releases[release])})`, "SCREEN_DID_NOT_SETTLE");
  const observed = await state(cdp);
  assert.equal(observed.release, releases[release], "an open document must not silently change release");
  assert.equal(observed.screenRelease, releases[release], `unvisited ${name} must use its document's release`);
  assert.equal(observed.screen, name);
  assert.equal(observed.error, false);
  return observed;
}

async function keptOpenScenario(browserUrl, outputs, run) {
  const server = await origin(outputs);
  const tabs = [];
  run.requests = server.requests;
  try {
    const a = await open(browserUrl, `${server.url}/app/fixture`); tabs.push(a);
    await waitRelease(a.cdp, "A");
    await evaluate(a.cdp, `navigator.serviceWorker.ready.then(() => true)`);
    // Start controlled, before entering any data; this setup reload is recorded.
    await a.cdp.send("Page.reload"); await waitRelease(a.cdp, "A");
    await until(a.cdp, `Boolean(navigator.serviceWorker.controller)`, "A_NOT_CONTROLLED");
    await seedData(a.cdp); await writeDraft(a.cdp, "Draft A must remain");
    const documentsBefore = server.requests.filter(item => item.destination === "document").length;
    server.publish("B"); run.updateB = await updateWorker(a.cdp);
    run.aAfterB = await screen(a.cdp, "alpha", "A");
    assert.equal(run.aAfterB.draft, "Draft A must remain");
    assert.equal(server.requests.filter(item => item.destination === "document").length, documentsBefore, "publishing/navigating a lazy area cannot reload an active document");
    const b = await open(browserUrl, `${server.url}/app/fixture`); tabs.push(b);
    await waitRelease(b.cdp, "B"); await writeDraft(b.cdp, "Draft B must remain");
    server.publish("C"); run.updateC = await updateWorker(b.cdp);
    run.bAfterC = await screen(b.cdp, "beta", "B");
    assert.equal(run.bAfterC.draft, "Draft B must remain");
    run.aAfterC = await screen(a.cdp, "beta", "A");
    server.offline(true);
    await a.cdp.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    run.offlineA = await screen(a.cdp, "gamma", "A");
    assert.equal(run.offlineA.draft, "Draft A must remain");
    // A new offline document must get the ACTIVE worker's coherent A graph,
    // never last-seen network HTML C with unavailable C assets.
    const offline = await open(browserUrl, `${server.url}/app/offline`); tabs.push(offline);
    await waitRelease(offline.cdp, "A");
    run.offlineDocument = await screen(offline.cdp, "alpha", "A");
    await a.cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    server.offline(false);
    const c = await open(browserUrl, `${server.url}/app/fixture`); tabs.push(c);
    await waitRelease(c.cdp, "C"); run.onlineC = await state(c.cdp);
    run.retainedData = await verifyData(a.cdp);
    assert.equal(server.requests.filter(item => item.status === 404 && /\/assets\//.test(item.path)).length, 0, "full precache must serve old hashed chunks without trying absent server assets");
    const runtimeErrors = tabs.flatMap(tab => tab.workerErrors).filter(item =>
      /Uncaught|(?:Type|Reference|Syntax)Error|non-precached-url/.test(item.errorMessage));
    assert.equal(runtimeErrors.length, 0, "service worker startup/runtime must have no hidden exception");
  } finally {
    run.workerErrors = tabs.flatMap(tab => tab.workerErrors);
    for (const tab of tabs) await tab.close(); await server.close();
  }
}

async function explicitRecoveryScenario(browserUrl, outputs, run, offlineFirst) {
  const server = await origin(outputs, { worker: false });
  let tab;
  run.requests = server.requests;
  try {
    tab = await open(browserUrl, `${server.url}/app/fixture`);
    const cdp = tab.cdp;
    await waitRelease(cdp, "A");
    assert.equal((await state(cdp)).controller, false, "the cache-loss scenario must really have no controller");
    await seedData(cdp); await writeDraft(cdp, "Do not erase my note");
    const documentCount = server.requests.filter(item => item.destination === "document").length;
    server.publish("B");
    if (offlineFirst) {
      server.offline(true);
      await cdp.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
    }
    await tap(cdp, '[data-open="alpha"]');
    await until(cdp, `Boolean(document.querySelector('[role="alert"]') || document.querySelector('h1[data-release]')?.dataset.release !== ${JSON.stringify(releases.A)})`, "MISSING_CHUNK_NOT_SETTLED");
    run.beforeRetry = await state(cdp);
    assert.equal(run.beforeRetry.release, releases.A, "chunk failure must not automatically reload a form");
    assert.equal(run.beforeRetry.draft, "Do not erase my note");
    assert.equal(run.beforeRetry.error, true, "failure must be actionable, not an infinite Suspense");
    await pause(750);
    assert.equal(server.requests.filter(item => item.destination === "document").length, documentCount, "no background reload loop");
    if (offlineFirst) {
      await tap(cdp, '[role="alert"] button');
      await pause(250);
      assert.equal((await state(cdp)).release, releases.A, "offline retry cannot destroy the current document");
      assert.equal((await state(cdp)).draft, "Do not erase my note");
      await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      server.offline(false);
    } else {
      assert.ok(server.requests.some(item => item.status === 404 && /ScreenAlpha/.test(item.path)), "a real old hashed chunk must return HTTP404");
    }
    await tap(cdp, '[role="alert"] button');
    await waitRelease(cdp, "B");
    run.afterRetry = await state(cdp);
    run.retainedData = await verifyData(cdp);
    run.openedAfterRecovery = await screen(cdp, "alpha", "B");
  } finally { if (tab) await tab.close(); await server.close(); }
}

async function legacyMigrationScenario(browserUrl, outputs, legacyA, run) {
  const server = await origin({ ...outputs, A: legacyA });
  let tab;
  let legacyAnchor;
  run.requests = server.requests;
  const workerStates = () => [...tab.workerVersions.values()].filter(version => version.scriptURL?.startsWith(server.url))
    .map(({ versionId, registrationId, status, runningStatus, controlledClients }) => ({ versionId, registrationId, status, runningStatus, controlledClients }));
  try {
    tab = await open(browserUrl, `${server.url}/app/fixture`);
    const cdp = tab.cdp;
    await waitRelease(cdp, "A");
    await evaluate(cdp, `navigator.serviceWorker.ready.then(() => true)`);
    await cdp.send("Page.reload"); await waitRelease(cdp, "A");
    await until(cdp, `Boolean(navigator.serviceWorker.controller)`, "LEGACY_A_NOT_CONTROLLED");
    await seedData(cdp); await writeDraft(cdp, "Legacy unsaved form");
    legacyAnchor = await open(browserUrl, `${server.url}/app/legacy-anchor`);
    await waitRelease(legacyAnchor.cdp, "A");
    await until(legacyAnchor.cdp, `Boolean(navigator.serviceWorker.controller)`, "SECOND_LEGACY_A_NOT_CONTROLLED");
    run.workersBeforePublish = workerStates();
    server.publish("B");
    run.update = await updateWorker(cdp);
    assert.equal(run.update.waiting, true, "new worker must not force-takeover a legacy active tab");
    await tap(cdp, '[data-open="alpha"]');
    await until(cdp, `sessionStorage.getItem('ros-stale-bundle-reload:preload') && document.querySelector('h1[data-release]')?.dataset.release === ${JSON.stringify(releases.A)}`, "LEGACY_RELOAD_DID_NOT_REPRODUCE");
    run.legacyStuck = await state(cdp);
    assert.ok(server.requests.some(item => item.status === 404 && /ScreenAlpha/.test(item.path)), "legacy unvisited asset really disappeared");
    assert.equal(run.legacyStuck.release, releases.A, "legacy worker serves old HTML again on reload");
    run.legacyDraftWasLostByOldAutomaticReload = run.legacyStuck.draft !== "Legacy unsaved form";
    // Old running JS cannot learn a new button retroactively. This is the
    // explicit one-time recovery link, not a forced SW activation or injection.
    const destination = "/app/fixture?recovered=legacy#note";
    await cdp.send("Page.navigate", { url: `${server.url}/api/app-recovery?returnTo=${encodeURIComponent(destination)}` });
    await waitRelease(cdp, "B");
    run.afterExplicitLink = await state(cdp);
    assert.equal(run.afterExplicitLink.url, `${server.url}${destination}`, "bridge restores route/query/hash before application mounts");
    run.retainedData = await verifyData(cdp);
    run.openedAfterRecovery = await screen(cdp, "alpha", "B");
    run.workersAfterBridge = workerStates();
    await writeDraft(cdp, "Bridge B draft");
    server.publish("C");
    run.updateAfterBridge = await updateWorker(cdp);
    assert.equal(run.updateAfterBridge.waiting, true);
    await tap(cdp, '[data-open="beta"]');
    await until(cdp, `Boolean(document.querySelector('[role="alert"]') || document.querySelector('[data-screen="beta"]'))`, "LEGACY_CONTROLLER_ROUTE_NOT_SETTLED");
    run.bridgeBWhenCDeploys = await state(cdp);
    assert.equal(run.bridgeBWhenCDeploys.release, releases.B);
    assert.equal(run.bridgeBWhenCDeploys.draft, "Bridge B draft", "new recovery code must preserve input even under old worker");
    if (run.bridgeBWhenCDeploys.error) {
      assert.ok(server.requests.some(item => item.release === "C" && item.status === 404 && /ScreenBeta/.test(item.path)));
      await tap(cdp, '[role="alert"] button');
      await waitRelease(cdp, "C");
      run.bridgeC = await state(cdp);
    } else {
      assert.equal(run.bridgeBWhenCDeploys.screenRelease, releases.B);
    }
    run.workersBeforeClosingLegacyClients = workerStates();
    const originallyActive = run.workersBeforePublish.find(version => version.status === "activated")?.versionId;
    run.legacyWorkerMigrationRequiresClosingItsClients = run.workersBeforeClosingLegacyClients.some(version => version.versionId === originallyActive && version.status === "activated");
    await verifyData(cdp);
    // Closing the last controlled client permits the waiting current worker to
    // activate naturally. We never send SKIP_WAITING or unregister anything.
    await tab.close(); tab = undefined;
    await legacyAnchor.close(); legacyAnchor = undefined;
    await pause(500);
    tab = await open(browserUrl, `${server.url}/app/fixture`);
    await waitRelease(tab.cdp, "C");
    run.afterClosingLegacyClients = await state(tab.cdp);
  } finally { if (tab) await tab.close(); if (legacyAnchor) await legacyAnchor.close(); await server.close(); }
}

async function main() {
  await mkdir(resolve(root, ".tmp"), { recursive: true });
  const directory = await mkdtemp(resolve(root, ".tmp/deploy-recovery-"));
  const report = {
    gate: "web-deploy-recovery", sourceSha: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    sourceHashes: {}, startedAt: new Date().toISOString(),
    boundaries: { real: ["Chromium with active service workers and HTTP cache", "Vite-built real recovery/lazy/error boundary modules", "production VitePWA/Workbox policy", "real hashed asset404 and release replacement", "pointer/keyboard input, cookies, local/session storage and IndexedDB"], simulated: ["reduced form and route fixture", "loopback release deployment", "network interruption"], notProven: ["full product journey or backend", "payments", "physical Safari/iPhone", "production CDN/Caddy behaviour"] },
    scenarios: [],
  };
  for (const file of ["apps/web/vite.config.ts", "apps/web/pwa-policy.mjs", "apps/web/src/lib/stale-bundle-recovery.ts", "apps/web/src/lib/retryable-lazy.ts", "apps/web/src/components/errors/SafeErrorBoundary.tsx", "scripts/check-web-deploy-recovery.mjs", "apps/web/test-fixtures/deploy-recovery/main.tsx"]) {
    report.sourceHashes[file] = createHash("sha256").update(await readFile(resolve(root, file))).digest("hex");
  }
  let browser;
  try {
    const historical = baselineRef || legacyRef ? await historicalSource(directory, baselineRef ?? legacyRef) : null;
    if (historical) report.historicalSource = { ref: historical.ref, commit: historical.commit, fingerprints: historical.fingerprints };
    const outputs = await buildReleases(directory, baselineRef ? historical : undefined);
    const legacyOutputs = legacyRef && !baselineRef ? await buildReleases(resolve(directory, "legacy"), historical, ["A"]) : null;
    report.builtAssets = {};
    for (const [name, path] of Object.entries(outputs)) report.builtAssets[name] = await readdir(resolve(path, "assets"));
    const debuggingPort = await availablePort();
    browser = launchBrowser({ debuggingPort, userDataDirectory: resolve(directory, "browser-profile") });
    const browserUrl = `http://127.0.0.1:${debuggingPort}`;
    const version = await waitForBrowserJson({ url: `${browserUrl}/json/version`, timeoutMs: timeout, code: "BROWSER_START", browser, browserOutput: captureOutput(browser) });
    report.browser = version.Browser;
    const scenarios = [
      ["open-A-deploy-B-C-preserves-unvisited-routes-draft-and-offline", run => keptOpenScenario(browserUrl, outputs, run)],
      ["real404-preserves-form-until-explicit-online-recovery", run => explicitRecoveryScenario(browserUrl, outputs, run, false)],
      ["offline-retry-preserves-form-and-recovers-after-reconnection", run => explicitRecoveryScenario(browserUrl, outputs, run, true)],
    ];
    if (legacyOutputs) scenarios.push(["legacy-A-stuck-on-old-shell-escapes-by-explicit-recovery-link", run => legacyMigrationScenario(browserUrl, outputs, legacyOutputs.A, run)]);
    for (const [name, execute] of scenarios) {
      const run = { name, result: "RUNNING" }; report.scenarios.push(run);
      try { await execute(run); run.result = "PASS"; }
      catch (error) { run.result = "FAIL"; run.error = error.stack ?? error.message; }
      console.log(`${run.result} ${name}${run.error ? `: ${run.error.split('\n')[0]}` : ""}`);
    }
    report.result = report.scenarios.every(run => run.result === "PASS") ? "PASS" : "FAIL";
  } catch (error) { report.result = "ERROR"; report.error = error.stack ?? error.message; }
  finally {
    if (browser && browser.exitCode === null) browser.kill("SIGTERM");
    report.completedAt = new Date().toISOString(); report.artifactDirectory = directory;
    await mkdir(resolve(reportPath, ".."), { recursive: true });
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
    // Artifacts and profile stay local for RED/GREEN investigation; never remove
    // an existing workspace path. Caller may remove this unique mkdtemp later.
  }
  console.log(`${report.result} evidence=${reportPath}`);
  if (report.result !== "PASS") process.exitCode = 1;
}

await main();
