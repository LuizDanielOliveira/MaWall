/**
 * As janelas do filme da Sinapse (o restaurante à noite, em pleno turno). Cada cena é uma
 * função PURA do estado e devolve as camadas em coordenadas LOCAIS da janela (origem no canto
 * de cima à esquerda); film.js põe fundo, recorte e moldura (windowSvg do motor).
 *
 *   Salão     salaoCena (336 × 288) e salaoMapa (144 × 144, as mesas vistas de cima)
 *   Cozinha   kds (144 × 144, a tela da cozinha) e cozinhaCena (336 × 240)
 *   Caixa     caixaCena (288 × 288, prateleira, balcão, maquininha) e caixaLista (144 × 96)
 *   Entrega   entregaCena (384 × 288, a rua com a moto) e entregaMapa (144 × 144)
 *
 * Noite: traço creme, fundos e chãos nos tons noturnos; TELAS ACESAS (KDS, maquininha, celular)
 * nas cores do dia com traço carvão. Gente: ./pessoa.mjs (cópia noturna do construtor do login).
 * Ponto de partida de cada cena: as cenas do login (S1, S2, C1, C2, K1, E1, E4), redesenhadas.
 */
import {
  N, D, CREME, CARVAO, SW, SD, n, clamp01, lerp, mix, st, OUT, DET, caixa, circulo, caminho, linha, barras, tubo,
  translate, giraEm, escalaEm, polar, relogio, tinta, tintaDia,
} from "./kit.mjs";
import { pessoa, cadeira, OBJETOS } from "./pessoa.mjs";

/** linha de chão / moldura interna (creme a 0,42, opaca sobre o fundo dado) */
const chaoLinha = (y, w, fundo) => `<path d="M-2 ${n(y)}H${n(w + 2)}" stroke="${tinta(0.55, fundo)}" stroke-width="1.75"/>`;

/* ======================================================================== */
/* SALÃO                                                                     */
/* ======================================================================== */

export const SALAO = Object.freeze({
  w: 336,
  h: 288,
  piso: 244,
  fundo: N.terracota100,
  chao: N.terracota200,
  mesa: Object.freeze({ cx: 236, topo: 184, base: 254, w: 96 }),
  cliente: Object.freeze({ x: 306, base: 254, H: 20 }),
  /** o garçom fica ao lado da mesa (não viaja: #visao já faz "o garçom vai à mesa") */
  garcom: Object.freeze({ x: 168, base: 272, H: 20 }),
  luminaria: Object.freeze({ x: 236, fio: 36, w: 40, h: 28 }),
  janela: Object.freeze({ x: 28, y: 34, w: 84, h: 92 }),
  plaquinha: 258,
  maoNoTampo: Object.freeze({ x: 278, y: 179 }),
  /** a mão da frente segura a maquininha na cintura (2ª crítica, E1: não na altura do rosto) */
  maoMaquininha: Object.freeze({ x: 174, y: 180 }),
  /** a mão de trás do garçom: pendurada (repouso) e pousando o prato na mesa */
  maoRepouso: Object.freeze({ x: 138, y: 199 }),
  maoMesa: Object.freeze({ x: 203, y: 181 }),
  /** onde o prato fica na mesa (centro da base), à direita da maquininha */
  prato: Object.freeze({ x: 213, y: 184 }),
  /** onde o sinal acende (local): sobre a mesa que espera */
  sinal: Object.freeze({ x: 258, y: 132 }),
});

export const COR_GENTE = Object.freeze({
  garcom: { pele: N.terracota900, cabelo: N.papel, camisa: N.salvia, calca: N.papel, sapato: N.papel, avental: N.papel, aventalTipo: "longo", manga: "longa", gola: "camisa", cabeloEstilo: "coque", detalhes: ["gravata", "pano"] },
  cliente: { pele: N.mostarda, cabelo: N.terracota200, camisa: N.terracota500, calca: N.salvia200, sapato: N.papel, manga: "curta", gola: "camiseta", cabeloEstilo: "curto" },
  // dólmã clara (pedra do dia: 11:1 sobre a cozinha) com os botões no escuro; cara mostarda (o
  // terracota200 noturno dava 1,1:1 e a cara sumia)
  cozinheiro: { pele: N.mostarda, cabelo: N.papel, camisa: D.pedra, calca: N.papel, sapato: N.papel, avental: N.terracota, aventalTipo: "cintura", manga: "longa", gola: "dolma", cabeloEstilo: "curto", chapeu: "touca", detalhes: ["dolma"], detalheCor: N.papel },
  gerente: { pele: N.terracota900, cabelo: N.papel, camisa: N.salvia800, calca: N.papel, sapato: N.papel, manga: "longa", gola: "camisa", cabeloEstilo: "rabo" },
});

function janelaNoite(J) {
  // moldura de madeira, vidro escuro da noite, cruzeta, lua crescente e duas estrelas
  const { x, y, w, h } = J;
  const b = 6;
  let s = caixa(x, y, w, h, N.terracota200, { r: 2 });
  s += caixa(x + b, y + b, w - 2 * b, h - 2 * b, N.papel, { sw: SD });
  const mx = x + w / 2;
  const my = y + h * 0.5;
  const cruz = `M${n(mx)} ${n(y + b)}V${n(y + h - b)}M${n(x + b)} ${n(my)}H${n(x + w - b)}`;
  s += `<path d="${cruz}" fill="none" stroke="${CREME}" stroke-width="6.5"/>`;
  s += `<path d="${cruz}" fill="none" stroke="${N.terracota200}" stroke-width="3"/>`;
  // lua no vidro de cima à direita: crescente (círculo menos círculo deslocado)
  const lx = mx + 20;
  const ly = y + 25;
  const r = 9.5;
  s += `<path d="M${n(lx + 2)} ${n(ly - r)}A${r} ${r} 0 1 0 ${n(lx + 2)} ${n(ly + r)}A${n(r * 0.78)} ${n(r * 0.78)} 0 1 1 ${n(lx + 2)} ${n(ly - r)}Z" fill="${D.mostarda200}"/>`;
  s += circulo(x + 22, y + 22, 1.6, CREME, 0) + circulo(x + 26, my + 18, 1.3, CREME, 0) + circulo(mx + 26, my + 26, 1.5, CREME, 0);
  // peitoril
  s += caixa(x - 5, y + h - 1, w + 10, 6, N.terracota200, { r: 1.5 });
  return s;
}

