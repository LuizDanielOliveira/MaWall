/**
 * Kit de desenho do Lote B (Caixa, Entrega, centro, decoracao).
 * Primitivas SVG em string, sem dependencias, so com os tokens de ../style.js.
 * Regra da casa (01-estilo.md §3): traco sempre carvao (2,25 contorno / 1,5
 * detalhe), cap/join redondos nos desenhos, cores so da PALETTE, nada de texto.
 */
import { PALETTE as P, STROKE, INK_ALPHA, ink, EASE, clamp01, lerp } from "../style.js";

export { P, STROKE, INK_ALPHA, ink, EASE, clamp01, lerp };
export const C = P.carvao;

/** numero curto para o SVG (2 casas). */
export const n = (v) => Math.round(v * 100) / 100;

/** atributos de traco carvao (ou alfa de papel: "janela", "conector", "texto"). */
export const st = (w = STROKE.contorno, color = C) =>
  `stroke="${color}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;
export const OUT = st();
export const DET = st(STROKE.detalhe);
export const NOSTROKE = `stroke="none"`;
export const WIN = `stroke="${ink("janela")}" stroke-width="${STROKE.janela}"`;
export const CON = `stroke="${ink("conector")}" stroke-width="${STROKE.conector}" stroke-linecap="round" stroke-linejoin="round"`;

export const grp = (id, body, attrs = "") => `<g${id ? ` id="${id}"` : ""}${attrs ? ` ${attrs}` : ""}>${body}</g>`;

export const rect = (x, y, w, h, fill, { r = 0, stroke = OUT, extra = "" } = {}) =>
  `<rect x="${n(x)}" y="${n(y)}" width="${n(Math.max(0, w))}" height="${n(Math.max(0, h))}"${r ? ` rx="${n(r)}"` : ""} fill="${fill}" ${stroke}${extra ? ` ${extra}` : ""}/>`;

export const circle = (cx, cy, r, fill, stroke = OUT, extra = "") =>
  `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(Math.max(0, r))}" fill="${fill}" ${stroke}${extra ? ` ${extra}` : ""}/>`;

export const ellipse = (cx, cy, rx, ry, fill, stroke = OUT, extra = "") =>
  `<ellipse cx="${n(cx)}" cy="${n(cy)}" rx="${n(rx)}" ry="${n(ry)}" fill="${fill}" ${stroke}${extra ? ` ${extra}` : ""}/>`;

export const path = (d, fill = "none", stroke = OUT, extra = "") => `<path d="${d}" fill="${fill}" ${stroke}${extra ? ` ${extra}` : ""}/>`;

export const line = (x1, y1, x2, y2, stroke = OUT) => `<path d="M${n(x1)} ${n(y1)} L${n(x2)} ${n(y2)}" fill="none" ${stroke}/>`;

/**
 * Tubo de largura constante com contorno (bracos, pernas, garfo da moto):
 * o mesmo caminho em carvao largo por baixo e na cor por cima.
 */
export const tube = (d, w, fill, outline = STROKE.contorno) =>
  `<path d="${d}" fill="none" stroke="${C}" stroke-width="${n(w + 2 * outline)}" stroke-linecap="round" stroke-linejoin="round"/>` +
  `<path d="${d}" fill="none" stroke="${fill}" stroke-width="${n(w)}" stroke-linecap="round" stroke-linejoin="round"/>`;

/** Barras que representam texto (nunca texto legivel). */
export const textBars = (x, y, lens, { gap = 7, w = 3, color = C, alpha = INK_ALPHA.texto } = {}) =>
  lens
    .map((len, i) => `<path d="M${n(x)} ${n(y + i * gap)} h${n(len)}" stroke="${color}" stroke-opacity="${alpha}" stroke-width="${w}" stroke-linecap="round"/>`)
    .join("");

/* ---------------------------------------------------------------- cor --- */

const hex2rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgb2hex = (r) => "#" + r.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("");

/** mistura duas cores da paleta (t = 0 -> a; 1 -> b). */
export const mix = (a, b, t) => {
  if (t <= 0) return a;
  if (t >= 1) return b;
  const A = hex2rgb(a);
  const B = hex2rgb(b);
  return rgb2hex(A.map((v, i) => v + (B[i] - v) * t));
};

/* ----------------------------------------------------------- geometria --- */

export const rad = (deg) => (deg * Math.PI) / 180;
export const polarAt = (cx, cy, r, deg) => ({ x: cx + r * Math.cos(rad(deg)), y: cy + r * Math.sin(rad(deg)) });

