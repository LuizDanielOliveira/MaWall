/**
 * MOTOR do motion chapado do login (Restaurant OS) — timeline determinística.
 *
 * O que é: um conjunto de funções PURAS que, dado um instante, devolvem o SVG
 * do quadro. Nada aqui usa relógio, setTimeout, requestAnimationFrame, acaso
 * ou estado global mutável: `render(t)` com o mesmo t devolve a mesma string,
 * no Node e no navegador. É isso que deixa a captura quadro a quadro exata e
 * paralelizável, e o laço verificável (render(0) === render(duração)).
 *
 * Unidade de tempo dentro do motor: QUADROS (f, número real; f = t × 30), a
 * mesma do storyboard (`03-storyboard-final.md` escreve tudo em q). Unidade
 * de espaço: px do master 1440×1440.
 *
 * Peças:
 *  - números e cores ............ n, mixColor, mix, inkOver
 *  - tempo e curvas ............. easeOf, prog, pulse, wave, keys, stagger, invertEase
 *  - SVG ........................ attrs, el, group, tf (translate/scaleAbout/rotateAbout)
 *  - geometria .................. rectPath, cornerRectPath, sectorPath, polyline*, arcPoints
 *  - revelações ................. strokeReveal (stroke-dasharray), growRect (barra),
 *                                 hingeRect (dobradiça), wipeRect (máscara), cubeRoll
 *  - contexto do quadro ......... createContext (clipPath com ids determinísticos)
 *  - janelas e camadas .......... winPath, layerMotion, windowSvg
 *  - renderizador ............... createRenderer(score) → { render(t), duration, frames }
 *
 * O "score" (a coreografia) mora em ./score.js; as ilustrações das janelas em
 * ./art/*.js (contrato no README e em windowSvg abaixo).
 */
import { FRAME, PALETTE as P, STROKE, EASE, clamp01, lerp, ink } from "./style.js";

export const FPS = FRAME.fps;
export const SIZE = FRAME.size;
export { clamp01, lerp };

/* ------------------------------------------------------------------------ */
/* Números e cores                                                           */
/* ------------------------------------------------------------------------ */

/** Número curto e estável para o SVG (2 casas; nunca "-0"). */
export function n(v) {
  const r = Math.round(v * 100) / 100;
  return r === 0 ? "0" : String(r);
}

/** 4 casas: fatores de escala e opacidades pequenas. */
export function n4(v) {
  const r = Math.round(v * 10000) / 10000;
  return r === 0 ? "0" : String(r);
}

