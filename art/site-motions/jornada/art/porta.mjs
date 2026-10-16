/**
 * Porta da casa da Marina (264 × 396, fachada terracota100, calçada pedra). O fim do delivery
 * #232: a fachada com cornija, a porta sálvia escura com puxador mostarda, a arandela, a janela com
 * um vaso, a planta na calçada. O entregador Leo chega pela direita com a sacola (a mesma do passe,
 * com a etiqueta sálvia do #232), a porta abre, a Marina aparece, as mãos se encontram e a sacola
 * passa; a Marina ergue a sacola. Cabeça dos bonecos: 25.
 *
 * Estado (e.ctx = recortes da camada):
 *   abre     0 fechada → 1 aberta
 *   entrega  0 → 1 os braços vão ao ponto de encontro e voltam; a sacola troca de mão no meio
 *   ergue    0 → 1 a Marina abraça a sacola junto ao peito e o Leo acena
 *   chega    (no filme: o Leo entra pela direita deslizando, com a varredura do motor)
 */
import { PALETTE as P, STROKE } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { inkOver, mixColor } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { pessoa, ELENCO } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/art/pessoa.mjs";
import { C, SD, n, st, caixa, circulo, clamp01, lerp } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/art/util.mjs";
import { TICKET_D } from "./comanda.mjs";

export const w = 264;
export const h = 396;
export const G = 350;
export const fundo = P.terracota100;
const H = 25;

export const GEO = Object.freeze({
  porta: { x: 84, y: 112, w: 84, h: G - 112 },
  cliente: { x: 136, base: 370 },
  motoboy: { x: 232, base: 374 },
  encontro: { x: 184, y: 268 },
  janela: { x: 188, y: 120, w: 62, h: 76 },
});

export function chao() {
  let s = `<rect x="-2" y="${G}" width="${w + 4}" height="${h - G + 2}" fill="${P.pedra}"/>`;
  s += `<path d="M-2 ${G}H${w + 2}" stroke="${inkOver(0.55, P.pedra)}" stroke-width="${STROKE.janela}"/>`;
  // juntas da calçada
  s += `<path d="M58 ${G}V${h}M200 ${G}V${h}" stroke="${inkOver(0.25, P.pedra)}" stroke-width="${SD}"/>`;
  return s;
}

function beiral() {
  // cornija: faixa terracota200 com friso, sem telhado (a janela é um recorte da fachada)
  let s = `<rect x="-2" y="-2" width="${w + 4}" height="24" fill="${P.terracota200}" stroke="${C}" stroke-width="${STROKE.contorno}"/>`;
  s += `<path d="M-2 14H${w + 2}" stroke="${C}" stroke-width="${SD}"/>`;
  return s;
}

function janelaCasa() {
  const { x, y, w: jw, h: jh } = GEO.janela;
  let s = caixa(x, y, jw, jh, P.branco, { r: 2 });
  s += caixa(x + 6, y + 6, jw - 12, jh - 16, P.salvia100, { sw: STROKE.detalhe });
  s += `<path d="M${x + jw / 2} ${y + 6}V${y + jh - 10}M${x + 6} ${y + (jh - 10) / 2 + 3}H${x + jw - 6}" stroke="${C}" stroke-width="${SD}"/>`;
  s += caixa(x - 4, y + jh - 10, jw + 8, 7, P.marfim, { r: 1.5 });
  // vaso no parapeito
  const vx = x + 15; // o vaso fica do lado esquerdo do parapeito (o capacete do Leo passa à direita)
  const vy = y + jh - 10;
  s += `<path d="M${vx} ${vy - 8}C${vx - 2} ${vy - 22} ${vx - 11} ${vy - 26} ${vx - 13} ${vy - 26}C${vx - 13} ${vy - 18} ${vx - 7} ${vy - 10} ${vx} ${vy - 8}Z" fill="${P.salvia}" ${st(1.5)}/>`;
  s += `<path d="M${vx + 1} ${vy - 8}C${vx + 2} ${vy - 22} ${vx + 9} ${vy - 29} ${vx + 13} ${vy - 29}C${vx + 13} ${vy - 20} ${vx + 7} ${vy - 10} ${vx + 1} ${vy - 8}Z" fill="${P.salvia800}" ${st(1.5)}/>`;
  s += `<path d="M${vx - 7} ${vy - 10}H${vx + 7}L${vx + 5} ${vy}H${vx - 5}Z" fill="${P.terracota200}" ${st(1.5)}/>`;
  return s;
}

