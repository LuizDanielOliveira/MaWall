/**
 * O relógio do turno — a ponta esquerda da linha do pedido. Mostrador branco num aro mostarda200
 * (um tom abaixo: não disputa com as comandas), 12 marcas, o ponteiro das horas parado nas 8 (20 h)
 * e o dos minutos andando com o turno. Atrás do ponteiro cresce um SETOR mostarda a partir das 12:
 * o tempo decorrido do turno, que se lê a 0,3 de escala (um ponteiro que salta 4 minutos não se
 * lê). No recolhimento o setor recolhe: o laço não "volta no tempo" de repente.
 *
 *   relogio({ cx, cy, r, minutos, pulso }) → SVG absoluto
 */
import { PALETTE as P, STROKE } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { n, tf } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";

const C = P.carvao;

export function relogio({ cx, cy, r = 46, minutos = 0, horas = 8, pulso = 1 }) {
  const rf = r - 8;
  let s = "";
  s += `<rect x="${n(cx - 5)}" y="${n(cy - r - 7)}" width="10" height="9" rx="2" fill="${C}"/>`;
  s += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${P.mostarda200}" stroke="${C}" stroke-width="${STROKE.contorno}"/>`;
  s += `<circle cx="${cx}" cy="${cy}" r="${rf}" fill="${P.branco}" stroke="${C}" stroke-width="${STROKE.detalhe}"/>`;
  // setor do tempo decorrido (das 12 ao ponteiro dos minutos)
  const m = Math.max(0, Math.min(59.999, minutos));
  if (m > 0.05) {
    const rs = rf - 2.5;
    const a = (m * 6 * Math.PI) / 180;
    const ex = cx + rs * Math.sin(a);
    const ey = cy - rs * Math.cos(a);
    s += `<path d="M${cx} ${cy}V${n(cy - rs)}A${n(rs)} ${n(rs)} 0 ${m > 30 ? 1 : 0} 1 ${n(ex)} ${n(ey)}Z" fill="${P.mostarda}"/>`;
  }
  for (let i = 0; i < 12; i++) {
    const a = (i * 30 * Math.PI) / 180;
    const big = i % 3 === 0;
    const r0 = rf - (big ? 9 : 5.5);
    const r1 = rf - 3;
    s += `<path d="M${n(cx + r0 * Math.sin(a))} ${n(cy - r0 * Math.cos(a))}L${n(cx + r1 * Math.sin(a))} ${n(cy - r1 * Math.cos(a))}" stroke="${C}" stroke-width="${big ? 2.6 : 1.6}" stroke-linecap="round"/>`;
  }
  const hand = (deg, len, w, back = 5) => {
    const a = (deg * Math.PI) / 180;
    return `<path d="M${n(cx - back * Math.sin(a))} ${n(cy + back * Math.cos(a))}L${n(cx + len * Math.sin(a))} ${n(cy - len * Math.cos(a))}" stroke="${C}" stroke-width="${w}" stroke-linecap="round"/>`;
  };
  s += hand(horas * 30, rf * 0.52, 4.6);
  s += hand(m * 6, rf * 0.82, 3);
  s += `<circle cx="${cx}" cy="${cy}" r="3.8" fill="${P.terracota}" stroke="${C}" stroke-width="1.5"/>`;
  const t = tf.scaleAbout(cx, cy, pulso);
  return t ? `<g transform="${t}">${s}</g>` : s;
}
