#!/usr/bin/env node
/**
 * Folha de contato: quadros PNG de uma pasta → uma imagem com rótulos.
 *   node review/sheet.mjs --frames render/frames --list 0,30,60 --cols 4 --w 480 --out review/x.png
 *   [--crop x,y,w,h]  recorte do master antes de reduzir   [--title "texto"]
 *   [--pattern f%05d.png | q%04d.png]
 */
import { writeFile, mkdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { ROOT } from "../capture.mjs";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const dir = resolve(ROOT, opt("--frames", "render/frames"));
const pattern = opt("--pattern", "f%05d.png");
const list = opt("--list", "0").split(",").map((s) => Number(String(s).replace(/^q/, "")));
const cols = Number(opt("--cols", 4));
const w = Number(opt("--w", 480));
const out = resolve(ROOT, opt("--out", "review/sheet.png"));
const crop = opt("--crop", "0,0,1440,1440").split(",").map(Number);
const title = opt("--title", "");
const names = opt("--names", "").split("|");
const fileOf = (q) => resolve(dir, pattern.replace(/%0(\d)d/, (_, d) => String(q).padStart(+d, "0")));
const h = Math.round((w * crop[3]) / crop[2]);
const sc = w / crop[2];
const cells = list.map((q, i) => `<figure><div class="im" style="width:${w}px;height:${h}px"><img src="${pathToFileURL(fileOf(q)).href}" style="width:${1440 * sc}px;height:${1440 * sc}px;left:${-crop[0] * sc}px;top:${-crop[1] * sc}px"></div><figcaption>q ${q} · ${(q / 30).toFixed(2)} s${names[i] ? " · " + names[i] : ""}</figcaption></figure>`).join("");
const html = `<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#e9e5dd;font:13px/1.3 Segoe UI,system-ui,sans-serif;color:#211b1c;padding:14px}h1{font-size:15px;margin:0 0 10px}.g{display:grid;grid-template-columns:repeat(${cols},${w}px);gap:12px}figure{margin:0}.im{position:relative;overflow:hidden;background:#fbf9f5;outline:1px solid rgba(33,27,28,.15)}.im img{position:absolute;max-width:none}figcaption{padding:4px 2px 0;font-variant-numeric:tabular-nums}</style>${title ? `<h1>${title}</h1>` : ""}<div class="g">${cells}</div>`;
await mkdir(dirname(out), { recursive: true });
const htmlFile = out.replace(/\.png$/i, ".html");
await writeFile(htmlFile, html);
const width = cols * w + (cols - 1) * 12 + 28;
const rows = Math.ceil(list.length / cols);
const height = 28 + (title ? 30 : 0) + rows * (h + 22) + (rows - 1) * 12;
const r = spawnSync(process.execPath, [resolve(ROOT, "review/render.mjs"), htmlFile, out, String(width), String(height)], { encoding: "utf8" });
process.stdout.write(r.stdout || "");
process.stderr.write(r.stderr || "");
