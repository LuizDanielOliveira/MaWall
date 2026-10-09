#!/usr/bin/env node
/**
 * Exporta o laço para o login do Restaurant OS, na maior qualidade que o
 * navegador decodifica bem:
 *
 *   node capture.mjs --res 2880          # quadros supersampled (2x do master 1440)
 *   node export-login.mjs [--start 382] [--install]
 *
 * - login-motion.mp4         2160 x 2160, H.264 Main, CRF 12, -tune animation
 * - login-motion-mobile.mp4  1440 x 960 (recorte de largura inteira em y 8 do master)
 * - login-motion-poster.svg / login-motion-poster-mobile.svg: o quadro de abertura
 *   em vetor, gerado pelo mesmo motor; nítido em qualquer densidade de tela.
 *
 * --start   quadro do laço que abre o vídeo e vira o pôster. O laço não tem corte
 *           (q 480 ≡ q 0), então qualquer quadro serve; 382 = cacho montado e parado.
 * --install copia para restaurant-os/apps/web/public/assets/brand, apaga os pôsteres
 *           antigos e reescreve src/auth/login-motion-assets.ts (versões = SHA-256).
 */
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT, FFMPEG } from "./capture.mjs";
import { createRenderer } from "./src/engine.js";
import { buildFilm } from "./src/film.js";
import { loadArt } from "./src/art-loader.js";

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : d;
};
const REPO = resolve(ROOT, "..", "..");
const WEB = resolve(REPO, "restaurant-os", "apps", "web");
const FRAMES = resolve(ROOT, "render", "frames");
const OUT = resolve(ROOT, "render", "login");
const man = JSON.parse(await readFile(resolve(FRAMES, "manifest.json"), "utf8"));
const FPS = 30;
const MASTER = 1440;
const COUNT = man.count;
const START = Number(opt("--start", "382"));
if (!Number.isInteger(START) || START < 0 || START >= COUNT)
  throw new Error(`--start must be a frame inside the loop (0..${COUNT - 1})`);
if (!man.fullLoop || COUNT !== man.loopFrames) throw new Error("render/frames must hold the whole loop");
if (man.res < 2160) throw new Error(`capture at >= 2160 px first (node capture.mjs --res 2880); got ${man.res}`);
const K = man.res / MASTER;
// The mobile file is the full-width master crop from y 8 (style.js FRAME.mobileCrop).
const CROP = { y: 8, h: 960 };

function run(argv) {
  return new Promise((done, fail) => {
    const p = spawn(FFMPEG, argv, { windowsHide: true });
    let out = "";
    let err = "";
    p.stdout.on("data", (c) => (out += c));
    p.stderr.on("data", (c) => (err += c));
    p.on("close", (code) => (code === 0 ? done({ out, err }) : fail(new Error(`ffmpeg ${code}: ${err}`))));
  });
}

// Rotate the loop so the file opens on START: frames START..end, then 0..START-1.
const rotated = [
  "-framerate", String(FPS), "-start_number", String(man.start + START), "-i", resolve(FRAMES, man.pattern),
  "-framerate", String(FPS), "-start_number", String(man.start), "-i", resolve(FRAMES, man.pattern),
];
// a/b are the labels of the two `rotated` inputs (shifted when another input comes first).
const graph = (tail, a = "0:v", b = "1:v") =>
  START === 0
    ? `[${a}]trim=end_frame=${COUNT}${tail}`
    : `[${a}]trim=end_frame=${COUNT - START},setpts=PTS-STARTPTS[ra];` +
      `[${b}]trim=end_frame=${START},setpts=PTS-STARTPTS[rb];[ra][rb]concat=n=2:v=1${tail}`;
const color = "setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709";
const cropPx = `crop=${man.res}:${Math.round(CROP.h * K)}:0:${Math.round(CROP.y * K)}`;
const variants = [
  { name: "login-motion.mp4", width: 2160, height: 2160, pre: "", crf: 12, level: "5.1", maxBytes: 3_500_000 },
  { name: "login-motion-mobile.mp4", width: 1440, height: 960, pre: `${cropPx},`, crf: 15, level: "4.0", maxBytes: 1_800_000 },
];

