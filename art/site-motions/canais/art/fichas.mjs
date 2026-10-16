/**
 * As FICHAS dos canais, o CARTÃO-PADRÃO e o CHIP da origem — e a TRADUÇÃO desenhada.
 *
 * Cada canal manda o pedido no seu formato: uma ficha de forma e cor próprias.
 *   salao     círculo, terracota-vivo (o pedido do salão, como no login)
 *   site      quadrado arredondado, sálvia
 *   delivery  hexágono, mostarda
 *   balcao    losango, salvia800 (o pedido feito no balcão)
 * r nominal 16 (rodada da crítica: era 14; lê melhor no celular).
 *
 * A tradução (rodada da crítica, E2) usa o vocabulário da referência, não um morph de contorno:
 *   1. a ficha ACHATA até virar uma linha da largura do cartão (escala y → 0,15);
 *   2. dessa linha o cartão ABRE como dobradiça, branco, 1,5× (45 × 57);
 *   3. o chip da origem CAI no cabeçalho e as duas barras se DESENHAM.
 * No caminho até o KDS o cartão encolhe de 1,5× para 1× (30 × 38).
 *
 * Tudo em coordenadas ABSOLUTAS do master, centrado em (x, y). Strings SVG só com tags e
 * atributos entre aspas duplas (contrato do ao vivo). Sem texto.
 */
import { PALETTE as P, STROKE } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { n, el, mixColor, lerp, clamp01, prog, strokeReveal } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";

export const FICHA_K = 16 / 14; // escala das formas (desenhadas para r 14)
export const FICHA_R = 14 * FICHA_K;
export const FICHA_SW = 2.5;
export const HALO = 6;

/** Forma e cor de cada canal. */
export const CANAIS = Object.freeze({
  salao: Object.freeze({ forma: "circulo", cor: P.terracota500 }),
  site: Object.freeze({ forma: "quadrado", cor: P.salvia }),
  delivery: Object.freeze({ forma: "hexagono", cor: P.mostarda }),
  balcao: Object.freeze({ forma: "losango", cor: P.salvia800 }), // 2ª crítica: o canal D é o Balcão (pedido no balcão do caixa)
});

/** O cartão-padrão em 1×: meia largura e meia altura (30 × 38). */
export const TOKEN = Object.freeze({ hw: 15, hh: 19, r: 3.5, faixa: 10 });
/** Escala do cartão quando nasce na marca. */
export const TOKEN_NASCE = 1.5;

const TAU = Math.PI * 2;

/** Raio da borda da forma (escala 1 = desenho de r 14) no ângulo a (rad). */
function raio(forma, a) {
  const c = Math.cos(a);
  const s = Math.sin(a);
  switch (forma) {
    case "quadrado": {
      const k = 4.5;
      return 12.6 / Math.pow(Math.pow(Math.abs(c), k) + Math.pow(Math.abs(s), k), 1 / k);
    }
    case "hexagono": {
      const R = 15.6;
      const ap = R * Math.cos(Math.PI / 6);
      const seg = TAU / 6;
      let t = (a + Math.PI / 2) % seg;
      if (t < 0) t += seg;
      return ap / Math.cos(t - seg / 2);
    }
    case "losango": {
      const R = 16.5;
      const ap = R * Math.cos(Math.PI / 4);
      const seg = TAU / 4;
      let t = a % seg;
      if (t < 0) t += seg;
      return ap / Math.cos(t - seg / 2);
    }
    default:
      return 14;
  }
}

/** Meia largura da forma (escala 1), para a linha achatada ter a largura certa. */
const MEIA = { circulo: 14, quadrado: 12.6, hexagono: 15.6 * Math.cos(Math.PI / 6), losango: 16.5 };

