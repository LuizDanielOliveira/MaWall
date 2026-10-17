#!/usr/bin/env node
/*
 * MEDE O MOCKUP DA MAQUININHA NUM CHROME SEM JANELA (PK-27, especificacao-v2.md secao 8.4).
 *
 * Abre docs/design/maquininha/mockup.html pelo file://, sem servidor, e reprova se achar:
 *   - erro de script (excecao ou console.error) em qualquer momento;
 *   - rolagem para o lado dentro de qualquer tela, em qualquer largura;
 *   - texto em mais de 2 linhas (toda folha de texto visivel do quadro; as frases de recado,
 *     titulo, rotulo e linha de estado em 1 linha cada), dinheiro partido entre linhas, rotulo de
 *     botao cortado ou botao fora da caixa;
 *   - alvo de toque abaixo de 44 x 44 px nas superficies v2 (botao, summary, campo, link e papel de
 *     controle; o campo dentro de um <label> conta pelo label);
 *   - QR desenhado que nao bate com o do qrcode-generator: a matriz lida do SVG da tela, sem as duas
 *     mascaras, contra a da biblioteca (e o codificador do mockup com a mascara da biblioteca);
 *   - texto da v1 (PK-02, JSON #maq-cenarios) que nao esta na especificacao.md caractere a caractere
 *     (o de Sxx na propria linha da secao 3; o de uma secao citada, no texto dela), ou proposta fora do
 *     grupo "propostas"; frase do cartao com L1 > 40 ou L2 > 44, proposta com mais de 44;
 *   - frase de cenario S84-S236 com tela que nao aparece no mockup, que difere da especificacao-v2.md
 *     secao 6 (o texto e conferido contra o proprio arquivo da especificacao) ou que passa de uma linha
 *     a 360 ou 390 px;
 *   - a mesma frase Sxx com dois textos em telas diferentes (o que a tabela confere e o primeiro);
 *   - celula fixa (--maq-slot-h da v1, --tq-now-h, .mni-row, a faixa da Mesa, .cm-slot) que nao cabe a
 *     fase mais alta ou que sobra 0,25rem ou mais; a fase mais alta e a maior de todas as rodadas (as
 *     fontes do sistema incluidas: sem internet a pagina tem de caber igual), e primario que muda de
 *     lugar (X ou Y) entre as fases da mesma celula;
 *   - fluxo que nao chega aonde deve: os cliques do revisor do PK-02 (S17 "Usar R$ 30,00", "Outra
 *     maquininha" com a cobranca viva, S06, "Copiar" so com ponteiro grosso), a Conta na Mesa (compor
 *     pelo payLinkQuote da §3.4 -> Gerar Pix -> Ja paguei, com o valor pago e o "faltam" do Pix; a conta ao
 *     vivo entre as fases: "Ver a conta da mesa" nunca diz "Mesa paga" com a mesa devendo, "Pagar tudo" e
 *     "Dividir igual" partem do livre, e o servico dispensado baixa o total na liquidacao; "Pagar meus itens"
 *     nunca passa do livre nem destrava item pago; nenhuma tela com "faltam" negativo ou barra acima de 100%), a carga
 *     do caixa (o roteiro aviso de voz -> Smart imprimindo, com teclado e mouse de verdade) e as coreografias;
 *   - script externo no HTML (ele e autocontido; so as fontes da casa vem de fora, sem bloquear).
 *
 * Uso (de qualquer pasta):
 *   node docs/design/maquininha/medir-mockup.mjs --todas [--saida=<pasta>] [--relatorio=<arquivo.json>]
 *   node docs/design/maquininha/medir-mockup.mjs --v1 | --v2 | --fluxos | --gravar [--larguras=360,390]
 *
 * --todas roda: claro e escuro, normal e reduzido (4 rodadas) com as fontes da casa (se a rede deixar)
 * e uma quinta com as fontes do sistema (Google Fonts bloqueado). Em cada uma: as auditorias v1 (PK-02)
 * e v2 (PK-27) e a altura de cada celula fixa (julgada no fim, contra a maior de todas as rodadas); na
 * primeira, tambem as frases contra a especificacao, os fluxos e a
 * gravacao das coreografias A, C, D, K, N, Q, S, MI-C, CP-D, CP-G e CE-B (quadros da moldura pelo
 * proprio Chrome, montados num tocador HTML em --saida, fora do repositorio por padrao).
 *
 * O navegador e o do repositorio (scripts/lib/headless-browser.mjs): CHROME_BIN manda; senao o Chrome
 * ou o Edge do lugar padrao. Nada aqui entra no build.
 */
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findBrowserExecutable } from "../../../scripts/lib/headless-browser.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const MOCKUP = join(here, "mockup.html");
const SPEC_V2 = join(here, "especificacao-v2.md");
const SPEC_V1 = join(here, "especificacao.md");
const arg = (name) => process.argv.find((v) => v.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
const flag = (name) => process.argv.includes(`--${name}`);
const TODAS = flag("todas") || process.argv.length <= 2;
const DO_V1 = TODAS || flag("v1");
const DO_V2 = TODAS || flag("v2");
const DO_FLOWS = TODAS || flag("fluxos");
const DO_REC = TODAS || flag("gravar");
const OUT_DIR = resolve(arg("saida") ?? join(tmpdir(), `maquininha-gravacoes-${new Date().toISOString().slice(0, 10)}`));
const REPORT = arg("relatorio");
// so para iterar: --larguras=360,390 limita as larguras das auditorias (o aceite usa as quatro)
const ONLY_WIDTHS = arg("larguras") ? arg("larguras").split(",").map(Number) : null;
const AUDIT_OPTS = JSON.stringify(ONLY_WIDTHS ? { widths: ONLY_WIDTHS } : {});
const REM = 16;

// ------------------------------------------------------------------ CDP minimo (WebSocket do Node 22)
class Cdp {
  constructor(ws) {
    this.ws = ws; this.seq = 0; this.pending = new Map(); this.listeners = new Set();
    ws.addEventListener("message", (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${p.method}: ${msg.error.message}`)); else p.resolve(msg.result);
        return;
      }
      for (const l of this.listeners) l(msg);
    });
  }
  static async connect(url) {
    const ws = new WebSocket(url);
    await new Promise((ok, ko) => { ws.addEventListener("open", ok, { once: true }); ws.addEventListener("error", () => ko(new Error("CDP_WS_FALHOU")), { once: true }); });
    return new Cdp(ws);
  }
  send(method, params = {}, sessionId) {
    const id = ++this.seq;
    return new Promise((ok, ko) => {
      this.pending.set(id, { method, resolve: ok, reject: ko });
      this.ws.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
    });
  }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  close() { try { this.ws.close(); } catch { /* ja fechado */ } }
}

async function launch() {
  const exe = findBrowserExecutable();
  const profile = await mkdtemp(join(tmpdir(), "medir-mockup-"));
  const args = [
    ...(process.platform === "win32" && /msedge\.exe$/i.test(exe) ? ["--edge-skip-compat-layer-relaunch"] : []),
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--disable-background-networking", "--disable-component-update", "--disable-sync", "--mute-audio",
    "--allow-file-access-from-files", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "about:blank",
  ];
  const child = spawn(exe, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  const wsUrl = await new Promise((ok, ko) => {
    let buf = "";
    const timer = setTimeout(() => ko(new Error("CHROME_SEM_DEVTOOLS: " + buf.slice(-400))), 30000);
    const take = (chunk) => {
      buf += String(chunk);
      const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
      if (m) { clearTimeout(timer); ok(m[1]); }
    };
    child.stderr.on("data", take); child.stdout.on("data", take);
    child.once("exit", (code) => ko(new Error("CHROME_SAIU: " + code + " " + buf.slice(-400))));
  });
  const cdp = await Cdp.connect(wsUrl);
  return {
    exe, cdp,
    async close() {
      await cdp.send("Browser.close").catch(() => {});
      cdp.close();
      await new Promise((r) => { if (child.exitCode !== null) r(); else { child.once("exit", r); setTimeout(r, 5000); } });
      try { child.kill(); } catch { /* ja saiu */ }
      await rm(profile, { recursive: true, force: true }).catch(() => {});
    },
  };
}

async function openPage(browser, { blockFonts = false } = {}) {
  const { cdp } = browser;
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const send = (m, p) => cdp.send(m, p, sessionId);
  const errors = [];
  const off = cdp.on((msg) => {
    if (msg.sessionId !== sessionId) return;
    if (msg.method === "Runtime.exceptionThrown") {
      const d = msg.params.exceptionDetails;
      errors.push(`excecao: ${d.exception?.description || d.text} (linha ${d.lineNumber})`);
    } else if (msg.method === "Runtime.consoleAPICalled" && msg.params.type === "error") {
      errors.push("console.error: " + msg.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
    }
  });
  await send("Page.enable");
  await send("Runtime.enable");
  await send("Network.enable");
  if (blockFonts) await send("Network.setBlockedURLs", { urls: ["*fonts.googleapis.com*", "*fonts.gstatic.com*"] });
  // 1840 px de largura: a moldura de 1280 px cabe sem escala (as medidas saem em px de verdade)
  await send("Emulation.setDeviceMetricsOverride", { width: 1840, height: 1240, deviceScaleFactor: 1, mobile: false });
  const page = {
    send, errors,
    async eval(expr, timeoutMs = 900000) {
      const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true, timeout: timeoutMs });
      if (r.exceptionDetails) throw new Error("eval: " + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return r.result.value;
    },
    async load() {
      const loaded = new Promise((ok) => { const o = cdp.on((m) => { if (m.sessionId === sessionId && m.method === "Page.loadEventFired") { o(); ok(); } }); });
      await send("Page.navigate", { url: pathToFileURL(MOCKUP).href });
      await loaded;
      // as fontes da casa chegam sem bloquear: espera a folha do Google Fonts (ate 8 s) e as tres familias
      // (a folha e de outra origem: o cssRules nao e legivel; basta ela existir e as faces aparecerem)
      await this.eval(`new Promise((ok) => { const s = performance.now(); const tick = () => { const faces = [...document.fonts].filter((f) => /Hanken|Space Grotesk|JetBrains/.test(f.family)); if (faces.length || performance.now() - s > 8000) ok(faces.length); else setTimeout(tick, 50); }; tick(); })`);
      await this.eval(`Promise.race([Promise.all(['400 16px "Hanken Grotesk"', '700 16px "Hanken Grotesk"', '700 16px "Space Grotesk"', '500 16px "JetBrains Mono"'].map((f) => document.fonts.load(f).catch(() => null))), new Promise((r) => setTimeout(r, 8000))]).then(() => document.fonts.ready).then(() => true)`);
      await this.eval(`(__maq.buildFrame(), new Promise(r => setTimeout(r, 300)))`);
      return this.eval(`({ casa: [...document.fonts].some((f) => f.family.replace(/"/g, "") === "Hanken Grotesk" && f.status === "loaded") && [...document.fonts].some((f) => f.family.replace(/"/g, "") === "Space Grotesk" && f.status === "loaded"), api: typeof window.__maq })`);
    },
    async prefs({ theme, reduced }) {
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: reduced ? "reduce" : "no-preference" }, { name: "prefers-color-scheme", value: theme }] });
      return this.eval(`__maq.setPrefs(${JSON.stringify({ theme, reduced })})`);
    },
    // toque de verdade: mouse no centro do elemento (coordenadas da janela)
    async click(selector) {
      const box = await this.eval(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      if (!box) throw new Error("sem elemento para tocar: " + selector);
      await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
      await send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
      await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });
    },
    async type(text) { await send("Input.insertText", { text }); },
    async key(key, code = key, vk = 13) {
      await send("Input.dispatchKeyEvent", { type: "keyDown", key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    },
    async close() { off(); await cdp.send("Target.closeTarget", { targetId }).catch(() => {}); },
  };
  return page;
}

// ------------------------------------------------------------------ a §6 da especificacao, frase a frase
async function specPhrases() {
  const spec = await readFile(SPEC_V2, "utf8");
  const a = spec.indexOf("## 6. Cenários novos"), b = spec.indexOf("### 6.8", a);
  if (a < 0 || b < 0) throw new Error("ESPEC_SEM_SECAO_6");
  const out = {};
  for (const line of spec.slice(a, b).split("\n")) {
    const m = /^\| (S\d+) \|/.exec(line);
    if (!m) continue;
    const tela = line.split(/(?<!\\)\|/).map((c) => c.trim())[4];
    const fr = [];
    const re = /(?:(página|Caixa|Mesa|Recebimento|en-US|chip): )?\*\*([^*]+)\*\*(?: \/ ([^;→]+?))?(?=\s*(?:;|→|$))/g;
    let x;
    while ((x = re.exec(tela))) fr.push({ ...(x[1] ? { onde: x[1] } : {}), l1: x[2].trim(), l2: x[3] ? x[3].trim() : null });
    const fala = /\(fala\) "([^"]+)"/.exec(tela);
    if (fala) fr.push({ onde: "fala", l1: fala[1], l2: null });
    // "chip: **Virtual** · teste" (S135): o texto segue o negrito, sem barra
    if (!fr.length) { const c = /\*\*([^*]+)\*\*/.exec(tela); if (c) fr.push({ onde: "chip", l1: c[1], l2: null }); }
    out[m[1]] = { tela, fr };
  }
  return out;
}

// ------------------------------------------------------------------ os textos da v1 contra a especificacao.md
// Cada texto do JSON da v1 com origem: "Sxx" -> a linha | Sxx | da secao 3 tem o texto inteiro; "§x.y" ->
// o texto da secao x.y (do titulo dela ao proximo titulo do mesmo nivel ou acima) tem o texto inteiro.
// O grupo "propostas" e o src "proposta" nao estao na especificacao: so contam, e cabem em 44 caracteres.
async function checkTextsV1(j) {
  const spec = (await readFile(SPEC_V1, "utf8")).replace(/\r/g, "");
  const lines = spec.split("\n");
  const rowOf = (id) => lines.find((l) => l.startsWith(`| ${id} |`)) || null;
  const sectionOf = (sec) => {
    // "§x.y" pelo numero; um nome ("Resumo") pelo titulo que o contem
    const i = /^\d/.test(sec) ? lines.findIndex((l) => new RegExp(`^(#{2,4}) ${sec.replace(".", "\\.")}[ .]`).test(l)) : lines.findIndex((l) => /^#{2,4} /.test(l) && l.includes(sec));
    if (i < 0) return null;
    const level = /^#+/.exec(lines[i])[0].length;
    let k = i + 1;
    while (k < lines.length && !(/^#+ /.test(lines[k]) && /^#+/.exec(lines[k])[0].length <= level)) k++;
    return lines.slice(i, k).join("\n");
  };
  const out = { conferidos: 0, propostas: 0, diferentes: [], longas: [] };
  const fix = (t) => norm(t);
  const walk = (node, path, inProps) => {
    if (Array.isArray(node)) { node.forEach((x, i) => walk(x, `${path}[${i}]`, inProps)); return; }
    if (!node || typeof node !== "object") return;
    const texts = ["l1", "l2", "t"].filter((k) => typeof node[k] === "string" && node[k]);
    if (texts.length) {
      const src = String(node.src || "");
      if (inProps || src === "proposta") {
        for (const k of texts) { out.propostas++; if (fix(node[k]).length > 44) out.longas.push(`${path}.${k} "${node[k]}" (${fix(node[k]).length})`); }
      } else if (src) {
        const where = /^S\d+/.test(src) ? rowOf(/^S\d+/.exec(src)[0]) : /^§\d+(\.\d+)?$/.test(src) ? sectionOf(src.slice(1)) : sectionOf(src);
        for (const k of texts) {
          out.conferidos++;
          if (!where || !norm(where).includes(fix(node[k]))) out.diferentes.push(`${path}.${k} [${src}] "${node[k]}"`);
        }
      }
      // frase do cartao (a fase com tom): L1 ate 40 e L2 ate 44, propostas incluidas
      if (node.tom && typeof node.l1 === "string" && fix(node.l1).length > 40) out.longas.push(`${path}.l1 "${node.l1}" (${fix(node.l1).length} > 40)`);
      if (node.tom && typeof node.l2 === "string" && fix(node.l2).length > 44) out.longas.push(`${path}.l2 "${node.l2}" (${fix(node.l2).length} > 44)`);
    }
    for (const [k, v] of Object.entries(node)) if (v && typeof v === "object") walk(v, `${path}.${k}`, inProps || k === "propostas");
  };
  for (const [k, v] of Object.entries(j)) if (k !== "fases") walk(v, k, k === "propostas");
  return out;
}

// ------------------------------------------------------------------ o que conta como reprovado
function failuresOf(label, r) {
  const f = [];
  for (const k of ["cut", "overflow", "lines", "money", "hscroll", "small", "covered"]) {
    if (r[k] && r[k].length) f.push(`${label}: ${r[k].length} em ${k} (ex.: ${JSON.stringify(r[k].slice(0, 3))})`);
  }
  return f;
}
// agrupa os casos pelo texto (ou rotulo), com a contagem e ate 4 telas de exemplo
function grouped(list) {
  const g = new Map();
  for (const x of list || []) {
    const key = x.text || x.label || x.tag;
    const e = g.get(key) || { texto: key, vezes: 0, n: x.n, max: x.max, ex: [] };
    e.vezes++;
    if (e.ex.length < 4) e.ex.push(x.tag);
    g.set(key, e);
  }
  return [...g.values()].sort((a, b) => b.vezes - a.vezes);
}
const norm = (s) => String(s ?? "").replace(/ /g, " ").trim();
const toPx = (v) => (/rem$/.test(v) ? parseFloat(v) * REM : /px$/.test(v) ? parseFloat(v) : NaN);
const roundRem = (px) => `${Math.ceil(px / (REM / 4)) / 4}rem`;

// as alturas fixas: a fase mais alta tem de caber e nada pode sobrar mais de 0,25rem
function checkFixed(label, measured, fixedOf, fail, proposals) {
  for (const [key, c] of Object.entries(measured)) {
    const [fixed, w] = fixedOf(key);
    if (w == null) continue;
    const px = toPx(fixed || "");
    const want = roundRem(c.natural);
    if (!Number.isFinite(px) || c.natural > px + 0.5 || px - c.natural >= REM / 4) {
      proposals[`${label} ${w}`] = { medida: c.natural, fase: c.tallest, emUso: fixed, proposta: want };
      fail(`${label} ${w} px: altura fixa ${fixed} contra a fase mais alta ${c.natural} px (${c.tallest}); proposta ${want}`);
    }
  }
}

// junta a medida de uma celula entre as rodadas: fica a fase mais alta de todas, com a rodada que a deu
function mergeCell(acc, key, c, label) {
  const prev = acc[key];
  if (!prev || c.natural > prev.natural) acc[key] = { ...c, tallest: `${c.tallest} · ${label}`, porRodada: { ...(prev ? prev.porRodada : {}), [label]: c.natural } };
  else prev.porRodada[label] = c.natural;
}

// ------------------------------------------------------------------ QR: formato, mascara e modulos de funcao (ISO/IEC 18004)
// os 15 bits de formato (copia em volta do localizador de cima, a esquerda) -> correcao e mascara
function qrFormat(m) {
  const bit = (r, c) => m[r][c];
  let v = 0;
  for (let i = 0; i <= 5; i++) v |= bit(i, 8) << i;
  v |= bit(7, 8) << 6; v |= bit(8, 8) << 7; v |= bit(8, 7) << 8;
  for (let i = 9; i < 15; i++) v |= bit(8, 14 - i) << i;
  const data = (v ^ 0x5412) >> 10;
  return { mask: data & 7, ecl: data >> 3 };
}
// o caminho do SVG do mockup ("M{x} {y}h1v1h-1z" por modulo escuro, zona quieta de 4) -> matriz
function qrFromPath(d, box) {
  const full = +String(box).split(/\s+/)[2];
  const size = full - 8;
  const m = Array.from({ length: size }, () => new Array(size).fill(0));
  for (const [, x, y] of d.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) m[+y - 4][+x - 4] = 1;
  return m;
}
const QR_ALIGN = { 1: [], 2: [6, 18], 3: [6, 22], 4: [6, 26], 5: [6, 30], 6: [6, 34], 7: [6, 22, 38], 8: [6, 24, 42], 9: [6, 26, 46], 10: [6, 28, 50] };
function qrIsFunction(r, c, n, version) {
  if ((r < 9 && c < 9) || (r < 9 && c >= n - 8) || (r >= n - 8 && c < 9)) return true; // localizadores, separadores, formato, modulo escuro
  if (r === 6 || c === 6) return true; // temporizacao
  if (version >= 7 && ((r < 6 && c >= n - 11) || (c < 6 && r >= n - 11))) return true; // versao
  const al = QR_ALIGN[version] || [];
  for (const ar of al) for (const ac of al) {
    if ((ar === 6 && ac === 6) || (ar === 6 && ac === al[al.length - 1]) || (ac === 6 && ar === al[al.length - 1])) continue;
    if (Math.abs(r - ar) <= 2 && Math.abs(c - ac) <= 2) return true;
  }
  return false;
}
const QR_MASKS = [
  (i, j) => (i + j) % 2 === 0, (i) => i % 2 === 0, (i, j) => j % 3 === 0, (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0, (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
  (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0, (i, j) => (((i + j) % 2) + ((i * j) % 3)) % 2 === 0,
];
// compara duas matrizes da mesma versao sem as mascaras: funcao igual (fora os bits de formato, que
// carregam a mascara de cada uma) e dados iguais depois de desfazer a mascara de cada lado
function qrCompareUnmasked(a, maskA, b, maskB, version) {
  const n = a.length;
  const fmt = (r, c) => (r === 8 && (c < 9 || c >= n - 8)) || (c === 8 && (r < 9 || r >= n - 8));
  let funcao = 0, dados = 0;
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (qrIsFunction(r, c, n, version)) { if (!fmt(r, c) || (r === n - 8 && c === 8)) funcao += a[r][c] !== b[r][c] ? 1 : 0; continue; }
    const da = a[r][c] ^ (QR_MASKS[maskA](r, c) ? 1 : 0), db = b[r][c] ^ (QR_MASKS[maskB](r, c) ? 1 : 0);
    if (da !== db) dados++;
  }
  return { funcao, dados };
}

// ------------------------------------------------------------------ fluxos (cliques e teclado de verdade)
async function flows(page, fail) {
  const res = {};
  const wait = (ms) => page.eval(`new Promise(r => setTimeout(r, ${ms}))`);
  // 1) S17: "Usar R$ 30,00" pre-seleciona o novo restante (achado bloqueante do revisor do PK-02)
  res.S17 = [];
  for (const [surface, width] of [["table", 1280], ["billing", 1280], ["cash", 1280], ["waiter", 390]]) {
    await page.eval(`(() => { const m = __maq; m.state.surface = ${JSON.stringify(surface)}; m.state.device = "smart"; m.state.width = ${width}; m.state.kind = "debit"; m.buildFrame(); m.rebase("blocked", "S17"); })()`);
    await wait(150);
    await page.click(`#frame-body [data-act="useRemaining"]`);
    await wait(700);
    const r = await page.eval(`(() => { const b = document.querySelector('#frame-body [data-footer-primary]') || document.querySelector('#frame-body [data-idle-primary]'); const f = document.querySelector('#frame-body [data-remaining]'); return { label: b.querySelector('.ds-btn-content').textContent, aria: b.getAttribute('aria-label'), falta: f && f.dataset.v, phase: __maq.state.phase }; })()`);
    r.surface = surface;
    res.S17.push(r);
    const want = surface === "cash" ? norm(r.aria) === "Cartão: Cobrar R$ 30,00 na Salão 1" : norm(r.label) === "Cobrar R$ 30,00 na Salão 1";
    if (!want || norm(r.falta) !== "R$ 30,00" || r.phase !== "idle") fail(`fluxo S17 em ${surface} ${width}: ${JSON.stringify(r)}`);
  }
  // 1b) a proxima parte (v1 §1.2 passo 6, S04; a Mini paga em parte, S73): "Cobrar proxima" nao envia nada e
  //     nao recomeca a conta; o idle volta com a parte pre-selecionada, e Pago e Falta ficam onde estavam.
  //     "Liberar mesa" so aparece com a conta quitada (nunca no pago em parte)
  res.proxima = [];
  for (const [surface, device, variant, width, want] of [
    ["waiter", "mini", "S73r", 390, { label: "Cobrar R$ 9,00 na Mini", pago: "R$ 45,00", falta: "R$ 9,00" }],
    ["table", "mini", "S73r", 1280, { label: "Cobrar R$ 9,00 na Mini", pago: "R$ 45,00", falta: "R$ 9,00" }],
    ["billing", "smart", "S04", 1280, { label: "Cobrar R$ 32,00 na Salão 1", pago: "R$ 54,00", falta: "R$ 32,00" }],
  ]) {
    await page.eval(`(() => { const m = __maq; m.state.surface = ${JSON.stringify(surface)}; m.state.device = ${JSON.stringify(device)}; m.state.width = ${width}; m.state.kind = "debit"; m.buildFrame(); m.rebase("settled", ${JSON.stringify(variant)}); })()`);
    await wait(150);
    const liberarAntes = await page.eval(`[...document.querySelectorAll('#frame-body .ds-btn-content')].some((c) => /Liberar mesa/.test(c.textContent) && c.offsetParent)`);
    await page.click(`#frame-body [data-act="sendNext"]`);
    await wait(700);
    const r = await page.eval(`(() => { const b = document.querySelector('#frame-body [data-footer-primary]') || document.querySelector('#frame-body [data-idle-primary]'); const v = (s) => { const el = document.querySelector('#frame-body ' + s); return el ? (el.dataset.v || el.textContent).replace(/\\u00a0/g, " ").trim() : null; }; return { label: b && b.querySelector('.ds-btn-content').textContent.replace(/\\u00a0/g, " ").trim(), pago: v('[data-paid]'), falta: v('[data-remaining]'), phase: __maq.state.phase }; })()`);
    Object.assign(r, { surface, variant, liberarAntes });
    res.proxima.push(r);
    if (liberarAntes || r.phase !== "idle" || r.label !== want.label || r.pago !== want.pago || r.falta !== want.falta) fail(`fluxo próxima parte em ${surface} ${width} (${variant}): ${JSON.stringify(r)}`);
  }
  // 2) "Outra maquininha" numa cobranca viva (S22a, PENDING) cancela antes de abrir a fileira
  await page.eval(`(() => { const m = __maq; m.state.surface = "table"; m.state.device = "smart"; m.state.width = 1280; m.buildFrame(); m.rebase("queued", "S22a"); })()`);
  await wait(150);
  await page.click(`#frame-body [data-card-secondary] [data-act="pickOther"]`);
  await wait(250);
  const mid = await page.eval(`__maq.state.phase`);
  await wait(1700);
  const end = await page.eval(`(() => ({ phase: __maq.state.phase, devices: !document.querySelector('#frame-body [data-devices]').hidden, note: (document.querySelector('#frame-body [data-note] .maq-note-title') || {}).textContent, live: document.querySelector('#frame-body [data-card]').dataset.on }))()`);
  res.pickOther = { mid, ...end };
  if (mid !== "cancelling" || end.phase !== "idle" || !end.devices || norm(end.note) !== "Cobrança cancelada" || end.live !== "false") fail(`fluxo Outra maquininha: ${JSON.stringify(res.pickOther)}`);
  // 3) S06 com o relogio em 0:40 oferece "Outra maquininha"
  res.S06 = await page.eval(`(() => { const m = __maq; m.state.surface = "billing"; m.state.device = "smart"; m.state.width = 768; m.buildFrame(); m.rebase("queued", "S06"); return !!document.querySelector('#frame-body [data-card-secondary] [data-act="pickOther"]'); })()`);
  if (!res.S06) fail("fluxo S06: sem Outra maquininha");
  // 4) "Copiar" so com ponteiro grosso (§1.3): some na Conta a 1280 e fica no Garcom a 390
  res.copiar = await page.eval(`(() => { const m = __maq; const q = () => !!document.querySelector('#frame-body [data-act="copyAmount"]'); m.state.device = "mini"; m.state.surface = "billing"; m.state.width = 1280; m.buildFrame(); m.rebase("link_waiting", "S71w"); const conta = q(); m.state.surface = "waiter"; m.state.width = 390; m.buildFrame(); m.rebase("link_waiting", "S71w"); return { conta1280: conta, garcom390: q() }; })()`);
  if (res.copiar.conta1280 || !res.copiar.garcom390) fail(`fluxo Copiar: ${JSON.stringify(res.copiar)}`);
  // 4b) teclado da raia (§7.2): setas andam pela raia, Enter abre o menu, Esc fecha e devolve o foco a linha
  await page.eval(`(() => { const m = __maq; m.state.width = 1280; m.ensureV2("cashq", "cq.charging"); document.querySelector('#frame-body [data-lane="s1"] .tq-entry').focus(); })()`);
  await page.key("ArrowDown", "ArrowDown", 40);
  const k1 = await page.eval(`document.activeElement.dataset.flipId`);
  await page.key("Enter");
  await wait(150);
  const k2 = await page.eval(`!!document.querySelector('#frame-body .tq-menu-pop') && document.activeElement.getAttribute('role')`);
  await page.key("Escape", "Escape", 27);
  await wait(150);
  const k3 = await page.eval(`({ menu: !!document.querySelector('#frame-body .tq-menu-pop'), foco: document.activeElement.dataset.flipId })`);
  res.teclado = { setaParaBaixo: k1, menu: k2, esc: k3 };
  if (k1 !== "e3" || k2 !== "menuitem" || k3.menu || k3.foco !== "e3") fail(`fluxo teclado da raia: ${JSON.stringify(res.teclado)}`);
  // 4c) a duvida da Mini (§7.5): o ponteiro no chip acende a linha da conta
  await page.eval(`(() => { const m = __maq; m.state.width = 1280; m.ensureV2("inbox", "in.S187"); })()`);
  const chipBox = await page.eval(`(() => { const r = document.querySelector('#frame-body .mni-chip[data-peer="Mesa 12"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: chipBox.x, y: chipBox.y });
  await wait(100);
  res.peer = await page.eval(`[...document.querySelectorAll('#frame-body .cs2-row[data-mni-peer]')].map((r) => r.dataset.peerRow)`);
  if (res.peer.length !== 1 || res.peer[0] !== "Mesa 12") fail(`fluxo data-mni-peer: ${JSON.stringify(res.peer)}`);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  // 4d) Conta na Mesa (CP-C): a linha inteira do item e o alvo, e marcar um item ou o servico recalcula a parte
  //     pelo payLinkQuote (§3.4). A conta do exemplo: S = 168,80, F = 16,88, T = Tg = 184,90 (desconto 0,78).
  //     Picanha + Risoto + Caipirinha: Σ = 141,00; G = round(14100 × 18490 / 16880) = 154,45; f = 14,10;
  //     o desconto da parte e 141,00 + 14,10 - 154,45 = 0,65; sem servico, G - f = 140,35
  const cmRaw = () => page.eval(`(() => { const q = (s) => document.querySelector("#frame-body " + s); const t = (el) => el ? el.textContent.replace(/\\u00a0/g, " ").trim() : null; const lines = (el) => { if (!el) return 0; const r = document.createRange(); r.selectNodeContents(el); return new Set([...r.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top))).size; }; const cta = q("[data-cm-cta]"); const foot = q("[data-cm-foot-t]"); const mine = q('[data-cm-bar] i[data-k="mine"]'); return { voce: q("[data-cm-g]") ? (q("[data-cm-g]").dataset.v || t(q("[data-cm-g]"))).replace(/\\u00a0/g, " ") : null, cta: t(q("[data-cm-cta] .cm-cta-l")), ctaOff: !!cta && cta.getAttribute("aria-disabled") === "true" && !cta.dataset.act, l1: t(q("[data-cm-compose] > .v2-msg b")), l2: t(q("[data-cm-compose] > .v2-msg span")), itens: t(q("[data-cm-sub]")), servico: t(q("[data-cm-strike]")), risca: !!q("[data-cm-strike][data-on]"), desconto: q("[data-cm-disc]") && !q("[data-cm-disc]").hidden ? t(q("[data-cm-disc-v]")) : null, pe: t(foot), peAviso: !!foot && foot.dataset.k === "warning", peLinhas: lines(foot), pix: t(q(".cm-pix-top b")), pago: t(q("[data-cm-done] h2")), falta: t(q("[data-cm-done] p")), faltam: t(q("[data-cm-left]")), meu: mine ? mine.style.getPropertyValue("--w") : null, fase: q("[data-cm-phase]") ? q("[data-cm-phase]").dataset.cmPhase : null, linha: t(q(".cm-paid")), total: t(q("[data-cm-total]")), nota: t(q("[data-cm-note] .cm-note b")), celula: q("[data-cm-slot]") ? q("[data-cm-slot]").offsetHeight : null, barra: +[...document.querySelectorAll("#frame-body [data-cm-bar] i")].reduce((a, i) => a + (parseFloat(i.style.getPropertyValue("--w")) || 0), 0).toFixed(3), travados: [...document.querySelectorAll("#frame-body [data-cm-items] .cm-item[data-locked]")].map((l) => ({ item: l.querySelector("span").firstChild.textContent.trim(), tag: t(l.querySelector("small")), marcado: l.querySelector("input").checked })) }; })()`);
  // guarda geral (I1, §3.4): nenhuma tela da pagina mostra "faltam" negativo nem a barra (pago + reservado)
  //   acima de 100% do total
  const guardCm = (r, onde) => { if ([r.linha, r.falta, r.faltam].some((x) => x && /R$s*[-−]|[-−]s*R$/.test(x)) || r.barra > 100.01) fail(`Conta na Mesa: faltam negativo ou barra acima de 100% (${onde}): ${JSON.stringify(r)}`); return r; };
  const cm = async (onde = "fluxo") => guardCm(await cmRaw(), onde);
  // o dedo rola ate o alvo antes de tocar (a lista e o servico passam da dobra; o pe fixo nao pode cobri-los)
  const tap = async (sel) => { await page.eval(`document.querySelector(${JSON.stringify("#frame-body " + sel)}).scrollIntoView({ block: "center" })`); await wait(80); await page.click(`#frame-body ${sel}`); };
  const item = (n) => `[data-cm-items] li:nth-child(${n}) .cm-item > span`;
  // a largura do segmento contra o total da mesa (T = 184,90 menos o servico ja dispensado, §3.4)
  const pct = (c, total = 18490) => +((c / total) * 100).toFixed(3);
  const cents = (txt) => Math.round(parseFloat(String(txt).replace(/[^\d,]/g, "").replace(",", ".")) * 100);
  const brlTxt = (c) => "R$ " + (c / 100).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  res.contaNaMesa = {};
  await page.eval(`(() => { const m = __maq; m.state.width = 390; m.ensureV2("conta", "cp.S143"); })()`);
  await wait(150);
  res.contaNaMesa.inicio = await cm();
  // o centro da linha da Picanha cai no nome, nao na caixinha: so o label leva o toque ate ela
  await tap(item(1));
  await wait(500);
  res.contaNaMesa.item = await cm();
  await tap(".cm-sum label");
  await wait(500);
  res.contaNaMesa.semServico = await cm();
  const it = res.contaNaMesa.item, ss = res.contaNaMesa.semServico;
  const okItem = it.voce === "R$ 154,45" && it.cta === "Gerar Pix de R$ 154,45" && it.l1 === "Seus itens: R$ 154,45" && it.l2 === "3 itens · serviço 10% incluído" && it.itens === "Itens R$ 141,00" && it.servico === "R$ 14,10" && it.desconto === "−R$ 0,65" && !it.risca;
  const okSvc = ss.voce === "R$ 140,35" && ss.cta === "Gerar Pix de R$ 140,35" && ss.l1 === "Sem serviço: R$ 140,35" && ss.risca && ss.servico === "R$ 14,10" && ss.desconto === "−R$ 0,65";
  if (!okItem || !okSvc) fail(`fluxo Conta na Mesa (itens pela §3.4): ${JSON.stringify({ item: it, semServico: ss })}`);
  // o desconto e o "O servico e opcional" entram sem crescer a celula da composicao (o que vem abaixo nao pula)
  if (it.celula !== res.contaNaMesa.inicio.celula || ss.celula !== res.contaNaMesa.inicio.celula) fail(`fluxo Conta na Mesa: a célula da composição cresceu (${res.contaNaMesa.inicio.celula} → ${it.celula} → ${ss.celula} px)`);
  // nada marcado: o primario fica desabilitado, sem valor, e o motivo entra embaixo (blocked, §3.10), em ate 2 linhas
  for (const n of [1, 2, 4]) { await tap(item(n)); await wait(350); }
  res.contaNaMesa.nada = await cm();
  const nd = res.contaNaMesa.nada;
  if (nd.l1 !== "Sem serviço: R$ 13,94" || nd.l2 !== "O serviço é opcional · o garçom vê o ajuste") fail(`fluxo Conta na Mesa (nada marcado: a cabeça guarda a última frase válida): ${JSON.stringify(nd)}`);
  if (nd.cta !== "Gerar Pix" || !nd.ctaOff || nd.pe !== "Marque um item: o Pix mínimo é R$ 1,00" || !nd.peAviso || nd.peLinhas < 1 || nd.peLinhas > 2) fail(`fluxo Conta na Mesa (nada marcado a 390): ${JSON.stringify(nd)}`);
  // um item de novo (Caipirinha, sem servico): Σ = 14,00; G = 15,34; f = 1,40; cobra 13,94 -> Pix -> Ja paguei.
  //   A liquidacao sobe W em 1,40 e T cai para 183,50 (§3.4): faltam 183,50 - 13,94 = 169,56
  await tap(item(4));
  await wait(500);
  res.contaNaMesa.um = await cm();
  const um = res.contaNaMesa.um;
  if (um.cta !== "Gerar Pix de R$ 13,94" || um.ctaOff || um.peAviso || um.pe !== "Pix pelo Mercado Pago · Não é documento fiscal") fail(`fluxo Conta na Mesa (de volta acima do mínimo): ${JSON.stringify(um)}`);
  await page.click(`#frame-body [data-cm-cta]`);
  await wait(1100);
  res.contaNaMesa.umPix = await cm();
  await tap('[data-act="v2:cpPaid"]');
  await wait(1300);
  res.contaNaMesa.umPago = await cm();
  const up = res.contaNaMesa.umPago;
  if (res.contaNaMesa.umPix.pix !== "R$ 13,94" || up.pago !== "Pago! R$ 13,94" || up.falta !== "Faltam R$ 169,56" || up.faltam !== "R$ 169,56" || up.total !== "R$ 183,50" || Math.abs(parseFloat(up.meu) - pct(1394, 18350)) > 0.01) fail(`fluxo Conta na Mesa (itens → Pix → Já paguei): ${JSON.stringify({ pix: res.contaNaMesa.umPix, pago: up })}`);
  // a 360, o motivo tambem cabe em ate 2 linhas
  await page.eval(`(() => { const m = __maq; m.state.width = 360; m.ensureV2("conta", "cp.S143"); })()`);
  await wait(150);
  for (const n of [2, 4]) { await tap(item(n)); await wait(350); }
  res.contaNaMesa.nada360 = await cm();
  if (!res.contaNaMesa.nada360.ctaOff || !res.contaNaMesa.nada360.peAviso || res.contaNaMesa.nada360.peLinhas > 2) fail(`fluxo Conta na Mesa (nada marcado a 360): ${JSON.stringify(res.contaNaMesa.nada360)}`);
  // S143 sem toque: o quadro estatico abre na frase da §6.5 (README, divergencia 4). O dinheiro dela diverge
  //   do §3.4 ate o dono decidir, entao aqui so a frase e a coerencia da tela: o Pix cobra o que o primario
  //   diz, o Pago e esse Pix e o "faltam" e o total menos ele (nenhum numero da regra e travado)
  await page.eval(`(() => { const m = __maq; m.state.width = 390; m.ensureV2("conta", "cp.S143"); })()`);
  await wait(150);
  res.contaNaMesa.s143 = await cm();
  if (res.contaNaMesa.s143.l1 !== "Seus itens: R$ 57,20" || res.contaNaMesa.s143.l2 !== "2 itens · serviço 10% incluído") fail(`fluxo Conta na Mesa (S143 sem toque: a frase da §6.5): ${JSON.stringify(res.contaNaMesa.s143)}`);
  await page.click(`#frame-body [data-cm-cta]`);
  await wait(1100);
  res.contaNaMesa.s143Pix = await cm();
  await tap('[data-act="v2:cpPaid"]');
  await wait(1300);
  res.contaNaMesa.s143Pago = await cm();
  const sp = res.contaNaMesa.s143Pago;
  const s143Cta = (res.contaNaMesa.s143.cta || "").replace("Gerar Pix de ", "");
  const s143Falta = brlTxt(18490 - cents(res.contaNaMesa.s143Pix.pix));
  if (res.contaNaMesa.s143Pix.pix !== s143Cta || sp.pago !== `Pago! ${s143Cta}` || sp.falta !== `Faltam ${s143Falta}` || sp.faltam !== s143Falta) fail(`fluxo Conta na Mesa (S143 → Pix → Já paguei): ${JSON.stringify({ pix: res.contaNaMesa.s143Pix, pago: sp })}`);
  await page.eval(`(() => { __maq.ensureV2("conta", "cp.S171"); })()`);
  await wait(150);
  await page.click(`#frame-body [data-cm-items] li:nth-child(1) .cm-item > span`);
  await wait(300);
  res.contaNaMesa.parte = await cm();
  if (res.contaNaMesa.parte.cta !== "Gerar Pix de R$ 61,64") fail(`fluxo Conta na Mesa (parte da equipe): ${JSON.stringify(res.contaNaMesa.parte)}`);
  await page.eval(`(() => { __maq.ensureV2("conta", "cp.S140"); })()`);
  await wait(150);
  await page.click(`#frame-body .cm-stepper button[data-act="v2:cpStep:1"]`);
  await wait(500);
  res.contaNaMesa.pessoas = await cm();
  await page.click(`#frame-body [data-cm-cta]`);
  await wait(1100);
  res.contaNaMesa.pix = await cm();
  if (res.contaNaMesa.pessoas.voce !== "R$ 36,98" || res.contaNaMesa.pessoas.l1 !== "Sua parte: R$ 36,98" || res.contaNaMesa.pessoas.l2 !== "Parte 1 de 5 · a mesa dividiu em 5" || res.contaNaMesa.pessoas.cta !== "Gerar Pix de R$ 36,98" || res.contaNaMesa.pix.pix !== "R$ 36,98") fail(`fluxo Conta na Mesa (dividir igual): ${JSON.stringify({ pessoas: res.contaNaMesa.pessoas, pix: res.contaNaMesa.pix })}`);
  // Ja paguei (CP-G): o Pago, o "faltam" da frase e o da cabeca, e o segmento novo sao os do Pix composto
  await tap('[data-act="v2:cpPaid"]');
  await wait(1300);
  res.contaNaMesa.pago = await cm();
  const pg = res.contaNaMesa.pago;
  if (pg.pago !== "Pago! R$ 36,98" || pg.falta !== "Faltam R$ 147,92" || pg.faltam !== "R$ 147,92" || Math.abs(parseFloat(pg.meu) - pct(3698)) > 0.01) fail(`fluxo Conta na Mesa (dividir igual → Já paguei): ${JSON.stringify(pg)}`);
  // 4e) a conta ao vivo atravessa as fases (§3.4, §3.10): "Ver a conta da mesa" volta a conta (payable), nunca a
  //     "Mesa paga" com a mesa devendo; a composicao nasce do livre A = T - P - Res, e nao do total
  const seeBill = async () => { await tap('[data-act="v2:cpSeeBill"]'); await wait(400); return cm(); };
  const choose = async (act) => { await tap(`[data-act="v2:${act}"]`); await wait(500); return cm(); };
  const makePix = async () => { await page.click(`#frame-body [data-cm-cta]`); await wait(1100); return cm(); };
  const paidNow = async () => { await tap('[data-act="v2:cpPaid"]'); await wait(1300); return cm(); };
  const naConta = (r, falta, linha) => r.fase === "choose" && r.pago == null && r.faltam === falta && (!linha || r.linha === linha);
  res.vivo = {};
  // paid_mine -> Ver a conta: 1 de 5 paga; "Dividir igual" de novo e a vista do segundo celular (S141), N travado
  res.vivo.conta5 = await seeBill();
  res.vivo.igual5 = await choose("cpEqual");
  const i5 = res.vivo.igual5;
  if (!naConta(res.vivo.conta5, "R$ 147,92", "R$ 36,98 pagos · faltam R$ 147,92") || i5.l1 !== "A mesa dividiu em 5" || i5.l2 !== "1 de 5 pagas · sua parte R$ 36,98" || i5.cta !== "Gerar Pix de R$ 36,98" || i5.faltam !== "R$ 147,92") fail(`fluxo conta ao vivo (paid_mine → Ver a conta → Dividir igual): ${JSON.stringify(res.vivo)}`);
  // S140 -> Pix -> Ja paguei -> Ver a conta: faltam 138,67 e nao "Mesa paga"; de novo em 4, a parte e a de S141
  await page.eval(`(() => { __maq.ensureV2("conta", "cp.S140"); })()`);
  await wait(150);
  await makePix();
  res.vivo.s140Pago = await paidNow();
  res.vivo.s140Conta = await seeBill();
  res.vivo.s140Igual = await choose("cpEqual");
  const s140 = res.vivo;
  if (s140.s140Pago.pago !== "Pago! R$ 46,23" || s140.s140Pago.falta !== "Faltam R$ 138,67" || !naConta(s140.s140Conta, "R$ 138,67", "R$ 46,23 pagos · faltam R$ 138,67") || s140.s140Igual.l1 !== "A mesa dividiu em 4" || s140.s140Igual.l2 !== "1 de 4 pagas · sua parte R$ 46,23") fail(`fluxo conta ao vivo (S140 → Pix → Já paguei → Ver a conta): ${JSON.stringify({ pago: s140.s140Pago, conta: s140.s140Conta, igual: s140.s140Igual })}`);
  // S228 (o restaurante cancelou o Pix; nada pago) -> Ver a conta: a conta inteira, nada pago ainda
  await page.eval(`(() => { __maq.ensureV2("conta", "cp.S228"); })()`);
  await wait(150);
  res.vivo.s228 = await seeBill();
  if (!naConta(res.vivo.s228, null, "Total R$ 184,90 · nada pago ainda") || res.vivo.s228.total !== "R$ 184,90") fail(`fluxo conta ao vivo (S228 → Ver a conta): ${JSON.stringify(res.vivo.s228)}`);
  // S159 (46,23 pagos) -> Pagar tudo cobra o livre 138,67 -> Pix -> Ja paguei fecha a mesa (S139)
  await page.eval(`(() => { __maq.ensureV2("conta", "cp.S159"); })()`);
  await wait(150);
  res.vivo.s159Tudo = await choose("cpAll");
  res.vivo.s159Pix = await makePix();
  res.vivo.s159Pago = await paidNow();
  const s159 = res.vivo;
  if (s159.s159Tudo.voce !== "R$ 138,67" || s159.s159Tudo.cta !== "Gerar Pix de R$ 138,67" || s159.s159Tudo.faltam !== "R$ 138,67" || s159.s159Pix.pix !== "R$ 138,67" || s159.s159Pago.pago !== "Mesa paga. Obrigado!") fail(`fluxo conta ao vivo (S159 → Pagar tudo): ${JSON.stringify({ tudo: s159.s159Tudo, pix: s159.s159Pix, pago: s159.s159Pago })}`);
  // S157 (Pix alheio vivo de 46,23) -> Pagar tudo cobra 138,67, nunca 184,90 -> pago: faltam os 46,23 do Pix
  //   alheio (reserva nao e pagamento) -> Ver a conta -> Pagar tudo de novo: o livre e zero, blocked (S158)
  await page.eval(`(() => { __maq.ensureV2("conta", "cp.S157"); })()`);
  await wait(150);
  res.vivo.s157Tudo = await choose("cpAll");
  await makePix();
  res.vivo.s157Pago = await paidNow();
  res.vivo.s157Conta = await seeBill();
  res.vivo.s157Bloq = await choose("cpAll");
  const s157 = res.vivo;
  if (s157.s157Tudo.cta !== "Gerar Pix de R$ 138,67" || s157.s157Pago.pago !== "Pago! R$ 138,67" || s157.s157Pago.falta !== "Faltam R$ 46,23" || !naConta(s157.s157Conta, "R$ 46,23", "R$ 138,67 pagos · faltam R$ 46,23") || s157.s157Bloq.fase !== "blockedAll" || s157.s157Bloq.nota !== "R$ 46,23 já estão num Pix da mesa") fail(`fluxo conta ao vivo (S157 → Pagar tudo): ${JSON.stringify({ tudo: s157.s157Tudo, pago: s157.s157Pago, conta: s157.s157Conta, bloqueado: s157.s157Bloq })}`);
  // a conta na maquininha (54,00 pagos) -> Dividir igual divide o livre 130,90 em 4 (32,73, o centavo na primeira)
  await page.eval(`(() => { __maq.ensureV2("conta", "cp.onTerminal"); })()`);
  await wait(150);
  res.vivo.terminal = await choose("cpEqual");
  if (res.vivo.terminal.linha !== "R$ 54,00 pagos · faltam R$ 130,90" || res.vivo.terminal.voce !== "R$ 32,73" || res.vivo.terminal.cta !== "Gerar Pix de R$ 32,73") fail(`fluxo conta ao vivo (na maquininha → Dividir igual): ${JSON.stringify(res.vivo.terminal)}`);
  // sem servico -> Pix -> Ja paguei: W sobe f, T cai (§3.4). S143 desmarcando o servico: Σ = 52,00, G = 56,96,
  //   f = 5,20, cobra 51,76; liquidou: T = 179,70, faltam 127,94. A reserva na barra e G inteiro (56,96)
  await page.eval(`(() => { __maq.ensureV2("conta", "cp.S143"); })()`);
  await wait(150);
  await tap(".cm-sum label");
  await wait(500);
  res.vivo.semServico = await cm();
  res.vivo.semServicoPix = await makePix();
  res.vivo.semServicoReserva = await page.eval(`(() => { const r = document.querySelector('#frame-body [data-cm-bar] i[data-k="reserved"]'); return r ? r.style.getPropertyValue("--w") : null; })()`);
  res.vivo.semServicoPago = await paidNow();
  const sv = res.vivo;
  if (sv.semServico.cta !== "Gerar Pix de R$ 51,76" || sv.semServicoPix.pix !== "R$ 51,76" || Math.abs(parseFloat(sv.semServicoReserva) - pct(5696)) > 0.01 || sv.semServicoPago.pago !== "Pago! R$ 51,76" || sv.semServicoPago.falta !== "Faltam R$ 127,94" || sv.semServicoPago.faltam !== "R$ 127,94" || sv.semServicoPago.total !== "R$ 179,70") fail(`fluxo conta ao vivo (S143 sem serviço → Pix → Já paguei): ${JSON.stringify({ compor: sv.semServico, pix: sv.semServicoPix, reserva: sv.semServicoReserva, pago: sv.semServicoPago })}`);
  // S147 (quadro estatico): a mesma conta pelos numeros da propria tela; o servico riscado sai do total da mesa
  await page.eval(`(() => { __maq.ensureV2("conta", "cp.S147"); })()`);
  await wait(150);
  res.vivo.s147 = await cm();
  res.vivo.s147Pix = await makePix();
  res.vivo.s147Pago = await paidNow();
  const s147Falta = brlTxt(18490 - cents(res.vivo.s147.servico) - cents(res.vivo.s147Pix.pix));
  if (res.vivo.s147Pix.pix !== (res.vivo.s147.cta || "").replace("Gerar Pix de ", "") || res.vivo.s147Pago.falta !== `Faltam ${s147Falta}` || res.vivo.s147Pago.faltam !== s147Falta) fail(`fluxo conta ao vivo (S147 → Pix → Já paguei): ${JSON.stringify({ compor: res.vivo.s147, pix: res.vivo.s147Pix, pago: res.vivo.s147Pago, esperado: s147Falta })}`);
  // 4f) "Pagar meus itens" a partir da conta ao vivo: a parte (ou a reserva G, sem servico) nunca passa do livre
  //     A = T - P - Res (§3.4, QR1: acima dele o servidor responde 409 AMOUNT_CHANGED). Acima de A, blocked
  //     (§3.10): o primario desabilita sem valor, o motivo e a S146 com o livre real e nenhum Pix nasce
  const marcarTodos = async () => { for (let n = 1; n <= 4; n++) { const on = await page.eval(`(() => { const i = document.querySelector("#frame-body [data-cm-items] li:nth-child(${n}) input"); return !i || i.checked || i.disabled; })()`); if (!on) { await tap(item(n)); await wait(350); } } return cm("itens: todos marcados"); };
  const tentarPix = async () => { await page.click(`#frame-body [data-cm-cta]`); await wait(1100); return cm("itens: tocou o primario bloqueado"); };
  const bloqueado = (r, livre) => r.ctaOff && r.cta === "Gerar Pix" && r.pe === `Acima do que falta (${livre})` && r.peAviso && r.peLinhas >= 1 && r.peLinhas <= 2 && r.fase === "compose";
  res.itensVivo = {};
  // S159 (46,23 pagos, A = 138,67): os 4 itens (R$ 184,90) bloqueiam; tocar o primario nao gera Pix; com os
  //   2 do exemplo (Risoto + Caipirinha, G = 56,96) o Pix nasce e, pago, faltam 138,67 - 56,96 = 81,71
  await page.eval(`(() => { const m = __maq; m.state.width = 390; m.ensureV2("conta", "cp.S159"); })()`);
  await wait(150);
  res.itensVivo.s159Abre = await choose("cpItems");
  res.itensVivo.s159Todos = await marcarTodos();
  res.itensVivo.s159Toque = await tentarPix();
  for (const n of [1, 3]) { await tap(item(n)); await wait(350); }
  res.itensVivo.s159Dois = await cm();
  res.itensVivo.s159Pix = await makePix();
  res.itensVivo.s159Pago = await paidNow();
  const i159 = res.itensVivo;
  if (i159.s159Abre.cta !== "Gerar Pix de R$ 56,96" || i159.s159Abre.ctaOff || !bloqueado(i159.s159Todos, "R$ 138,67") || i159.s159Todos.voce !== "R$ 184,90" || i159.s159Toque.pix != null || !bloqueado(i159.s159Toque, "R$ 138,67") || i159.s159Dois.cta !== "Gerar Pix de R$ 56,96" || i159.s159Dois.ctaOff || i159.s159Dois.peAviso || i159.s159Pix.pix !== "R$ 56,96" || i159.s159Pago.pago !== "Pago! R$ 56,96" || i159.s159Pago.faltam !== "R$ 81,71") fail(`fluxo itens ao vivo (S159 → Pagar meus itens): ${JSON.stringify(i159)}`);
  // S157 (Pix alheio vivo de 46,23, A = 138,67): o mesmo teto; a barra nunca reserva acima de 100%
  await page.eval(`(() => { const m = __maq; m.state.width = 390; m.ensureV2("conta", "cp.S157"); })()`);
  await wait(150);
  await choose("cpItems");
  res.itensVivo.s157Todos = await marcarTodos();
  res.itensVivo.s157Toque = await tentarPix();
  if (!bloqueado(res.itensVivo.s157Todos, "R$ 138,67") || res.itensVivo.s157Toque.pix != null || res.itensVivo.s157Toque.barra > 100.01) fail(`fluxo itens ao vivo (S157 → Pagar meus itens): ${JSON.stringify({ todos: res.itensVivo.s157Todos, toque: res.itensVivo.s157Toque })}`);
  // S147 pago (T = 179,70, faltam 127,70) -> Ver a conta -> Pagar meus itens: o Risoto e a Caipirinha ja pagos
  //   travam (I5, "pago", desmarcados); a Picanha (G = 97,49) cabe; Picanha + Chopp (G = 127,94) passa do
  //   livre 127,70 e bloqueia (o teto e o livre, nunca R$ 184,90)
  await page.eval(`(() => { const m = __maq; m.state.width = 390; m.ensureV2("conta", "cp.S147"); })()`);
  await wait(150);
  await makePix();
  res.itensVivo.s147Pago = await paidNow();
  res.itensVivo.s147Conta = await seeBill();
  res.itensVivo.s147Itens = await choose("cpItems");
  const trav = res.itensVivo.s147Itens.travados;
  await tap(item(3)); await wait(350);
  res.itensVivo.s147Resto = await cm();
  res.itensVivo.s147Toque = await tentarPix();
  const i147 = res.itensVivo;
  const travOk = trav.length === 2 && trav.every((x) => x.tag === "pago" && !x.marcado) && trav.map((x) => x.item).join(",") === "Risoto de funghi,Caipirinha";
  if (i147.s147Pago.faltam !== "R$ 127,70" || !naConta(i147.s147Conta, "R$ 127,70") || !travOk || i147.s147Itens.cta !== "Gerar Pix de R$ 97,49" || i147.s147Itens.ctaOff || !bloqueado(i147.s147Resto, "R$ 127,70") || i147.s147Toque.pix != null) fail(`fluxo itens ao vivo (S147 pago → Ver a conta → Pagar meus itens): ${JSON.stringify(i147)}`);
  // a guarda geral em cada quadro estatico da pagina (as fases todas, a 390)
  res.itensVivo.quadros = 0;
  for (const id of await page.eval(`__maq.VV().filter((k) => k.startsWith("cp."))`)) {
    await page.eval(`(() => { const m = __maq; m.state.width = 390; m.ensureV2("conta", ${JSON.stringify(id)}); })()`);
    await wait(60);
    await cm(`quadro ${id}`);
    res.itensVivo.quadros++;
  }
  // 5) carga do caixa: aviso de voz -> Smart imprimindo, com teclado e mouse de verdade (meta: ate 3 toques)
  res.carga = [];
  const roteiros = [
    { nome: "conta inteira (Mesa 12)", passos: [["digitar", "12"], ["tecla", "Enter"], ["tecla", "Enter"]] },
    { nome: "dividida em 3 (Mesa 12)", passos: [["digitar", "12"], ["tecla", "Enter"], ["toque", `#frame-body [data-act="v2:splitN:3"]`], ["toque", `#frame-body [data-bar-cta]`]] },
    { nome: "comanda de papel lançada (Mesa 10)", passos: [["digitar", "10"], ["tecla", "Enter"], ["tecla", "Enter"]] },
  ];
  for (const r of roteiros) {
    await page.eval(`(() => { const m = __maq; m.state.width = 1280; m.ensureV2("cashq", "cq.bar"); delete m.frame().dataset.printing; document.querySelector('#frame-body [data-tq-input]').focus(); })()`);
    await wait(200);
    const t0 = await page.eval(`performance.now()`);
    let teclas = 0;
    for (const [kind, val] of r.passos) {
      if (kind === "digitar") { await page.type(val); teclas += val.length; }
      if (kind === "tecla") { await page.key(val); teclas += 1; }
      if (kind === "toque") { await page.click(val); teclas += 1; }
      await wait(350);
    }
    const tLast = await page.eval(`performance.now()`);
    const done = await page.eval(`new Promise((ok) => { const s = performance.now(); const tick = () => { const p = __maq.frame().dataset.printing; if (p) ok({ p, t: performance.now() }); else if (performance.now() - s > 15000) ok(null); else setTimeout(tick, 25); }; tick(); })`);
    const item = { roteiro: r.nome, toques: r.passos.length, teclas, imprimindo: done && done.p, segundosDoUltimoToque: done ? +((done.t - tLast) / 1000).toFixed(2) : null, segundosDoPrimeiroToque: done ? +((done.t - t0) / 1000).toFixed(2) : null };
    res.carga.push(item);
    if (!done) fail(`carga do caixa: ${r.nome} não chegou a imprimir`);
  }
  return res;
}

// ------------------------------------------------------------------ coreografias e gravacao
const REC = ["A", "C", "D", "K", "N", "Q", "S", "MI-C", "CP-D", "CP-G", "CE-B"];
async function coreos(page, fail, { record = false } = {}) {
  const ids = await page.eval(`__maq.coreos()`);
  const res = {};
  if (record) await mkdir(OUT_DIR, { recursive: true });
  for (const id of ids) {
    const before = page.errors.length;
    // as da v1 tocam no Garcom 390 (A, C, D, K) ou onde a propria coreografia pede; as da v2 escolhem a superficie
    await page.eval(`(() => { const m = __maq; if (!["N","Q","S","MI-C","CP-A","CP-D","CP-G","CE-B"].includes(${JSON.stringify(id)})) { m.state.surface = "waiter"; m.state.width = 390; m.state.device = ${JSON.stringify(id === "K" ? "mini" : "smart")}; m.buildFrame(); m.rebase("idle", ${JSON.stringify(id === "K" ? "idleMini" : "idle")}); } else { m.state.width = ${JSON.stringify(id.startsWith("CP") ? 390 : 1280)}; } document.getElementById("stage-viewport").scrollIntoView({ block: "start" }); })()`);
    const shots = [];
    const t0 = Date.now();
    await page.eval(`__maq.playCoreo(${JSON.stringify(id)})`);
    const total = await page.eval(`(() => { const items = document.querySelectorAll("#cue li"); return Math.max(...[...items].map((li) => parseInt(li.querySelector("b").textContent.replace(/\\D/g, "")) || 0)) + 1700; })()`);
    if (record && REC.includes(id)) {
      // quadros da moldura (clip no proprio quadro), o mais rapido que o Chrome entrega
      const clip = await page.eval(`(() => { const r = document.getElementById("frame").getBoundingClientRect(); return { x: Math.max(0, r.left - 12), y: Math.max(0, r.top + scrollY - 12), width: Math.min(r.width + 24, 1840), height: Math.min(r.height + 24, 1240), scale: 1 }; })()`);
      while (Date.now() - t0 < total) {
        const t = Date.now() - t0;
        const { data } = await page.send("Page.captureScreenshot", { format: "jpeg", quality: 72, clip });
        shots.push({ t, data });
      }
      const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Coreografia ${id}</title><style>body{margin:0;background:#171310;color:#f5f1eb;font:14px system-ui;display:grid;justify-items:center;gap:10px;padding:16px}img{max-width:100%;height:auto;border-radius:8px}</style><body><b>Coreografia ${id} · ${shots.length} quadros em ${(total / 1000).toFixed(1)} s · ${new Date().toISOString()}</b><img id="f" alt="quadro"><span id="t"></span><script>const F=${JSON.stringify(shots.map((s) => ({ t: s.t })))};const D=${JSON.stringify(shots.map((s) => s.data))};let i=0;const img=document.getElementById("f"),tt=document.getElementById("t");function show(){img.src="data:image/jpeg;base64,"+D[i];tt.textContent="t = "+F[i].t+" ms";const n=(i+1)%F.length;const dt=n?F[n].t-F[i].t:1200;i=n;setTimeout(show,Math.max(16,dt));}show();</script></body></html>`;
      const file = join(OUT_DIR, `coreografia-${id}.html`);
      await writeFile(file, html);
      res[id] = { quadros: shots.length, ms: total, arquivo: file };
    } else {
      await page.eval(`new Promise(r => setTimeout(r, ${total}))`);
      res[id] = { ms: total };
    }
    if (page.errors.length > before) fail(`coreografia ${id}: ${page.errors.slice(before).join(" | ")}`);
  }
  return res;
}

// ------------------------------------------------------------------ rodadas
async function main() {
  const html = await readFile(MOCKUP, "utf8");
  const report = { quando: new Date().toISOString(), navegador: null, autocontido: null, frases: null, rodadas: [], fixas: {}, falhas: [] };
  const fail = (msg) => { report.falhas.push(msg); };
  // autocontido: nenhum <script src>, nenhum CRLF
  const externos = [...html.matchAll(/<script\b[^>]*\bsrc=/gi)].length;
  report.autocontido = { scriptsExternos: externos, crlf: html.includes("\r"), bytes: Buffer.byteLength(html) };
  if (externos) fail(`HTML com ${externos} <script src> externo`);
  if (html.includes("\r")) fail("HTML com CRLF");
  const spec = await specPhrases();

  const browser = await launch();
  report.navegador = browser.exe;
  try {
    const runs = TODAS
      ? [["light", false, false], ["dark", false, false], ["light", true, false], ["dark", true, false], ["light", false, true]]
      : [["light", false, false]];
    let first = true;
    // as celulas fixas de todas as rodadas (v1 e v2) e as alturas em uso, julgadas depois da ultima
    const cellsAll = { v1: {}, v2: {} };
    let fixedV1 = null, fxV2 = null;
    for (const [theme, reduced, blockFonts] of runs) {
      const label = `${theme === "light" ? "claro" : "escuro"} · ${reduced ? "reduzido" : "normal"} · fontes ${blockFonts ? "do sistema" : "da casa"}`;
      const page = await openPage(browser, { blockFonts });
      const t0 = Date.now();
      const info = await page.load();
      const run = { label, fontesDaCasa: info.casa };
      if (info.api !== "object") { fail(`${label}: window.__maq ausente`); await page.close(); continue; }
      await page.prefs({ theme, reduced });
      if (DO_V1) {
        const r = await page.eval(`__maq.audit(${AUDIT_OPTS})`);
        run.v1 = { combos: r.combos, blocos: r.blocks, cut: r.cut.length, overflow: r.overflow.length, lines: r.lines.length, money: r.money.length, hscroll: r.hscroll.length };
        failuresOf(`${label} v1`, r).forEach(fail);
        run.v1.detalhe = Object.fromEntries(["cut", "overflow", "lines", "money", "hscroll"].map((k) => [k, grouped(r[k])]));
        // as 5 divergencias de altura do PK-02 (Garcom, Mesa, Conta, Vender, Caixa): a medida de cada rodada
        // entra na conta; o julgamento (cabe e nao sobra) e feito no fim, contra a fase mais alta de todas
        fixedV1 = fixedV1 || await page.eval(`__maq.fixedV2().slotV1`);
        for (const [key, c] of Object.entries(r.cells)) {
          const [s, fam] = key.split(" ");
          // a Virtual tem a bandeja do simulador fora da altura fixa (so existe no sandbox, README)
          if (fam === "virtual" || !fixedV1[s]) continue;
          if (first && c.primaryXY.length > 1) fail(`v1 ${key}: o primário muda de lugar entre as fases: ${JSON.stringify(c.at)}`);
          if (!Number.isFinite(toPx(c.fixed || "")) || c.slot.length === 0) continue; // a folha do celular cresce com o conteudo
          mergeCell(cellsAll.v1, key, { natural: c.natural, tallest: c.tallest, fixed: c.fixed, surface: s }, label);
        }
        if (first) {
          // os textos da v1 (a medida do PK-02 que a v2 manda manter): conferidos contra a especificacao.md
          const tv1 = await checkTextsV1(await page.eval(`JSON.parse(document.getElementById("maq-cenarios").textContent)`));
          report.textosV1 = tv1;
          run.v1.textos = { conferidos: tv1.conferidos, propostas: tv1.propostas, diferentes: tv1.diferentes.length, longas: tv1.longas.length };
          for (const d of tv1.diferentes) fail(`texto v1 fora da especificação: ${d}`);
          for (const d of tv1.longas) fail(`texto v1 acima do limite: ${d}`);
        }
      }
      if (DO_V2) {
        const r = await page.eval(`__maq.auditV2(${AUDIT_OPTS})`);
        run.v2 = { combos: r.combos, blocos: r.blocks, alvos: r.targets, cut: r.cut.length, overflow: r.overflow.length, lines: r.lines.length, money: r.money.length, hscroll: r.hscroll.length, small: r.small.length, covered: r.covered.length, foraDaJanela: r.unreached || 0 };
        failuresOf(`${label} v2`, r).forEach(fail);
        run.v2.detalhe = Object.fromEntries(["cut", "overflow", "lines", "money", "hscroll", "small", "covered"].map((k) => [k, grouped(r[k])]));
        // as frases da §6: a tabela do mockup e a da especificacao, e cada uma na tela em uma linha a 360 e 390 px
        const { cenarios, fora } = await page.eval(`__maq.frasesV2()`);
        const fr = { cenarios: 0, frases: 0, ok: 0, faltando: [], diferentes: [], linhas: [] };
        for (let n = 84; n <= 236; n++) {
          const id = "S" + n;
          const sp = spec[id];
          if (!sp) { fail(`especificação sem ${id}`); continue; }
          if (fora[id]) { if (sp.fr.length && !/SmartApp|chip|Virtual/.test(fora[id]) && id !== "S135") fail(`${id} tem frase na especificação e está fora: ${fora[id]}`); continue; }
          fr.cenarios++;
          const mine = cenarios[id] || [];
          if (JSON.stringify(mine.map((f) => [f.l1, f.l2])) !== JSON.stringify(sp.fr.map((f) => [f.l1, f.l2]))) { fr.diferentes.push(id); fail(`${id}: frase do mockup difere da especificação (${JSON.stringify(mine)} × ${JSON.stringify(sp.fr)})`); }
          mine.forEach((f, k) => {
            if (f.onde === "fala") {
              fr.frases++;
              if (norm(r.extra.S134) === f.l1) fr.ok++; else { fr.faltando.push(`${id} fala`); fail(`${id}: a fala não está no aria-live do quadro (${r.extra.S134})`); }
              return;
            }
            for (const [lk, text] of [["l1", f.l1], ["l2", f.l2]]) {
              if (!text) continue;
              fr.frases++;
              const seen = r.phrases[`${id}#${k}`] && r.phrases[`${id}#${k}`][lk];
              if (!seen) { if (!ONLY_WIDTHS) { fr.faltando.push(`${id}#${k} ${lk}`); fail(`${id}#${k} ${lk}: frase sem tela no mockup ("${text}")`); } continue; }
              if (norm(seen.text) !== norm(text)) { fr.diferentes.push(`${id}#${k} ${lk}`); fail(`${id}#${k} ${lk}: na tela "${seen.text}" × especificação "${text}"`); continue; }
              const bad = [360, 390].filter((w) => (!ONLY_WIDTHS || ONLY_WIDTHS.includes(w)) && seen.widths[w] !== 1);
              if (bad.length) { fr.linhas.push(`${id}#${k} ${lk} ${JSON.stringify(seen.widths)}`); fail(`${id}#${k} ${lk}: "${text}" em ${JSON.stringify(seen.widths)} linhas (360/390 pedem 1)`); continue; }
              fr.ok++;
            }
          });
        }
        // a mesma frase (Sxx#n, L1 ou L2) com dois textos em telas diferentes: a tabela so ve o primeiro
        for (const [key, ph] of Object.entries(r.phrases)) for (const [lk, e] of Object.entries(ph)) {
          if (e.diff == null) continue;
          fr.diferentes.push(`${key} ${lk}`);
          fail(`${label} ${key} ${lk}: a mesma frase com dois textos ("${e.text}" em ${e.where} × "${e.diff}" em ${e.diffAt})`);
        }
        fxV2 = fxV2 || await page.eval(`__maq.fixedV2()`);
        for (const [key, c] of Object.entries(r.cells)) mergeCell(cellsAll.v2, key, c, label);
        if (!/Virtual/.test(r.extra.S135 || "") || !/teste/.test(r.extra.S135 || "")) fail(`S135: o chip da raia Virtual não diz "Virtual · teste" (${r.extra.S135})`);
        run.v2.frases = fr;
        if (first) {
          report.frases = fr;
          // o QR da pre-conta e do palco contra uma biblioteca independente (qrcode-generator, o mesmo que o
          // PreBillDocument vai usar). Duas provas: (1) a matriz DESENHADA, lida do caminho do SVG em cada
          // tela que tem QR, sem a mascara dela e sem a da biblioteca (cada uma lida nos 15 bits de formato),
          // tem os mesmos modulos de funcao e os mesmos dados; (2) o codificador do mockup, forcado na mascara
          // da biblioteca, da a matriz dela modulo a modulo. A mascara escolhida pode diferir: a penalidade do
          // qrcode-generator e a dele, e as duas leituras decodificam o mesmo texto.
          report.qr = [];
          const qrcode = createRequire(join(here, "../../../apps/web/package.json"))("qrcode-generator");
          const drawn = await page.eval(`(() => { const m = __maq; const seen = new Map(); for (const id of m.VV()) { const surf = id.startsWith("pb.") ? "prebill" : id.startsWith("tb.") ? "tablev2" : null; if (!surf) continue; m.ensureV2(surf, id); for (const svg of document.querySelectorAll("#frame-body svg[data-qr]")) { const d = svg.querySelector("path").getAttribute("d"); const key = svg.dataset.qr + "|" + d; if (!seen.has(key)) seen.set(key, { text: svg.dataset.qr, d, box: svg.getAttribute("viewBox"), onde: id, telas: 0 }); seen.get(key).telas++; } } return [...seen.values()]; })()`);
          for (const text of await page.eval(`__maq.payLinks()`)) {
            const q = qrcode(0, "M"); q.addData(text); q.make();
            const n = q.getModuleCount();
            const theirs = Array.from({ length: n }, (_, r) => Array.from({ length: n }, (_, c) => (q.isDark(r, c) ? 1 : 0)));
            const lib = qrFormat(theirs);
            const forced = await page.eval(`__maq.qrMatrix(${JSON.stringify(text)}, ${lib.mask})`);
            const diffForced = forced.size === n ? forced.rows.reduce((a, row, r) => a + [...row].filter((ch, c) => +ch !== theirs[r][c]).length, 0) : -1;
            const mine = drawn.filter((x) => x.text === text);
            if (!mine.length) fail(`QR de ${text}: nenhuma tela desenha este link`);
            for (const x of mine) {
              const m = qrFromPath(x.d, x.box);
              const own = qrFormat(m);
              const cmp = m.length === n ? qrCompareUnmasked(m, own.mask, theirs, lib.mask, forced.version) : { funcao: -1, dados: -1 };
              report.qr.push({ texto: text, versao: forced.version, modulos: n, mascaraDesenhada: own.mask, mascaraBiblioteca: lib.mask, correcaoM: own.ecl === 0 && lib.ecl === 0, telas: x.telas, exemplo: x.onde, diferentesSemMascara: cmp, diferentesComMascaraDaBiblioteca: diffForced });
              if (cmp.funcao !== 0 || cmp.dados !== 0 || own.ecl !== 0 || lib.ecl !== 0) fail(`QR desenhado de ${text} (${x.onde}): sem as máscaras (${own.mask} × ${lib.mask}), ${cmp.funcao} módulos de função e ${cmp.dados} de dados diferentes do qrcode-generator`);
            }
            if (diffForced !== 0) fail(`QR de ${text}: o codificador do mockup na máscara ${lib.mask} difere do qrcode-generator em ${diffForced} módulos`);
          }
          // o primario que nao se move (as celulas fixas sao julgadas no fim, com todas as rodadas)
          for (const [k, p] of Object.entries(r.primary)) if (p.xy.length > 1) fail(`v2 ${k}: o primário muda de lugar entre as fases: ${JSON.stringify(p.at)}`);
          report.fixas.v2 = { primario: r.primary };
        }
      }
      if (first && DO_FLOWS) { run.fluxos = await flows(page, fail); }
      if (first && (DO_FLOWS || DO_REC)) { run.coreografias = await coreos(page, fail, { record: DO_REC }); }
      else if (DO_FLOWS && !ONLY_WIDTHS) { run.coreografias = await coreos(page, fail, { record: false }); }
      run.erros = page.errors.slice();
      if (page.errors.length) fail(`${label}: ${page.errors.length} erro(s) de script: ${page.errors.slice(0, 3).join(" | ")}`);
      run.segundos = Math.round((Date.now() - t0) / 1000);
      report.rodadas.push(run);
      const brief = { label, fontesDaCasa: run.fontesDaCasa, v1: run.v1 && { ...run.v1, detalhe: undefined }, v2: run.v2 && { ...run.v2, detalhe: undefined, frases: run.v2.frases && { ...run.v2.frases, faltando: run.v2.frases.faltando.length, diferentes: run.v2.frases.diferentes.length, linhas: run.v2.frases.linhas.length } }, erros: run.erros.length, segundos: run.segundos };
      console.log(`[${label}] ${JSON.stringify(brief)}`);
      if (run.fluxos) console.log(`  fluxos: ${JSON.stringify(run.fluxos.carga)}`);
      if (run.coreografias) console.log(`  coreografias: ${Object.entries(run.coreografias).map(([k, v]) => `${k}${v.quadros ? `(${v.quadros} quadros)` : ""}`).join(" ")}`);
      await page.close();
      first = false;
    }
    // as celulas fixas: a fase mais alta de todas as rodadas cabe, e nada sobra 0,25rem ou mais
    if (fixedV1) {
      const props = {};
      for (const [key, c] of Object.entries(cellsAll.v1)) {
        const px = toPx(c.fixed);
        if (c.natural > px + 0.5) fail(`v1 ${key}: a fase mais alta (${c.natural} px, ${c.tallest}) não cabe na célula ${c.fixed}; proposta ${roundRem(c.natural)}`);
        else if (px - c.natural >= REM / 4 && c.fixed !== fixedV1[c.surface].spec) props[key] = { medida: c.natural, emUso: c.fixed, proposta: roundRem(c.natural), fase: c.tallest };
      }
      report.fixas.v1 = { celulas: cellsAll.v1, sobras: props };
      for (const [k, p] of Object.entries(props)) fail(`v1 ${k}: a célula ${p.emUso} sobra (fase mais alta ${p.medida} px, ${p.fase}); proposta ${p.proposta}`);
    }
    if (fxV2) {
      const props = {};
      const pick = (prefix) => Object.fromEntries(Object.entries(cellsAll.v2).filter(([k]) => k.startsWith(prefix)));
      const byW = (t) => (k) => { const w = +k.split(" ").pop(); return [t[w], w]; };
      checkFixed("--tq-now-h", pick("cashq tq-now"), byW(fxV2.tqNow), fail, props);
      checkFixed(".mni-row", pick("inbox mni-row"), byW(fxV2.mniRow), fail, props);
      checkFixed("faixa da Mesa (fila)", pick("tablev2 faixa"), byW(fxV2.tbSlot), fail, props);
      // .cm-slot: altura minima por fase (§7.4), a chave e "conta cm-slot <fase> <largura>"
      checkFixed(".cm-slot", pick("conta cm-slot"), (k) => { const [, , ph, w] = k.split(" "); return [(fxV2.cmSlot[ph] || {})[w], w + " " + ph]; }, fail, props);
      report.fixas.v2 = { ...(report.fixas.v2 || {}), celulas: cellsAll.v2, propostas: props };
    }
  } finally {
    await browser.close();
  }
  if (REPORT) await writeFile(resolve(REPORT), JSON.stringify(report, null, 2));
  if (DO_REC) console.log(`gravações em ${OUT_DIR}`);
  console.log(report.falhas.length ? `\nREPROVADO: ${report.falhas.length} falha(s)\n- ${report.falhas.slice(0, 60).join("\n- ")}${report.falhas.length > 60 ? `\n- (+${report.falhas.length - 60})` : ""}` : "\nVERDE: nenhuma falha");
  process.exitCode = report.falhas.length ? 1 : 0;
}

main().catch((e) => { console.error(e); process.exitCode = 2; });