await mkdir(OUT, { recursive: true });
const report = { start: START, frames: COUNT, fps: FPS, durationSeconds: COUNT / FPS, sourceResolution: man.res, outputs: [] };
const digest = (data) => createHash("sha256").update(data).digest("hex");
for (const v of variants) {
  const file = resolve(OUT, v.name);
  const scale = `${v.pre}scale=${v.width}:${v.height}:flags=lanczos`;
  await run([
    "-hide_banner", "-loglevel", "error", "-y", ...rotated,
    "-filter_complex", graph(`,${scale}:out_color_matrix=bt709:out_range=tv,setsar=1,${color}`),
    "-frames:v", String(COUNT),
    "-c:v", "libx264", "-preset", "slow", "-tune", "animation", "-crf", String(v.crf),
    "-profile:v", "main", "-level:v", v.level, "-pix_fmt", "yuv420p",
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
    "-g", String(FPS * 2), "-keyint_min", String(FPS), "-movflags", "+faststart", "-an", file,
  ]);
  // Decode every frame: duration checks alone miss corrupt GOPs.
  const dec = await run(["-hide_banner", "-loglevel", "error", "-i", file, "-progress", "pipe:1", "-f", "null", "-"]);
  const decoded = Number([...dec.out.matchAll(/^frame=(\d+)\r?$/gm)].at(-1)?.[1]);
  if (decoded !== COUNT) throw new Error(`${v.name}: decoded ${decoded} of ${COUNT} frames`);
  // Compare the whole delivered file with the rotated source at delivery size.
  const ssim = await run([
    "-hide_banner", "-i", file, ...rotated,
    "-lavfi", `${graph(`,${scale},format=yuv420p[r]`, "1:v", "2:v")};[0:v][r]ssim`,
    "-f", "null", "-",
  ]);
  const all = Number(ssim.err.match(/All:([0-9.]+)/)?.[1]);
  if (!(all >= 0.999)) throw new Error(`${v.name}: SSIM ${all} below 0.999`);
  const data = await readFile(file);
  const moov = data.indexOf(Buffer.from("moov"));
  if (!(moov > 0 && moov < data.indexOf(Buffer.from("mdat")))) throw new Error(`${v.name}: moov must precede mdat`);
  if (data.length > v.maxBytes) throw new Error(`${v.name}: ${data.length} > ${v.maxBytes} bytes`);
  report.outputs.push({ name: v.name, bytes: data.length, sha256: digest(data), width: v.width, height: v.height, crf: v.crf, ssim: all });
}

// Vector posters: the same frame the video opens on, drawn by the same engine.
const list = (await readdir(resolve(ROOT, "src/art"))).map((f) => `src/art/${f}`);
const art = await loadArt({ list, importer: (r) => import(pathToFileURL(resolve(ROOT, r)).href) });
const svg = createRenderer(buildFilm({ art })).render(START / FPS);
if (!svg.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${MASTER} ${MASTER}"`) || /NaN|undefined/.test(svg))
  throw new Error("unexpected poster SVG");
const posters = [
  { name: "login-motion-poster.svg", body: svg, width: MASTER, height: MASTER },
  {
    name: "login-motion-poster-mobile.svg",
    body: svg.replace(
      `viewBox="0 0 ${MASTER} ${MASTER}" width="${MASTER}" height="${MASTER}"`,
      `viewBox="0 ${CROP.y} ${MASTER} ${CROP.h}" width="${MASTER}" height="${CROP.h}"`,
    ),
    width: MASTER,
    height: CROP.h,
  },
];
if (posters[1].body === svg) throw new Error("could not crop the mobile poster viewBox");
for (const p of posters) {
  await writeFile(resolve(OUT, p.name), p.body);
  report.outputs.push({ name: p.name, bytes: Buffer.byteLength(p.body), sha256: digest(p.body), width: p.width, height: p.height });
}
await writeFile(resolve(OUT, "export-report.json"), JSON.stringify(report, null, 2) + "\n");
for (const o of report.outputs)
  console.log(`${o.name.padEnd(32)} ${String(o.bytes).padStart(9)} B  ${o.sha256.slice(0, 16)}${o.ssim ? `  SSIM ${o.ssim}` : ""}`);

if (args.includes("--install")) {
  const brand = resolve(WEB, "public", "assets", "brand");
  for (const old of ["login-motion-poster.webp", "login-motion-poster-720w.webp"]) await rm(resolve(brand, old), { force: true });
  for (const o of report.outputs) await copyFile(resolve(OUT, o.name), resolve(brand, o.name));
  const url = (name) => `/assets/brand/${name}?v=${report.outputs.find((x) => x.name === name).sha256.slice(0, 16)}`;
  const assets = {
    desktop: { video: url("login-motion.mp4"), poster: url("login-motion-poster.svg"), width: 2160, height: 2160 },
    mobile: { video: url("login-motion-mobile.mp4"), poster: url("login-motion-poster-mobile.svg"), width: 1440, height: 960 },
  };
  await writeFile(
    resolve(WEB, "src", "auth", "login-motion-assets.ts"),
    "// Generated by art/login-motion-flat/export-login.mjs. Publish with all four media files.\n" +
      "// Each version is the SHA-256 prefix of the delivered asset, independent of the source frames.\n" +
      "// prettier-ignore\n" +
      `export const loginMotionAssets = ${JSON.stringify(assets, null, 2)} as const;\n`,
  );
  for (const o of report.outputs)
    if (digest(await readFile(resolve(brand, o.name))) !== o.sha256) throw new Error(`install mismatch: ${o.name}`);
  console.log("installed into restaurant-os/apps/web");
}
