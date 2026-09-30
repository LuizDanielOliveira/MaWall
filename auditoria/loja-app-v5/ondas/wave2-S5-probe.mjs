/** Independent local profile proof: built App, trusted controls, isolated storage/fixtures. No SMS/auth/provider. */
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSpaServer } from '../../../restaurant-os/apps/menu/serve.mjs';
import { availablePort, captureOutput, CdpClient, requestJson, stopPreview, waitForBrowserJson } from '../../../restaurant-os/scripts/check-web-browser-quality.mjs';
import { CLOCK_EPOCH, MENU_FIXTURE, QUOTE_FIXTURE, STORE_FIXTURE, createSession, deterministicEnvironmentSource, evaluate, installProviderDouble, surfaceProbe, waitForCondition } from '../../../restaurant-os/scripts/check-menu-browser-quality.mjs';
import { sourcePreviewOrigin, sourceFingerprint, launchProbeBrowser, closeProbeBrowser, replaceProbeField, captureProbeVariants, probeDistribution, probeReceipt } from './probe-source-artifact.mjs';
const slug = STORE_FIXTURE.slug;
const scenarios = [
  { id: 'local-phone-consent-change-f5', phone: true },
  { id: 'local-address-focus-use-erase-active', addresses: true, seed: true },
  { id: 'local-preference-notifications-back', preferences: true, seed: true },
  { id: 'local-storage-blocked', blocked: true },
].filter(scenario => !process.env.S5_PROBE_SCENARIO || scenario.id === process.env.S5_PROBE_SCENARIO);
const results = [];
let copied, profile, server, browser, htmlSha256, browserVersion, receipt;
let debuggingPort;
const cleanupErrors = [];
let previewUrl = sourcePreviewOrigin();
const artifactKind = previewUrl ? 'source-dev' : 'built-dist';
const sourceHashBefore = previewUrl ? await sourceFingerprint() : null;
async function cleanup(folder, prefix) {
  const target = resolve(folder), child = relative(resolve(tmpdir()), target);
  if (!child || child.startsWith('..') || isAbsolute(child) || !child.startsWith(prefix) || /[\\/]/.test(child)) throw Error('Refusing cleanup outside exact temporary probe folder');
  await rm(target, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
}
try {
  if (!previewUrl) {
    copied = await mkdtemp(join(tmpdir(), 'mawall-s5-probe-dist-'));
    await cp(probeDistribution(), copied, { recursive: true });
    htmlSha256 = createHash('sha256').update(await readFile(join(copied, 'index.html'))).digest('hex');
    receipt = await probeReceipt();
    const port = await availablePort(); server = createSpaServer(copied); await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
    previewUrl = `http://127.0.0.1:${port}`;
  }
  const debug = debuggingPort = await availablePort(); profile = await mkdtemp(join(tmpdir(), 'mawall-s5-probe-browser-'));
  browser = launchProbeBrowser({ debuggingPort: debug, userDataDirectory: profile });
  await waitForBrowserJson({ url: `http://127.0.0.1:${debug}/json/version`, timeoutMs: 60000, code: 'S5_BROWSER_NOT_READY', browser, browserOutput: captureOutput(browser) });
  for (const scenario of scenarios) {
    const target = await requestJson(`http://127.0.0.1:${debug}/json/new?about:blank`, { method: 'PUT' });
    const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    const record = { id: scenario.id, status: 'running', checks: [], surfaces: [] };
    const check = (condition, message) => { if (!condition) throw Error(message); record.checks.push(message); };
    try {
      await Promise.all([cdp.send('Page.enable'), cdp.send('Runtime.enable'), cdp.send('Network.enable')]);
      browserVersion ??= await cdp.send('Browser.getVersion');
      await cdp.send('Network.setBlockedURLs', { urls: ['*kaspersky-labs.com*', '*kis.v2.scr*'] });
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] });
      const store = { ...STORE_FIXTURE, theme: 'auto', name: 'Filial de prova', tenantRef: 'tenant-local-proof', branchLabel: 'Centro', variants: { home: 'CAPA', product: 'PAGE', checkout: 'SINGLE' },
        maxItems: 20, maxOrderCents: 50000, fulfillment: { pickup: true, delivery: true }, capabilities: { coupon: false, customerLogin: false, loyalty: false, addressMap: false, branches: true } };
      // Keep the actual 5s Toast expiry: the shared harness suppresses long timers.
      // Otherwise its artificial permanent toast covers the subsequent erase button.
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: 'globalThis.__s5NativeTimeout = globalThis.setTimeout.bind(globalThis);' });
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: deterministicEnvironmentSource({ epoch: CLOCK_EPOCH, slug, store, menu: MENU_FIXTURE, quote: QUOTE_FIXTURE, preserveStorage: true }) });
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${function (config) {
        const gateTimeout = globalThis.setTimeout;
        globalThis.setTimeout = (handler, delay, ...args) => Number(delay) === 5000 ? globalThis.__s5NativeTimeout(handler, delay, ...args) : gateTimeout(handler, delay, ...args);
        if (!sessionStorage.getItem('s5-started')) {
          localStorage.clear(); sessionStorage.setItem('s5-started', 'true');
          if (config.seed) {
            const now = Date.now();
            const addresses = ['Casa', 'Trabalho', 'Outra casa'].map((label, index) => ({ id: 'local-address-' + index, label, postalCode: '01001000', number: String(index + 12), complement: '', reference: '' }));
            localStorage.setItem('shop:customer:v3', JSON.stringify({ version: 3, name: 'Cliente local', phone: '11987654321', remembered: true, address: null, addresses, savedAt: now, expiresAt: now + 86400000 }));
            const confirmed = { version: 2, id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', createdAt: now, expiresAt: now + 86400000, outcome: { state: 'confirmed', at: now, result: { trackingToken: 'local-active-token-12345678', status: 'PENDING_REVIEW', totalCents: 3200 } } };
            localStorage.setItem('shop:public-order:v3:' + config.slug, JSON.stringify({ version: 3, confirmed: [confirmed] }));
            sessionStorage.setItem('s5-active-before', localStorage.getItem('shop:public-order:v3:' + config.slug));
          }
        }
        const baseFetch = globalThis.fetch;
        globalThis.fetch = (input, init) => {
          const url = new URL(typeof input === 'string' ? input : input.url, location.href);
          if (url.pathname.endsWith('/branches')) return Promise.resolve(new Response(JSON.stringify({ branches: [
            { slug: config.slug, label: 'Centro', name: 'Filial de prova', addressLabel: 'Rua A, 12', open: true, reason: null, nextOpenAt: null, closesAt: null, prepMinutes: { min: 20, max: 40 } },
            { slug: 'quality-north', label: 'Norte', name: 'Filial de prova', addressLabel: 'Rua B, 14', open: true, reason: null, nextOpenAt: null, closesAt: null, prepMinutes: { min: 20, max: 40 } },
          ] }), { status: 200, headers: { 'Content-Type': 'application/json', 'X-Public-Contract-Version': '1' } }));
          return baseFetch(input, init);
        };
        if (config.blocked) Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('Storage disabled by test', 'SecurityError'); } });
        globalThis.__s5Shell = () => {
          const host = document.querySelector('.shop'); const key = host && Object.keys(host).find(k => k.startsWith('__reactFiber')); let fiber = host?.[key]; while (fiber?.return) fiber = fiber.return;
          const stack = [fiber?.stateNode?.current]; while (stack.length) { const node = stack.pop(); if (!node) continue; const value = node.memoizedProps?.value; if (value?.goTo && value?.updateDeviceProfile) return value; stack.push(node.child, node.sibling); } return null;
        };
        document.addEventListener('click', event => { if (event.isTrusted) sessionStorage.setItem('s5-trusted', 'true'); }, true);
      }.toString()})(${JSON.stringify({ ...scenario, slug })});` });
      await installProviderDouble(cdp, { fullDevice: false, onlyDeviceProfile: true });
      await cdp.send('Page.navigate', { url: `${previewUrl}/pedir/${slug}` });
      const session = createSession({ cdp, viewport: { width: 390, height: 844, name: scenario.id }, journey: { id: scenario.id } });
      session.fill = (selector, value) => replaceProbeField(session, cdp, selector, value);
      const snapshot = async label => record.surfaces.push(await evaluate(cdp, surfaceProbe, { surface: label, destructiveTargetPx: 44 }));
      const account = async () => { await session.tapByText('.shop-tabbar button', 'Conta'); await session.waitFor('.shop-account'); };
      const closeSheet = async () => { await session.tap('.shop-sheet__close'); await waitForCondition(cdp, () => !document.querySelector('.shop-sheet'), null, 5000, 'sheet closed'); };
      const editPhone = async () => { await session.tap('.shop-account > .shop-account__edit'); await session.waitFor('.shop-account__form'); await session.tap('.shop-account__form .shop-account__edit'); await session.waitFor('.shop-entry__phone input'); };
      await session.waitFor('.shop-card');
      check(await evaluate(cdp, () => !performance.getEntriesByType('resource').some(entry => /AccountScreen-.*\.js/.test(entry.name))), 'Account chunk not eagerly downloaded on Home');
      await account();
      if (scenario.phone || scenario.blocked) {
        await session.tap('.shop-account__entry .shop-action'); await session.waitFor('.shop-entry__phone input');
        if (scenario.phone) record.photographs = await captureProbeVariants(cdp, { name: 'S5-phone-entry-clean-390.png', width: 390, height: 844 });
        await session.fill('.shop-entry__phone input', '11999'); await session.tap('.shop-entry__submit');
        check(await evaluate(cdp, () => Boolean(document.querySelector('[role=alert]')) && __s5Shell().customer.phone === ''), 'invalid phone remains local editor and changes no profile');
        await session.fill('.shop-entry__phone input', '11999999999');
        check(await evaluate(cdp, () => !document.querySelector('.shop-entry .shop-check input').checked), 'remember starts unchecked');
        if (scenario.blocked) await session.tap('.shop-entry .shop-check');
        await session.tap('.shop-entry__submit'); await session.waitFor('.shop-account');
        check(await evaluate(cdp, () => __s5Shell().customer.phone === '11999999999' && __s5Shell().account === null), 'valid phone creates only a local profile with no bearer');
        if (scenario.blocked) {
          check(await evaluate(cdp, () => __s5Shell().customer.remembered), 'storage blocked still leaves consenting profile usable in memory');
          await session.tap('.shop-account > .shop-account__edit'); await session.waitFor('.shop-account__form');
          await session.fill('.shop-account__form input[autocomplete=name]', 'Nome com storage bloqueado'); await session.tap('.shop-account__form button[type=submit]');
          check(await evaluate(cdp, () => __s5Shell().customer.name === 'Nome com storage bloqueado'), 'blocked storage cannot prevent local edit');
          await cdp.send('Page.reload'); await session.waitFor('.shop-account'); check(await evaluate(cdp, () => __s5Shell().customer.phone === ''), 'storage blocked F5 starts an empty device profile');
        } else {
          check(await evaluate(cdp, () => !localStorage.getItem('shop:customer:v3')), 'without opt-in no phone persists in localStorage');
          await session.tap('.shop-account > .shop-account__edit'); await session.waitFor('.shop-account__form'); await session.fill('.shop-account__form input[autocomplete=name]', 'Nome do aparelho'); await session.tap('.shop-account__form button[type=submit]');
          await editPhone(); await session.fill('.shop-entry__phone input', '+55 (11) 99999-9999'); await session.tap('.shop-entry__submit'); await session.waitFor('.shop-account');
          check(await evaluate(cdp, () => __s5Shell().customer.name === 'Nome do aparelho' && !document.querySelector('.shop-sheet')), 'same formatted +55 phone preserves profile without change confirmation');
          await editPhone(); await session.fill('.shop-entry__phone input', '21999998888'); await session.tap('.shop-entry .shop-check'); await session.tap('.shop-entry__submit'); await session.waitFor('.shop-sheet');
          check(await evaluate(cdp, () => __s5Shell().customer.phone === '11999999999'), 'changed phone requires explicit confirmation');
          await closeSheet(); check(await evaluate(cdp, () => __s5Shell().customer.name === 'Nome do aparelho'), 'cancel phone change preserves previous profile');
          await session.tap('.shop-entry__submit'); await session.waitFor('.shop-sheet'); await session.tap('.shop-sheet .shop-action'); await session.waitFor('.shop-account');
          check(await evaluate(cdp, () => __s5Shell().customer.phone === '21999998888' && __s5Shell().customer.name === '' && __s5Shell().customer.addresses.length === 0), 'confirmed different phone clears previous name and addresses');
          check(await evaluate(cdp, () => JSON.parse(localStorage.getItem('shop:customer:v3')).phone === '21999998888'), 'explicit remember writes valid profile only after confirmation');
          await cdp.send('Page.reload'); await session.waitFor('.shop-account'); check(await evaluate(cdp, () => __s5Shell().customer.phone === '21999998888'), 'opt-in phone survives F5');
          await session.tapByText('.shop-account__row', 'Privacidade'); await session.waitFor('.shop-sheet'); await session.tap('.shop-sheet .shop-check'); await closeSheet();
          check(await evaluate(cdp, () => !localStorage.getItem('shop:customer:v3') && __s5Shell().customer.phone === '21999998888'), 'opting out removes persisted PII but keeps current tab identity');
          await cdp.send('Page.reload'); await session.waitFor('.shop-account'); check(await evaluate(cdp, () => __s5Shell().customer.phone === ''), 'opt-out F5 cannot resurrect profile');
        }
      } else if (scenario.addresses) {
        await session.tapByText('.shop-account__row', 'Meus endereços'); await session.waitFor('.shop-account__address');
        check(await evaluate(cdp, () => document.querySelectorAll('.shop-account__address').length === 3 && ![...document.querySelectorAll('.shop-sheet button')].some(button => button.textContent.includes('Novo endereço'))), 'maximum three saved addresses and no fourth-entry control');
        await session.tap('.shop-account__address button[aria-label^="Editar"]'); await session.waitFor('.shop-account__form');
        check(await evaluate(cdp, () => Boolean(document.activeElement?.closest('.shop-account__form'))), 'editing address puts focus in form');
        await session.tapByText('.shop-account__form-actions button', 'Cancelar'); await session.waitFor('.shop-account__address');
        check(await evaluate(cdp, () => Boolean(document.activeElement?.closest('.shop-sheet'))), 'cancel removed editor retains focus inside modal');
        await session.tap('.shop-account__address button[aria-label^="Editar"]'); await session.waitFor('.shop-account__form'); await session.fill('.shop-account__form input[maxlength="24"]', 'Casa editada'); await session.tap('.shop-account__form-actions button[type=submit]'); await session.waitFor('.shop-account__address');
        check(await evaluate(cdp, () => __s5Shell().customer.addresses[0].label === 'Casa editada' && __s5Shell().customer.addresses.length === 3), 'editing preserves address identity/order and limit');
        check(await evaluate(cdp, () => Boolean(document.activeElement?.closest('.shop-sheet'))), 'save removed editor retains modal focus');
        const quotesBefore = await session.quoteCount(); await session.tapByText('.shop-account__address button', 'Usar neste pedido'); await session.waitFor('.shop-address');
        check(await evaluate(cdp, () => document.querySelector('input[autocomplete=postal-code]').value.replace(/\D/g, '') === '01001000' && __s5Shell().fulfillment === 'DELIVERY'), 'use saved address navigates actual AddressStep prefilled');
        await session.waitForQuote(quotesBefore + 1, { requireCta: false });
        check(await evaluate(cdp, () => location.pathname.endsWith('/endereco') && !document.querySelector('.shop-co')), 'fresh address quote cannot silently accept checkout address');
        await evaluate(cdp, () => history.back()); await session.waitFor('.shop-account');
        check(await evaluate(cdp, () => document.querySelector('.shop-tabbar .is-active').textContent.includes('Conta')), 'browser Back from unconfirmed address returns Account');
        await waitForCondition(cdp, () => !document.querySelector('.shop-toast'), null, 8000, 'real transient toast expires before erase');
        await session.tap('.shop-account__erase'); await session.waitFor('.shop-sheet'); await session.tapByText('.shop-sheet .shop-action', 'Apagar dados'); await waitForCondition(cdp, () => __s5Shell().customer.phone === '', null, 5000, 'forget local profile');
        check(await evaluate(cdp, () => __s5Shell().customer.addresses.length === 0 && !localStorage.getItem('shop:customer:v3') && !localStorage.getItem('shop:orders:v1')), 'erase clears profile, addresses and saved history');
        check(await evaluate(cdp, slug => localStorage.getItem('shop:public-order:v3:' + slug) === sessionStorage.getItem('s5-active-before'), slug), 'erase preserves existing active confirmed journal byte for byte');
        check(await evaluate(cdp, () => __s5Shell().activeOrders.length === 1), 'active order remains reachable after erase');
      } else if (scenario.preferences) {
        await session.tapByText('.shop-account__row', 'Filial preferida'); await session.waitFor('.shop-branch'); await session.tapByText('.shop-branch', 'Norte'); await waitForCondition(cdp, () => !document.querySelector('.shop-sheet'), null, 5000, 'preferred branch modal close');
        check(await evaluate(cdp, slug => location.pathname === '/pedir/' + slug + '/conta', slug), 'preference does not navigate away from public URL branch');
        check(await evaluate(cdp, () => JSON.parse(localStorage.getItem('shop:branch-preference:v1:tenant-local-proof')).branch.slug === 'quality-north'), 'consenting device persists real branch preference');
        await session.tapByText('.shop-account__row', 'Avisos da loja'); await session.waitFor('.shop-sheet'); await session.tap('.shop-sheet .shop-check'); await closeSheet();
        check(await evaluate(cdp, slug => __s5Shell().notificationsEnabled === false && localStorage.getItem('shop:notifications:v1:' + slug) === 'false', slug), 'notification choice updates local behavior and preference');
        await cdp.send('Page.reload'); await session.waitFor('.shop-account'); check(await evaluate(cdp, () => __s5Shell().notificationsEnabled === false), 'notification setting survives F5');
        await session.tapByText('.shop-tabbar button', 'Cardápio'); await session.waitFor('.shop-card'); await account();
        await evaluate(cdp, () => history.back()); await session.waitFor('.shop-card'); check(await evaluate(cdp, () => !document.querySelector('.shop-account')), 'browser Back returns Home after real Account tab navigation');
        await evaluate(cdp, () => history.forward()); await session.waitFor('.shop-account'); check(await evaluate(cdp, () => document.querySelector('.shop-tabbar .is-active').textContent.includes('Conta')), 'browser Forward restores Account and active tab');
      }
      await snapshot('account final state');
      if (scenario.phone || scenario.addresses) {
        await evaluate(cdp, () => document.fonts.ready); await evaluate(cdp, () => window.scrollTo({ top: 0, behavior: 'instant' }));
        await evaluate(cdp, () => window.getSelection()?.removeAllRanges());
        await evaluate(cdp, () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const name = `S5-${scenario.id}-390.png`; record.photographs = [...(record.photographs ?? []), ...await captureProbeVariants(cdp, { name, width: 390, height: 844 })]; record.screenshot = 'evidence/' + name;
      }
      check(await evaluate(cdp, () => __s5Shell().account === null), 'all local actions leave server account credential absent');
      check(await evaluate(cdp, () => sessionStorage.getItem('s5-trusted') === 'true'), 'trusted browser controls used');
      record.status = 'passed';
    } catch (error) { record.status = 'failed'; record.error = String(error); }
    finally { results.push(record); cdp.close(); await requestJson(`http://127.0.0.1:${debug}/json/close/${target.id}`).catch(() => {}); }
  }
} finally {
  if (browser) { await closeProbeBrowser(debuggingPort).catch(() => {}); await stopPreview(browser).catch(() => {}); }
  if (server) await new Promise(resolve => server.close(resolve));
  if (profile) await cleanup(profile, 'mawall-s5-probe-browser-').catch(error => cleanupErrors.push(String(error)));
  if (copied) await cleanup(copied, 'mawall-s5-probe-dist-').catch(error => cleanupErrors.push(String(error)));
}
const sourceHashAfter = sourceHashBefore ? await sourceFingerprint() : null;
await writeFile(new URL(artifactKind==='source-dev'?'./wave2-S5-source-probe.json':'./wave2-S5-probe.json', import.meta.url), JSON.stringify({ fixture: 'Device-local profile only, real App and declared API fixtures; no real SMS or private auth', artifactKind, sourceHashBefore, sourceHashAfter,htmlSha256,receipt,browserVersion,cleanupErrors,results }, null, 2));
console.log(JSON.stringify(results.map(({ id, status, error, checks }) => ({ id, status, error, checks: checks.length })), null, 2));
if (results.some(result => result.status !== 'passed') || sourceHashBefore !== sourceHashAfter) process.exitCode = 1;
