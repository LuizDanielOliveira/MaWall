/**
 * A6 — C3 ◆ porta da Cozinha (96×96): cubo chapado de 2 faces.
 *   Face A (fundo mostarda200): timer de cozinha — mostrador branco r 26,
 *   coroa carvão, 4 marcas, setor decorrido em mostarda e ponteiro.
 *   Face B (fundo mostarda100): o sino do passe — cúpula branca, botão,
 *   base carvão; 3 tiques em leque quando toca.
 * O cubo rola pela gramática 2.4.3 (achata para baixo, a nova entra por
 * cima, sem luz). rolar < 0 é a entrada (face vazia → A), usada no Q05.
 *
 * Camada: porta.
 * Estado:
 *   rolar     -1 face vazia → 0 timer (A) → 1 sino (B)
 *   ponteiro  0–1 voltas do ponteiro (o setor acompanha)
 *   tiques    0–1 os 3 tiques do sino (escala/opacidade, curva "ponto")
 *   botao     0–1 o botão desce 3 px
 *   idPrefix
 */
import { PALETTE as P } from "../style.js";
import { C, SW, SD, n, st, grupo, caixa, circulo, cuboChapado, clamp01 } from "./util.mjs";

export const id = "C3";
export const w = 96;
export const h = 96;

export const ESTADO = Object.freeze({ rolar: 0, ponteiro: 0, tiques: 0, botao: 0 });
export const PARAMS = Object.freeze({
  rolar: "-1 vazia → 0 timer → 1 sino (cubo chapado, curva girar)",
  ponteiro: "0–1 volta do ponteiro + setor decorrido",
  tiques: "0–1 tiques do sino",
  botao: "0–1 botão do sino desce 3 px",
});

export const FUNDO = Object.freeze({ A: P.mostarda200, B: P.mostarda100, vazio: P.mostarda200 });

const est = (e) => ({ ...ESTADO, ...(e || {}) });

/** Face A: timer */
export function faceTimer(ponteiro = 0) {
  const cx = 48;
  const cy = 52;
  const r = 26;
  let s = "";
  s += caixa(cx - 3, cy - r - 8, 6, 6, C, { sw: 0 });
  s += caixa(cx - 7, cy - r - 11, 14, 5.5, C, { r: 2, sw: 0 });
  // orelhas do timer
  s += `<path d="M${cx - 21} ${cy - 21}l-4 -4 M${cx + 21} ${cy - 21}l4 -4" stroke="${C}" stroke-width="4" stroke-linecap="round"/>`;
  s += circulo(cx, cy, r, P.branco);
  const t = clamp01(ponteiro % 1 === 0 && ponteiro > 0 ? 1 : ponteiro % 1);
  if (t > 0.001) {
    const a = -90 + 360 * Math.min(t, 0.9999);
    const R = r - 5;
    const ex = cx + R * Math.cos((a * Math.PI) / 180);
    const ey = cy + R * Math.sin((a * Math.PI) / 180);
    s += `<path d="M${cx} ${cy}V${cy - R}A${R} ${R} 0 ${t > 0.5 ? 1 : 0} 1 ${n(ex)} ${n(ey)}Z" fill="${P.mostarda}"/>`;
  }
  for (let i = 0; i < 4; i++) {
    const a = (i * 90 * Math.PI) / 180;
    s += `<path d="M${n(cx + (r - 3) * Math.sin(a))} ${n(cy - (r - 3) * Math.cos(a))}L${n(cx + (r - 8) * Math.sin(a))} ${n(cy - (r - 8) * Math.cos(a))}" ${st(SD)}/>`;
  }
  const ap = ((-90 + 360 * (ponteiro % 1)) * Math.PI) / 180;
  s += `<path d="M${cx} ${cy}L${n(cx + 17 * Math.cos(ap))} ${n(cy + 17 * Math.sin(ap))}" ${st(SW + 0.75)}/>`;
  s += circulo(cx, cy, 3, C, 0);
  return s;
}

/** Face B: sino do passe */
export function faceSino(tiques = 0, botao = 0) {
  const cx = 48;
  const yb = 68;
  let s = "";
  // tiques em leque (surgem com escala a partir do botão)
  const k = clamp01(tiques);
  if (k > 0.01) {
    for (const a of [-140, -90, -40]) {
      const ar = (a * Math.PI) / 180;
      const r0 = 15 + 2 * k;
      const r1 = r0 + 7 * k;
      s += `<path d="M${n(cx + r0 * Math.cos(ar))} ${n(30 + r0 * Math.sin(ar))}L${n(cx + r1 * Math.cos(ar))} ${n(30 + r1 * Math.sin(ar))}" ${st(SW)} stroke-opacity="${n(Math.min(1, k * 1.4))}"/>`;
    }
  }
  const by = 3 * clamp01(botao);
  s += caixa(cx - 1.75, 34 + by, 3.5, 8, C, { sw: 0 });
  s += caixa(cx - 5, 30 + by, 10, 5, C, { r: 2, sw: 0 });
  s += `<path d="M${cx - 23} ${yb}C${cx - 23} ${yb - 18} ${cx - 13} ${yb - 27} ${cx} ${yb - 27}C${cx + 13} ${yb - 27} ${cx + 23} ${yb - 18} ${cx + 23} ${yb}Z" fill="${P.branco}" ${st()}/>`;
  s += `<path d="M${cx - 12} ${yb - 17}Q${cx - 9} ${yb - 22} ${cx - 3} ${yb - 23}" fill="none" stroke="${C}" stroke-opacity=".3" stroke-width="${SD}" stroke-linecap="round"/>`;
  s += caixa(cx - 26, yb, 52, 6.5, C, { r: 2.5, sw: 0 });
  return s;
}

export function porta(e) {
  e = est(e);
  const r = e.rolar;
  let s;
  if (r < 0) {
    s = cuboChapado(w, h, 1 + r, { faceSai: null, faceEntra: () => faceTimer(e.ponteiro), fundoSai: FUNDO.vazio, fundoEntra: FUNDO.A });
  } else if (r <= 0) {
    s = `<rect width="${w}" height="${h}" fill="${FUNDO.A}"/>` + faceTimer(e.ponteiro);
  } else if (r >= 1) {
    s = `<rect width="${w}" height="${h}" fill="${FUNDO.B}"/>` + faceSino(e.tiques, e.botao);
  } else {
    s = cuboChapado(w, h, r, { faceSai: () => faceTimer(e.ponteiro), faceEntra: () => faceSino(e.tiques, e.botao), fundoSai: FUNDO.A, fundoEntra: FUNDO.B });
  }
  return grupo(e, "c3.cubo", s);
}

export const camadas = Object.freeze({ chao: () => "", objetos: () => "", suspensos: () => "", pessoas: () => "", porta });
export const render = (e) => porta(e);
export default { id, w, h, ESTADO, PARAMS, FUNDO, camadas, render };
