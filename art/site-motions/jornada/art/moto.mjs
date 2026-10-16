/**
 * Moto (288 × 180, fundo salvia100, rua salvia200). A moto e o motoboy do E4 do login (copiados),
 * espelhados para andar para a ESQUERDA (o delivery volta pela rua: moto → mapa → porta) e na
 * escala 1,2 (cabeça ~24). O entregador é o Leo. A moto fica no lugar: quem anda é a rua (faixas) e
 * o fundo (copas a 0,5, prédios a 0,25), devagar: a rua é fundo, a ação é a rota no mapa ao lado.
 * Sem postes (eram o que mais corria). Como a janela está dobrada na emenda, a rua não precisa
 * fechar o laço sozinha.
 *
 * Estado:
 *   faixas    px que a rua já andou
 *   vento     0 → 1 risquinhos atrás do baú
 *   etiqueta  0 → 1 a etiqueta sálvia do #232 aparece no baú (a sacola desceu do passe)
 */
import { PALETTE as P } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { inkOver } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { P as KP, C, n, OUT, DET, WIN, rect, circle, path, tube, arcPath, rad, clamp01, g } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/art/kit-b.mjs";
import { TICKET_D } from "./comanda.mjs";

void KP;
export const w = 288;
export const h = 180;
export const fundo = P.salvia100;
const K = 1.2;
const LW = w / K; // 240: largura local (antes do espelho)
const LH = h / K;
const G = LH - 23; // topo da rua (local)
const DX = 40; // a moto do E4 (x 27–133) desloca para o meio
const COPA_PERIOD = 220;
const INK_BG = inkOver(0.35, P.salvia100); // traço do fundo, mais leve que o da cena

/* ---------------------------------------------------------------- chão --- */

const PREDIO_PERIOD = 100;

/** fundo da rua: prédios baixos (paralaxe 0,25, período 100) */
function predios(off) {
  const shift = (off * 0.25) % PREDIO_PERIOD;
  let s = "";
  for (let k = -1; k <= 4; k++) {
    const x0 = k * PREDIO_PERIOD - shift;
    for (const [dx, bw, bh] of [[4, 38, 48], [52, 40, 66]]) {
      const x = x0 + dx;
      if (x > LW + 4 || x + bw < -4) continue;
      s += rect(x, G - bh, bw, bh, P.salvia200, { stroke: `stroke="${INK_BG}" stroke-width="1.5"` });
      for (let r = 0; r < Math.floor((bh - 14) / 16); r++) for (let c = 0; c < 2; c++) s += `<rect x="${n(x + 9 + c * (bw - 26))}" y="${n(G - bh + 10 + r * 16)}" width="8" height="7" fill="${P.salvia100}"/>`;
    }
  }
  return s;
}

function copas(off) {
  const shift = off * 0.5;
  let s = "";
  for (const [b, hgt, r] of [[30, 44, 8.5], [138, 34, 7.5]]) {
    for (let k = -1; k <= 2; k++) {
      const x = b + k * COPA_PERIOD - (shift % COPA_PERIOD);
      if (x < -20 || x > LW + 20) continue;
      s += path(`M${n(x)} ${n(G)} V${n(G - hgt + 16)}`, "none", OUT) + rect(x - r, G - hgt - 8, 2 * r, hgt - 4, P.salvia, { r });
    }
  }
  return s;
}

function rua(off) {
  const period = 50;
  const o = ((off % period) + period) % period;
  let d = "";
  for (let x = -period - o; x < LW + period; x += period) d += `<rect x="${n(x + 10)}" y="${n(G + 10)}" width="22" height="3" fill="${P.branco}"/>`;
  return rect(-4, G, LW + 8, LH - G + 4, P.salvia200, { stroke: `stroke="none"` }) + `<path d="M-4 ${n(G)} H${n(LW + 4)}" ${WIN}/>` + d;
}

