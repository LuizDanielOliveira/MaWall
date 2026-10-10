/**
 * Utilitários de desenho das ilustrações (Lote A e B). ESM puro, sem
 * dependências: roda no Node e no navegador. Tudo devolve strings SVG em
 * coordenadas LOCAIS (origem no canto superior esquerdo da janela).
 *
 * Regras de 01-estilo.md: traço sempre carvão (2,25 contorno, 1,5 detalhe),
 * cap/join redondos, cores só da PALETTE, nada de texto (texto = barra).
 */
import { PALETTE as P, STROKE, INK_ALPHA } from "../style.js";

export const C = P.carvao;
export const SW = STROKE.contorno; // 2.25
export const SD = STROKE.detalhe; // 1.5

/** número curto para o SVG (2 casas) */
export const n = (v) => +(+v).toFixed(2);
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const rad = (d) => (d * Math.PI) / 180;

/** atributos de traço carvão (redondo) */
export const st = (w = SW, c = C) => `stroke="${c}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;

/** id com prefixo opcional (o estado.idPrefix evita ids repetidos numa prancha) */
export const idAttr = (estado, id) => (id ? ` id="${(estado && estado.idPrefix) || ""}${id}"` : "");

/** <g> com id do estado */
export const grupo = (estado, id, body, attrs = "") => `<g${idAttr(estado, id)}${attrs ? ` ${attrs}` : ""}>${body}</g>`;

/** retângulo com contorno (r = raio do canto) */
export function caixa(x, y, w, h, fill, { r = 0, sw = SW, stroke = C, extra = "" } = {}) {
  const rr = r ? ` rx="${n(r)}"` : "";
  const s = sw ? ` ${st(sw, stroke)}` : "";
  return `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}"${rr} fill="${fill}"${s}${extra ? ` ${extra}` : ""}/>`;
}

export const circulo = (cx, cy, r, fill, sw = SW) => `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="${fill}"${sw ? ` ${st(sw)}` : ""}/>`;

/** caminho com contorno */
export const caminho = (d, fill = "none", sw = SW, extra = "") => `<path d="${d}" fill="${fill}" ${st(sw)}${extra ? ` ${extra}` : ""}/>`;

/**
 * Barras que representam texto (nunca texto legível). Carvão a 30 % por
 * padrão; a última linha é mais curta.
 */
export function barras(x, y, nLinhas, len, { cor = C, alfa = INK_ALPHA.texto, gap = 7, esp = 3, ultimo = 0.6 } = {}) {
  let s = "";
  for (let i = 0; i < nLinhas; i++) {
    const L = i === nLinhas - 1 && nLinhas > 1 ? len * ultimo : len;
    s += `<path d="M${n(x)} ${n(y + i * gap)}h${n(L)}" stroke="${cor}" stroke-opacity="${alfa}" stroke-width="${esp}" stroke-linecap="round"/>`;
  }
  return s;
}

/**
 * Tubo de largura constante com contorno: o mesmo caminho em carvão (largo)
 * e na cor (estreito). É o braço/perna da referência ("tubo que dobra").
 */
export function tubo(d, largura, cor, { cap = "round", sw = SW } = {}) {
  return (
    `<path d="${d}" fill="none" stroke="${C}" stroke-width="${n(largura + 2 * sw)}" stroke-linecap="${cap}" stroke-linejoin="round"/>` +
    `<path d="${d}" fill="none" stroke="${cor}" stroke-width="${n(largura)}" stroke-linecap="${cap}" stroke-linejoin="round"/>`
  );
}

/* ------------------------------------------------------------------ cor */

const hex2rgb = (h) => {
  const v = h.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16));
};
const rgb2hex = (r) => `#${r.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

/** mistura duas cores da paleta (t = 0 → a, 1 → b). Para transições de estado. */
export function mix(a, b, t) {
  const k = clamp01(t);
  if (k <= 0) return a;
  if (k >= 1) return b;
  const A = hex2rgb(a);
  const B = hex2rgb(b);
  return rgb2hex(A.map((c, i) => lerp(c, B[i], k)));
}

/* ------------------------------------------------------------- cubo chapado */

/**
 * Giro de cubo chapado (gramática 2.4.3 da referência), sem luz: a face que
 * sai achata para BAIXO, a que entra cresce de CIMA. As alturas seguem
 * cos/sen do ângulo normalizadas para somar h (a janela recorta).
 * faceSai(h) / faceEntra(h) desenham cada face em coordenadas da face
 * (0..w × 0..h); o fundo de cada face vem em fundoSai/fundoEntra.
 * t = 0 → só a face que sai; t = 1 → só a que entra.
 */
export function cuboChapado(w, h, t, { faceSai, faceEntra, fundoSai, fundoEntra, aresta = true }) {
  const k = clamp01(t);
  const a = (k * Math.PI) / 2;
  const cs = Math.cos(a);
  const sn = Math.sin(a);
  const hB = k <= 0 ? 0 : k >= 1 ? h : (h * sn) / (sn + cs); // face que entra (em cima)
  const hA = h - hB; // face que sai (embaixo)
  let s = "";
  if (hA > 0.01) {
    s += `<g transform="translate(0 ${n(hB)}) scale(1 ${n(hA / h)})">`;
    if (fundoSai) s += `<rect width="${w}" height="${h}" fill="${fundoSai}"/>`;
    s += faceSai ? faceSai(h) : "";
    s += "</g>";
  }
  if (hB > 0.01) {
    s += `<g transform="scale(1 ${n(hB / h)})">`;
    if (fundoEntra) s += `<rect width="${w}" height="${h}" fill="${fundoEntra}"/>`;
    s += faceEntra ? faceEntra(h) : "";
    s += "</g>";
  }
  if (aresta && hA > 0.01 && hB > 0.01) s += `<path d="M0 ${n(hB)}H${w}" stroke="${C}" stroke-opacity="${INK_ALPHA.janela}" stroke-width="${STROKE.janela}"/>`;
  return s;
}

/** onda 0..1..0 suave (para micro-laços que começam e terminam parados) */
export const onda = (t) => 0.5 - 0.5 * Math.cos(2 * Math.PI * t);
