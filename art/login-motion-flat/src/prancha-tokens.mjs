// Prancha de tokens (src/style.js): paleta + poster e composicao-esboco montados SO com os
// tokens, para julgar se as cores convivem antes de desenhar a serio. Uso: node src/prancha-tokens.mjs
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const ROOT = "C:/Users/Luiz/Documents/GitHub/MaWall/art/login-motion-flat";
const S = await import(pathToFileURL(`${ROOT}/../../restaurant-os/apps/web/src/auth/brand-motion/style.js`).href);
const { PALETTE: P, STROKE, MARK, RING, LAYOUT, STATIONS, ink, CALM_ZONES, GRID } = S;
const CHROME = "C:/Program Files/Google/Chrome/Application/chrome.exe";
const OUT = process.argv[2] ?? `${ROOT}/prancha`;

const C = P.carvao;
const st = (w = STROKE.contorno, c = C) => `stroke="${c}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;
const win = `stroke="${ink("janela")}" stroke-width="${STROKE.janela}"`;

function markSvg(cx, cy, scale, color = MARK.color) {
  const o = (v) => v;
  const t = `translate(${cx - 24 * scale} ${cy - 24 * scale}) scale(${scale})`;
  const c = MARK.corners;
  return `<g transform="${t}" fill="${color}">
    <path d="${c.tl.d}" opacity="${o(c.tl.opacity)}"/><path d="${c.tr.d}" opacity="${c.tr.opacity}"/>
    <path d="${c.br.d}" opacity="${c.br.opacity}"/><path d="${c.bl.d}" opacity="${c.bl.opacity}"/>
    <circle cx="24" cy="24" r="${MARK.dot.r}"/>
    <circle cx="24" cy="24" r="${MARK.ring.r}" fill="none" stroke="${color}" stroke-width="${MARK.ring.strokeWidth}" opacity="${MARK.ring.opacity}"/>
  </g>`;
}

function arc(cx, cy, r0, r1, a0, a1) {
  const rad = (a) => (a * Math.PI) / 180;
  const p = (r, a) => [cx + r * Math.cos(rad(a)), cy + r * Math.sin(rad(a))];
  const large = a1 - a0 > 180 ? 1 : 0;
  const [x0, y0] = p(r1, a0), [x1, y1] = p(r1, a1), [x2, y2] = p(r0, a1), [x3, y3] = p(r0, a0);
  return `M${x0} ${y0} A${r1} ${r1} 0 ${large} 1 ${x1} ${y1} L${x2} ${y2} A${r0} ${r0} 0 ${large} 0 ${x3} ${y3} Z`;
}

function donut(cx, cy, litUpTo = 3) {
  const segs = RING.segments.map((s, i) =>
    `<path d="${arc(cx, cy, RING.rInner, RING.rOuter, s.from, s.to)}" fill="${i < litUpTo ? s.aceso : s.base}" ${st()}/>`).join("");
  // ficha do pedido no meio do segmento seguinte
  const nx = RING.segments[litUpTo] ?? RING.segments[0];
  const a = ((nx.from + 8) * Math.PI) / 180, rm = (RING.rInner + RING.rOuter) / 2;
  return `${segs}
    <circle cx="${cx}" cy="${cy}" r="${MARK.dot.r * MARK.scale}" fill="${P.terracota}"/>
    <circle cx="${cx + rm * Math.cos(a)}" cy="${cy + rm * Math.sin(a)}" r="${RING.pedidoR}" fill="${P.terracota500}" ${st()}/>
    <circle cx="${cx + rm * Math.cos(a)}" cy="${cy + rm * Math.sin(a)}" r="3.2" fill="${P.branco}"/>`;
}

// janela-estação: retângulo reto com UM canto arredondado (o externo) + colchete L terracota
function stationWindow({ x, y, w, h }, corner, fill, inner = "") {
  const r = 18;
  let d;
  if (corner === "tl") d = `M${x} ${y + r} A${r} ${r} 0 0 1 ${x + r} ${y} H${x + w} V${y + h} H${x} Z`;
  if (corner === "tr") d = `M${x} ${y} H${x + w - r} A${r} ${r} 0 0 1 ${x + w} ${y + r} V${y + h} H${x} Z`;
  if (corner === "br") d = `M${x} ${y} H${x + w} V${y + h - r} A${r} ${r} 0 0 1 ${x + w - r} ${y + h} H${x} Z`;
  if (corner === "bl") d = `M${x} ${y} H${x + w} V${y + h} H${x + r} A${r} ${r} 0 0 1 ${x} ${y + h - r} Z`;
  const k = STROKE.colchete, arm = 72;
  const L = {
    tl: `M${x + k / 2} ${y + arm} V${y + r} A${r - k / 2} ${r - k / 2} 0 0 1 ${x + r} ${y + k / 2} H${x + arm}`,
    tr: `M${x + w - arm} ${y + k / 2} H${x + w - r} A${r - k / 2} ${r - k / 2} 0 0 1 ${x + w - k / 2} ${y + r} V${y + arm}`,
    br: `M${x + w - k / 2} ${y + h - arm} V${y + h - r} A${r - k / 2} ${r - k / 2} 0 0 1 ${x + w - r} ${y + h - k / 2} H${x + w - arm}`,
    bl: `M${x + arm} ${y + h - k / 2} H${x + r} A${r - k / 2} ${r - k / 2} 0 0 1 ${x + k / 2} ${y + h - r} V${y + h - arm}`,
  }[corner];
  const op = { tl: 1, tr: 0.72, br: 1, bl: 0.72 }[corner];
  return `<g><clipPath id="cl${corner}"><path d="${d}"/></clipPath>
    <path d="${d}" fill="${fill}"/>
    <g clip-path="url(#cl${corner})">${inner}</g>
    <path d="${d}" fill="none" ${win}/>
    <path d="${L}" fill="none" stroke="${P.terracota}" stroke-opacity="${op}" stroke-width="${k}" stroke-linecap="butt"/></g>`;
}

// bonequinho de pé (H = diâmetro da cabeça), olhando para a direita
function person({ x, base, H, skin, hair, top, bottom, shoe = C, apron, tray, arm = "down", hat }) {
  const h = H, head = base - 8 * h + h / 2;
  const sh = base - 8 * h + 1.25 * h; // ombro
  const hip = sh + 2.6 * h;
  const legs = `<path d="M${x - 0.65 * h} ${hip} L${x + 0.65 * h} ${hip} L${x + 0.55 * h} ${base - 0.25 * h} L${x - 0.55 * h} ${base - 0.25 * h} Z" fill="${bottom}" ${st()}/>
    <path d="M${x} ${hip + 0.5 * h} V${base - 0.25 * h}" ${st(STROKE.detalhe)}/>`;
  const feet = `<rect x="${x - 0.6 * h}" y="${base - 0.27 * h}" width="${0.62 * h}" height="${0.27 * h}" rx="${0.12 * h}" fill="${shoe}" ${st()}/>
    <rect x="${x + 0.02 * h}" y="${base - 0.27 * h}" width="${0.7 * h}" height="${0.27 * h}" rx="${0.12 * h}" fill="${shoe}" ${st()}/>`;
  const torso = `<path d="M${x - 0.75 * h} ${sh + 0.1 * h} Q${x} ${sh - 0.15 * h} ${x + 0.75 * h} ${sh + 0.1 * h} L${x + 0.68 * h} ${hip} L${x - 0.68 * h} ${hip} Z" fill="${top}" ${st()}/>`;
  const ap = apron ? `<path d="M${x - 0.5 * h} ${sh + 1.1 * h} H${x + 0.6 * h} L${x + 0.75 * h} ${hip + 1.6 * h} H${x - 0.65 * h} Z" fill="${apron}" ${st()}/>` : "";
  const aw = 0.42 * h;
  let armPath;
  if (arm === "tray") {
    armPath = `<path d="M${x + 0.45 * h} ${sh + 0.35 * h} Q${x + 1.2 * h} ${sh + 1.6 * h} ${x + 1.7 * h} ${sh + 0.6 * h} L${x + 1.75 * h} ${sh - 0.2 * h}" fill="none" stroke="${C}" stroke-width="${aw + STROKE.contorno * 2}" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M${x + 0.45 * h} ${sh + 0.35 * h} Q${x + 1.2 * h} ${sh + 1.6 * h} ${x + 1.7 * h} ${sh + 0.6 * h} L${x + 1.75 * h} ${sh - 0.2 * h}" fill="none" stroke="${top}" stroke-width="${aw}" stroke-linecap="round" stroke-linejoin="round"/>
      <ellipse cx="${x + 1.8 * h}" cy="${sh - 0.3 * h}" rx="${0.32 * h}" ry="${0.26 * h}" fill="${skin}" ${st()}/>
      <rect x="${x + 0.9 * h}" y="${sh - 0.62 * h}" width="${1.9 * h}" height="${0.2 * h}" rx="${0.1 * h}" fill="${P.branco}" ${st()}/>
      <path d="M${x + 1.35 * h} ${sh - 0.62 * h} l${0.08 * h} ${-0.75 * h} h${0.42 * h} l${0.08 * h} ${0.75 * h} Z" fill="${P.mostarda200}" ${st()}/>
      <path d="M${x + 2.05 * h} ${sh - 0.62 * h} q${0.2 * h} ${-0.5 * h} ${0.5 * h} 0 Z" fill="${P.terracota200}" ${st()}/>`;
  } else {
    armPath = `<path d="M${x + 0.1 * h} ${sh + 0.3 * h} Q${x + 0.35 * h} ${sh + 1.7 * h} ${x + 0.25 * h} ${sh + 2.7 * h}" fill="none" stroke="${C}" stroke-width="${aw + STROKE.contorno * 2}" stroke-linecap="round"/>
      <path d="M${x + 0.1 * h} ${sh + 0.3 * h} Q${x + 0.35 * h} ${sh + 1.7 * h} ${x + 0.25 * h} ${sh + 2.7 * h}" fill="none" stroke="${top}" stroke-width="${aw}" stroke-linecap="round"/>
      <ellipse cx="${x + 0.27 * h}" cy="${sh + 2.95 * h}" rx="${0.26 * h}" ry="${0.3 * h}" fill="${skin}" ${st()}/>`;
  }
  const headG = `<circle cx="${x + 0.05 * h}" cy="${head}" r="${h / 2}" fill="${skin}" ${st()}/>
    <path d="M${x - 0.48 * h} ${head + 0.1 * h} A${h / 2} ${h / 2} 0 0 1 ${x + 0.5 * h} ${head - 0.12 * h} Q${x + 0.05 * h} ${head - 0.25 * h} ${x - 0.1 * h} ${head + 0.45 * h} Q${x - 0.4 * h} ${head + 0.4 * h} ${x - 0.48 * h} ${head + 0.1 * h} Z" fill="${hair}" ${st()}/>
    <circle cx="${x - 0.55 * h}" cy="${head - 0.25 * h}" r="${0.24 * h}" fill="${hair}" ${st()}/>`;
  const hatG = hat ? `<path d="M${x - 0.45 * h} ${head - 0.2 * h} Q${x - 0.6 * h} ${head - 1.25 * h} ${x + 0.05 * h} ${head - 1.05 * h} Q${x + 0.7 * h} ${head - 1.25 * h} ${x + 0.55 * h} ${head - 0.2 * h} Z" fill="${P.branco}" ${st()}/>` : "";
  return `<g>${legs}${feet}${torso}${ap}${armPath}${headG}${hatG}</g>`;
}

const cx = LAYOUT.centro.x, cy = LAYOUT.centro.y;
const W = LAYOUT.janelas;

// conteúdo das janelas (esboço)
const salaoInner = (() => {
  const { x, y, w, h } = W.salao; const g = y + h * 0.84;
  return `<rect x="${x}" y="${g}" width="${w}" height="${h}" fill="${P.terracota200}" ${win}/>
    <path d="M${x + 150} ${y} V${y + 58}" ${st(STROKE.detalhe)}/>
    <path d="M${x + 126} ${y + 80} Q${x + 150} ${y + 44} ${x + 174} ${y + 80} Z" fill="${P.mostarda}" ${st()}/>
    <rect x="${x + 112}" y="${g - 64}" width="${92}" height="${10}" rx="3" fill="${P.branco}" ${st()}/>
    <path d="M${x + 158} ${g - 54} V${g}" ${st()}/><path d="M${x + 138} ${g} H${x + 178}" ${st()}/>
    <circle cx="${x + 130}" cy="${g - 70}" r="7" fill="${P.branco}" ${st()}/>
    ${person({ x: x + 70, base: g + 2, H: 22, skin: P.terracota900, hair: P.carvao, top: P.branco, bottom: P.carvao, apron: P.carvao, arm: "tray" })}
    ${person({ x: x + 238, base: g + 2, H: 22, skin: P.mostarda, hair: P.terracota900, top: P.salvia, bottom: P.mostarda200 })}`;
})();
const cozinhaInner = (() => {
  const { x, y, w, h } = W.cozinha; const g = y + h * 0.84;
  const cards = [0, 1, 2].map((i) => `<rect x="${x + 154 + i * 50}" y="${y + 62}" width="40" height="60" fill="${i === 1 ? P.terracota500 : P.branco}" ${st(STROKE.detalhe)}/>
     <path d="M${x + 161 + i * 50} ${y + 78} h24 M${x + 161 + i * 50} ${y + 90} h18" stroke="${i === 1 ? P.branco : C}" stroke-opacity="${i === 1 ? 1 : 0.3}" stroke-width="3" stroke-linecap="round"/>`).join("");
  return `<rect x="${x}" y="${g}" width="${w}" height="${h}" fill="${P.mostarda200}" ${win}/>
    <rect x="${x + 140}" y="${y + 44}" width="168" height="96" rx="8" fill="${P.carvao}" ${st()}/>${cards}
    <path d="M${x + 224} ${y + 140} V${y + 156} M${x + 204} ${y + 158} H${x + 244}" ${st()}/>
    <rect x="${x + 166}" y="${g - 40}" width="120" height="40" fill="${P.marfim}" ${st()}/>
    <path d="M${x + 196} ${g - 52} h44 v10 h-44 Z" fill="${P.carvao}" ${st()}/>
    <path d="M${x + 206} ${g - 60} q6 -10 0 -18 M${x + 222} ${g - 60} q6 -10 0 -18" fill="none" ${st(STROKE.detalhe)}/>
    ${person({ x: x + 76, base: g + 2, H: 22, skin: P.terracota200, hair: P.carvao, top: P.branco, bottom: P.carvao, apron: P.terracota, hat: true })}`;
})();
const entregaInner = (() => {
  const { x, y, w, h } = W.entrega;
  const blocks = [];
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) blocks.push(`<rect x="${x + 18 + i * 88}" y="${y + 18 + j * 96}" width="70" height="78" fill="${(i + j) % 3 === 0 ? P.salvia : P.salvia200}" ${win}/>`);
  return `${blocks.join("")}
    <path d="M${x + 60} ${y + 260} H${x + 150} V${y + 110} H${x + 280}" fill="none" stroke="${P.terracota}" stroke-width="5" stroke-dasharray="10 9" stroke-linecap="round"/>
    <path d="M${x + 280} ${y + 112} c-18 -22 -18 -38 0 -44 c18 6 18 22 0 44 Z" fill="${P.terracota500}" ${st()}/>
    <circle cx="${x + 280}" cy="${y + 82}" r="6" fill="${P.branco}" ${st(STROKE.detalhe)}/>`;
})();
const caixaInner = (() => {
  const { x, y, w, h } = W.caixa; const g = y + h * 0.84;
  return `<rect x="${x}" y="${g}" width="${w}" height="${h}" fill="${P.pedra}" ${win}/>
    <rect x="${x + 70}" y="${y + 44}" width="70" height="120" rx="8" fill="${P.carvao}" ${st()}/>
    <rect x="${x + 80}" y="${y + 56}" width="50" height="40" rx="3" fill="${P.salvia200}" ${st(STROKE.detalhe)}/>
    ${[0, 1, 2].map((r) => [0, 1, 2].map((c) => `<circle cx="${x + 88 + c * 17}" cy="${y + 112 + r * 15}" r="4" fill="${P.marfim}"/>`).join("")).join("")}
    <path d="M${x + 170} ${y + 40} h56 v86 l-7 7 -7 -7 -7 7 -7 -7 -7 7 -7 -7 -7 7 -7 -7 Z" fill="${P.branco}" ${st()}/>
    <path d="M${x + 180} ${y + 60} h34 M${x + 180} ${y + 76} h26 M${x + 180} ${y + 92} h34" stroke="${C}" stroke-opacity=".3" stroke-width="3" stroke-linecap="round"/>
    <circle cx="${x + 198}" cy="${y + 112}" r="10" fill="${P.salvia800}" ${st()}/><path d="M${x + 193} ${y + 112} l4 4 7 -8" fill="none" stroke="${P.branco}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`;
})();