/** A forma nítida da ficha (primitivas), escala s × FICHA_K. */
function formaD(forma, x, y, s = 1) {
  const k = s * FICHA_K;
  switch (forma) {
    case "quadrado": {
      const h = 12.5 * k;
      const r = 5.5 * k;
      return `M${n(x - h + r)} ${n(y - h)}H${n(x + h - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x + h)} ${n(y - h + r)}V${n(y + h - r)}A${n(r)} ${n(r)} 0 0 1 ${n(x + h - r)} ${n(y + h)}H${n(x - h + r)}A${n(r)} ${n(r)} 0 0 1 ${n(x - h)} ${n(y + h - r)}V${n(y - h + r)}A${n(r)} ${n(r)} 0 0 1 ${n(x - h + r)} ${n(y - h)}Z`;
    }
    case "hexagono": {
      const R = 15.6 * k;
      let d = "";
      for (let i = 0; i < 6; i++) {
        const a = -Math.PI / 2 + (i * TAU) / 6;
        d += `${i ? "L" : "M"}${n(x + R * Math.cos(a))} ${n(y + R * Math.sin(a))}`;
      }
      return d + "Z";
    }
    case "losango": {
      const R = 16.5 * k;
      return `M${n(x + R)} ${n(y)}L${n(x)} ${n(y + R)}L${n(x - R)} ${n(y)}L${n(x)} ${n(y - R)}Z`;
    }
    default: {
      const r = 14 * k;
      return `M${n(x - r)} ${n(y)}A${n(r)} ${n(r)} 0 1 0 ${n(x + r)} ${n(y)}A${n(r)} ${n(r)} 0 1 0 ${n(x - r)} ${n(y)}Z`;
    }
  }
}

/** A forma achatada: contorno amostrado com escala sx (largura) e sy (altura). */
function achatadaD(forma, x, y, sx, sy) {
  const N = 72;
  let d = "";
  for (let i = 0; i < N; i++) {
    const a = (i / N) * TAU;
    const r = raio(forma, a) * FICHA_K;
    d += `${i ? "L" : "M"}${n(x + sx * r * Math.cos(a))} ${n(y + sy * r * Math.sin(a))}`;
  }
  return d + "Z";
}

/**
 * Uma ficha parada ou em viagem. s = escala (0 some; o nascer usa a curva "ponto").
 * bg = cor do fundo onde ela está (halo: a forma engordada na cor do fundo).
 */
export function fichaSvg(canal, x, y, { s = 1, bg = P.papel } = {}) {
  if (s <= 0.001) return "";
  const { forma, cor } = CANAIS[canal];
  const d = formaD(forma, x, y, s);
  return (
    el("path", { d, fill: bg, stroke: bg, "stroke-width": n(FICHA_SW + 2 * HALO * Math.min(1, s)), "stroke-linejoin": "round" }) +
    el("path", { d, fill: cor, stroke: P.carvao, "stroke-width": FICHA_SW, "stroke-linejoin": "round" }) +
    el("circle", { cx: x, cy: y, r: 5.2 * s, fill: P.branco })
  );
}

/** Geometria do cartão na escala s: { x0, y0, w, h, faixa }. */
const cartaoGeo = (x, y, s) => ({ x0: x - TOKEN.hw * s, y0: y - TOKEN.hh * s, w: 2 * TOKEN.hw * s, h: 2 * TOKEN.hh * s, faixa: TOKEN.faixa * s, r: TOKEN.r * s });

/** As barras do cartão (desenhadas até p) e a linha do cabeçalho. */
function cartaoMiolo(canal, x, y, s, { chipY = null, barras = 1, chipK = 1 } = {}) {
  const g = cartaoGeo(x, y, s);
  let out = el("path", { d: `M${n(g.x0 + 1.25)} ${n(g.y0 + g.faixa)}H${n(g.x0 + g.w - 1.25)}`, stroke: P.carvao, "stroke-width": STROKE.detalhe });
  const cy = chipY ?? g.y0 + g.faixa / 2 + 0.6 * s;
  if (chipK > 0.001) out += chipSvg(canal, g.x0 + 7.5 * s, cy, 0.27 * s * chipK);
  [[16, 18], [23, 12]].forEach(([dy, len], i) => {
    const p = clamp01(barras * 2 - i);
    if (p <= 0.001) return;
    const d = `M${n(g.x0 + 5.5 * s)} ${n(g.y0 + dy * s)}h${n(len * s)}`;
    out += strokeReveal(d, p, "start", { stroke: P.carvao, "stroke-opacity": 0.3, "stroke-width": n(3 * Math.min(1.25, s)), "stroke-linecap": "round" });
  });
  return out;
}

