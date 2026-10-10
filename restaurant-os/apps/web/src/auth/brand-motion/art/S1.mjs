/**
 * A1 — S1, a cena do Salão (192×240, canto TL com o arco r 48 e o colchete).
 * Elevação frontal com chão: garçom (bandeja erguida → pousada), mesa de dois
 * com a plaquinha de status, cliente sentado que ergue a mão, luminária
 * pendente mostarda (pende do colchete da marca).
 *
 * Camadas (o renderizador anima a entrada/saída de cada uma, 03 §4 Q05):
 *   chao, objetos (mesa, cadeira, plaquinha), suspensos (luminária),
 *   pessoas (garçom, cliente). Coordenadas locais da janela.
 *
 * Estado (números 0–1 ou graus; ESTADO traz o repouso):
 *   bandeja   0 erguida → 1 pousada na mesa (pivô no ombro; Q10)
 *   mao       0 mão no tampo → 1 erguida (o chamado; Q07)
 *   luminaria graus de balanço, ±2 (pivô no teto; Q07)
 *   status    cor da plaquinha da mesa (= s2.status da mesa 2: pedra → terracota → mostarda → salvia)
 *   idPrefix  prefixo dos ids (prancha com várias cópias)
 *
 * Zona livre: nada essencial na faixa de 9 px sob o colchete (x 0–104 no
 * topo, y 0–96 na esquerda) nem dentro do arco r 48.
 */
import { PALETTE as P, ink, STROKE } from "../style.js";
import { WINDOW_FILL } from "../layout-final.mjs";
import { C, SW, SD, n, st, grupo, caixa, circulo, lerp } from "./util.mjs";
import { pessoa, cadeira, ELENCO, OBJETOS } from "./pessoa.mjs";

export const id = "S1";
export const w = 192;
export const h = 240;
export const CHAO = 38; // faixa de chão (terracota200)
const G = h - CHAO; // 202: topo do chão

export const ESTADO = Object.freeze({ bandeja: 0, mao: 0, luminaria: 0, status: P.pedra });
export const PARAMS = Object.freeze({
  bandeja: "0 erguida → 1 pousada na mesa (pivô no ombro)",
  mao: "0 mão no tampo → 1 erguida (cliente chama)",
  luminaria: "graus, ±2 (pivô no teto, x 128)",
  status: "cor da plaquinha (pedra | terracota | mostarda | salvia)",
});

/* geometria da cena (exportada para quem anima/prova) */
// O garçom fica À FRENTE da ponta da mesa (base 226 × 212): só assim o braço
// (2,9 H) alcança o tampo sem dobrar o tronco. A luminária pende do lado do
// cliente para não cruzar a bandeja erguida.
export const GEO = Object.freeze({
  garcom: { x: 46, base: 226, H: 20 },
  cliente: { x: 150, base: 212, H: 20 },
  mesa: { cx: 86, topo: 140, base: 212, w: 64 },
  luminaria: { x: 138, fio: 30, w: 36, h: 28 },
  plaquinha: 106,
  bandejaPousada: { x: 80, y: 140 },
  maoNoTampo: { x: 121, y: 135 },
});

const est = (e) => ({ ...ESTADO, ...(e || {}) });

export function chao(e) {
  e = est(e);
  return grupo(e, "s1.chao", `<rect x="0" y="${G}" width="${w}" height="${CHAO}" fill="${WINDOW_FILL.S1.chao}" stroke="${ink("janela")}" stroke-width="${STROKE.janela}"/>`);
}

export function objetos(e) {
  e = est(e);
  const m = GEO.mesa;
  const L = m.cx - m.w / 2;
  // mesa de pé central: tampo branco, coluna e base carvão
  let mesa = "";
  mesa += caixa(m.cx - 2.5, m.topo + 6, 5, m.base - m.topo - 9, C, { sw: 0 });
  mesa += caixa(m.cx - 12, m.base - 4, 24, 5, C, { r: 2.5, sw: 0 });
  mesa += caixa(L, m.topo, m.w, 8, P.branco, { r: 3 });
  // plaquinha da mesa: tenda branca com o ponto de status (ecoa S2)
  const px = GEO.plaquinha;
  const pl = `<path d="M${px - 6} ${m.topo}L${px - 2} ${m.topo - 15}H${px + 2}L${px + 6} ${m.topo}Z" fill="${P.branco}" ${st()}/>` + circulo(px, m.topo - 7.5, 2.6, e.status, SD);
  const cad = cadeira({ x: GEO.cliente.x, base: GEO.cliente.base, H: GEO.cliente.H, lado: -1, estado: e, id: "s1.cadeira" });
  return grupo(e, "s1.objetos", cad + grupo(e, "s1.mesa", mesa) + grupo(e, "s1.plaquinha", pl));
}

export function suspensos(e) {
  e = est(e);
  const l = GEO.luminaria;
  const y0 = l.fio;
  const x = l.x;
  let s = `<path d="M${x} 0V${y0 + 2}" fill="none" ${st(SD)}/>`;
  s += caixa(x - 4, y0 - 2, 8, 6, C, { r: 1.5, sw: 0 });
  // cúpula em sino, lâmpada aparecendo embaixo
  const yb = y0 + l.h;
  const hw = l.w / 2;
  s += `<path d="M${x - 3.5} ${yb}a3.5 3.5 0 0 0 7 0" fill="${P.mostarda200}" ${st(SD)}/>`;
  s += `<path d="M${x - hw} ${yb}C${x - hw} ${y0 + 8} ${x - 9} ${y0 + 2} ${x} ${y0 + 2}C${x + 9} ${y0 + 2} ${x + hw} ${y0 + 8} ${x + hw} ${yb}Z" fill="${P.mostarda}" ${st()}/>`;
  s += `<path d="M${x - hw + 3} ${yb - 6}H${x + hw - 3}" fill="none" ${st(SD)}/>`;
  return grupo(e, "s1.luminaria", s, `transform="rotate(${n(e.luminaria)} ${x} 0)"`);
}

export function pessoas(e) {
  e = est(e);
  const gc = GEO.garcom;
  const cl = GEO.cliente;
  const garcom = pessoa({
    x: gc.x,
    base: gc.base,
    H: gc.H,
    lado: 1,
    cores: ELENCO.garcom,
    pose: { tipo: "emPe", bandeja: e.bandeja, alvoPousada: GEO.bandejaPousada, inclinaCabeca: lerp(0, 4, e.bandeja) },
    segura: { frente: OBJETOS.bandeja(true) },
    estado: e,
    id: "s1.garcom",
  });
  // cliente: da mão no tampo (IK) até o braço erguido; inclina a cabeça para cima ao chamar
  const cliente = pessoa({
    x: cl.x,
    base: cl.base,
    H: cl.H,
    lado: -1,
    cores: ELENCO.cliente,
    pose: { tipo: "sentado", frente: { alvo: GEO.maoNoTampo }, frenteMix: { para: { a1: 132, a2: 30 }, t: e.mao }, inclinaCabeca: lerp(0, -4, e.mao) },
    estado: e,
    id: "s1.cliente",
  });
  return grupo(e, "s1.pessoas", cliente + garcom);
}

export const camadas = Object.freeze({ chao, objetos, suspensos, pessoas, porta: () => "" });

/** Todas as camadas na ordem de pintura (sem fundo nem moldura: isso é do renderizador). */
export function render(e) {
  return chao(e) + objetos(e) + suspensos(e) + pessoas(e);
}

export default { id, w, h, CHAO, ESTADO, PARAMS, GEO, camadas, render };