function luminaria(L, ang) {
  const { x, fio, w, h } = L;
  let s = `<path d="M${x} -2V${fio + 2}" fill="none" ${DET}/>`;
  s += caixa(x - 4, fio - 2, 8, 6, N.papel, { r: 1.5, sw: SD });
  const yb = fio + h;
  const hw = w / 2;
  s += `<path d="M${x - 3.5} ${yb}a3.5 3.5 0 0 0 7 0" fill="${D.mostarda200}" ${st(SD)}/>`;
  s += `<path d="M${x - hw} ${yb}C${x - hw} ${fio + 8} ${x - 9} ${fio + 2} ${x} ${fio + 2}C${x + 9} ${fio + 2} ${x + hw} ${fio + 8} ${x + hw} ${yb}Z" fill="${N.mostarda}" ${OUT}/>`;
  s += `<path d="M${x - hw + 3} ${yb - 6}H${x + hw - 3}" fill="none" ${st(SD, N.papel)}/>`;
  return `<g ${giraEm(ang, x, 0) || ""}>${s}</g>`.replace("<g >", "<g>");
}

/**
 * A maquininha do garçom (2ª crítica, E1): a mesma Smart dos filmes da família, copiada do canais
 * (art/site-motions/canais/art/cenas.mjs, "maquininha") e redesenhada na noite, a ~1,0 × 1,5 cabeça:
 * a BOBINA de papel saindo pelo topo (o sinal que nenhum celular tem), o corpo escuro com contorno
 * creme, a tela acesa (cor do dia) e a fileira de TRÊS teclas de cor. A luva segura a lateral
 * esquerda, na cintura, abaixo do peito, e não cobre a fileira de cor.
 * m = { x, y, H } é o pulso (coordenadas locais do corpo, já espelhadas).
 */
function maquininhaGarcom(m) {
  const H = m.H;
  const w = 1.02 * H;
  const h = 1.5 * H;
  const x = m.x + 0.05 * H;
  const y = m.y - 0.95 * H;
  // bobina (papel serrilhado) saindo pelo topo, atrás do corpo
  const bx0 = x + 0.24 * H;
  const bx1 = x + w - 0.24 * H;
  const by = y - 0.24 * H;
  let zig = "M" + n(bx0) + " " + n(y + 2) + "V" + n(by);
  for (let xx = bx0; xx < bx1 - 0.01; ) {
    const nx = Math.min(bx1, xx + 0.18 * H);
    zig += "L" + n((xx + nx) / 2) + " " + n(by - 0.1 * H) + "L" + n(nx) + " " + n(by);
    xx = nx;
  }
  let s = '<path d="' + zig + "V" + n(y + 2) + 'Z" fill="' + D.marfim + '" ' + st(SD) + "/>";
  s += caixa(x, y, w, h, N.papel, { r: 0.18 * H });
  const tx = x + 0.11 * H;
  const ty = y + 0.12 * H;
  const tw = w - 0.22 * H;
  const th = h * 0.6;
  s += caixa(tx, ty, tw, th, D.salvia200, { sw: 0, r: 0.07 * H }); // tela acesa
  s += barras(tx + 0.14 * H, ty + 0.26 * H, 2, tw - 0.3 * H, { cor: tintaDia(0.3, D.salvia200), gap: 0.26 * H, esp: 2 });
  const ky = y + h - 0.22 * H;
  [0.28, 0.5, 0.72].forEach((fx, i) => (s += circulo(x + fx * w, ky, 0.09 * H, [N.terracota, N.mostarda, N.salvia][i], 0)));
  return '<g transform="rotate(-4 ' + n(x + w / 2) + " " + n(y + h / 2) + ')">' + s + "</g>";
}

/** o prato com cloche (louça acesa, cores do dia), apoiado num ponto (centro da base) */
function prato(x, y, H = 20) {
  const w = 1.5 * H;
  let s = `<path d="M${n(x - 0.42 * H)} ${n(y - 0.16 * H)}A${n(0.42 * H)} ${n(0.4 * H)} 0 0 1 ${n(x + 0.42 * H)} ${n(y - 0.16 * H)}Z" fill="${D.pedra}" ${OUT}/>`;
  s += circulo(x, y - 0.62 * H, 0.08 * H, CREME, 0);
  s += caixa(x - w / 2, y - 0.18 * H, w, 0.18 * H, D.marfim, { r: 0.09 * H, sw: SD });
  return s;
}

/**
 * e = { luminaria (graus), mao (0–1, o cliente chama), serve (0–1, a mão de trás leva o prato à mesa e
 *       volta), pousado (o prato já está na mesa), recolhe (0–1, o prato se recolhe no fim), status }
 */
