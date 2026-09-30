/** Real built App navigation/200% text probe; declared HTTP fixtures, no production writes. */
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSpaServer } from '../../../restaurant-os/apps/menu/serve.mjs';
import { availablePort, captureOutput, CdpClient, requestJson, stopPreview, waitForBrowserJson } from '../../../restaurant-os/scripts/check-web-browser-quality.mjs';
import { CLOCK_EPOCH, MENU_FIXTURE, QUOTE_FIXTURE, STORE_FIXTURE, createSession, deterministicEnvironmentSource, evaluate, waitForCondition } from '../../../restaurant-os/scripts/check-menu-browser-quality.mjs';
import { launchProbeBrowser, closeProbeBrowser } from './probe-source-artifact.mjs';
import { artifactHash, candidateInputs, assertArtifactReceipt } from '../../../restaurant-os/scripts/lib/frontend-contract-artifact.mjs';
const results = [], cleanupErrors = [];
const receiptPath = process.env.MENU_PROBE_RECEIPT_PATH || new URL('../../../restaurant-os/.tmp/frontend-contracts/menu.json', import.meta.url);
const distPath = process.env.MENU_PROBE_DIST_ROOT || fileURLToPath(new URL('../../../restaurant-os/apps/menu/dist', import.meta.url));
const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const candidate = candidateInputs(repoRoot, 'menu');
const manifest = JSON.parse(await readFile(join(distPath, 'version.json'), 'utf8'));
const copied = await mkdtemp(join(tmpdir(), 'mawall-nav-dist-'));
const profile = await mkdtemp(join(tmpdir(), 'mawall-nav-browser-'));
await cp(distPath, copied, { recursive: true });
const digest = artifactHash(copied);
assertArtifactReceipt({ receipt, candidate, manifest, digest, app: 'menu' });
const port = await availablePort(), debug = await availablePort();
const server = createSpaServer(copied); await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
const browser = launchProbeBrowser({ debuggingPort: debug, userDataDirectory: profile });
const assert = (condition, message) => { if (!condition) throw Error(message); };
try {
  await waitForBrowserJson({ url: `http://127.0.0.1:${debug}/json/version`, timeoutMs: 60000, code: 'NAV_BROWSER_NOT_READY', browser, browserOutput: captureOutput(browser) });
  for (const width of [320, 390]) {
    const target = await requestJson(`http://127.0.0.1:${debug}/json/new?about:blank`, { method: 'PUT' });
    const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    try {
      await Promise.all([cdp.send('Page.enable'), cdp.send('Runtime.enable'), cdp.send('Network.enable')]);
      await cdp.send('Network.setBlockedURLs', { urls: ['*kaspersky-labs.com*', '*kis.v2.scr*'] });
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false });
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] });
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: deterministicEnvironmentSource({ epoch: CLOCK_EPOCH, slug: STORE_FIXTURE.slug, store: { ...STORE_FIXTURE, theme: 'auto', branchLabel: 'Matriz', variants: { home: 'CAPA' } }, menu: MENU_FIXTURE, quote: QUOTE_FIXTURE, textScale: 2 }) });
      await cdp.send('Page.navigate', { url: `http://127.0.0.1:${port}/pedir/${STORE_FIXTURE.slug}` });
      const session = createSession({ cdp, viewport: { width, height: 844, name: `navigation-${width}` }, journey: { id: 'navigation-text200' } });
      await session.waitFor('.shop-card[data-product-id="prod-refri"]');
      await evaluate(cdp, () => document.fonts.ready);
      const before = await evaluate(cdp, () => {
        const words = [...document.querySelectorAll('.shop-branch-pill button span,.shop-tabbar button > span:last-child')].map(node => {
          const range = document.createRange(); range.selectNodeContents(node);
          return { text: node.textContent, lines: new Set([...range.getClientRects()].filter(r => r.width > 0).map(r => Math.round(r.top))).size };
        });
        return { font: getComputedStyle(document.documentElement).fontSize, width: innerWidth, scrollWidth: document.documentElement.scrollWidth, words };
      });
      assert(before.font === '32px' && before.scrollWidth <= before.width, 'Text scale or horizontal overflow');
      assert(before.words.every(item => item.lines === 1), 'Short navigation/branch words break across lines');
      await session.tap('.shop-card[data-product-id="prod-refri"] .shop-card__add');
      await session.waitFor('.shop-orderbar__btn');
      await evaluate(cdp, () => { window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }); });
      await evaluate(cdp, () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const bag = await evaluate(cdp, () => {
        const nav = document.querySelector('.shop-tabbar').getBoundingClientRect(), bag = document.querySelector('.shop-orderbar').getBoundingClientRect();
        const cards = [...document.querySelectorAll('.shop-card')]; const last = cards.at(-1).getBoundingClientRect();
        const stickyNode = document.querySelector('.shop-sticky.is-visible');
        const statusNode = stickyNode?.querySelector('.shop-state-dot');
        const statusText = [...(statusNode?.childNodes ?? [])].find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
        const statusRange = document.createRange(); if (statusText) statusRange.selectNodeContents(statusText);
        const sticky = stickyNode ? { rect: stickyNode.getBoundingClientRect().toJSON(), textWidth: stickyNode.querySelector('.shop-sticky__text').getBoundingClientRect().width, status: statusNode.textContent.trim(), statusFont: getComputedStyle(statusNode).fontSize, statusLines: statusText ? new Set([...statusRange.getClientRects()].filter(rect => rect.width > 0).map(rect => Math.round(rect.top))).size : 0, actions: [...stickyNode.querySelectorAll('button')].map(node => { const rect = node.getBoundingClientRect(); return { rect: rect.toJSON(), label: node.getAttribute('aria-label'), hit: document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)?.closest('button') === node }; }) } : null;
        // The old 15px/10px point can fall outside a rounded card's painted
        // corner. Hit the real card surface at its horizontal center instead.
        const hitPoint = { x: last.left + last.width / 2, y: Math.min(last.bottom - 10, bag.top - 10) };
        const hitNode = document.elementFromPoint(hitPoint.x, hitPoint.y);
        const cornerHitNode = document.elementFromPoint(last.left + 15, hitPoint.y);
        return { nav: nav.toJSON(), bag: bag.toJSON(), last: last.toJSON(), reserve: document.documentElement.style.getPropertyValue('--shop-tabbar-height'), sticky, lastHitPoint: hitPoint, lastHitClass: hitNode?.className, legacyCornerHitClass: cornerHitNode?.className, lastBorderRadius: getComputedStyle(cards.at(-1)).borderRadius, lastHitVisible: hitNode?.closest('.shop-card') === cards.at(-1), styles: [...document.querySelectorAll('.shop-orderbar__btn,.shop-orderbar__summary,.shop-orderbar__label,.shop-orderbar__hint,.shop-orderbar__btn > strong')].map(node => { const css = getComputedStyle(node); return { class: node.className, rect: node.getBoundingClientRect().toJSON(), text: node.textContent, display: css.display, padding: css.padding, gap: css.gap, flex: css.flex, font: css.font, whiteSpace: css.whiteSpace, overflowWrap: css.overflowWrap }; }) };
      });
      const screenshot = `evidence/navigation-${width}-text200-last-item.png`;
      await writeFile(new URL(screenshot, import.meta.url), Buffer.from((await cdp.send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
      assert(Math.abs(parseFloat(bag.reserve) - bag.nav.height) < 1, 'Measured tab reserve differs from real height');
      assert(bag.bag.bottom < bag.nav.top && bag.bag.top >= 0, 'Bag overlaps navigation or exceeds viewport: ' + JSON.stringify(bag));
      assert(bag.sticky?.statusLines === 1 && bag.sticky.textWidth >= 80, 'Compact availability must remain readable on one line: ' + JSON.stringify(bag.sticky));
      assert(bag.sticky.actions.length === 2 && bag.sticky.actions.every(action => action.rect.width >= 44 && action.rect.height >= 44 && action.label && action.hit), 'Compact actions must retain 44px real hit targets: ' + JSON.stringify(bag.sticky));
      assert(bag.lastHitPoint.x > bag.last.left && bag.lastHitPoint.x < bag.last.right && bag.lastHitPoint.y > Math.max(bag.last.top, bag.sticky.rect.bottom) && bag.lastHitPoint.y < Math.min(bag.last.bottom, bag.bag.top), 'Last product hit point must be inside the visible card surface');
      assert(bag.last.bottom <= bag.bag.top + 1 && bag.lastHitVisible, 'Last product cannot clear floating bag/navigation: ' + JSON.stringify(bag));
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 844, deviceScaleFactor: 1, mobile: false });
      await waitForCondition(cdp, () => getComputedStyle(document.querySelector('.shop-tabbar')).display === 'none' && document.documentElement.style.getPropertyValue('--shop-tabbar-height') === '', null, 3000, 'desktop clears mobile reservation');
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile: false });
      await waitForCondition(cdp, () => parseFloat(document.documentElement.style.getPropertyValue('--shop-tabbar-height')) > 0, null, 3000, 'mobile reservation restored');
      await session.tap('.shop-orderbar__btn'); await session.waitFor('.shop-cart');
      await waitForCondition(cdp, () => document.documentElement.style.getPropertyValue('--shop-tabbar-height') === '', null, 3000, 'unmounted tabs clear reservation');
      results.push({ width, status: 'passed', before, bag, screenshot, checks: 10 });
    } catch (error) { results.push({ width, status: 'failed', error: String(error) }); }
    finally { cdp.close(); await fetch(`http://127.0.0.1:${debug}/json/close/${target.id}`).catch(() => {}); }
  }
  assertArtifactReceipt({ receipt, candidate: candidateInputs(repoRoot, 'menu'), manifest, digest: artifactHash(copied), app: 'menu' });
} catch (error) {
  results.push({ purpose: 'Whole artifact/current source identity', status: 'failed', error: String(error) });
} finally {
  await closeProbeBrowser(debug).catch(error => cleanupErrors.push(String(error)));
  await stopPreview(browser).catch(error => cleanupErrors.push(String(error))); await stopPreview(server);
  for (const folder of [copied, profile]) {
    const child = relative(resolve(tmpdir()), resolve(folder));
    if (!child || child.startsWith('..') || isAbsolute(child) || /[\\/]/.test(child) || !/^mawall-nav-(dist|browser)-/.test(child)) throw Error('Invalid owned temporary folder');
    await rm(folder, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 }).catch(error => cleanupErrors.push(String(error)));
  }
}
await writeFile(new URL('./wave5-navigation-browser.json', import.meta.url), JSON.stringify({ generatedAt: new Date().toISOString(), receipt, candidate, manifest, digest, artifact: 'copied built App; complete digest and source/HEAD receipt checked before and after the proof', results, cleanupErrors }, null, 2));
console.log(JSON.stringify(results, null, 2));
if (results.some(item => item.status !== 'passed')) process.exitCode = 1;
