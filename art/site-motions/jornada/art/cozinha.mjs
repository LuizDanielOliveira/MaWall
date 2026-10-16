/**
 * Cozinha — as três praças (340 × 384, fundo mostarda100, chão mostarda200 de 46 px). "Um pedido.
 * Três praças. Um só ritmo." Da esquerda para a direita:
 *   GRELHA      o cozinheiro (dólmã, touca, avental terracota) vira os dois burgers na chapa com a
 *               espátula; coifa por cima
 *   FRITADEIRA  o cesto desce no óleo (bolhas) e sobe pingando quando a fritas fica pronta
 *   BAR         a dispensadora enche o copo
 * Num trilho de comandas na parede, um timer redondo por praça enche no ritmo dela e vira ✓
 * sálvia quando a praça termina (o mesmo tempo dos pedaços do #128 no KDS).
 * O braço de trás do cozinheiro fica em repouso (a versão anterior erguia a 152° e a luva saía
 * da touca como uma pena: defeito da crítica, art/cozinha.mjs:136).
 *
 * Estado:
 *   tempo   [g, f, b] 0..1 o tempo de cada praça (1 = pronto)
 *   ativo   0..1 a cozinha trabalhando (calor da chapa, bolhas)
 *   vira    0..1 → 0 o gesto da espátula; viraA, viraB 0..1 os burgers virando
 *   cesto   0 em cima → 1 no óleo
 *   copo    0 vazio → 1 cheio (com o fio da bebida enquanto enche)
 *   fase    0..1 fase dos micro-laços (calor, bolhas)
 */
import { PALETTE as P, STROKE } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { inkOver } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { pessoa, ELENCO } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/art/pessoa.mjs";
import { C, SW, SD, n, st, caixa, circulo, clamp01, lerp } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/art/util.mjs";
import { PRACAS } from "./kds.mjs";

export const w = 340;
export const h = 384;
export const G = 338;
export const fundo = P.mostarda100;
const H = 25;

export const GEO = Object.freeze({
  cozinheiro: { x: 56, base: 358 },
  chapa: { x0: 92, x1: 198, topo: 252 },
  burgers: [124, 166],
  fritadeira: { x0: 212, x1: 270, topo: 262 },
  bar: { x0: 282, x1: 344, topo: 250, bocal: { x: 318, y: 214 } },
  trilho: { y: 108, x0: 96, x1: 338 },
  timers: [145, 241, 313],
  espatula: { repouso: { x: 102, y: 238 }, alto: { x: 122, y: 222 } },
});

export function chao() {
  return `<rect x="-2" y="${G}" width="${w + 4}" height="${h - G + 2}" fill="${P.mostarda200}"/><path d="M-2 ${G}H${w + 2}" stroke="${inkOver(0.55, P.mostarda200)}" stroke-width="${STROKE.janela}"/>`;
}

/** timer de praça pendurado no trilho: setor na cor da praça; pronto = disco sálvia com ✓ */
function timer(cx, cy, t, cor) {
  const r = 14;
  let s = `<path d="M${cx} ${GEO.trilho.y + 2}V${cy - r}" stroke="${C}" stroke-width="${SD}"/>`;
  if (t >= 1) {
    s += circulo(cx, cy, r, P.salvia, SW);
    s += `<path d="M${cx - 6.5} ${cy + 0.5}L${cx - 2} ${cy + 5}L${cx + 7} ${cy - 4.5}" fill="none" stroke="${P.branco}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`;
    return s;
  }
  s += circulo(cx, cy, r, P.branco, SW);
  if (t > 0.005) {
    const R = r - 3.5;
    const a = Math.min(t, 0.9999) * 2 * Math.PI;
    s += `<path d="M${cx} ${cy}V${n(cy - R)}A${R} ${R} 0 ${t > 0.5 ? 1 : 0} 1 ${n(cx + R * Math.sin(a))} ${n(cy - R * Math.cos(a))}Z" fill="${cor}"/>`;
  }
  s += `<circle cx="${cx}" cy="${cy}" r="2.2" fill="${C}"/>`;
  return s;
}