export function hexToRgb(hex) {
  const h = hex.replace("#", "");
  const v = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

export function rgbToHex([r, g, b]) {
  const c = (x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0");
  return `#${c(r)}${c(g)}${c(b)}`;
}

/** Mistura de duas cores hex (t = 0 → a, 1 → b). Nas pontas devolve a cor exata. */
export function mixColor(a, b, t) {
  if (t <= 0 || a === b) return a;
  if (t >= 1) return b;
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  return rgbToHex([lerp(A[0], B[0], t), lerp(A[1], B[1], t), lerp(A[2], B[2], t)]);
}

/** Interpola número, cor hex, ponto {x,y} ou lista. Nas pontas devolve o valor exato. */
export function mix(a, b, t) {
  if (t <= 0) return a;
  if (t >= 1) return b;
  if (typeof a === "number") return lerp(a, b, t);
  if (typeof a === "string") return mixColor(a, b, t);
  if (Array.isArray(a)) return a.map((v, i) => mix(v, b[i], t));
  if (a && typeof a === "object") return Object.fromEntries(Object.keys(a).map((k) => [k, mix(a[k], b[k], t)]));
  return t < 0.5 ? a : b;
}

/**
 * Carvão com alfa, já composto sobre o fundo (cor opaca). Linhas que se
 * cruzam ou se sobrepõem (bordas compartilhadas de janelas e ladrilhos) não
 * escurecem em dobro, e a borda fica igual dos dois lados.
 */
export function inkOver(alpha, bg = P.papel) {
  return mixColor(bg, P.carvao, alpha);
}

/* ------------------------------------------------------------------------ */
/* Tempo e curvas                                                            */
/* ------------------------------------------------------------------------ */

/** Nome de curva (style.js EASE_CURVES) ou função → função. */
export function easeOf(e) {
  if (typeof e === "function") return e;
  if (!e || e === "linear") return EASE.linear;
  const fn = EASE[e];
  if (!fn) throw new Error(`curva desconhecida: ${e}`);
  return fn;
}

/**
 * Progresso com curva do trecho [a, b] (em quadros) no quadro f.
 * f <= a → 0 exato; f >= b → 1 exato (as pontas nunca dependem da curva).
 */
export function prog(f, a, b, e = "entrar") {
  if (b <= a) return f >= b ? 1 : 0;
  const u = (f - a) / (b - a);
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  return easeOf(e)(u);
}

/** Progresso linear sem curva (0..1). */
export const lin = (f, a, b) => prog(f, a, b, "linear");

/**
 * 1 → pico → 1 entre a e b (pico em `mid`, padrão o meio). Fora do trecho
 * devolve 1 EXATO: escala que respira sempre fecha no valor de repouso.
 */
export function pulse(f, a, b, peak, e = "mover", mid = (a + b) / 2) {
  if (f <= a || f >= b) return 1;
  if (f <= mid) return lerp(1, peak, prog(f, a, mid, e));
  return lerp(peak, 1, prog(f, mid, b, e));
}

/** Senoide que começa e termina em 0 (balanço de luminária, oscilação). */
export function wave(f, a, b, amp, periods = 1) {
  if (f <= a || f >= b) return 0;
  return amp * Math.sin(((f - a) / (b - a)) * periods * 2 * Math.PI);
}

/**
 * Chaves: [[f0, v0], [f1, v1, curva?], ...] → valor em f. Antes da primeira
 * chave vale v0; depois da última, o último valor. A curva de cada trecho é
 * a da chave de DESTINO (padrão "mover"). Aceita número, cor, ponto ou lista.
 */
export function keys(f, ks) {
  if (f <= ks[0][0]) return ks[0][1];
  for (let i = 1; i < ks.length; i++) {
    const [f1, v1, e = "mover"] = ks[i];
    if (f < f1) {
      const [f0, v0] = ks[i - 1];
      return mix(v0, v1, prog(f, f0, f1, e));
    }
  }
  return ks[ks.length - 1][1];
}

/** Escalonamento: início do i-ésimo de uma cascata. `order` reordena (lista de índices). */
export function stagger(i, step, base = 0, order = null) {
  const k = order ? order.indexOf(i) : i;
  return base + (k < 0 ? i : k) * step;
}

/** Inversa numérica de uma curva: u tal que ease(u) = y (bisseção, 40 passos). */
export function invertEase(e, y) {
  const fn = easeOf(e);
  if (y <= 0) return 0;
  if (y >= 1) return 1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2;
    if (fn(mid) < y) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/* ------------------------------------------------------------------------ */
/* SVG                                                                       */
/* ------------------------------------------------------------------------ */

/** Atributos em ordem de inserção; null/undefined/false somem; número via n(). */
export function attrs(o) {
  let s = "";
  for (const k in o) {
    const v = o[k];
    if (v === undefined || v === null || v === false) continue;
    s += ` ${k}="${typeof v === "number" ? n(v) : v}"`;
  }
  return s;
}

export function el(tag, a = {}, children = null) {
  return children === null || children === undefined ? `<${tag}${attrs(a)}/>` : `<${tag}${attrs(a)}>${children}</${tag}>`;
}

/** <g> que some quando vazio ou invisível; sem atributos vira o próprio conteúdo. */
export function group(a, children) {
  if (!children) return "";
  if (a && a.opacity !== undefined && a.opacity !== null && a.opacity <= 0) return "";
  const clean = {};
  let any = false;
  for (const k in a || {}) {
    const v = a[k];
    if (v === undefined || v === null || v === false) continue;
    if (k === "opacity" && v >= 1) continue;
    clean[k] = k === "opacity" ? n4(v) : v;
    any = true;
  }
  return any ? el("g", clean, children) : children;
}

/** Transformações em string; a identidade devolve null (o atributo some). */
export const tf = {
  translate(x, y = 0) {
    return Math.abs(x) < 1e-4 && Math.abs(y) < 1e-4 ? null : `translate(${n(x)} ${n(y)})`;
  },
  scaleAbout(cx, cy, sx, sy = sx) {
    if (Math.abs(sx - 1) < 1e-5 && Math.abs(sy - 1) < 1e-5) return null;
    return `matrix(${n4(sx)} 0 0 ${n4(sy)} ${n(cx - sx * cx)} ${n(cy - sy * cy)})`;
  },
  rotateAbout(deg, cx, cy) {
    return Math.abs(deg) < 1e-4 ? null : `rotate(${n4(deg)} ${n(cx)} ${n(cy)})`;
  },
  join(...ts) {
    const s = ts.filter(Boolean).join(" ");
    return s || null;
  },
};

/** Traço padrão dos desenhos (carvão, cap/join redondos). */
export const strokeAttrs = (w = STROKE.contorno, color = P.carvao) => ({
  stroke: color,
  "stroke-width": w,
  "stroke-linejoin": "round",
  "stroke-linecap": "round",
});

/* ------------------------------------------------------------------------ */
/* Geometria                                                                 */
/* ------------------------------------------------------------------------ */

export const rad = (deg) => (deg * Math.PI) / 180;
export const polarXY = (cx, cy, r, deg) => ({ x: cx + r * Math.cos(rad(deg)), y: cy + r * Math.sin(rad(deg)) });

export function rectPath(x, y, w, h) {
  return `M${n(x)} ${n(y)}H${n(x + w)}V${n(y + h)}H${n(x)}Z`;
}

/**
 * Retângulo com UM canto arredondado (tl|tr|br|bl), raio elíptico (rx, ry)
 * para acompanhar a dobradiça sem `vector-effect`. corner nulo → retângulo.
 */
export function cornerRectPath(x, y, w, h, corner, rx = 48, ry = rx) {
  if (!corner || rx <= 0 || ry <= 0) return rectPath(x, y, w, h);
  rx = Math.min(rx, w);
  ry = Math.min(ry, h);
  const X = x + w;
  const Y = y + h;
  const a = (ex, ey) => `A${n(rx)} ${n(ry)} 0 0 1 ${n(ex)} ${n(ey)}`;
  switch (corner) {
    case "tl":
      return `M${n(x)} ${n(y + ry)}${a(x + rx, y)}H${n(X)}V${n(Y)}H${n(x)}Z`;
    case "tr":
      return `M${n(x)} ${n(y)}H${n(X - rx)}${a(X, y + ry)}V${n(Y)}H${n(x)}Z`;
    case "br":
      return `M${n(x)} ${n(y)}H${n(X)}V${n(Y - ry)}${a(X - rx, Y)}H${n(x)}Z`;
    case "bl":
      return `M${n(x)} ${n(y)}H${n(X)}V${n(Y)}H${n(x + rx)}${a(x, Y - ry)}Z`;
    default:
      return rectPath(x, y, w, h);
  }
}

/** Setor de coroa (rosca): raios r0 < r1, ângulos a0 < a1 em graus (0° = leste, horário). */
export function sectorPath(cx, cy, r0, r1, a0, a1) {
  const span = a1 - a0;
  if (span <= 0.01 || r1 <= r0) return "";
  if (span >= 359.99) {
    // coroa inteira: círculo de fora num sentido e o de dentro no outro (furo com nonzero)
    const c = (r, sw) => `M${n(cx + r)} ${n(cy)}A${n(r)} ${n(r)} 0 1 ${sw} ${n(cx - r)} ${n(cy)}A${n(r)} ${n(r)} 0 1 ${sw} ${n(cx + r)} ${n(cy)}Z`;
    return c(r1, 1) + c(r0, 0);
  }
  const large = span > 180 ? 1 : 0;
  const A = polarXY(cx, cy, r1, a0);
  const B = polarXY(cx, cy, r1, a1);
  const C = polarXY(cx, cy, r0, a1);
  const D = polarXY(cx, cy, r0, a0);
  return `M${n(A.x)} ${n(A.y)}A${n(r1)} ${n(r1)} 0 ${large} 1 ${n(B.x)} ${n(B.y)}L${n(C.x)} ${n(C.y)}A${n(r0)} ${n(r0)} 0 ${large} 0 ${n(D.x)} ${n(D.y)}Z`;
}

export function polylineD(pts) {
  return pts.map((p, i) => `${i ? "L" : "M"}${n(p.x ?? p[0])} ${n(p.y ?? p[1])}`).join("");
}

const px = (p) => (p.x !== undefined ? p.x : p[0]);
const py = (p) => (p.y !== undefined ? p.y : p[1]);

export function polylineLength(pts) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(px(pts[i]) - px(pts[i - 1]), py(pts[i]) - py(pts[i - 1]));
  return L;
}

/** Ponto a uma distância d ao longo da polilinha (com o ângulo do trecho). */
export function pointAlong(pts, d) {
  if (d <= 0) return { x: px(pts[0]), y: py(pts[0]), i: 0 };
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const x0 = px(pts[i - 1]);
    const y0 = py(pts[i - 1]);
    const seg = Math.hypot(px(pts[i]) - x0, py(pts[i]) - y0);
    if (acc + seg >= d && seg > 0) {
      const u = (d - acc) / seg;
      return { x: x0 + (px(pts[i]) - x0) * u, y: y0 + (py(pts[i]) - y0) * u, i };
    }
    acc += seg;
  }
  const last = pts[pts.length - 1];
  return { x: px(last), y: py(last), i: pts.length - 1 };
}

/** Pontos de um arco (graus, sentido de a0 para a1), passo ≈ step px. */
export function arcPoints(cx, cy, r, a0, a1, step = 2) {
  const len = Math.abs(rad(a1 - a0)) * r;
  const k = Math.max(2, Math.ceil(len / step));
  const out = [];
  for (let i = 0; i <= k; i++) out.push(polarXY(cx, cy, r, lerp(a0, a1, i / k)));
  return out;
}

/** Segmento reto amostrado (para compor caminhos densos com arcos). */
export function linePoints(a, b, step = 2) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const k = Math.max(1, Math.ceil(len / step));
  const out = [];
  for (let i = 0; i <= k; i++) out.push({ x: lerp(a.x, b.x, i / k), y: lerp(a.y, b.y, i / k) });
  return out;
}

