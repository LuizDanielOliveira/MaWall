// Capturas da /baixar (Windows e Mac) pelo servidor local do site, com a CSP real do vercel.json aplicada.
// Uso: node capture.mjs <saída>. Respeita a trava do navegador compartilhada (r3-browser.lock).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";

const SITE = "C:/Users/Luiz/Documents/GitHub/siteMaWall";
const OUT = process.argv[2] || "C:/Users/Luiz/Documents/GitHub/MaWall/auditoria/desktop-mac-20261003/site-shots";
const LOCK = "C:/Users/Luiz/AppData/Local/Temp/claude/C--Users-Luiz-Documents-GitHub-MaWall/3af1ba94-91c0-454b-8072-d8dffe519426/scratchpad/r3-browser.lock";
// Rótulo da trava: só apagamos a trava que começa com ele, nunca a de outro agente.
const LABEL = "desktop-mac-textos";
const NODE = process.execPath;
const CHROME = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"].find((p) => fs.existsSync(p));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function takeLock() {
  for (;;) {
    let age = Infinity;
    try {
      age = Date.now() - fs.statSync(LOCK).mtimeMs;
    } catch {}
    if (age === Infinity || age > 25 * 60 * 1000) break;
    if (Date.now() - (globalThis.__lastLog || 0) > 60000) { globalThis.__lastLog = Date.now(); log(`trava ocupada (${Math.round(age / 1000)} s): ${fs.readFileSync(LOCK, "utf8").trim()}`); }
    await wait(1000);
  }
  fs.writeFileSync(LOCK, `${LABEL} (página /baixar: textos curtos das listas, rodada do orquestrador) ${new Date().toISOString()}\n`);
  log("trava tomada");
}

const freePort = () =>
  new Promise((res) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => res(port));
    });
  });

async function waitHttp(url, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const r = await fetch(url);
      if (r.ok) return r;
    } catch {}
    await wait(250);
  }
  throw new Error(`sem resposta: ${url}`);
}

class Cdp {
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((res, rej) => {
      ws.onopen = res;
      ws.onerror = () => rej(new Error("ws"));
    });
    return new Cdp(ws);
  }
  constructor(ws) {
    this.ws = ws;
    this.seq = 0;
    this.pending = new Map();
    this.handlers = new Map();
    ws.onmessage = (event) => {
      const m = JSON.parse(String(event.data));
      if (m.id) {
        const p = this.pending.get(m.id);
        if (!p) return;
        this.pending.delete(m.id);
        if (m.error) p.rej(new Error(`${p.method}: ${m.error.message}`));
        else p.res(m.result);
      } else for (const h of this.handlers.get(m.method) || []) h(m.params);
    };
  }
  send(method, params = {}) {
    const id = ++this.seq;
    this.ws.send(JSON.stringify({ id, method, params }));
    return new Promise((res, rej) => this.pending.set(id, { res, rej, method }));
  }
  on(method, fn) {
    if (!this.handlers.has(method)) this.handlers.set(method, []);
    this.handlers.get(method).push(fn);
  }
  async eval(expression) {
    const r = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  close() {
    this.ws.close();
  }
}

const CSP = JSON.parse(fs.readFileSync(path.join(SITE, "vercel.json"), "utf8"))
  .headers.find((h) => h.source === "/(.*)")
  .headers.find((h) => h.key === "Content-Security-Policy").value.replace(" upgrade-insecure-requests", "");

const AGENTS = {
  mac: {
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    platform: "MacIntel",
    userAgentMetadata: { brands: [{ brand: "Chromium", version: "130" }], fullVersion: "130.0.0.0", platform: "macOS", platformVersion: "14.5.0", architecture: "arm", model: "", mobile: false, bitness: "64" },
  },
  windows: {
    userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36",
    platform: "Win32",
    userAgentMetadata: { brands: [{ brand: "Chromium", version: "130" }], fullVersion: "130.0.0.0", platform: "Windows", platformVersion: "15.0.0", architecture: "x86", model: "", mobile: false, bitness: "64" },
  },
  iphone: {
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
    platform: "iPhone",
  },
};

