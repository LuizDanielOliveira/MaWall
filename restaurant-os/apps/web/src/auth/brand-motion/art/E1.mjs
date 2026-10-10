/**
 * B3 — E1 · Entrega, o mapa (240×288, canto BR com colchete, fundo salvia100).
 * 03-storyboard-final §2.2, §4 Q05/Q10/Q11 e §9 B3. Vista de cima: 4×4
 * quarteirões (4 escuros fixos; o da direita é uma praça com 3 copas), a casa
 * de destino em elevação, a rota tracejada saindo da borda esquerda (o
 * restaurante, ao lado do nó) e o pino que cai na casa.
 *
 * Camadas: objetos (quarteirões, rota, casa) · suspensos (pino).
 * Regra: nada essencial sob o colchete BR (x 231–240 em y 192–288; y 279–288
 * em x 136–240) nem sob o arco r 48: o quarteirão do canto acompanha o arco.
 */
import { WINDOW_FILL } from "../layout-final.mjs";
import { P, C, n, OUT, rect, circle, path, roundedPolyline, pathLength, prefixD, pointAt, clamp01, scaleAt, mix, g } from "./kit-b.mjs";

export const id = "E1";
export const w = 240;
export const h = 288;
export const canto = "br";
export const fundo = WINDOW_FILL.E1.fundo;

export const ESTADO = Object.freeze({ quarteirao: null, casa: 1, rota: 0, rotaFria: 0, pino: 0, pinoFrio: 0 });
export const PARAMS = Object.freeze({
  quarteirao: "(i, j) => 0..1 — cascata a partir do canto do nó (sup. esq.), entrar 9 q, defasagem 1 q; null = todos inteiros",
  casa: "0→1 a casa surge pela base depois dos quarteirões",
  rota: "0→1 a rota se desenha da borda até a porta da casa (desenhar, q 300–315)",
  rotaFria: "0 terracota500 (viva) → 1 terracota (entregue: a rota fica no mapa)",
  pino: "0 escondido; 0→1 cai de 48 px e quica 6 px (ponto, q 314–320)",
  pinoFrio: "0 terracota500 → 1 salvia800 (q 330)",
});

// grade: colunas (x0, largura) e linhas (y0, altura); ruas de 12/14 px
const COLS = [14, 70, 126, 182].map((x) => [x, 44]);
const ROWS = [14, 82, 150, 218].map((y) => [y, 54]);
const ESCUROS = new Set(["1,0", "3,1", "0,2", "2,3"]);
const PRACA = "3,1";
// lotes: becos cor de rua cortando alguns quarteirões claros (textura de mapa)
const LOTES = { "0,0": "v", "2,0": "h", "3,0": "v", "0,1": "h", "1,1": "+", "1,2": "v", "3,2": "h", "0,3": "v" };

/** a rota pelas ruas: borda esq. (y 75) → desce a rua x 64 → segue a rua y 211 → sobe à porta */
export const ROTA_PTS = Object.freeze([
  [8, 75],
  [64, 75],
  [64, 211],
  [148, 211],
  [148, 200],
]);
const ROTA = roundedPolyline(ROTA_PTS, 10);
export const ROTA_LEN = pathLength(ROTA);
// origem: o restaurante, um marcador INTEIRO na rua da borda (revisão 09/10: o meio disco
// cortado pela borda lia como erro de render)
export const GEO = Object.freeze({ casa: { x: 148, base: 198 }, origem: { x: 8, y: 75 }, cols: COLS, rows: ROWS });

const est = (e) => ({ ...ESTADO, ...(e || {}) });