// conectores ortogonais com nós (rosca → janelas)
const node = (x, y, f = P.branco) => `<circle cx="${x}" cy="${y}" r="6.5" fill="${f}" stroke="${ink("janela")}" stroke-width="${STROKE.conector}"/>`;
const endDot = (x, y) => `<circle cx="${x}" cy="${y}" r="6.5" fill="${P.mostarda}" stroke="${ink("janela")}" stroke-width="${STROKE.conector}"/>`;
const conn = (pts) => `<path d="M${pts.map((p) => p.join(" ")).join(" L")}" fill="none" stroke="${ink("conector")}" stroke-width="${STROKE.conector}"/>`;
const connectors = `
  ${conn([[cx - 88, cy - 88], [cx - 130, cy - 130], [W.salao.x + W.salao.w, cy - 130]])}${node(cx - 130, cy - 130)}
  ${conn([[cx + 88, cy - 88], [cx + 140, cy - 140], [cx + 140, W.cozinha.y + W.cozinha.h]])}${node(cx + 140, cy - 140)}
  ${conn([[cx + 88, cy + 88], [cx + 146, cy + 146], [W.entrega.x, cy + 146]])}${node(cx + 146, cy + 146)}
  ${conn([[cx - 88, cy + 88], [cx - 130, cy + 130], [cx - 130, W.caixa.y]])}${node(cx - 130, cy + 130)}
  ${conn([[W.cozinha.x + W.cozinha.w, W.cozinha.y + 60], [1262, W.cozinha.y + 60]])}${endDot(1262, W.cozinha.y + 60)}
  ${conn([[W.salao.x + 40, W.salao.y], [W.salao.x + 40, 300 - 34]])}${endDot(W.salao.x + 40, 300 - 34)}
  ${conn([[W.entrega.x + 300, W.entrega.y + W.entrega.h], [W.entrega.x + 300, 1130]])}${endDot(W.entrega.x + 300, 1130)}`;