/** Concatena listas de pontos sem repetir a junta. */
export function joinPoints(...lists) {
  const out = [];
  for (const l of lists) for (const p of l) {
    const q = out[out.length - 1];
    if (q && Math.abs(q.x - p.x) < 1e-6 && Math.abs(q.y - p.y) < 1e-6) continue;
    out.push(p);
  }
  return out;
}

/* ------------------------------------------------------------------------ */
/* Revelações                                                                */
/* ------------------------------------------------------------------------ */

/**
 * Desenho de linha por stroke-dasharray com pathLength="1" (serve para
 * qualquer path, sem medir comprimento). p = quanto da linha está visível.
 *   mode "start"  : desenha do começo para o fim (visível [0, p])
 *   mode "end"    : desenha do fim para o começo (visível [1-p, 1]);
 *                   também é o "apagar a partir do começo" com p decrescente
 *   mode "middle" : visível só as pontas, [0, p/2] e [1-p/2, 1]: com p
 *                   decrescendo é o "apagar do meio para as pontas"; com p
 *                   crescendo é o "redesenhar das pontas para o meio"
 *   mode "center" : visível o miolo [(1-p)/2, (1+p)/2] (cresce do meio)
 * p <= 0 → "" (nada é emitido; evita o pontinho do cap redondo).
 */
