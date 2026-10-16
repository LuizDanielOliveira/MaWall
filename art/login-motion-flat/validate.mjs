#!/usr/bin/env node
/**
 * VALIDAÇÃO do laço e das zonas calmas do login — e de qualquer filme (--film).
 *
 *   node validate.mjs [--frames render/frames] [--video render/preview.mp4] [--placeholders] [--strict] [--contrato]
 *   node validate.mjs --film jornada [--frames …] [--video render/preview.mp4] [--strict]
 *
 * 1. Emenda no SVG (Node, sem navegador): render(0) === render(duração) e os
 *    últimos 7 quadros do laço === q 0, byte a byte; e, sem o atalho
 *    "fim = pôster", q CUES.still–fim e q 0–CUES.poster[1] idênticos ao
 *    pôster (o filme CHEGA ao pôster sozinho). Hoje (film.js, 16 s, 480 q):
 *    q 468–479 e q 0–13, 26 quadros parados na emenda.
 *    Outro filme: render(0) === render(duração); com CUES.still e CUES.poster
 *    declarados, a mesma prova sem o atalho (buildFilm({ raw: true })).
 * 1b. Contrato do ao vivo (src/contract.mjs; sempre num filme de seção, no login
 *    com --contrato): LAYER_KEYS estáveis, layers() e draw() coerentes em todo
 *    quadro, q TOTAL ≡ q 0 por camada, abertura e pôster no laço, camadas que o
 *    worker analisa; e o PLAYER em Node: os remendos de motion-frames.js (o código
 *    do worker), aplicados quadro a quadro a partir da abertura, reproduzem cada
 *    camada de cada quadro. Mede o custo (setAttribute e markup por quadro).
 * 2. Emenda no pixel: captura q 0, o último quadro do laço (q TOTAL − 1) e
 *    t = duração (q TOTAL) e mede a maior diferença por canal (passa com ≤ 1).
 *    Num filme sem trecho parado no fim, q TOTAL − 1 × q 0 sai como informação.
 * 3. Zonas calmas, sobre os PNG da última captura (render/frames + manifest):
 *    movimento entre quadros e "brilho" (cobertura de tinta, fração escura,
 *    contraste do texto escuro do login sobre a zona) por quadro.
 *      login (fração do master): sup-esq x<0,40 y<0,34 · inf-esq x<0,52 y>0,77
 *                                · sup-dir x>0,86 y<0,16
 *      estritas (style.js CALM_ZONES): marca, pausa, texto — só papel.
 *      celular (revisão 09/10 b), nos TAMANHOS REAIS de src/mobile-boxes.mjs
 *      (360–430 × 200, 600/640 × 200, 744/820 × 240, 375/390 × 140), com a
 *      regra de enquadramento de style.js FRAME.mobile: a marca num círculo
 *      de 44 px e o pausar. FALHA se um quadro do pedido mexe > 1 % da caixa,
 *      a média do laço passa de 0,2 % ou o pôster tem > 0,5 % de tinta sob
 *      ela. Faixa de 140: a proposta é o pôster parado, então conta a marca
 *      no pôster (o pausar com vídeo sai como informação); a pílula com texto
 *      sai como informação em todos.
 *    Outro filme: as CALM_ZONES do módulo (onde o HTML da seção fica por cima):
 *    só o fundo do filme (BACKGROUND), sem movimento, e o contraste do texto da
 *    seção (zona.texto ou TEXT_COLOR) sobre a cor média da zona; mais o quadro
 *    inteiro como informação (quanto do quadro é fundo).
 * 3b. Celular, geometria (só o login): em cada tamanho real, a marca inteira, a
 *     dupla do pôster inteira OU fora (nunca cortada) e os nós de porta inteiros.
 * 4. --video: primeiro × último quadro decodificados do MP4 (informativo).
 * Saída: tabela no terminal + render/validate/report.json (o render/ do filme).
 * Sai com 1 se a emenda, o contrato ou o celular falharem (com --strict, também
 * se uma zona estrita tiver tinta).
 */
