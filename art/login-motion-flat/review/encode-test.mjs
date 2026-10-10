#!/usr/bin/env node
/**
 * Tamanho do MP4 com o PERFIL DO ENCODER DO LOGIN
 * (restaurant-os/scripts/design/encode-login-motion.mjs, ramo de 30 fps):
 *   desktop  login-motion.mp4         1440², lanczos, CRF 20, main, nível 4.0
 *   celular  login-motion-mobile.mp4  recorte 720×480, CRF 22, main, nível 3.1
 *   ambos: preset slow, yuv420p, BT.709 limitado, -g 60, -keyint_min 30, +faststart, sem áudio
 * Lê os PNG de render/frames (manifest.json) e extrapola para o laço inteiro
 * se a captura for parcial. Celular: o recorte de style.js FRAME.mobileCrop
 * (revisão 09/10: largura inteira 1440×960 em y 8 → 720×480, o formato do
 * encoder com --crop-y 8) e, para comparar, o antigo central 720×480 (360,480).
 *   node review/encode-test.mjs [--frames render/frames] [--keep]
 */
import { spawn } from "node:child_process";
import { readFile, stat, mkdir, writeFile, rm } from "node:fs/promises";
import { resolve } from "node:path";
import { ROOT, FFMPEG } from "../capture.mjs";
import { TOTAL, DURATION } from "../../../restaurant-os/apps/web/src/auth/brand-motion/film.js";
import { FRAME } from "../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const DIR = resolve(ROOT, opt("--frames", "render/frames"));
const KEEP = args.includes("--keep");
const man = JSON.parse(await readFile(resolve(DIR, "manifest.json"), "utf8"));
const OUT = resolve(ROOT, "render/encode-test");
await mkdir(OUT, { recursive: true });
const color = "setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709";

const variants = [
  { name: "login-motion.mp4", filter: `scale=1440:1440:flags=lanczos:out_color_matrix=bt709:out_range=tv,setsar=1,${color}`, crf: 20, level: "4.0", max: 2_000_000 },
  { name: `login-motion-mobile-${FRAME.mobileCrop.w}x${FRAME.mobileCrop.h}@${FRAME.mobileCrop.x},${FRAME.mobileCrop.y}.mp4`, filter: `crop=${FRAME.mobileCrop.w}:${FRAME.mobileCrop.h}:${FRAME.mobileCrop.x}:${FRAME.mobileCrop.y},scale=720:480:flags=lanczos:out_color_matrix=bt709:out_range=tv,setsar=1,${color}`, crf: 22, level: "3.1", max: 700_000 },
  { name: "login-motion-mobile-720x480@360,480.mp4", filter: `crop=720:480:360:480,scale=720:480:flags=lanczos:out_color_matrix=bt709:out_range=tv,setsar=1,${color}`, crf: 22, level: "3.1", max: 700_000 },
];

function run(a) {
  return new Promise((done, fail) => {
    const p = spawn(FFMPEG, a, { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => (err += d));
    p.on("error", fail);
    p.on("close", (c) => (c === 0 ? done() : fail(new Error(err))));
  });
}

const report = { created: new Date().toISOString(), frames: man.count, loopFrames: TOTAL, seconds: DURATION, outputs: [] };
for (const v of variants) {
  const file = resolve(OUT, v.name);
  const t0 = performance.now();
  await run([
    "-hide_banner", "-loglevel", "error", "-y",
    "-framerate", "30", "-start_number", String(man.start), "-i", resolve(DIR, man.pattern), "-frames:v", String(man.count),
    "-vf", v.filter, "-c:v", "libx264", "-preset", "slow", "-crf", String(v.crf), "-profile:v", "main", "-level:v", v.level,
    "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
    "-g", "60", "-keyint_min", "30", "-movflags", "+faststart", "-an", file,
  ]);
  const bytes = (await stat(file)).size;
  const full = Math.round((bytes * TOTAL) / man.count);
  const o = { name: v.name, crf: v.crf, bytes, bytesFullLoop: full, kbps: Math.round((full * 8) / DURATION / 1000), limit: v.max, ok: full <= v.max, encodeSeconds: +((performance.now() - t0) / 1000).toFixed(1) };
  report.outputs.push(o);
  console.log(`${v.name.padEnd(34)} ${(full / 1e6).toFixed(3)} MB no laço de ${DURATION} s (${o.kbps} kbps) — teto ${(v.max / 1e6).toFixed(2)} MB → ${o.ok ? "CABE" : "PASSA DO TETO"}`);
  if (!KEEP && v.name !== "login-motion.mp4") await rm(file).catch(() => {});
}
await writeFile(resolve(OUT, "report.json"), JSON.stringify(report, null, 2));
