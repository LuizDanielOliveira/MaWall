#!/usr/bin/env node
/**
 * CAPTURA quadro a quadro do palco (stage.html) no Chromium sem cabeça, por
 * CDP, e encode do MP4 com o ffmpeg do repositório.
 *
 * Como funciona: sobe um servidor local (127.0.0.1, porta livre), abre N abas
 * do palco em ?capture=1 (cada uma com a janela exatamente res × res), e cada
 * aba chama window.renderAt(i / 30) e Page.captureScreenshot (PNG) para os
 * quadros que lhe cabem. Como render(t) é puro, a ordem e o paralelismo não
 * mudam nenhum pixel. Nada de relógio no caminho da captura.
 *
 * Uso:
 *   node capture.mjs                                  laço inteiro → render/frames + render/preview.mp4
 *   node capture.mjs --from 0 --to 5 --out render/engine-test.mp4
 *   node capture.mjs --stills 0,q185,8.2              quadros soltos → render/stills/q0185.png
 *   node capture.mjs --film jornada --stills 0,q240   outro filme (art/site-motions/jornada/film.js)
 *                                                     → art/site-motions/jornada/render/stills/…
 * Opções:
 *   --film F         módulo do filme (padrão: o do login); nome de art/site-motions ou caminho
 *                    (src/film-node.mjs); as saídas vão para o render/ do filme
 *   --res N          largura do quadro em px (padrão 1440; a altura segue o master; o SVG escala pelo viewBox)
 *   --from S --to S  trecho em segundos (ou qN em quadros); --to é exclusivo
 *   --out ARQ        MP4 de saída (padrão render/preview.mp4)
 *   --frames DIR     pasta dos PNG (padrão render/frames)
 *   --jobs N         abas em paralelo (padrão 4)
 *   --crf N          qualidade do H.264 (padrão 18)
 *   --placeholders   ignora src/art e usa só os marcadores
 *   --no-video       só os PNG
 * Ambiente: CHROME_BIN (navegador), FFMPEG (executável do ffmpeg).
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile, readFile, mkdtemp, rm, stat } from "node:fs/promises";
import { resolve, dirname, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startServer } from "./src/server.mjs";
import { openFilm, filmArg, withoutFilm } from "./src/film-node.mjs";
import { outSize } from "./src/film-host.mjs";

export const ROOT = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(ROOT, "..", "..");
export const FFMPEG = process.env.FFMPEG || resolve(REPO, "restaurant-os/.local/dev/tools/python/imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v7.1.exe");
const { findBrowserExecutable } = await import(pathToFileURL(resolve(REPO, "restaurant-os/scripts/lib/headless-browser.mjs")).href);
const FPS = 30;
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/* ------------------------------------------------------------------------ */
/* CDP                                                                       */
/* ------------------------------------------------------------------------ */

class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.seq = 0;
    this.pending = new Map();
    socket.addEventListener("message", ({ data }) => {
      const m = JSON.parse(String(data));
      if (!m.id) return;
      const p = this.pending.get(m.id);
      if (!p) return;
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.error) p.reject(new Error(`${p.method}: ${m.error.message}`));
      else p.resolve(m.result);
    });
  }
  send(method, params = {}, sessionId = undefined, timeout = 60000) {
    const id = ++this.seq;
    return new Promise((resolveP, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeout);
      this.pending.set(id, { resolve: resolveP, reject, timer, method });
      this.socket.send(JSON.stringify(sessionId ? { id, method, params, sessionId } : { id, method, params }));
    });
  }
}