import { spawn } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { relative } from "node:path";
import { FFMPEG, captureFrames, framePath } from "./capture.mjs";
import { openFilm, filmArg, withoutFilm } from "./src/film-node.mjs";
import { outSize } from "./src/film-host.mjs";
import { checkContract, simulateLive } from "./src/contract.mjs";
import { PALETTE, CALM_ZONES, FRAME } from "../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { mobileBoxes, MOBILE_SIZES } from "./src/mobile-boxes.mjs";

const argv = process.argv.slice(2);
const args = withoutFilm(argv);
const opt = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : d;
};
const PLACEHOLDERS = args.includes("--placeholders");
const STRICT = args.includes("--strict");
const F = await openFilm(filmArg(argv), { placeholders: PLACEHOLDERS });
const META = F.meta;
const LOGIN = META.isDefault;
const CONTRATO = !LOGIN || args.includes("--contrato");
const { total: TOTAL, duration: DURATION, cues: CUES } = META;
const FRAMES_DIR = opt("--frames") ? F.at(opt("--frames")) : F.out("frames");
const VIDEO = opt("--video", null);
const OUT = F.out("validate");
await mkdir(OUT, { recursive: true });
const report = { created: new Date().toISOString(), seam: {}, zones: null, video: null, verdict: "PASS", notes: [] };
if (!LOGIN) report.film = { module: F.paths.rel, w: META.w, h: META.h, background: META.background, total: TOTAL, poster: META.poster, start: META.start };
const rel = (p) => relative(process.cwd(), p);
/** O filme tem pôster parado declarado na emenda (q still–fim e q 0–poster[1])? O login tem. */
const HAS_STILL = Number.isInteger(CUES.still) && Array.isArray(CUES.poster);
if (!LOGIN) console.log(`Filme: ${F.paths.rel} (${META.w}×${META.h}, ${TOTAL} quadros, fundo ${META.background})`);

/* ------------------------------------------------------------------------ */
/* ffmpeg → bytes crus                                                       */
/* ------------------------------------------------------------------------ */