async function openPage(browserUrl, { width, height, scheme, agent }) {
  const target = await (await fetch(`${browserUrl}/json/new?about:blank`, { method: "PUT" })).json();
  const cdp = await Cdp.connect(target.webSocketDebuggerUrl);
  cdp.targetId = target.id;
  cdp.problems = [];
  cdp.on("Runtime.exceptionThrown", (p) => cdp.problems.push(`exceção: ${p.exceptionDetails.exception?.description || p.exceptionDetails.text}`));
  cdp.on("Runtime.consoleAPICalled", (p) => {
    if (p.type === "error" || p.type === "warning") cdp.problems.push(`console.${p.type}: ${p.args.map((a) => a.value ?? a.description).join(" ")}`);
  });
  cdp.on("Log.entryAdded", (p) => {
    if (p.entry.level === "error" || p.entry.level === "warning") cdp.problems.push(`log.${p.entry.level}: ${p.entry.text} ${p.entry.url || ""}`);
  });
  // A CSP real do site (vercel.json) entra em cada documento: a página precisa funcionar com ela.
  cdp.on("Fetch.requestPaused", async (p) => {
    try {
      const body = await cdp.send("Fetch.getResponseBody", { requestId: p.requestId });
      const headers = (p.responseHeaders || []).filter((h) => h.name.toLowerCase() !== "content-encoding" && h.name.toLowerCase() !== "content-length");
      headers.push({ name: "Content-Security-Policy", value: CSP });
      await cdp.send("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: p.responseStatusCode || 200, responseHeaders: headers, body: body.base64Encoded ? body.body : Buffer.from(body.body).toString("base64") });
    } catch (e) {
      cdp.problems.push(`fetch: ${e.message}`);
    }
  });
  await Promise.all([cdp.send("Page.enable"), cdp.send("Runtime.enable"), cdp.send("Log.enable")]);
  await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*", resourceType: "Document", requestStage: "Response" }] });
  await cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: agent === "iphone" });
  await cdp.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }, { name: "prefers-reduced-motion", value: "reduce" }] });
  await cdp.send("Emulation.setUserAgentOverride", AGENTS[agent]);
  if (agent === "iphone") await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  return cdp;
}

async function load(cdp, url) {
  await cdp.send("Page.navigate", { url });
  const end = Date.now() + 20000;
  while (Date.now() < end) {
    try {
      if ((await cdp.eval("document.readyState")) === "complete") break;
    } catch {}
    await wait(150);
  }
  // Os desenhos dos passos são preguiçosos: para a captura de página inteira, todos carregam antes.
  await cdp.eval(`(async () => {
    document.querySelectorAll('img[loading="lazy"]').forEach((img) => { img.loading = "eager"; });
    await document.fonts.ready;
    await Promise.all([...document.images].map((img) => img.decode().catch(() => null)));
    return true;
  })()`);
  await wait(300);
}

async function shoot(cdp, file, full) {
  let params = { format: "png" };
  if (full) {
    const { cssContentSize } = await cdp.send("Page.getLayoutMetrics");
    params = { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: cssContentSize.width, height: Math.ceil(cssContentSize.height), scale: 1 } };
  }
  const { data } = await cdp.send("Page.captureScreenshot", params);
  fs.writeFileSync(path.join(OUT, file), Buffer.from(data, "base64"));
  return file;
}

// O estado visível depois da dica pelo sistema: aba escolhida, seção à mostra, avisos, transbordo.
const STATE = `(() => {
  const sel = [...document.querySelectorAll('[data-os-tab]')].filter((t) => t.getAttribute('aria-selected') === 'true').map((t) => t.dataset.osTab);
  const panels = [...document.querySelectorAll('[data-os-panel]')].filter((p) => !p.hidden).map((p) => p.id);
  const here = [...document.querySelectorAll('[data-os-here]')].filter((t) => !t.hidden).map((t) => t.parentNode.dataset.osTab);
  const shown = [...document.querySelectorAll('#dl-hero-phone, #dl-hero-other, [id^="dl-warn"]')].filter((n) => !n.hidden).map((n) => n.id);
  const imgs = [...document.images].map((i) => ({ src: i.getAttribute('src'), ok: i.complete && i.naturalWidth > 0 }));
  const txt = (id) => (document.getElementById(id) || {}).textContent || null;
  const mac = { meta: txt('dl-mac-meta'), arm64: txt('dl-sha-arm64'), x64: txt('dl-sha-x64'), buttons: [...document.querySelectorAll('#mac .dl-btn__text small')].map((n) => n.textContent) };
  return { mac, selected: sel, panels, here, shown, hash: location.hash, overflowX: document.documentElement.scrollWidth - innerWidth, brokenImages: imgs.filter((i) => !i.ok).map((i) => i.src), js: document.documentElement.className };
})()`;

