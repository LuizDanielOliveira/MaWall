/**
 * B6 — E4 · o motoboy (192×144, fundo salvia100, rua salvia200 de 23 px).
 * 03-storyboard-final §4 Q10 e §9 B6. Moto de rua de perfil olhando para a
 * direita; entregador sentado com o tronco inclinado (capacete mostarda com
 * viseira carvão, jaqueta terracota com faixa refletiva mostarda200, calça
 * carvão, luva carvão) e o baú térmico terracota900 com faixa mostarda200 no
 * bagageiro. A moto fica no lugar: quem anda é a rua (faixas) e as copas do
 * fundo (parallax 0,55).
 *
 * Desvio consciente do §9: carenagem em MARFIM (não terracota) — com jaqueta e
 * moto na mesma cor o piloto some na moto em 0,66; o terracota cheio fica só
 * na jaqueta (o foco). Para voltar ao terracota: estado.corpo = P.terracota.
 *
 * Camadas: chao (copas + rua) · objetos (moto + baú) · pessoas (motoboy, vento).
 */
import { WINDOW_FILL } from "../layout-final.mjs";
import { P, C, n, OUT, DET, WIN, rect, circle, path, tube, arcPath, rad, clamp01, g } from "./kit-b.mjs";

export const id = "E4";
export const w = 192;
export const h = 144;
export const canto = null;
export const fundo = WINDOW_FILL.E4.fundo;

export const ESTADO = Object.freeze({ rodas: 0, faixas: 0, vento: 0, corpo: null });
export const PARAMS = Object.freeze({
  rodas: "graus — giro dos 4 raios (linear; ~ faixas × 4,8 para rolar sem patinar)",
  faixas: "px — a rua corre para a esquerda (linear, q 300–320, desacelera até q 328)",
  vento: "0→1 três risquinhos atrás do baú, só enquanto anda",
  corpo: "cor da carenagem (padrão marfim)",
});

const G = 121; // topo da rua
const RW = { x: 58, y: G - 12 };
const FW = { x: 126, y: G - 12 };
const WR = 12;
export const GEO = Object.freeze({ chao: G, rodaTras: RW, rodaFrente: FW, raio: WR });

const est = (e) => ({ ...ESTADO, ...(e || {}) });

/* ---------------------------------------------------------------- chão --- */

function copas(e) {
  // pílula sobre haste (gramática da referência); no repouso uma fica à direita
  const span = w + 64;
  const off = e.faixas * 0.55;
  const s = [
    [166, 46],
    [40, 36],
  ]
    .map(([b, hgt]) => {
      const x = ((((b + 32 - off) % span) + span) % span) - 32; // no repouso, x = b
      return path(`M${n(x)} ${G} V${G - hgt + 16}`, "none", OUT) + rect(x - 8.5, G - hgt - 8, 17, hgt - 4, P.salvia, { r: 8.5 });
    })
    .join("");
  return g(e, "e4.copas", s);
}

function rua(e) {
  const period = 50;
  const off = ((e.faixas % period) + period) % period;
  let d = "";
  for (let x = -period - off; x < w + period; x += period) d += `<rect x="${n(x + 10)}" y="${G + 10}" width="22" height="3" fill="${P.branco}"/>`;
  return g(e, "e4.rua", rect(-4, G, w + 8, h - G + 4, P.salvia200, { stroke: `stroke="none"` }) + `<path d="M-4 ${G} H${w + 4}" ${WIN}/>` + g(e, "e4.faixas", d));
}

export function chao(e) {
  e = est(e);
  return copas(e) + rua(e);
}

/* ---------------------------------------------------------------- moto --- */

function roda({ x, y }, ang, e, idr) {
  const raios = [0, 90, 180, 270]
    .map((a) => {
      const t = rad(a + ang);
      return `M${n(x + 2.8 * Math.cos(t))} ${n(y + 2.8 * Math.sin(t))} L${n(x + 7.6 * Math.cos(t))} ${n(y + 7.6 * Math.sin(t))}`;
    })
    .join(" ");
  return g(e, idr, circle(x, y, WR, C) + `<circle cx="${x}" cy="${y}" r="7.6" fill="none" stroke="${P.marfim}" stroke-width="1.5"/><path d="${raios}" stroke="${P.marfim}" stroke-width="1.5" stroke-linecap="round"/><circle cx="${x}" cy="${y}" r="2.6" fill="${P.marfim}"/>`);
}

function bau(e) {
  const x = 30;
  const y = 47;
  const s = 34;
  return g(e, "e4.bau", rect(x, y, s, s, P.terracota900, { r: 3 }) + path(`M${x} ${y + 7} H${x + s}`, "none", DET) + rect(x, y + 15, s, 6, P.mostarda200, { stroke: DET }) + rect(x + s / 2 - 3, y + 3.5, 6, 5, C, { r: 1, stroke: `stroke="none"` }));
}

