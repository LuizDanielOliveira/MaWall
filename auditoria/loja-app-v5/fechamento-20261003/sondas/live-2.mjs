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

const report = { startedAt: new Date().toISOString(), loja: [], baixar: [] };
try {
  for (const width of [360, 390]) {
    const { cdp, log } = await page(width, 'https://pedir.mawall.com.br/pedir/design');
    const row = { width, log };
    await until(cdp, () => document.querySelectorAll('.shop-card__hit').length > 0, 25000);
    // fecha o pop-up de boas-vindas se aparecer
    await until(cdp, () => Boolean(document.querySelector('.shop-welcome__terms')), 6000);
    await evalIn(cdp, () => { const d = document.querySelector('[role=dialog]'); const b = d && [...d.querySelectorAll('button')].find(x => /agora n|fechar/i.test((x.getAttribute('aria-label') || '') + ' ' + x.textContent)); if (b) b.click(); return Boolean(b); });
    await sleep(800);
    row.home = await evalIn(cdp, () => {
      const vis = el => { const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2; };
      const tags = [...document.querySelectorAll('.shop-card__tags > span')].filter(vis).map(s => ({ t: s.textContent.trim(), sw: s.scrollWidth, cw: s.clientWidth }));
      const listCards = [...document.querySelectorAll('.shop-grid:not(.shop-grid--rail) .shop-card')].filter(vis).map(c => Math.round(c.getBoundingClientRect().height));
      const chips = [...document.querySelectorAll('.shop-mobilecats .shop-cats__list > *')].filter(vis);
      const firstChipLeft = chips.length ? Math.round(chips[0].getBoundingClientRect().left) : null;
      const banners = [...document.querySelectorAll('.shop-banner')].filter(vis).map(b => getComputedStyle(b).backgroundColor);
      return { tagsTotal: tags.length, tagsCut: tags.filter(x => x.sw > x.cw + 1), listCardHeights: { n: listCards.length, min: Math.min(...listCards), max: Math.max(...listCards) }, firstChipLeft, bannerBg: [...new Set(banners)], scrollWidth: document.scrollingElement.scrollWidth, clientWidth: document.documentElement.clientWidth };
    });
    await shot(cdp, `live2-home-${width}.png`);
    // montador meio a meio
    const builder = await evalIn(cdp, () => { const c = [...document.querySelectorAll('.shop-card__hit')].find(x => /meio a meio/i.test(x.textContent)); if (!c) return null; const name = (c.querySelector('h3,h2,strong')?.textContent || c.textContent).trim().slice(0, 60); c.click(); return name; });
    if (builder) {
      await sleep(2000);
      row.builder = await evalIn(cdp, () => { const h = document.querySelector('h1'); const r = document.createRange(); r.selectNodeContents(h); const lines = new Set([...r.getClientRects()].map(b => Math.round(b.top))).size; return { h1: h.textContent.trim(), fontPx: parseFloat(getComputedStyle(h).fontSize), lines, cta: [...document.querySelectorAll('button')].map(b => b.textContent.trim()).filter(t => /adicionar/i.test(t)).slice(0, 2) }; });
      row.builder.cardName = builder;
      row.builderProbe = (await evalIn(cdp, messageLinesProbe, { surface: `montador@${width}` })).violations;
      await shot(cdp, `live2-montador-${width}.png`);
      await evalIn(cdp, () => history.back()); await sleep(1500);
    }
    // tela de entrada (login): Conta > Entrar ou criar conta
    await evalIn(cdp, () => { const b = [...document.querySelectorAll('.shop-tabbar a, .shop-tabbar button')].find(x => /conta/i.test(x.textContent)); b && b.click(); });
    await sleep(1800);
    const clicked = await evalIn(cdp, () => { const b = [...document.querySelectorAll('button, a')].find(x => /entrar ou criar conta/i.test(x.textContent)); if (!b) return false; b.click(); return true; });
    if (clicked) {
      await sleep(2500);
      row.entry = await evalIn(cdp, () => { const img = document.querySelector('img.shop-mark, .shop-entry img, .shop-mark img'); const h = document.querySelector('h1'); const sub = h?.parentElement?.querySelector('p'); const top = document.querySelector('.shop-entry__hero, .shop-entry header, .shop-entry'); return { logoImg: Boolean(img), logoSrcHost: img ? new URL(img.src).host : null, h1: h?.textContent.trim(), subtitle: sub?.textContent.trim().slice(0, 80) ?? null, heroBgImage: top ? getComputedStyle(top).backgroundImage.slice(0, 60) : null, text: (document.querySelector('main') || document.body).innerText.replace(/\s+/g, ' ').slice(0, 300) }; });
      row.entryProbe = (await evalIn(cdp, messageLinesProbe, { surface: `entrada@${width}` })).violations;
      await shot(cdp, `live2-entrada-${width}.png`);
    }
    report.loja.push(row);
    cdp.close(); await shutdown();
  }
  for (const width of [360, 390]) for (const tab of ['mac', 'windows']) {
    const { cdp, log } = await page(width, `https://www.mawall.com.br/baixar#${tab}`);
    await until(cdp, () => document.readyState === 'complete', 15000); await sleep(1500);
    await evalIn(cdp, t => { const b = document.querySelector(`#dl-tab-${t}, [data-os="${t}"], [aria-controls*="${t}"]`); b && b.click(); }, tab); await sleep(800);
    const m = await evalIn(cdp, () => {
      const vis = el => { const r = el.getBoundingClientRect(); return r.width > 2 && r.height > 2 && getComputedStyle(el).visibility !== 'hidden'; };
      const lines = el => { const r = document.createRange(); r.selectNodeContents(el); const tops = []; for (const b of r.getClientRects()) { if (b.width < 1) continue; const c = (b.top + b.bottom) / 2; if (!tops.some(t => Math.abs(t - c) < b.height / 2)) tops.push(c); } return tops.length; };
      const items = [...document.querySelectorAll('.dl-list li, .dl-updates > li')].filter(vis).map(li => ({ t: li.textContent.replace(/\s+/g, ' ').trim().slice(0, 70), lines: lines(li) }));
      const notes = [...document.querySelectorAll('.dl-note, [role=status], [role=alert]')].filter(vis).map(n => ({ t: n.textContent.replace(/\s+/g, ' ').trim().slice(0, 70), lines: lines(n) }));
      const steps = [...document.querySelectorAll('.dl-steps li, ol li')].filter(vis).map(li => ({ t: li.textContent.replace(/\s+/g, ' ').trim().slice(0, 50), lines: lines(li) }));
      return { items, over2: items.filter(i => i.lines > 2), notesOver2: notes.filter(n => n.lines > 2), stepsOver2: steps.filter(s => s.lines > 2), scrollWidth: document.scrollingElement.scrollWidth, clientWidth: document.documentElement.clientWidth };
    });
    report.baixar.push({ width, tab, log, ...m });
    await shot(cdp, `live2-baixar-${tab}-${width}.png`);
    cdp.close(); await shutdown();
  }
} finally {
  report.finishedAt = new Date().toISOString();
  await writeFile(join(OUT, 'live-2.json'), JSON.stringify(report, null, 2) + '\n');
  await shutdown();
}
for (const r of report.loja) console.log('loja', r.width, JSON.stringify({ home: r.home, builder: r.builder, builderProbe: r.builderProbe, entry: r.entry && { ...r.entry, text: undefined }, entryProbe: r.entryProbe, blocked: r.log.blocked.filter(b => !/kaspersky/.test(b)), exc: r.log.exceptions, http: r.log.http4xx5xx }));
for (const b of report.baixar) console.log('baixar', b.width, b.tab, 'items', b.items.length, 'over2', JSON.stringify(b.over2), 'notesOver2', JSON.stringify(b.notesOver2), 'stepsOver2', b.stepsOver2.length, 'sw/cw', b.scrollWidth + '/' + b.clientWidth, 'exc', b.log.exceptions.length, 'http', JSON.stringify(b.log.http4xx5xx));
