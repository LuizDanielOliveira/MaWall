/**
 * O TURNO NO MESMO PULSO — a arte das oito janelas do painel e da gerente.
 *
 * Cada função devolve SVG em coordenadas LOCAIS da janela (origem no canto de cima à
 * esquerda); film.js recorta, pinta o fundo, a moldura, faz a dobradiça e decide o estado
 * de cada quadro. Nada aqui sabe de tempo: só estado → desenho.
 *
 *   graficoFace   O turno: a curva da receita (um ponto por batida) e a projeção do pico
 *   caixaCena     o balcão: a maquininha, o cartão do cliente, a plaquinha do Pix
 *   salaoMapa     o salão visto de cima: 4 mesas (cadeiras cheias = ocupada), o garçom (ponto)
 *   salaoCena     o salão em elevação: a mesa que o garçom abre (só com a maquininha) e os clientes
 *   kdsTela       a tela da cozinha: a esteira de comandas (a pronta sobe, as outras andam, a nova acende)
 *   cozinhaCena   o cozinheiro no fogão (o C2 do login, escalado) e a prateleira
 *   entregasMapa  o mapa das entregas: a loja, as casas e as motos
 *   motoCena      o motoboy na rua (moto e piloto do E4 do login; rua e copas novas)
 *   gerente       a gerente com o tablet (que mostra o ✦ quando a Sinapse aponta)
 *   estrela       o ✦ (o glifo da Sinapse no site), em terracota
 *
 * Kit do login (só leitura, importado do app): pessoa.mjs, util.mjs, kit-b.mjs, C2.mjs,
 * E4.mjs. Paleta, traço e regras: art/login-motion-flat/01-estilo.md.
 */
import { PALETTE as P, STROKE, INK_ALPHA } from "../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { pessoa, cadeira, ELENCO } from "../../../restaurant-os/apps/web/src/auth/brand-motion/art/pessoa.mjs";
import { C, SW, SD, n, st, caixa, circulo, barras, mix, clamp01, lerp } from "../../../restaurant-os/apps/web/src/auth/brand-motion/art/util.mjs";
import { arcLine, tube, scaleAt } from "../../../restaurant-os/apps/web/src/auth/brand-motion/art/kit-b.mjs";
import C2 from "../../../restaurant-os/apps/web/src/auth/brand-motion/art/C2.mjs";
import E4 from "../../../restaurant-os/apps/web/src/auth/brand-motion/art/E4.mjs";

/** carvão com alfa composto sobre uma cor (traço de moldura, conector, barras) */
export const tintaSobre = (alpha, fundo) => mix(fundo, C, alpha);
const linha = (d, cor, w = SD, extra = "") => `<path d="${d}" fill="none" stroke="${cor}" stroke-width="${w}" stroke-linecap="round"${extra ? ` ${extra}` : ""}/>`;
export const checkD = (cx, cy, s = 1) => `M${n(cx - 4.4 * s)} ${n(cy + 0.2 * s)}L${n(cx - 1.2 * s)} ${n(cy + 3.4 * s)}L${n(cx + 4.8 * s)} ${n(cy - 3 * s)}`;
const check = (cx, cy, s, w = 2.4, extra = "") => `<path d="${checkD(cx, cy, s)}" fill="none" stroke="${P.branco}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${extra ? ` ${extra}` : ""}/>`;

/** o selo ✓ sálvia (o "resolvido" do filme): disco salvia800, check branco */
export function selo(cx, cy, r = 9, k = 1) {
  if (k <= 0.001) return "";
  const body = circulo(cx, cy, r, P.salvia800, SD) + check(cx, cy, r / 9);
  return k >= 0.999 ? body : `<g ${scaleAt(k, k, cx, cy)}>${body}</g>`;
}

/**
 * O ✦ da Sinapse: estrela de 4 pontas de lados côncavos, contorno carvão. Decisão do dono (16/10): o glifo
 * da Sinapse é o azul do mascote, o --ai do site no fundo claro (#2f7fe8; #7cb4ff é o da noite). Só o
 * glifo é azul: os colchetes que ele abre, os fios, as faíscas e o anel continuam terracota.
 */
export const AZUL_SINAPSE = "#2f7fe8";
export function estrela(cx, cy, r, { fill = AZUL_SINAPSE, sw = 1.75, halo = null } = {}) {
  const k = 0.2 * r;
  const d = `M${n(cx)} ${n(cy - r)}Q${n(cx + k)} ${n(cy - k)} ${n(cx + r)} ${n(cy)}Q${n(cx + k)} ${n(cy + k)} ${n(cx)} ${n(cy + r)}Q${n(cx - k)} ${n(cy + k)} ${n(cx - r)} ${n(cy)}Q${n(cx - k)} ${n(cy - k)} ${n(cx)} ${n(cy - r)}Z`;
  return (halo ? `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(0.62 * r)}" fill="${halo}"/>` : "") + `<path d="${d}" fill="${fill}" stroke="${C}" stroke-width="${sw}" stroke-linejoin="round"/>`;
}

/* ======================================================================== */
/* O TURNO — o gráfico (288 × 216, branco, canto-memória BL)                 */
/* ======================================================================== */

export const GRAFICO = Object.freeze({ w: 288, h: 216, fundo: P.branco });
/**
 * A receita do turno: 6 pontos. O 1º é o começo do turno (a janela abre com ele); um por batida
 * de rotina (2) — o 4º é o pico que a Sinapse previu (a projeção tracejada vira linha cheia) —
 * e mais dois na volta da rotina.
 */
const VAL = [0.06, 0.18, 0.29, 0.66, 0.76, 0.9];
export const PONTOS = VAL.length;
export const PICO = 3; // o ponto que a projeção prevê
const GX0 = 62;
const GDX = 38;
const BASE_Y = 180;
const TOPO_Y = 38;
const gx = (i) => GX0 + i * GDX;
const gy = (i) => BASE_Y - VAL[i] * (BASE_Y - TOPO_Y);
/** onde fica o ponto "agora" com k pontos acesos (master local), para a faísca nascer nele */
export const pontoGrafico = (i) => ({ x: gx(i), y: gy(i) });