export function salaoCena(e) {
  const S = SALAO;
  const chao = caixa(-2, S.piso, S.w + 4, S.h - S.piso + 2, S.chao, { sw: 0 }) + chaoLinha(S.piso, S.w, S.fundo);
  // mesa de pé central (tampo claro aceso pela luminária), copo, plaquinha com o ponto de status
  const m = S.mesa;
  const L = m.cx - m.w / 2;
  let mesa = "";
  mesa += caixa(m.cx - 2.5, m.topo + 6, 5, m.base - m.topo - 9, CREME, { sw: 0 });
  mesa += caixa(m.cx - 13, m.base - 4, 26, 5, CREME, { r: 2.5, sw: 0 });
  mesa += caixa(L, m.topo, m.w, 8, D.marfim, { r: 3 });
  mesa += caixa(L + 52, m.topo - 13, 8, 13, D.mostarda200, { r: 1.5, sw: SD });
  // o prato que chega (pousado pela mão de trás do garçom) e que se recolhe no fim do laço
  if (e.pousado) {
    const k = 1 - clamp01(e.recolhe);
    if (k > 0.01) mesa += k < 1 ? `<g ${escalaEm(k, S.prato.x, S.prato.y)}>${prato(S.prato.x, S.prato.y)}</g>` : prato(S.prato.x, S.prato.y);
  }
  const px = S.plaquinha;
  const pl = `<path d="M${px - 6} ${m.topo}L${px - 2} ${m.topo - 15}H${px + 2}L${px + 6} ${m.topo}Z" fill="${D.marfim}" ${OUT}/>` + circulo(px, m.topo - 7.5, 2.8, e.status, SD, CARVAO);
  const cad = cadeira({ x: S.cliente.x, base: S.cliente.base, H: S.cliente.H, lado: -1, cor: N.terracota900 });
  const objetos = janelaNoite(S.janela) + cad + mesa + pl;
  const suspensos = luminaria(S.luminaria, e.luminaria);
  // cliente: mão no tampo (IK) → braço erguido (chama); inclina a cabeça para cima
  const cl = S.cliente;
  const cliente = pessoa({
    x: cl.x,
    base: cl.base,
    H: cl.H,
    lado: -1,
    cores: COR_GENTE.cliente,
    pose: { tipo: "sentado", frente: { alvo: S.maoNoTampo }, frenteMix: { para: { a1: 134, a2: 32 }, t: e.mao }, inclinaCabeca: lerp(0, -5, e.mao) },
  });
  // garçom ao lado da mesa: a maquininha junto ao peito; a mão de trás traz o prato e volta vazia
  const g = S.garcom;
  const t = clamp01(e.serve);
  const alvo = { x: lerp(S.maoRepouso.x, S.maoMesa.x, t), y: lerp(S.maoRepouso.y, S.maoMesa.y, t) };
  const comPrato = t > 0.001 && !e.pousado;
  const garcom = pessoa({
    x: g.x,
    base: g.base,
    H: g.H,
    lado: 1,
    cores: COR_GENTE.garcom,
    pose: { tipo: "emPe", frente: { alvo: S.maoMaquininha }, tras: { alvo }, inclina: 3 * t, inclinaCabeca: 5 * t, passo: 0.5 },
    segura: { frente: maquininhaGarcom, tras: comPrato ? (mh) => prato(mh.x + 0.5 * mh.H, mh.y - 0.28 * mh.H) : undefined },
    maoSobreObjeto: true,
  });
  return { chao, objetos, suspensos, pessoas: cliente + garcom };
}

/* -------------------------------------------------------------- o mapa */

export const SALAO_MAPA = Object.freeze({
  w: 144,
  h: 144,
  fundo: N.marfim,
  mesas: Object.freeze([
    { x: 38, y: 38, forma: "redonda" },
    { x: 106, y: 38, forma: "quadrada" },
    { x: 38, y: 106, forma: "quadrada" }, // a mesa que espera (perto da porta do bloco)
    { x: 106, y: 106, forma: "redonda" },
  ]),
  espera: 2,
});

/** e = { status (cor do ponto da mesa que espera), pop (escala do ponto) } */
export function salaoMapa(e) {
  const M = SALAO_MAPA;
  let s = "";
  M.mesas.forEach((m, i) => {
    let t = caixa(m.x - 27, m.y - 7, 10, 14, N.terracota200, { r: 3, sw: SD }) + caixa(m.x + 17, m.y - 7, 10, 14, N.terracota200, { r: 3, sw: SD });
    t += m.forma === "redonda" ? circulo(m.x, m.y, 14, N.branco) : caixa(m.x - 13, m.y - 13, 26, 26, N.branco, { r: 2.5 });
    const cor = i === M.espera ? e.status : N.pedra;
    const r = 5.2 * (i === M.espera ? e.pop : 1);
    t += circulo(m.x, m.y, r, cor, SD);
    s += t;
  });
  // planta no meio, vista de cima
  let pl = circulo(72, 72, 7, N.terracota200, SD);
  for (let i = 0; i < 5; i++) {
    const a = i * 72 - 90;
    const p = polar(72, 72, 5, a);
    pl += `<ellipse cx="${n(p.x)}" cy="${n(p.y)}" rx="5" ry="2.6" transform="rotate(${a} ${n(p.x)} ${n(p.y)})" fill="${N.salvia}" ${st(SD)}/>`;
  }
  return { objetos: s + pl };
}

/* ======================================================================== */
/* COZINHA                                                                   */
/* ======================================================================== */

export const KDS = Object.freeze({
  w: 144,
  h: 144,
  fundo: N.mostarda100,
  monitor: Object.freeze({ x: 10, y: 16, w: 124, h: 92 }),
  cartoes: Object.freeze([18, 55, 92]),
  cy: 34,
  cw: 34,
  ch: 64,
  prateleira: 124,
  atrasado: 1,
  /** sinal (local): no canto do cartão atrasado */
  sinal: Object.freeze({ x: 89, y: 26 }),
});

function cartaoKds(x, y, w, h, faixa, prog, corBarra, { atraso = 0 } = {}) {
  const fundo = mix(D.marfim, D.terracota100, atraso);
  let s = caixa(x, y, w, h, fundo, { r: 2.5, sw: SD, stroke: CARVAO });
  s += `<path d="M${n(x + 0.75)} ${n(y + 11)}V${n(y + 3)}a2.25 2.25 0 0 1 2.25 -2.25H${n(x + w - 3)}a2.25 2.25 0 0 1 2.25 2.25V${n(y + 11)}Z" fill="${faixa}"/>`;
  s += `<path d="M${n(x)} ${n(y + 11)}H${n(x + w)}" stroke="${CARVAO}" stroke-width="${SD}"/>`;
  s += barras(x + 5, y + 20, 3, w - 12, { cor: tintaDia(0.3, fundo), gap: 7, esp: 3 });
  const by = y + h - 9;
  s += `<path d="M${n(x + 5)} ${n(by)}H${n(x + w - 5)}" stroke="${D.pedra}" stroke-width="4" stroke-linecap="round"/>`;
  if (prog > 0.001) s += `<path d="M${n(x + 5)} ${n(by)}H${n(x + 5 + (w - 10) * clamp01(prog))}" stroke="${corBarra}" stroke-width="4" stroke-linecap="round"/>`;
  return s;
}

/**
 * e = { atraso (0 normal → 1 atrasado: faixa e barra terracota), tempo (0–1 barra do cartão
 *       atrasado), base (0–1 avanço das barras dos outros) }
 */