function burger(cx, topo, vira) {
  const v = clamp01(vira);
  const up = 16 * Math.sin(Math.PI * v);
  const sy = Math.max(0.12, Math.abs(Math.cos(Math.PI * v)));
  const y = topo - 5 - up;
  const body = caixa(-13, -4.5, 26, 9, P.terracota900, { r: 4.5 }) + `<path d="M-8 -1.5H8" stroke="${P.terracota}" stroke-width="1.5" stroke-linecap="round"/>`;
  return `<g transform="translate(${n(cx)} ${n(y)}) scale(1 ${n(sy)})">${body}</g>`;
}

function calor(x, base, fase, k) {
  if (k <= 0.01) return "";
  let s = "";
  [-8, 6].forEach((dx, i) => {
    const f = (fase + i * 0.5) % 1;
    const a = f < 0.5 ? 0 : (f - 0.5) / 0.5;
    const b = f < 0.5 ? f / 0.5 : 1;
    if (b - a < 0.2) return;
    const y = base - f * 5;
    s += `<path d="M${x + dx} ${n(y)}c-4 -2 -4 -6 0 -8s4 -6 0 -8" pathLength="1" stroke-dasharray="${n(b - a)} 2" stroke-dashoffset="${n(-a)}" fill="none" ${st(SD)} stroke-opacity="${n(k * (f < 0.5 ? 0.8 : 0.8 - 0.6 * a))}"/>`;
  });
  return s;
}

