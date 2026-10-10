#!/usr/bin/env node
/**
 * Compostos do login: um quadro do master (PNG 1440²) dentro da simulação do
 * login V5 com o painel creme e o texto escuro (o CSS de
 * restaurant-os/apps/web/src/login.css: grade 1fr | minmax(420px, 34%),
 * padding clamp(24px, 3.5vw, 44px), marca 22 px + "Restaurant OS" em Sora 600
 * 15 px, título Sora 500 clamp(24px, 2.4vw, 34px)/1.08 com o <em> em Georgia
 * terracota, pausar 44 px a 24 px do canto, vídeo object-fit: cover).
 *
 * Revisão 09/10 b — o enquadramento PROPOSTO (README, "Fora desta pasta"):
 *   desktop  center 55 %; entre 821 e 1100 px de largura 70 % 55 % (o cacho, que agora vai
 *            de x 262 a 1336, fica centrado); tela em pé (largura ≤ altura) 50 % 55 %.
 *   celular  a regra de src/mobile-boxes.mjs (borda de baixo = y 820 do master), marca num
 *            círculo de papel de 44 px só com o símbolo; faixa de 140 px = o PÔSTER parado,
 *            sem pausar. --pill troca o círculo pela pílula com "Restaurant OS".
 *
 *   node review/login.mjs --frame render/frames/f00382.png [--tag climax] [--only d1440,m390x200]
 *     [--set desktop|mobile|all] [--pill]
 * Saída: review/login-<W>x<H>[-tag].png e review/login-mobile-<W>x<H>[-tag].png
 */
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { ROOT } from "../capture.mjs";
import { MARK, PALETTE, FRAME } from "../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { mobileView } from "../src/mobile-boxes.mjs";

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const frame = resolve(ROOT, opt("--frame", "render/frames/f00000.png"));
const tag = opt("--tag", "");
const set = opt("--set", "all");
const only = opt("--only", "");
const FONTS = resolve(ROOT, "../../restaurant-os/apps/web/public/assets/brand/fonts");
const img = pathToFileURL(frame).href;
const mark = (size) => `<svg viewBox="0 0 48 48" width="${size}" height="${size}" aria-hidden="true">${["tl", "tr", "br", "bl"].map((k) => `<path d="${MARK.corners[k].d}" fill="${PALETTE.terracota}"${MARK.corners[k].opacity < 1 ? ` opacity="${MARK.corners[k].opacity}"` : ""}/>`).join("")}<circle cx="24" cy="24" r="5.5" fill="${PALETTE.terracota}"/><circle cx="24" cy="24" r="11.5" fill="none" stroke="${PALETTE.terracota}" stroke-width="1.5" opacity=".25"/></svg>`;
const pause = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#211b1c" stroke-width="2" stroke-linecap="round"><rect x="14" y="4" width="4" height="16" rx="1"/><rect x="6" y="4" width="4" height="16" rx="1"/></svg>`;

const css = `
@font-face{font-family:"Auth Jakarta";src:url("${pathToFileURL(resolve(FONTS, "plus-jakarta-sans-latin.woff2")).href}") format("woff2");font-weight:400 800}
@font-face{font-family:"Auth Sora";src:url("${pathToFileURL(resolve(FONTS, "sora-latin.woff2")).href}") format("woff2");font-weight:500 700}
*{box-sizing:border-box}html,body{margin:0}
body{background:#fbf9f5;color:#211b1c;font:500 14px/1.55 "Auth Jakarta",system-ui,sans-serif;-webkit-font-smoothing:antialiased}
.shell{position:relative;overflow:hidden;background:#fbf9f5}
.frame{display:grid;height:100%}
.visual{position:relative;min-width:0;overflow:hidden;display:flex;flex-direction:column;justify-content:space-between;background:#fbf9f5;isolation:isolate}
.scene{position:absolute;inset:0;z-index:-1;overflow:hidden}
.scene img{position:absolute;max-width:none}
.brand{display:flex;align-items:center;gap:10px}
.brand strong{font:600 15px/1 "Auth Sora",system-ui,sans-serif;letter-spacing:-.02em;color:#211b1c}
.copy{max-width:440px}
.copy h2{margin:0;color:#211b1c;font-family:"Auth Sora",system-ui,sans-serif;font-weight:500;line-height:1.08;letter-spacing:-.045em;text-wrap:balance}
.copy em{font-family:Georgia,"Times New Roman",serif;font-weight:400;color:#c33c18}
.copy p{margin:14px 0 0;display:flex;gap:10px;align-items:center;font:600 12px/1 "Auth Jakarta",system-ui;letter-spacing:.08em;text-transform:uppercase;color:#5a4e4f}
.copy p i{font-style:normal;color:#c33c18}
.ctl{position:absolute;top:24px;right:24px;width:44px;height:44px;border-radius:50%;border:1px solid #d9d4d2;background:#fbf9f5;display:grid;place-items:center}
.access{display:flex;align-items:center;justify-content:center;background:#fbf9f5;border-left:1px solid #ece7e3}
.card{width:min(360px,80%)}
.card h1{font:600 32px/1.1 "Auth Sora",system-ui;letter-spacing:-.04em;margin:0 0 8px}
.card .lead{color:#5a4e4f;margin:0 0 28px}
.card label{display:block;font-weight:600;font-size:13px;margin:16px 0 6px}
.card .in{height:48px;border:1px solid #d9d4d2;border-radius:12px;background:#fff}
.card .btn{height:50px;border-radius:12px;background:#c33c18;margin-top:26px;color:#fff;display:grid;place-items:center;font-weight:700}
`;