/**
 * Uma face do gráfico. k = pontos acesos (0..5), u = quanto do segmento seguinte já se desenhou,
 * pulso = escala do ponto "agora", proj 0..1 = a projeção tracejada do pico (de k = 2 até o pico).
 */
export function graficoFace({ k = PONTOS - 1, u = 0, pulso = 1, proj = 0 } = {}) {
  let s = "";
  const grade = tintaSobre(0.12, P.branco);
  for (const y of [TOPO_Y + 8, (TOPO_Y + BASE_Y) / 2 + 4]) s += linha(`M${GX0 - 10} ${n(y)}H${n(gx(PONTOS - 1) + 10)}`, grade, 1.25, `stroke-dasharray="3 4"`);
  s += `<path d="M${GX0 - 18} ${BASE_Y}H${n(gx(PONTOS - 1) + 14)}" stroke="${tintaSobre(0.55, P.branco)}" stroke-width="${STROKE.janela}"/>`;
  for (let i = 0; i < PONTOS; i++) s += `<path d="M${n(gx(i))} ${BASE_Y}v5" stroke="${tintaSobre(0.3, P.branco)}" stroke-width="1.25"/>`;
  s += circulo(GX0 - 34, BASE_Y, 7.5, P.branco, SD) + `<path d="M${GX0 - 34} ${BASE_Y - 4.5}V${BASE_Y}L${GX0 - 31} ${BASE_Y + 2}" fill="none" ${st(1.4)}/>`;
  const kk = Math.max(0, Math.min(PONTOS - 1, k));
  const pts = [];
  for (let i = 0; i <= kk; i++) pts.push({ x: gx(i), y: gy(i) });
  const uu = kk < PONTOS - 1 ? clamp01(u) : 0;
  if (uu > 0.001) pts.push({ x: lerp(gx(kk), gx(kk + 1), uu), y: lerp(gy(kk), gy(kk + 1), uu) });
  const tip = pts[pts.length - 1];
  // a projeção: do ponto 2 até o pico, tracejada (terracota-vivo), com o pico vazado; some quando a linha cheia passa
  const pj = clamp01(proj);
  if (pj > 0.001 && kk <= PICO - 1) {
    const a = { x: gx(PICO - 1), y: gy(PICO - 1) };
    const b = { x: gx(PICO), y: gy(PICO) };
    const e = { x: lerp(a.x, b.x, pj), y: lerp(a.y, b.y, pj) };
    s += `<path d="M${n(a.x)} ${n(a.y)}L${n(e.x)} ${n(e.y)}" fill="none" stroke="${P.terracota500}" stroke-width="2.75" stroke-linecap="round" stroke-dasharray="7 6"/>`;
    if (pj > 0.85) {
      const k2 = (pj - 0.85) / 0.15;
      s += `<circle cx="${n(b.x)}" cy="${n(b.y)}" r="${n(6.5 * k2)}" fill="${P.branco}" stroke="${P.terracota500}" stroke-width="2.5"/>`;
    }
  }
  if (pts.length > 1) {
    const d = pts.map((p, i) => `${i ? "L" : "M"}${n(p.x)} ${n(p.y)}`).join("");
    s += `<path d="${d}L${n(tip.x)} ${BASE_Y}L${n(pts[0].x)} ${BASE_Y}Z" fill="${P.salvia200}"/>`;
    s += `<path d="${d}" fill="none" ${st(SW)}/>`;
  }
  s += linha(`M${n(tip.x)} ${n(tip.y + 11)}V${BASE_Y - 2}`, tintaSobre(0.3, P.branco), 1.25, `stroke-dasharray="2.5 3"`);
  for (let i = 0; i < kk; i++) s += circulo(gx(i), gy(i), 3.4, P.branco, SD);
  if (uu > 0.001) s += circulo(gx(kk), gy(kk), 3.4, P.branco, SD);
  const r = 7.5 * pulso;
  s += `<circle cx="${n(tip.x)}" cy="${n(tip.y)}" r="${n(r + 3.5)}" fill="${P.branco}"/>`;
  s += circulo(tip.x, tip.y, r, P.terracota, SD);
  return s;
}

/* ======================================================================== */
/* CAIXA — o balcão (288 × 240, branco, balcão pedra)                        */
/* ======================================================================== */

export const CAIXA = Object.freeze({ w: 288, h: 240, fundo: P.branco, topo: 182 });
const MAQ = Object.freeze({ x: 118, y: 66, w: 62, h: 110 });
const PIX = Object.freeze({ x: 204, y: CAIXA.topo - 50 });
/** onde cada pagamento acontece (para a faísca nascer ali): o cartão na maquininha e o QR do Pix */
export const CAIXA_EVENTO = Object.freeze({ cartao: { x: MAQ.x - 2, y: 98 }, pix: { x: PIX.x + 18, y: PIX.y + 19 } });

