/** Built App + served CSP. API, Turnstile and PSP are declared transport doubles. */
/*
 * GALERIA FINAL (03/10/2026): copia de `ondas/wave2-captcha-App-browser-probe.mjs` (1o), so o
 * caso PIX e com a politica isolada (CAP_POLICY_ISOLATED=1). Sem `schedule` no fixture
 * (agendamento removido 02/10) e sem a caixa de aceite (saiu na R3, #412).
 */
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSpaServer } from '../../../restaurant-os/apps/menu/serve.mjs';
import { availablePort, captureOutput, CdpClient, requestJson, stopPreview, waitForBrowserJson } from '../../../restaurant-os/scripts/check-web-browser-quality.mjs';
import { CLOCK_EPOCH, JOURNEYS, MENU_FIXTURE, QUOTE_FIXTURE, createSession, deterministicEnvironmentSource, evaluate, providerReplyFor, storeFixtureForJourney, waitForCondition } from '../../../restaurant-os/scripts/check-menu-browser-quality.mjs';
import { launchProbeBrowser, closeProbeBrowser, reloadProbePage, captureProbeVariants, probeDistribution, probeReceipt } from './probe-source-artifact.mjs';
const qrFactory = createRequire(new URL('../../../restaurant-os/apps/web/package.json', import.meta.url))('qrcode-generator');
const pixFixture = { code: '00020126580014BR.GOV.BCB.PIX0136quality-storefront-copia-e-cola5204000053039865802BR6009SAO PAULO62070503***6304QUAL' };
const fixtureQr = qrFactory(0, 'M'); fixtureQr.addData(pixFixture.code); fixtureQr.make();
pixFixture.image = fixtureQr.createDataURL(5, 16);