export function strokeReveal(d, p, mode = "start", a = {}) {
  if (!d || p <= 0.0005) return "";
  if (p >= 0.9995) return el("path", { d, fill: "none", ...a });
  const q = Math.max(0, Math.min(1, p));
  let dash;
  let off = null;
  switch (mode) {
    case "end":
      dash = `${n4(q)} 2`;
      off = n4(-(1 - q));
      break;
    case "middle":
      dash = `${n4(q / 2)} ${n4(1 - q)} ${n4(q / 2)} 2`;
      break;
    case "center":
      dash = `${n4(q)} 2`;
      off = n4(-(1 - q) / 2);
      break;
    default:
      dash = `${n4(q)} 2`;
  }
  return el("path", { d, fill: "none", pathLength: 1, "stroke-dasharray": dash, "stroke-dashoffset": off, ...a });
}

/**
 * Barra que cresce pelo eixo: devolve o retângulo {x,y,w,h} do trecho
 * visível. from = lado preso ("left" cresce para a direita, "top" para
 * baixo, etc.).
 */
export function growRect(r, p, from = "left") {
  const q = clamp01(p);
  switch (from) {
    case "right":
      return { x: r.x + r.w * (1 - q), y: r.y, w: r.w * q, h: r.h };
    case "top":
      return { x: r.x, y: r.y, w: r.w, h: r.h * q };
    case "bottom":
      return { x: r.x, y: r.y + r.h * (1 - q), w: r.w, h: r.h * q };
    default:
      return { x: r.x, y: r.y, w: r.w * q, h: r.h };
  }
}