/** e = { toque 0..1 (o cartão encosta), pix 0..1 (o QR aprova), arcos 0..1, tela 0 ociosa → 1 total → 2 aprovado, telaFecha 0..1 } */
export function caixaCena(e = {}) {
  const t = CAIXA.topo;
  const toque = clamp01(e.toque ?? 0);
  let s = "";
  const py = 46;
  s += caixa(18, py, 70, 5, P.marfim, { sw: SD });
  s += `<path d="M30 ${py + 5}V${py + 12}M76 ${py + 5}V${py + 12}" fill="none" ${st(SD)}/>`;
  s += `<path d="M50 ${py - 3}C50 ${py - 18} 40 ${py - 26} 37 ${py - 27}C37 ${py - 19} 42 ${py - 8} 50 ${py - 3}Z" fill="${P.salvia}" ${st(SD)}/>`;
  s += `<path d="M52 ${py - 3}C52 ${py - 20} 60 ${py - 30} 65 ${py - 31}C66 ${py - 22} 60 ${py - 9} 52 ${py - 3}Z" fill="${P.salvia}" ${st(SD)}/>`;
  s += `<path d="M51 ${py - 4}C49 ${py - 16} 51 ${py - 28} 53 ${py - 34}C57 ${py - 26} 55 ${py - 13} 51 ${py - 4}Z" fill="${P.salvia800}" ${st(SD)}/>`;
  s += `<path d="M43.5 ${py - 12}H59.5L57.5 ${py}H45.5Z" fill="${P.terracota200}" ${st(SD)}/>`;
  const { x, y, w, h } = MAQ;
  // a bobina (o sinal de maquininha que nenhum celular tem)
  const px0 = x + 18;
  const px1 = x + 44;
  let zig = `M${px0} ${y + 4}V${n(y - 1)}`;
  for (let xx = px0; xx < px1 - 0.01; ) {
    const nx = Math.min(px1, xx + 4.33);
    zig += `L${n((xx + nx) / 2)} ${n(y - 4.8)}L${n(nx)} ${n(y - 2)}`;
    xx = nx;
  }
  s += `<path d="${zig}V${y + 4}Z" fill="${P.branco}" ${st(SD)}/>`;
  s += `<path d="M${x + 7} ${t}L${x + 11} ${y + h - 4}H${x + w - 11}L${x + w - 7} ${t}Z" fill="${P.pedra}" ${st()}/>`;
  s += caixa(x, y, w, h, C, { r: 9 });
  const sx = x + 7;
  const sy = y + 8;
  const sw = w - 14;
  s += caixa(sx, sy, sw, 30, P.salvia200, { r: 3, sw: 0 });
  const tela = e.tela ?? 0;
  if (tela <= 0.001) s += barras(sx + 6, sy + 9, 2, 26, { gap: 9, esp: 3 });
  else {
    const bw = 34 * Math.min(1, tela) * (1 - clamp01(e.telaFecha ?? 0));
    const cor = tela > 1 ? mix(P.terracota500, P.salvia800, clamp01(tela - 1)) : P.terracota500;
    s += barras(sx + 6, sy + 7, 1, 14, { esp: 2.6 });
    s += caixa(sx + sw / 2 - bw / 2, sy + 14, bw, 10, cor, { r: 5, sw: 0 });
    if (tela > 1.5 && bw > 14) s += check(sx + sw / 2, sy + 19, 0.62, 2, `stroke-opacity="${n(clamp01((tela - 1.5) * 2))}"`);
  }
  const kx = [x + 17, x + 31, x + 45];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) s += `<circle cx="${kx[c]}" cy="${y + 52 + r * 12}" r="3.6" fill="${P.marfim}"/>`;
  [P.terracota, P.mostarda, P.salvia].forEach((cor, i) => (s += caixa(kx[i] - 5, y + 89, 10, 6, cor, { r: 3, sw: 0 })));
  s += caixa(-4, t + 6, CAIXA.w + 8, CAIXA.h - t, P.pedra, { sw: 0 }) + `<path d="M-4 ${t + 6}H${CAIXA.w + 4}" stroke="${tintaSobre(0.55, P.branco)}" stroke-width="${STROKE.janela}"/>` + caixa(-4, t, CAIXA.w + 8, 6, P.marfim, { sw: SD });
  // a plaquinha do Pix (QR abstrato, ilegível de propósito) e duas moedas
  {
    const qx = PIX.x;
    const qy = PIX.y;
    s += `<path d="M${qx + 6} ${t}L${qx + 10} ${t - 8}H${qx + 26}L${qx + 30} ${t}Z" fill="${C}"/>`;
    s += caixa(qx, qy, 36, 44, P.branco, { r: 3 });
    const QR = ["1011", "0110", "1101", "0111"];
    const cell = 5.5;
    const ox = qx + 18 - 2 * cell;
    const oy = qy + 8;
    QR.forEach((row, j) => [...row].forEach((v, i) => v === "1" && (s += caixa(ox + i * cell + 0.4, oy + j * cell + 0.4, cell - 0.8, cell - 0.8, C, { r: 0.8, sw: 0 }))));
    s += barras(qx + 9, qy + 36, 1, 18, { esp: 2.6 });
    const k = clamp01(e.pix ?? 0);
    if (k > 0.001) s += caixa(ox - 2, oy - 2, 4 * cell + 4, 4 * cell + 4, P.salvia800, { r: 2, sw: 0, extra: `fill-opacity="${n(0.85 * k)}"` }) + check(qx + 18, oy + 2 * cell, 0.9, 2.6, `stroke-opacity="${n(k)}"`);
    s += [248, 250.5].map((xx, i) => caixa(xx, t - 5.6 * (i + 1), 18, 5.6, P.mostarda, { r: 2.8, sw: SD })).join("");
  }
  // a mão do cliente com o cartão (entra pela borda esquerda) e os arcos de aproximação
  const cx0 = 50 + 30 * toque;
  const cy0 = 88;
  const mao = { x: cx0 + 3, y: cy0 + 17 };
  s += tube(`M-18 ${cy0 + 30}Q${n(cx0 - 18)} ${cy0 + 27} ${n(mao.x - 3)} ${n(mao.y + 1)}`, 12, P.salvia);
  s += tube(`M${n(mao.x - 13)} ${n(mao.y + 3.5)}L${n(mao.x - 6)} ${n(mao.y + 1.8)}`, 12, P.salvia800);
  s += caixa(cx0, cy0, 36, 23, P.mostarda, { r: 3.5 }) + caixa(cx0 + 1.2, cy0 + 5, 33.6, 4.5, C, { sw: 0 }) + barras(cx0 + 18, cy0 + 16, 1, 11, { esp: 2.6, alfa: 0.45 });
  s += `<ellipse cx="${n(mao.x)}" cy="${n(mao.y)}" rx="8.6" ry="7.4" fill="${P.terracota200}" ${st()} transform="rotate(-18 ${n(mao.x)} ${n(mao.y)})"/>`;
  const a = clamp01(e.arcos ?? 0);
  if (a > 0.001) {
    const ox = cx0 + 32;
    const oy = cy0 - 4;
    [9, 15, 21].forEach((r, i) => {
      const v = clamp01(a * 1.6 - i * 0.3);
      if (v <= 0) return;
      s += `<path d="${arcLine(ox, oy, r, -90 - 34 * v, -90 + 34 * v)}" fill="none" ${st()} stroke-opacity="${n(Math.min(1, v * 1.5))}"/>`;
    });
  }
  return s;
}

