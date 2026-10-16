/**
 * Mapa (276 × 312, fundo salvia100, vista de cima). A partir do E1 do login (copiado e refeito):
 * 4 × 4 quarteirões (4 escuros; uma praça com 3 copas; becos em alguns claros), o RESTAURANTE no
 * canto de cima à direita (prédio em elevação com toldo listrado, do lado da janela da moto) e a
 * CASA embaixo à esquerda (do lado da janela da porta). A rota tracejada terracota-viva se desenha
 * do restaurante até a porta da casa, com uma cabeça que é a ficha do login (disco vivo com ponto
 * branco); o pino cai na casa. Entregue, rota e pino esfriam; no fim a rota recolhe e o pino sai.
 *
 * Estado:
 *   rota      0 → 1 a rota se desenha (desenhar)
 *   apaga     0 → 1 a rota recolhe do restaurante para a casa (fim do ciclo)
 *   fria      0 → 1 rota viva → terracota da marca; pino vivo → salvia800
 *   pino      0 → 1 cai de 48 px e quica 6 px;  pinoSai 0 → 1 encolhe e some
 */
import { PALETTE as P } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { C, n, OUT, DET, rect, circle, path, roundedPolyline, pathLength, prefixD, subD, pointAt, clamp01, mix } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/art/kit-b.mjs";

export const w = 276;
export const h = 312;
export const fundo = P.salvia100;

const S = 18; // rua
const M0 = 9;
const BW = (276 - 2 * M0 - 2 * S) / 3; // 74
const BH = (312 - 2 * M0 - 2 * S) / 3; // 86
const COLS = [0, 1, 2].map((i) => M0 + i * (BW + S));
const ROWS = [0, 1, 2].map((i) => M0 + i * (BH + S));
const RUAX = (i) => M0 + i * (BW + S) + BW + S / 2; // centro da rua vertical depois da coluna i
const RUAY = (i) => M0 + i * (BH + S) + BH + S / 2; // centro da rua horizontal depois da linha i
const ESCUROS = new Set(["0,0", "2,2"]);
const PRACA = "1,1";
const LOTES = { "0,2": "+" };
const TELHADOS = { "1,0": [[8, 10, 24, 20], [42, 8, 24, 24], [10, 52, 22, 24], [42, 54, 24, 22]], "2,1": [[8, 10, 24, 24], [42, 12, 24, 20], [10, 52, 24, 22], [44, 50, 22, 26]], "1,2": [[8, 8, 26, 22], [44, 10, 22, 22], [10, 50, 22, 26], [42, 52, 24, 22]] };
const RESTAURANTE = "2,0"; // canto de cima à direita (do lado da moto)
const CASA_Q = "0,1"; // à esquerda (do lado da porta)

export const GEO = Object.freeze({
  restaurante: { x: COLS[2] + BW / 2, y: RUAY(0) - S / 2 },
  casa: { x: COLS[0] + BW / 2, base: RUAY(1) - S / 2 - 3 },
});

/** a rota pelas ruas: porta do restaurante → rua de cima → desce a rua do meio → rua de baixo → sobe à porta da casa */
export const ROTA_PTS = Object.freeze([
  [GEO.restaurante.x, RUAY(0)],
  [RUAX(0), RUAY(0)],
  [RUAX(0), RUAY(1)],
  [GEO.casa.x, RUAY(1)],
  [GEO.casa.x, RUAY(1) - S / 2 + 1],
]);
const ROTA = roundedPolyline(ROTA_PTS, 10);
const ROTA_LEN = pathLength(ROTA);

function quarteiroes() {
  let s = "";
  COLS.forEach((x, i) =>
    ROWS.forEach((y, j) => {
      const key = `${i},${j}`;
      if (key === RESTAURANTE || key === CASA_Q) {
        s += rect(x, y, BW, BH, P.salvia200, { r: 4, stroke: `stroke="none"` });
        return;
      }
      const fill = ESCUROS.has(key) ? P.salvia : P.salvia200;
      s += rect(x, y, BW, BH, fill, { r: 4, stroke: `stroke="none"` });
      const lote = TELHADOS[key] ? null : LOTES[key];
      if (lote) {
        const mx = x + BW / 2;
        const my = y + BH / 2;
        let d = "";
        if (lote === "v" || lote === "+") d += `M${n(mx)} ${y} V${y + BH}`;
        if (lote === "h" || lote === "+") d += `M${x} ${n(my)} H${x + BW}`;
        s += `<path d="${d}" stroke="${P.salvia100}" stroke-width="2.5"/>`;
      }
      if (key === PRACA) {
        s += [[x + 18, y + 22, 10], [x + 46, y + 18, 8], [x + 56, y + 50, 11], [x + 24, y + 60, 9], [x + 38, y + 40, 6.5]].map(([cx, cy, r]) => circle(cx, cy, r, P.salvia800, `stroke="${C}" stroke-width="1.5"`)).join("");
      }
      for (const [tx, ty, tw, th] of TELHADOS[key] || []) s += rect(x + tx, y + ty, tw, th, P.salvia100, { r: 2, stroke: `stroke="${C}" stroke-opacity=".28" stroke-width="1.5"` });
    }),
  );
  return s;
}