/** Dobradiça nos dois eixos a partir de um canto (tl|tr|br|bl): {x,y,w,h}. */
export function hingeRect(r, sx, sy, anchor = "tl") {
  const w = r.w * clamp01(sx);
  const h = r.h * clamp01(sy);
  const x = anchor === "tr" || anchor === "br" ? r.x + r.w - w : r.x;
  const y = anchor === "bl" || anchor === "br" ? r.y + r.h - h : r.y;
  return { x, y, w, h };
}

/**
 * Máscara de varredura: o retângulo visível de r quando uma borda reta anda
 * a partir de `from` ("left" revela da esquerda para a direita...).
 */
export const wipeRect = (r, p, from = "left") => growRect(r, p, from);

/* ------------------------------------------------------------------------ */
/* Contexto do quadro (defs com ids determinísticos)                         */
/* ------------------------------------------------------------------------ */

/**
 * ns: espaço de nomes dos ids. O quadro inteiro usa "" (k0, k1…); o login ao vivo
 * dá um contexto por camada (`buildFilm().layers`), com ids que não mudam quando
 * outra camada ganha ou perde um recorte.
 */
export function createContext(ns = "") {
  const defs = [];
  let seq = 0;
  return {
    defs,
    uid(prefix = "u") {
      return `${ns}${prefix}${seq++}`;
    },
    /** Registra um clipPath (conteúdo SVG em coordenadas absolutas do uso) e devolve url(#id). */
    clip(shapeSvg) {
      const id = this.uid("k");
      defs.push(`<clipPath id="${id}">${shapeSvg}</clipPath>`);
      return `url(#${id})`;
    },
    clipRect(r) {
      return this.clip(`<rect x="${n(r.x)}" y="${n(r.y)}" width="${n(Math.max(0, r.w))}" height="${n(Math.max(0, r.h))}"/>`);
    },
    clipPathD(d, evenodd = false) {
      return this.clip(`<path d="${d}"${evenodd ? ' clip-rule="evenodd"' : ""}/>`);
    },
  };
}

/* ------------------------------------------------------------------------ */
/* Cubo chapado que rola                                                     */
/* ------------------------------------------------------------------------ */

/**
 * Troca de face como cubo chapado rolando para baixo: a face de saída desce
 * e achata contra a borda de baixo; a de entrada nasce de cima e estica.
 * Sem luz nem sombra: só faces chapadas e a aresta. Coordenadas locais.
 *   { x, y, w, h, p, fromSvg, toSvg, fromFill, toFill, edge }
 */
export function cubeRoll(ctx, o) {
  const { x = 0, y = 0, w, h } = o;
  const p = clamp01(o.p);
  const face = (fill, svg) => (fill ? `<rect x="${n(x)}" y="${n(y)}" width="${n(w)}" height="${n(h)}" fill="${fill}"/>` : "") + (svg || "");
  if (p <= 0) return face(o.fromFill, o.fromSvg);
  if (p >= 1) return face(o.toFill, o.toSvg);
  const yb = y + p * h;
  let s = "";
  if (p > 0.002) {
    const k = ctx.clipRect({ x, y, w, h: p * h });
    s += `<g clip-path="${k}"><g transform="matrix(1 0 0 ${n4(p)} 0 ${n(y - p * y)})">${face(o.toFill, o.toSvg)}</g></g>`;
  }
  if (p < 0.998) {
    const k = ctx.clipRect({ x, y: yb, w, h: h - p * h });
    s += `<g clip-path="${k}"><g transform="matrix(1 0 0 ${n4(1 - p)} 0 ${n(yb - (1 - p) * y)})">${face(o.fromFill, o.fromSvg)}</g></g>`;
  }
  if (o.edge !== false) s += `<path d="M${n(x)} ${n(yb)}H${n(x + w)}" stroke="${o.edge || inkOver(0.55)}" stroke-width="${STROKE.janela}"/>`;
  return s;
}

