/** Regression of the real browser coverage probe, on declared synthetic DOM only. */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { availablePort, captureOutput, CdpClient, launchBrowser, requestJson, stopPreview, waitForBrowserJson } from '../../../restaurant-os/scripts/check-web-browser-quality.mjs';
import { evaluate, surfaceProbe, waitForCondition } from '../../../restaurant-os/scripts/check-menu-browser-quality.mjs';

const results = [];
const server = createServer((_request, response) => { response.writeHead(200, { 'content-type': 'text/html' }); response.end('<!doctype html><html><head><title>Local probe</title></head><body></body></html>'); });
let browser, profile, cdp, target, debug;
try {
  const port = await availablePort(); await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  debug = await availablePort(); profile = await mkdtemp(join(tmpdir(), 'mawall-flow-occlusion-'));
  browser = launchBrowser({ debuggingPort: debug, userDataDirectory: profile });
  const browserOutput = captureOutput(browser);
  try { await waitForBrowserJson({ url: `http://127.0.0.1:${debug}/json/version`, timeoutMs: 60000, code: 'FLOW_PROBE_BROWSER', browser, browserOutput }); }
  catch (error) { throw new Error(`${error.message}; browser=${browserOutput()}`); }
  target = await requestJson(`http://127.0.0.1:${debug}/json/new?about:blank`, { method: 'PUT' });
  cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
  await cdp.send('Page.enable'); await cdp.send('Runtime.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}` });
  await waitForCondition(cdp, () => document.title === 'Local probe', null, 10000, 'FLOW_PROBE_NAVIGATION');
  for (const scenario of [
    { id: 'scrollable-flow-behind-bottom-nav', expected: 0, click: true },
    { id: 'fixed-control-behind-bottom-nav', fixed: true, expected: 1 },
    { id: 'sticky-ancestor-behind-bottom-nav', sticky: true, expected: 1 },
    { id: 'flow-without-scroll-space', height: 844, expected: 1 },
    { id: 'flow-with-document-scroll-blocked', blocked: true, expected: 1 },
    { id: 'unrelated-overlay-still-covers-flow', y: 500, overlay: true, expected: 1 },
    { id: 'partially-visible-reachable-flow', y: 745, expected: 0 },
    { id: 'pointer-events-disabled-visible-flow', y: 720, disabledPointer: true, expected: 1 },
  ]) {
    await waitForCondition(cdp, () => Boolean(document.head && document.body), null, 10000, 'FLOW_PROBE_DOCUMENT');
    await evaluate(cdp, (config) => {
      document.head.innerHTML = `<style>html,body{margin:0;padding:0;background:white;color:black;font:16px Arial}body{height:${config.height ?? 1400}px;overflow-y:${config.blocked ? 'hidden' : 'visible'}}button{width:44px;height:44px;color:black;background:white;border:1px solid black}#target{position:${config.fixed ? 'fixed' : 'absolute'};left:307px;top:${config.sticky ? 0 : config.y ?? 776}px;pointer-events:${config.disabledPointer ? 'none' : 'auto'}}#container{${config.sticky ? 'position:sticky;top:776px;height:44px;margin-top:776px' : ''}}.shop-tabbar{position:fixed;left:0;right:0;bottom:0;height:71px;background:white;z-index:20}#overlay{position:fixed;left:307px;top:500px;width:44px;height:44px;background:white;z-index:30}</style>`;
      document.body.innerHTML = `<div id="container"><button id="target" aria-pressed="false">Save</button></div><nav class="shop-tabbar" aria-label="Tabs"><button>Home</button></nav>${config.overlay ? '<div id="overlay"></div>' : ''}`;
      document.querySelector('#target').onclick = (event) => { event.currentTarget.setAttribute('aria-pressed', 'true'); globalThis.__flowTrusted = event.isTrusted; };
      window.scrollTo(0, 0);
    }, scenario);
    const probe = await evaluate(cdp, surfaceProbe, { surface: scenario.id, destructiveTargetPx: 44 });
    assert.equal(probe.coveredControls.length, scenario.expected, `${scenario.id}: ${JSON.stringify(probe.coveredControls)}`);
    let click = null;
    if (scenario.click) {
      const point = await evaluate(cdp, () => { const element = document.querySelector('#target'); element.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = element.getBoundingClientRect(); const x = r.x + r.width / 2, y = r.y + r.height / 2; return { x, y, reachable: element.contains(document.elementFromPoint(x, y)), scrollY }; });
      assert.equal(point.reachable, true); assert.ok(point.scrollY > 0);
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
      click = await evaluate(cdp, () => ({ pressed: document.querySelector('#target').getAttribute('aria-pressed'), trusted: globalThis.__flowTrusted }));
      assert.deepEqual(click, { pressed: 'true', trusted: true });
    }
    results.push({ id: scenario.id, status: 'passed', coveredControls: probe.coveredControls, click });
    console.log(`${scenario.id}: passed`);
  }
} finally {
  cdp?.close(); if (target && debug) await fetch(`http://127.0.0.1:${debug}/json/close/${target.id}`).catch(() => {});
  browser?.kill(); await stopPreview(server);
  if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }).catch(() => {});
}
await writeFile(new URL('./wave2-flow-occlusion-probe.json', import.meta.url), JSON.stringify({ fixture: 'synthetic local DOM; no production requests', results }, null, 2));
console.log(JSON.stringify(results, null, 2));