/** O cartão-padrão nítido na escala s (1 = 30 × 38): o mesmo para todos, só o chip muda. */
export function tokenSvg(canal, x, y, { s = 1, bg = P.papel, halo = 4 } = {}) {
  if (s <= 0.001) return "";
  const g = cartaoGeo(x, y, s);
  let out = "";
  if (halo > 0) out += el("rect", { x: g.x0 - halo, y: g.y0 - halo, width: g.w + 2 * halo, height: g.h + 2 * halo, rx: g.r + halo, fill: bg });
  out += el("rect", { x: g.x0, y: g.y0, width: g.w, height: g.h, rx: g.r, fill: P.branco, stroke: P.carvao, "stroke-width": FICHA_SW, "stroke-linejoin": "round" });
  return out + cartaoMiolo(canal, x, y, s);
}

/**
 * A TRADUÇÃO no centro da marca. u 0 → 1 (linear; as curvas estão aqui dentro).
 *   0,00–0,40  a ficha achata até a linha da largura do cartão (sair)
 *   0,40–0,75  o cartão abre dessa linha, dobradiça para cima e para baixo (entrar)
 *   0,58–0,86  o chip cai no cabeçalho (entrar)
 *   0,70–0,96  as duas barras se desenham (desenhar)
 * O cartão nasce em 1,5× (45 × 57). bg = cor do palco por trás (halo).
 */
export function traducaoSvg(canal, x, y, u, { bg = P.branco } = {}) {
  const q = clamp01(u);
  const { forma, cor } = CANAIS[canal];
  const K = TOKEN_NASCE;
  const g = cartaoGeo(x, y, K);
  if (q < 0.4) {
    const a = prog(q, 0, 0.4, "sair");
    const sx = lerp(1, g.w / 2 / (MEIA[forma] * FICHA_K), a);
    const sy = lerp(1, 0.15, a);
    const d = achatadaD(forma, x, y, sx, sy);
    let s = el("path", { d, fill: bg, stroke: bg, "stroke-width": n(FICHA_SW + 2 * HALO * (1 - a)), "stroke-linejoin": "round" });
    s += el("path", { d, fill: cor, stroke: P.carvao, "stroke-width": FICHA_SW, "stroke-linejoin": "round" });
    const m = 1 - prog(q, 0, 0.22, "sair");
    if (m > 0.001) s += el("circle", { cx: x, cy: y, r: 5.2 * m, fill: P.branco });
    return s;
  }
  // o cartão abre da linha
  const b = prog(q, 0.4, 0.75, "entrar");
  const h0 = 0.15 * 2 * MEIA[forma] * FICHA_K;
  const h = lerp(h0, g.h, b);
  const fill = mixColor(cor, P.branco, prog(q, 0.4, 0.55, "mover"));
  let s = el("rect", { x: g.x0, y: y - h / 2, width: g.w, height: h, rx: Math.min(g.r, h / 2), fill, stroke: P.carvao, "stroke-width": FICHA_SW, "stroke-linejoin": "round" });
  if (b >= 0.999) {
    const c = prog(q, 0.58, 0.86, "entrar");
    const chipY = lerp(g.y0 - 16, g.y0 + g.faixa / 2 + 0.6 * K, c);
    s += cartaoMiolo(canal, x, y, K, { chipY, barras: prog(q, 0.7, 0.96, "desenhar"), chipK: c > 0 ? 1 : 0 });
  } else if (b > 0.55) {
    // a linha do cabeçalho aparece quando o cartão já passou da faixa
    const yTop = y - h / 2;
    if (yTop < g.y0 + g.faixa) s += el("path", { d: `M${n(g.x0 + 1.25)} ${n(g.y0 + g.faixa)}H${n(g.x0 + g.w - 1.25)}`, stroke: P.carvao, "stroke-width": STROKE.detalhe });
  }
  // o chip começa a cair por cima do cartão ainda abrindo
  if (b < 0.999 && q >= 0.58) {
    const c = prog(q, 0.58, 0.86, "entrar");
    s += chipSvg(canal, g.x0 + 7.5 * K, lerp(g.y0 - 16, g.y0 + g.faixa / 2 + 0.6 * K, c), 0.27 * K);
  }
  return s;
}

/** O chip da origem: a forma do canal em miniatura (escala k da ficha de r 14), na cor dela. */
export function chipSvg(canal, x, y, k = 0.36, sw = STROKE.detalhe) {
  if (k <= 0.001) return "";
  const { forma, cor } = CANAIS[canal];
  return el("path", { d: formaD(forma, x, y, k / FICHA_K), fill: cor, stroke: P.carvao, "stroke-width": sw, "stroke-linejoin": "round" });
}