function ffmpegRaw(args, onChunk) {
  return new Promise((done, fail) => {
    const p = spawn(FFMPEG, ["-hide_banner", "-loglevel", "error", ...args, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    p.stdout.on("data", onChunk);
    p.stderr.on("data", (d) => (err += d));
    p.on("error", fail);
    p.on("close", (code) => (code === 0 ? done() : fail(new Error(`ffmpeg ${code}: ${err.trim()}`))));
  });
}

async function decodeOne(args) {
  const chunks = [];
  await ffmpegRaw(args, (c) => chunks.push(c));
  return Buffer.concat(chunks);
}

/** Lê quadros em sequência (rgb24, sw × sh) e chama onFrame(k, buf). */
async function streamFrames(inputArgs, sw, onFrame, sh = sw) {
  const size = sw * sh * 3;
  let pending = Buffer.alloc(0);
  let k = 0;
  await ffmpegRaw([...inputArgs, "-vf", `scale=${sw}:${sh}:flags=area`], (chunk) => {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
    while (pending.length >= size) {
      onFrame(k++, pending.subarray(0, size));
      pending = pending.subarray(size);
    }
  });
  return k;
}

function diffStats(a, b) {
  let max = 0;
  let over1 = 0;
  let sum = 0;
  let sq = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (d > max) max = d;
    if (d > 1) over1++;
    sum += d;
    sq += d * d;
  }
  const mse = sq / a.length;
  return { max, channelsOver1: over1, mean: +(sum / a.length).toFixed(4), psnr: mse === 0 ? "inf" : +(10 * Math.log10((255 * 255) / mse)).toFixed(2) };
}

/* ------------------------------------------------------------------------ */
/* 1. Emenda no SVG                                                          */
/* ------------------------------------------------------------------------ */

const artSource = F.art ? F.art.source : META.usesArtLoader ? "placeholders" : "importada pelo filme";
const score = F.build();
{
  const R = F.renderer(score);
  const s0 = R.render(0);
  const sEnd = R.render(DURATION);
  if (LOGIN) {
    const rest = [];
    for (let q = TOTAL - 6; q <= TOTAL; q++) if (R.render(q / 30) !== s0) rest.push(q);
    // sem o atalho "fim = pôster": o filme tem de CHEGAR ao pôster sozinho no repouso
    // (q CUES.still – fim) e o pôster tem de durar q 0 – CUES.poster[1]
    const Rraw = F.renderer(F.build({ raw: true }));
    const rawDiff = [];
    for (let q = CUES.still; q <= TOTAL; q++) if (Rraw.render(q / 30) !== s0) rawDiff.push(q);
    for (let q = 0; q <= CUES.poster[1]; q++) if (Rraw.render(q / 30) !== s0) rawDiff.push(q);
    report.seam.svg = { identicalEnd: s0 === sEnd, restFramesDiffering: rest, rawRestDiffering: rawDiff, stillFrames: TOTAL - CUES.still + CUES.poster[1] + 1, errors: Object.fromEntries(score.errors) };
    console.log(`Emenda (SVG): render(0) ${s0 === sEnd ? "===" : "!=="} render(${DURATION}); repouso q ${TOTAL - 6}–${TOTAL} ${rest.length ? `DIFERE em ${rest.join(", ")}` : "idêntico a q 0"}`);
    console.log(`Emenda (SVG, sem atalho): q ${CUES.still}–${TOTAL} e q 0–${CUES.poster[1]} ${rawDiff.length ? `DIFEREM do pôster em ${rawDiff.join(", ")}` : "idênticos ao pôster"} (${report.seam.svg.stillFrames} quadros parados na emenda)`);
    if (Object.keys(report.seam.svg.errors).length) console.log("ERROS na arte:", JSON.stringify(report.seam.svg.errors));
    if (s0 !== sEnd || rest.length || rawDiff.length) report.verdict = "FAIL";
  } else {
    const rawDiff = [];
    if (HAS_STILL) {
      const Rraw = F.renderer(F.build({ raw: true }));
      for (let q = CUES.still; q <= TOTAL; q++) if (Rraw.render(q / 30) !== s0) rawDiff.push(q);
      for (let q = 0; q <= CUES.poster[1]; q++) if (Rraw.render(q / 30) !== s0) rawDiff.push(q);
    }
    const errors = Object.fromEntries(score.errors || []);
    report.seam.svg = { identicalEnd: s0 === sEnd, declaredStill: HAS_STILL, rawRestDiffering: rawDiff, stillFrames: HAS_STILL ? TOTAL - CUES.still + CUES.poster[1] + 1 : 0, errors };
    console.log(`Emenda (SVG): render(0) ${s0 === sEnd ? "===" : "!=="} render(${DURATION})`);
    if (HAS_STILL) console.log(`Emenda (SVG, sem atalho): q ${CUES.still}–${TOTAL} e q 0–${CUES.poster[1]} ${rawDiff.length ? `DIFEREM do pôster em ${rawDiff.join(", ")}` : "idênticos ao pôster"} (${report.seam.svg.stillFrames} quadros parados na emenda)`);
    else console.log("Emenda (SVG, sem atalho): o filme não declara CUES.still / CUES.poster (laço contínuo: só render(0) === render(fim) prova a emenda)");
    if (Object.keys(errors).length) console.log("ERROS no filme:", JSON.stringify(errors));
    if (s0 !== sEnd || rawDiff.length) report.verdict = "FAIL";
  }
}

/* ------------------------------------------------------------------------ */
/* 1b. Contrato do ao vivo                                                   */
/* ------------------------------------------------------------------------ */

if (CONTRATO) {
  const t0 = performance.now();
  const c = checkContract(score, META);
  report.contract = c;
  const keys = score.LAYER_KEYS?.length ?? 0;
  console.log(`\nContrato do ao vivo: ${keys} camadas (LAYER_KEYS), ${TOTAL + 1} quadros — ${c.ok ? "PASSA" : "FALHA"}`);
  if (c.ok) console.log(`  draw = layers().join(""), q ${TOTAL} ≡ q 0 por camada, abertura q ${META.start} e pôster q ${META.poster} no laço; maior quadro ${c.stats.maxFrameKiB} KiB, maior camada ${c.stats.maxLayer.key} ${c.stats.maxLayer.kib} KiB (q ${c.stats.maxLayer.q})`);
  for (const p of c.problems) console.log(`  ✗ ${p}`);
  if (!c.ok) report.verdict = "FAIL";
  else {
    const s = simulateLive(score, META);
    report.live = s;
    const fmt = (v) => String(v).replace(".", ",");
    console.log(`Ao vivo (o player em Node, remendos de motion-frames.js a partir de q ${s.start}): ${s.frames}/${TOTAL} quadros, ${s.wrongCount ? `${s.wrongCount} camada(s) DIFEREM (${s.wrong.slice(0, 5).join(", ")})` : "cada camada igual a renderLayers"} — ${s.ok ? "PASSA" : "FALHA"}`);
    console.log(`  abertura ${fmt(s.keyframeKiB)} KiB; ${s.setAttribute} setAttribute (p95 ${s.setPerFrameP95}/quadro); markup novo p95 ${fmt(s.markupPerFrameP95KiB)} KiB/quadro (máx ${fmt(s.markupMaxKiB)}); ${s.wholeLayerSwaps} camada(s) trocada(s) inteira(s); ${((performance.now() - t0) / 1000).toFixed(1)} s`);
    if (s.attributeOrderOnly) console.log(`  (${s.attributeOrderOnly} camada-quadro com os mesmos atributos em outra ordem: o DOM é o mesmo)`);
    if (!s.ok) report.verdict = "FAIL";
  }
}

/* ------------------------------------------------------------------------ */
/* 2. Emenda no pixel                                                        */
/* ------------------------------------------------------------------------ */

{
  const dir = F.out("validate/seam");
  await mkdir(dir, { recursive: true });
  const want = [0, TOTAL - 1, TOTAL];
  await captureFrames({ frames: want, res: LOGIN ? 1440 : META.w, jobs: 3, placeholders: PLACEHOLDERS, film: F, onFrame: (i, png) => writeFile(framePath(dir, i), png), log: () => {} });
  const raw = {};
  for (const i of want) raw[i] = await decodeOne(["-i", framePath(dir, i)]);
  const last = diffStats(raw[0], raw[TOTAL - 1]);
  const end = diffStats(raw[0], raw[TOTAL]);
  if (LOGIN) {
    const ok = last.max <= 1 && end.max <= 1;
    report.seam.pixel = { lastFrame: TOTAL - 1, lastVsFirst: last, durationVsFirst: end, pass: ok };
    console.log(`Emenda (pixel): q ${TOTAL - 1} × q 0 → maior diferença ${last.max} nível(is); t=${DURATION}s × q 0 → ${end.max} — ${ok ? "PASSA (≤ 1)" : "FALHA"}`);
    if (!ok) report.verdict = "FAIL";
  } else {
    const lastRequired = HAS_STILL && CUES.still <= TOTAL - 1;
    const ok = end.max <= 1 && (!lastRequired || last.max <= 1);
    report.seam.pixel = { lastFrame: TOTAL - 1, lastVsFirst: last, lastRequired, durationVsFirst: end, pass: ok };
    console.log(`Emenda (pixel): t=${DURATION}s × q 0 → maior diferença ${end.max} nível(is); q ${TOTAL - 1} × q 0 → ${last.max} (${lastRequired ? "trecho parado: exigido ≤ 1" : `último quadro do movimento: informativo, média ${last.mean}`}) — ${ok ? "PASSA" : "FALHA"}`);
    if (!ok) report.verdict = "FAIL";
  }
}

/* ------------------------------------------------------------------------ */
/* 3. Zonas calmas                                                           */
/* ------------------------------------------------------------------------ */

// análise em meia resolução (filtro de área); o login é 720 × 720
const SIDE = 720;
const SIDE_H = LOGIN ? SIDE : Math.round((SIDE * META.h) / META.w);
const k = SIDE / META.w;
const ky = SIDE_H / META.h;
const P = (frac) => Math.round(frac * SIDE);
const paperHex = LOGIN ? PALETTE.papel : META.background;
const paper = paperHex.match(/\w\w/g).map((h) => parseInt(h, 16));
const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b; // luma 0..255 (sRGB direto)
const srgbLin = (c) => {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const relLum = (r, g, b) => 0.2126 * srgbLin(r) + 0.7152 * srgbLin(g) + 0.0722 * srgbLin(b);
const hexLum = (hex) => relLum(...hex.match(/\w\w/g).map((h) => parseInt(h, 16)));
const TEXT = relLum(0x21, 0x1b, 0x1c);
const DARK_BG = lum(...paper) < 128;
const FILM_TEXT = META.textColor || (DARK_BG ? "#f5f1eb" : "#211b1c");
const contrast = (L, T = TEXT) => (Math.max(L, T) + 0.05) / (Math.min(L, T) + 0.05);
const clampX = (v) => Math.max(0, Math.min(SIDE, Math.round(v * k)));
const clampY = (v) => Math.max(0, Math.min(SIDE_H, Math.round(v * ky)));
const ZONES = LOGIN
  ? [
      { id: "login sup-esq (marca)", kind: "login", x0: 0, x1: P(0.4), y0: 0, y1: P(0.34) },
      { id: "login inf-esq (título)", kind: "login", x0: 0, x1: P(0.52), y0: P(0.77), y1: SIDE },
      { id: "login sup-dir (pausar)", kind: "login", x0: P(0.86), x1: SIDE, y0: 0, y1: P(0.16) },
      ...Object.entries(CALM_ZONES).map(([id, r]) => ({ id: `estrita ${id}`, kind: "strict", x0: Math.round(r.x * k), x1: Math.round((r.x + r.w) * k), y0: Math.round(r.y * k), y1: Math.round((r.y + r.h) * k) })),
      // celular, nos tamanhos REAIS (src/mobile-boxes.mjs): marca em círculo de 44 px (proposta) e
      // pausar; a pílula com texto entra como alternativa informativa
      ...MOBILE_SIZES.flatMap(({ W, H }) => {
        const clampZ = (v) => Math.max(0, Math.min(SIDE, Math.round(v * k)));
        const zs = [];
        for (const [key, marca, alt] of [["marca", "simbolo", false], ["pausar", "simbolo", false], ["marca", "pilula", true]]) {
          const b = mobileBoxes(W, H, { marca })[key];
          zs.push({ id: `celular ${W}×${H} ${alt ? "pílula" : key}`, kind: alt ? "mobileAlt" : H === 140 ? "mobile140" : "mobile", W, H, key, x0: clampZ(b.x0), x1: clampZ(b.x1), y0: clampZ(b.y0), y1: clampZ(b.y1) });
        }
        return zs;
      }),
    ].filter((z) => z.x1 > z.x0 && z.y1 > z.y0)
  : [
      { id: "quadro inteiro", kind: "info", textL: hexLum(FILM_TEXT), x0: 0, x1: SIDE, y0: 0, y1: SIDE_H },
      ...Object.entries(META.calmZones || {}).map(([id, r]) => ({ id: `calma ${id}`, kind: "film", textL: hexLum(r.texto || FILM_TEXT), x0: clampX(r.x), x1: clampX(r.x + r.w), y0: clampY(r.y), y1: clampY(r.y + r.h) })),
    ].filter((z) => z.x1 > z.x0 && z.y1 > z.y0);
const ORDER_Q = LOGIN ? [CUES.hand[0], CUES.hold[0]] : [0, -1]; // o pedido: movimento que não pode sumir atrás do HTML

let manifest = null;
try {
  manifest = JSON.parse(await readFile(F.at(`${FRAMES_DIR}/manifest.json`), "utf8"));
} catch {
  // sem captura anterior
}
if (!manifest) {
  console.log(`Zonas: sem ${rel(F.at(`${FRAMES_DIR}/manifest.json`))}. Rode antes: node capture.mjs${LOGIN ? "" : ` --film ${F.paths.rel}`}`);
  report.notes.push("zonas não medidas: falta captura");
} else {
  if (!manifest.fullLoop) report.notes.push(`captura parcial (q ${manifest.start}–${manifest.start + manifest.count - 1}); zonas medidas só nesse trecho`);
  const acc = ZONES.map((z) => ({ ...z, n: (z.x1 - z.x0) * (z.y1 - z.y0), maxCover: 0, maxCoverQ: 0, maxDark: 0, maxDarkQ: 0, minContrast: 99, minContrastQ: 0, maxMove: 0, maxMoveQ: 0, sumMove: 0, movingFrames: 0, motionRanges: [], posterCover: 0, maxMoveOrder: 0, maxMoveOrderQ: 0 }));
  let prevLuma = null;
  const lumaBuf = new Float32Array(SIDE * SIDE_H);
  const t0 = performance.now();
  const count = await streamFrames(["-framerate", "30", "-start_number", String(manifest.start), "-i", F.at(`${FRAMES_DIR}/${manifest.pattern}`), "-frames:v", String(manifest.count)], SIDE, (fi, buf) => {
    const q = manifest.start + fi;
    for (let i = 0, j = 0; i < lumaBuf.length; i++, j += 3) lumaBuf[i] = lum(buf[j], buf[j + 1], buf[j + 2]);
    for (const z of acc) {
      let cover = 0;
      let dark = 0;
      let moving = 0;
      let lr = 0;
      for (let y = z.y0; y < z.y1; y++) {
        for (let x = z.x0; x < z.x1; x++) {
          const i = y * SIDE + x;
          const j = i * 3;
          const r = buf[j];
          const g = buf[j + 1];
          const b = buf[j + 2];
          if (Math.max(Math.abs(r - paper[0]), Math.abs(g - paper[1]), Math.abs(b - paper[2])) > 10) cover++;
          // "escuro" = luma < 150; num filme de fundo escuro conta o CLARO (luma > 105): o que pesa sobre o texto
          if (DARK_BG ? lumaBuf[i] > 105 : lumaBuf[i] < 150) dark++;
          lr += relLum(r, g, b);
          if (prevLuma && Math.abs(lumaBuf[i] - prevLuma[i]) > 6) moving++;
        }
      }
      const c = cover / z.n;
      const d = dark / z.n;
      const ct = contrast(lr / z.n, z.textL ?? TEXT);
      const mv = moving / z.n;
      if (c > z.maxCover) [z.maxCover, z.maxCoverQ] = [c, q];
      if (d > z.maxDark) [z.maxDark, z.maxDarkQ] = [d, q];
      if (ct < z.minContrast) [z.minContrast, z.minContrastQ] = [ct, q];
      if (mv > z.maxMove) [z.maxMove, z.maxMoveQ] = [mv, q];
      if (q === 0) z.posterCover = c;
      if (q >= ORDER_Q[0] && q <= ORDER_Q[1] && mv > z.maxMoveOrder) [z.maxMoveOrder, z.maxMoveOrderQ] = [mv, q];
      z.sumMove += mv;
      if (mv > 0.002) {
        z.movingFrames++;
        const last = z.motionRanges[z.motionRanges.length - 1];
        if (last && last[1] === q - 1) last[1] = q;
        else z.motionRanges.push([q, q]);
      }
    }
    prevLuma = prevLuma || new Float32Array(SIDE * SIDE_H);
    prevLuma.set(lumaBuf);
  }, SIDE_H);
  const pct = (v) => `${(v * 100).toFixed(2)} %`;
  console.log(`\nZonas calmas (${count} quadros de ${rel(FRAMES_DIR)}, ${manifest.res} px analisados a ${LOGIN ? SIDE : `${SIDE}×${SIDE_H}`} px, ${((performance.now() - t0) / 1000).toFixed(1)} s):`);
  console.log(`zona                         tinta máx      ${DARK_BG ? "claro máx " : "escuro máx"}     contraste mín   movimento máx   quadros c/ mov.`);
  report.zones = acc.map((z) => {
    // celular (faixas de 200/240 com vídeo): nada do pedido some atrás do HTML (≤ 1 % da caixa
    // mexendo em qualquer quadro do pedido, média do laço ≤ 0,2 %) e o pôster sem tinta sob a marca
    // e o pausar (≤ 0,5 %). Faixa de 140: a proposta é o PÔSTER parado (sem vídeo, sem pausar),
    // então só a marca conta, e só no pôster; o caso "com vídeo" sai como informação.
    const mobileVerdict = () => (z.maxMoveOrder <= 0.01 && z.sumMove / Math.max(1, count) <= 0.002 && z.posterCover <= 0.005 ? "PASSA" : "FALHA");
    const verdict =
      z.kind === "info"
        ? "info"
        : z.kind === "film"
          ? z.maxCover <= 0.001 && z.maxMove <= 0.001 && z.minContrast >= 4.5
            ? "PASSA"
            : "ALERTA"
          : z.kind === "strict"
            ? z.maxCover <= 0.001 && z.maxMove <= 0.001
              ? "PASSA"
              : "ALERTA"
            : z.kind === "mobile"
              ? mobileVerdict()
              : z.kind === "mobile140"
                ? z.key === "pausar"
                  ? `info (${mobileVerdict() === "PASSA" ? "passaria" : "não passaria"} com vídeo)`
                  : z.posterCover <= 0.005
                    ? "PASSA"
                    : "FALHA"
                : z.kind === "mobileAlt"
                  ? `info (${mobileVerdict() === "PASSA" ? "cabe" : "não cabe"})`
                  : z.maxDark > 0.04 || z.maxMove > 0.05 || z.minContrast < 4.5
                    ? "ALERTA"
                    : "PASSA";
    if (verdict === "FALHA") report.verdict = "FAIL";
    console.log(
      `${z.id.padEnd(28)} ${pct(z.maxCover).padStart(8)} q${String(z.maxCoverQ).padEnd(4)} ${pct(z.maxDark).padStart(8)} q${String(z.maxDarkQ).padEnd(4)} ${z.minContrast.toFixed(1).padStart(6)}:1 q${String(z.minContrastQ).padEnd(4)} ${pct(z.maxMove).padStart(8)} q${String(z.maxMoveQ).padEnd(4)} ${String(z.movingFrames).padStart(5)}   ${verdict}`,
    );
    if (z.motionRanges.length && z.kind !== "info") console.log(`${"".padEnd(28)} movimento em q ${z.motionRanges.map(([a, b]) => (a === b ? a : `${a}–${b}`)).join(", ")}`);
    if (verdict !== "PASSA" && (z.kind === "strict" || z.kind === "film") && STRICT) report.verdict = "FAIL";
    return {
      id: z.id,
      kind: z.kind,
      rectMaster: { x0: z.x0 / k, x1: z.x1 / k, y0: z.y0 / ky, y1: z.y1 / ky },
      maxInkCover: +z.maxCover.toFixed(5),
      maxInkCoverFrame: z.maxCoverQ,
      maxDarkFraction: +z.maxDark.toFixed(5),
      maxDarkFrame: z.maxDarkQ,
      minTextContrast: +z.minContrast.toFixed(2),
      minTextContrastFrame: z.minContrastQ,
      maxMovingFraction: +z.maxMove.toFixed(5),
      maxMovingFrame: z.maxMoveQ,
      meanMovingFraction: +(z.sumMove / count).toFixed(5),
      framesWithMotion: z.movingFrames,
      motionRanges: z.motionRanges,
      ...(z.kind.startsWith("mobile") ? { W: z.W, H: z.H, posterInkCover: +z.posterCover.toFixed(5), maxMovingFractionDuringOrder: +z.maxMoveOrder.toFixed(5), maxMovingFrameDuringOrder: z.maxMoveOrderQ } : {}),
      ...(z.kind === "info" ? { posterInkCover: +z.posterCover.toFixed(5) } : {}),
      verdict,
    };
  });
  if (LOGIN) {
    console.log("tinta = pixels ≠ papel; escuro = luma < 150; contraste = texto #211b1c sobre a cor média da zona; movimento = pixels com Δluma > 6 entre quadros.");
    console.log(`celular: recorte ${JSON.stringify(FRAME.mobile.crop)}, borda de baixo da faixa = y ${FRAME.mobile.bottom} (src/mobile-boxes.mjs); FALHA se um quadro do pedido (q ${ORDER_Q[0]}–${ORDER_Q[1]}) mexe > 1 % da caixa, a média do laço passa de 0,2 % ou o pôster tem > 0,5 % de tinta sob ela.`);
  } else {
    const info = report.zones.find((z) => z.kind === "info");
    console.log(`tinta = pixels ≠ fundo ${paperHex}; ${DARK_BG ? "claro = luma > 105" : "escuro = luma < 150"}; contraste = texto ${FILM_TEXT} (ou o da zona) sobre a cor média da zona; movimento = pixels com Δluma > 6 entre quadros.`);
    console.log(`quadro inteiro: o pôster (q 0) tem ${pct(info.posterInkCover)} de tinta (o resto é fundo); no máximo ${pct(info.maxInkCover)} (q ${info.maxInkCoverFrame}). ${META.calmZones ? `Zonas calmas: ${Object.keys(META.calmZones).length} (CALM_ZONES do filme; ALERTA com tinta, movimento ou contraste < 4,5:1; --strict reprova).` : "O filme não declara CALM_ZONES."}`);
  }
}

/* ------------------------------------------------------------------------ */
/* 3b. Celular: o que fica inteiro (geometria, todos os tamanhos reais)      */
/* ------------------------------------------------------------------------ */

if (LOGIN) {
  const { mobileView } = await import("./src/mobile-boxes.mjs");
  // marca (os 4 L), a dupla do pôster (pessoas + linha de chão) e os 4 nós de porta
  const MARCA = { y0: 514, y1: 786 };
  const DUPLA = { y0: 664, y1: 788 };
  const NOS = { y0: 506 - 18, y1: 794 + 18 };
  const rows = [];
  console.log("\nCelular (tamanhos reais): o que a faixa mostra do master");
  console.log("tamanho      faixa y         marca    dupla do pôster   nós de porta");
  for (const { W, H, nome } of MOBILE_SIZES) {
    const v = mobileView(W, H);
    const inside = (r) => r.y0 >= v.top - 0.5 && r.y1 <= v.bottom + 0.5;
    const outside = (r) => r.y1 <= v.top || r.y0 >= v.bottom;
    const marca = inside(MARCA);
    const dupla = inside(DUPLA) ? "inteira" : outside(DUPLA) ? "fora" : "CORTADA";
    const nos = inside(NOS);
    const ok = marca && dupla !== "CORTADA" && (H === 140 || nos);
    rows.push({ W, H, nome, top: +v.top.toFixed(1), bottom: +v.bottom.toFixed(1), marcaInteira: marca, dupla, nosInteiros: nos, verdict: ok ? "PASSA" : "FALHA" });
    console.log(`${`${W}×${H}`.padEnd(12)} ${`${v.top.toFixed(0)}–${v.bottom.toFixed(0)}`.padEnd(15)} ${(marca ? "inteira" : "CORTADA").padEnd(8)} ${dupla.padEnd(17)} ${(nos ? "inteiros" : "cortados").padEnd(12)} ${ok ? "PASSA" : "FALHA"}  (${nome})`);
    if (!ok) report.verdict = "FAIL";
  }
  report.mobileGeometry = rows;
}

/* ------------------------------------------------------------------------ */
/* 4. MP4 (informativo)                                                      */
/* ------------------------------------------------------------------------ */

if (VIDEO) {
  const v = F.at(VIDEO);
  if (!existsSync(v)) console.log(`MP4: ${VIDEO} não existe`);
  else {
    let first = null;
    let last = null;
    const vs = LOGIN ? { w: 1440, h: 1440 } : outSize(META, 1440);
    const n = await streamFrames(["-i", v], vs.w, (i, buf) => {
      if (i === 0) first = Buffer.from(buf);
      last = buf;
    }, vs.h);
    const d = diffStats(first, Buffer.from(last));
    report.video = { file: VIDEO, frames: n, firstVsLast: d };
    console.log(`\nMP4: ${n} quadros; primeiro × último decodificados → maior ${d.max} nível(is), média ${d.mean}, PSNR ${d.psnr} dB (compressão; informativo)`);
  }
}

report.artSource = artSource;
await writeFile(`${OUT}/report.json`, JSON.stringify(report, null, 2));
console.log(`\nVeredito: ${report.verdict}${report.notes.length ? ` (${report.notes.join("; ")})` : ""} → ${rel(`${OUT}/report.json`)}`);
process.exit(report.verdict === "PASS" ? 0 : 1);