const report = { artifactKind: 'built-dist', fixture: 'Real App/SPA/CSP/secure-fields navigation; API, PSP and CAPTCHA responses are doubles. No real Siteverify, issuer homologation or production activation.', realProviderWrites: 0, cases: [] };
const isolatedPolicy = process.env.CAP_POLICY_ISOLATED === '1';
report.policyTransport = isolatedPolicy ? 'serve.mjs response captured before network antivirus, fulfilled verbatim by CDP in owned profile' : 'normal loopback HTTP; local antivirus may rewrite HTML/meta';
const canonicalResponses = new Map(); let serverOrigin;
let copied, profile, server, browser, port; const cleanupErrors = [];
const cleanup = async (path, prefix) => { const target = resolve(path), child = relative(resolve(tmpdir()), target); if (!child || child.startsWith('..') || isAbsolute(child) || !child.startsWith(prefix) || /[\\/]/.test(child)) throw Error('Unsafe probe cleanup'); await rm(target, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 }); };
function widgetScript() {
  return `(${function () {
    const rows = [], ledger = globalThis.__captchaDouble = { rows, rendered: 0, removed: 0, trustedProofs: 0 };
    window.turnstile = { render(host, options) {
      const id = String(++ledger.rendered), iframe = document.createElement('iframe');
      iframe.title = 'Turnstile fixture'; iframe.width = '300'; iframe.height = '72'; iframe.src = 'https://challenges.cloudflare.com/probe-widget?id=' + id;
      // O widget so e clicavel depois de DESENHADO (fixer da R5, 04/10): o
      // `load` marca a linha; quem clica espera por ele (ver `openWidget`).
      const row = { id, iframe, options, loaded: false }; iframe.addEventListener('load', () => { row.loaded = true; }, { once: true });
      host.append(iframe); rows.push(row); return id;
    }, remove(id) { ledger.removed += 1; rows.find(row => row.id === id)?.iframe.remove(); } };
    addEventListener('message', event => {
      if (event.origin !== 'https://challenges.cloudflare.com' || !event.data?.__captchaProbeTrusted) return;
      const row = rows.find(row => row.iframe.contentWindow === event.source);
      if (row) { ledger.trustedProofs += 1; row.options.callback('declared-proof-' + row.id); }
    });
  }.toString()})();`;
}
function widgetHtml() { return '<!doctype html><meta charset=utf-8><style>body{margin:0}button{width:300px;height:72px;font-size:16px}</style><button>Confirmar verificação de teste</button><script>document.querySelector("button").onclick=e=>parent.postMessage({__captchaProbeTrusted:e.isTrusted},"*");</script>'; }
async function intercept(cdp, record) {
  cdp.socket.addEventListener('message', event => {
    let message; try { message = JSON.parse(String(event.data)); } catch { return; }
    if (message.method !== 'Fetch.requestPaused') return;
    const { requestId, request } = message.params;
    if (isolatedPolicy && new URL(request.url).origin === serverOrigin && new URL(request.url).pathname.startsWith('/pedir/')) {
      void (async () => {
        const path = new URL(request.url).pathname;
        await fetch(serverOrigin + path, { headers: { 'Accept-Encoding': 'identity' } }).then(response => response.arrayBuffer());
        const produced = canonicalResponses.get(path); if (!produced) throw Error('Missing canonical served response');
        record.canonicalDocuments ??= []; record.canonicalDocuments.push({ path, noncePresent: produced.body.toString('utf8').includes("'nonce-"), sha256: createHash('sha256').update(produced.body).digest('hex') });
        await cdp.send('Fetch.fulfillRequest', { requestId, responseCode: produced.status, responseHeaders: Object.entries(produced.headers).map(([name, value]) => ({ name, value: String(value) })), body: produced.body.toString('base64') });
      })().catch(error => { record.fixtureError = String(error); void cdp.send('Fetch.failRequest', { requestId, errorReason: 'Failed' }).catch(() => {}); });
      return;
    }
    let reply;
    if (new URL(request.url).origin === 'https://challenges.cloudflare.com') {
      record.captchaResources.push(request.url.includes('/turnstile/v0/api.js') ? 'fixed-api-script' : 'fixed-widget-iframe');
      reply = { status: 200, headers: { 'Content-Type': request.url.includes('/turnstile/v0/api.js') ? 'application/javascript' : 'text/html' }, body: request.url.includes('/turnstile/v0/api.js') ? widgetScript() : widgetHtml() };
    } else { reply = providerReplyFor(request, { fullDevice: true }); if (reply.unmapped) record.unmapped.push(request.url); }
    cdp.send('Fetch.fulfillRequest', { requestId, responseCode: reply.status, responseHeaders: Object.entries(reply.headers).map(([name, value]) => ({ name, value })), body: Buffer.from(reply.body, 'utf8').toString('base64') }).catch(() => {});
  });
  await cdp.send('Fetch.enable', { patterns: [...(isolatedPolicy ? [serverOrigin + '/pedir/*'] : []), 'https://challenges.cloudflare.com/*', 'https://sdk.mercadopago.com/*', 'https://api.mercadopago.com/*', 'https://secure-fields.mercadopago.com/*', 'https://api-static.mercadopago.com/*', 'https://www.mercadopago.com/*', 'https://www.mercadolibre.com/*'].map(urlPattern => ({ urlPattern })) });
}
async function clickWidget(cdp) {
  // Cross-origin click does not bubble to the outer document's generic tap
  // sentinel. Prove geometry + the child isTrusted message instead of retrying
  // an action that has already removed the iframe and authorized a command.
  const before = await evaluate(cdp, () => __captchaDouble.trustedProofs);
  const spot = await evaluate(cdp, () => { const frame = document.querySelector('.shop-sheet iframe[title="Turnstile fixture"]'); frame.scrollIntoView({ block: 'center' }); const rect = frame.getBoundingClientRect(), x = rect.left + rect.width / 2, y = rect.top + rect.height / 2; if (document.elementFromPoint(x, y) !== frame) throw Error('CAP_IFRAME_COVERED'); return { x, y }; });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...spot, button: 'left', clickCount: 1 });
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...spot, button: 'left', clickCount: 1 });
  await waitForCondition(cdp, before => __captchaDouble.trustedProofs === before + 1, before, 5000, 'trusted cross-origin widget click');
}
function seedAndLoseResponse(slug, pixFixture) {
  const serverKey = 'probe-captcha-server', firstKey = 'probe-captcha-started';
  if (!sessionStorage.getItem(firstKey)) {
    localStorage.clear(); sessionStorage.clear(); sessionStorage.setItem(firstKey, 'true');
    localStorage.setItem('shop:cart:v1:' + slug, JSON.stringify([{ productId: 'prod-simples', name: 'Sanduiche Simples', priceCents: 3200, quantity: 1, note: null }]));
    localStorage.setItem('shop:customer:v3', JSON.stringify({ version: 3, name: 'Cliente de prova', phone: '11987654321', remembered: true, address: null, addresses: [], expiresAt: Date.now() + 86400000 }));
  }
  const native = fetch; globalThis.__capCommands = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (String(init.method).toUpperCase() !== 'POST' || !url.pathname.endsWith('/orders')) return native(input, init);
    const body = JSON.parse(String(init.body)), key = new Headers(init.headers).get('idempotency-key');
    const hadCard = Boolean(body.card?.token), hadCaptcha = Boolean(body.captchaToken), proof = body.captchaToken;
    delete body.card; delete body.captchaToken; const snapshot = JSON.stringify(body);
    __capCommands.push({ key, snapshot, hadCard, hadCaptcha, proof });
    let journal = JSON.parse(sessionStorage.getItem(serverKey) ?? 'null');
    if (journal) {
      journal.attempts += 1; journal.sameKey &&= journal.key === key; journal.sameSnapshot &&= journal.snapshot === snapshot; journal.retryHadCard ||= hadCard;
      sessionStorage.setItem(serverKey, JSON.stringify(journal));
      if (!journal.sameKey || !journal.sameSnapshot) throw Error('CAP_REPLAY_CHANGED_COMMAND');
      if (journal.attempts === 2) return new Response(JSON.stringify({ code: 'PUBLIC_CAPTCHA_FAILED', message: 'Declared admission failure' }), { status: 403, headers: { 'Content-Type': 'application/json' } });
      __menuGate.lastTotalCents = journal.response.totalCents;
      return new Response(JSON.stringify(journal.response), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    const response = await native(input, init), accepted = await response.json();
    if (!response.ok || !accepted.trackingToken || accepted.totalCents <= 0) return new Response(JSON.stringify(accepted), { status: response.status, headers: response.headers });
    if (body.paymentIntent === 'PIX_ONLINE') {
      if (accepted.payment?.qrCodeText !== pixFixture.code) throw Error('Declared PIX QR payload mismatch');
      accepted.payment.qrCodeImageUrl = pixFixture.image;
    }
    // A server double's receipt survives reload; no card/captcha proof is saved.
    journal = { key, snapshot, response: accepted, attempts: 1, ordersCreated: 1, chargesCreated: body.paymentIntent.endsWith('_ONLINE') ? 1 : 0, sameKey: true, sameSnapshot: true, retryHadCard: false };
    sessionStorage.setItem(serverKey, JSON.stringify(journal)); throw new TypeError('Failed to fetch');
  };
}
try {
  copied = await mkdtemp(join(tmpdir(), 'mawall-cap-probe-dist-')); await cp(probeDistribution(), copied, { recursive: true });
  const html = await readFile(join(copied, 'index.html'), 'utf8'); report.htmlSha256 = createHash('sha256').update(html).digest('hex');
  report.receipt = await probeReceipt();
  const webPort = await availablePort(); server = createSpaServer(copied);
  if (isolatedPolicy) server.prependListener('request', (request, response) => {
    const path = new URL(request.url, 'http://127.0.0.1').pathname; if (!path.startsWith('/pedir/')) return;
    let headers = {}, status = 0; const writeHead = response.writeHead, end = response.end;
    response.writeHead = function (code, ...args) { status = code; headers = { ...response.getHeaders(), ...args.find(arg => arg && typeof arg === 'object') }; return writeHead.call(this, code, ...args); };
    response.end = function (body, ...args) { if (body) canonicalResponses.set(path, { status, headers, body: Buffer.from(body) }); return end.call(this, body, ...args); };
  });
  await new Promise(resolve => server.listen(webPort, '127.0.0.1', resolve)); const origin = serverOrigin = 'http://127.0.0.1:' + webPort;
  port = await availablePort(); profile = await mkdtemp(join(tmpdir(), 'mawall-cap-probe-browser-')); browser = launchProbeBrowser({ debuggingPort: port, userDataDirectory: profile });
  await waitForBrowserJson({ url: `http://127.0.0.1:${port}/json/version`, timeoutMs: 60000, code: 'CAP_BROWSER_READY', browser, browserOutput: captureOutput(browser) });
  for (const kind of ['PIX']) {
    const target = await requestJson(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' }), cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    const record = { kind, checks: [], captchaResources: [], unmapped: [], acceptedBeforeUnload: 0, status: 'running' }; report.cases.push(record);
    const check = (condition, message) => { if (!condition) throw Error(message); record.checks.push(message); };
    const stage = name => { record.stage = name; console.log(kind + ' CAP stage: ' + name); };
    const watchdog = setTimeout(() => { record.timeout = true; for (const request of cdp.pending.values()) request.reject(Error('CAP_PROBE_TIMEOUT')); void closeProbeBrowser(port).catch(() => {}); }, 90000);
    try {
      await Promise.all([cdp.send('Page.enable'), cdp.send('Runtime.enable'), cdp.send('Network.enable')]); report.browserVersion ??= await cdp.send('Browser.getVersion');
      cdp.socket.addEventListener('message', event => { let message; try { message = JSON.parse(String(event.data)); } catch { return; } if (message.method === 'Page.javascriptDialogOpening') { if (message.params.type === 'beforeunload') record.acceptedBeforeUnload += 1; void cdp.send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {}); } });
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
      const journey = JOURNEYS.find(candidate => candidate.id === (kind === 'CARD' ? 'card-online' : 'pix-online')), base = storeFixtureForJourney(journey), slug = base.slug;
      const store = { ...base, theme: 'auto', captcha: { provider: 'turnstile', siteKey: 'declared-test-key' }, variants: { home: 'CAPA', product: 'PAGE', checkout: 'SINGLE' } };
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: deterministicEnvironmentSource({ epoch: CLOCK_EPOCH, slug, store, menu: MENU_FIXTURE, quote: QUOTE_FIXTURE, tracking: journey.tracking, preserveStorage: true }) });
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${seedAndLoseResponse.toString()})(${JSON.stringify(slug)},${JSON.stringify(pixFixture)});` });
      await intercept(cdp, record); await cdp.send('Page.navigate', { url: `${origin}/pedir/${slug}/fechar` });
      const session = createSession({ cdp, viewport: { width: 390, height: 844, name: 'CAP-' + kind }, journey });
      await session.waitFor('.shop-co');
      await session.tapByText('.shop-pay__card', kind === 'CARD' ? 'Cartão de crédito' : 'Pix');
      if (kind === 'CARD') {
        await session.waitForCardForm(); await session.typeIntoSecureField('card-secure-number', '5031433215406351'); await session.typeIntoSecureField('card-secure-expiry', '1130'); await session.typeIntoSecureField('card-secure-cvc', '123');
        await session.fill('.shop-cardpay input[autocomplete="cc-name"]', 'CLIENTE TITULAR'); await session.fill('.shop-cardpay input[inputmode="numeric"]', '11144477735'); await session.fill('.shop-cardpay input[type=email]', 'cliente@exemplo.com');
        await evaluate(cdp, () => { globalThis.__originalCardFrames = ['number', 'expiry', 'cvc'].map(name => document.querySelector('#card-secure-' + name + ' iframe')); });
      }
      await session.advanceClock(4000);
      // ESPERA O WIDGET CARREGAR, NAO SO EXISTIR (fixer da R5, 04/10/2026): o
      // `contentWindow` existe antes do documento do iframe; o clique da "second
      // proof" caia num iframe ainda vazio e nao gerava a prova (falhou 1 de 3
      // em c5dbbc63 e 5 de 5 no build final, e passou nos dois com 2,5 s de
      // espera). Uma pessoa so toca o botao depois de ele aparecer: esperar o
      // `load` e o caminho dela, sem afrouxar nenhuma verificacao.
      const openWidget = async () => { await session.waitFor('.shop-sheet iframe[title="Turnstile fixture"]'); await waitForCondition(cdp, () => __captchaDouble?.rows.at(-1)?.iframe.contentWindow !== null && __captchaDouble.rows.at(-1).loaded === true, null, 5000, 'widget iframe'); };
      const sameFrames = () => kind !== 'CARD' ? Promise.resolve(true) : evaluate(cdp, () => __originalCardFrames.every((frame, index) => frame.isConnected && frame === document.querySelector('#card-secure-' + ['number', 'expiry', 'cvc'][index] + ' iframe')));
      stage('first submit'); await session.tap('.shop-bar button[type=submit]'); await openWidget();
      check(await evaluate(cdp, () => __capCommands.length === 0), 'CAP blocks POST before proof');
      check(await evaluate(cdp, () => !document.querySelector('.shop-payment-overlay') && Boolean(document.activeElement.closest('.shop-sheet'))), 'CAP Sheet owns focus without PaymentOverlay competition');
      check(await sameFrames(), 'secure-field instances survive CAP opening');
      await evaluate(cdp, () => __captchaDouble.rows.at(-1).options['expired-callback']()); await session.waitFor('.shop-sheet [role=alert]');
      await session.tapByText('.shop-sheet button', 'Tentar novamente'); await waitForCondition(cdp, () => __captchaDouble.rendered === 2, null, 5000, 'fresh widget after expiry');
      await evaluate(cdp, () => __captchaDouble.rows[0].options.callback('stale-expired-proof'));
      check(await evaluate(cdp, () => __capCommands.length === 0 && Boolean(document.querySelector('.shop-sheet'))), 'expired widget callback cannot authorize the renewed request');
      stage('first cancel'); await session.tapByText('.shop-sheet button', 'Voltar ao pedido'); await waitForCondition(cdp, () => !document.querySelector('.shop-sheet'), null, 5000, 'cancel closes CAP');
      check(await evaluate(cdp, () => __capCommands.length === 0), 'fresh cancellation dispatches no order'); check(await sameFrames(), 'secure-field instances survive CAP cancellation');
      check(await evaluate(cdp, () => document.activeElement?.isConnected && !document.activeElement.closest('[inert]') && document.body.style.overflow !== 'hidden'), 'cancel restores usable focus and scroll');
      if (kind === 'CARD') check(await evaluate(cdp, () => __menuGate.provider.tokenRequests === 1), 'cancelled CARD submit sealed exactly once');
      stage('second submit'); await session.tap('.shop-bar button[type=submit]'); await openWidget();
      if (kind === 'CARD') check(await evaluate(cdp, () => __menuGate.provider.tokenRequests === 2), 'new explicit CARD submit seals once, without remounting fields');
      stage('second proof'); await clickWidget(cdp); await session.waitFor('.shop-payment-overlay.is-recovery');
      const initial = await evaluate(cdp, slug => JSON.parse(localStorage.getItem('shop:public-order:v3:' + slug)).active, slug); record.unknownId = initial.id;
      check(initial.outcome.state === 'unknown' && initial.outcome.attempts === 1, 'lost accepted response retains original unknown journal');
      check(await evaluate(cdp, () => __capCommands.length === 1 && __capCommands[0].hadCaptcha), 'trusted widget double authorizes exactly one transient proof POST');
      stage('F5 unknown'); await reloadProbePage(cdp, session, '.shop-sheet iframe[title="Turnstile fixture"]');
      check(await evaluate(cdp, () => __capCommands.length === 0), 'F5 recovery requires a new widget proof before replay');
      stage('F5 cancel'); await session.tapByText('.shop-sheet button', 'Voltar ao pedido'); await session.waitFor('.shop-payment-overlay.is-recovery');
      const cancelled = await evaluate(cdp, slug => JSON.parse(localStorage.getItem('shop:public-order:v3:' + slug)).active, slug);
      check(cancelled.id === initial.id && cancelled.snapshot === initial.snapshot && cancelled.outcome.attempts === 1, 'cancel after F5 preserves unknown UUID, canonical bytes and attempts');
      stage('retry named 403'); await session.tap('.shop-payment-overlay.is-recovery button'); await openWidget(); await clickWidget(cdp); await session.waitFor('.shop-payment-overlay.is-recovery');
      const refused = await evaluate(cdp, slug => JSON.parse(localStorage.getItem('shop:public-order:v3:' + slug)).active, slug);
      check(refused.id === initial.id && refused.snapshot === initial.snapshot && refused.outcome.state === 'unknown' && refused.outcome.attempts === 2, 'named 403 admission cannot discard an earlier unknown command');
      stage('retry success'); await session.tap('.shop-payment-overlay.is-recovery button'); await openWidget(); await clickWidget(cdp);
      await session.waitFor(kind === 'CARD' ? '.shop-order--tracking' : '.shop-order--pix');
      const serverJournal = await evaluate(cdp, () => JSON.parse(sessionStorage.getItem('probe-captcha-server'))); record.serverJournal = { ...serverJournal, snapshot: undefined, response: undefined };
      check(serverJournal.sameKey && serverJournal.sameSnapshot && serverJournal.ordersCreated === 1 && serverJournal.chargesCreated === 1 && serverJournal.attempts === 3 && !serverJournal.retryHadCard, 'all retries reuse UUID/command and return one existing order/charge without card token');
      check(await evaluate(cdp, () => __menuGate.provider.tokenRequests === 0), 'F5 retry never tokenizes card or introduces a new financial operation');
      check(await evaluate(cdp, () => ![...Object.keys(localStorage), ...Object.keys(sessionStorage)].some(key => /declared-proof|stale-expired-proof|captchaToken/.test(localStorage.getItem(key) || sessionStorage.getItem(key) || ''))), 'CAP proof never reaches durable client storage, even the server fixture receipt');
      const policy = await evaluate(cdp, () => document.querySelector('meta[http-equiv="Content-Security-Policy"]').content); record.servedPolicy = policy;
      record.antivirusRewrotePolicy = /kaspersky|kis\.v2\.scr/.test(policy);
      if (isolatedPolicy) check(!record.antivirusRewrotePolicy && record.canonicalDocuments.length >= 2 && record.canonicalDocuments.every(row => row.noncePresent), 'fresh served nonce/header/meta survive isolated transport without antivirus additions');
      check(policy.includes('https://challenges.cloudflare.com') && policy.includes('https://sdk.mercadopago.com') && policy.includes('https://secure-fields.mercadopago.com') && policy.includes("'nonce-"), 'served CSP retains nonce/PSP and allows exact Cloudflare script/frame origins');
      check(record.captchaResources.includes('fixed-api-script') && record.captchaResources.includes('fixed-widget-iframe') && record.unmapped.length === 0, 'browser actually loads declared Cloudflare script/iframe and mapped PSP under served CSP');
      await evaluate(cdp, () => window.getSelection()?.removeAllRanges()); await mkdir(new URL('./fotos/', import.meta.url), { recursive: true });
      const name = 'CAP-' + kind + (isolatedPolicy ? '-isolated' : '') + '-recovered.png'; record.photographs = await captureProbeVariants(cdp,{name,width:390,height:844}); record.screenshot = 'fotos/' + name; record.status = 'passed';
      if (kind === 'PIX') check(await evaluate(cdp, (fixture) => {
        const image = document.querySelector('.shop-pix__qr');
        return image?.complete && image.naturalWidth > 0 && image.src === fixture.image && document.querySelector('.shop-pix__code')?.textContent === fixture.code;
      }, pixFixture), 'published PIX QR image decodes and matches exactly the declared copy-and-paste payload');
    } catch (error) { record.status = 'failed'; record.error = String(error); record.page = await evaluate(cdp, () => ({ path: location.pathname, text: document.body.innerText.slice(-4500) })).catch(() => null); process.exitCode = 1; }
    finally { clearTimeout(watchdog); cdp.close(); await requestJson(`http://127.0.0.1:${port}/json/close/${target.id}`).catch(() => {}); }
  }
} catch (error) { report.error = String(error); process.exitCode = 1; }
finally {
  if (browser) { await closeProbeBrowser(port).catch(() => {}); await stopPreview(browser).catch(() => {}); } if (server) await new Promise(resolve => server.close(resolve));
  if (profile) await cleanup(profile, 'mawall-cap-probe-browser-').catch(error => cleanupErrors.push(String(error))); if (copied) await cleanup(copied, 'mawall-cap-probe-dist-').catch(error => cleanupErrors.push(String(error)));
}
report.cleanupErrors = cleanupErrors; await writeFile(new URL(isolatedPolicy ? './galeria-pix.json' : './galeria-pix-loopback.json', import.meta.url), JSON.stringify(report, null, 2)); console.log(JSON.stringify(report, null, 2));
