/** Built App probe for the states the R0-R4 campaign created. Declared fixtures only; no production requests. */
/*
 * GALERIA FINAL (03/10/2026). As linhas novas da galeria vem dos estados que o
 * proprio gate da loja ja declara (`MESSAGE_STATES` de
 * `restaurant-os/scripts/check-menu-browser-quality.mjs`, o laco
 * `--only-message-states`): mesmo fixture, mesma rota, mesmas esperas
 * (`ready`/`after`), mesmas frases esperadas (`expect`, `expectCta`,
 * `expectHeader`, `forbid`) e a mesma regra das duas linhas
 * (`messageLinesProbe`). A diferenca e so a foto: aqui ela sai por
 * `captureProbeVariants` (claro e escuro, com geometria e SHA256 no manifesto),
 * no esqueleto das sondas de `ondas/`.
 *
 *   boas-vindas                     pop-up de boas-vindas com as condicoes em 1 linha (R4)
 *   acompanhamento-cartao-recusado  cartao recusado no acompanhamento (R4, contrato k2)
 */
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createSpaServer } from '../../../restaurant-os/apps/menu/serve.mjs';
import { availablePort, captureOutput, CdpClient, requestJson, stopPreview, waitForBrowserJson } from '../../../restaurant-os/scripts/check-web-browser-quality.mjs';
import { CLOCK_EPOCH, MENU_FIXTURE, MESSAGE_STATES, QUOTE_FIXTURE, STORE_FIXTURE, deterministicEnvironmentSource, evaluate, installProviderDouble, messageLinesProbe, waitForCondition } from '../../../restaurant-os/scripts/check-menu-browser-quality.mjs';
import { launchProbeBrowser, closeProbeBrowser, captureProbeVariants, probeDistribution, probeReceipt } from './probe-source-artifact.mjs';

const WANTED = [
  { state: 'boas-vindas', file: 'R4-welcome-one-line-390.png' },
  { state: 'acompanhamento-cartao-recusado', file: 'R4-tracking-card-refused-390.png' },
];
const results = [];
let server, browser, profile, copied, debug, htmlSha256, receipt, browserVersion;
const cleanupErrors = [];
async function cleanup(folder, prefix) {
  const target = resolve(folder), child = relative(resolve(tmpdir()), target);
  if (!child || child.startsWith('..') || isAbsolute(child) || !child.startsWith(prefix) || /[\\/]/.test(child)) throw Error('Refusing cleanup outside exact temporary probe folder');
  await rm(target, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
}
const visible = selector => { const element = document.querySelector(selector); return Boolean(element) && element.getBoundingClientRect().height > 0; };
const settle = cdp => evaluate(cdp, () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));

