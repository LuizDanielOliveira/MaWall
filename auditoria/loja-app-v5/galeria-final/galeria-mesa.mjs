/** Four real built App placements + F5. Only backend/device profile are declared fixtures. */
/*
 * GALERIA FINAL (03/10/2026): copia de `ondas/wave2-table-tracking-browser-probe.mjs` (1k).
 * Fotos em `./fotos/`; relatorio em `./galeria-mesa.json`.
 */
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createSpaServer } from '../../../restaurant-os/apps/menu/serve.mjs';
import { availablePort, captureOutput, CdpClient, requestJson, stopPreview, waitForBrowserJson } from '../../../restaurant-os/scripts/check-web-browser-quality.mjs';
import { MENU_FIXTURE, QUOTE_FIXTURE, STORE_FIXTURE, createSession, evaluate, installProviderDouble, waitForCondition } from '../../../restaurant-os/scripts/check-menu-browser-quality.mjs';
import { captureProbeVariants, closeProbeBrowser, launchProbeBrowser, probeDistribution, probeReceipt, reloadProbePage } from './probe-source-artifact.mjs';
const report = { fixture: 'Built App + serve.mjs + same-origin HTTP API fixture. No production or real financial provider writes.', artifactKind: 'built-dist', cases: [], requests: [] };
const slug = 'table-tracking-proof', productId = 'a1a31731-d86c-4e10-bc87-b82b378ed150', qr = 'a'.repeat(43);
const ref = 'table:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2:e60621b1-75c1-4e4a-947f-ddf7e96b9729';
const menu = structuredClone(MENU_FIXTURE); menu.etag = 'table-tracking-fixture-v1'; menu.categories[0].items[0].id = productId;
const store = { ...STORE_FIXTURE, slug, name: 'Filial da mesa', branchLabel: 'Matriz', theme: 'auto', captcha: null,
  variants: { home: 'CAPA', product: 'PAGE', checkout: 'SINGLE' },
  fulfillment: { pickup: false, delivery: false, table: true }, capabilities: { coupon: false, couponsList: false, addressMap: false, table: true, reviews: false, customerLogin: false },
  onlinePayment: { pix: 'disabled', requiredAboveCents: 0, card: { mode: 'disabled', provider: 'mercadopago', publicKey: null, maxInstallments: 1, minInstallmentCents: 0 } },
  onDeliveryPayment: { cash: true, card: true, pix: true, voucher: true } };