/** object-position x proposto no desktop (ver o cabeçalho). */
export const desktopPosX = (W, H) => (W <= H ? 0.5 : W >= 821 && W <= 1100 ? 0.7 : 0.5);

function desktop(W, H) {
  const panel = W - Math.max(420, Math.round(0.34 * W));
  const side = Math.max(panel, H);
  const posX = desktopPosX(W, H);
  const left = (panel - side) * posX;
  const top = (H - side) * 0.55;
  const pad = Math.max(24, Math.min(44, 0.035 * W));
  const h2 = Math.max(24, Math.min(34, 0.024 * W));
  return `<!doctype html><meta charset="utf-8"><style>${css}</style>
<div class="shell" style="width:${W}px;height:${H}px"><div class="frame" style="grid-template-columns:${panel}px 1fr">
<section class="visual" style="padding:${pad}px">
  <div class="scene"><img src="${img}" style="width:${side}px;height:${side}px;left:${left}px;top:${top}px"></div>
  <header class="brand">${mark(22)}<strong>Restaurant OS</strong></header>
  <div class="ctl">${pause}</div>
  <div class="copy"><h2 style="font-size:${h2}px">Pessoas no centro. <em>Operação no mesmo ritmo.</em></h2><p>Recebe <i>→</i> Conecta <i>→</i> Cuida</p></div>
</section>
<div class="access"><div class="card"><h1>Entre no seu turno</h1><p class="lead">Use o e-mail e a senha da sua conta.</p><label>E-mail</label><div class="in"></div><label>Senha</label><div class="in"></div><div class="btn">Entrar</div></div></div>
</div></div>`;
}

function mobile(Wm, Hm, zoom = 2) {
  // vídeo do celular = recorte 1440×960 em y 8 (720×480), cover, object-position da regra
  const v = mobileView(Wm, Hm);
  const C = FRAME.mobile.crop;
  const poster = Hm === 140; // faixa baixa: o pôster parado, sem pausar
  const brand = PILL
    ? `<header class="brand" style="align-self:flex-start;background:#fbf9f5;border:1px solid #d9d4d2;border-radius:22px;height:44px;padding:0 14px 0 11px;margin:-4px 0 0 -4px"><span style="display:contents">${mark(22)}</span><strong style="font-size:${Wm <= 640 ? 13 : 15}px">Restaurant OS</strong></header>`
    : `<header class="brand" aria-label="Restaurant OS" style="align-self:flex-start;width:44px;height:44px;border-radius:50%;border:1px solid #d9d4d2;background:#fbf9f5;display:grid;place-items:center">${mark(24)}</header>`;
  return `<!doctype html><meta charset="utf-8"><style>${css}</style>
<div style="zoom:${zoom}"><div class="shell" style="width:${Wm}px;height:${Hm}px">
<section class="visual" style="height:${Hm}px;padding:24px">
  <div class="scene"><img src="${img}" style="width:${1440 * v.s}px;height:${1440 * v.s}px;left:${v.offX - C.x * v.s}px;top:${v.offY - C.y * v.s}px"></div>
  ${brand}
  ${poster ? "" : `<div class="ctl">${pause}</div>`}
</section></div></div>`;
}
// --pill: a marca do celular com o texto, numa pílula de papel (alternativa medida)
const PILL = args.includes("--pill");

async function shot(html, out, width, height) {
  const file = out.replace(/\.png$/, ".html");
  await writeFile(file, html);
  const r = spawnSync(process.execPath, [resolve(ROOT, "review/render.mjs"), file, out, String(width), String(height)], { encoding: "utf8" });
  process.stdout.write(r.stdout || "");
  process.stderr.write(r.stderr || "");
}

const sfx = tag ? `-${tag}` : "";
const outDir = resolve(ROOT, opt("--outdir", "review"));
const DESK = [[1920, 1080], [1440, 900], [1366, 650], [1280, 560], [1024, 768], [834, 1194], [1024, 1366]];
const MOB = [[360, 200], [390, 200], [430, 200], [640, 200], [744, 240], [820, 240], [375, 140]];
const jobs = [
  ...DESK.map(([W, H]) => [`d${W}x${H}`, "desktop", () => shot(desktop(W, H), resolve(outDir, `login-${W}x${H}${sfx}.png`), W, H)]),
  ...MOB.map(([W, H]) => [`m${W}x${H}`, "mobile", () => shot(mobile(W, H), resolve(outDir, `login-mobile-${W}x${H}${sfx}.png`), 2 * W, 2 * H)]),
];
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [k, kind, run] of jobs) if ((!only || only.split(",").includes(k)) && (set === "all" || set === kind)) await run();
}