export function objetos(e) {
  const tempo = e.tempo || [0, 0, 0];
  const fase = e.fase || 0;
  const ativo = clamp01(e.ativo || 0);
  const g = GEO;
  let s = "";
  // coifa sobre a grelha
  s += caixa(118, -2, 20, 66, P.marfim);
  s += `<path d="M${88} 64H${168}L${184} 92H${72}Z" fill="${P.marfim}" ${st()}/>`;
  s += caixa(70, 92, 116, 6, P.pedra, { r: 1.5, sw: SD });
  // trilho de comandas com os 3 timers
  const tr = g.trilho;
  s += caixa(tr.x0, tr.y - 3, tr.x1 - tr.x0, 6, C, { r: 3, sw: 0 });
  PRACAS.forEach((p, i) => (s += timer(g.timers[i], tr.y + 30, tempo[i], p.cor)));
  // GRELHA: armário marfim, chapa carvão, dois burgers e o calor
  const c = g.chapa;
  s += caixa(c.x0, c.topo, c.x1 - c.x0, G - c.topo + 8, P.marfim);
  s += caixa(c.x0 + 12, c.topo + 22, c.x1 - c.x0 - 24, 40, P.pedra, { r: 2, sw: SD });
  s += [c.x0 + 14, c.x0 + 26].map((x) => circulo(x, c.topo + 12, 3, P.branco, SD)).join("");
  s += caixa(c.x0 - 3, c.topo - 7, c.x1 - c.x0 + 6, 8, C, { r: 2, sw: 0 });
  g.burgers.forEach((x, i) => (s += burger(x, c.topo - 7, i === 0 ? e.viraA || 0 : e.viraB || 0)));
  s += calor(g.burgers[0], c.topo - 18, fase, ativo * (tempo[0] < 1 ? 1 : 0));
  s += calor(g.burgers[1], c.topo - 18, (fase + 0.33) % 1, ativo * (tempo[0] < 1 ? 1 : 0));
  // FRITADEIRA: corpo pedra, óleo, cesto que desce e sobe, bolhas
  const fr = g.fritadeira;
  const cesto = clamp01(e.cesto || 0);
  const cy = fr.topo - 30 + 30 * cesto;
  s += `<path d="M${fr.x0 + 30} ${n(cy + 4)}L${fr.x0 + 12} ${n(cy - 30)}" stroke="${C}" stroke-width="4" stroke-linecap="round"/>`;
  s += caixa(fr.x0 + 22, cy, 30, 24, P.branco, { r: 3, sw: SD }) + `<path d="M${fr.x0 + 28} ${n(cy + 2)}V${n(cy + 22)}M${fr.x0 + 34} ${n(cy + 2)}V${n(cy + 22)}M${fr.x0 + 40} ${n(cy + 2)}V${n(cy + 22)}M${fr.x0 + 46} ${n(cy + 2)}V${n(cy + 22)}" stroke="${C}" stroke-width="1.2"/>`;
  if (cesto < 0.5) s += [0, 1, 2].map((i) => `<path d="M${fr.x0 + 30 + i * 8} ${n(cy + 25)}v${n(3 + 2 * i)}" stroke="${P.mostarda}" stroke-width="2.4" stroke-linecap="round"/>`).join("");
  s += caixa(fr.x0, fr.topo, fr.x1 - fr.x0, G - fr.topo + 8, P.pedra);
  s += caixa(fr.x0 + 4, fr.topo + 2, fr.x1 - fr.x0 - 8, 9, P.mostarda200, { sw: SD });
  if (cesto > 0.5 && ativo > 0) {
    for (let i = 0; i < 4; i++) {
      const f = (fase * 2 + i / 4) % 1;
      s += `<circle cx="${n(fr.x0 + 12 + i * 11)}" cy="${n(fr.topo + 8 - 6 * f)}" r="${n(1.6 + 1.6 * Math.sin(Math.PI * f))}" fill="${P.branco}" ${st(1.2)}/>`;
    }
  }
  s += caixa(fr.x0 + 10, fr.topo + 26, fr.x1 - fr.x0 - 20, 6, C, { r: 3, sw: 0 });
  // BAR: bancada, dispensadora sálvia e o copo enchendo (e um já cheio)
  const b = g.bar;
  s += caixa(b.x0, b.topo, b.x1 - b.x0 + 6, G - b.topo + 8, P.marfim);
  s += caixa(298, 170, 40, 62, P.salvia800, { r: 4 });
  s += caixa(304, 178, 28, 24, P.branco, { r: 2, sw: SD });
  s += caixa(313, 232, 10, 7, C, { r: 2, sw: 0 });
  const copo = clamp01(e.copo || 0);
  const gx = b.bocal.x;
  const gTop = b.topo - 26;
  s += `<path d="M${gx - 8} ${gTop}H${gx + 8}L${gx + 6.5} ${b.topo}H${gx - 6.5}Z" fill="${P.branco}" ${st(SD)}/>`;
  if (copo > 0.01) {
    const lvl = b.topo - 2 - 21 * copo;
    s += `<path d="M${n(gx - 7.5 + 1.3 * (1 - copo))} ${n(lvl)}H${n(gx + 7.5 - 1.3 * (1 - copo))}L${gx + 6} ${b.topo - 1.5}H${gx - 6}Z" fill="${P.terracota200}"/>`;
    if (copo < 1) s += `<path d="M${gx} 239V${n(lvl)}" stroke="${P.terracota200}" stroke-width="2.6"/>`;
  }
  s += `<path d="M${291 - 7} ${gTop + 2}H${291 + 7}L${291 + 5.5} ${b.topo}H${291 - 5.5}Z" fill="${P.terracota200}" ${st(SD)}/>`;
  return s;
}

/** espátula na mão da frente: cabo e lâmina */
const espatula = (m) => `<path d="M${n(m.x)} ${n(m.y)}L${n(m.x + 20)} ${n(m.y + 6)}" stroke="${C}" stroke-width="3.2" stroke-linecap="round"/>` + caixa(m.x + 18, m.y + 4, 14, 4, P.pedra, { r: 1.5, sw: SD });

export function pessoas(e) {
  const c = GEO.cozinheiro;
  const v = clamp01(e.vira || 0);
  const E = GEO.espatula;
  return pessoa({
    x: c.x,
    base: c.base,
    H,
    lado: 1,
    cores: ELENCO.cozinheiro,
    pose: { tipo: "emPe", frente: { alvo: { x: lerp(E.repouso.x, E.alto.x, v), y: lerp(E.repouso.y, E.alto.y, v) } }, tras: { a1: -6, a2: 24 }, inclinaCabeca: 5 },
    segura: { frente: espatula },
  });
}
