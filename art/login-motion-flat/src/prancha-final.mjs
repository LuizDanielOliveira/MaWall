// Prancha do storyboard final (03): poster, grade de ladrilhos, montado (meio e climax),
// morfose L -> colchete, vista no login 1440x900 (m=48 x m=54) e recortes do mobile.
// Esboco de COMPOSICAO: as cenas sao marcadores simples, nao a arte final.
// Uso: node src/prancha-final.mjs
import { writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const ROOT = "C:/Users/Luiz/Documents/GitHub/MaWall/art/login-motion-flat";
const { findBrowserExecutable } = await import(pathToFileURL("C:/Users/Luiz/Documents/GitHub/MaWall/restaurant-os/scripts/lib/headless-browser.mjs").href);
const S = await import(pathToFileURL(`${ROOT}/../../restaurant-os/apps/web/src/auth/brand-motion/style.js`).href);
const F = await import(pathToFileURL(`${ROOT}/../../restaurant-os/apps/web/src/auth/brand-motion/layout-final.mjs`).href);
const { PALETTE: P, STROKE, MARK, ink, CALM_ZONES } = S;
const { CENTER, DONUT, buildLayout, WINDOW_FILL, cantoPath, cornerOuterInMark, polar, tampas } = F;
const CHROME = findBrowserExecutable();
const OUT = `${ROOT}/prancha`;
mkdirSync(OUT, { recursive: true });

const C = P.carvao;
const cx = CENTER.x, cy = CENTER.y;
const st = (w = STROKE.contorno, c = C) => `stroke="${c}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;
const winS = `stroke="${ink("janela")}" stroke-width="${STROKE.janela}"`;
const OP = { tl: 1, tr: 0.72, br: 1, bl: 0.72 };

function arcPath(r0, r1, a0, a1, c = CENTER) {
  const p = (r, a) => polar(r, a, c);
  const large = a1 - a0 > 180 ? 1 : 0;
  const A = p(r1, a0), B = p(r1, a1), Cc = p(r0, a1), D = p(r0, a0);
  return `M${A.x} ${A.y} A${r1} ${r1} 0 ${large} 1 ${B.x} ${B.y} L${Cc.x} ${Cc.y} A${r0} ${r0} 0 ${large} 0 ${D.x} ${D.y} Z`;
}

// ---------- marca ----------
function mark({ ring = true } = {}) {
  const c = MARK.corners;
  return ["tl", "tr", "br", "bl"].map((k) => {
    const o = cornerOuterInMark(k);
    return `<path d="${cantoPath(k, 8, o.x, o.y)}" fill="${P.terracota}" opacity="${c[k].opacity}"/>`;
  }).join("") +
    `<circle cx="${cx}" cy="${cy}" r="${MARK.dot.r * MARK.scale}" fill="${P.terracota}"/>` +
    (ring ? `<circle cx="${cx}" cy="${cy}" r="${MARK.ring.r * MARK.scale}" fill="none" stroke="${P.terracota}" stroke-width="12" opacity="${MARK.ring.opacity}"/>` : "");
}

function tampasSvg(m, chevLit = false) {
  const t = tampas(m);
  const r = (b, f) => `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${f}" ${winS}/>`;
  let s = "";
  for (const v of Object.values(t)) { s += r(v.bar, v.barFill); if (v.cap) s += r(v.cap, v.capFill); }
  const b = t.topo.bar; // chevrons vazados
  const ch = (x) => `<path d="M${x} ${b.y + 5} L${x + 11} ${b.y + 12} L${x} ${b.y + 19} L${x + 4} ${b.y + 12} Z" fill="${chevLit ? P.mostarda : P.branco}" stroke="${C}" stroke-width="${STROKE.detalhe}" stroke-linejoin="round"/>`;
  s += ch(b.x + 26) + ch(b.x + 40);
  return s;
}

// ---------- janela com canto-memoria ----------
function winPath(w, corner, r = 48) {
  const { x, y } = w, X = x + w.w, Y = y + w.h;
  if (corner === "tl") return `M${x} ${y + r} A${r} ${r} 0 0 1 ${x + r} ${y} H${X} V${Y} H${x} Z`;
  if (corner === "tr") return `M${x} ${y} H${X - r} A${r} ${r} 0 0 1 ${X} ${y + r} V${Y} H${x} Z`;
  if (corner === "br") return `M${x} ${y} H${X} V${Y - r} A${r} ${r} 0 0 1 ${X - r} ${Y} H${x} Z`;
  if (corner === "bl") return `M${x} ${y} H${X} V${Y} H${x + r} A${r} ${r} 0 0 1 ${x} ${Y - r} Z`;
  return `M${x} ${y} H${X} V${Y} H${x} Z`;
}
const CORNER_OF = { S1: "tl", C2: "tr", E1: "br", K1: "bl" };