try {
  copied = await mkdtemp(join(tmpdir(), 'mawall-mensagens-probe-dist-'));
  await cp(probeDistribution(), copied, { recursive: true });
  htmlSha256 = createHash('sha256').update(await readFile(join(copied, 'index.html'))).digest('hex');
  receipt = await probeReceipt();
  const port = await availablePort(); server = createSpaServer(copied); await new Promise((done) => server.listen(port, '127.0.0.1', done));
  const previewUrl = `http://127.0.0.1:${port}`;
  debug = await availablePort(); profile = await mkdtemp(join(tmpdir(), 'mawall-mensagens-probe-browser-'));
  browser = launchProbeBrowser({ debuggingPort: debug, userDataDirectory: profile });
  await waitForBrowserJson({ url: `http://127.0.0.1:${debug}/json/version`, timeoutMs: 60000, code: 'MENSAGENS_BROWSER_NOT_READY', browser, browserOutput: captureOutput(browser) });
  for (const wanted of WANTED) {
    const state = MESSAGE_STATES.find(candidate => candidate.id === wanted.state);
    if (!state) throw Error('MESSAGE_STATE_MISSING:' + wanted.state);
    const target = await requestJson(`http://127.0.0.1:${debug}/json/new?about:blank`, { method: 'PUT' });
    const cdp = await CdpClient.connect(target.webSocketDebuggerUrl);
    const record = { id: wanted.state, status: 'running', checks: [] };
    const check = (value, message) => { if (!value) throw Error(message); record.checks.push(message); };
    try {
      await Promise.all([cdp.send('Page.enable'), cdp.send('Runtime.enable'), cdp.send('Network.enable')]);
      browserVersion ??= await cdp.send('Browser.getVersion');
      await cdp.send('Network.setBypassServiceWorker', { bypass: true });
      await cdp.send('Network.setBlockedURLs', { urls: ['*kaspersky-labs.com*', '*kis.v2.scr*'] });
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'light' }] });
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false, screenWidth: 390, screenHeight: 844 });
      // O MESMO ambiente que `auditMessageState` monta para o estado.
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: deterministicEnvironmentSource({
        epoch: CLOCK_EPOCH, slug: STORE_FIXTURE.slug, seededCart: state.seededCart ?? null,
        menu: state.menu ? state.menu() : MENU_FIXTURE, store: { ...STORE_FIXTURE, ...(state.store ?? {}) },
        storeClosed: Boolean(state.storeClosed), status: state.status ?? null, quote: QUOTE_FIXTURE, publicLink: false,
        ...(state.tracking ? { tracking: state.tracking } : {}),
      }) });
      if (state.init) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: state.init });
      await installProviderDouble(cdp, { fullDevice: Boolean(state.cardDouble), onlyDeviceProfile: !state.cardDouble });
      await cdp.send('Page.navigate', { url: `${previewUrl}/pedir/${STORE_FIXTURE.slug}${state.route ?? ''}${state.hash ?? ''}` });
      await waitForCondition(cdp, visible, state.ready, 15000, `estado ${state.id}`);
      if (state.after) await waitForCondition(cdp, visible, state.after, 8000, `estado ${state.id} (depois)`);
      await evaluate(cdp, () => document.fonts.ready); await settle(cdp);
      const shown = await evaluate(cdp, ({ expectIn }) => ({
        text: (expectIn ? document.querySelector(expectIn) : document.querySelector('.shop-home-aviso'))?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
        cta: document.querySelector("[data-screen='tracking'] .shop-order__footer .shop-order__cta")?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
        header: document.querySelector("[data-screen='tracking'] .shop-order__heading")?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
        page: document.body.textContent?.replace(/\s+/g, ' ') ?? '',
        panelHeight: (() => { const panel = document.querySelector('.shop-sheet:has(.shop-welcome) .shop-sheet__panel'); return panel ? Math.round(panel.getBoundingClientRect().height) : null; })(),
        terms: document.querySelector('.shop-welcome__terms')?.textContent?.replace(/\s+/g, ' ').trim() ?? null,
      }), { expectIn: state.expectIn ?? null });
      record.shown = { ...shown, page: undefined };
      if (state.expect) check(state.expect.test(shown.text ?? ''), `the state says what the gate expects (${state.expect})`);
      if (state.expectCta) check(state.expectCta.test(shown.cta ?? ''), `footer exit ${state.expectCta}`);
      if (state.expectHeader) check(state.expectHeader.test(shown.header ?? ''), `header ${state.expectHeader}`);
      if (state.forbid) check(!state.forbid.test(shown.page), `screen never says ${state.forbid}`);
      if (state.panelMaxPx) check(shown.panelHeight !== null && shown.panelHeight <= state.panelMaxPx, `welcome panel <= ${state.panelMaxPx}px at 390 (${shown.panelHeight})`);
      const lines = await evaluate(cdp, messageLinesProbe, { surface: state.id + '@390' });
      record.messageLines = lines;
      check(lines.violations.length === 0, 'two-line rule: no violation at 390 px');
      if (state.id === 'boas-vindas') {
        const terms = lines.measured.find(row => row.kind === 'message' && row.element.startsWith('<p.shop-welcome__terms>'));
        check(terms && terms.lines === 1, `welcome conditions fit in one line at 390 px (${terms?.lines} linha)`);
      }
      record.photographs = await captureProbeVariants(cdp, { name: wanted.file, width: 390, height: 844 });
      record.screenshot = `fotos/${wanted.file}`;
      record.runtimeErrors = await evaluate(cdp, () => globalThis.__menuGate?.runtimeErrors ?? []);
      check(record.runtimeErrors.length === 0, 'no runtime errors');
      record.status = 'passed';
    } catch (error) {
      record.status = 'failed'; record.error = String(error);
      record.body = await evaluate(cdp, () => document.body.innerText.slice(0, 1500)).catch(() => null);
    } finally { results.push(record); cdp.close(); await fetch(`http://127.0.0.1:${debug}/json/close/${target.id}`).catch(() => {}); }
  }
} finally {
  if (browser) { await closeProbeBrowser(debug).catch(error => cleanupErrors.push(String(error))); await stopPreview(browser).catch(error => cleanupErrors.push(String(error))); }
  if (server) await stopPreview(server);
  if (profile) await cleanup(profile, 'mawall-mensagens-probe-browser-').catch(error => cleanupErrors.push(String(error)));
  if (copied) await cleanup(copied, 'mawall-mensagens-probe-dist-').catch(error => cleanupErrors.push(String(error)));
}
await writeFile(new URL('./galeria-mensagens.json', import.meta.url), JSON.stringify({ artifactKind: 'built-dist', htmlSha256, receipt, browserVersion, fixture: 'MESSAGE_STATES of the menu browser gate (declared fixtures, no production)', results, cleanupErrors }, null, 2));
console.log(JSON.stringify(results.map(({ id, status, error, checks }) => ({ id, status, error, checks: checks.length })), null, 2));
if (results.some((result) => result.status !== 'passed')) process.exitCode = 1;