/** o restaurante em elevação dentro do seu quarteirão: fachada branca, toldo listrado terracota */
function restaurante() {
  const x = COLS[2] + 10;
  const base = RUAY(0) - S / 2 - 3;
  const bw = BW - 20;
  let s = rect(x, base - 34, bw, 34, P.branco);
  // toldo: 4 gomos alternando terracota e branco, com a borda ondulada
  const ty = base - 34;
  let d = `M${x - 3} ${ty}H${x + bw + 3}V${ty + 8}`;
  const k = 4;
  for (let i = k; i > 0; i--) {
    const x1 = x + bw + 3 - ((bw + 6) * (k - i + 1)) / k;
    const xm = x1 + (bw + 6) / k / 2;
    d += `Q${n(xm)} ${ty + 13} ${n(x1)} ${ty + 8}`;
  }
  d += "Z";
  s += path(d, P.terracota, OUT);
  for (let i = 1; i < k; i += 2) {
    const x0 = x - 3 + ((bw + 6) * i) / k;
    s += rect(x0, ty, (bw + 6) / k, 8, P.branco, { stroke: DET });
  }
  s += rect(x + bw / 2 - 5, base - 14, 10, 14, P.terracota900, { r: 1, stroke: DET });
  s += rect(x + 5, base - 16, 9, 7, P.mostarda200, { r: 1, stroke: DET });
  s += rect(x + bw - 14, base - 16, 9, 7, P.mostarda200, { r: 1, stroke: DET });
  return s;
}

function casa() {
  const { x, base } = GEO.casa;
  const k = 1.4;
  const R = (a, b, c, d, fill, o) => rect(x + a * k, base + b * k, c * k, d * k, fill, o);
  return (
    R(-11, -18, 22, 18, P.branco) +
    R(-3.5, -10, 7, 10, P.salvia800, { r: 1, stroke: `stroke="${C}" stroke-width="1.5"` }) +
    R(5, -35, 5, 9, P.terracota900, { stroke: `stroke="${C}" stroke-width="1.5"` }) +
    path(`M${n(x - 16 * k)} ${n(base - 17 * k)} L${x} ${n(base - 35 * k)} L${n(x + 16 * k)} ${n(base - 17 * k)} Z`, P.terracota900)
  );
}

function rotaSvg(e) {
  const t = clamp01(e.rota || 0);
  if (t <= 0) return "";
  const a = clamp01(e.apaga || 0);
  if (a >= 1) return "";
  const cor = mix(P.terracota500, P.terracota, clamp01(e.fria || 0));
  const s0 = ROTA_LEN * a;
  const s1 = ROTA_LEN * t;
  const d = a > 0 ? subD(ROTA, s0, s1) : prefixD(ROTA, s1);
  let s = `<path d="${d}" fill="none" stroke="${cor}" stroke-width="7" stroke-linecap="round" stroke-dasharray="7 15" stroke-dashoffset="${n(-11 + s0)}"/>`;
  // a origem: um anel inteiro na porta do restaurante (some quando a rota recolhe)
  if (a <= 0) s += circle(ROTA_PTS[0][0], ROTA_PTS[0][1], 5.5, P.branco, `stroke="${cor}" stroke-width="3"`);
  // a cabeça da rota é a ficha do login: disco vivo com ponto branco
  if (t < 1) {
    const hd = pointAt(ROTA, s1);
    s += circle(hd.x, hd.y, 6.5, P.terracota500, `stroke="${C}" stroke-width="1.75"`) + `<circle cx="${n(hd.x)}" cy="${n(hd.y)}" r="2.2" fill="${P.branco}"/>`;
  }
  return s;
}

export function objetos(e) {
  return quarteiroes() + restaurante() + casa() + rotaSvg(e);
}

/** cai de 48 px, quica 6 px, pousa (do E1). */
function queda(p) {
  const t = clamp01(p);
  if (t < 0.6) {
    const k = t / 0.6;
    return -48 * (1 - k * k);
  }
  if (t < 0.8) {
    const k = (t - 0.6) / 0.2;
    return -6 * (1 - (1 - k) * (1 - k));
  }
  const k = (t - 0.8) / 0.2;
  return -6 * (1 - k * k);
}

export function suspensos(e) {
  const p = clamp01(e.pino || 0);
  const out = clamp01(e.pinoSai || 0);
  if (p <= 0 || out >= 1) return "";
  const tipX = GEO.casa.x;
  const tipY = GEO.casa.base - 52 + queda(p);
  const r = 13;
  const d = 21;
  const tx = r * Math.sqrt(1 - (r / d) ** 2);
  const ty = (r * r) / d;
  const gota = `M${n(tipX)} ${n(tipY)} L${n(tipX - tx)} ${n(tipY - d + ty)} A${r} ${r} 0 1 1 ${n(tipX + tx)} ${n(tipY - d + ty)} Z`;
  const cor = mix(P.terracota500, P.salvia800, clamp01(e.fria || 0));
  const body = path(gota, cor) + `<circle cx="${n(tipX)}" cy="${n(tipY - d)}" r="5.5" fill="${P.branco}" ${OUT}/>`;
  const sc = 1 - out;
  const op = Math.min(1, p * 6);
  const tr = sc < 1 ? ` transform="translate(${n(tipX)} ${n(tipY)}) scale(${n(sc)}) translate(${n(-tipX)} ${n(-tipY)})"` : "";
  return `<g${op < 1 ? ` opacity="${n(op)}"` : ""}${tr}>${body}</g>`;
}