/* ======================================================================== */
/* SALÃO — o mapa visto de cima (240 × 192, papel)                           */
/* ======================================================================== */

export const SALAO_MAPA = Object.freeze({ w: 240, h: 192, fundo: P.papel });
/** 4 mesas a 1,3× (2 × 2); A, a do canto colado na cena do salão, é a que a Sinapse aponta */
export const MESAS = Object.freeze([
  { id: "A", x: 62, y: 52, forma: "redonda" },
  { id: "B", x: 176, y: 52, forma: "quadrada" },
  { id: "C", x: 62, y: 134, forma: "quadrada" },
  { id: "D", x: 176, y: 134, forma: "redonda" },
]);
/** estados: 0 livre (pedra, cadeiras vazadas), 1 ocupada (terracota900), 2 servida (mostarda, prato), 3 paga (sálvia), 4 aberta (✓ sálvia800) */
export const COR_ESTADO = [P.pedra, P.terracota900, P.mostarda, P.salvia, P.salvia800];
const MR = 22; // raio do tampo (1,3 × 17)

/** o garçom no mapa, visto de cima e olhando para o salão (para cima): os ombros brancos e a cabeça carvão na borda de cima, como um busto */
function garcomTopo(x, y) {
  return `<ellipse cx="${n(x)}" cy="${n(y + 3)}" rx="11" ry="5.2" fill="${P.branco}" ${st(SD)}/>` + circulo(x, y - 3.2, 5.4, C, SD);
}

/**
 * e = { mesas: { id: { de, para, u } } (u 0..1 entre dois estados), garcom {x, y} }
 * Ocupação = as cadeiras cheias (terracota200); livre = vazadas (papel). Sem gente vista de cima.
 */
export function salaoMapa(e = {}) {
  let s = "";
  for (const m of MESAS) {
    const st0 = e.mesas?.[m.id] || { de: 0, para: 0, u: 0 };
    const u = clamp01(st0.u);
    const cheio = (v) => (v === 1 || v === 2 || v === 3 ? 1 : 0);
    const ocup = lerp(cheio(st0.de), cheio(st0.para), u);
    const prato = lerp(st0.de === 2 ? 1 : 0, st0.para === 2 ? 1 : 0, u);
    const cor = mix(COR_ESTADO[st0.de], COR_ESTADO[st0.para], u);
    const cad = mix(P.papel, P.terracota200, ocup);
    for (const dx of [-1, 1]) s += caixa(m.x + dx * (MR + 12) - 8.5, m.y - 12, 17, 24, cad, { r: 5, sw: SD });
    s += m.forma === "redonda" ? circulo(m.x, m.y, MR, P.branco) : caixa(m.x - MR + 1, m.y - MR + 1, 2 * MR - 2, 2 * MR - 2, P.branco, { r: 4 });
    if (prato > 0.001) s += `<g ${scaleAt(prato, prato, m.x, m.y)}>${circulo(m.x, m.y, 13, P.branco, SD)}</g>`;
    s += circulo(m.x, m.y, 8, cor, SD);
    const aberta = lerp(st0.de === 4 ? 1 : 0, st0.para === 4 ? 1 : 0, u);
    if (aberta > 0.4) s += check(m.x, m.y, 0.85, 2.2, `stroke-opacity="${n(clamp01((aberta - 0.4) / 0.6))}"`);
  }
  if (e.garcom) s += garcomTopo(e.garcom.x, e.garcom.y);
  return s;
}

/* ======================================================================== */
/* SALÃO — a cena (312 × 192, terracota100, chão terracota200)               */
/* ======================================================================== */

export const SALAO = Object.freeze({ w: 312, h: 192, fundo: P.terracota100, piso: 164 });
/** o garçom: parado à esquerda; na deixa da Sinapse anda até a mesa vazia (x local) */
export const GARCOM_X = Object.freeze({ casa: 62, mesa: 120 });
const MESA_S = Object.freeze({ cx: 226, topo: 114, base: 174, w: 70 });
const CLI = Object.freeze({ esq: 182, dir: 272 });

/**
 * A maquininha (Smart POS) na mão do garçom, de frente para quem olha: o MODELO COMUM dos filmes do site,
 * copiado (não importado) de art/site-motions/canais/art/cenas.mjs (`maquininha`), na mesma escala em
 * cabeças (~1,0 × 1,5 H): a bobina saindo pelo topo, a tela grande e a fileira de três teclas de cor.
 * m = { x, y, H }; tela 0 → 1 (o cartão vivo sobe na tela); ok 0..1 vira o check sálvia.
 */
const maquininhaMao = (tela, ok) => (m) => {
  const H = m.H;
  const w = 1.02 * H;
  const h = 1.5 * H;
  const x = m.x - 0.3 * H;
  const y = m.y - h + 0.34 * H;
  let s = caixa(x + 0.22 * H, y - 0.16 * H, w - 0.44 * H, 0.24 * H, P.branco, { sw: SD, r: 0.05 * H });
  s += caixa(x, y, w, h, C, { r: 0.18 * H });
  const tx = x + 0.11 * H;
  const ty = y + 0.12 * H;
  const tw = w - 0.22 * H;
  const th = h * 0.66;
  s += caixa(tx, ty, tw, th, P.salvia200, { sw: 0, r: 0.07 * H });
  const k = clamp01(tela);
  if (k < 1) s += barras(tx + 0.14 * H, ty + 0.3 * H, 2, tw - 0.3 * H, { gap: 0.28 * H, esp: 2 });
  if (k > 0.001) {
    const ch = 0.5 * H;
    const cy0 = ty + th - 0.08 * H - ch;
    const dy = (1 - k) * 0.4 * H;
    const fill = mix(P.terracota500, P.salvia800, clamp01(ok));
    s += caixa(tx + 0.07 * H, cy0 + dy, tw - 0.14 * H, ch, fill, { sw: 1.2, r: 0.08 * H, extra: k < 1 ? `opacity="${n(k)}"` : "" });
    if (ok > 0.3) s += check(tx + tw / 2, cy0 + ch / 2 + dy, 0.75);
  }
  const ky = y + h - 0.22 * H;
  [0.28, 0.5, 0.72].forEach((fx, i) => (s += `<circle cx="${n(x + fx * w)}" cy="${n(ky)}" r="${n(0.075 * H)}" fill="${[P.terracota, P.mostarda, P.salvia][i]}"/>`));
  return s;
};