let copied, profile, browser, server, port, tableTrackingToken; const cleanupErrors = [];
const cleanup = async (folder, prefix) => { const path = resolve(folder), child = relative(resolve(tmpdir()), path); if (!child || child.startsWith('..') || isAbsolute(child) || !child.startsWith(prefix) || /[\\/]/.test(child)) throw Error('Unsafe probe cleanup'); await rm(path, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 }); };
try {
  const require = createRequire(new URL('../../../restaurant-os/apps/menu/package.json', import.meta.url));
  const { build } = createRequire(require.resolve('vite'))('esbuild');
  const compiled = await build({ entryPoints: [fileURLToPath(new URL('../../../restaurant-os/apps/menu/src/public-response-schemas.ts', import.meta.url))], bundle: true, write: false, format: 'esm', platform: 'node' });
  const schemas = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
  schemas.storeResponseV1.parse(store); schemas.menuResponseV1.parse(menu);
  copied = await mkdtemp(join(tmpdir(), 'mawall-table-tracking-dist-')); await cp(probeDistribution(), copied, { recursive: true });
  report.htmlSha256 = createHash('sha256').update(await readFile(join(copied, 'index.html'))).digest('hex'); report.receipt = await probeReceipt();
  const spa = createSpaServer(copied), handler = spa.listeners('request')[0];
  server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1'); if (!url.pathname.startsWith('/api/public/v1/')) return handler(request, response);
    let raw = ''; for await (const chunk of request) raw += chunk; const body = raw ? JSON.parse(raw) : null;
    const path = url.pathname.replace('/api/public/v1', ''), base = '/s/' + slug;
    report.requests.push({ path, search: url.search, method: request.method, body, protocol: request.headers['x-public-order-protocol'] ?? null, key: request.headers['idempotency-key'] ?? null });
    const json = (payload, status = 200) => { response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); response.end(JSON.stringify(payload)); };
    if (path === base) return json(store);
    if (path === base + '/menu') return json(menu);
    if (path === base + '/status') return json({ open: true, reason: null, nextOpenAt: null, serverNow: new Date().toISOString(), staleAfter: new Date(Date.now() + 30000).toISOString() });
    if (path === base + '/session') return json({ cartSession: 'fixture-table-session' });
    if (path === base + '/table/' + qr) return json({ tableLabel: 'Mesa 12', sessionOpen: true, tableContextRef: ref });
    if (path === base + '/quote') { assert.equal(body.fulfillment, 'TABLE'); assert.equal(body.orderProtocol, 'v5'); return json({ ...QUOTE_FIXTURE, delivery: { withinRange: true, feeCents: 0, distanceMeters: 0, etaMinutes: null, estimated: false }, coupon: { applied: false, code: null, discountCents: 0, rule: null }, totals: { subtotalCents: body.subtotalCents, feeCents: 0, discountCents: 0, totalCents: body.subtotalCents } }); }
    if (path === base + '/orders') {
      assert.equal(body.fulfillment, 'TABLE'); assert.equal(body.tableContextRef, ref); assert.equal(body.tableToken, qr); assert.equal(request.headers['x-public-order-protocol'], 'v5'); assert.equal(body.clientRequestId, request.headers['idempotency-key']);
      assert.equal(body.card, undefined); assert.equal(body.captchaToken, undefined); assert.equal(body.quoteToken, undefined);
      return json({ trackingToken: tableTrackingToken, status: 'PENDING_REVIEW', totalCents: 3200 });
    }
    if (path === base + '/t/' + tableTrackingToken) {
      // Intentionally emulate the real D30 opt-in: before D30 a read that did
      // not request v5 cannot see serviceMode/tableLabel.
      const additive = url.searchParams.get('view') === 'v5' ? { serviceMode: 'TABLE', tableLabel: 'Mesa 12' } : {};
      return json({ journeyStep: 'EM_PREPARO', fulfillment: 'PICKUP', ...additive, totalCents: 3200, placedAt: new Date(Date.now() - 60000).toISOString(), serverNow: new Date().toISOString(), rejectReason: null, paymentStatus: null, promisedWindow: null,
        displayCode: '#12', acceptedAt: new Date(Date.now() - 40000).toISOString(), readyAt: null, deliveredAt: null, mapImageUrl: 'https://api.mapbox.com/unused.png', courier: { firstName: 'Unused delivery field', vehicle: 'Moto' }, deliveryCode: '123456', items: [{ name: 'Sanduíche', quantity: 1, unitCents: 3200 }] });
    }
    if (path.endsWith('/telemetry') || path.endsWith('/beacon')) { response.writeHead(204); return response.end(); }
    return json({ message: 'No declared fixture route' }, 404);
  });
  const webPort = await availablePort(); await new Promise(resolve => server.listen(webPort, '127.0.0.1', resolve)); const origin = 'http://127.0.0.1:' + webPort;
  port = await availablePort(); profile = await mkdtemp(join(tmpdir(), 'mawall-table-tracking-browser-')); browser = launchProbeBrowser({ debuggingPort: port, userDataDirectory: profile });
  await waitForBrowserJson({ url: `http://127.0.0.1:${port}/json/version`, timeoutMs: 60000, code: 'TABLE_TRACKING_BROWSER_READY', browser, browserOutput: captureOutput(browser) });
  for (const [index, intent] of ['CASH_ON_DELIVERY', 'CARD_ON_DELIVERY', 'PIX_ON_DELIVERY', 'VOUCHER_ON_DELIVERY'].entries()) {
    tableTrackingToken = ['c', 'r', 'p', 'v'][index].repeat(43);
    const target = await requestJson(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }), cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    const record = { intent, checks: [], status: 'running' }; report.cases.push(record); const check = (value, message) => { if (!value) throw Error(message); record.checks.push(message); };
    try {
      await Promise.all([cdp.send('Page.enable'), cdp.send('Runtime.enable'), cdp.send('Network.enable')]); report.browserVersion ??= await cdp.send('Browser.getVersion');
      await cdp.send('Network.setBlockedURLs', { urls: ['*kaspersky-labs.com*', '*kis.v2.scr*'] }); await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false }); await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      cdp.socket.addEventListener('message', event => { const message = JSON.parse(String(event.data)); if (message.method === 'Page.javascriptDialogOpening') void cdp.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); });
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${function (slug, productId, intent) {
        if (sessionStorage.getItem('table-tracking-started') !== intent) { localStorage.clear(); sessionStorage.clear(); sessionStorage.setItem('table-tracking-started', intent); localStorage.setItem('shop:cart:v1:' + slug, JSON.stringify([{ productId, name: 'Sanduiche Simples', priceCents: 3200, quantity: 1, note: null }])); localStorage.setItem('shop:customer:v3', JSON.stringify({ version: 3, remembered: true, name: 'Cliente Mesa', phone: '11987654321', address: null, addresses: [], expiresAt: Date.now() + 86400000 })); }
      }.toString()})(${JSON.stringify(slug)},${JSON.stringify(productId)},${JSON.stringify(intent)});` });
      await installProviderDouble(cdp, { onlyDeviceProfile: true, fullDevice: false }); await cdp.send('Page.navigate', { url: `${origin}/pedir/${slug}/fechar#mesa=${qr}` });
      const session = createSession({ cdp, viewport: { width: 390, height: 844, name: intent }, journey: { id: 'table-tracking' } });
      await session.waitFor('[data-screen=checkout-table] [name=table-payment]'); await session.tap('[name=table-payment][value=' + intent + ']');
      if (intent === 'CASH_ON_DELIVERY') await session.tap('.shop-table__cash label:nth-child(1) input');
      /* GALERIA: a caixa de aceite saiu (R3); o aviso de privacidade apresentado conta como aceite. */ await waitForCondition(cdp, () => !document.querySelector('.shop-table__footer button').disabled, null, 5000, 'valid table submit');
      if (intent === 'CARD_ON_DELIVERY') {
        check(await evaluate(cdp, () => document.body.innerText.includes('Mesa 12')), 'checkout 1k presents the resolved table before placement');
        report.checkoutVariants = await captureProbeVariants(cdp, { name: '1k-TABLE-checkout.png' });
        report.checkoutScreenshot = 'fotos/1k-TABLE-checkout.png'; report.checkoutDesignState = '1k, TABLE without schedule (D26)';
      }
      await new Promise(resolve => setTimeout(resolve, 3200)); await session.tap('.shop-table__footer button'); await session.waitFor('.shop-order--tracking');
      await waitForCondition(cdp, () => document.querySelector('.shop-order__address')?.textContent === 'Na mesa · Mesa 12', null, 5000, 'authoritative TABLE projection');
      const placed = report.requests.filter(row => row.path === '/s/' + slug + '/orders').at(-1); record.clientRequestId = placed.body.clientRequestId;
      check(placed.body.paymentIntent === intent && placed.key === placed.body.clientRequestId, 'actual TABLE placement uses selected presential intent and original durable UUID');
      check(await evaluate(cdp, () => document.querySelector('.shop-order__address')?.textContent === 'Na mesa · Mesa 12'), 'tracking uses server table label before reload');
      await reloadProbePage(cdp, session, '.shop-order--tracking .shop-order__address');
      check(await evaluate(cdp, () => document.querySelector('.shop-order__address').textContent === 'Na mesa · Mesa 12' && document.querySelector('.shop-order__eta-hint').textContent === 'Em preparo'), 'F5 rehydrates TABLE projection without pickup copy');
      check(await evaluate(cdp, () => !/Retire no balcão|Pronto para retirar|Retirado|Mapa da entrega|Unused delivery field|123456/.test(document.body.innerText) && document.querySelectorAll('.shop-order__map,.shop-order__courier,.shop-order__delivery-code').length === 0), 'TABLE never renders delivery map, courier, code or pickup instructions');
      check(report.requests.filter(row => row.path === '/s/' + slug + '/orders').length === index + 1, 'F5 performs read-only tracking and creates no duplicate order');
      check(report.requests.filter(row => row.path === '/s/' + slug + '/t/' + tableTrackingToken).every(row => (row.search === '?view=v5' || row.search === '?view=v5&paymentView=v2') && row.method === 'GET' && row.key === null), 'actual API read opts into v5 before D30 without write headers');
      await evaluate(cdp, () => { window.getSelection()?.removeAllRanges(); window.scrollTo(0, 0); }); await mkdir(new URL('./fotos/', import.meta.url), { recursive: true }); const shot = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }); const name = 'TABLE-tracking-F5-' + intent + '.png'; await writeFile(new URL('./fotos/' + name, import.meta.url), Buffer.from(shot.data, 'base64')); record.screenshot = 'fotos/' + name; record.status = 'passed';
    } catch (error) { record.status = 'failed'; record.error = String(error); process.exitCode = 1; }
    finally { cdp.close(); await requestJson(`http://127.0.0.1:${port}/json/close/${target.id}`).catch(() => {}); }
  }
} catch (error) { report.error = String(error); process.exitCode = 1; }
finally { if (browser) { await closeProbeBrowser(port).catch(() => {}); await stopPreview(browser).catch(() => {}); } if (server) await new Promise(resolve => server.close(resolve)); if (profile) await cleanup(profile, 'mawall-table-tracking-browser-').catch(error => cleanupErrors.push(String(error))); if (copied) await cleanup(copied, 'mawall-table-tracking-dist-').catch(error => cleanupErrors.push(String(error))); }
report.cleanupErrors = cleanupErrors; await writeFile(new URL('./galeria-mesa.json', import.meta.url), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
