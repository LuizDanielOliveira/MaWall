/** Built App probe: declared v5 fixtures, isolated profiles; no production requests. */
/*
 * GALERIA FINAL (03/10/2026): copia de `ondas/wave2-S1-probe.mjs` (modo captura).
 * Mudanca de produto: o agendamento saiu (decisao do dono 02/10), entao a 1e deixa
 * de ser "pedir para depois" e vira a loja fechada com o aviso de duas linhas,
 * no mesmo contrato de status do estado `fechada-hoje` do gate (`MESSAGE_STATES`).
 */
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createSpaServer } from '../../../restaurant-os/apps/menu/serve.mjs';
import { availablePort, captureOutput, CdpClient, requestJson, stopPreview, waitForBrowserJson } from '../../../restaurant-os/scripts/check-web-browser-quality.mjs';
import { CLOCK_EPOCH, MENU_FIXTURE, QUOTE_FIXTURE, STORE_FIXTURE, createSession, deterministicEnvironmentSource, evaluate, waitForCondition } from '../../../restaurant-os/scripts/check-menu-browser-quality.mjs';
import { launchProbeBrowser, closeProbeBrowser, reloadProbePage, captureProbeVariants, sourcePreviewOrigin, sourceFingerprint, probeDistribution, probeReceipt } from './probe-source-artifact.mjs';
const slug = STORE_FIXTURE.slug;
const category = MENU_FIXTURE.categories[1].id;
const token = 'TestS1QrToken_01234567890123456789012';
const results = [];
const captureMode = process.env.S1_CAPTURE_ONLY === '1';
const welcomeVariant = process.env.S1_WELCOME_VARIANT ?? 'percent';
if (!['percent', 'amount', 'plain'].includes(welcomeVariant)) throw Error('Unknown welcome fixture variant');
let server, browser, profile, copied, debug, htmlSha256, receipt, browserVersion;
const cleanupErrors = [];
let previewUrl = sourcePreviewOrigin();
const artifactKind = previewUrl ? 'source-dev' : 'built-dist';
const sourceHashBefore = previewUrl ? await sourceFingerprint() : null;
async function cleanup(folder, prefix) {
  const target = resolve(folder), child = relative(resolve(tmpdir()), target);
  if (!child || child.startsWith('..') || isAbsolute(child) || !child.startsWith(prefix) || /[\\/]/.test(child)) throw Error('Refusing cleanup outside exact temporary probe folder');
  await rm(target, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
}
const assert = (value, message) => { if (!value) throw Error(message); };
const byText = (selector, text) => [...document.querySelectorAll(selector)].find((node) => node.textContent.includes(text));
try {
  if (!previewUrl) {
  copied = await mkdtemp(join(tmpdir(), 'mawall-s1-probe-dist-'));
  await cp(probeDistribution(), copied, { recursive: true });
  htmlSha256 = createHash('sha256').update(await readFile(join(copied, 'index.html'))).digest('hex');
  receipt = await probeReceipt();
  const port = await availablePort(); server = createSpaServer(copied); await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
  previewUrl = `http://127.0.0.1:${port}`;
  }
  debug = await availablePort(); profile = await mkdtemp(join(tmpdir(), 'mawall-s1-probe-browser-'));
  browser = launchProbeBrowser({ debuggingPort: debug, userDataDirectory: profile });
  await waitForBrowserJson({ url: `http://127.0.0.1:${debug}/json/version`, timeoutMs: 60000, code: 'S1_BROWSER_NOT_READY', browser, browserOutput: captureOutput(browser) });
  for (const scenario of [
    { id: 'legacy-mobile', width: 390, legacy: true },
    { id: 'legacy-desktop', width: 1280, legacy: true },
    { id: 'capa-v5', width: 390 },
    { id: 'promo-v5', width: 390, promo: true },
    { id: 'capa-v5-desktop', width: 1280, captureOnly: true },
    { id: 'welcome-v5', width: process.env.S1_WELCOME_NARROW === '1' ? 320 : 390, textScale: process.env.S1_WELCOME_NARROW === '1' ? 2 : 1, captureOnly: true, capture: 'welcome' },
    { id: 'branches-v5', width: 390, captureOnly: true, capture: 'branches' },
    { id: 'closed-v5', width: 390, captureOnly: true, closed: true },
    { id: 'capa-v5-320-text200', width: 320, textScale: 2, captureOnly: true },
    { id: 'capa-v5-text200', width: 390, textScale: 2 },
    { id: 'promo-v5-text200', width: 390, textScale: 2, promo: true },
    { id: 'stories-storage-blocked', width: 390, blocked: true },
    { id: 'qr-retry', width: 390, qr: true },
  ].filter((scenario) => captureMode ? ['capa-v5', 'promo-v5', 'capa-v5-desktop', 'welcome-v5', 'branches-v5', 'closed-v5', 'capa-v5-320-text200'].includes(scenario.id) : !scenario.captureOnly)
    .filter((scenario) => !process.env.S1_PROBE_SCENARIO || scenario.id === process.env.S1_PROBE_SCENARIO)) {
    const target = await requestJson(`http://127.0.0.1:${debug}/json/new?about:blank`, { method: 'PUT' });
    const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    try {
      await Promise.all([cdp.send('Page.enable'), cdp.send('Runtime.enable'), cdp.send('Network.enable')]);
      browserVersion ??= await cdp.send('Browser.getVersion');
      await cdp.send('Network.setBlockedURLs', { urls: ['*kaspersky-labs.com*', '*kis.v2.scr*'] });
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: scenario.width, height: 844, deviceScaleFactor: 1, mobile: false });
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] });
      const store = scenario.legacy ? { ...STORE_FIXTURE, theme: 'auto' } : {
        ...STORE_FIXTURE, theme: 'auto', prepMinutes: { min: 20, max: 40 }, branchLabel: 'Matriz', tagline: 'Cozinha da casa',
        variants: { home: scenario.promo ? 'PROMO' : 'CAPA' },
        fulfillment: { pickup: true, delivery: true, table: true },
        capabilities: { coupon: true, addressMap: false, branches: true, reviews: true, loyalty: true, table: true },
        rating: { average: 4.8, count: 50 }, loyalty: { name: 'Clube da Casa', pointsPerReal: 3, levels: [] },
        delivery: { extraMinutes: 15, freeAboveCents: 8000 },
        welcomeCoupon: { code: 'BEMVINDO', headline: 'Boas-vindas à casa', percentOff: welcomeVariant === 'percent' ? 10 : null, amountOffCents: welcomeVariant === 'amount' ? 1000 : null, minSubtotalCents: 3000, endsAt: null, firstOrderOnly: false },
        stories: [{ id: 'story-category', label: 'Bebidas', gradientKey: 'sea', emoji: '🥤', targetKind: 'CATEGORY', targetRef: category }],
        banners: [{ id: 'banner-category', title: 'Conheça as bebidas', subtitle: 'Da nossa filial', gradientKey: 'ember', emoji: '🥤', targetKind: 'CATEGORY', targetRef: category }, { id: 'banner-coupon', title: 'Boas-vindas', gradientKey: 'sea', targetKind: 'COUPON', targetRef: 'BEMVINDO' }],
      };
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: deterministicEnvironmentSource({ epoch: CLOCK_EPOCH, slug, store, menu: MENU_FIXTURE, quote: QUOTE_FIXTURE, textScale: scenario.textScale ?? 1, storeClosed: Boolean(scenario.closed), status: scenario.closed ? { reason: 'CLOSED_BY_SCHEDULE', nextOpenAt: '2026-08-10T21:00:00.000Z' } : null }) });
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${function (config) {
        globalThis.__s1Shell = () => { const host=document.querySelector('.shop'); const key=host && Object.keys(host).find(k=>k.startsWith('__reactFiber')); let f=host?.[key]; while(f?.return) f=f.return; const stack=[f?.stateNode?.current]; while(stack.length){const node=stack.pop();if(!node)continue;const value=node.memoizedProps?.value;if(value?.goTo&&value?.openCategory)return value;stack.push(node.child,node.sibling);}return null; }; globalThis.__s1Shifts = []; new PerformanceObserver((list) => { for (const e of list.getEntries()) if (!e.hadRecentInput) globalThis.__s1Shifts.push({ value: e.value, sources: e.sources.map(s => ({ tag: s.node?.tagName, cls: s.node?.className, text: s.node?.textContent?.slice(0, 80), before: s.previousRect.toJSON(), after: s.currentRect.toJSON() })) }); }).observe({ type: 'layout-shift', buffered: true });
        if (config.blocked) Storage.prototype.setItem = function () { throw new DOMException('blocked', 'SecurityError'); };
        const original = fetch; let tableCalls = 0;
        globalThis.__s1TableRetry = false;
        document.addEventListener('click', event => { if (event.isTrusted && event.target.closest('.shop-home-aviso button')) globalThis.__s1TableRetry = true; }, true);
        globalThis.fetch = (input, init) => {
          const url = typeof input === 'string' ? input : input.url;
          if (url.includes('/table/')) { tableCalls++; return Promise.resolve(new Response(JSON.stringify(!globalThis.__s1TableRetry ? {} : { tableLabel: 'Mesa 12', sessionOpen: true, tableContextRef: 'table:v1:11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222' }), { status: !globalThis.__s1TableRetry ? 503 : 200, headers: { 'content-type': 'application/json' } })); }
          if (url.endsWith('/branches')) return Promise.resolve(new Response(JSON.stringify({ branches: [{ slug: config.slug, label: 'Matriz', name: 'Casa Matriz', addressLabel: 'Rua Central', open: true, reason: null, nextOpenAt: null, closesAt: null, prepMinutes: { min: 20, max: 40 } }, { slug: 'outra-filial', label: 'Outra', name: 'Casa Outra', addressLabel: 'Rua Dois', open: false, reason: null, nextOpenAt: null, closesAt: null, prepMinutes: { min: 20, max: 40 } }] }), { status: 200, headers: { 'content-type': 'application/json' } }));
          return original(input, init);
        };
      }.toString()})(${JSON.stringify({ ...scenario, slug })});` });
      await cdp.send('Page.navigate', { url: `${previewUrl}/pedir/${slug}${scenario.qr ? '#mesa=' + token : ''}` });
      const session = createSession({ cdp, viewport: { width: scenario.width, height: 844, name: scenario.id }, journey: { id: scenario.id } });
      await session.waitFor('.shop-card');
      await new Promise((resolve) => setTimeout(resolve, 350));
      if (scenario.textScale === 2) assert(await evaluate(cdp, () => getComputedStyle(document.documentElement).fontSize === '32px'), '200% text not applied');
      if (captureMode) {
        await session.waitFor('.shop-welcome__later');
        if (scenario.capture !== 'welcome') {
          await session.tap('.shop-welcome__later');
          await waitForCondition(cdp, () => !document.querySelector('.shop-sheet'), null, 3000, 'welcome dismiss before capture');
        }
        if (scenario.capture === 'branches') { await session.tap('.shop-branch-pill button'); await session.waitFor('.shop-branch'); }
        if (scenario.closed) assert(await evaluate(cdp, () => /^Fechado · abre hoje às 18:00 ?Veja o cardápio e peça quando abrir\.$/.test(document.querySelector('.shop-home-aviso')?.textContent?.replace(/\s+/g, ' ').trim() ?? '')), 'closed branch two-line notice missing: ' + await evaluate(cdp, () => document.querySelector('.shop-home-aviso')?.textContent ?? '(sem aviso)'));
        await evaluate(cdp, () => window.scrollTo({ top: 0, behavior: 'instant' }));
        await cdp.send('Page.bringToFront');
        await session.waitFor(scenario.width === 1280 ? '.shop-desktop-tabs button' : '.shop-tabbar button');
        await evaluate(cdp, () => document.fonts.ready);
        await evaluate(cdp, () => window.getSelection()?.removeAllRanges());
        await evaluate(cdp, () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await new Promise(resolve => setTimeout(resolve, 500));
        let timer;
        try {
          const filename = scenario.id === 'capa-v5-320-text200' ? 'S1-capa-320-text200.png' : scenario.capture === 'welcome' ? `S1-welcome-${scenario.width}${scenario.textScale === 2 ? '-text200' : ''}${welcomeVariant === 'percent' ? '' : '-' + welcomeVariant}.png` : scenario.capture === 'branches' ? 'S1-branches-390.png' : scenario.closed ? 'S1-closed-390.png' : scenario.promo ? 'S1-promo-390.png' : scenario.width === 1280 ? 'S1-desktop-1280.png' : 'S1-capa-390.png';
          let welcome;
          if (scenario.capture === 'welcome') {
            welcome = await evaluate(cdp, () => { const popup = document.querySelector('.shop-welcome'); return { discount: popup.querySelector('.shop-welcome__discount')?.textContent ?? null, title: popup.querySelector('h3').textContent, width: popup.clientWidth, scrollWidth: popup.scrollWidth, close: document.querySelector('.shop-sheet__close').getBoundingClientRect().toJSON() }; });
            assert(welcomeVariant === 'percent' ? welcome.discount === '10%OFF' : welcomeVariant === 'amount' ? /R\$\s*10,00OFF/.test(welcome.discount) : welcome.discount === null, 'welcome uses exactly the published discount, with no invented fallback');
            assert(welcome.title === store.welcomeCoupon.headline && welcome.scrollWidth <= welcome.width + 1, 'welcome preserves published headline and fits its scrollport');
            assert(welcome.close.width >= 44 && welcome.close.height >= 44 && welcome.close.bottom <= 844, 'welcome close target remains reachable');
          }
          const photographs = await captureProbeVariants(cdp, { name: filename, extras: scenario.id === 'capa-v5' || scenario.id === 'promo-v5' || scenario.capture === 'welcome', width: scenario.width, height: 844 });
          if (welcome) {
            await session.tap('.shop-welcome .shop-action');
            await waitForCondition(cdp, () => !document.querySelector('.shop-welcome'), null, 3000, 'welcome selection closes the popup');
            assert(await evaluate(cdp, () => globalThis.__s1Shell().couponCode === 'BEMVINDO'), 'welcome selection passes the exact coupon code to the existing shell');
          }
          const geometry = await evaluate(cdp, () => { const nav=document.querySelector('.shop-tabbar'); const styles=nav?getComputedStyle(nav):null;return { nav:nav?.getBoundingClientRect().toJSON(), navDisplay:styles?.display, opacity:styles?.opacity,visibility:styles?.visibility,transform:styles?.transform,zIndex:styles?.zIndex,hit:document.elementFromPoint(50,800)?.outerHTML.slice(0,300),scrollY }; });
          results.push({ id: scenario.id, status: 'passed', screenshot: `fotos/${filename}`, photographs, geometry, ...(welcome ? { welcome, welcomeVariant, couponSelectionVerified: true } : {}) });
        } catch (error) { results.push({ id: scenario.id, status: 'failed', screenshotError: String(error), method: 'Page.captureScreenshot', timeoutMs: 20000 }); }
        finally { clearTimeout(timer); }
        continue;
      }
      if (!scenario.legacy) {
        await session.waitFor('.shop-welcome__later'); await session.tap('.shop-welcome__later');
        await waitForCondition(cdp, () => !document.querySelector('.shop-sheet'), null, 3000, 'welcome dismiss');
        await session.tapByText(".shop-fulfillment .shop-choice", "Entrega");
        await waitForCondition(cdp, () => location.pathname.endsWith("/endereco"), null, 3000, "legacy delivery address");
        await evaluate(cdp, () => globalThis.__s1Shell().goTo({ step: "menu" }));
        await waitForCondition(cdp, () => document.querySelector('.shop-homechips')?.textContent.includes('35–55'), null, 3000, 'delivery ETA');
        await session.tap('.shop-refinements > summary'); await session.tap('[data-discovery-favorites]');
        await waitForCondition(cdp, () => !document.querySelector('.shop-section'), null, 3000, 'empty favorite filter');
        await session.tap('.shop-story');
        await waitForCondition(cdp, (id) => document.activeElement?.id === 'sec-' + id, category, 3000, 'category restored and focused');
        assert(await evaluate(cdp, () => document.querySelector('.shop-stories__item')?.classList.contains('is-seen')), 'story not marked seen');
        if (scenario.qr) {
          assert(await evaluate(cdp, () => location.hash === '' && document.querySelector('.shop-home-aviso')?.textContent.includes('Tente novamente')), 'QR failed state absent');
          await session.tap('.shop-home-aviso button');
          await waitForCondition(cdp, () => document.querySelector('.shop-home-aviso')?.textContent.includes('Mesa 12'), null, 3000, 'QR retry');
        }
        await evaluate(cdp, () => window.scrollTo({ top: 0, behavior: 'instant' }));
        await waitForCondition(cdp, () => !document.querySelector('.shop-sticky.is-visible'), null, 3000, 'compact header hidden at top');
        const branchSelector = scenario.promo ? '.shop-promo-header__branch' : '.shop-branch-pill button';
        await session.tap(branchSelector);
        await session.waitFor('.shop-branch');
        assert(await evaluate(cdp, () => document.querySelectorAll('[role="dialog"]').length === 1 && document.querySelector('.shop-branch')?.getAttribute('aria-current') === 'true'), 'branch dialog queue/order');
        await session.tap('.shop-sheet__close');
        await waitForCondition(cdp, () => !document.querySelector('.shop-sheet'), null, 3000, 'branch dismiss');
        assert(await evaluate(cdp, (selector) => document.activeElement === document.querySelector(selector), branchSelector), 'branch focus was not restored to opener');
        await cdp.send('Page.bringToFront');
        await evaluate(cdp, () => { globalThis.__s1Keys=[]; document.addEventListener('keydown',event=>globalThis.__s1Keys.push({key:event.key,target:event.target?.outerHTML.slice(0,90),trusted:event.isTrusted,prevented:event.defaultPrevented})); });
        for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r', unmodifiedText: '\r' } : {}) });
        await session.waitFor('.shop-branch');
        for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
        await waitForCondition(cdp, () => !document.querySelector('.shop-sheet'), null, 3000, 'keyboard branch dismiss');
        assert(await evaluate(cdp, (selector) => document.activeElement === document.querySelector(selector), branchSelector), 'keyboard branch focus was not restored');
        if (!scenario.blocked) {
          await reloadProbePage(cdp, session, '.shop-story');
          assert(await evaluate(cdp, () => document.querySelector('.shop-stories__item')?.classList.contains('is-seen') && !document.querySelector('.shop-welcome')), 'seen/welcome not restored');
        }
        if (scenario.id === 'capa-v5') {
          // Whitebox consumer: invoke the public context API from the current provider fiber.
          // Nothing is exposed or injected into the production source.
          for (const bearer of ['NewS1TrackingTokenA_012345678901234567890', 'NewS1TrackingTokenB_012345678901234567890']) {
            await evaluate(cdp, (value) => globalThis.__s1Shell().goTo({ step: 'done', token: value }), bearer);
            await waitForCondition(cdp, (value) => globalThis.__s1Shell()?.route.token === value && location.pathname.endsWith('/p/' + value), bearer, 5000, 'tracking state/URL');
          }
          await evaluate(cdp, () => history.back());
          await waitForCondition(cdp, () => globalThis.__s1Shell()?.route.token?.includes('TokenA'), null, 5000, 'tracking back A');
          await evaluate(cdp, () => history.back());
          await waitForCondition(cdp, () => globalThis.__s1Shell()?.route.step === 'menu', null, 5000, 'tracking back home');
          await evaluate(cdp, () => history.forward());
          await waitForCondition(cdp, () => globalThis.__s1Shell()?.route.token?.includes('TokenA'), null, 5000, 'tracking forward A');
          await evaluate(cdp, () => history.back());
          await waitForCondition(cdp, () => globalThis.__s1Shell()?.route.step === 'menu', null, 5000, 'return home');
          await session.tapByText('.shop-tabbar button', 'Pedidos'); await session.waitFor('[data-step-title="orders"]');
          assert(await evaluate(cdp, () => document.activeElement?.getAttribute('data-step-title') === 'orders'), 'lazy orders heading focus');
          await session.tap('.shop-tabbar button:first-child');
        }
      }
      const initialControls = await evaluate(cdp, () => [...document.querySelectorAll('.shop-card__save,.shop-card__add')].map(n=>{const r=n.getBoundingClientRect();const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {name:n.closest('article')?.textContent,cls:n.className,rect:r.toJSON(),own:n.contains(hit),hit:hit?.outerHTML?.slice(0,300),other:hit?.closest('article')?.textContent}}));
      if (scenario.legacy) {
        await session.tap('[aria-label="Salvar Burger da Casa nos favoritos"]');
        assert(await evaluate(cdp, () => document.querySelector('[aria-label="Remover Burger da Casa dos favoritos"]')?.getAttribute('aria-pressed') === 'true'), 'real favorite tap after scrolling did not toggle');
        await session.tap('.shop-card__add');
      }
      const data = await evaluate(cdp, () => ({ controls: [...document.querySelectorAll('.shop-card__save,.shop-card__add')].map(n=>{const r=n.getBoundingClientRect();const hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {name:n.closest('article')?.textContent, cls:n.className, rect:r.toJSON(), own:n.contains(hit), hit:hit?.outerHTML?.slice(0,300), other:hit?.closest('article')?.textContent}}), shifts: globalThis.__s1Shifts, runtime: globalThis.__menuGate?.runtimeErrors, csp: globalThis.__menuGate?.cspViolations, width: document.documentElement.scrollWidth, viewport: innerWidth, dialogs: document.querySelectorAll('[role="dialog"]').length, chips: document.querySelector('.shop-homechips')?.textContent }));
      results.push({ id: scenario.id, status: 'passed', initialControls, ...data });
    } catch (error) { results.push({ id: scenario.id, status: 'failed', error: String(error), diagnostic: await evaluate(cdp, () => ({ scrollY, keys: globalThis.__s1Keys, inert: [...document.querySelectorAll("[inert]")].map(n=>({tag:n.tagName,cls:n.className})), body: getComputedStyle(document.body).cssText, bodyStyle: document.body.getAttribute('style'), scrollTop: document.scrollingElement?.scrollTop, sentinel: document.querySelector('.shop-sticky-sentinel')?.getBoundingClientRect().toJSON(), compact: document.querySelector('.shop-sticky')?.outerHTML.slice(0,350), active: document.activeElement?.outerHTML.slice(0,350) })).catch(() => null), body: await evaluate(cdp, () => document.body.innerText.slice(0, 1700)).catch(() => null) }); }
    finally { cdp.close(); await fetch(`http://127.0.0.1:${debug}/json/close/${target.id}`).catch(() => {}); }
  }
} finally {
  if (browser) { await closeProbeBrowser(debug).catch(error => cleanupErrors.push(String(error))); await stopPreview(browser).catch(error => cleanupErrors.push(String(error))); }
  if (server) await stopPreview(server);
  if (profile) await cleanup(profile, 'mawall-s1-probe-browser-').catch(error => cleanupErrors.push(String(error)));
  if (copied) await cleanup(copied, 'mawall-s1-probe-dist-').catch(error => cleanupErrors.push(String(error)));
}
await writeFile(new URL(previewUrl && artifactKind === 'source-dev' ? './galeria-S1-source.json' : captureMode ? './galeria-S1.json' : './galeria-S1-probe.json', import.meta.url), JSON.stringify({ artifactKind, sourceHashBefore, sourceHashAfter: artifactKind === 'source-dev' ? await sourceFingerprint() : null, htmlSha256, receipt, browserVersion, fixture: 'declared local v5 + legacy, no production', results, cleanupErrors }, null, 2));
console.log(JSON.stringify(results.map(({ id, status, error, shifts }) => ({ id, status, error, shifts })), null, 2));
if (results.some((result) => result.status !== 'passed')) process.exitCode = 1;