const bar = (x, y, w, h, f) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${f}" ${win}/>`;
const hatch = (x, y, w, h) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${P.papel}" ${win}/>` +
  Array.from({ length: Math.floor(w / 5) }, (_, i) => `<path d="M${x + 3 + i * 5} ${y + 2} V${y + h - 2}" stroke="${C}" stroke-width="1.5"/>`).join("");
const bars = [
  bar(700, 218, 108, 27, P.salvia), bar(808, 218, 27, 27, P.salvia800), bar(1062, 600, 27, 90, P.carvao), hatch(1062, 690, 27, 27),
  bar(1246, 640, 36, 36, P.mostarda), bar(286, 600, 36, 36, P.terracota200), bar(330, 566, 120, 27, P.mostarda200), hatch(450, 566, 54, 27),
  bar(700, 1092, 144, 27, P.terracota200), bar(844, 1092, 27, 27, P.terracota), bar(1290, 980, 36, 36, P.branco), bar(1150, 220, 54, 27, P.mostarda),
].join("");

// figurantes no chão à direita, olhando as janelas
const ground = `<path d="M1000 1170 H1340" stroke="${ink("janela")}" stroke-width="${STROKE.janela}"/>`;
const onlookers = person({ x: 1190, base: 1170, H: 13, skin: P.terracota200, hair: P.carvao, top: P.salvia800, bottom: P.carvao }) +
  person({ x: 1250, base: 1170, H: 13, skin: P.mostarda, hair: P.terracota900, top: P.terracota, bottom: P.salvia200 });