/**
 * e = { garcomX (local), lado (1 vai, -1 volta), passo (fração entre os pés), inclina (graus),
 *       apresenta 0..1 (ergue a maquininha e toca), tela 0..1 (o cartão sobe na tela), ok 0..1 (vira o ✓ sálvia),
 *       mesa: { de, para, u } (estado da plaquinha: 0 livre, 4 aberta ✓, 1 ocupada), chegam 0..1 (os clientes) }
 */
export function salaoCena(e = {}, ctx = null) {
  const G = SALAO.piso;
  let s = "";
  // parede: janela de quatro vidros à esquerda e um quadro (fora do colchete do canto TL)
  s += caixa(30, 34, 62, 54, P.branco, { sw: SD }) + `<path d="M61 34V88M30 61H92" fill="none" ${st(SD)}/>`;
  s += caixa(30, 88, 62, 6, P.terracota200, { sw: SD });
  s += caixa(116, 42, 34, 24, P.mostarda200, { sw: SD }) + `<path d="M122 60L130 51L136 57L140 53L145 60Z" fill="${P.salvia}"/>`;
  s += `<rect x="-2" y="${G}" width="${SALAO.w + 4}" height="${SALAO.h - G + 2}" fill="${P.terracota200}"/><path d="M-2 ${G}H${SALAO.w + 2}" stroke="${tintaSobre(0.55, P.terracota100)}" stroke-width="${STROKE.janela}"/>`;
  // luminária sobre a mesa
  {
    const x = MESA_S.cx;
    const y0 = 28;
    let l = `<path d="M${x} -2V${y0 + 2}" fill="none" ${st(SD)}/>`;
    l += caixa(x - 4, y0 - 2, 8, 6, C, { r: 1.5, sw: 0 });
    const yb = y0 + 26;
    l += `<path d="M${x - 3.5} ${yb}a3.5 3.5 0 0 0 7 0" fill="${P.mostarda200}" ${st(SD)}/>`;
    l += `<path d="M${x - 18} ${yb}C${x - 18} ${y0 + 8} ${x - 9} ${y0 + 2} ${x} ${y0 + 2}C${x + 9} ${y0 + 2} ${x + 18} ${y0 + 8} ${x + 18} ${yb}Z" fill="${P.mostarda}" ${st()}/>`;
    l += `<path d="M${x - 15} ${yb - 6}H${x + 15}" fill="none" ${st(SD)}/>`;
    s += l;
  }
  // a mesa de dois, as cadeiras e os clientes que chegam (deslizam 18 px da borda direita, revelados por varredura)
  const m = MESA_S;
  const L = m.cx - m.w / 2;
  s += cadeira({ x: CLI.esq, base: m.base, H: 16, lado: 1 }) + cadeira({ x: CLI.dir, base: m.base, H: 16, lado: -1 });
  const ch = clamp01(e.chegam ?? 0);
  if (ch > 0.001) {
    const gente =
      pessoa({ x: CLI.esq, base: m.base, H: 16, lado: 1, cores: ELENCO.cliente, pose: { tipo: "sentado", frente: { alvo: { x: L + 14, y: m.topo - 4 } } } }) +
      pessoa({ x: CLI.dir, base: m.base, H: 16, lado: -1, cores: { pele: P.terracota200, cabelo: C, camisa: P.mostarda, calca: C, manga: "curta", gola: "camiseta", cabeloEstilo: "longo" }, pose: { tipo: "sentado", frente: { alvo: { x: L + m.w - 12, y: m.topo - 4 } } } });
    if (ch >= 0.999) s += gente;
    else {
      const k = ctx ? ctx.clipRect({ x: lerp(SALAO.w + 4, 140, ch), y: -4, w: 400, h: SALAO.h + 8 }) : null;
      const body = `<g transform="translate(${n(18 * (1 - ch))} 0)">${gente}</g>`;
      s += k ? `<g clip-path="${k}">${body}</g>` : body;
    }
  }
  s += caixa(m.cx - 2.5, m.topo + 6, 5, m.base - m.topo - 9, C, { sw: 0 }) + caixa(m.cx - 13, m.base - 4, 26, 5, C, { r: 2.5, sw: 0 }) + caixa(L, m.topo, m.w, 8, P.branco, { r: 3 });
  // a plaquinha da mesa: o estado e, quando o garçom abre a mesa, o ✓ NELA (feedback no elemento)
  {
    const px = m.cx;
    const st0 = e.mesa || { de: 0, para: 0, u: 0 };
    const u = clamp01(st0.u);
    s += `<path d="M${px - 9} ${m.topo}L${px - 4} ${m.topo - 20}H${px + 4}L${px + 9} ${m.topo}Z" fill="${P.branco}" ${st()}/>`;
    const cor = mix(COR_ESTADO[st0.de], COR_ESTADO[st0.para], u);
    const aberta = lerp(st0.de === 4 ? 1 : 0, st0.para === 4 ? 1 : 0, u);
    const r = lerp(4.2, 5.6, aberta);
    s += circulo(px, m.topo - 10, r, cor, SD);
    if (aberta > 0.4) s += check(px, m.topo - 10, 0.6, 1.8, `stroke-opacity="${n(clamp01((aberta - 0.4) / 0.6))}"`);
  }
  // o garçom: a maquininha na cintura; na mesa, ergue e toca; a tela acende ✓
  const ap = clamp01(e.apresenta ?? 0);
  const cintura = { a1: 6, a2: 50 }; // a maquininha na cintura (o modelo comum dos filmes)
  const ergue = { a1: 30, a2: 68 };
  s += pessoa({
    x: e.garcomX ?? GARCOM_X.casa,
    base: 184,
    H: 17,
    lado: e.lado ?? 1,
    cores: ELENCO.garcom,
    pose: { tipo: "emPe", frente: { a1: lerp(cintura.a1, ergue.a1, ap), a2: lerp(cintura.a2, ergue.a2, ap) }, tras: { a1: -8, a2: 22 }, inclinaCabeca: lerp(2, 10, ap), inclina: e.inclina ?? 0, passo: e.passo ?? 0.5 },
    segura: { frente: maquininhaMao(e.tela ?? 0, e.ok ?? 0) },
    maoSobreObjeto: false, // a luva fica atrás do aparelho: as três teclas de cor aparecem
  });
  return s;
}