function person(x, base, H, { skin, hair, top, bottom, apron, hat, armUp }) {
  const h = H, head = base - 8 * h + h / 2, sh = base - 8 * h + 1.25 * h, hip = sh + 2.6 * h;
  const arm = armUp
    ? `<path d="M${x + 0.4 * h} ${sh + 0.3 * h} Q${x + 1.2 * h} ${sh - 0.4 * h} ${x + 1.0 * h} ${sh - 1.6 * h}" fill="none" stroke="${C}" stroke-width="${0.42 * h + 4.5}" stroke-linecap="round"/><path d="M${x + 0.4 * h} ${sh + 0.3 * h} Q${x + 1.2 * h} ${sh - 0.4 * h} ${x + 1.0 * h} ${sh - 1.6 * h}" fill="none" stroke="${top}" stroke-width="${0.42 * h}" stroke-linecap="round"/><ellipse cx="${x + 1.0 * h}" cy="${sh - 1.9 * h}" rx="${0.26 * h}" ry="${0.3 * h}" fill="${skin}" ${st()}/>`
    : `<path d="M${x + 0.1 * h} ${sh + 0.3 * h} Q${x + 0.35 * h} ${sh + 1.7 * h} ${x + 0.25 * h} ${sh + 2.7 * h}" fill="none" stroke="${C}" stroke-width="${0.42 * h + 4.5}" stroke-linecap="round"/><path d="M${x + 0.1 * h} ${sh + 0.3 * h} Q${x + 0.35 * h} ${sh + 1.7 * h} ${x + 0.25 * h} ${sh + 2.7 * h}" fill="none" stroke="${top}" stroke-width="${0.42 * h}" stroke-linecap="round"/><ellipse cx="${x + 0.27 * h}" cy="${sh + 2.95 * h}" rx="${0.26 * h}" ry="${0.3 * h}" fill="${skin}" ${st()}/>`;
  return `<g><path d="M${x - 0.65 * h} ${hip} L${x + 0.65 * h} ${hip} L${x + 0.55 * h} ${base - 0.25 * h} L${x - 0.55 * h} ${base - 0.25 * h} Z" fill="${bottom}" ${st()}/>
    <path d="M${x} ${hip + 0.5 * h} V${base - 0.25 * h}" ${st(STROKE.detalhe)}/>
    <rect x="${x - 0.6 * h}" y="${base - 0.27 * h}" width="${1.32 * h}" height="${0.27 * h}" rx="${0.12 * h}" fill="${C}"/>
    <path d="M${x - 0.75 * h} ${sh + 0.1 * h} Q${x} ${sh - 0.15 * h} ${x + 0.75 * h} ${sh + 0.1 * h} L${x + 0.68 * h} ${hip} L${x - 0.68 * h} ${hip} Z" fill="${top}" ${st()}/>
    ${apron ? `<path d="M${x - 0.5 * h} ${sh + 1.1 * h} H${x + 0.6 * h} L${x + 0.75 * h} ${hip + 1.6 * h} H${x - 0.65 * h} Z" fill="${apron}" ${st()}/>` : ""}
    ${arm}
    <circle cx="${x + 0.05 * h}" cy="${head}" r="${h / 2}" fill="${skin}" ${st()}/>
    <path d="M${x - 0.48 * h} ${head + 0.1 * h} A${h / 2} ${h / 2} 0 0 1 ${x + 0.5 * h} ${head - 0.12 * h} Q${x + 0.05 * h} ${head - 0.25 * h} ${x - 0.1 * h} ${head + 0.45 * h} Q${x - 0.4 * h} ${head + 0.4 * h} ${x - 0.48 * h} ${head + 0.1 * h} Z" fill="${hair}" ${st()}/>
    ${hat ? `<path d="M${x - 0.45 * h} ${head - 0.2 * h} Q${x - 0.6 * h} ${head - 1.25 * h} ${x + 0.05 * h} ${head - 1.05 * h} Q${x + 0.7 * h} ${head - 1.25 * h} ${x + 0.55 * h} ${head - 0.2 * h} Z" fill="${P.branco}" ${st()}/>` : `<circle cx="${x - 0.55 * h}" cy="${head - 0.25 * h}" r="${0.24 * h}" fill="${hair}" ${st()}/>`}</g>`;
}

