/** Built App probe for 1t/1u: declared account fixtures, isolated profile; no production requests. */
/*
 * GALERIA FINAL (03/10/2026). Substitui as fotos de `ondas/wave2-S5-probe.mjs`:
 * a entrada so por telefone (perfil local) e o SMS/OTP sairam por decisao do dono
 * (02/10, D-R3-1: "a conta entra por telefone e senha"). As duas telas atuais:
 *   1u  a entrada por telefone e senha (`PasswordLogin`), em `/entrar`;
 *   1t  a conta entrada (`VerifiedAccountScreen`), em `/conta`.
 * Mesmo esqueleto das sondas de `ondas/` (dist copiado para pasta temporaria,
 * `serve.mjs`, Edge isolado, `captureProbeVariants`) e o servidor de contas
 * dublado da sonda de UX do cupom (`correcoes-20261002/ux-probe/coupon-ux-probe.mjs`,
 * `uxAccountServer`), reduzido as rotas que estas duas telas leem.
 */
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createSpaServer } from '../../../restaurant-os/apps/menu/serve.mjs';
import { availablePort, captureOutput, CdpClient, requestJson, stopPreview, waitForBrowserJson } from '../../../restaurant-os/scripts/check-web-browser-quality.mjs';
import { CLOCK_EPOCH, MENU_FIXTURE, QUOTE_FIXTURE, STORE_FIXTURE, createSession, deterministicEnvironmentSource, evaluate, waitForCondition } from '../../../restaurant-os/scripts/check-menu-browser-quality.mjs';
import { launchProbeBrowser, closeProbeBrowser, captureProbeVariants, probeDistribution, probeReceipt } from './probe-source-artifact.mjs';