export function chao(e) {
  const off = e.faixas || 0;
  return `<g transform="translate(${w} 0) scale(${-K} ${K})">${predios(off) + copas(off) + rua(off)}</g>`;
}

/* ---------------------------------------------------------------- moto --- */

const RW = { x: 58, y: 121 - 12 };
const FW = { x: 126, y: 121 - 12 };
const WR = 12;

function roda({ x, y }, ang) {
  const raios = [0, 90, 180, 270]
    .map((a) => {
      const t = rad(a + ang);
      return `M${n(x + 2.8 * Math.cos(t))} ${n(y + 2.8 * Math.sin(t))} L${n(x + 7.6 * Math.cos(t))} ${n(y + 7.6 * Math.sin(t))}`;
    })
    .join(" ");
  return circle(x, y, WR, C) + `<circle cx="${x}" cy="${y}" r="7.6" fill="none" stroke="${P.marfim}" stroke-width="1.5"/><path d="${raios}" stroke="${P.marfim}" stroke-width="1.5" stroke-linecap="round"/><circle cx="${x}" cy="${y}" r="2.6" fill="${P.marfim}"/>`;
}

function bau(etq) {
  const x = 30;
  const y = 47;
  const s = 34;
  let b = rect(x, y, s, s, P.terracota900, { r: 3 }) + path(`M${x} ${y + 7} H${x + s}`, "none", DET) + rect(x, y + 15, s, 6, P.mostarda200, { stroke: DET }) + rect(x + s / 2 - 3, y + 3.5, 6, 5, C, { r: 1, stroke: `stroke="none"` });
  const k = clamp01(etq);
  // a etiqueta do pedido (desenhada já espelhada de volta: o ponto fica à esquerda na tela)
  if (k > 0.01) b += `<g transform="translate(${x + s / 2} ${y + 27}) scale(${n(-0.22 * k)} ${n(0.22 * k)}) translate(-60 -24)"><path d="${TICKET_D}" fill="${P.salvia800}" stroke="${C}" stroke-width="7" stroke-linejoin="round"/><circle cx="14.5" cy="24" r="7" fill="${P.branco}"/><path d="M48 17H104M48 31H90" stroke="${P.branco}" stroke-width="8" stroke-linecap="round"/></g>`;
  return b;
}

function moto(e) {
  const corpo = P.marfim;
  // 400 px de rua = 21 quartos de volta (os 4 raios voltam ao mesmo desenho); módulo 90 para o laço fechar byte a byte
  const ang = (((e.faixas || 0) * 189) / 40) % 90;
  let s = "";
  s += roda(RW, ang);
  s += tube(`M${RW.x} ${RW.y} L88 101`, 4, P.pedra);
  s += path(arcPath(RW.x, RW.y, 14.5, 18.5, -168, -78), corpo);
  s += path(`M27 82 H70`, "none", `stroke="${C}" stroke-width="3" stroke-linecap="round"`);
  s += bau(e.etiqueta || 0);
  s += path(`M40 83 H66 V87 H92 L86 97 Q70 99 54 95 L42 89 Z`, corpo);
  s += rect(37.5, 83.5, 6, 5, P.terracota900, { r: 1.5, stroke: `stroke="${C}" stroke-width="1.5"` });
  s += path(`M62 88 Q62 80 68 80 L92 80 Q97 80 97 85 L97 88 Z`, C);
  s += tube(`M96 111 L76 108`, 3.5, P.pedra);
  s += `<rect x="44" y="99" width="34" height="8" rx="4" fill="${P.pedra}" ${OUT} transform="rotate(-9 61 103)"/>`;
  s += rect(82, 93, 23, 19, P.pedra, { r: 4 });
  s += `<path d="M86 99 H101 M86 103.5 H101 M86 108 H101" stroke="${C}" stroke-width="1.5" stroke-linecap="round"/>`;
  s += roda(FW, ang);
  s += tube(`M119 66 L${FW.x} ${FW.y}`, 4.5, P.pedra);
  s += path(arcPath(FW.x, FW.y, 14.5, 18.5, -150, -42), corpo);
  s += path(`M88 91 C88 84 92 78 100 77 L112 76 Q120 76 120 82 L117 89 Q108 93 96 93 Z`, corpo);
  s += path(`M98 80 L113 79`, "none", `stroke="${C}" stroke-width="1.5" stroke-linecap="round"`);
  s += path(`M117 64 L121 53`, "none", `stroke="${C}" stroke-width="1.75" stroke-linecap="round"`);
  s += `<ellipse cx="122" cy="51" rx="4" ry="2.6" fill="${C}" transform="rotate(-20 122 51)"/>`;
  s += path(`M125 66 Q133 67 133 75 Q133 81 126 81 Z`, P.mostarda200);
  s += path(`M110 66 L121 64`, "none", `stroke="${C}" stroke-width="3" stroke-linecap="round"`);
  return s;
}