/* ------------------------------------------------------------------------ */
/* Janelas e camadas                                                         */
/* ------------------------------------------------------------------------ */

export const LAYER_ORDER = Object.freeze(["chao", "objetos", "suspensos", "pessoas", "porta"]);

/** Contorno da janela, com o canto-memória (r 48) quando houver. */
export function winPath(r, corner = null, radius = 48) {
  return cornerRectPath(r.x, r.y, r.w, r.h, corner, radius);
}

/**
 * Como uma camada aparece/some. p = presença (0 escondida, 1 no lugar), já
 * com curva. Devolve { transform, clip } em coordenadas LOCAIS da janela
 * (origem no canto superior esquerdo); clip é aplicado por fora da
 * transformação (a máscara fica parada e o conteúdo anda por baixo dela).
 *
 * Tipos (geometria g = { w, h, piso }, piso = y local do topo do chão):
 *   subir        sobe da borda de baixo (dist = altura do chão, ou h)
 *   subirChao    sobe de trás da linha do chão (máscara acima do piso)
 *   subirBorda   sobe da borda de baixo da janela (dist = h)
 *   descer       desce da borda de cima (dist 90)
 *   deslizar     anda 18 px a partir de uma borda (opts.de "esq"|"dir"),
 *                revelado por uma varredura que sai da mesma borda
 *   deslizarLonge entra inteiro pela esquerda (dist = w)
 *   crescer      escala a partir do centro da janela
 *   afundar      some para baixo: atrás do chão se houver, senão pela borda
 *   recolher     sobe e some pela borda de cima (suspensos na saída)
 *   descerChao   o chão sai pela borda de baixo
 *   propria      o motor não mexe; a arte usa estado.entrada[camada]
 *   rolar        (tratado em windowSvg: cubo chapado da face vazia para a camada)
 */
export function layerMotion(kind, p, g, opts = {}) {
  const q = clamp01(p);
  if (q >= 1 || kind === "propria" || kind === "rolar") return { transform: null, clip: null };
  const { w, h } = g;
  const piso = g.piso ?? h;
  switch (kind) {
    case "subir":
    case "descerChao": {
      // chão de altura conhecida sobe só a própria altura; sem piso, sobe da borda de baixo
      const d = opts.dist ?? (g.piso === undefined || g.piso === null ? h : Math.max(h - piso, 8));
      return { transform: tf.translate(0, (1 - q) * (d + 2)), clip: null };
    }
    case "subirChao":
    case "afundar": {
      if (g.piso === undefined || g.piso === null) {
        return { transform: tf.translate(0, (1 - q) * (opts.dist ?? h)), clip: null };
      }
      return { transform: tf.translate(0, (1 - q) * (opts.dist ?? piso)), clip: { x: -2, y: -2, w: w + 4, h: piso + 2.5 } };
    }
    case "subirBorda":
      return { transform: tf.translate(0, (1 - q) * (opts.dist ?? h)), clip: null };
    case "descer":
    case "recolher":
      return { transform: tf.translate(0, -(1 - q) * (opts.dist ?? 90)), clip: null };
    case "deslizar": {
      const fromRight = opts.de === "dir";
      const d = (opts.dist ?? 18) * (1 - q);
      const wr = wipeRect({ x: -2, y: -2, w: w + 4, h: h + 4 }, q, fromRight ? "right" : "left");
      return { transform: tf.translate(fromRight ? d : -d, 0), clip: wr };
    }
    case "deslizarLonge":
      return { transform: tf.translate(-(1 - q) * (opts.dist ?? w), 0), clip: null };
    case "partir":
      // saída pela borda da direita (a moto vai embora): presença 1 → 0 anda para +x
      return { transform: tf.translate((1 - q) * (opts.dist ?? w), 0), clip: null };
    case "crescer":
      return { transform: tf.scaleAbout(w / 2, h / 2, Math.max(q, 0.0001)), clip: null };
    default:
      return { transform: null, clip: null };
  }
}

/**
 * Uma janela inteira: fundo, conteúdo recortado (camadas com entrada e
 * saída), linhas internas e moldura.
 *
 * spec = {
 *   rect: {x,y,w,h}, corner: "tl"|null, fill,
 *   layers: [{ name, svg, kind, p, opts }],   // svg em coordenadas locais
 *   frame: { color, width } | null,
 *   overlay: string (SVG absoluto desenhado por cima da moldura), opcional
 * }
 */