function quarteiroes(e) {
  let s = "";
  COLS.forEach(([x, qw], i) =>
    ROWS.forEach(([y, qh], j) => {
      const key = `${i},${j}`;
      const p = clamp01(e.quarteirao ? e.quarteirao(i, j) : 1);
      if (p <= 0) return;
      const fill = ESCUROS.has(key) ? P.salvia : P.salvia200;
      let shape;
      if (i === 3 && j === 3) {
        // canto BR: o quarteirão acompanha o arco da janela
        const r = 26;
        shape = path(`M${x + 4} ${y} H${x + qw - 4} Q${x + qw} ${y} ${x + qw} ${y + 4} V${y + qh - r} A${r} ${r} 0 0 1 ${x + qw - r} ${y + qh} H${x + 4} Q${x} ${y + qh} ${x} ${y + qh - 4} V${y + 4} Q${x} ${y} ${x + 4} ${y} Z`, fill, `stroke="none"`);
      } else shape = rect(x, y, qw, qh, fill, { r: 4, stroke: `stroke="none"` });
      let extra = "";
      const lote = LOTES[key];
      if (lote) {
        const mx = x + qw / 2;
        const my = y + qh / 2;
        let d = "";
        if (lote === "v" || lote === "+") d += `M${mx} ${y} V${y + qh}`;
        if (lote === "h" || lote === "+") d += `M${x} ${my} H${x + qw}`;
        extra = `<path d="${d}" stroke="${P.salvia100}" stroke-width="2.5"/>`;
      }
      if (key === PRACA) {
        extra = [
          [x + 13, y + 15, 7.5],
          [x + 30, y + 26, 9],
          [x + 15, y + 40, 7],
        ]
          .map(([cx, cy, r]) => circle(cx, cy, r, P.salvia800, `stroke="${C}" stroke-width="1.5"`))
          .join("");
      }
      s += g(e, `e1.q.${key}`, shape + extra, scaleAt(p, p, x, y));
    }),
  );
  return g(e, "e1.quarteiroes", s);
}

function casa(e) {
  const k = clamp01(e.casa);
  if (k <= 0) return "";
  const { x, base } = GEO.casa;
  const s =
    rect(x - 10.5, base - 17, 21, 17, P.branco) +
    rect(x - 3, base - 9.5, 6, 9.5, P.terracota900, { r: 1, stroke: `stroke="${C}" stroke-width="1.5"` }) +
    rect(x + 4.5, base - 33, 4.5, 9, P.terracota900, { stroke: `stroke="${C}" stroke-width="1.5"` }) +
    path(`M${x - 15} ${base - 16} L${x} ${base - 33} L${x + 15} ${base - 16} Z`, P.terracota900);
  return g(e, "e1.casa", s, scaleAt(k, k, x, base));
}

function rota(e) {
  const t = clamp01(e.rota);
  if (t <= 0) return "";
  // revisão 09/10 b: entregue, a rota esfria para o terracota da marca (no terracota200 ela
  // sumia e o mapa voltava a ler como uma grade verde de planilha)
  const cor = mix(P.terracota500, P.terracota, e.rotaFria);
  const head = pointAt(ROTA, ROTA_LEN * t);
  // cápsulas 12×6 com vão 8 (traço 6 + pontas redondas); origem = anel inteiro na rua da borda
  return g(
    e,
    "e1.rota",
    `<path d="${prefixD(ROTA, ROTA_LEN * t)}" fill="none" stroke="${cor}" stroke-width="6" stroke-linecap="round" stroke-dasharray="6 14" stroke-dashoffset="-12"/>` +
      circle(GEO.origem.x, GEO.origem.y, 5, P.branco, `stroke="${cor}" stroke-width="3"`) +
      (t < 1 ? `<circle cx="${n(head.x)}" cy="${n(head.y)}" r="3" fill="${cor}"/>` : ""),
  );
}

export function objetos(e) {
  e = est(e);
  return quarteiroes(e) + rota(e) + casa(e);
}

/** deslocamento vertical do pino: cai de 48 px, quica 6 px, pousa. */
export function pinoQueda(p) {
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
  e = est(e);
  if (e.pino <= 0) return "";
  const tipX = GEO.casa.x;
  const tipY = GEO.casa.base - 35 + pinoQueda(e.pino);
  const r = 13;
  const d = 21;
  const tx = r * Math.sqrt(1 - (r / d) ** 2);
  const ty = (r * r) / d;
  const gota = `M${n(tipX)} ${n(tipY)} L${n(tipX - tx)} ${n(tipY - d + ty)} A${r} ${r} 0 1 1 ${n(tipX + tx)} ${n(tipY - d + ty)} Z`;
  const cor = mix(P.terracota500, P.salvia800, e.pinoFrio);
  return g(e, "e1.pino", path(gota, cor) + `<circle cx="${n(tipX)}" cy="${n(tipY - d)}" r="5.5" fill="${P.branco}" ${OUT}/>`, `opacity="${n(Math.min(1, e.pino * 6))}"`);
}

export const camadas = Object.freeze({ chao: () => "", objetos, suspensos, pessoas: () => "", porta: () => "" });
export const render = (e) => objetos(e) + suspensos(e);
export default { id, w, h, canto, fundo, ESTADO, PARAMS, GEO, camadas, render };
