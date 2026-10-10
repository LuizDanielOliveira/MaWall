/**
 * B2 — K2 ◆ porta do Caixa (96×96), cubo chapado de 2 faces.
 * 03-storyboard-final §4 Q11 e §9 B2.
 *   face A (fundo pedra): celular com QR do Pix ABSTRATO — 5×5 sem os 3
 *          quadrados-guia de canto, ilegível de propósito
 *   face B (fundo salvia100, "pago"): comprovante serrilhado com 2 barras e o
 *          check salvia800 — o ÚNICO check do filme
 * O giro usa cuboChapado de util.mjs (o mesmo do C3, Lote A): A achata para
 * baixo, B cresce de cima, sem luz, com a aresta em carvão 55 %.
 */
import { WINDOW_FILL } from "../layout-final.mjs";
import { cuboChapado } from "./util.mjs";
import { P, C, n, rect, circle, path, textBars, clamp01, scaleAt, g } from "./kit-b.mjs";

export const id = "K2";
export const w = 96;
export const h = 96;
export const canto = null;
export const fundo = WINDOW_FILL.K2.fundo; // pedra = face A
export const FACES = Object.freeze({ a: P.pedra, b: P.salvia100 });

export const ESTADO = Object.freeze({ rolar: 0, check: 0, entra: 1 });
export const PARAMS = Object.freeze({
  rolar: "0 face A (Pix) → 1 face B (comprovante); curva girar, q 368–383",
  check: "0→1 carimbo do check (escala; curva ponto, q 383–388)",
  entra: "0→1 entrada rolando no Q05 (cubo vindo de uma face pedra vazia)",
});

// QR abstrato: 1 = módulo cheio; nenhum quadrado-guia nos cantos
const QR = [
  [1, 0, 1, 1, 0],
  [0, 1, 1, 0, 1],
  [1, 1, 0, 1, 0],
  [0, 0, 1, 1, 1],
  [1, 0, 1, 0, 1],
];

const est = (e) => ({ ...ESTADO, ...(e || {}) });

export function faceA(e) {
  let s = rect(26, 13, 44, 70, C, { r: 8 });
  s += rect(30, 19, 36, 58, P.branco, { r: 4, stroke: `stroke="none"` });
  s += rect(42, 21.5, 12, 3, C, { r: 1.5, stroke: `stroke="none"` });
  const cell = 5;
  const qx = 48 - (5 * cell) / 2;
  const qy = 29;
  QR.forEach((row, j) => row.forEach((v, i) => v && (s += rect(qx + i * cell + 0.3, qy + j * cell + 0.3, cell - 0.6, cell - 0.6, C, { r: 0.8, stroke: `stroke="none"` }))));
  s += textBars(38, 61, [20], { w: 2.5 });
  s += rect(36, 66, 24, 6, P.salvia, { r: 3, stroke: `stroke="none"` });
  return g(e, "k2.pix", s);
}

export function faceB(e) {
  // comprovante: topo reto, base serrilhada (8 dentes)
  const x0 = 28;
  const x1 = 68;
  const y0 = 12;
  const y1 = 78;
  let d = `M${x0} ${y0} H${x1} V${y1}`;
  const tw = (x1 - x0) / 8;
  for (let i = 0; i < 8; i++) d += ` L${n(x1 - tw * (i + 0.5))} ${y1 + 4} L${n(x1 - tw * (i + 1))} ${y1}`;
  let s = path(`${d} Z`, P.branco);
  s += textBars(34, 22, [26, 17], { w: 2.5 });
  s += `<path d="M34 37 H62" stroke="${C}" stroke-opacity=".3" stroke-width="1.5" stroke-dasharray="3 2.5"/>`;
  const k = clamp01(e.check);
  if (k > 0) {
    s += g(e, "k2.check", circle(48, 57, 10, P.salvia800) + `<path d="M43.2 57.2 L46.6 60.6 L53 53.8" fill="none" stroke="${P.branco}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`, scaleAt(k, k, 48, 57));
  }
  return g(e, "k2.comprovante", s);
}

export function porta(e) {
  e = est(e);
  const cubo = cuboChapado(w, h, clamp01(e.rolar), {
    faceSai: () => faceA(e),
    faceEntra: () => faceB(e),
    fundoSai: FACES.a,
    fundoEntra: FACES.b,
  });
  // entrada do Q05: rola a partir de uma face vazia (pedra) até a face A
  const body = e.entra < 1 ? cuboChapado(w, h, clamp01(e.entra), { faceSai: () => "", faceEntra: () => cubo, fundoSai: FACES.a, fundoEntra: null }) : cubo;
  return g(e, "k2.cubo", body);
}

export const camadas = Object.freeze({ chao: () => "", objetos: () => "", suspensos: () => "", pessoas: () => "", porta });
export const render = (e) => porta(e);
export default { id, w, h, canto, fundo, FACES, ESTADO, PARAMS, camadas, render };