// Quantas linhas ocupa cada mensagem (avisos, passos, dicas, botões, itens de lista) nesta largura. Mostra tudo o que
// começa escondido.
const LINES = `(() => {
  document.querySelectorAll('[data-os-panel], .dl-note, #dl-hero-phone, #dl-hero-other, .dl-copyfail, [id^="dl-warn"]').forEach((n) => { n.hidden = false; });
  document.querySelectorAll('details').forEach((d) => { d.open = true; });
  // Altura do bloco dividida pela altura da linha: um <kbd> ou um link não contam como linha a mais.
  const lines = (el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight));
  const out = [];
  const add = (kind, el) => out.push({ kind, lines: lines(el), text: el.textContent.replace(/\\s+/g, ' ').trim() });
  document.querySelectorAll('.dl-note p').forEach((el) => add('aviso', el));
  document.querySelectorAll('.dl-steps--mac > li > p').forEach((el) => add('passo do Mac', el));
  document.querySelectorAll('.dl-steps--mac > li > h3').forEach((el) => add('título do passo', el));
  document.querySelectorAll('.dl-hint, .dl-req, .dl-os__req, .dl-copyfail').forEach((el) => add('dica', el));
  document.querySelectorAll('.dl-btn__text').forEach((el) => add('botão do Mac', el));
  // Os itens de lista também são mensagens: a rodada anterior não os media e deixou passar 4 itens com 3 linhas.
  document.querySelectorAll('.dl-list li').forEach((el) => add('item de lista', el));
  document.querySelectorAll('.dl-updates > li').forEach((el) => add('item de atualização', el));
  document.querySelectorAll('.dl-steps:not(.dl-steps--mac) > li > p').forEach((el) => add('passo do Windows', el));
  // Onde o navegador quebrou cada item de lista, palavra por palavra (posição vertical de cada palavra). O teste do
  // site quebra o texto a 37 caracteres por linha; estas linhas reais são a calibração dessa régua: um total de
  // caracteres não serve, porque dois itens de 71 caracteres no mesmo cartão davam 2 e 3 linhas.
  const rowsOf = (el) => {
    const rows = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode()); ) {
      const re = /\\S+/g;
      for (let m; (m = re.exec(node.data)); ) {
        const r = document.createRange();
        r.setStart(node, m.index);
        r.setEnd(node, m.index + m[0].length);
        const top = Math.round(r.getClientRects()[0]?.top ?? -1);
        let row = rows.find((x) => Math.abs(x.top - top) < 4);
        if (!row) rows.push((row = { top, words: [] }));
        row.words.push(m[0]);
      }
    }
    return rows.sort((a, b) => a.top - b.top).map((x) => x.words.join(' '));
  };
  const listRows = [...document.querySelectorAll('.dl-list li, .dl-updates > li')].map((li) => ({
    list: (li.closest('.dl-card') ? 'cartão ' : '') + li.parentNode.className + ' ' + ((li.closest('[data-os-panel]') || {}).id || 'as duas'),
    rows: rowsOf(li),
  }));
  const over = out.filter((i) => i.lines > 2);
  return { width: innerWidth, overflowX: document.documentElement.scrollWidth - innerWidth, over, listRows, items: out };
})()`;

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  await takeLock();
  const sitePort = await freePort();
  const server = spawn(NODE, ["scripts/dev.mjs"], { cwd: SITE, env: { ...process.env, PORT: String(sitePort) }, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  const debugPort = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "mawall-baixar-"));
  const chrome = spawn(CHROME, ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--hide-scrollbars", "--force-color-profile=srgb", `--remote-debugging-port=${debugPort}`, `--user-data-dir=${profile}`, "about:blank"], { stdio: "ignore", windowsHide: true });
  const report = { csp: CSP, shots: [], states: [], lines: [], interactions: [], problems: [] };
  try {
    const origin = `http://127.0.0.1:${sitePort}`;
    await waitHttp(`${origin}/baixar`);
    const browserUrl = `http://127.0.0.1:${debugPort}`;
    await waitHttp(`${browserUrl}/json/version`);
    log("navegador e servidor no ar", origin);

    const matrix = [];
    for (const [w, h] of [
      [390, 844],
      [1280, 800],
    ])
      for (const scheme of ["light", "dark"]) for (const agent of ["mac", "windows"]) matrix.push({ width: w, height: h, scheme, agent });
    matrix.push({ width: 390, height: 844, scheme: "light", agent: "iphone" });

    for (const run of matrix) {
      const name = `${run.width}-${run.agent}-${run.scheme}`;
      const cdp = await openPage(browserUrl, run);
      await load(cdp, `${origin}/baixar`);
      const state = await cdp.eval(STATE);
      report.states.push({ name, ...state });
      report.shots.push(await shoot(cdp, `${name}.png`, false));
      if (run.agent !== "iphone") report.shots.push(await shoot(cdp, `${name}-pagina-inteira.png`, true));
      else report.shots.push(await shoot(cdp, `${name}-pagina-inteira.png`, true));
      if (cdp.problems.length) report.problems.push({ name, problems: cdp.problems });
      await cdp.send("Target.closeTarget", { targetId: cdp.targetId }).catch(() => {});
      cdp.close();
      log(name, JSON.stringify(state));
    }

    // Interação: no Mac, um toque leva ao Windows (e o endereço guarda); setas trocam; a conferência acha o arquivo certo.
    {
      const cdp = await openPage(browserUrl, { width: 390, height: 844, scheme: "light", agent: "mac" });
      await load(cdp, `${origin}/baixar`);
      const steps = [];
      steps.push({ step: "início", ...(await cdp.eval(STATE)) });
      await cdp.eval(`document.getElementById('dl-tab-windows').click()`);
      steps.push({ step: "toque em Windows", ...(await cdp.eval(STATE)) });
      await cdp.eval(`(() => { const t = document.getElementById('dl-tab-windows'); t.focus(); t.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })); })()`);
      steps.push({ step: "seta para a direita", ...(await cdp.eval(STATE)), focused: await cdp.eval("document.activeElement.id") });
      const sha = await cdp.eval(`(() => {
        const input = document.getElementById('dl-mac-hash-input');
        const res = [];
        for (const v of [document.getElementById('dl-sha-x64').textContent.toUpperCase() + '  /Users/ana/Downloads/MaWall.zip', document.getElementById('dl-sha-arm64').textContent + '  /Users/ana/Downloads/MaWall-0.1.0-beta.4-macos-arm64.zip', 'ab'.repeat(32), 'abc']) {
          input.value = v; input.dispatchEvent(new Event('blur'));
          res.push([...input.closest('.dl-field').querySelectorAll('[data-hash]')].filter((n) => !n.hidden).map((n) => n.dataset.hash).join(','));
        }
        return res;
      })()`);
      steps.push({ step: "conferência do Mac (x64 em maiúsculas, arm64 como o shasum escreve, outro, curto)", sha });
      // O servidor local não tem os redirecionamentos do Vercel: o clique fica na página (o aviso aparece igual).
      await cdp.eval(`document.addEventListener('click', (e) => e.preventDefault(), true); document.querySelector('#mac [data-started]').click()`);
      steps.push({ step: "depois do clique em chip Apple", started: await cdp.eval(`!document.getElementById('dl-mac-started').hidden`) });
      // A 390 px o aviso fica abaixo da dobra: rola até ele para a captura mostrar o aviso, não a tela de antes.
      await cdp.eval(`document.getElementById('dl-mac-started').scrollIntoView({ block: 'center' })`);
      await wait(200);
      report.shots.push(await shoot(cdp, `390-mac-light-depois-do-clique.png`, false));
      report.interactions = steps;
      if (cdp.problems.length) report.problems.push({ name: "interação", problems: cdp.problems });
      await cdp.send("Target.closeTarget", { targetId: cdp.targetId }).catch(() => {});
      cdp.close();
    }

    // No notebook (1280x800), o que a pessoa vê logo depois do clique, sem rolar.
    {
      const cdp = await openPage(browserUrl, { width: 1280, height: 800, scheme: "light", agent: "mac" });
      await load(cdp, `${origin}/baixar`);
      await cdp.eval(`document.addEventListener('click', (e) => e.preventDefault(), true); document.querySelector('#mac [data-started]').click()`);
      const seen = await cdp.eval(`(() => { const r = document.getElementById('dl-mac-started').getBoundingClientRect(); return { shown: !document.getElementById('dl-mac-started').hidden, top: Math.round(r.top), bottom: Math.round(r.bottom), viewport: innerHeight }; })()`);
      report.interactions.push({ step: "1280x800: clique em chip Apple, sem rolar", ...seen });
      report.shots.push(await shoot(cdp, `1280-mac-light-depois-do-clique.png`, false));
      if (cdp.problems.length) report.problems.push({ name: "interação 1280", problems: cdp.problems });
      await cdp.send("Target.closeTarget", { targetId: cdp.targetId }).catch(() => {});
      cdp.close();
    }

    // Endereço com #mac num Windows: o link que a equipe manda abre o Mac.
    {
      const cdp = await openPage(browserUrl, { width: 1280, height: 800, scheme: "light", agent: "windows" });
      await load(cdp, `${origin}/baixar#mac`);
      report.interactions.push({ step: "Windows abrindo /baixar#mac", ...(await cdp.eval(STATE)) });
      await cdp.send("Target.closeTarget", { targetId: cdp.targetId }).catch(() => {});
      cdp.close();
    }

    // Sem JavaScript: as duas seções, uma depois da outra.
    {
      const cdp = await openPage(browserUrl, { width: 390, height: 844, scheme: "light", agent: "windows" });
      await cdp.send("Emulation.setScriptExecutionDisabled", { value: true });
      await cdp.send("Page.navigate", { url: `${origin}/baixar` });
      await wait(1500);
      report.shots.push(await shoot(cdp, `390-sem-javascript-pagina-inteira.png`, true));
      await cdp.send("Emulation.setScriptExecutionDisabled", { value: false });
      await cdp.send("Target.closeTarget", { targetId: cdp.targetId }).catch(() => {});
      cdp.close();
    }

    // Linhas de cada mensagem a 360 e 390 px.
    for (const width of [360, 390]) {
      const cdp = await openPage(browserUrl, { width, height: 844, scheme: "light", agent: "mac" });
      await load(cdp, `${origin}/baixar`);
      const measured = await cdp.eval(LINES);
      report.lines.push(measured);
      log(`linhas a ${width} px: ${measured.items.length} itens, ${measured.over.length} com mais de 2`, JSON.stringify(measured.over), "maior linha de lista", Math.max(...measured.listRows.flatMap((i) => i.rows.map((r) => r.length))), "caracteres");
      await cdp.send("Target.closeTarget", { targetId: cdp.targetId }).catch(() => {});
      cdp.close();
    }
  } finally {
    chrome.kill();
    server.kill();
    // Devolve só se a trava ainda for nossa: depois de 25 min sem renovação outro agente pode tê-la tomado.
    try {
      if (fs.readFileSync(LOCK, "utf8").startsWith(LABEL)) {
        fs.unlinkSync(LOCK);
        log("trava devolvida");
      } else log("a trava já é de outro agente: não mexi");
    } catch {}
  }
  fs.writeFileSync(path.join(OUT, "relatorio.json"), JSON.stringify(report, null, 2));
  log("pronto", report.shots.length, "capturas");
}

main().catch((e) => {
  console.error(e);
  try {
    if (fs.readFileSync(LOCK, "utf8").startsWith(LABEL)) fs.unlinkSync(LOCK);
  } catch {}
  process.exit(1);
});