async function launchBrowser() {
  const exe = findBrowserExecutable();
  await mkdir(resolve(ROOT, "render"), { recursive: true });
  const profile = await mkdtemp(resolve(ROOT, "render", ".chrome-"));
  const proc = spawn(
    exe,
    [
      "--headless=new",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-extensions",
      "--disable-sync",
      "--disable-gpu",
      "--force-color-profile=srgb",
      "--hide-scrollbars",
      "--mute-audio",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    { windowsHide: true, stdio: "ignore" },
  );
  let port;
  for (let i = 0; i < 200 && !port; i++) {
    try {
      port = Number((await readFile(resolve(profile, "DevToolsActivePort"), "utf8")).split("\n")[0]);
    } catch {
      await pause(50);
    }
  }
  if (!port) throw new Error("o navegador não abriu a porta de depuração");
  const version = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
  const socket = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    socket.addEventListener("open", done, { once: true });
    socket.addEventListener("error", fail, { once: true });
  });
  const cdp = new Cdp(socket);
  return {
    exe,
    cdp,
    async close() {
      try {
        await cdp.send("Browser.close", {}, undefined, 5000);
      } catch {
        // já fechou
      }
      socket.close();
      for (let i = 0; i < 40 && proc.exitCode === null; i++) await pause(50);
      if (proc.exitCode === null) proc.kill();
      await rm(profile, { recursive: true, force: true }).catch(() => {});
    },
  };
}