const slug = STORE_FIXTURE.slug;
const token = 'quality-account-session-token-000000000001';
const store = {
  ...STORE_FIXTURE, theme: 'auto', branchLabel: 'Matriz', contactPhone: '11987650000',
  fulfillment: { pickup: true, delivery: true },
  capabilities: { coupon: true, addressMap: false, couponsList: true, customerLogin: true, customerPasswordLogin: true, customerOtpLogin: false, couponConfirmation: true, loyalty: true },
  loyalty: { name: 'Clube da Casa', pointsPerReal: 1, levels: [] },
  requireCustomerAccountBeforePayment: true,
  captcha: { provider: 'turnstile', siteKey: 'quality-turnstile-site-key' },
};
const results = [];
let server, browser, profile, copied, debug, htmlSha256, receipt, browserVersion;
const cleanupErrors = [];
async function cleanup(folder, prefix) {
  const target = resolve(folder), child = relative(resolve(tmpdir()), target);
  if (!child || child.startsWith('..') || isAbsolute(child) || !child.startsWith(prefix) || /[\\/]/.test(child)) throw Error('Refusing cleanup outside exact temporary probe folder');
  await rm(target, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
}
const assert = (value, message) => { if (!value) throw Error(message); };

/** O servidor de contas dublado (viaja por toString), de `coupon-ux-probe.mjs`. */
function accountServer(spec) {
  const inner = globalThis.fetch;
  const REF = 'account:v1:00000000-0000-4000-8000-0000000c0ffe';
  const ledger = globalThis.__galeriaConta = { me: 0, auth: 0, unmapped: [] };
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  const bearer = (init) => { const headers = init.headers ?? {}; const value = typeof headers.get === 'function' ? headers.get('authorization') : Object.entries(headers).find(([key]) => key.toLowerCase() === 'authorization')?.[1]; return value === `Bearer ${spec.token}`; };
  if (spec.signedIn) { try { sessionStorage.setItem(`shop:account-session:v1:${spec.slug}`, spec.token); } catch { /* sem storage */ } }
  globalThis.turnstile = { render(_element, options) { setTimeout(() => options.callback('quality-turnstile-proof-0001'), 40); return 'quality-turnstile-widget'; }, remove() {} };
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (!url.pathname.includes('/public/v1/')) return inner(input, init);
    const method = String(init.method || 'GET').toUpperCase();
    const path = url.pathname.slice(url.pathname.indexOf('/public/v1/'));
    if (method === 'GET' && /\/me$/.test(path)) {
      ledger.me += 1;
      if (!bearer(init)) return json({ code: 'CUSTOMER_SESSION_REQUIRED' }, 401);
      return json({ customerContextRef: REF, name: 'Luiz Teste', phoneMasked: '(11) 9****-4321', since: '2026-10-01T18:24:14.000Z', preferredBranchSlug: null, loyalty: null, addresses: [], phone: '+5511987654321', hasPassword: true, recoveryEmailVerified: true, recoveryEmailMasked: 'l***@exemplo.com', marketingOptIn: false });
    }
    if (method === 'GET' && /\/me\/orders$/.test(path)) return json({ orders: [] });
    if (method === 'GET' && /\/me\/loyalty$/.test(path)) {
      if (spec.loyalty !== 'ok') return json({ code: 'GALERIA_CLUBE_FORA', message: 'Clube fora do ar (estado de erro declarado).' }, 503);
      return json({ enabled: true, name: 'Clube da Casa', points: 120, pointsPerReal: 1, level: null, nextReward: { name: 'Refrigerante Lata', costPoints: 200 }, rewards: [{ id: 'reward-refri', name: 'Refrigerante Lata', emoji: '🥤', imageUrl: null, costPoints: 200, productId: 'prod-refri', amountOffCents: 800, available: true, canRedeem: false }], coupons: [] });
    }
    if (method === 'GET' && /\/coupons$/.test(path)) return json({ coupons: [] });
    if (/\/auth\//.test(path)) { ledger.auth += 1; return json({ code: 'GALERIA_SEM_LOGIN', message: 'A galeria nao entra pela tela.' }, 503); }
    return inner(input, init);
  };
}

try {
  copied = await mkdtemp(join(tmpdir(), 'mawall-conta-probe-dist-'));
  await cp(probeDistribution(), copied, { recursive: true });
  htmlSha256 = createHash('sha256').update(await readFile(join(copied, 'index.html'))).digest('hex');
  receipt = await probeReceipt();
  const port = await availablePort(); server = createSpaServer(copied); await new Promise((done) => server.listen(port, '127.0.0.1', done));
  const previewUrl = `http://127.0.0.1:${port}`;
  debug = await availablePort(); profile = await mkdtemp(join(tmpdir(), 'mawall-conta-probe-browser-'));
  browser = launchProbeBrowser({ debuggingPort: debug, userDataDirectory: profile });
  await waitForBrowserJson({ url: `http://127.0.0.1:${debug}/json/version`, timeoutMs: 60000, code: 'CONTA_BROWSER_NOT_READY', browser, browserOutput: captureOutput(browser) });
  for (const scenario of [
    { id: '1u-entrada-senha', route: '/entrar', signedIn: false, file: 'S5-password-entry-390.png' },
    { id: '1t-conta', route: '/conta', signedIn: true, loyalty: 'ok', file: 'S5-account-390.png' },
    // Extra (fora da galeria): o Clube fora do ar na conta. Registra o botao
    // "Tentar de novo" sem estilo proprio, achado durante esta galeria.
    { id: 'extra-conta-clube-falhou', route: '/conta', signedIn: true, loyalty: 'fail', file: 'extra-account-club-failed-390.png', extra: true },
  ]) {
    const target = await requestJson(`http://127.0.0.1:${debug}/json/new?about:blank`, { method: 'PUT' });
    const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    const record = { id: scenario.id, status: 'running', checks: [] };
    const check = (value, message) => { assert(value, message); record.checks.push(message); };
    try {
      await Promise.all([cdp.send('Page.enable'), cdp.send('Runtime.enable'), cdp.send('Network.enable')]);
      browserVersion ??= await cdp.send('Browser.getVersion');
      await cdp.send('Network.setBlockedURLs', { urls: ['*kaspersky-labs.com*', '*kis.v2.scr*'] });
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] });
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: deterministicEnvironmentSource({ epoch: CLOCK_EPOCH, slug, store, menu: MENU_FIXTURE, quote: QUOTE_FIXTURE }) });
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${accountServer.toString()})(${JSON.stringify({ slug, token, signedIn: scenario.signedIn, loyalty: scenario.loyalty ?? null })});` });
      await cdp.send('Page.navigate', { url: `${previewUrl}/pedir/${slug}${scenario.route}` });
      const session = createSession({ cdp, viewport: { width: 390, height: 844, name: scenario.id }, journey: { id: scenario.id } });
      if (scenario.signedIn) {
        await session.waitFor('.shop-account .shop-account__logout');
        record.screen = await evaluate(cdp, () => ({ title: document.querySelector('.shop-account h1')?.textContent, rows: [...document.querySelectorAll('.shop-account__row strong')].map(node => node.textContent), me: globalThis.__galeriaConta.me }));
        check(record.screen.title === 'Luiz Teste' && record.screen.me >= 1, 'signed-in account screen renders the declared /me profile');
        if (scenario.loyalty === 'ok') { await session.waitFor('.shop-club__card'); check(await evaluate(cdp, () => !document.querySelector('.shop-club [role=alert]')), 'club card renders the declared catalog, no error'); }
        else {
          await session.waitFor('.shop-club [role=alert]');
          record.retryButton = await evaluate(cdp, () => { const button = [...document.querySelectorAll('.shop-club > button')].at(-1); const style = button ? getComputedStyle(button) : null; return button ? { text: button.textContent, className: button.className, color: style.color, background: style.backgroundColor, appearance: style.appearance } : null; });
        }
        check(!/SMS|código por/i.test(await evaluate(cdp, () => document.body.innerText)), 'account screen offers no SMS/OTP entry');
      } else {
        await session.waitFor('.shop-entry__form input[type=password]');
        record.screen = await evaluate(cdp, () => ({ title: document.querySelector('.shop-entry h1')?.textContent, heading: document.querySelector('.shop-entry__form h2')?.textContent, phone: Boolean(document.querySelector('.shop-entry__form input[type=tel]')), password: Boolean(document.querySelector('.shop-entry__form input[type=password]')), text: document.body.innerText.slice(0, 1200) }));
        check(record.screen.phone && record.screen.password, 'entry asks phone and password');
        check(!/SMS|código por/i.test(record.screen.text), 'entry offers no SMS/OTP code');
      }
      record.photographs = await captureProbeVariants(cdp, { name: scenario.file, width: 390, height: 844 });
      record.screenshot = `fotos/${scenario.file}`;
      record.runtimeErrors = await evaluate(cdp, () => globalThis.__menuGate?.runtimeErrors ?? []);
      check(record.runtimeErrors.length === 0, 'no runtime errors');
      check(await evaluate(cdp, () => globalThis.__galeriaConta.auth === 0), 'no login/register command was sent');
      record.status = 'passed';
    } catch (error) {
      record.status = 'failed'; record.error = String(error);
      record.body = await evaluate(cdp, () => document.body.innerText.slice(0, 1500)).catch(() => null);
    } finally { results.push(record); cdp.close(); await fetch(`http://127.0.0.1:${debug}/json/close/${target.id}`).catch(() => {}); }
  }
} finally {
  if (browser) { await closeProbeBrowser(debug).catch(error => cleanupErrors.push(String(error))); await stopPreview(browser).catch(error => cleanupErrors.push(String(error))); }
  if (server) await stopPreview(server);
  if (profile) await cleanup(profile, 'mawall-conta-probe-browser-').catch(error => cleanupErrors.push(String(error)));
  if (copied) await cleanup(copied, 'mawall-conta-probe-dist-').catch(error => cleanupErrors.push(String(error)));
}
await writeFile(new URL('./galeria-conta.json', import.meta.url), JSON.stringify({ artifactKind: 'built-dist', htmlSha256, receipt, browserVersion, fixture: 'declared local store + account double (no production, no real login)', results, cleanupErrors }, null, 2));
console.log(JSON.stringify(results.map(({ id, status, error, checks }) => ({ id, status, error, checks: checks.length })), null, 2));
if (results.some((result) => result.status !== 'passed')) process.exitCode = 1;