// ---------- conteudo-marcador de cada janela (estado no repouso) ----------
function content(id, w, state) {
  const { x, y } = w, X = x + w.w, Y = y + w.h, g = Y - w.h * 0.16;
  const f = WINDOW_FILL[id];
  const floor = f.chao ? `<rect x="${x}" y="${g}" width="${w.w}" height="${w.h * 0.16}" fill="${f.chao}" ${winS}/>` : "";
  const bars = (bx, by, n, len, c = C, op = 0.3, gap = 9) => Array.from({ length: n }, (_, i) => `<path d="M${bx} ${by + i * gap} h${i === n - 1 ? len * 0.6 : len}" stroke="${c}" stroke-opacity="${op}" stroke-width="3" stroke-linecap="round"/>`).join("");
  const H = 20;
  switch (id) {
    case "S1": return floor +
      `<path d="M${x + 118} ${y} V${y + 44}" ${st(STROKE.detalhe)}/><path d="M${x + 100} ${y + 62} Q${x + 118} ${y + 34} ${x + 136} ${y + 62} Z" fill="${P.mostarda}" ${st()}/>
       <rect x="${x + 92}" y="${g - 52}" width="64" height="8" rx="3" fill="${P.branco}" ${st()}/><path d="M${x + 124} ${g - 44} V${g}" ${st()}/><path d="M${x + 110} ${g} H${x + 138}" ${st()}/>
       <circle cx="${x + 108}" cy="${g - 58}" r="5" fill="${P.branco}" ${st()}/>` +
      person(x + 52, g + 2, H, { skin: P.terracota900, hair: C, top: P.branco, bottom: C, apron: C }) +
      person(x + 162, g + 2, H, { skin: P.mostarda, hair: P.terracota900, top: P.salvia, bottom: P.mostarda200, armUp: state?.armUp });
    case "S2": {
      const t = [[x + 52, y + 44, "r"], [x + 140, y + 44, "s"], [x + 52, y + 104, "s"], [x + 140, y + 104, "r"]];
      return t.map(([tx, ty, k], i) => {
        const chairs = [[-24, 0], [24, 0]].map(([dx, dy]) => `<rect x="${tx + dx - 6}" y="${ty + dy - 8}" width="12" height="16" rx="3" fill="${P.terracota200}" ${st(STROKE.detalhe)}/>`).join("");
        const top = k === "r" ? `<circle cx="${tx}" cy="${ty}" r="15" fill="${P.branco}" ${st()}/>` : `<rect x="${tx - 15}" y="${ty - 15}" width="30" height="30" fill="${P.branco}" ${st()}/>`;
        const dot = `<circle cx="${tx}" cy="${ty}" r="5" fill="${i === 1 ? (state?.mesa ?? P.pedra) : P.pedra}" ${st(STROKE.detalhe)}/>`;
        return chairs + top + dot;
      }).join("");
    }
    case "S3": return `<rect x="${x + 22}" y="${y + 16}" width="52" height="66" rx="8" fill="${C}"/><rect x="${x + 27}" y="${y + 21}" width="42" height="56" rx="3" fill="${P.salvia200}"/>` +
      (state?.cardS3 ? `<rect x="${x + 31}" y="${y + 28}" width="34" height="20" rx="2" fill="${state.cardS3}" ${st(STROKE.detalhe)}/>` : "") + bars(x + 33, y + 56, 2, 28);
    case "C1": return `<rect x="${x + 22}" y="${y + 18}" width="148" height="96" rx="8" fill="${C}"/>` +
      [0, 1, 2].map((i) => `<rect x="${x + 32 + i * 46}" y="${y + 28}" width="38" height="66" fill="${i === 0 && state?.cardC1 ? state.cardC1 : i === 2 ? P.carvao : P.branco}" ${i === 2 ? `stroke="${P.branco}" stroke-opacity=".35" stroke-width="1.5" stroke-dasharray="4 4"` : st(STROKE.detalhe)}/>${i < 2 ? bars(x + 38 + i * 46, y + 40, 3, 24, i === 0 && state?.cardC1 ? P.branco : C, i === 0 && state?.cardC1 ? 0.9 : 0.3) : ""}`).join("") +
      `<path d="M${x + 96} ${y + 114} V${y + 128} M${x + 76} ${y + 130} H${x + 116}" ${st()}/>`;
    case "C2": return floor +
      `<rect x="${x + 56}" y="${y}" width="84" height="26" fill="${P.marfim}" ${st()}/><rect x="${x + 70}" y="${g - 46}" width="116" height="46" fill="${P.marfim}" ${st()}/>
       <rect x="${x + 96}" y="${g - 56}" width="40" height="10" fill="${C}"/><path d="M${x + 106} ${g - 64} q6 -10 0 -18 M${x + 122} ${g - 64} q6 -10 0 -18" fill="none" ${st(STROKE.detalhe)}/>
       <path d="M${x + 146} ${g - 52} h14 l4 -6 h8" fill="none" ${st()}/>` +
      person(x + 44, g + 2, H, { skin: P.terracota200, hair: C, top: P.branco, bottom: C, apron: P.terracota, hat: true });
    case "C3": return `<circle cx="${x + 48}" cy="${y + 50}" r="26" fill="${P.branco}" ${st()}/><path d="M${x + 48} ${y + 50} V${y + 32} M${x + 48} ${y + 50} l12 6" ${st()}/><rect x="${x + 42}" y="${y + 18}" width="12" height="6" fill="${C}"/>`;
    case "E1": {
      let s = "";
      for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) s += `<rect x="${x + 14 + i * 56}" y="${y + 14 + j * 68}" width="44" height="54" fill="${(i * 3 + j) % 4 === 0 ? P.salvia : P.salvia200}" ${winS}/>`;
      s += `<path d="M${x + 132} ${y + 160} l14 -12 l14 12 v18 h-28 Z" fill="${P.branco}" ${st()}/><path d="M${x + 128} ${y + 162} l18 -16 l18 16" fill="${P.terracota900}" ${st()}/>`;
      if (state?.rota) s += `<path d="M${x} ${y + 30} H${x + 64} V${y + 196} H${x + 146} V${y + 178}" fill="none" stroke="${P.terracota500}" stroke-width="6" stroke-dasharray="12 8" stroke-linecap="round"/><path d="M${x + 146} ${y + 140} c-14 -17 -14 -30 0 -34 c14 4 14 17 0 34 Z" fill="${P.terracota500}" ${st()}/>`;
      return s;
    }
    case "E2": return `<rect x="${x + 26}" y="${y + 18}" width="44" height="88" rx="8" fill="${C}"/><rect x="${x + 30}" y="${y + 24}" width="36" height="74" rx="4" fill="${P.branco}"/>` +
      (state?.notif ? `<rect x="${x + 33}" y="${y + 30}" width="30" height="20" rx="2" fill="${P.branco}" ${st(STROKE.detalhe)}/><circle cx="${x + 39}" cy="${y + 40}" r="3.5" fill="${state.notif}"/>` : "");
    case "E5": return `<rect x="${x + 12}" y="${y + 12}" width="72" height="24" fill="${P.branco}" ${st(STROKE.detalhe)}/><rect x="${x + 16}" y="${y + 16}" width="14" height="16" fill="${P.terracota}"/>` +
      Array.from({ length: 9 }, (_, i) => `<path d="M${x + 38 + i * 5} ${y + 17} V${y + 31}" stroke="${C}" stroke-width="1.5"/>`).join("");
    case "E4": return floor + `<path d="M${x + 20} ${g + 11} h22 M${x + 70} ${g + 11} h22 M${x + 120} ${g + 11} h22 M${x + 170} ${g + 11} h14" stroke="${P.branco}" stroke-width="3"/>` +
      `<circle cx="${x + 72}" cy="${g - 10}" r="12" fill="${C}"/><circle cx="${x + 136}" cy="${g - 10}" r="12" fill="${C}"/><circle cx="${x + 72}" cy="${g - 10}" r="4" fill="${P.marfim}"/><circle cx="${x + 136}" cy="${g - 10}" r="4" fill="${P.marfim}"/>
       <path d="M${x + 72} ${g - 14} L${x + 92} ${g - 34} H${x + 124} L${x + 136} ${g - 14}" fill="${P.terracota}" ${st()}/>
       <rect x="${x + 66}" y="${g - 74}" width="34" height="34" fill="${P.terracota900}" ${st()}/><path d="M${x + 66} ${g - 60} h34" stroke="${P.mostarda200}" stroke-width="4"/>
       <path d="M${x + 102} ${g - 34} L${x + 110} ${g - 70} H${x + 122} L${x + 124} ${g - 34} Z" fill="${P.terracota}" ${st()}/>
       <circle cx="${x + 116}" cy="${g - 80}" r="11" fill="${P.mostarda}" ${st()}/><path d="M${x + 118} ${g - 84} h9 v6 h-9 Z" fill="${C}"/>`;
    case "K1": return floor + `<rect x="${x + 52}" y="${y + 30}" width="54" height="94" rx="8" fill="${C}"/><rect x="${x + 60}" y="${y + 40}" width="38" height="26" rx="3" fill="${state?.telaK1 ?? P.salvia200}"/>` +
      [0, 1, 2].map((r) => [0, 1, 2].map((c) => `<circle cx="${x + 67 + c * 12}" cy="${y + 82 + r * 12}" r="3.4" fill="${P.marfim}"/>`).join("")).join("") +
      `<rect x="${x + 10}" y="${y + 44}" width="30" height="20" rx="3" fill="${P.mostarda}" ${st()}/><path d="M${x + 10} ${y + 50} h30" stroke="${C}" stroke-width="3"/>`;
    case "K2": {
      if (state?.recibo) return `<path d="M${x + 28} ${y + 14} h40 v62 l-5 5 -5 -5 -5 5 -5 -5 -5 5 -5 -5 -5 5 -5 -5 Z" fill="${P.branco}" ${st()}/>${bars(x + 36, y + 26, 2, 24)}<circle cx="${x + 48}" cy="${y + 58}" r="9" fill="${P.salvia800}" ${st()}/><path d="M${x + 44} ${y + 58} l3 3.5 6 -7" fill="none" stroke="${P.branco}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;
      let q = "";
      const pat = [1, 1, 0, 1, 0, 1, 0, 1, 1, 1, 0, 0, 1, 0, 1, 1];
      pat.forEach((v, i) => { if (v) q += `<rect x="${x + 34 + (i % 4) * 7}" y="${y + 32 + Math.floor(i / 4) * 7}" width="6" height="6" fill="${C}"/>`; });
      return `<rect x="${x + 26}" y="${y + 14}" width="44" height="70" rx="8" fill="${C}"/><rect x="${x + 30}" y="${y + 20}" width="36" height="58" rx="4" fill="${P.branco}"/>${q}`;
    }
  }
  return "";
}

// ---------- montado ----------
function montado(m, state) {
  const { W, blocks } = buildLayout(m);
  const rOut = m === 48 ? DONUT.rOuter : 124, rIn = m === 48 ? DONUT.rInner : 78, track = (rOut + rIn) / 2;
  let s = "";
  // pontas livres, conectores e raios (por baixo das janelas)
  const line = (pts) => `<path d="M${pts.map((p) => `${p[0]} ${p[1]}`).join(" L")}" fill="none" stroke="${ink("conector")}" stroke-width="${STROKE.conector}"/>`;
  const endDot = (px, py) => `<circle cx="${px}" cy="${py}" r="6.5" fill="${P.mostarda}" stroke="${ink("janela")}" stroke-width="${STROKE.conector}"/>`;
  for (const [k, b] of Object.entries(blocks)) {
    const a = DONUT.rays[k], p0 = polar(rOut, a);
    s += line([[p0.x, p0.y], [b.node.x, b.node.y]]);
  }
  const c3 = W.C3, prontoA = polar(rOut, 0), bend = [c3.x + c3.w / 2, cy];
  s += line([[prontoA.x, prontoA.y], bend, [bend[0], c3.y + c3.h]]);
  const s2 = W.S2, c2 = W.C2, e4 = W.E4;
  s += line([[s2.x + s2.w - m, s2.y], [s2.x + s2.w - m, s2.y - 40]]) + endDot(s2.x + s2.w - m, s2.y - 40);
  s += line([[c2.x + c2.w, c2.y + 36], [c2.x + c2.w + 36, c2.y + 36]]) + endDot(c2.x + c2.w + 36, c2.y + 36);
  s += line([[e4.x + m, e4.y + e4.h], [e4.x + m, e4.y + e4.h + 36]]) + endDot(e4.x + m, e4.y + e4.h + 36);
  // abas
  const r = (x, y, w, h, f) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${f}" ${winS}/>`;
  const s1 = W.S1, e1 = W.E1;
  s += r(s1.x - 27, s1.y + 72, 27, 90, P.papel) + Array.from({ length: 12 }, (_, i) => `<path d="M${s1.x - 24} ${s1.y + 78 + i * 6.5} H${s1.x - 3}" stroke="${C}" stroke-width="1.5"/>`).join("");
  s += r(c2.x + c2.w, c2.y + 90, 27, 81, P.salvia) + r(c2.x + c2.w, c2.y + 171, 27, 27, P.salvia800);
  s += r(e1.x + e1.w - 207, e1.y + e1.h, 180, 27, P.terracota200) + r(e1.x + e1.w - 27, e1.y + e1.h, 27, 27, P.terracota);
  // janelas
  for (const [id, w] of Object.entries(W)) {
    const corner = CORNER_OF[id];
    const d = winPath(w, corner);
    s += `<clipPath id="c${id}${m}"><path d="${d}"/></clipPath><path d="${d}" fill="${WINDOW_FILL[id].fundo}"/>
      <g clip-path="url(#c${id}${m})">${content(id, w, state)}</g><path d="${d}" fill="none" ${winS}/>`;
  }
  // colchetes = o L esvaziado (k = 1.125 u = 9 px), contorno externo identico ao da marca
  for (const b of Object.values(blocks)) s += `<path d="${cantoPath(b.corner, 9 / 8, b.outer.x, b.outer.y)}" fill="${P.terracota}" opacity="${OP[b.corner]}"/>`;
  // rosca
  const lit = state?.lit ?? 5;
  DONUT.segments.forEach((g, i) => {
    s += `<path d="${arcPath(rIn, rOut, g.from, g.to)}" fill="${i < lit ? g.aceso : g.base}" ${st()}/>`;
    if (state?.partial && i === lit) s += `<path d="${arcPath(rIn, rOut, g.from, state.partial)}" fill="${g.aceso}" ${st()}/>`;
  });
  s += `<circle cx="${cx}" cy="${cy}" r="44" fill="${P.terracota}"/>`;
  // nos
  for (const [k, b] of Object.entries(blocks)) {
    const a = DONUT.rays[k], p0 = polar(rOut, a);
    const done = state?.done?.includes(k);
    s += `<circle cx="${p0.x}" cy="${p0.y}" r="6" fill="${P.branco}" stroke="${ink("janela")}" stroke-width="1.5"/>`;
    s += `<circle cx="${b.node.x}" cy="${b.node.y}" r="13" fill="${done ? P.salvia : P.branco}" ${st()}/>`;
  }
  s += `<circle cx="${prontoA.x}" cy="${prontoA.y}" r="6" fill="${P.branco}" stroke="${ink("janela")}" stroke-width="1.5"/><circle cx="${bend[0]}" cy="${bend[1]}" r="6" fill="${P.marfim}" stroke="${ink("janela")}" stroke-width="1.5"/>`;
  if (state?.ficha) {
    const f = state.ficha.dock ? blocks[state.ficha.dock].node : polar(track, state.ficha.a);
    s += `<circle cx="${f.x}" cy="${f.y}" r="11" fill="${P.terracota500}" ${st()}/><circle cx="${f.x}" cy="${f.y}" r="3.5" fill="${P.branco}"/>`;
  }
  // figurantes
  const gl = 1150;
  s += `<path d="M1060 ${gl} H1300" stroke="${ink("janela")}" stroke-width="${STROKE.janela}"/>` +
    person(1150, gl, 13, { skin: P.terracota200, hair: C, top: P.salvia800, bottom: C, armUp: state?.gerente }) +
    person(1222, gl, 13, { skin: P.mostarda, hair: P.terracota900, top: P.terracota, bottom: P.salvia200 });
  const k1 = W.K1;
  s += `<path d="M${k1.x - 112} ${k1.y + k1.h} H${k1.x}" stroke="${ink("janela")}" stroke-width="${STROKE.janela}"/>` +
    person(k1.x - 62, k1.y + k1.h, 13, { skin: P.terracota900, hair: P.carvao, top: P.salvia, bottom: P.carvao });
  s += tampasSvg(m, state?.chev);
  return s;
}

// ---------- Q03/Q04: grade de ladrilhos ----------
function ladrilhos(m) {
  const { W, blocks } = buildLayout(m);
  let s = "";
  for (const [k, b] of Object.entries(blocks)) {
    const a = DONUT.rays[k], p0 = polar(98, a);
    s += `<path d="M${p0.x} ${p0.y} L${b.node.x} ${b.node.y}" stroke="${ink("conector")}" stroke-width="1.5"/>`;
  }
  for (const [id, w] of Object.entries(W)) {
    for (let i = 0; i < w.w / m; i++) for (let j = 0; j < w.h / m; j++) {
      s += `<rect x="${w.x + i * m}" y="${w.y + j * m}" width="${m}" height="${m}" fill="${WINDOW_FILL[id].fundo}" ${winS}/>`;
    }
  }
  for (const b of Object.values(blocks)) {
    s += `<path d="${cantoPath(b.corner, 9 / 8, b.outer.x, b.outer.y)}" fill="${P.terracota}" opacity="${OP[b.corner]}"/>`;
    s += `<circle cx="${b.node.x}" cy="${b.node.y}" r="13" fill="${P.branco}" ${st()}/>`;
  }
  s += `<circle cx="${cx}" cy="${cy}" r="44" fill="${P.terracota}"/><circle cx="${cx}" cy="${cy}" r="92" fill="none" stroke="${P.terracota}" stroke-width="12" opacity=".25"/>`;
  return s + tampasSvg(m);
}

// ---------- morfose ----------
function morphStrip() {
  const ks = [8, 6.5, 5, 3.5, 2, 9 / 8];
  let s = "";
  ks.forEach((k, i) => {
    const ox = 90 + i * 220, oy = 70;
    s += `<path d="${cantoPath("tl", k, ox, oy)}" fill="${P.terracota}"/>`;
    s += `<text x="${ox}" y="${oy + 150}" font-family="Consolas, monospace" font-size="16" fill="${C}" opacity=".7">k = ${k === 9 / 8 ? "1,125 (9 px)" : String(k).replace(".", ",")}</text>`;
  });
  return s;
}

const svg = (w, h, body, bg = P.papel) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${bg}"/>${body}</svg>`;
const zones = Object.values(CALM_ZONES).map((z) => `<rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" fill="#c33c18" fill-opacity=".05" stroke="#c33c18" stroke-opacity=".4" stroke-dasharray="8 8" stroke-width="2"/>`).join("") +
  `<rect x="190" y="290" width="1120" height="910" fill="none" stroke="#46604a" stroke-opacity=".5" stroke-dasharray="4 10" stroke-width="2"/>` +
  `<rect x="360" y="480" width="720" height="480" fill="none" stroke="#211b1c" stroke-opacity=".5" stroke-dasharray="14 6" stroke-width="2"/>`;

const meio = { chev: true, lit: 1, partial: -45, ficha: { dock: "cozinha" }, done: ["salao"], mesa: P.mostarda, cardS3: P.salvia200, cardC1: P.terracota500 };
const climax = { chev: true, lit: 5, done: ["salao", "cozinha", "entrega", "caixa"], mesa: P.salvia, cardS3: P.salvia200, cardC1: P.salvia200, rota: true, notif: P.salvia, recibo: true, gerente: true };

function loginMock(body, label) {
  // painel 950x900 (1440x900, painel 66 %), video quadrado em cover, center 55 %
  const side = 950, top = -(side - 900) * 0.55;
  const small = `<svg viewBox="0 0 48 48" width="30" height="30">${["tl", "tr", "br", "bl"].map((k) => `<path d="${MARK.corners[k].d}" fill="${P.terracota}" opacity="${MARK.corners[k].opacity}"/>`).join("")}<circle cx="24" cy="24" r="5.5" fill="${P.terracota}"/><circle cx="24" cy="24" r="11.5" fill="none" stroke="${P.terracota}" stroke-width="1.5" opacity=".25"/></svg>`;
  return `<!doctype html><meta charset="utf-8"><style>
    html,body{margin:0;background:#fff;font-family:"Segoe UI",system-ui,sans-serif}
    .wrap{display:flex;width:1440px;height:900px}
    .panel{position:relative;width:${side}px;height:900px;overflow:hidden;background:${P.papel}}
    .panel>svg{position:absolute;left:0;top:${top}px;width:${side}px;height:${side}px}
    .brand{position:absolute;left:40px;top:36px;display:flex;align-items:center;gap:10px;color:${C};font-weight:600;font-size:17px}
    .pause{position:absolute;right:32px;top:32px;width:44px;height:44px;border-radius:22px;border:1px solid rgba(33,27,28,.18);display:grid;place-items:center;background:rgba(251,249,245,.7)}
    .copy{position:absolute;left:40px;bottom:44px;max-width:440px;color:${C}}
    .copy h1{font-size:34px;line-height:1.12;margin:0 0 12px;font-weight:650;letter-spacing:-.01em}
    .copy p{margin:0;font-size:15.5px;line-height:1.5;color:rgba(33,27,28,.72)}
    .form{flex:1;background:#fff;display:flex;align-items:center;justify-content:center}
    .card{width:340px}.card div{height:44px;border:1px solid #e3ddd3;border-radius:10px;margin:14px 0}.card .b{background:${P.terracota};border:0}
    .lbl{position:absolute;right:8px;bottom:6px;font:12px Consolas,monospace;color:rgba(33,27,28,.45)}
  </style><div class="wrap"><div class="panel">${body}
    <div class="brand">${small}<span>Restaurant OS</span></div>
    <div class="pause"><svg width="14" height="14"><rect x="2" y="1" width="3.5" height="12" fill="${C}"/><rect x="8.5" y="1" width="3.5" height="12" fill="${C}"/></svg></div>
    <div class="copy"><h1>Pessoas no centro. Operação no mesmo ritmo.</h1><p>Recebe, conecta e cuida: salão, cozinha, entrega e caixa no mesmo sistema.</p></div>
    <div class="lbl">${label}</div></div>
    <div class="form"><div class="card"><div></div><div></div><div class="b"></div></div></div></div>`;
}

// mobile: recorte 720x480 (central pedido x recomendado) e o que a faixa de 240 px mostra
// com object-position center 58 % (390x240 e 820x240)
function mobileBoard() {
  const inner = montado(48, meio);
  const crops = [["central x360 y480", 360, 480], ["recomendado x400 y410", 400, 410]];
  let s = "";
  crops.forEach(([lbl, x0, y0], row) => {
    const oy = 20 + row * 300;
    s += `<text x="20" y="${oy + 14}" font-family="Consolas, monospace" font-size="15" fill="${C}" opacity=".7">${lbl}</text>`;
    s += `<svg x="20" y="${oy + 24}" width="360" height="240" viewBox="${x0} ${y0} 720 480">${inner}</svg><rect x="20" y="${oy + 24}" width="360" height="240" fill="none" stroke="${C}" stroke-opacity=".4"/>`;
    [[390, 240], [820, 240]].forEach(([w, h], i) => {
      const sc = w / 720, vis = h / sc, top = (480 - vis) * 0.58;
      const dx = 400 + i * 420;
      const dw = i === 0 ? 390 : 400, dh = dw * h / w;
      s += `<svg x="${dx}" y="${oy + 24}" width="${dw}" height="${dh}" viewBox="${x0} ${y0 + top} 720 ${vis}" preserveAspectRatio="xMidYMid slice">${inner}</svg><rect x="${dx}" y="${oy + 24}" width="${dw}" height="${dh}" fill="none" stroke="${C}" stroke-opacity=".4"/>`;
      s += `<text x="${dx}" y="${oy + 24 + dh + 18}" font-family="Consolas, monospace" font-size="13" fill="${C}" opacity=".6">faixa ${w}x${h}: y ${Math.round(y0 + top)}–${Math.round(y0 + top + vis)}</text>`;
    });
  });
  return s;
}

const outputs = [
  ["03-mobile", svg(1240, 620, mobileBoard()), 1240, 620],
  ["03-poster", svg(1440, 1440, mark() + tampasSvg(48)), 1440, 1440],
  ["03-ladrilhos", svg(1440, 1440, ladrilhos(48)), 1440, 1440],
  ["03-montado-meio", svg(1440, 1440, montado(48, meio)), 1440, 1440],
  ["03-montado-climax", svg(1440, 1440, montado(48, climax)), 1440, 1440],
  ["03-montado-zonas", svg(1440, 1440, montado(48, climax) + zones), 1440, 1440],
  ["03-morfose", svg(1360, 260, morphStrip()), 1360, 260],
];
for (const [name, s, w, h] of outputs) {
  const html = `${OUT}/${name}.html`;
  writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:${P.papel}}svg{display:block}</style>${s}`);
  execFileSync(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", `--window-size=${w},${h}`, `--screenshot=${OUT}/${name}.png`, pathToFileURL(html).href], { stdio: "ignore" });
  console.log("ok", name);
}
for (const [name, body, label] of [
  ["03-login-m48-climax", svg(1440, 1440, montado(48, climax)), "m = 48 · climax"],
  ["03-login-m54-climax", svg(1440, 1440, montado(54, climax)), "m = 54 · climax"],
  ["03-login-poster", svg(1440, 1440, mark() + tampasSvg(48)), "poster"],
]) {
  const html = `${OUT}/${name}.html`;
  writeFileSync(html, loginMock(body, label));
  execFileSync(CHROME, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--window-size=1440,900", `--screenshot=${OUT}/${name}.png`, pathToFileURL(html).href], { stdio: "ignore" });
  console.log("ok", name);
}