export function windowSvg(ctx, spec) {
  const { rect: r, corner } = spec;
  // local: tamanho de projeto do conteúdo. Quando a janela está encolhida (o painel
  // que o L puxa, revisão 09/10 b), o conteúdo escala junto em vez de ser recortado.
  const local = spec.local || { w: r.w, h: r.h };
  const sx = r.w / local.w;
  const sy = r.h / local.h;
  const scaled = Math.abs(sx - 1) > 1e-6 || Math.abs(sy - 1) > 1e-6;
  const d = winPath(r, corner, spec.radius ?? 48);
  let s = `<path d="${d}" fill="${spec.fill}"/>`;
  let inner = "";
  const g = { w: local.w, h: local.h, piso: spec.piso };
  for (const L of spec.layers || []) {
    if (!L.svg || L.p <= 0) continue;
    if (L.kind === "rolar" && L.p < 1) {
      inner += cubeRoll(ctx, { x: 0, y: 0, w: local.w, h: local.h, p: L.p, fromSvg: "", toSvg: L.svg, fromFill: spec.fill, toFill: spec.fill });
      continue;
    }
    const m = layerMotion(L.kind, L.p, g, L.opts || {});
    let body = m.transform ? `<g transform="${m.transform}">${L.svg}</g>` : L.svg;
    if (m.clip) body = `<g clip-path="${ctx.clipRect(m.clip)}">${body}</g>`;
    inner += body;
  }
  if (inner) {
    const k = ctx.clipPathD(d);
    const t = scaled ? `translate(${n(r.x)} ${n(r.y)}) scale(${n4(sx)} ${n4(sy)})` : `translate(${n(r.x)} ${n(r.y)})`;
    s += `<g clip-path="${k}"><g transform="${t}">${inner}</g></g>`;
  }
  if (spec.lines) s += spec.lines;
  if (spec.frame) s += `<path d="${d}" fill="none" stroke="${spec.frame.color}" stroke-width="${n(spec.frame.width)}"/>`;
  if (spec.overlay) s += spec.overlay;
  return s;
}

/* ------------------------------------------------------------------------ */
/* Renderizador                                                              */
/* ------------------------------------------------------------------------ */

/**
 * score = { duration (s), draw(f, ctx) → string SVG do corpo (sem fundo) }.
 * render(t, { wrap }) devolve o <svg> completo do instante t (s).
 * wrap = true dobra t no laço (prévia tocando); a captura usa wrap = false
 * para que render(duração) prove de verdade que o fim volta ao começo.
 */
export function createRenderer(score, { size = SIZE } = {}) {
  const frames = Math.round(score.duration * FPS);
  return {
    duration: score.duration,
    frames,
    fps: FPS,
    frameAt(t, wrap = false) {
      let f = Math.round(t * FPS * 1e4) / 1e4;
      if (wrap) f = ((f % frames) + frames) % frames;
      return f;
    },
    render(t, { wrap = false } = {}) {
      const f = this.frameAt(t, wrap);
      const ctx = createContext();
      const body = score.draw(f, ctx);
      return (
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" width="${size}" height="${size}">` +
        (ctx.defs.length ? `<defs>${ctx.defs.join("")}</defs>` : "") +
        `<rect width="${SIZE}" height="${SIZE}" fill="${P.papel}"/>` +
        body +
        `</svg>`
      );
    },
    /**
     * O mesmo quadro em camadas estáveis (score.layers): uma string por chave de
     * score.LAYER_KEYS, cada uma com os próprios recortes na frente e ids no
     * espaço `${ns}${índice}-`. É o que o worker do login transforma em remendos.
     */
    renderLayers(t, { wrap = false, ns = "lm" } = {}) {
      const f = this.frameAt(t, wrap);
      const ctxs = [];
      const parts = score.layers(f, (i) => (ctxs[i] ??= createContext(`${ns}${i}-`)));
      return parts.map((s, i) => (ctxs[i]?.defs.length ? ctxs[i].defs.join("") + s : s));
    },
  };
}

/** Atalho: tinta do style.js (rgba) para quem prefere alfa real. */
export { ink };