/* ======================================================================== */
/* COZINHA — a tela do KDS (288 × 240, mostarda100)                           */
/* ======================================================================== */

export const KDS = Object.freeze({ w: 288, h: 240, fundo: P.mostarda100 });
const MON = Object.freeze({ x: 34, y: 26, w: 226, h: 152 });
const TELA = Object.freeze({ x: MON.x + 8, y: MON.y + 8, w: MON.w - 16, h: MON.h - 16 });
const SLOT = Object.freeze({ w: 44, gap: 7, y: TELA.y + 22, h: 102 });
const SLOT_X0 = TELA.x + (TELA.w - (4 * SLOT.w + 3 * SLOT.gap)) / 2;
const slotX = (p) => SLOT_X0 + p * (SLOT.w + SLOT.gap);
/** onde a comanda pronta sai (para a faísca nascer ali) */
export const KDS_EVENTO = Object.freeze({ x: slotX(3) + SLOT.w / 2, y: TELA.y + 14 });
const DESENHOS = [[26, 20, 28, 14], [22, 28, 16, 24], [28, 14, 24, 20], [18, 26, 22, 28]];
const COR_SLOT = [P.terracota500, P.mostarda, P.mostarda, P.salvia];

function comanda(x, y, desenho, cor, tempo) {
  const w = SLOT.w;
  const h = SLOT.h;
  let s = caixa(x, y, w, h, P.branco, { r: 3, sw: SD });
  s += `<path d="M${n(x + 0.75)} ${n(y + 13)}V${n(y + 3.5)}a2.75 2.75 0 0 1 2.75 -2.75H${n(x + w - 3.5)}a2.75 2.75 0 0 1 2.75 2.75V${n(y + 13)}Z" fill="${cor}"/>`;
  s += `<path d="M${n(x)} ${n(y + 13)}H${n(x + w)}" stroke="${C}" stroke-width="${SD}"/>`;
  s += circulo(x + 7.5, y + 7, 2.3, P.branco, 0);
  desenho.forEach((L, i) => (s += `<path d="M${n(x + 7)} ${n(y + 24 + i * 11)}h${L}" stroke="${C}" stroke-opacity="${INK_ALPHA.texto}" stroke-width="3" stroke-linecap="round"/>`));
  s += `<path d="M${n(x + 7)} ${n(y + h - 11)}H${n(x + w - 7)}" stroke="${P.pedra}" stroke-width="4.5" stroke-linecap="round"/>`;
  if (tempo > 0.02) s += `<path d="M${n(x + 7)} ${n(y + h - 11)}H${n(x + 7 + (w - 14) * clamp01(tempo))}" stroke="${cor}" stroke-width="4.5" stroke-linecap="round"/>`;
  return s;
}

function corPos(p) {
  if (p <= 0) return COR_SLOT[0];
  if (p < 1) return mix(COR_SLOT[0], COR_SLOT[1], p);
  if (p <= 2) return COR_SLOT[1];
  if (p < 3) return mix(COR_SLOT[2], COR_SLOT[3], p - 2);
  return COR_SLOT[3];
}

/**
 * e = { giro (vezes que a esteira já andou), u 0..1 (a esteira anda uma vaga: a pronta sobe e sai,
 *       as outras andam), novo 0..1 (a comanda nova acende parada na 1ª vaga, depois) }
 */
export function kdsTela(e = {}, ctx) {
  let s = "";
  s += caixa(MON.x + MON.w / 2 - 4, -4, 8, MON.y + 6, C, { sw: 0 }) + caixa(MON.x + MON.w / 2 - 16, -4, 32, 5, C, { r: 1.5, sw: 0 });
  s += caixa(-4, 212, KDS.w + 8, 34, P.mostarda200, { sw: 0 }) + `<path d="M-4 212H${KDS.w + 4}" stroke="${tintaSobre(0.55, P.mostarda100)}" stroke-width="${STROKE.janela}"/>`;
  {
    const bx = 214;
    const yb = 210;
    s += `<path d="M${bx - 16} ${yb}C${bx - 16} ${yb - 13} ${bx - 9} ${yb - 19} ${bx} ${yb - 19}C${bx + 9} ${yb - 19} ${bx + 16} ${yb - 13} ${bx + 16} ${yb}Z" fill="${P.branco}" ${st()}/>`;
    s += caixa(bx - 2, yb - 25, 4, 6, C, { sw: 0 }) + caixa(bx - 5, yb - 27, 10, 3.5, C, { r: 1.5, sw: 0 }) + caixa(bx - 19, yb, 38, 4.5, C, { r: 2, sw: 0 });
    s += `<path d="M84 ${yb}A22 7 0 0 1 128 ${yb}Z" fill="${P.terracota200}" ${st(SD)}/>` + caixa(76, yb - 1, 60, 4.5, P.branco, { r: 2, sw: SD });
  }
  s += caixa(MON.x, MON.y, MON.w, MON.h, C, { r: 10 });
  s += barras(TELA.x + 6, TELA.y + 9, 1, 34, { cor: P.branco, alfa: 0.35, esp: 3 });
  s += barras(TELA.x + 46, TELA.y + 9, 1, 16, { cor: P.branco, alfa: 0.2, esp: 3 });
  s += `<circle cx="${n(TELA.x + TELA.w - 8)}" cy="${n(TELA.y + 9)}" r="3" fill="${P.mostarda}"/>`;
  const u = clamp01(e.u ?? 0);
  const giro = e.giro ?? 0;
  const novo = clamp01(e.novo ?? 1);
  let est = "";
  for (let slot = 3; slot >= 0; slot--) {
    const ident = (((slot - giro) % 4) + 4) % 4;
    let x = lerp(slotX(slot), slotX(Math.min(3, slot + 1)), slot < 3 ? u : 0);
    let y = SLOT.y;
    let cor = corPos(slot + u);
    let op = 1;
    if (slot === 3) {
      y = SLOT.y - u * (SLOT.h + 30); // a pronta sobe e sai pelo alto da tela (vai para o passe)
      cor = COR_SLOT[3];
    }
    if (slot === 0 && u <= 0.001) op = novo; // a nova acende parada na 1ª vaga
    if (op <= 0.001) continue;
    const tempo = Math.min(1, 0.12 + 0.3 * Math.max(0, slot + u));
    const body = comanda(0, 0, DESENHOS[ident], cor, tempo);
    est += `<g transform="translate(${n(x)} ${n(y)})"${op < 0.999 ? ` opacity="${n(op)}"` : ""}>${body}</g>`;
  }
  const k = ctx.clipRect({ x: TELA.x, y: TELA.y + 16, w: TELA.w, h: TELA.h - 16 });
  s += `<g clip-path="${k}">${est}</g>`;
  return s;
}

