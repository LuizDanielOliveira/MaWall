/**
 * Caixa (212 × 264, fundo branco, balcão pedra). "A mesa fecha. O giro continua." No balcão, o
 * monitor do caixa: à esquerda o gráfico do caixa do dia (a última barra sobe quando o Pix da
 * Mesa 12 entra), à direita o mapa das mesas (o ponto da Mesa 12 passa de terracota, ocupada, a
 * sálvia, liberada). Ao lado, a impressora solta o comprovante com o ✓.
 *
 * Estado:  sobe 0..1 a barra do dia cresce;  libera 0..1 a Mesa 12 fica livre;  nota 0..1 o comprovante sai
 */
import { PALETTE as P, STROKE } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { inkOver, mixColor } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { C, SD, n, st, caixa, circulo, barras, clamp01, lerp } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/art/util.mjs";

export const w = 212;
export const h = 264;
export const fundo = P.branco;
export const TOPO = 210;

export function chao() {
  const t = TOPO;
  let s = `<rect x="-2" y="${t + 6}" width="${w + 4}" height="${h - t}" fill="${P.pedra}"/>`;
  s += `<path d="M-2 ${t + 6}H${w + 2}" stroke="${inkOver(0.55, P.pedra)}" stroke-width="${STROKE.janela}"/>`;
  s += `<rect x="-2" y="${t}" width="${w + 4}" height="6" fill="${P.marfim}" stroke="${C}" stroke-width="${SD}"/>`;
  return s;
}

export function objetos(e) {
  const sobe = clamp01(e.sobe || 0);
  const libera = clamp01(e.libera || 0);
  const nota = clamp01(e.nota || 0);
  let s = "";
  // monitor no pé
  s += caixa(74, 168, 16, TOPO - 168, C, { sw: 0 }) + caixa(56, TOPO - 6, 52, 7, C, { r: 3, sw: 0 });
  s += caixa(18, 44, 128, 128, C, { r: 9 });
  const sx = 25;
  const sy = 51;
  s += caixa(sx, sy, 114, 114, P.salvia100, { r: 3, sw: 0 });
  s += barras(sx + 8, sy + 10, 1, 40, { esp: 3.5 });
  // gráfico do caixa do dia: 4 barras fixas e a última que sobe
  const base = sy + 66;
  [22, 32, 26, 38].forEach((hh, i) => (s += caixa(sx + 9 + i * 13, base - hh, 9, hh, P.mostarda200, { r: 1.5, sw: SD })));
  const hb = lerp(18, 50, sobe);
  s += caixa(sx + 9 + 4 * 13, base - hb, 9, hb, mixColor(P.mostarda200, P.mostarda, sobe), { r: 1.5, sw: SD });
  s += `<path d="M${sx + 6} ${base + 0.5}H${sx + 78}" stroke="${C}" stroke-width="${SD}"/>`;
  // mapa das mesas: 2 × 2, a Mesa 12 em cima à direita
  const mx = sx + 10;
  const my = base + 12;
  const dots = [P.salvia, null, P.terracota, P.mostarda];
  for (let i = 0; i < 4; i++) {
    const x = mx + (i % 2) * 48;
    const y = my + Math.floor(i / 2) * 16;
    s += caixa(x, y, 40, 11, P.branco, { r: 2, sw: SD });
    const cor = dots[i] || mixColor(P.terracota500, P.salvia, libera);
    const k = i === 1 ? 1 + 0.35 * Math.sin(Math.PI * libera) : 1;
    s += circulo(x + 7, y + 5.5, 3 * k, cor, 0);
    s += barras(x + 15, y + 5.5, 1, 18, { esp: 2.5 });
  }
  // impressora e o comprovante
  const px = 156;
  const ph = 26 + 30 * nota;
  if (nota > 0.01) {
    const top = TOPO - 30 - ph + 6;
    let d = `M${px + 6} ${TOPO - 28}V${n(top)}`;
    const x1 = px + 38;
    const tw = 32 / 6;
    for (let i = 0; i < 6; i++) d += `L${n(px + 6 + tw * (i + 0.5))} ${n(top - 3)}L${n(px + 6 + tw * (i + 1))} ${n(top)}`;
    d += `V${TOPO - 28}Z`;
    s += `<path d="${d}" fill="${P.branco}" ${st(SD)}/>`;
    s += barras(px + 12, top + 8, 2, 18, { esp: 2.5, gap: 6 });
    if (nota > 0.6) {
      const k = (nota - 0.6) / 0.4;
      s += circulo(px + 22, top + 26, 7 * k, P.salvia800, SD);
      if (k > 0.5) s += `<path d="M${px + 18.5} ${top + 26}L${px + 21} ${top + 28.5}L${px + 25.8} ${top + 23.5}" fill="none" stroke="${P.branco}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;
    }
  }
  s += caixa(px, TOPO - 30, 50, 30, C, { r: 5 });
  s += caixa(px + 6, TOPO - 33, 38, 5, P.pedra, { r: 2, sw: SD });
  s += `<circle cx="${px + 40}" cy="${TOPO - 18}" r="2.6" fill="${nota > 0 && nota < 1 ? P.mostarda : P.pedra}"/>`;
  return s;
}