const zones = Object.values(CALM_ZONES).map((z) => `<rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" fill="none" stroke="#c33c18" stroke-opacity=".35" stroke-dasharray="8 8" stroke-width="2"/>`).join("");

const montado = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 1440" width="1440" height="1440">
  <rect width="1440" height="1440" fill="${P.papel}"/>
  ${bars}${connectors}
  ${stationWindow(W.salao, "tl", STATIONS.salao.fundo, salaoInner)}
  ${stationWindow(W.cozinha, "tr", STATIONS.cozinha.fundo, cozinhaInner)}
  ${stationWindow(W.entrega, "br", STATIONS.entrega.fundo, entregaInner)}
  ${stationWindow(W.caixa, "bl", STATIONS.caixa.fundo, caixaInner)}
  ${donut(cx, cy, 3)}
  ${ground}${onlookers}
  ${process.env.ZONES ? zones : ""}
</svg>`;

const poster = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 1440" width="1440" height="1440">
  <rect width="1440" height="1440" fill="${P.papel}"/>${markSvg(cx, cy, MARK.scale)}
  ${process.env.ZONES ? zones : ""}</svg>`;

const sw = Object.entries(P).map(([k, v], i) => {
  const x = (i % 6) * 236 + 24, y = Math.floor(i / 6) * 150 + 24;
  const dark = ["carvao", "terracota900", "terracota", "salvia800"].includes(k);
  return `<rect x="${x}" y="${y}" width="212" height="126" fill="${v}" ${win}/>
    <text x="${x + 14}" y="${y + 96}" font-family="Segoe UI, sans-serif" font-size="17" fill="${dark ? "#fff" : C}">${k}</text>
    <text x="${x + 14}" y="${y + 116}" font-family="Consolas, monospace" font-size="14" fill="${dark ? "#fff" : C}" opacity=".8">${v}</text>`;
}).join("");
const paleta = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1440 640" width="1440" height="640">
  <rect width="1440" height="640" fill="${P.papel}"/>${sw}</svg>`;

for (const [name, svg, h] of [["00-paleta", paleta, 640], ["00-poster-esboco", poster, 1440], ["00-montado-esboco", montado, 1440]]) {
  const html = `${OUT}/${name}.html`;
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:${P.papel}}svg{display:block}</style>${svg}`);
  execFileSync(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--window-size=1440,${h}`, `--screenshot=${OUT}/${name}.png`, pathToFileURL(html).href], { stdio: "ignore" });
  console.log("ok", name);
}