/* ======================================================================== */
/* COZINHA — a cena (288 × 216, mostarda100, chão mostarda200)               */
/* ======================================================================== */

export const COZINHA = Object.freeze({ w: 288, h: 216, fundo: P.mostarda100, piso: 186 });
const C2_ESC = 0.92;
const C2_DX = 24;

/** e = { frigideira 0..1, pulo 0..1, vapor (fase), chama 0..1 } — o C2 do login escalado + a prateleira */
export function cozinhaCena(e = {}) {
  const G = COZINHA.piso;
  let s = "";
  s += `<rect x="-2" y="${G}" width="${COZINHA.w + 4}" height="${COZINHA.h - G + 2}" fill="${P.mostarda200}"/><path d="M-2 ${G}H${COZINHA.w + 2}" stroke="${tintaSobre(0.55, P.mostarda100)}" stroke-width="${STROKE.janela}"/>`;
  // prateleira com potes (abaixo do braço do colchete do canto TR) e o passe com pratos prontos
  const py = 92;
  s += caixa(198, py, 58, 5, P.marfim, { sw: SD });
  s += `<path d="M208 ${py + 5}V${py + 12}M246 ${py + 5}V${py + 12}" fill="none" ${st(SD)}/>`;
  [[204, P.terracota200, 16], [223, P.salvia200, 20], [242, P.mostarda, 14]].forEach(([x, cor, hh]) => {
    s += caixa(x - 7, py - hh, 14, hh, cor, { r: 2, sw: SD }) + caixa(x - 8, py - hh - 4, 16, 4.5, C, { r: 1.5, sw: 0 });
  });
  s += caixa(206, 136, 62, 50, P.marfim, { sw: SD }) + caixa(204, 132, 66, 6, C, { r: 1.5, sw: 0 });
  s += `<path d="M214 132A13 6 0 0 1 240 132Z" fill="${P.terracota200}" ${st(SD)}/>`;
  s += `<path d="M236 132A13 6 0 0 1 262 132Z" fill="${P.salvia}" ${st(SD)}/>`;
  const st0 = { frigideira: e.frigideira ?? 0, pulo: e.pulo ?? 0, chama: e.chama ?? 1, chamaForma: e.chamaForma ?? 0, vapor: e.vapor ?? 0, vaporLiga: 1 };
  const corpo = C2.camadas.objetos(st0) + C2.camadas.suspensos(st0) + C2.camadas.pessoas(st0);
  s += `<g transform="translate(${C2_DX} ${n(G - 202 * C2_ESC)}) scale(${C2_ESC})">${corpo}</g>`;
  return s;
}

/* ======================================================================== */
/* ENTREGAS — o mapa (240 × 192, salvia100)                                  */
/* ======================================================================== */

export const ENTREGAS = Object.freeze({ w: 240, h: 192, fundo: P.salvia100 });
const QX = [8, 66, 124, 182];
const QY = [10, 68, 126];
const QW = 44;
const QH = 44;
/** ruas (eixos): verticais x 59, 117, 175 e horizontais y 61, 119 (a de baixo, y 177, fica sem parada: D6) */
export const RUA_X = [59, 117, 175];
export const RUA_Y = [61, 119, 177];
const ESCUROS = new Set(["1,0", "3,1", "0,2", "2,2"]);
/** as casas de destino (centro) e a loja */
export const CASAS = Object.freeze([
  { x: 30, y: 32 },
  { x: 88, y: 90 },
  { x: 204, y: 148 },
  { x: 30, y: 148 },
]);
export const LOJA = Object.freeze({ x: 146, y: 34 });

function casa(x, y) {
  return caixa(x - 7.5, y - 5, 15, 12, P.branco, { sw: SD }) + `<path d="M${x - 10} ${y - 4}L${x} ${y - 13}L${x + 10} ${y - 4}Z" fill="${P.terracota900}" ${st(SD)}/>` + caixa(x - 2, y + 1, 4, 6, P.terracota900, { sw: 0 });
}

function motoTopo(x, y, dir) {
  let g = caixa(x - 12, y - 3.4, 24, 6.8, C, { r: 3.4, sw: 0 });
  g += `<path d="M${n(x + 7)} ${n(y - 6.5)}V${n(y + 6.5)}" stroke="${C}" stroke-width="2.4" stroke-linecap="round"/>`;
  g += `<ellipse cx="${n(x - 1.5)}" cy="${n(y)}" rx="4.6" ry="7.6" fill="${P.terracota}" ${st(SD)}/>`;
  g += caixa(x - 15, y - 5.5, 9, 11, P.terracota900, { r: 1.5, sw: SD });
  g += circulo(x + 1.5, y, 4.8, P.mostarda, SD) + `<path d="M${n(x + 4.6)} ${n(y - 2.6)}A3.6 3.6 0 0 1 ${n(x + 4.6)} ${n(y + 2.6)}" fill="none" stroke="${C}" stroke-width="2"/>`;
  return Math.abs(dir) < 1e-3 ? g : `<g transform="rotate(${n(dir)} ${n(x)} ${n(y)})">${g}</g>`;
}