/** setor de coroa (rosca): r0 interno, r1 externo, de a0 a a1 (graus, horario). */
export function arcPath(cx, cy, r0, r1, a0, a1) {
  if (a1 - a0 >= 359.999) {
    // coroa inteira: dois semicirculos por fora e por dentro (furo por evenodd)
    const o = (r, s) => `M${n(cx + r)} ${n(cy)} A${n(r)} ${n(r)} 0 1 ${s} ${n(cx - r)} ${n(cy)} A${n(r)} ${n(r)} 0 1 ${s} ${n(cx + r)} ${n(cy)} Z`;
    return `${o(r1, 1)} ${o(r0, 0)}`;
  }
  const large = a1 - a0 > 180 ? 1 : 0;
  const A = polarAt(cx, cy, r1, a0);
  const B = polarAt(cx, cy, r1, a1);
  const D = polarAt(cx, cy, r0, a1);
  const E = polarAt(cx, cy, r0, a0);
  return `M${n(A.x)} ${n(A.y)} A${n(r1)} ${n(r1)} 0 ${large} 1 ${n(B.x)} ${n(B.y)} L${n(D.x)} ${n(D.y)} A${n(r0)} ${n(r0)} 0 ${large} 0 ${n(E.x)} ${n(E.y)} Z`;
}

/** arco aberto (so a linha), de a0 a a1 em graus, horario. */
export function arcLine(cx, cy, r, a0, a1) {
  const A = polarAt(cx, cy, r, a0);
  const B = polarAt(cx, cy, r, a1);
  const large = Math.abs(a1 - a0) > 180 ? 1 : 0;
  const sweep = a1 > a0 ? 1 : 0;
  return `M${n(A.x)} ${n(A.y)} A${n(r)} ${n(r)} 0 ${large} ${sweep} ${n(B.x)} ${n(B.y)}`;
}

/**
 * Polilinha ortogonal com cantos arredondados (raio r), como lista de trechos
 * medidos: serve para desenhar "ate o comprimento s" (linha que se desenha,
 * rota tracejada) e para andar um ponto por ela (a ficha no passe).
 */
export function roundedPolyline(points, radius = 0) {
  const segs = [];
  let cur = { x: points[0][0], y: points[0][1] };
  for (let i = 1; i < points.length; i++) {
    const p = { x: points[i][0], y: points[i][1] };
    const next = points[i + 1] ? { x: points[i + 1][0], y: points[i + 1][1] } : null;
    let end = p;
    let arc = null;
    if (next && radius > 0) {
      const d1 = Math.hypot(p.x - cur.x, p.y - cur.y);
      const d2 = Math.hypot(next.x - p.x, next.y - p.y);
      const r = Math.min(radius, d1 / 2, d2 / 2);
      const u1 = { x: (p.x - cur.x) / d1, y: (p.y - cur.y) / d1 };
      const u2 = { x: (next.x - p.x) / d2, y: (next.y - p.y) / d2 };
      end = { x: p.x - u1.x * r, y: p.y - u1.y * r };
      const after = { x: p.x + u2.x * r, y: p.y + u2.y * r };
      const cross = u1.x * u2.y - u1.y * u2.x;
      // canto de 90 graus: centro do arco a r do canto, nas duas direcoes
      const c = { x: end.x + (cross > 0 ? -u1.y : u1.y) * r, y: end.y + (cross > 0 ? u1.x : -u1.x) * r };
      const a0 = Math.atan2(end.y - c.y, end.x - c.x);
      let a1 = Math.atan2(after.y - c.y, after.x - c.x);
      let da = a1 - a0;
      while (da > Math.PI) da -= 2 * Math.PI;
      while (da < -Math.PI) da += 2 * Math.PI;
      arc = { type: "A", cx: c.x, cy: c.y, r, a0, da, len: Math.abs(da) * r, x1: after.x, y1: after.y };
    }
    const len = Math.hypot(end.x - cur.x, end.y - cur.y);
    if (len > 1e-6) segs.push({ type: "L", x0: cur.x, y0: cur.y, x1: end.x, y1: end.y, len });
    if (arc) {
      segs.push(arc);
      cur = { x: arc.x1, y: arc.y1 };
    } else cur = end;
  }
  return segs;
}

export const pathLength = (segs) => segs.reduce((a, s) => a + s.len, 0);