function planta() {
  const x = 44;
  const yb = G + 4;
  let s = "";
  for (const [dx, hh, cor] of [[-14, 62, P.salvia], [0, 84, P.salvia800], [13, 58, P.salvia]]) {
    s += `<path d="M${x} ${yb - 26}Q${x + dx * 0.4} ${yb - 26 - hh * 0.6} ${x + dx} ${yb - 26 - hh}Q${x + dx * 1.4 + (dx >= 0 ? 8 : -8)} ${yb - 26 - hh * 0.5} ${x} ${yb - 26}Z" fill="${cor}" ${st(1.5)}/>`;
  }
  s += `<path d="M${x - 15} ${yb - 30}H${x + 15}L${x + 11} ${yb}H${x - 11}Z" fill="${P.terracota}" ${st()}/>`;
  s += `<path d="M${x - 15} ${yb - 30}H${x + 15}V${yb - 24}H${x - 15}Z" fill="${P.terracota900}" ${st(1.5)}/>`;
  return s;
}

function arandela() {
  const x = 180;
  const y = 138;
  return caixa(x - 3, y - 4, 6, 18, C, { r: 2, sw: 0 }) + `<path d="M${x - 9} ${y - 4}H${x + 9}L${x + 6} ${y - 22}H${x - 6}Z" fill="${P.mostarda}" ${st()}/>` + caixa(x - 10, y - 26, 20, 5, C, { r: 2, sw: 0 });
}

export function objetos() {
  const d = GEO.porta;
  let s = beiral();
  s += janelaCasa();
  s += arandela();
  s += caixa(46, 150, 22, 15, P.branco, { r: 3, sw: SD }) + circulo(57, 157.5, 3, P.terracota, 0);
  // batente branco + degrau
  s += caixa(d.x - 7, d.y - 7, d.w + 14, d.h + 7, P.branco, { r: 2 });
  s += caixa(d.x - 14, G - 2, d.w + 28, 8, P.marfim, { r: 2 });
  s += planta();
  return s;
}

/** a sacola de papel fechada, com a etiqueta viva, pendurada na mão m (coordenadas locais do corpo) */
function sacolaNaMao(m) {
  const u = m.H;
  const bw = 1.55 * u;
  const bh = 1.5 * u;
  const x = m.x - bw / 2 + 0.05 * u;
  const y = m.y + 0.35 * u;
  let s = `<path d="M${n(x + 0.3 * bw)} ${n(y + 1)}C${n(x + 0.3 * bw)} ${n(m.y - 0.2 * u)} ${n(x + 0.7 * bw)} ${n(m.y - 0.2 * u)} ${n(x + 0.7 * bw)} ${n(y + 1)}" fill="none" ${st(SD)}/>`;
  s += caixa(x, y, bw, bh, P.mostarda200, { r: 1.5 });
  s += caixa(x - 0.5, y, bw + 1, 0.3 * u, mixColor(P.mostarda200, P.mostarda, 0.35), { r: 1.2, sw: SD });
  // a etiqueta do #232 (o bilhete em miniatura, sálvia), a mesma que colou no passe
  s += `<g transform="translate(${n(x + bw / 2)} ${n(y + 0.3 * u + (bh - 0.3 * u) / 2)}) scale(0.24) translate(-60 -24)"><path d="${TICKET_D}" fill="${P.salvia800}" stroke="${C}" stroke-width="7" stroke-linejoin="round"/><circle cx="14.5" cy="24" r="7" fill="${P.branco}"/><path d="M48 17H104M48 31H90" stroke="${P.branco}" stroke-width="8" stroke-linecap="round"/></g>`;
  return s;
}