/** e = { motos: [{ x, y, dir }], selos: [k por casa] } */
export function entregasMapa(e = {}) {
  let s = "";
  QX.forEach((x, i) =>
    QY.forEach((y, j) => {
      const key = `${i},${j}`;
      s += caixa(x, y, QW, QH, ESCUROS.has(key) ? P.salvia : P.salvia200, { r: 4, sw: 0 });
    }),
  );
  s += [[QX[3] + 13, QY[1] + 14, 7.5], [QX[3] + 30, QY[1] + 24, 8.5], [QX[3] + 15, QY[1] + 35, 6.5]].map(([cx, cy, r]) => circulo(cx, cy, r, P.salvia800, SD)).join("");
  {
    const { x: lx, y: ly } = LOJA;
    s += caixa(lx - 14, ly - 8, 28, 20, P.branco, { r: 1.5, sw: SD });
    s += caixa(lx - 16, ly - 14, 32, 8, P.terracota, { r: 1.5, sw: SD }) + [-8, 0, 8].map((dx) => caixa(lx + dx - 2, ly - 13.2, 4, 6.4, P.branco, { sw: 0 })).join("");
    s += caixa(lx - 4, ly + 1, 8, 11, P.terracota900, { sw: 0 }) + caixa(lx - 12, ly - 2, 6, 6, P.mostarda200, { sw: 1.2 }) + caixa(lx + 6, ly - 2, 6, 6, P.mostarda200, { sw: 1.2 });
  }
  CASAS.forEach((c, i) => {
    s += casa(c.x, c.y);
    s += selo(c.x + 11, c.y - 14, 7, clamp01(e.selos?.[i] ?? 0));
  });
  for (const m of e.motos || []) s += motoTopo(m.x, m.y, m.dir);
  return s;
}

/* ======================================================================== */
/* ENTREGAS — o motoboy na rua (312 × 192, salvia100, rua salvia200)         */
/* ======================================================================== */

export const MOTO = Object.freeze({ w: 312, h: 192, fundo: P.salvia100, piso: 156 });
const E4_ESC = 1.25;
const E4_DX = 70;
export const FAIXA = 48;
export const COPAS = 384;

/** e = { rua (px andados), rodas (graus), vento 0..1 } */
export function motoCena(e = {}) {
  const G = MOTO.piso;
  const W = MOTO.w;
  let s = "";
  // copas ao fundo (paralaxe 0,2): três a cada 384 px
  const off = ((((e.rua ?? 0) * 0.2) % COPAS) + COPAS) % COPAS;
  let copas = "";
  for (let base = 0; base < W + COPAS; base += COPAS) {
    for (const [dx, hgt, cor] of [[40, 54, P.salvia], [254, 42, P.salvia800], [330, 34, P.salvia]]) {
      const x = base + dx;
      copas += `<path d="M${n(x)} ${G}V${G - hgt + 16}" fill="none" ${st()}/>` + caixa(x - 9, G - hgt - 10, 18, hgt - 2, cor, { r: 9 });
    }
  }
  s += `<g transform="translate(${n(-off)} 0)">${copas}</g>`;
  const fo = ((((e.rua ?? 0) % FAIXA) + FAIXA) % FAIXA);
  let fx = "";
  for (let x = 0; x < W + FAIXA; x += FAIXA) fx += `<rect x="${n(x + 12)}" y="${G + 15}" width="22" height="3.5" fill="${P.branco}"/>`;
  s += `<rect x="-4" y="${G}" width="${W + 8}" height="${MOTO.h - G + 4}" fill="${P.salvia200}"/><path d="M-4 ${G}H${W + 4}" stroke="${tintaSobre(0.55, P.salvia100)}" stroke-width="${STROKE.janela}"/>` + `<g transform="translate(${n(-fo)} 0)">${fx}</g>`;
  const st0 = { rodas: e.rodas ?? 0, faixas: 0, vento: e.vento ?? 0 };
  const corpo = E4.camadas.objetos(st0) + E4.camadas.pessoas(st0);
  s += `<g transform="translate(${E4_DX} ${n(G - 121 * E4_ESC)}) scale(${E4_ESC})">${corpo}</g>`;
  return s;
}

/* ======================================================================== */
/* A gerente (fora do painel, num chão fino), com o tablet                    */
/* ======================================================================== */

/** o tablet na mão da gerente, de frente para nós; mostra o ✦ quando a Sinapse aponta */
const tabletMao = (sinal) => (m) => {
  const H = m.H;
  const w = 1.5 * H;
  const h = 1.1 * H;
  const x = m.x - 0.15 * H;
  const y = m.y - h + 0.3 * H;
  let s = caixa(x, y, w, h, C, { r: 0.16 * H });
  s += caixa(x + 0.13 * H, y + 0.13 * H, w - 0.26 * H, h - 0.26 * H, P.salvia200, { sw: 0, r: 0.05 * H });
  const k = clamp01(sinal);
  if (k > 0.05) s += `<g ${scaleAt(k, k, x + w / 2, y + h / 2)}>${estrela(x + w / 2, y + h / 2, 0.36 * H, { sw: 1.25 })}</g>`;
  else s += `<circle cx="${n(x + w / 2)}" cy="${n(y + h / 2)}" r="${n(0.18 * H)}" fill="${P.terracota}"/>`;
  return s;
};

/** e = { ergue 0..1 (o tablet sobe à altura do peito), sinal 0..1 (✦ na tela) } — x, base em coordenadas do master */
export function gerente(x, base, e = {}) {
  const a = clamp01(e.ergue ?? 0);
  const baixo = { a1: 14, a2: 66 };
  const alto = { a1: 52, a2: 78 };
  return pessoa({
    x,
    base,
    H: 15,
    lado: 1,
    cores: ELENCO.gerente,
    pose: { tipo: "emPe", frente: { a1: lerp(baixo.a1, alto.a1, a), a2: lerp(baixo.a2, alto.a2, a) }, tras: { a1: -8, a2: 20 }, inclina: -2, inclinaCabeca: -6 + 8 * a, passo: 0.5 },
    segura: { frente: tabletMao(e.sinal ?? 0) },
    maoSobreObjeto: true,
  });
}
