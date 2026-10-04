import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import { CdpClient, launchBrowser, requestJson } from '../../../restaurant-os/scripts/check-web-browser-quality.mjs';
import { evaluate, messageLinesProbe, waitForCondition } from '../../../restaurant-os/scripts/check-menu-browser-quality.mjs';
/*
 * GALERIA FINAL (03/10/2026): copia de `ondas/probe-source-artifact.mjs`. Duas
 * diferencas, so de saida: as fotos vao para `./fotos/` (as de `ondas/evidence`
 * ficam intactas como historico) e cada foto a 360/390 px com texto normal leva
 * a medicao da regra das duas linhas do gate (`messageLinesProbe`, a mesma do
 * `--only-message-states`).
 */
const sourceRoot = fileURLToPath(new URL('../../../restaurant-os/apps/menu/src/', import.meta.url));
/** Optional immutable candidate copy; defaults still use the authoritative build. */
export function probeDistribution() {
  return process.env.MENU_PROBE_DIST_ROOT || fileURLToPath(new URL('../../../restaurant-os/apps/menu/dist', import.meta.url));
}
export async function probeReceipt() {
  return JSON.parse(await readFile(process.env.MENU_PROBE_RECEIPT_PATH || new URL('../../../restaurant-os/.tmp/frontend-contracts/menu.json', import.meta.url), 'utf8'));
}
/** Edge on this host relaunches without this flag and exits the original CDP launcher with 0. */
export function launchProbeBrowser({ debuggingPort, userDataDirectory, testCertificateSpki }) {
  const executable = process.env.CHROME_BIN || process.env.EDGE_BIN;
  if (process.platform !== 'win32' || !executable || !/(?:^|[\\/])msedge\.exe$/i.test(executable) || !existsSync(executable)) return launchBrowser({ debuggingPort, userDataDirectory });
  if (testCertificateSpki && !/^[A-Za-z0-9+/]{43}=$/.test(testCertificateSpki)) throw Error('Invalid owned test certificate SPKI');
  return spawn(executable, ['--edge-skip-compat-layer-relaunch', '--headless=new', '--disable-background-networking', '--disable-component-update',
    '--disable-default-apps', '--disable-dev-shm-usage', '--disable-extensions', '--disable-gpu', '--disable-sync', '--metrics-recording-only',
    '--no-first-run', '--no-sandbox', ...(testCertificateSpki ? [`--ignore-certificate-errors-spki-list=${testCertificateSpki}`] : []), '--remote-debugging-address=127.0.0.1', `--remote-debugging-port=${debuggingPort}`, `--user-data-dir=${userDataDirectory}`, 'about:blank'],
  { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
}
export async function closeProbeBrowser(debuggingPort) {
  if (!debuggingPort) return;
  const version = await requestJson(`http://127.0.0.1:${debuggingPort}/json/version`);
  const client = await CdpClient.connect(version.webSocketDebuggerUrl);
  try { await client.send('Browser.close'); } finally { client.close(); }
}
/** Replace an existing value through trusted keyboard actions; historical session.fill intentionally appends. */
export async function replaceProbeField(session, cdp, selector, value) {
  await session.tap(selector);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 });
  await cdp.send('Input.insertText', { text: value });
  await cdp.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(selector)})?.blur()`, returnByValue: true });
  await cdp.send('Runtime.evaluate', { expression: 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))', awaitPromise: true, returnByValue: true });
}
/** Page.reload can return before the old document is gone; wait for a new one. */
export async function reloadProbePage(cdp, session, selector) {
  await evaluate(cdp, () => { globalThis.__probePreviousDocument = true; });
  await cdp.send('Page.reload');
  await waitForCondition(cdp, () => !globalThis.__probePreviousDocument && document.readyState === 'complete', null, 10000, 'fresh document after F5');
  await session.waitFor(selector);
}
/** Photograph the same real state under media/viewport variants; never change its business data. */
export async function captureProbeVariants(cdp, { name, extras = false, desktop = false, width = 390, height = 844, targetSelector = null }) {
  if (!/^[A-Za-z0-9-]+\.png$/.test(name)) throw Error('Invalid evidence filename');
  const folder = new URL('./fotos/', import.meta.url); await mkdir(folder, { recursive: true });
  const before = await evaluate(cdp, () => ({ font: document.documentElement.style.getPropertyValue('font-size'), scrollY, reduced:matchMedia('(prefers-reduced-motion:reduce)').matches, dark:matchMedia('(prefers-color-scheme:dark)').matches, forced:matchMedia('(forced-colors:active)').matches }));
  await evaluate(cdp, () => { globalThis.__probeCaptureScrollPositions = [...document.querySelectorAll('*')].filter(node => node.scrollTop > 0).map(node => [node, node.scrollTop]); });
  const results = [];
  const media = async (scheme = 'light', forced = 'none') => cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: scheme }, { name: 'forced-colors', value: forced }] });
  const shot = async (suffix, mode) => {
    await cdp.send('Page.bringToFront');
    await evaluate(cdp, () => { window.getSelection()?.removeAllRanges(); window.scrollTo({ top: 0, behavior: 'instant' }); });
    await evaluate(cdp, () => document.fonts.ready);
    await evaluate(cdp, () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await new Promise(resolve => setTimeout(resolve, 180));
    await evaluate(cdp, () => { for (const node of document.querySelectorAll('*')) if (node.scrollTop > 0) node.scrollTop = 0; window.scrollTo({ top: 0, behavior: 'instant' }); });
    if (targetSelector) await evaluate(cdp, selector => { const target=document.querySelector(selector); if (!target) throw Error('Capture target unavailable:'+selector); target.scrollIntoView({block:'start',behavior:'instant'}); }, targetSelector);
    await evaluate(cdp, () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const png = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const filename = name.replace(/\.png$/, suffix + '.png'); await writeFile(new URL(filename, folder), Buffer.from(png.data, 'base64'));
    const geometry = await evaluate(cdp, () => ({ rootFont: getComputedStyle(document.documentElement).fontSize, width: innerWidth, scrollWidth: document.documentElement.scrollWidth, height: innerHeight, selectedText: String(window.getSelection()), dataTheme: document.documentElement.dataset.theme, background: getComputedStyle(document.body).backgroundColor, dark: matchMedia('(prefers-color-scheme: dark)').matches, forcedColors: matchMedia('(forced-colors: active)').matches,
      fulfillment: [...document.querySelectorAll('.shop-fulfillment .shop-choice')].map(node => ({ label: node.textContent, rect: node.getBoundingClientRect().toJSON(), checked: node.querySelector('input')?.checked })), thumb: document.querySelector('.shop-fulfillment .shop-segment__thumb')?.getBoundingClientRect().toJSON() }));
    const lines = [360, 390].includes(geometry.width) && geometry.rootFont === '16px' && !geometry.forcedColors ? await evaluate(cdp, messageLinesProbe, { surface: filename }) : null;
    results.push({ screenshot: 'fotos/' + filename, mode, geometry, ...(lines ? { messageLines: { rule: 'no maximo 2 linhas por mensagem (messageLinesProbe do gate)', measured: lines.measured.filter(row => row.kind === 'message').map(row => ({ element: row.element, lines: row.lines })), violations: lines.violations } } : {}), ...(targetSelector ? {framing:'Real target region selected by browser scroll',targetSelector} : {}) });
  };
  await media(); await shot('', 'light'); await media('dark'); await shot('-dark', 'dark');
  if (extras) {
    await media(); await evaluate(cdp, () => document.documentElement.style.setProperty('font-size', '200%')); await shot('-text200', 'text200');
    await evaluate(cdp, font => { if (font) document.documentElement.style.setProperty('font-size', font); else document.documentElement.style.removeProperty('font-size'); }, before.font);
    await media('light', 'active'); await shot('-forced-colors', 'forced-colors');
  }
  await media();
  if (desktop) { await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height, deviceScaleFactor: 1, mobile: false }); await shot('-desktop-1280', 'desktop'); await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false }); }
  await evaluate(cdp, ({ font, scrollY }) => { if (font) document.documentElement.style.setProperty('font-size', font); else document.documentElement.style.removeProperty('font-size'); window.scrollTo({ top: scrollY, behavior: 'instant' }); }, before);
  await evaluate(cdp, () => { for (const [node, top] of globalThis.__probeCaptureScrollPositions ?? []) if (node.isConnected) node.scrollTop = top; delete globalThis.__probeCaptureScrollPositions; });
  await cdp.send('Emulation.setEmulatedMedia', { features:[{name:'prefers-reduced-motion',value:before.reduced?'reduce':'no-preference'},{name:'prefers-color-scheme',value:before.dark?'dark':'light'},{name:'forced-colors',value:before.forced?'active':'none'}] });
  await evaluate(cdp, () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  return results;
}
export function sourcePreviewOrigin() {
  const raw = process.env.MENU_PROBE_SOURCE_URL;
  if (!raw) return null;
  const url = new URL(raw);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.username || url.password || url.pathname !== '/') throw Error('Source probe must use an explicit loopback HTTP origin');
  return url.origin;
}
export async function sourceFingerprint() {
  const files = [];
  async function visit(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await visit(path);
      else if (entry.isFile() && /\.(tsx?|css)$/.test(entry.name)) files.push(path);
    }
  }
  await visit(sourceRoot);
  const hash = createHash('sha256');
  for (const path of files.sort()) { hash.update(relative(sourceRoot, path)); hash.update(await readFile(path)); }
  return hash.digest('hex');
}