export function kds(e) {
  const K = KDS;
  const prat = caixa(-2, K.prateleira, K.w + 4, K.h - K.prateleira + 2, N.mostarda200, { sw: 0 }) + chaoLinha(K.prateleira, K.w, K.fundo);
  const m = K.monitor;
  let s = "";
  // suporte de teto
  s += caixa(m.x + m.w / 2 - 4, -4, 8, m.y + 6, N.papel, { sw: SD });
  // monitor: corpo escuro, cartões acesos (paleta do dia)
  s += caixa(m.x, m.y, m.w, m.h, N.papel, { r: 7 });
  s += barras(m.x + 9, m.y + 9, 1, 30, { cor: mix(N.papel, D.marfim, 0.45), esp: 3 });
  s += circulo(m.x + m.w - 10, m.y + 9, 2.6, N.mostarda, 0);
  const [x0, x1, x2] = K.cartoes;
  s += cartaoKds(x0, K.cy, K.cw, K.ch, D.salvia, 0.84, D.salvia);
  const faixa = mix(D.mostarda, D.terracota500, e.atraso);
  const barra = mix(D.mostarda, D.terracota500, e.atraso);
  s += cartaoKds(x1, K.cy, K.cw, K.ch, faixa, e.tempo, barra, { atraso: e.atraso });
  s += cartaoKds(x2, K.cy, K.cw, K.ch, D.salvia, 0.3 + 0.1 * e.base, D.salvia);
  return { chao: prat, objetos: s };
}

export const COZINHA = Object.freeze({
  w: 336,
  h: 240,
  piso: 202,
  fundo: N.mostarda100,
  chao: N.mostarda200,
  cozinheiro: Object.freeze({ x: 104, base: 226, H: 20 }),
  fogao: Object.freeze({ x: 146, y: 152, w: 156, base: 212 }),
  boca1: 172,
  boca2: 262,
  grade: 144,
  coifa: Object.freeze({ x0: 150, x1: 262, duto: [196, 214] }),
  pulso: Object.freeze({ x: 137.5, y: 127.5 }),
});

function chamaSvg(cx, yb, forma, k) {
  if (k <= 0.01) return "";
  const hs = forma ? [9, 12, 7] : [7, 12, 9];
  const xs = [-5, 0, 5];
  const pts = xs.map((dx, i) => ({ x: cx + dx, h: hs[i] * k }));
  const d =
    `M${n(cx - 8)} ${n(yb)}` +
    pts
      .map((p, i) => {
        const left = p.x - 3;
        const right = p.x + 3;
        return `${i === 0 ? `Q${n(left - 1)} ${n(yb - p.h * 0.5)} ` : `Q${n(left)} ${n(yb - p.h * 0.35)} `}${n(p.x)} ${n(yb - p.h)}Q${n(right)} ${n(yb - p.h * 0.45)} ${n(i === 2 ? cx + 8 : right + 0.5)} ${n(i === 2 ? yb : yb - p.h * 0.2)}`;
      })
      .join("") +
    "Z";
  let s = `<path d="${d}" fill="${N.mostarda}" ${st(SD)}/>`;
  s += `<path d="M${n(cx - 2.6)} ${n(yb)}Q${n(cx - 2.4)} ${n(yb - 4 * k)} ${n(cx)} ${n(yb - 6.5 * k)}Q${n(cx + 2.4)} ${n(yb - 4 * k)} ${n(cx + 2.6)} ${n(yb)}Z" fill="${D.mostarda200}"/>`;
  return s;
}

function vaporSvg(cx, yb, fase, liga) {
  if (liga <= 0.01) return "";
  let s = "";
  [-7, 0, 7].forEach((dx, i) => {
    const f = (((fase + i / 3) % 1) + 1) % 1;
    const a = f < 0.5 ? 0 : (f - 0.5) / 0.5;
    const b = f < 0.5 ? f / 0.5 : 1;
    if (b - a < 0.18) return;
    const y = yb - f * 6 - (i === 1 ? 3 : 0);
    const x = cx + dx;
    const alfa = liga * (f < 0.5 ? 1 : 1 - 0.75 * a);
    s += `<path d="M${n(x)} ${n(y)}c-5 -2.5 -5 -7.5 0 -10s5 -7.5 0 -10" pathLength="1" stroke-dasharray="${n(b - a)} 2" stroke-dashoffset="${n(-a)}" fill="none" ${st(SW, mix(N.mostarda100, CREME, 0.85 * alfa))}/>`;
  });
  return s;
}

function grade(cx, y) {
  return caixa(cx - 17, y, 34, 4, N.papel, { r: 1.5, sw: SD }) + [-12, 0, 12].map((dx) => caixa(cx + dx - 1.5, y - 3, 3, 4, CREME, { sw: 0 })).join("");
}

/** trilho de comandas na parede (duas comandas acesas) */
function trilho() {
  let s = `<path d="M18 30H92" fill="none" ${st(3, CREME)}/>`;
  for (const [x, h] of [[26, 34], [58, 28]]) {
    s += caixa(x, 31, 24, h, D.marfim, { r: 1.5, sw: SD, stroke: CARVAO });
    s += caixa(x, 31, 24, 7, D.mostarda, { sw: 0 });
    s += barras(x + 5, 45, 2, 13, { cor: tintaDia(0.3, D.marfim), gap: 6, esp: 2.5 });
  }
  return s;
}

