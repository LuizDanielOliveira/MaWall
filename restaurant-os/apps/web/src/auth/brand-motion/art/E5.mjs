/**
 * B5 — E5 · etiqueta de entrega (96×48, fundo branco). 03-storyboard-final §4
 * Q09 e §9 B5. Etiqueta 72×24 com o lacre terracota (aba com o furo do arame),
 * picote, e 9 listras de 1,5 px (vão 3,5) que se imprimem uma por quadro no
 * PRONTO: a Entrega já sabe.
 *
 * Camada: objetos (a etiqueta desliza da esquerda no Q05).
 */
import { WINDOW_FILL } from "../layout-final.mjs";
import { P, C, n, DET, rect, path, clamp01, g } from "./kit-b.mjs";

export const id = "E5";
export const w = 96;
export const h = 48;
export const canto = null;
export const fundo = WINDOW_FILL.E5.fundo;

export const ESTADO = Object.freeze({ listras: 0, entra: 1 });
export const PARAMS = Object.freeze({
  listras: "0..9 listras impressas (q 272–281, 1 por quadro); fração = a última crescendo",
  entra: "0→1 a etiqueta desliza da esquerda (Q05)",
});

const est = (e) => ({ ...ESTADO, ...(e || {}) });

export function objetos(e) {
  e = est(e);
  const dx = -70 * (1 - clamp01(e.entra));
  // revisão 09/10: etiqueta maior e com menos listras, mais grossas — lê como UM ícone a 0,66
  let s = rect(7, 8, 82, 32, P.branco, { r: 3 });
  s += rect(12, 13, 17, 22, P.terracota, { r: 2, stroke: DET });
  s += `<circle cx="20.5" cy="19.5" r="2.4" fill="${P.branco}"/>`;
  s += path(`M34 12 V36`, "none", `stroke="${C}" stroke-opacity=".3" stroke-width="1.5" stroke-dasharray="2.5 2"`);
  // 9 quadros de impressão → 7 listras de 2,5 px (a última cresce)
  const k = (Math.max(0, Math.min(9, e.listras)) / 9) * 7;
  let l = "";
  for (let i = 0; i < Math.ceil(k); i++) l += `<path d="M${n(40.5 + i * 6.8)} 14 V${n(14 + 20 * Math.min(1, k - i))}" stroke="${C}" stroke-width="2.5"/>`;
  s += g(e, "e5.listras", l);
  return g(e, "e5.etiqueta", s, dx ? `transform="translate(${n(dx)} 0)"` : "");
}

export const camadas = Object.freeze({ chao: () => "", objetos, suspensos: () => "", pessoas: () => "", porta: () => "" });
export const render = (e) => objetos(e);
export default { id, w, h, canto, fundo, ESTADO, PARAMS, camadas, render };
