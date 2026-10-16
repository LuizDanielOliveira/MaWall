/**
 * MAQ — a tela do garçom Rafa (ladrilho 120 × 120, fundo pedra): a maquininha de perto. É o que a
 * equipe do salão vê do #128 do começo ao fim, numa tela que troca de face como o cubo chapado
 * do login (a face que sai achata para baixo, a nova cresce de cima):
 *   inicio   tela em repouso
 *   pedido   o #128 montado (cartão terracota-vivo)
 *   enviado  ✓ sálvia: foi para a cozinha
 *   pronto   o aviso do passe (sino na tela mostarda): "o garçom certo recebe o aviso"
 *   pix      o QR do Pix (abstrato, ilegível de propósito)
 *   pago     ✓ sálvia: a mesa fecha
 * A luva do Rafa entra pela direita e aperta a tecla verde.
 *
 * Estado: face { de, para, t } (t 0..1 do giro) ou uma face só; toque 0 → 1 (a luva vem e volta)
 */
import { PALETTE as P } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { C, SD, n, st, caixa, circulo, barras, clamp01, lerp, cuboChapado } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/art/util.mjs";

export const w = 120;
export const h = 120;
export const fundo = P.pedra;

const S = { x: 33, y: 16, w: 54, h: 44 };
const QR = [
  [1, 0, 1, 1, 0],
  [0, 1, 1, 0, 1],
  [1, 1, 0, 1, 0],
  [0, 0, 1, 1, 1],
  [1, 0, 1, 0, 1],
];

const check = (cx, cy, r) => circulo(cx, cy, r, P.salvia800, SD) + `<path d="M${n(cx - r * 0.45)} ${n(cy + 0.2)}L${n(cx - r * 0.1)} ${n(cy + r * 0.38)}L${n(cx + r * 0.5)} ${n(cy - r * 0.36)}" fill="none" stroke="${P.branco}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`;

const FACES = {
  inicio: { bg: P.salvia200, svg: () => barras(7, 10, 1, 22, { esp: 3 }) + barras(7, 20, 2, 36, { esp: 3, gap: 8 }) + `<circle cx="${S.w - 8}" cy="10" r="3" fill="${P.mostarda}"/>` },
  pedido: {
    bg: P.salvia200,
    svg: () => caixa(5, 5, S.w - 10, S.h - 10, P.terracota500, { r: 2.5, sw: 1.5 }) + `<circle cx="12.5" cy="12.5" r="2.8" fill="${P.branco}"/>` + barras(19, 12.5, 1, 22, { cor: P.branco, alfa: 0.95, esp: 3 }) + barras(11, 22, 2, 30, { cor: P.branco, alfa: 0.95, esp: 3, gap: 7 }),
  },
  enviado: { bg: P.salvia100, svg: () => check(S.w / 2, S.h / 2, 12) },
  pronto: {
    bg: P.mostarda,
    svg: () => {
      const cx = S.w / 2;
      const yb = 31;
      let s = `<path d="M${cx - 13} ${yb}C${cx - 13} ${yb - 11} ${cx - 7} ${yb - 16} ${cx} ${yb - 16}C${cx + 7} ${yb - 16} ${cx + 13} ${yb - 11} ${cx + 13} ${yb}Z" fill="${P.branco}" ${st()}/>`;
      s += caixa(cx - 15, yb, 30, 4, C, { r: 1.5, sw: 0 }) + caixa(cx - 2.5, yb - 20, 5, 4, C, { r: 1, sw: 0 });
      s += `<path d="M${cx - 19} ${yb - 18}l-4 -3M${cx + 19} ${yb - 18}l4 -3" ${st()}/>`;
      return s;
    },
  },
  pix: {
    bg: P.branco,
    svg: () => {
      const cell = 5.4;
      const qx = S.w / 2 - (5 * cell) / 2;
      let s = "";
      QR.forEach((row, j) => row.forEach((v, i) => v && (s += `<rect x="${n(qx + i * cell + 0.35)}" y="${n(5 + j * cell + 0.35)}" width="${n(cell - 0.7)}" height="${n(cell - 0.7)}" rx="0.8" fill="${C}"/>`)));
      return s + caixa(S.w / 2 - 12, 35, 24, 5, P.salvia, { r: 2.5, sw: 0 });
    },
  },
  pago: { bg: P.salvia100, svg: () => check(S.w / 2, S.h / 2, 12) },
};

function tela(face) {
  if (!face) face = { de: "inicio" };
  const A = FACES[face.de] || FACES.inicio;
  const B = face.para ? FACES[face.para] : null;
  const t = clamp01(face.t || 0);
  let s;
  if (!B || t <= 0) s = `<rect width="${S.w}" height="${S.h}" fill="${A.bg}"/>` + A.svg();
  else if (t >= 1) s = `<rect width="${S.w}" height="${S.h}" fill="${B.bg}"/>` + B.svg();
  else s = cuboChapado(S.w, S.h, t, { faceSai: () => A.svg(), faceEntra: () => B.svg(), fundoSai: A.bg, fundoEntra: B.bg });
  return `<g transform="translate(${S.x} ${S.y})">${s}</g>`;
}

export function objetos(e) {
  let s = caixa(46, 3, 28, 13, P.branco, { r: 1.5, sw: SD }); // bobina
  s += caixa(24, 9, 72, 130, C, { r: 10 });
  s += tela(e.face);
  for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) s += `<circle cx="${42 + c * 18}" cy="${73 + r * 11}" r="3.8" fill="${P.marfim}"/>`;
  const t = clamp01(e.toque || 0);
  const down = t > 0.5 && t < 0.9 ? 1.2 : 0;
  s += caixa(35, 95, 14, 7.5, P.terracota, { r: 3.75, sw: 0 }) + caixa(53, 95, 14, 7.5, P.mostarda, { r: 3.75, sw: 0 }) + caixa(71, 95 + down, 14, 7.5, P.salvia, { r: 3.75, sw: 0 });
  return s;
}

/** a luva do Rafa (pele terracota900, manga branca) vem da direita e aperta a tecla verde */
export function pessoas(e) {
  const t = clamp01(e.toque || 0);
  if (t <= 0.001 || t >= 0.999) return "";
  const k = Math.sin(Math.PI * t);
  const hx = lerp(138, 80, k);
  const hy = lerp(116, 99, k);
  const d = `M${n(hx + 34)} ${n(hy + 26)}Q${n(hx + 16)} ${n(hy + 16)} ${n(hx + 5)} ${n(hy + 2)}`;
  let s = `<path d="${d}" fill="none" stroke="${C}" stroke-width="${14 + 4.5}" stroke-linecap="round"/>`;
  s += `<path d="${d}" fill="none" stroke="${P.branco}" stroke-width="14" stroke-linecap="round"/>`;
  s += `<ellipse cx="${n(hx)}" cy="${n(hy)}" rx="9" ry="7.5" fill="${P.terracota900}" ${st()} transform="rotate(-35 ${n(hx)} ${n(hy)})"/>`;
  return s;
}