export function objetos(e) {
  e = est(e);
  const corpo = e.corpo || P.marfim;
  let s = "";
  s += roda(RW, e.rodas, e, "e4.rodaTras");
  s += tube(`M${RW.x} ${RW.y} L88 101`, 4, P.pedra); // balança
  s += path(arcPath(RW.x, RW.y, 14.5, 18.5, -168, -78), corpo); // paralama traseiro
  s += path(`M27 82 H70`, "none", `stroke="${C}" stroke-width="3" stroke-linecap="round"`); // bagageiro
  s += bau(e);
  // rabeta + tampa lateral, lanterna
  s += path(`M40 83 H66 V87 H92 L86 97 Q70 99 54 95 L42 89 Z`, corpo);
  s += rect(37.5, 83.5, 6, 5, P.terracota900, { r: 1.5, stroke: `stroke="${C}" stroke-width="1.5"` });
  // banco
  s += path(`M62 88 Q62 80 68 80 L92 80 Q97 80 97 85 L97 88 Z`, C);
  // escapamento
  s += tube(`M96 111 L76 108`, 3.5, P.pedra);
  s += `<rect x="44" y="99" width="34" height="8" rx="4" fill="${P.pedra}" ${OUT} transform="rotate(-9 61 103)"/>`;
  // motor com aletas
  s += rect(82, 93, 23, 19, P.pedra, { r: 4 });
  s += `<path d="M86 99 H101 M86 103.5 H101 M86 108 H101" stroke="${C}" stroke-width="1.5" stroke-linecap="round"/>`;
  // roda dianteira, garfo, paralama
  s += roda(FW, e.rodas, e, "e4.rodaFrente");
  s += tube(`M119 66 L${FW.x} ${FW.y}`, 4.5, P.pedra);
  s += path(arcPath(FW.x, FW.y, 14.5, 18.5, -150, -42), corpo);
  // tanque em gota, farol, retrovisor, guidão
  s += path(`M88 91 C88 84 92 78 100 77 L112 76 Q120 76 120 82 L117 89 Q108 93 96 93 Z`, corpo);
  s += path(`M98 80 L113 79`, "none", `stroke="${C}" stroke-width="1.5" stroke-linecap="round"`);
  s += path(`M117 64 L121 53`, "none", `stroke="${C}" stroke-width="1.75" stroke-linecap="round"`);
  s += `<ellipse cx="122" cy="51" rx="4" ry="2.6" fill="${C}" transform="rotate(-20 122 51)"/>`;
  s += path(`M125 66 Q133 67 133 75 Q133 81 126 81 Z`, P.mostarda200);
  s += path(`M110 66 L121 64`, "none", `stroke="${C}" stroke-width="3" stroke-linecap="round"`);
  return g(e, "e4.moto", s);
}

/* ------------------------------------------------------------- motoboy --- */

function motoboy(e) {
  let s = "";
  // perna: coxa no banco, canela até a pedaleira, bota
  s += tube(`M72 82 L99 84.5 L93.5 102`, 9, C);
  s += rect(88.5, 100, 15, 7, C, { r: 3 });
  // jaqueta: tronco inclinado 18°, faixa refletiva
  const B = (t) => [66 + 13 * t, 84 - 41 * t];
  const F = (t) => [89 + 8 * t, 84 - 37 * t];
  const xy = (p) => `${n(p[0])} ${n(p[1])}`;
  const top = [(B(1)[0] + F(1)[0]) / 2, B(1)[1] - 0.5];
  s += path(`M${xy(B(0))} L${xy(B(0.9))} Q${n(B(1)[0] + 1)} ${n(B(1)[1] - 1)} ${xy(top)} Q${xy(F(1))} ${xy(F(0.9))} L${xy(F(0))} Z`, P.terracota);
  s += path(`M${xy(B(0.4))} L${xy(F(0.4))} L${xy(F(0.52))} L${xy(B(0.52))} Z`, P.mostarda200, DET);
  // capacete com viseira e friso
  const hx = 95;
  const hy = 30;
  const r = 11;
  s += circle(hx, hy, r, P.mostarda);
  const vx = (y) => hx + Math.sqrt(r * r - (y - hy) ** 2);
  s += path(`M95.5 23.5 L${n(vx(23.5) - 0.8)} 23.5 A${r} ${r} 0 0 1 ${n(vx(34.5) - 0.8)} 34.5 L95.5 34.5 Q93.8 29 95.5 23.5 Z`, C, `stroke="none"`);
  s += path(`M${hx - 10.2} ${hy + 4} Q${hx} ${hy + 8.5} ${hx + 8} ${hy + 7.6}`, "none", DET);
  // braço até o guidão + luva
  s += tube(`M88 49 Q97 63 110 66`, 6.6, P.terracota);
  s += `<ellipse cx="111.5" cy="65.5" rx="4.4" ry="3.8" fill="${C}" ${OUT}/>`;
  return g(e, "e4.motoboy", s);
}

function vento(e) {
  const k = clamp01(e.vento);
  if (k <= 0) return "";
  return g(e, "e4.vento", [56, 64, 72].map((y, i) => `<path d="M${n(12 + i * 3)} ${y} H${n(24 - i)}" stroke="${C}" stroke-width="1.5" stroke-linecap="round"/>`).join(""), `opacity="${n(k)}"`);
}

export function pessoas(e) {
  e = est(e);
  return motoboy(e) + vento(e);
}

export const camadas = Object.freeze({ chao, objetos, suspensos: () => "", pessoas, porta: () => "" });
export const render = (e) => chao(e) + objetos(e) + pessoas(e);
export default { id, w, h, canto, fundo, ESTADO, PARAMS, GEO, camadas, render };
