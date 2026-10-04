// Verificador final 03/10: sonda SO DE LEITURA da loja no ar (pedir.mawall.com.br/pedir/design).
// Todo pedido de rede que nao seja GET/HEAD/OPTIONS e BARRADO no navegador (Fetch.failRequest)
// e registrado: nenhuma escrita sai desta sonda. Mede com o messageLinesProbe do proprio gate.
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { messageLinesProbe } from 'file:///C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/scripts/check-menu-browser-quality.mjs';

const OUT = process.argv[2];
const URL_STORE = 'https://pedir.mawall.com.br/pedir/design';
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const port = await new Promise(res => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
await mkdir(join(OUT, 'fotos'), { recursive: true });
let edge, profile;
async function launch() { profile = await mkdtemp(join(tmpdir(), 'fechamento-live-')); edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' }); }
async function shutdown() { if (edge) { edge.kill(); await sleep(1500); } if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 300 }).catch(() => {}); edge = null; profile = null; }

async function json(path, method = 'GET') {
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${port}${path}`, { method }); if (r.ok) return r.json(); } catch {} await sleep(500); }
  throw Error('EDGE_NOT_READY');
}
class Cdp {
  static async open(ws) { const s = new WebSocket(ws); await new Promise((ok, ko) => { s.onopen = ok; s.onerror = ko; }); return new Cdp(s); }
  constructor(s) { this.s = s; this.n = 0; this.p = new Map(); this.h = []; s.onmessage = e => { const m = JSON.parse(String(e.data)); if (m.id) { const q = this.p.get(m.id); this.p.delete(m.id); m.error ? q.ko(Error(m.error.message)) : q.ok(m.result); } else this.h.forEach(f => f(m)); }; }
  send(method, params = {}) { const id = ++this.n; this.s.send(JSON.stringify({ id, method, params })); return new Promise((ok, ko) => this.p.set(id, { ok, ko })); }
  on(f) { this.h.push(f); }
  close() { this.s.close(); }
}
const evalIn = async (cdp, fn, arg) => { const r = await cdp.send('Runtime.evaluate', { expression: `(${fn.toString()})(${arg === undefined ? '' : JSON.stringify(arg)})`, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw Error('EVAL:' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)); return r.result.value; };
const until = async (cdp, fn, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await evalIn(cdp, fn).catch(() => false)) return true; await sleep(250); } return false; };
const shot = async (cdp, file) => { const r = await cdp.send('Page.captureScreenshot', { format: 'png' }); await writeFile(join(OUT, 'fotos', file), Buffer.from(r.data, 'base64')); return file; };

const facts = () => {
  const vis = el => { const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(el).visibility !== 'hidden'; };
  const all = [...document.querySelectorAll('button, a, [role=tab], [role=radio], label, span, p, h1, h2, h3, li')].filter(vis);
  const naMesa = all.filter(el => /\bna mesa\b/i.test(el.textContent || '') && el.children.length === 0).map(el => (el.textContent || '').trim().slice(0, 60));
  const terms = document.querySelector('.shop-welcome__terms');
  let termsLines = null, termsText = null, panelH = null;
  if (terms && vis(terms)) {
    const range = document.createRange(); range.selectNodeContents(terms);
    const tops = new Set([...range.getClientRects()].filter(b => b.width > 1).map(b => Math.round(b.top)));
    termsLines = tops.size; termsText = terms.textContent.replace(/\s+/g, ' ').trim();
    const panel = terms.closest('[role=dialog]') || terms.closest('.shop-welcome') || terms.parentElement;
    panelH = Math.round(panel.getBoundingClientRect().height);
  }
  return { url: location.pathname + location.search, h1: (document.querySelector('h1')?.textContent || '').trim().slice(0, 60), scrollWidth: document.scrollingElement.scrollWidth, clientWidth: document.documentElement.clientWidth, naMesa, welcomeOpen: Boolean(terms && vis(terms)), termsLines, termsText, panelH };
};

const report = { startedAt: new Date().toISOString(), url: URL_STORE, runs: [] };
try {
  for (const width of [360, 390]) for (const scheme of ['light', 'dark']) {
    await launch();
    const version = await json('/json/version');
    report.browser = version.Browser;
    const target = await json('/json/new?about:blank', 'PUT');
    const cdp = await Cdp.open(target.webSocketDebuggerUrl);
    const run = { width, scheme, blocked: [], consoleErrors: [], exceptions: [], failedRequests: [], http4xx5xx: [], requests: 0, mpSecurityOnHome: false, surfaces: [] };
    const urls = new Map();
    cdp.on(async m => {
      if (m.method === 'Fetch.requestPaused') {
        const { requestId, request } = m.params;
        if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) { run.blocked.push(`${request.method} ${request.url.slice(0, 140)}`); cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {}); }
        else cdp.send('Fetch.continueRequest', { requestId }).catch(() => {});
      } else if (m.method === 'Network.requestWillBeSent') { run.requests++; urls.set(m.params.requestId, m.params.request.url); if (/mercadopago\.com\/v2\/security\.js/.test(m.params.request.url)) run.mpSecurityOnHome = run.surfaces.length === 0 ? true : run.mpSecurityOnHome; }
      else if (m.method === 'Network.responseReceived') { const s = m.params.response.status; if (s >= 400) run.http4xx5xx.push(`${s} ${m.params.response.url.slice(0, 140)}`); }
      else if (m.method === 'Network.loadingFailed') { if (m.params.errorText !== 'net::ERR_BLOCKED_BY_CLIENT' || true) run.failedRequests.push(`${m.params.errorText} ${m.params.blockedReason ?? ''} ${(urls.get(m.params.requestId) || '').slice(0, 140)}`); }
      else if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'assert')) run.consoleErrors.push(m.params.args.map(a => a.value ?? a.description ?? '').join(' ').slice(0, 300));
      else if (m.method === 'Runtime.exceptionThrown') run.exceptions.push((m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 300));
      else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') run.consoleErrors.push(`[log:${m.params.entry.source}] ${m.params.entry.text.slice(0, 260)} ${m.params.entry.url ?? ''}`.slice(0, 400));
    });
    await Promise.all([cdp.send('Page.enable'), cdp.send('Runtime.enable'), cdp.send('Network.enable'), cdp.send('Log.enable')]);
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 2, mobile: true });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await cdp.send('Page.navigate', { url: URL_STORE });
    const ready = await until(cdp, () => document.querySelectorAll('.shop-card__hit').length > 0, 25000);
    run.homeReady = ready;
    // pop-up de boas-vindas (visitante novo, perfil vazio)
    run.welcomeAppeared = await until(cdp, () => { const t = document.querySelector('.shop-welcome__terms'); return Boolean(t && t.getBoundingClientRect().height > 2); }, 10000);
    await sleep(700);
    const measure = async (name) => {
      const f = await evalIn(cdp, facts);
      const probe = await evalIn(cdp, messageLinesProbe, { surface: `${name}@${width}/${scheme}` });
      const file = await shot(cdp, `live-${name}-${width}-${scheme}.png`);
      run.surfaces.push({ name, facts: f, violations: probe.violations, measuredMessages: probe.measured.filter(x => x.kind === 'message'), shot: file });
    };
    await measure(run.welcomeAppeared ? 'home-boas-vindas' : 'home');
    if (run.welcomeAppeared) {
      // fechar o pop-up (acao so do navegador)
      await evalIn(cdp, () => { const d = document.querySelector('[role=dialog]'); const b = d && [...d.querySelectorAll('button')].find(x => /fechar|agora n|depois|continuar|ver card/i.test((x.getAttribute('aria-label') || '') + ' ' + x.textContent)); if (b) b.click(); else document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return Boolean(b); });
      await until(cdp, () => !document.querySelector('.shop-welcome__terms'), 5000);
      await sleep(600);
      await measure('home');
    }
    // rola a home ate o fim (banners, Clube, lista) e mede de novo no meio e no fim
    for (const frac of [0.5, 1]) { await evalIn(cdp, f => window.scrollTo(0, document.scrollingElement.scrollHeight * f), frac); await sleep(900); await measure(`home-rolada-${Math.round(frac * 100)}`); }
    await evalIn(cdp, () => window.scrollTo(0, 0)); await sleep(400);
    // produto (pagina) pelo primeiro cartao da lista: so navegador
    const opened = await evalIn(cdp, () => { const c = document.querySelector('.shop-card__hit'); if (!c) return false; c.click(); return true; });
    if (opened) { await sleep(1800); await measure('produto'); }
    run.cspMetaInBrowser = await evalIn(cdp, () => document.querySelector('meta[http-equiv=Content-Security-Policy]')?.getAttribute('content')?.slice(-160) ?? null);
    await evalIn(cdp, () => history.back()); await sleep(1500);
    const tabs = await evalIn(cdp, () => [...document.querySelectorAll('.shop-tabbar a, .shop-tabbar button')].map(b => (b.textContent || '').trim()));
    run.tabs = tabs;
    for (const label of tabs.slice(1)) {
      const ok = await evalIn(cdp, l => { const b = [...document.querySelectorAll('.shop-tabbar a, .shop-tabbar button')].find(x => (x.textContent || '').trim() === l); if (!b) return false; b.click(); return true; }, label);
      if (!ok) continue; await sleep(2200);
      await measure('aba-' + label.toLowerCase().normalize('NFD').replace(/[^a-z]/g, ''));
    }
    run.finishedAt = new Date().toISOString();
    report.runs.push(run);
    cdp.close();
    await fetch(`http://127.0.0.1:${port}/json/close/${target.id}`).catch(() => {});
    await shutdown();
  }
} finally {
  report.finishedAt = new Date().toISOString();
  await writeFile(join(OUT, 'live-loja.json'), JSON.stringify(report, null, 2) + '\n');
  await shutdown();
}
const sum = report.runs.map(r => `${r.width}/${r.scheme}: ready=${r.homeReady} welcome=${r.welcomeAppeared} blocked=${r.blocked.length} consoleErr=${r.consoleErrors.length} exc=${r.exceptions.length} http>=400=${r.http4xx5xx.length} violations=${r.surfaces.reduce((a, s) => a + s.violations.length, 0)} mpSecHome=${r.mpSecurityOnHome}`);
console.log(sum.join('\n'));