/** e = { frigideira (0–1, o lance), pulo (0–1), chama (0–1), chamaForma (0|1), vapor (fase), vaporLiga } */
export function cozinhaCena(e) {
  const K = COZINHA;
  const chao = caixa(-2, K.piso, K.w + 4, K.h - K.piso + 2, K.chao, { sw: 0 }) + chaoLinha(K.piso, K.w, K.fundo);
  const f = K.fogao;
  let fog = "";
  fog += caixa(f.x, f.y, f.w, f.base - f.y, N.branco);
  fog += caixa(f.x - 2, f.y - 4, f.w + 4, 6, N.papel, { r: 1.5, sw: SD });
  fog += [f.x + 12, f.x + 22, f.x + f.w - 22, f.x + f.w - 12].map((x) => circulo(x, f.y + 9, 2.6, N.pedra, SD)).join("");
  fog += caixa(f.x + 16, f.y + 18, f.w - 32, f.base - f.y - 24, N.branco, { r: 2 });
  fog += caixa(f.x + 30, f.y + 23, f.w - 60, 3.5, CREME, { r: 1.75, sw: 0 });
  fog += caixa(f.x + 26, f.y + 31, f.w - 52, 18, D.mostarda200, { r: 2, sw: SD }); // o vidro do forno aceso
  fog += grade(K.boca1, K.grade) + grade(K.boca2, K.grade);
  const px = K.boca2;
  let pan = "";
  pan += `<path d="M${px - 17} ${K.grade - 13}h4 M${px + 13} ${K.grade - 13}h4" stroke="${CREME}" stroke-width="3.4" stroke-linecap="round"/>`;
  pan += caixa(px - 13, K.grade - 17, 26, 16, N.salvia, { r: 2 });
  pan += `<path d="M${px - 13} ${K.grade - 9}H${px + 13}" fill="none" ${st(SD, N.papel)}/>`;
  pan += caixa(px - 15, K.grade - 21, 30, 4.5, N.salvia800, { r: 2 });
  pan += circulo(px, K.grade - 24, 2.6, CREME, 0);
  const objetos = trilho() + fog + chamaSvg(K.boca1, K.grade - 1, e.chamaForma ? 1 : 0, clamp01(e.chama)) + pan + vaporSvg(px, K.grade - 30, e.vapor, clamp01(e.vaporLiga));
  // coifa pendurada pelo duto
  const { x0, x1, duto } = K.coifa;
  let coifa = caixa(duto[0], -2, duto[1] - duto[0], 20, N.pedra);
  coifa += `<path d="M${x0 + 12} 17H${x1 - 12}L${x1} 40H${x0}Z" fill="${N.pedra}" ${OUT}/>`;
  coifa += caixa(x0 - 2, 40, x1 - x0 + 4, 5, N.branco, { r: 1.5, sw: SD });
  coifa += `<path d="M${x0 + 26} 28H${x1 - 26}" fill="none" stroke="${mix(N.pedra, CREME, 0.3)}" stroke-width="${SD}" stroke-linecap="round"/>`;
  const c = K.cozinheiro;
  const p = clamp01(e.frigideira);
  const pulo = e.pulo == null ? p : clamp01(e.pulo);
  const alvo = { x: K.pulso.x, y: K.pulso.y - 6 * p };
  const cozinheiro = pessoa({
    x: c.x,
    base: c.base,
    H: c.H,
    lado: 1,
    cores: COR_GENTE.cozinheiro,
    pose: { tipo: "emPe", frente: { alvo }, tras: { a1: -6, a2: 24 }, inclinaCabeca: 3 },
    segura: { frente: OBJETOS.frigideira(8 * p, pulo) },
  });
  return { chao, objetos, suspensos: coifa, pessoas: cozinheiro };
}

/* ======================================================================== */
/* CAIXA                                                                     */
/* ======================================================================== */

export const CAIXA = Object.freeze({
  w: 288,
  h: 288,
  fundo: N.branco,
  balcao: 210,
  prateleira: 112,
  prateleira2: 170,
  potes: Object.freeze([
    { x: 52, cor: N.mostarda, nivel: 0.66 },
    { x: 104, cor: N.salvia, nivel: 0.72 }, // o que baixa
    { x: 156, cor: N.terracota900, nivel: 0.58 },
  ]),
  pote: Object.freeze({ w: 36, h: 52 }),
  baixo: 1,
  relogio: Object.freeze({ x: 238, y: 58, r: 20 }),
  maq: Object.freeze({ x: 206, y: 128, w: 48, h: 84 }),
  /** sinal (local): sobre o pote que baixa */
  sinal: Object.freeze({ x: 104, y: 36 }),
});

function pote(x, base, w, h, cor, nivel, etiqueta) {
  const top = base - h;
  let s = "";
  // conteúdo (do fundo até o nível), recortado pela forma do pote
  const hi = (h - 10) * clamp01(nivel);
  if (hi > 0.5) s += caixa(x - w / 2 + 3, base - 3 - hi, w - 6, hi, cor, { r: 2.5, sw: 0 });
  s += `<rect x="${n(x - w / 2)}" y="${n(top + 6)}" width="${n(w)}" height="${n(h - 6)}" rx="5" fill="none" ${OUT}/>`;
  // tampa
  s += caixa(x - w / 2 + 3, top, w - 6, 8, N.terracota200, { r: 2 });
  // etiqueta acesa
  s += caixa(x - 10, top + 20, 20, 11, etiqueta, { r: 1.5, sw: SD });
  s += `<path d="M${n(x - 6)} ${n(top + 25.5)}h12" stroke="${tintaDia(0.35, etiqueta)}" stroke-width="2.5" stroke-linecap="round"/>`;
  return s;
}

function maquininha(M) {
  const { x, y, w, h } = M;
  let s = `<path d="M${x + 6} ${CAIXA.balcao} L${x + 10} ${y + h - 4} H${x + w - 10} L${x + w - 6} ${CAIXA.balcao} Z" fill="${N.pedra}" ${OUT}/>`;
  s += caixa(x, y, w, h, N.papel, { r: 8 });
  s += caixa(x + 6, y + 7, w - 12, 24, D.salvia200, { r: 3, sw: 0 }); // tela acesa
  s += barras(x + 11, y + 14, 1, 14, { cor: tintaDia(0.3, D.salvia200), esp: 2.5 });
  s += caixa(x + w / 2 - 11, y + 19, 22, 7, D.salvia800, { r: 3.5, sw: 0 });
  const kx = [x + 13, x + 24, x + 35];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) s += circulo(kx[c], y + 41 + r * 10, 3, N.pedra, 0);
  [N.terracota, N.mostarda, N.salvia].forEach((cor, i) => (s += caixa(kx[i] - 4.3, y + 71, 8.6, 5, cor, { r: 2.5, sw: 0 })));
  return s;
}

