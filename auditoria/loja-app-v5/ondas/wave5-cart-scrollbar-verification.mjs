/** Directed regression on the corrected built product; no CSS injection or build. */
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createSpaServer } from '../../../restaurant-os/apps/menu/serve.mjs';
import { availablePort, captureOutput, CdpClient, requestJson, stopPreview, waitForBrowserJson } from '../../../restaurant-os/scripts/check-web-browser-quality.mjs';
import { CLOCK_EPOCH, MENU_FIXTURE, QUOTE_FIXTURE, STORE_FIXTURE, createSession, deterministicEnvironmentSource, evaluate, installProviderDouble, waitForCondition } from '../../../restaurant-os/scripts/check-menu-browser-quality.mjs';
import { launchProbeBrowser, closeProbeBrowser } from './probe-source-artifact.mjs';
import { artifactHash, candidateInputs, assertArtifactReceipt } from '../../../restaurant-os/scripts/lib/frontend-contract-artifact.mjs';

const dist = process.env.MENU_PROBE_DIST_ROOT, receiptPath = process.env.MENU_PROBE_RECEIPT_PATH;
if (!dist || !receiptPath) throw Error('Explicit immutable built artifact and receipt required.');
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
const manifest = JSON.parse(await readFile(join(dist, 'version.json'), 'utf8'));
const candidate = candidateInputs(repoRoot, 'menu'), digest = artifactHash(dist);
assertArtifactReceipt({ receipt, candidate, manifest, digest, app: 'menu' });
const profile = await mkdtemp(join(tmpdir(), 'mawall-cart-scrollbar-final-'));
const port = await availablePort(), debug = await availablePort();
const server = createSpaServer(dist); await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
const browser = launchProbeBrowser({ debuggingPort: debug, userDataDirectory: profile });
const checks = [], cleanupErrors = [];
const report = { generatedAt: new Date().toISOString(), artifactKind: 'corrected-built-product', scope: 'One320/text200/eight-items regression; declared local API fixture, no CSS injection or order submission.', receipt, candidate, manifest, digest, checks, controls: [], edits: [], cleanupErrors, status: 'running', originalNegativeReport: 'wave5-cart-scrollbar-diagnostic.json' };
let cdp, target;
const check = (condition, message) => { if (!condition) throw Error(message); checks.push(message); };
const settle = async () => { await evaluate(cdp, () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))); await new Promise(resolve => setTimeout(resolve, 120)); };
const geometry = () => {
  const scroll = document.querySelector('.shop-cart__scroll'), footer = document.querySelector('.shop-cart__footer'), cart = document.querySelector('.shop-cart');
  return { documentScrollHeight: document.documentElement.scrollHeight, documentClientHeight: document.documentElement.clientHeight, documentScrollWidth: document.documentElement.scrollWidth, documentClientWidth: document.documentElement.clientWidth, scrollY, font: getComputedStyle(document.documentElement).fontSize, cart: cart.getBoundingClientRect().toJSON(), scrollport: scroll.getBoundingClientRect().toJSON(), scrollportPosition: getComputedStyle(scroll).position, footer: footer.getBoundingClientRect().toJSON(), sr: [...scroll.querySelectorAll('.shop-sr')].map(node => ({ rect: node.getBoundingClientRect().toJSON(), offsetParent: node.offsetParent?.className || node.offsetParent?.tagName })), lineCount: document.querySelectorAll('[data-cart-line]').length };
};
const control = ({ selector, index }) => {
  const node = document.querySelectorAll(selector)[index], r = node.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
  return { rect: r.toJSON(), label: node.getAttribute('aria-label') || node.textContent.trim(), receivesPointer: hit === node || node.contains(hit) };
};
async function wheel() {
  const point = await evaluate(cdp, () => { const r = document.querySelector('.shop-cart__footer').getBoundingClientRect(), x = r.left + 8, y = Math.min(innerHeight - 5, r.bottom - 5), hit = document.elementFromPoint(x, y); return { x, y, footerHit: Boolean(hit?.closest('.shop-cart__footer')), outsideScrollport: !hit?.closest('.shop-cart__scroll') }; });
  check(point.footerHit && point.outsideScrollport, 'Wheel point really belongs to footer outside the scrollport');
  for (let index = 0; index < 3; index++) { await cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: point.x, y: point.y, deltaX: 0, deltaY: 650 }); await settle(); }
  return { point, after: await evaluate(cdp, geometry) };
}
async function key(name, code, windowsVirtualKeyCode) {
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode, ...(name === 'Enter' ? { text: '\r' } : {}) });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode });
}
async function screenshot(name) {
  const path = `evidence/cart-scrollbar-final-${name}.png`, png = Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })).data, 'base64');
  await mkdir(new URL('./evidence/', import.meta.url), { recursive: true }); await writeFile(new URL(path, import.meta.url), png);
  return { path, bytes: png.length, sha256: createHash('sha256').update(png).digest('hex') };
}
try {
  await waitForBrowserJson({ url: `http://127.0.0.1:${debug}/json/version`, timeoutMs: 60000, code: 'CART_FINAL_BROWSER_NOT_READY', browser, browserOutput: captureOutput(browser) });
  target = await requestJson(`http://127.0.0.1:${debug}/json/new?about:blank`, { method: 'PUT' }); cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
  await Promise.all([cdp.send('Page.enable'), cdp.send('Runtime.enable'), cdp.send('Network.enable')]); report.browserVersion = await cdp.send('Browser.getVersion');
  await installProviderDouble(cdp, { fullDevice: false, onlyDeviceProfile: true });
  await cdp.send('Network.setBlockedURLs', { urls: ['*kaspersky-labs.com*', '*kis.v2.scr*'] });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 844, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: deterministicEnvironmentSource({ epoch: CLOCK_EPOCH, slug: STORE_FIXTURE.slug, store: { ...STORE_FIXTURE, theme: 'auto', variants: { home: 'CAPA', product: 'PAGE' } }, menu: MENU_FIXTURE, quote: QUOTE_FIXTURE, textScale: 2, seededCart: 8 }) });
  await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/pedir/${STORE_FIXTURE.slug}/sacola` });
  const session = createSession({ cdp, viewport: { width: 320, height: 844, name: 'cart-scrollbar-final' }, journey: { id: 'cart-scrollbar-final' } });
  await session.waitFor('.shop-cart__footer'); await evaluate(cdp, () => document.fonts.ready); await settle();
  report.initial = await evaluate(cdp, geometry);
  check(report.initial.font === '32px' && report.initial.lineCount === 8, 'Actual320/text200 with eight distinct real fixture products');
  check(report.initial.scrollportPosition === 'relative' && report.initial.sr.every(node => node.offsetParent === 'shop-cart__scroll'), 'Product CSS contains the accessible price spans in the real scrollport');
  check(report.initial.documentScrollHeight - report.initial.documentClientHeight <= 1 && report.initial.documentScrollWidth <= report.initial.documentClientWidth, 'Document has zero extra outer scroll range and no horizontal overflow');
  check(report.initial.scrollport.bottom <= report.initial.footer.top + 1, 'Scrollport still clips above the real fixed CTA');
  report.initialWheel = await wheel();
  check(report.initialWheel.after.scrollY === 0 && report.initialWheel.after.cart.bottom === 844, 'Trusted wheel outside the scrollport cannot move cart into a blank document area');
  for (let index = 0; index < 8; index++) for (const selector of ['.shop-cart__edit', '.shop-cart__line .shop-stepper button:first-child']) {
    await evaluate(cdp, ({ selector, index }) => document.querySelectorAll(selector)[index].scrollIntoView({ block: 'center', behavior: 'instant' }), { selector, index }); await settle();
    const measured = await evaluate(cdp, control, { selector, index }); report.controls.push({ index, selector, ...measured });
    check(measured.receivesPointer && measured.label && measured.rect.width >= 44 && measured.rect.height >= 44, `Item${index + 1} ${selector.includes('edit') ? 'Editar' : 'Remover'} remains named, >=44px and reachable after real scrolling`);
  }
  for (const index of [0, 7]) {
    await session.tap('.shop-cart__edit', { index }); await session.waitFor('.shop-product__note textarea');
    const note = await evaluate(cdp, () => document.querySelector('.shop-product__note textarea').value);
    check(note === `Observacao ${index + 1}`, `Editar opens correct draft${index + 1}`);
    await session.tap('.shop-product__back'); await session.waitFor('.shop-cart__edit');
    await waitForCondition(cdp, () => document.activeElement?.matches('[data-step-title="cart"]'), null, 3000, 'Logical Cart focus after edit');
    check(await evaluate(cdp, () => document.querySelectorAll('[data-cart-line]').length) === 8, `Back preserves eight items and restores logical heading focus${index + 1}`);
    report.edits.push({ index, note });
  }
  await session.tap('.shop-cart__line .shop-stepper button:first-child', { index: 7 }); await session.waitFor('.shop-cart__undo button');
  check(await evaluate(cdp, () => document.querySelectorAll('[data-cart-line]').length) === 7, 'Trusted removal changes eight lines to seven');
  await session.tap('.shop-cart__undo button'); await session.waitFor('.shop-cart__edit');
  check(await evaluate(cdp, () => document.querySelectorAll('[data-cart-line]').length) === 8, 'Trusted Undo restores eight lines');
  await evaluate(cdp, () => { document.querySelector('.shop-cart__scroll').scrollTop = 0; document.querySelector('[data-step-title="cart"]').focus(); });
  await key('Tab', 'Tab', 9);
  check(await evaluate(cdp, () => document.activeElement?.matches('.shop-cart__edit')), 'Real Tab from heading reaches first Editar');
  await key('Enter', 'Enter', 13); await session.waitFor('.shop-product__note textarea');
  check(await evaluate(cdp, () => document.querySelector('.shop-product__note textarea').value) === 'Observacao 1', 'Real Enter opens first draft');
  await session.tap('.shop-product__back'); await session.waitFor('.shop-cart__edit'); await settle();
  report.finalWheel = await wheel();
  check(report.finalWheel.after.scrollY === 0 && report.finalWheel.after.documentScrollHeight - report.finalWheel.after.documentClientHeight <= 1, 'Outer scroll range remains zero after edit, focus and Undo remounts');
  report.capture = await screenshot('320-text200');
  await evaluate(cdp, () => document.querySelector('.shop-cart__totals').scrollIntoView({ block: 'end', behavior: 'instant' })); await settle();
  report.total = await evaluate(cdp, () => ({ rect: document.querySelector('.shop-cart__total').getBoundingClientRect().toJSON(), price: document.querySelector('.shop-cart__total .shop-price').getBoundingClientRect().toJSON(), footerTop: document.querySelector('.shop-cart__footer').getBoundingClientRect().top, width: document.documentElement.clientWidth }));
  check(report.total.price.right <= report.total.width + 1 && report.total.rect.bottom <= report.total.footerTop + 1, 'Total retains its requested font and stays legible above CTA');
  report.totalCapture = await screenshot('320-text200-total');
  report.runtimeErrors = await evaluate(cdp, () => globalThis.__menuGate.runtimeErrors); report.requestCounts = await evaluate(cdp, () => globalThis.__menuGate.calls);
  check(report.runtimeErrors.length === 0 && (report.requestCounts.orders ?? 0) === 0, 'No runtime error, order POST or payment action');
  report.finalCandidate = candidateInputs(repoRoot, 'menu'); report.finalDigest = artifactHash(dist);
  assertArtifactReceipt({ receipt, candidate: report.finalCandidate, manifest, digest: report.finalDigest, app: 'menu' });
  report.status = 'passed';
} catch (error) { report.status = 'failed'; report.error = String(error); }
finally {
  cdp?.close(); if (target) await fetch(`http://127.0.0.1:${debug}/json/close/${target.id}`).catch(() => {});
  await closeProbeBrowser(debug).catch(error => cleanupErrors.push(String(error)));
  await stopPreview(browser).catch(error => cleanupErrors.push(String(error))); await stopPreview(server).catch(error => cleanupErrors.push(String(error)));
  const child = relative(resolve(tmpdir()), resolve(profile)); if (!child || child.startsWith('..') || isAbsolute(child) || /[\\/]/.test(child) || !child.startsWith('mawall-cart-scrollbar-final-')) throw Error('Unexpected owned final profile');
  await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 }).catch(error => cleanupErrors.push(String(error)));
}
await writeFile(new URL('./wave5-cart-scrollbar-verification.json', import.meta.url), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ status: report.status, checks: checks.length, receipt, error: report.error, cleanupErrors }, null, 2));
if (report.status !== 'passed' || cleanupErrors.length) process.exitCode = 1;
