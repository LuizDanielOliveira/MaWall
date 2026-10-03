// Sonda de empilhamento (investigacao da bancada 77/78): quem cobre a folha
// cheia do painel no celular e quais ancestrais dela criam contexto de
// empilhamento. Mesma infraestrutura do capture-real.mjs.
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const repo = resolve(here, "../../../../restaurant-os");
const gate = await import(pathToFileURL(join(repo, "scripts/check-web-browser-quality.mjs")).href);
const port = await gate.availablePort();
const previewUrl = `http://127.0.0.1:${port}`;
const preview = await gate.startCompressedPreview(port, join(repo, "apps/web/dist"));
await gate.waitForHttp(`${previewUrl}/login`, 20_000, "WEB_PREVIEW_NOT_READY");
const debuggingPort = await gate.availablePort();
const profile = await mkdtemp(join(tmpdir(), "r2-probe-"));
const browser = gate.launchBrowser({ debuggingPort, userDataDirectory: profile });
const output = gate.captureOutput(browser);
await gate.waitForBrowserJson({ url: `http://127.0.0.1:${debuggingPort}/json/version`, timeoutMs: 60_000, code: "X", browser, browserOutput: output });
try {
  const target = await gate.requestJson(`http://127.0.0.1:${debuggingPort}/json/new?about:blank`, { method: "PUT" });
  const cdp = await gate.CdpClient.connect(target.webSocketDebuggerUrl);
  await cdp.send("Page.enable");
  await cdp.send("Runtime.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: true, screenWidth: 390, screenHeight: 844 });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: `try { localStorage.setItem("ros-theme","light"); sessionStorage.setItem("ros-quality-audit","realtime-off"); sessionStorage.setItem("ros-quality-storefront","ready"); } catch {}` });
  await cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: gate.authenticatedQualityFixtureScript() });
  await cdp.send("Page.navigate", { url: `${previewUrl}/app/settings/storefront` });
  const result = await cdp.send("Runtime.evaluate", {
    awaitPromise: true,
    returnByValue: true,
    expression: `(async () => {
      const pause = (ms) => new Promise((d) => setTimeout(d, ms));
      for (let i = 0; i < 150 && !document.querySelector('.sfx-mtile'); i++) await pause(100);
      document.querySelector('.sfx-mtile[data-area="pedidos"]').click();
      for (let i = 0; i < 50 && !document.querySelector('.sfx-mcard[data-panel="horarios"]'); i++) await pause(100);
      document.querySelector('.sfx-mcard[data-panel="horarios"]').click();
      await pause(1200);
      const drawer = document.querySelector('.sfx-drawer:not([hidden])');
      const chain = [];
      for (let el = drawer; el; el = el.parentElement) {
        const cs = getComputedStyle(el);
        if (cs.zIndex !== 'auto' || cs.transform !== 'none' || cs.isolation === 'isolate' || cs.contain !== 'none' || cs.filter !== 'none' || cs.position === 'fixed' || cs.willChange !== 'auto' || cs.containerType !== 'normal')
          chain.push({ el: el.tagName + '.' + [...el.classList].join('.'), z: cs.zIndex, pos: cs.position, transform: cs.transform, isolation: cs.isolation, contain: cs.contain, container: cs.containerType, willChange: cs.willChange, filter: cs.filter });
      }
      const at = (x, y) => { const el = document.elementFromPoint(x, y); const out = []; for (let n = el; n && out.length < 4; n = n.parentElement) out.push(n.tagName + '.' + [...n.classList].slice(0,3).join('.') + ' z=' + getComputedStyle(n).zIndex + ' pos=' + getComputedStyle(n).position); return out; };
      return { drawerRect: drawer?.getBoundingClientRect().toJSON(), chain, top: at(200, 30), bottom: at(200, 820) };
    })()`,
  });
  console.log(JSON.stringify(result.result.value ?? result, null, 2));
} finally {
  browser.kill();
  await gate.stopPreview(preview);
  await rm(profile, { recursive: true, force: true }).catch(() => {});
}