/** e = { nivel (nível do pote que baixa, 0–1), etiqueta (cor da etiqueta dele) } */
export function caixaCena(e) {
  const K = CAIXA;
  // balcão: frente pedra com painéis, tampo marfim
  let chao = caixa(-2, K.balcao + 7, K.w + 4, K.h - K.balcao, N.pedra, { sw: 0 });
  chao += `<path d="M96 ${K.balcao + 7}V${K.h + 2}M192 ${K.balcao + 7}V${K.h + 2}" fill="none" stroke="${tinta(0.55, N.pedra)}" stroke-width="1.75"/>`;
  chao += caixa(-4, K.balcao, K.w + 8, 7, N.marfim);
  // prateleiras e potes (estoque)
  let ob = "";
  ob += caixa(20, K.prateleira, 172, 6, N.terracota200, { r: 1 });
  ob += `<path d="M34 ${K.prateleira + 6}v9M178 ${K.prateleira + 6}v9" fill="none" ${DET}/>`;
  K.potes.forEach((p, i) => {
    const nivel = i === K.baixo ? e.nivel : p.nivel;
    const et = i === K.baixo ? e.etiqueta : D.marfim;
    ob += pote(p.x, K.prateleira, K.pote.w, K.pote.h, p.cor, nivel, et);
  });
  // segunda prateleira: garrafas e uma caixa
  ob += caixa(20, K.prateleira2, 172, 6, N.terracota200, { r: 1 });
  for (const [x, c] of [[34, N.salvia200], [52, N.terracota200], [70, N.salvia200]]) {
    ob += `<path d="M${x - 6} ${K.prateleira2}V${K.prateleira2 - 26}Q${x - 6} ${K.prateleira2 - 32} ${x - 2.5} ${K.prateleira2 - 35}V${K.prateleira2 - 42}H${x + 2.5}V${K.prateleira2 - 35}Q${x + 6} ${K.prateleira2 - 32} ${x + 6} ${K.prateleira2 - 26}V${K.prateleira2}Z" fill="${c}" ${OUT}/>`;
  }
  ob += caixa(96, K.prateleira2 - 30, 44, 30, N.terracota200, { r: 2 });
  ob += `<path d="M96 ${K.prateleira2 - 20}H140" fill="none" ${DET}/>`;
  ob += caixa(148, K.prateleira2 - 22, 30, 22, N.marfim, { r: 2 });
  // relógio de parede: 20:04 (a hora do cenário do site)
  const R = K.relogio;
  ob += relogio(R.x, R.y, R.r, N.marfim, { h: -90 + 240 + 2, m: -90 + 24, sw: SW });
  ob += circulo(R.x, R.y, 2.2, CREME, 0);
  // duas banquetas na frente do balcão (a frente não fica vazia)
  for (const x of [70, 150]) {
    const y = K.h - 6;
    ob += `<path d="M${x - 12} ${y}L${x - 5} ${K.balcao + 34}M${x + 12} ${y}L${x + 5} ${K.balcao + 34}" fill="none" stroke="${CREME}" stroke-width="7" stroke-linecap="round"/>`;
    ob += `<path d="M${x - 12} ${y}L${x - 5} ${K.balcao + 34}M${x + 12} ${y}L${x + 5} ${K.balcao + 34}" fill="none" stroke="${N.terracota200}" stroke-width="2.5" stroke-linecap="round"/>`;
    ob += `<path d="M${x - 10} ${y - 22}H${x + 10}" fill="none" ${st(SD)}/>`;
    ob += caixa(x - 19, K.balcao + 26, 38, 9, N.terracota900, { r: 4.5 });
  }
  // maquininha e moedas no balcão
  ob += maquininha(K.maq);
  ob += [0, 1, 2].map((i) => caixa(262 + (i % 2) * 1.5, K.balcao - 5.2 * (i + 1), 16, 5.2, N.mostarda, { r: 2.6, sw: SD })).join("");
  return { chao, objetos: ob };
}

export const CAIXA_LISTA = Object.freeze({ w: 144, h: 96, fundo: N.marfim, linhas: [24, 48, 72] });

/** e = { nivel, cor } (a linha do pote que baixa) */
export function caixaLista(e) {
  const L = CAIXA_LISTA;
  let s = "";
  CAIXA.potes.forEach((p, i) => {
    const y = L.linhas[i];
    const nivel = i === CAIXA.baixo ? e.nivel : p.nivel;
    const cor = i === CAIXA.baixo ? e.cor : p.cor;
    s += caixa(14, y - 6, 12, 12, p.cor, { r: 2, sw: SD });
    s += `<path d="M38 ${y}H128" stroke="${N.pedra}" stroke-width="6" stroke-linecap="round"/>`;
    s += `<path d="M38 ${y}H${n(38 + 90 * clamp01(nivel))}" stroke="${cor}" stroke-width="6" stroke-linecap="round"/>`;
  });
  return { objetos: s };
}

/* ======================================================================== */
/* ENTREGA                                                                   */
/* ======================================================================== */

export const ENTREGA = Object.freeze({
  w: 384,
  h: 288,
  fundo: N.salvia100,
  calcada: 196,
  rua: 212,
  /** a moto do E4 (192 × 144) em escala 1,5, com o pneu no asfalto em y 262 */
  moto: Object.freeze({ x: 62, y: 262 - 121 * 1.5, s: 1.5 }),
  faixas: 48, // período das faixas
  /** sinal (local): sobre o capacete */
  sinal: Object.freeze({ x: 205, y: 82 }),
});

/* --- a moto (E4 do login, redesenhada na noite) --- */
const E4G = 121;
const RW = { x: 58, y: E4G - 12 };
const FW = { x: 126, y: E4G - 12 };
const WR = 12;