/** ponto (x, y, angulo em graus) a s px do inicio. */
export function pointAt(segs, s) {
  let rest = Math.max(0, s);
  for (const g of segs) {
    if (rest <= g.len || g === segs[segs.length - 1]) {
      const t = g.len ? Math.min(1, rest / g.len) : 0;
      if (g.type === "L") {
        return { x: lerp(g.x0, g.x1, t), y: lerp(g.y0, g.y1, t), ang: (Math.atan2(g.y1 - g.y0, g.x1 - g.x0) * 180) / Math.PI };
      }
      const a = g.a0 + g.da * t;
      return { x: g.cx + g.r * Math.cos(a), y: g.cy + g.r * Math.sin(a), ang: ((a + (g.da > 0 ? Math.PI / 2 : -Math.PI / 2)) * 180) / Math.PI };
    }
    rest -= g.len;
  }
  return { x: 0, y: 0, ang: 0 };
}

/** caminho d do inicio ate s px (linha que se desenha). */
export function prefixD(segs, s) {
  if (!segs.length || s <= 0) return "";
  let rest = s;
  let d = `M${n(segs[0].type === "L" ? segs[0].x0 : segs[0].cx + segs[0].r * Math.cos(segs[0].a0))} ${n(segs[0].type === "L" ? segs[0].y0 : segs[0].cy + segs[0].r * Math.sin(segs[0].a0))}`;
  for (const g of segs) {
    const t = Math.min(1, rest / g.len);
    if (g.type === "L") d += ` L${n(lerp(g.x0, g.x1, t))} ${n(lerp(g.y0, g.y1, t))}`;
    else {
      const a = g.a0 + g.da * t;
      d += ` A${n(g.r)} ${n(g.r)} 0 0 ${g.da > 0 ? 1 : 0} ${n(g.cx + g.r * Math.cos(a))} ${n(g.cy + g.r * Math.sin(a))}`;
    }
    rest -= g.len;
    if (rest <= 0) break;
  }
  return d;
}

/** trecho do caminho entre a e b px (linha que se apaga por uma ponta). */
export function subD(segs, a, b) {
  if (b <= a) return "";
  let s = 0;
  let d = "";
  for (const g of segs) {
    const s0 = s;
    const s1 = s + g.len;
    s = s1;
    const lo = Math.max(a, s0);
    const hi = Math.min(b, s1);
    if (hi <= lo) continue;
    const t0 = (lo - s0) / g.len;
    const t1 = (hi - s0) / g.len;
    if (g.type === "L") {
      const P0 = [lerp(g.x0, g.x1, t0), lerp(g.y0, g.y1, t0)];
      const P1 = [lerp(g.x0, g.x1, t1), lerp(g.y0, g.y1, t1)];
      d += (d ? " L" : "M") + `${n(P0[0])} ${n(P0[1])} L${n(P1[0])} ${n(P1[1])}`;
    } else {
      const A0 = g.a0 + g.da * t0;
      const A1 = g.a0 + g.da * t1;
      const p0 = [g.cx + g.r * Math.cos(A0), g.cy + g.r * Math.sin(A0)];
      const p1 = [g.cx + g.r * Math.cos(A1), g.cy + g.r * Math.sin(A1)];
      d += (d ? " L" : "M") + `${n(p0[0])} ${n(p0[1])} A${n(g.r)} ${n(g.r)} 0 0 ${g.da > 0 ? 1 : 0} ${n(p1[0])} ${n(p1[1])}`;
    }
  }
  return d;
}

/** progresso escalonado: i-esimo de `count` itens dentro de um p global 0..1. */
export const stagger = (p, i, count, spread = 0.5) => {
  const w = 1 - spread;
  const start = count > 1 ? (spread * i) / (count - 1) : 0;
  return clamp01((p - start) / w);
};

/** escala a partir de um ponto (pivo), como atributo transform. */
export const scaleAt = (sx, sy, px, py) =>
  sx === 1 && sy === 1 ? "" : `transform="translate(${n(px)} ${n(py)}) scale(${n(Math.max(sx, 0.0001))} ${n(Math.max(sy, 0.0001))}) translate(${n(-px)} ${n(-py)})"`;

export const rotateAt = (deg, px, py) => (deg ? `transform="rotate(${n(deg)} ${n(px)} ${n(py)})"` : "");

/* ------------------------------------------------------- ids por copia --- */

/** id com o prefixo do estado (estado.idPrefix evita ids repetidos numa prancha). */
export const gid = (e, id) => (id ? ` id="${(e && e.idPrefix) || ""}${id}"` : "");
/** <g> com id do estado. */
export const g = (e, id, body, attrs = "") => `<g${gid(e, id)}${attrs ? ` ${attrs}` : ""}>${body}</g>`;
/** id cru (para clipPath/url) com o prefixo do estado. */
export const pid = (e, id) => `${(e && e.idPrefix) || ""}${id}`;