/** porta + interior + cliente (a folha cobre a cliente quando fechada) */
export function porta(e) {
  const d = GEO.porta;
  const abre = clamp01(e.abre || 0);
  let s = "";
  if (abre > 0.001) {
    // interior aquecido
    s += caixa(d.x, d.y, d.w, d.h, P.mostarda200, { sw: 0 });
    s += `<path d="M${d.x} ${G - 40}H${d.x + d.w}" stroke="${inkOver(0.3, P.mostarda200)}" stroke-width="${SD}"/>`;
    const c = GEO.cliente;
    const ent = clamp01(e.entrega || 0);
    const er = clamp01(e.ergue || 0);
    const tem = ent >= 0.5;
    const alvo = { x: lerp(c.x + 26, GEO.encontro.x, Math.sin(Math.PI * Math.min(1, ent))), y: lerp(c.base - 70, GEO.encontro.y, Math.sin(Math.PI * Math.min(1, ent))) };
    const pose = tem && ent >= 1 ? { tipo: "emPe", frente: { a1: lerp(4, 26, er), a2: lerp(14, 102, er) }, tras: { a1: -8, a2: 22 }, inclinaCabeca: lerp(-2, -7, er), passo: 0.45 } : { tipo: "emPe", frente: { alvo }, tras: { a1: -8, a2: 22 }, inclinaCabeca: -2, passo: 0.45 };
    const cliente = pessoa({
      x: c.x,
      base: c.base,
      H,
      lado: 1,
      cores: { pele: P.terracota900, cabelo: P.carvao, camisa: P.mostarda, calca: P.salvia800, manga: "curta", gola: "camiseta", cabeloEstilo: "cachos" }, // a Marina
      pose,
      segura: tem ? { frente: sacolaNaMao } : {},
    });
    // a Marina fica no vão; o braço sai pela porta para receber
    const box = { x: d.x, y: d.y - 40, w: d.w + 120, h: d.h + 80 };
    s += `<g clip-path="${e.ctx.clipRect(box)}">${cliente}</g>`;
  }
  // a folha da porta (dobradiça à esquerda): abrindo para dentro, a largura projetada encolhe
  const lw = d.w * (1 - 0.8 * abre);
  let leaf = caixa(d.x, d.y, lw, d.h, mixColor(P.salvia800, inkOver(0.35, P.salvia800), abre), { sw: STROKE.contorno });
  if (abre < 0.6) {
    const k = 1 - abre / 0.6;
    const pw = (lw - 20) * 1;
    leaf += `<g opacity="${n(k)}">` + caixa(d.x + 10, d.y + 14, pw, d.h * 0.36, "none", { r: 2, sw: SD, stroke: inkOver(0.5, P.salvia800) }) + caixa(d.x + 10, d.y + 24 + d.h * 0.36, pw, d.h * 0.44, "none", { r: 2, sw: SD, stroke: inkOver(0.5, P.salvia800) }) + "</g>";
    leaf += circulo(d.x + lw - 10, d.y + d.h * 0.52, 4, P.mostarda, SD);
  }
  s += leaf;
  return s;
}

export function pessoas(e) {
  const ch = clamp01(e.chega || 0);
  const sai = clamp01(e.sai || 0);
  if (ch <= 0 || sai >= 1) return "";
  const m = GEO.motoboy;
  const ent = clamp01(e.entrega || 0);
  const tem = ent < 0.5;
  const reach = Math.sin(Math.PI * Math.min(1, ent));
  const alvo = { x: lerp(m.x - 18, GEO.encontro.x, reach), y: lerp(m.base - 62, GEO.encontro.y, reach) };
  // entregue: o Leo acena (a mão aberta sobe ao lado do capacete)
  const tchau = ent >= 1 ? clamp01(e.ergue || 0) : 0;
  const frente = tchau > 0 ? { a1: lerp(12, 146, tchau), a2: lerp(22, 30, tchau) } : { alvo };
  return pessoa({
    x: m.x,
    base: m.base,
    H,
    lado: -1,
    cores: { ...ELENCO.entregador },
    pose: { tipo: "emPe", frente, tras: { a1: -10, a2: 20 }, inclinaCabeca: 3, passo: 0.5, maoAberta: tchau > 0.5 },
    segura: tem ? { frente: sacolaNaMao } : {},
  });
}