function arcPath(cx, cy, r0, r1, a0, a1) {
  const p = (r, a) => polar(cx, cy, r, a);
  const A = p(r1, a0);
  const B = p(r1, a1);
  const C = p(r0, a1);
  const E = p(r0, a0);
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M${n(A.x)} ${n(A.y)}A${n(r1)} ${n(r1)} 0 ${large} 1 ${n(B.x)} ${n(B.y)}L${n(C.x)} ${n(C.y)}A${n(r0)} ${n(r0)} 0 ${large} 0 ${n(E.x)} ${n(E.y)}Z`;
}

function roda({ x, y }, ang0) {
  const ang = ((ang0 % 90) + 90) % 90; // 4 raios: um quarto de volta é o mesmo desenho (e a mesma ordem)
  const raios = [0, 90, 180, 270]
    .map((a) => {
      const t = ((a + ang) * Math.PI) / 180;
      return `M${n(x + 2.8 * Math.cos(t))} ${n(y + 2.8 * Math.sin(t))}L${n(x + 7.6 * Math.cos(t))} ${n(y + 7.6 * Math.sin(t))}`;
    })
    .join("");
  return circulo(x, y, WR, N.papel) + `<circle cx="${x}" cy="${y}" r="7.6" fill="none" stroke="${CREME}" stroke-width="1.5"/><path d="${raios}" stroke="${CREME}" stroke-width="1.5" stroke-linecap="round"/><circle cx="${x}" cy="${y}" r="2.6" fill="${CREME}"/>`;
}

function moto(rodas) {
  const corpo = N.salvia800;
  const metal = N.branco;
  let s = "";
  s += roda(RW, rodas);
  s += tubo(`M${RW.x} ${RW.y} L88 101`, 4, metal);
  s += caminho(arcPath(RW.x, RW.y, 14.5, 18.5, -168, -78), corpo);
  s += `<path d="M27 82 H70" fill="none" stroke="${CREME}" stroke-width="3" stroke-linecap="round"/>`;
  // baú térmico
  s += caixa(30, 47, 34, 34, N.terracota900, { r: 3 }) + `<path d="M30 54H64" fill="none" ${st(SD, N.papel)}/>` + caixa(30, 62, 34, 6, N.mostarda, { sw: SD, stroke: N.papel }) + caixa(44, 50.5, 6, 5, N.papel, { r: 1, sw: 0 });
  s += caminho(`M40 83 H66 V87 H92 L86 97 Q70 99 54 95 L42 89 Z`, corpo);
  s += caixa(37.5, 83.5, 6, 5, N.terracota500, { r: 1.5, sw: SD });
  s += caminho(`M62 88 Q62 80 68 80 L92 80 Q97 80 97 85 L97 88 Z`, N.papel);
  s += tubo(`M96 111 L76 108`, 3.5, metal);
  s += `<rect x="44" y="99" width="34" height="8" rx="4" fill="${metal}" ${OUT} transform="rotate(-9 61 103)"/>`;
  s += caixa(82, 93, 23, 19, metal, { r: 4 });
  s += `<path d="M86 99 H101 M86 103.5 H101 M86 108 H101" stroke="${CREME}" stroke-width="1.5" stroke-linecap="round"/>`;
  s += roda(FW, rodas);
  s += tubo(`M119 66 L${FW.x} ${FW.y}`, 4.5, metal);
  s += caminho(arcPath(FW.x, FW.y, 14.5, 18.5, -150, -42), corpo);
  s += caminho(`M88 91 C88 84 92 78 100 77 L112 76 Q120 76 120 82 L117 89 Q108 93 96 93 Z`, corpo);
  s += `<path d="M98 80 L113 79" fill="none" ${st(SD, N.papel)}/>`;
  s += `<path d="M117 64 L121 53" fill="none" ${st(1.75)}/>`;
  s += `<ellipse cx="122" cy="51" rx="4" ry="2.6" fill="${CREME}" transform="rotate(-20 122 51)"/>`;
  s += caminho(`M125 66 Q133 67 133 75 Q133 81 126 81 Z`, D.mostarda200); // farol aceso
  s += `<path d="M110 66 L121 64" fill="none" stroke="${CREME}" stroke-width="3" stroke-linecap="round"/>`;
  return s;
}

function motoboy() {
  let s = "";
  s += tubo(`M72 82 L99 84.5 L93.5 102`, 9, N.papel);
  s += caixa(88.5, 100, 15, 7, N.papel, { r: 3 });
  const B = (t) => [66 + 13 * t, 84 - 41 * t];
  const F = (t) => [89 + 8 * t, 84 - 37 * t];
  const xy = (p) => `${n(p[0])} ${n(p[1])}`;
  const top = [(B(1)[0] + F(1)[0]) / 2, B(1)[1] - 0.5];
  s += caminho(`M${xy(B(0))} L${xy(B(0.9))} Q${n(B(1)[0] + 1)} ${n(B(1)[1] - 1)} ${xy(top)} Q${xy(F(1))} ${xy(F(0.9))} L${xy(F(0))} Z`, N.terracota);
  s += caminho(`M${xy(B(0.4))} L${xy(F(0.4))} L${xy(F(0.52))} L${xy(B(0.52))} Z`, N.mostarda, SD);
  const hx = 95;
  const hy = 30;
  const r = 11;
  s += circulo(hx, hy, r, N.mostarda);
  const vx = (y) => hx + Math.sqrt(r * r - (y - hy) ** 2);
  s += `<path d="M95.5 23.5 L${n(vx(23.5) - 0.8)} 23.5 A${r} ${r} 0 0 1 ${n(vx(34.5) - 0.8)} 34.5 L95.5 34.5 Q93.8 29 95.5 23.5 Z" fill="${N.papel}"/>`;
  s += `<path d="M${hx - 10.2} ${hy + 4} Q${hx} ${hy + 8.5} ${hx + 8} ${hy + 7.6}" fill="none" ${st(SD, N.papel)}/>`;
  s += tubo(`M88 49 Q97 63 110 66`, 6.6, N.terracota);
  s += `<ellipse cx="111.5" cy="65.5" rx="4.4" ry="3.8" fill="${N.papel}" ${OUT}/>`;
  return s;
}

function vento(k) {
  if (k <= 0.02) return "";
  const cor = mix(N.salvia100, CREME, 0.6 * clamp01(k));
  return [56, 64, 72].map((y, i) => `<path d="M${n(12 + i * 3)} ${y} H${n(24 - i)}" stroke="${cor}" stroke-width="1.5" stroke-linecap="round"/>`).join("");
}

function poste(x) {
  const top = 74;
  const base = ENTREGA.calcada + 2;
  let s = tubo("M" + n(x) + " " + base + "V" + (top + 10), 3.5, N.pedra);
  const arco = "M" + n(x) + " " + (top + 10) + "Q" + n(x) + " " + top + " " + n(x + 12) + " " + top;
  s += '<path d="' + arco + '" fill="none" stroke="' + CREME + '" stroke-width="5.5" stroke-linecap="round"/>';
  s += '<path d="' + arco + '" fill="none" stroke="' + N.pedra + '" stroke-width="2" stroke-linecap="round"/>';
  s += '<path d="M' + n(x + 6) + " " + (top + 1) + "H" + n(x + 26) + "L" + n(x + 22) + " " + (top + 9) + "H" + n(x + 10) + 'Z" fill="' + N.mostarda + '" ' + st(SD) + "/>";
  return s;
}

/** a porta da loja (o restaurante) na calçada: fachada, toldo, porta e vitrine acesas */
function loja() {
  const x0 = -4;
  const x1 = 100;
  const yb = ENTREGA.calcada;
  const yt = 88;
  let s = caixa(x0, yt, x1 - x0, yb - yt, N.terracota200, { sw: SW });
  // vitrine e porta acesas (a luz de dentro: a cor do dia)
  s += caixa(10, 126, 34, 40, D.mostarda200, { sw: SD });
  s += '<path d="M27 126V166M10 146H44" fill="none" ' + st(SD, N.terracota200) + "/>";
  s += caixa(56, 120, 30, yb - 120, N.papel, { sw: SD });
  s += caixa(61, 126, 20, 26, D.mostarda200, { sw: 0 });
  s += circulo(78, 160, 1.8, CREME, 0);
  // toldo em gomos (terracota e creme), com a barra em cima
  const ty = 100;
  const gomos = 6;
  const gx0 = x0 - 4;
  const gw = (x1 + 8 - gx0) / gomos;
  for (let i = 0; i < gomos; i++) {
    const gx = gx0 + i * gw;
    s += '<path d="M' + n(gx) + " " + ty + "H" + n(gx + gw) + "V" + (ty + 12) + "A" + n(gw / 2) + " " + n(gw / 2.6) + " 0 0 1 " + n(gx) + " " + (ty + 12) + 'Z" fill="' + (i % 2 ? CREME : N.terracota) + '" ' + st(SD) + "/>";
  }
  s += caixa(x0 - 6, ty - 5, x1 - x0 + 14, 6, N.pedra, { r: 1.5, sw: SD });
  return s;
}

/**
 * e = { motoX (px: 0 na porta da loja; > 0 saindo pela direita; < 0 chegando pela esquerda),
 *       rodas (graus), vento (0–1) }
 * Céu com estrelas e lua (paradas: estão no infinito), a loja e um poste na calçada, o asfalto com
 * faixas e a moto, que espera o pedido na porta da loja (2ª crítica, D6: não parada na rua). A rua
 * não anda: quem anda é a moto, que sai pela direita e volta pela esquerda para a próxima coleta.
 */
export function entregaCena(e) {
  const E = ENTREGA;
  let ceu = "";
  for (const [x, y, r] of [[40, 34, 1.6], [128, 22, 1.3], [178, 52, 1.5], [262, 30, 1.7], [322, 66, 1.3], [150, 74, 1.2]]) ceu += circulo(x, y, r, CREME, 0);
  ceu += circulo(336, 40, 13, D.mostarda200, SD) + circulo(331, 36, 3, mix(D.mostarda200, D.mostarda, 0.35), 0) + circulo(341, 46, 2, mix(D.mostarda200, D.mostarda, 0.35), 0);
  let chao = caixa(-2, E.calcada, E.w + 4, E.rua - E.calcada, N.pedra, { sw: 0 }) + chaoLinha(E.calcada, E.w, E.fundo);
  chao += caixa(-2, E.rua, E.w + 4, E.h - E.rua + 2, N.salvia200, { sw: 0 }) + chaoLinha(E.rua, E.w, N.pedra);
  for (let x = -E.faixas + 6; x < E.w + E.faixas; x += E.faixas) chao += '<rect x="' + n(x + 12) + '" y="' + (E.rua + 46) + '" width="22" height="3.5" rx="1.75" fill="' + mix(N.salvia200, CREME, 0.42) + '"/>';
  const cenario = ceu + loja() + poste(318) + chao;
  const M = E.moto;
  const moto_ = '<g transform="translate(' + n(M.x + (e.motoX || 0)) + " " + n(M.y) + ") scale(" + M.s + ')">' + moto(e.rodas) + motoboy() + vento(e.vento) + "</g>";
  return { chao: cenario, objetos: moto_ };
}

export const ENTREGA_MAPA = Object.freeze({
  w: 144,
  h: 144,
  fundo: N.salvia100,
  /** a rota da loja (borda esquerda) até a casa; o marcador da moto espera na loja e anda por ela */
  rota: Object.freeze([[6, 72], [72, 72], [72, 108], [100, 108]]),
});
function naRota(u) {
  const R = ENTREGA_MAPA.rota;
  const segs = [];
  let L = 0;
  for (let i = 1; i < R.length; i++) {
    const l = Math.hypot(R[i][0] - R[i - 1][0], R[i][1] - R[i - 1][1]);
    segs.push([R[i - 1], R[i], l]);
    L += l;
  }
  let d = clamp01(u) * L;
  for (const [a, b, l] of segs) {
    if (d <= l) return { x: a[0] + ((b[0] - a[0]) * d) / l, y: a[1] + ((b[1] - a[1]) * d) / l };
    d -= l;
  }
  return { x: R[R.length - 1][0], y: R[R.length - 1][1] };
}

/** e = { marcador (cor do marcador da moto no mapa), pop (escala), anda (0 na loja → 1 na casa) } */
export function entregaMapa(e) {
  const M = ENTREGA_MAPA;
  let s = "";
  const blocos = [
    [12, 12, N.salvia200],
    [84, 12, N.salvia],
    [12, 84, N.salvia200],
    [84, 84, N.salvia200],
  ];
  for (const [x, y, c] of blocos) s += caixa(x, y, 48, 48, c, { r: 4, sw: 0 });
  s += circulo(98, 28, 7, N.salvia800, SD) + circulo(114, 40, 8, N.salvia800, SD) + circulo(98, 48, 6, N.salvia800, SD);
  // rota: da borda esquerda (o restaurante) pela rua até a casa
  s += `<path d="M6 72H72V108H100" fill="none" stroke="${N.terracota500}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="5 9"/>`;
  s += circulo(6, 72, 4.5, N.salvia100, 2.5, N.terracota500);
  // casa de destino
  const hx = 110;
  const hb = 118;
  s += caixa(hx - 9, hb - 14, 18, 14, N.branco, { sw: SD });
  s += `<path d="M${hx - 12} ${hb - 13}L${hx} ${hb - 26}L${hx + 12} ${hb - 13}Z" fill="${N.terracota900}" ${st(SD)}/>`;
  s += caixa(hx - 2.5, hb - 8, 5, 8, D.mostarda200, { sw: 0 });
  // a moto no mapa (o motoboy): espera na loja e anda pela rota quando sai
  const k = naRota(e.anda || 0);
  if (e.pop > 0.01) s += circulo(k.x, k.y, 7.5 * e.pop, e.marcador, SW);
  return { objetos: s };
}