async function openStage(cdp, url, res, resH = res) {
  const { targetId } = await cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await cdp.send("Target.attachToTarget", { targetId, flatten: true });
  const S = (m, p, t) => cdp.send(m, p, sessionId, t);
  await S("Page.enable");
  await S("Runtime.enable");
  await S("Emulation.setDeviceMetricsOverride", { width: res, height: resH, deviceScaleFactor: 1, mobile: false });
  // várias abas no mesmo navegador: cada uma se comporta como a aba da frente
  await S("Emulation.setFocusEmulationEnabled", { enabled: true });
  await S("Page.setWebLifecycleState", { state: "active" }).catch(() => {});
  await S("Page.navigate", { url });
  const evaluate = async (expression) => {
    const r = await S("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  };
  for (let i = 0; i < 300; i++) {
    try {
      if (await evaluate("window.__ready === true")) break;
    } catch {
      // a página ainda está carregando
    }
    await pause(50);
    if (i === 299) throw new Error(`o palco não ficou pronto: ${url}`);
  }
  return {
    evaluate,
    async shot(i) {
      // render(t) é puro: refazer o quadro depois de uma falha dá o mesmo pixel
      for (let attempt = 1; ; attempt++) {
        try {
          const t0 = performance.now();
          await evaluate(`window.renderAt(${i}/${FPS})`);
          const t1 = performance.now();
          const { data } = await S("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: res, height: resH, scale: 1 }, captureBeyondViewport: false }, 15000);
          const t2 = performance.now();
          return { png: Buffer.from(data, "base64"), renderMs: t1 - t0, shotMs: t2 - t1, retries: attempt - 1 };
        } catch (e) {
          if (attempt >= 3) throw e;
          await S("Page.bringToFront").catch(() => {});
        }
      }
    },
    close: () => cdp.send("Target.closeTarget", { targetId }).catch(() => {}),
  };
}

/* ------------------------------------------------------------------------ */
/* Captura                                                                   */
/* ------------------------------------------------------------------------ */

export const framePath = (dir, i) => resolve(dir, `f${String(i).padStart(5, "0")}.png`);

/** Converte "5", "5.2" (s) ou "q150" (quadro) em número de quadro. */
export function toFrame(v) {
  const s = String(v).trim();
  if (/^q\d+$/i.test(s)) return Number(s.slice(1));
  return Math.round(Number(s) * FPS);
}

/**
 * Captura uma lista de quadros. Devolve { info, timing }.
 * onFrame(i, png) decide onde gravar. `film`: o filme aberto por openFilm (ou o
 * caminho/nome dele); sem ele, o do login. `res` é a largura; a altura segue o master.
 */
export async function captureFrames({ frames, res = 1440, jobs = 4, placeholders = false, onFrame, log = console.log, film = null }) {
  const F = film && film.meta ? film : await openFilm(film, { placeholders });
  const { h: resH } = outSize(F.meta, res);
  const server = await startServer(ROOT);
  const url = `${server.url}/stage.html?capture=1&res=${res}${placeholders ? "&art=placeholders" : ""}${F.meta.isDefault ? "" : `&film=${encodeURIComponent(F.paths.rel)}`}`;
  const timing = { renderMs: 0, shotMs: 0, writeMs: 0, count: 0, retries: 0 };
  // Um navegador por aba: abas do mesmo navegador dividem o processo de
  // renderização e serializam (medido: 4 abas = 143 ms/quadro, 1 aba = 82 ms).
  const n = Math.max(1, Math.min(jobs, frames.length));
  const browsers = [];
  let info;
  try {
    for (const b of await Promise.all(Array.from({ length: n }, () => launchBrowser()))) browsers.push(b);
    const pages = await Promise.all(browsers.map((b) => openStage(b.cdp, url, res, resH)));
    info = await pages[0].evaluate("({ duration: window.DURATION, frames: window.FRAMES, fps: window.FPS, art: window.__artReport })");
    const t0 = performance.now();
    let next = 0;
    let done = 0;
    const errors = [];
    await Promise.all(
      pages.map(async (page) => {
        while (next < frames.length) {
          const i = frames[next++];
          const r = await page.shot(i);
          timing.renderMs += r.renderMs;
          timing.shotMs += r.shotMs;
          timing.retries += r.retries;
          const w0 = performance.now();
          await onFrame(i, r.png);
          timing.writeMs += performance.now() - w0;
          timing.count++;
          done++;
          if (done % 60 === 0 || done === frames.length) log(`  ${done}/${frames.length} quadros`);
        }
      }),
    );
    const artErrors = await pages[0].evaluate("window.__artErrors()");
    if (Object.keys(artErrors).length) errors.push(artErrors);
    timing.wallMs = performance.now() - t0;
    timing.jobs = n;
    timing.errors = errors;
    await Promise.all(pages.map((p) => p.close()));
  } finally {
    await Promise.all(browsers.map((b) => b.close()));
    await server.close();
  }
  return { info, timing, browser: browsers[0]?.exe };
}

/**
 * Encode H.264 yuv420p BT.709 (mesmos marcadores de cor do encoder do login).
 * `even`: corta 1 px se a largura ou a altura for ímpar (o yuv420p pede pares; o login é 1440²).
 */
export function encode({ dir, start, count, out, crf = 18, even = false }) {
  const color = "setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709";
  const args = [
    "-hide_banner", "-loglevel", "error", "-y",
    "-framerate", String(FPS), "-start_number", String(start), "-i", resolve(dir, "f%05d.png"),
    "-frames:v", String(count),
    "-vf", `${even ? "crop=trunc(iw/2)*2:trunc(ih/2)*2," : ""}scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1,${color}`,
    "-c:v", "libx264", "-preset", "slow", "-crf", String(crf), "-profile:v", "main",
    "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
    "-g", String(FPS * 2), "-movflags", "+faststart", "-an", out,
  ];
  return new Promise((done, fail) => {
    const p = spawn(FFMPEG, args, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("error", fail);
    p.on("close", (code) => (code === 0 ? done() : fail(new Error(`ffmpeg saiu com ${code}: ${err.trim()}`))));
  });
}

function parseArgs(argv) {
  const o = { res: 1440, jobs: 4, crf: 18, video: true, placeholders: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = () => argv[++i];
    if (a === "--res") o.res = Number(v());
    else if (a === "--from") o.from = v();
    else if (a === "--to") o.to = v();
    else if (a === "--out") o.out = v();
    else if (a === "--frames") o.frames = v();
    else if (a === "--jobs") o.jobs = Number(v());
    else if (a === "--crf") o.crf = Number(v());
    else if (a === "--stills") o.stills = v();
    else if (a === "--placeholders") o.placeholders = true;
    else if (a === "--no-video") o.video = false;
    else if (a === "--help" || a === "-h") o.help = true;
    else throw new Error(`opção desconhecida: ${a}`);
  }
  return o;
}

async function main() {
  const argv = process.argv.slice(2);
  const o = parseArgs(withoutFilm(argv));
  if (o.help) {
    console.log((await readFile(fileURLToPath(import.meta.url), "utf8")).split("*/")[0]);
    return;
  }
  const rel = (p) => relative(process.cwd(), p) || ".";
  const F = await openFilm(filmArg(argv), { placeholders: o.placeholders });
  if (!F.meta.isDefault) console.log(`Filme: ${F.paths.rel} (${F.meta.w}×${F.meta.h}, ${F.meta.total} quadros) → ${rel(F.paths.render)}`);

  if (o.stills) {
    const list = o.stills.split(",").filter(Boolean).map(toFrame);
    const dir = o.frames ? F.at(o.frames) : F.out("stills");
    await mkdir(dir, { recursive: true });
    const written = [];
    const { timing } = await captureFrames({
      frames: list,
      res: o.res,
      jobs: o.jobs,
      placeholders: o.placeholders,
      film: F,
      onFrame: async (i, png) => {
        const file = resolve(dir, `q${String(i).padStart(4, "0")}.png`);
        await writeFile(file, png);
        written.push(file);
      },
    });
    for (const f of written.sort()) console.log(rel(f));
    console.log(`${list.length} quadro(s) em ${(timing.wallMs / 1000).toFixed(1)} s`);
    return;
  }

  const dir = o.frames ? F.at(o.frames) : F.out("frames");
  await mkdir(dir, { recursive: true });
  // a duração vem do módulo do filme no Node (uma captura de 0 quadros seria cara)
  const { duration: DURATION, total: TOTAL } = F.meta;
  const dims = outSize(F.meta, o.res);
  const start = o.from !== undefined ? toFrame(o.from) : 0;
  const end = o.to !== undefined ? toFrame(o.to) : TOTAL;
  if (!(end > start)) throw new Error(`trecho vazio: ${start}..${end}`);
  const frames = Array.from({ length: end - start }, (_, k) => start + k);
  console.log(`Capturando q ${start}–${end - 1} (${frames.length} quadros, ${dims.w}×${dims.h}, ${o.jobs} abas)${o.placeholders ? " só com marcadores" : ""}…`);
  const { info, timing, browser } = await captureFrames({
    frames,
    res: o.res,
    jobs: o.jobs,
    placeholders: o.placeholders,
    film: F,
    onFrame: (i, png) => writeFile(framePath(dir, i), png),
  });
  const perFrame = timing.wallMs / timing.count;
  const manifest = {
    created: new Date().toISOString(),
    film: F.paths.rel,
    res: o.res,
    size: dims,
    fps: FPS,
    start,
    count: frames.length,
    pattern: "f%05d.png",
    duration: info.duration ?? DURATION,
    loopFrames: info.frames,
    fullLoop: start === 0 && end === info.frames,
    placeholders: o.placeholders,
    art: info.art,
    browser,
    timing: {
      jobs: timing.jobs,
      wallSeconds: +(timing.wallMs / 1000).toFixed(2),
      msPerFrameWall: +perFrame.toFixed(1),
      msPerFrameRenderAvg: +(timing.renderMs / timing.count).toFixed(1),
      msPerFrameScreenshotAvg: +(timing.shotMs / timing.count).toFixed(1),
      msPerFrameWriteAvg: +(timing.writeMs / timing.count).toFixed(1),
      screenshotRetries: timing.retries,
    },
    artErrors: timing.errors,
  };
  await writeFile(resolve(dir, "manifest.json"), JSON.stringify(manifest, null, 2));
  console.log(
    `Quadros: ${frames.length} em ${(timing.wallMs / 1000).toFixed(1)} s → ${perFrame.toFixed(1)} ms/quadro (parede, ${timing.jobs} abas); ` +
      `por aba: render ${manifest.timing.msPerFrameRenderAvg} ms + screenshot ${manifest.timing.msPerFrameScreenshotAvg} ms + gravar ${manifest.timing.msPerFrameWriteAvg} ms`,
  );
  if (timing.errors.length) console.log("ERROS na arte:", JSON.stringify(timing.errors));
  if (o.video) {
    const out = o.out ? F.at(o.out) : F.out("preview.mp4");
    await mkdir(dirname(out), { recursive: true });
    const e0 = performance.now();
    await encode({ dir, start, count: frames.length, out, crf: o.crf, even: dims.w % 2 === 1 || dims.h % 2 === 1 });
    const size = (await stat(out)).size;
    console.log(`MP4: ${rel(out)} (${(size / 1e6).toFixed(2)} MB, ${((performance.now() - e0) / 1000).toFixed(1)} s de encode)`);
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href.toLowerCase() === import.meta.url.toLowerCase()) {
  main().catch((e) => {
    console.error(e.stack || e.message);
    process.exit(1);
  });
}