function motoboy() {
  let s = "";
  s += tube(`M72 82 L99 84.5 L93.5 102`, 9, C);
  s += rect(88.5, 100, 15, 7, C, { r: 3 });
  const B = (t) => [66 + 13 * t, 84 - 41 * t];
  const F = (t) => [89 + 8 * t, 84 - 37 * t];
  const xy = (p) => `${n(p[0])} ${n(p[1])}`;
  const top = [(B(1)[0] + F(1)[0]) / 2, B(1)[1] - 0.5];
  s += path(`M${xy(B(0))} L${xy(B(0.9))} Q${n(B(1)[0] + 1)} ${n(B(1)[1] - 1)} ${xy(top)} Q${xy(F(1))} ${xy(F(0.9))} L${xy(F(0))} Z`, P.terracota);
  s += path(`M${xy(B(0.4))} L${xy(F(0.4))} L${xy(F(0.52))} L${xy(B(0.52))} Z`, P.mostarda200, DET);
  const hx = 95;
  const hy = 30;
  const r = 11;
  s += circle(hx, hy, r, P.mostarda);
  const vx = (y) => hx + Math.sqrt(r * r - (y - hy) ** 2);
  s += path(`M95.5 23.5 L${n(vx(23.5) - 0.8)} 23.5 A${r} ${r} 0 0 1 ${n(vx(34.5) - 0.8)} 34.5 L95.5 34.5 Q93.8 29 95.5 23.5 Z`, C, `stroke="none"`);
  s += path(`M${hx - 10.2} ${hy + 4} Q${hx} ${hy + 8.5} ${hx + 8} ${hy + 7.6}`, "none", DET);
  s += tube(`M88 49 Q97 63 110 66`, 6.6, P.terracota);
  s += `<ellipse cx="111.5" cy="65.5" rx="4.4" ry="3.8" fill="${C}" ${OUT}/>`;
  return s;
}

function vento(k) {
  if (k <= 0.001) return "";
  return `<g opacity="${n(Math.min(1, k))}">${[56, 64, 72].map((y, i) => `<path d="M${n(4 + i * 3)} ${y} H${n(20 - i)}" stroke="${C}" stroke-width="1.5" stroke-linecap="round"/>`).join("")}</g>`;
}

/** caixa do motoboy montado na janela (já espelhado): de onde a borda que o esconde parte */
export const RIDER_BOX = Object.freeze({ x: 90, w: 90 });
const wrap = (body) => `<g transform="translate(${w} 0) scale(${-K} ${K})"><g transform="translate(${DX} ${n(G - 121)})">${body}</g></g>`;

/** a moto (com o baú), espelhada para olhar à esquerda, com a roda na rua */
export function objetos(e) {
  return wrap(moto(e));
}

/** o motoboy montado e o vento (o filme o faz descer da moto e voltar, deslizando pela esquerda) */
export function pessoas(e) {
  return wrap(motoboy() + vento(clamp01(e.vento || 0)));
}

void g;
