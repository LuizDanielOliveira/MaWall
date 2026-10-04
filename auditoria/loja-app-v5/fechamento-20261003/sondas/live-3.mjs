// Verificador final 03/10, sonda 2 (so leitura): detalhes da loja (m26, m27, m29, m31, m32, m35) e listas da /baixar.
// Todo pedido que nao seja GET/HEAD/OPTIONS e barrado no navegador e registrado.
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import { messageLinesProbe } from 'file:///C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/scripts/check-menu-browser-quality.mjs';

const OUT = process.argv[2];
const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const port = await new Promise(res => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });
await mkdir(join(OUT, 'fotos'), { recursive: true });
let edge, profile;
async function launch() { profile = await mkdtemp(join(tmpdir(), 'fechamento-live2-')); edge = spawn(EDGE, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' }); }
async function shutdown() { if (edge) { edge.kill(); await sleep(1500); } if (profile) await rm(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 300 }).catch(() => {}); edge = null; profile = null; }
async function json(path, method = 'GET') { for (let i = 0; i < 60; i++) { try { const r = await fetch(`http://127.0.0.1:${port}${path}`, { method }); if (r.ok) return r.json(); } catch {} await sleep(500); } throw Error('EDGE_NOT_READY'); }
class Cdp {
  static async open(ws) { const s = new WebSocket(ws); await new Promise((ok, ko) => { s.onopen = ok; s.onerror = ko; }); return new Cdp(s); }
  constructor(s) { this.s = s; this.n = 0; this.p = new Map(); this.h = []; s.onmessage = e => { const m = JSON.parse(String(e.data)); if (m.id) { const q = this.p.get(m.id); this.p.delete(m.id); m.error ? q.ko(Error(m.error.message)) : q.ok(m.result); } else this.h.forEach(f => f(m)); }; }
  send(method, params = {}) { const id = ++this.n; this.s.send(JSON.stringify({ id, method, params })); return new Promise((ok, ko) => this.p.set(id, { ok, ko })); }
  on(f) { this.h.push(f); }
  close() { this.s.close(); }
}
const evalIn = async (cdp, fn, arg) => { const r = await cdp.send('Runtime.evaluate', { expression: `(${fn.toString()})(${arg === undefined ? '' : JSON.stringify(arg)})`, returnByValue: true, awaitPromise: true }); if (r.exceptionDetails) throw Error('EVAL:' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)); return r.result.value; };
const until = async (cdp, fn, ms = 15000, arg) => { const t = Date.now(); while (Date.now() - t < ms) { if (await evalIn(cdp, fn, arg).catch(() => false)) return true; await sleep(250); } return false; };
const shot = async (cdp, file) => { const r = await cdp.send('Page.captureScreenshot', { format: 'png' }); await writeFile(join(OUT, 'fotos', file), Buffer.from(r.data, 'base64')); return file; };

async function page(width, url) {
  await launch();
  await json('/json/version');
  const target = await json('/json/new?about:blank', 'PUT');
  const cdp = await Cdp.open(target.webSocketDebuggerUrl);
  const log = { blocked: [], exceptions: [], http4xx5xx: [] };
  cdp.on(m => {
    if (m.method === 'Fetch.requestPaused') { const { requestId, request } = m.params; if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) { log.blocked.push(`${request.method} ${request.url.slice(0, 120)}`); cdp.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {}); } else cdp.send('Fetch.continueRequest', { requestId }).catch(() => {}); }
    else if (m.method === 'Runtime.exceptionThrown') log.exceptions.push((m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 300));
    else if (m.method === 'Network.responseReceived' && m.params.response.status >= 400) log.http4xx5xx.push(`${m.params.response.status} ${m.params.response.url.slice(0, 140)}`);
  });
  await Promise.all([cdp.send('Page.enable'), cdp.send('Runtime.enable'), cdp.send('Network.enable')]);
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 2, mobile: true });
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await cdp.send('Page.navigate', { url });
  return { cdp, log, target };
}


const report = { startedAt: new Date().toISOString(), cards: [] };
try {
  for (const width of [360, 390]) {
    const { cdp, log } = await page(width, 'https://pedir.mawall.com.br/pedir/design');
    await until(cdp, () => document.querySelectorAll('.shop-card__hit').length > 0, 25000);
    await until(cdp, () => Boolean(document.querySelector('.shop-welcome__terms')), 6000);
    await evalIn(cdp, () => { const d = document.querySelector('[role=dialog]'); const b = d && [...d.querySelectorAll('button')].find(x => /agora n|fechar/i.test((x.getAttribute('aria-label') || '') + ' ' + x.textContent)); if (b) b.click(); });
    await sleep(800);
    const cards = await evalIn(cdp, () => {
      const lines = el => { if (!el) return 0; const r = document.createRange(); r.selectNodeContents(el); const t = []; for (const b of r.getClientRects()) { if (b.width < 1) continue; const c = (b.top + b.bottom) / 2; if (!t.some(x => Math.abs(x - c) < b.height / 2)) t.push(c); } return t.length; };
      return [...document.querySelectorAll('.shop-grid:not(.shop-grid--rail) .shop-card')].filter(c => c.getBoundingClientRect().height > 2).map(c => {
        const body = c.querySelector('.shop-card__body');
        const name = body?.querySelector('h3, h2, .shop-card__name, strong');
        const desc = body?.querySelector('p, .shop-card__desc');
        return { h: Math.round(c.getBoundingClientRect().height), name: (name?.textContent || '').trim().slice(0, 40), nameLines: lines(name), descLines: lines(desc), bodyTag: Boolean(body?.querySelector('.shop-card__tags')), blocked: Boolean(c.querySelector('.shop-card__blocked')), bodyChildren: [...(body?.children || [])].map(x => x.className.split(' ')[0] + ':' + Math.round(x.getBoundingClientRect().height)).join(',') };
      });
    });
    report.cards.push({ width, cards });
    cdp.close(); await shutdown();
  }
} finally { report.finishedAt = new Date().toISOString(); await writeFile(join(OUT, 'live-3.json'), JSON.stringify(report, null, 2) + "\n"); await shutdown(); }
for (const r of report.cards) { const tall = r.cards.filter(c => c.h > 160); console.log(r.width, 'n', r.cards.length, 'tall>160', tall.length); tall.slice(0, 8).forEach(c => console.log('  ', JSON.stringify(c))); const hist = {}; r.cards.forEach(c => hist[c.h] = (hist[c.h] || 0) + 1); console.log('  hist', JSON.stringify(hist)); }
