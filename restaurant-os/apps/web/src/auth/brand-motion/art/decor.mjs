/**
 * B9 — decorativos (03-storyboard-final §2.3 e §9 B9), em coordenadas do master.
 *   tp.*  tampas do canal em cruz: existem do pôster ao fim e NUNCA se movem
 *         (tp.topo leva os 2 chevrons fechados: a unica seta do filme, Recebe -> Conecta)
 *   ab.*  abas presas aos blocos: crescem pelo eixo longo saindo de baixo da borda
 * Barras: retangulos chapados com moldura de janela (carvao 55 %), tampa de outra cor.
 */
import { tampas as tampasGeo } from "../layout-final.mjs";
import { P, C, n, WIN, rect, clamp01, scaleAt } from "./kit-b.mjs";

const T = tampasGeo();
const bar = (b, fill, id = "") => `<rect${id ? ` id="${id}"` : ""} x="${n(b.x)}" y="${n(b.y)}" width="${n(b.w)}" height="${n(b.h)}" fill="${fill}" ${WIN}/>`;

/** chevron fechado 11x14; aceso = miolo mostarda que cresce do centro (ponto). */
function chevron(id, x, y, lit = 0) {
  const d = `M${x} ${y} L${x + 11} ${y + 7} L${x} ${y + 14} L${x + 4} ${y + 7} Z`;
  const k = clamp01(lit);
  const core = k > 0 ? `<path d="${d}" fill="${P.mostarda}" ${scaleAt(k, k, x + 5, y + 7)}/>` : "";
  return `<g id="${id}"><path d="${d}" fill="${P.branco}"/>${core}<path d="${d}" fill="none" stroke="${C}" stroke-width="1.5" stroke-linejoin="round"/></g>`;
}

/** as 4 tampas (pôster incluso). chev = [aceso1, aceso2] de 0 a 1. */
export function tampas({ chev = [0, 0] } = {}) {
  const b = T.topo.bar;
  const cy = b.y + (b.h - 14) / 2;
  return (
    `<g id="tp">` +
    `<g id="tp.topo">${bar(T.topo.bar, T.topo.barFill)}${bar(T.topo.cap, T.topo.capFill)}${chevron("tp.chev1", b.x + 25, cy, chev[0])}${chevron("tp.chev2", b.x + 40, cy, chev[1])}</g>` +
    bar(T.esquerda.bar, T.esquerda.barFill, "tp.esq") +
    bar(T.direita.bar, T.direita.barFill, "tp.dir") +
    `<g id="tp.baixo">${bar(T.baixo.bar, T.baixo.barFill)}${bar(T.baixo.cap, T.baixo.capFill)}</g>` +
    `</g>`
  );
}

/* --------------------------------------------------------------- abas --- */

export const ABAS = {
  // hachura "codigo de barras" presa a borda esq. de S1
  s1: { x: 301, y: 434, w: 27, h: 90, pivo: "topo" },
  // aba salvia + tampa salvia800 presa a borda dir. de C2
  c2: { x: 1192, y: 452, w: 27, h: 108, pivo: "topo" },
  // barra terracota200 + tampa terracota sob a borda de baixo de E1
  e1: { x: 1033, y: 986, w: 207, h: 27, pivo: "esq" },
};

function abaCorpo(id) {
  const a = ABAS[id];
  if (id === "s1") {
    const stripes = Array.from({ length: 12 }, (_, i) => `M${a.x + 4} ${n(a.y + 9 + i * 6.5)} H${a.x + a.w - 4}`).join(" ");
    return `${rect(a.x, a.y, a.w, a.h, P.papel, { stroke: WIN })}<path d="${stripes}" stroke="${C}" stroke-width="1.5"/>`;
  }
  if (id === "c2") return `${rect(a.x, a.y, a.w, 81, P.salvia, { stroke: WIN })}${rect(a.x, a.y + 81, a.w, 27, P.salvia800, { stroke: WIN })}`;
  return `${rect(a.x, a.y, 180, a.h, P.terracota200, { stroke: WIN })}${rect(a.x + 180, a.y, 27, a.h, P.terracota, { stroke: WIN })}`;
}

/** aba crescendo pelo eixo longo (p 0..1, curva `entrar`/`sair` com quem anima). */
export function aba(id, { p = 1 } = {}) {
  const k = clamp01(p);
  if (k <= 0) return `<g id="ab.${id}"></g>`;
  const a = ABAS[id];
  const t = a.pivo === "topo" ? scaleAt(1, k, a.x, a.y) : scaleAt(k, 1, a.x, a.y);
  return `<g id="ab.${id}" ${t}>${abaCorpo(id)}</g>`;
}

export const abas = (e = {}) => ["s1", "c2", "e1"].map((id) => aba(id, { p: e[id] ?? 1 })).join("");
