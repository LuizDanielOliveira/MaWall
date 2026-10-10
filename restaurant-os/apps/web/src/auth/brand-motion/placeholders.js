/**
 * MARCADORES das ilustrações — mesma interface que a arte final (§9 do
 * 03-storyboard-final.md), para o motor rodar enquanto os lotes A e B são
 * desenhados. NÃO são a arte: são as cenas da prancha 03 com os parâmetros
 * animados ligados, para provar a coreografia.
 *
 * Contrato de cada janela:
 *   { id, w, h, piso?, camadas: { chao, objetos, suspensos, pessoas, porta } }
 *   cada camada: (estado) => string <g> SVG em coordenadas LOCAIS da janela
 *   (origem no canto superior esquerdo). O motor recorta pela janela e faz a
 *   entrada/saída da camada; os parâmetros da cena chegam em `estado`
 *   (ver windowState em score.js). `estado.entrada[camada]` é o progresso
 *   linear da entrada (para quem anima a própria entrada, ex. cascata).
 *   `estado.ctx.clipRect(r)` registra um clipPath local; `estado.cubeRoll(o)`
 *   faz a troca de face de cubo chapado.
 *
 * Figurantes: { render(id, estado) → SVG em coordenadas do master }.
 * Construtor de pessoa (A0): pessoa({ x, base, H, cores, pose, lado }).
 */
import { PALETTE as P, STROKE } from "./style.js";
import { n, prog, lerp, clamp01, mixColor, inkOver, keys, pointAlong, strokeReveal, polarXY } from "./engine.js";

const C = P.carvao;
const LINE = inkOver(0.55);
const st = (w = STROKE.contorno, c = C) => `stroke="${c}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;
const bars = (x, y, count, len, color = C, op = 0.3, gap = 9) =>
  Array.from({ length: count }, (_, i) => `<path d="M${n(x)} ${n(y + i * gap)}h${n(i === count - 1 ? len * 0.6 : len)}" stroke="${color}" stroke-opacity="${op}" stroke-width="3" stroke-linecap="round"/>`).join("");
const mixPt = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];

/* ------------------------------------------------------------------------ */
/* Construtor de pessoa (marcador do A0)                                     */
/* ------------------------------------------------------------------------ */

/**
 * pessoa({ x, base, H, cores, pose, lado })
 *   cores: { pele, cabelo, roupa, calca, avental, chapeu }
 *   pose:  { bracoErguido 0..1, objeto: "tablet"|"celular"|null }
 *   lado:  1 (braço ativo à direita) | -1 (espelhado)
 */
export function pessoa({ x, base, H: h, cores = {}, pose = {}, lado = 1 }) {
  const c = { pele: P.terracota200, cabelo: C, roupa: P.salvia, calca: C, ...cores };
  const head = base - 8 * h + h / 2;
  const sh = base - 8 * h + 1.25 * h;
  const hip = sh + 2.6 * h;
  const e = clamp01(pose.bracoErguido ?? 0);
  const s0 = mixPt([x + 0.1 * h, sh + 0.3 * h], [x + 0.4 * h, sh + 0.3 * h], e);
  const q = mixPt([x + 0.35 * h, sh + 1.7 * h], [x + 1.2 * h, sh - 0.4 * h], e);
  const e1 = mixPt([x + 0.25 * h, sh + 2.7 * h], [x + 1.0 * h, sh - 1.6 * h], e);
  const hand = mixPt([x + 0.27 * h, sh + 2.95 * h], [x + 1.0 * h, sh - 1.9 * h], e);
  const armD = `M${n(s0[0])} ${n(s0[1])}Q${n(q[0])} ${n(q[1])} ${n(e1[0])} ${n(e1[1])}`;
  const backArm = `M${n(x - 0.55 * h)} ${n(sh + 0.3 * h)}Q${n(x - 0.75 * h)} ${n(sh + 1.6 * h)} ${n(x - 0.6 * h)} ${n(sh + 2.6 * h)}`;
  let obj = "";
  if (pose.objeto === "tablet") obj = `<rect x="${n(hand[0] - 0.9 * h)}" y="${n(hand[1] - 1.2 * h)}" width="${n(1.25 * h)}" height="${n(0.95 * h)}" rx="1.5" fill="${C}"/><path d="M${n(hand[0] - 0.65 * h)} ${n(hand[1] - 0.45 * h)}v-${n(0.25 * h)}M${n(hand[0] - 0.35 * h)} ${n(hand[1] - 0.45 * h)}v-${n(0.4 * h)}M${n(hand[0] - 0.05 * h)} ${n(hand[1] - 0.45 * h)}v-${n(0.25 * h)}" stroke="${P.salvia200}" stroke-width="2"/>`;
  if (pose.objeto === "celular") obj = `<rect x="${n(hand[0] - 0.25 * h)}" y="${n(hand[1] - 1.0 * h)}" width="${n(0.55 * h)}" height="${n(0.9 * h)}" rx="1.5" fill="${C}"/><rect x="${n(hand[0] - 0.17 * h)}" y="${n(hand[1] - 0.92 * h)}" width="${n(0.39 * h)}" height="${n(0.6 * h)}" fill="${P.salvia200}"/>`;
  const body = `<g>
    <path d="${backArm}" fill="none" stroke="${C}" stroke-width="${n(0.42 * h + 4.5)}" stroke-linecap="round"/><path d="${backArm}" fill="none" stroke="${c.roupa}" stroke-width="${n(0.42 * h)}" stroke-linecap="round"/>
    <path d="M${n(x - 0.65 * h)} ${n(hip)}L${n(x + 0.65 * h)} ${n(hip)}L${n(x + 0.55 * h)} ${n(base - 0.25 * h)}L${n(x - 0.55 * h)} ${n(base - 0.25 * h)}Z" fill="${c.calca}" ${st()}/>
    <path d="M${n(x)} ${n(hip + 0.5 * h)}V${n(base - 0.25 * h)}" ${st(STROKE.detalhe)}/>
    <rect x="${n(x - 0.6 * h)}" y="${n(base - 0.27 * h)}" width="${n(1.32 * h)}" height="${n(0.27 * h)}" rx="${n(0.12 * h)}" fill="${C}"/>
    <path d="M${n(x - 0.75 * h)} ${n(sh + 0.1 * h)}Q${n(x)} ${n(sh - 0.15 * h)} ${n(x + 0.75 * h)} ${n(sh + 0.1 * h)}L${n(x + 0.68 * h)} ${n(hip)}L${n(x - 0.68 * h)} ${n(hip)}Z" fill="${c.roupa}" ${st()}/>
    ${c.avental ? `<path d="M${n(x - 0.5 * h)} ${n(sh + 1.1 * h)}H${n(x + 0.6 * h)}L${n(x + 0.75 * h)} ${n(hip + 1.6 * h)}H${n(x - 0.65 * h)}Z" fill="${c.avental}" ${st()}/>` : ""}
    <path d="${armD}" fill="none" stroke="${C}" stroke-width="${n(0.42 * h + 4.5)}" stroke-linecap="round"/><path d="${armD}" fill="none" stroke="${c.roupa}" stroke-width="${n(0.42 * h)}" stroke-linecap="round"/>
    ${obj}
    <ellipse cx="${n(hand[0])}" cy="${n(hand[1])}" rx="${n(0.26 * h)}" ry="${n(0.3 * h)}" fill="${c.pele}" ${st()}/>
    <circle cx="${n(x + 0.05 * h)}" cy="${n(head)}" r="${n(h / 2)}" fill="${c.pele}" ${st()}/>
    <path d="M${n(x - 0.48 * h)} ${n(head + 0.1 * h)}A${n(h / 2)} ${n(h / 2)} 0 0 1 ${n(x + 0.5 * h)} ${n(head - 0.12 * h)}Q${n(x + 0.05 * h)} ${n(head - 0.25 * h)} ${n(x - 0.1 * h)} ${n(head + 0.45 * h)}Q${n(x - 0.4 * h)} ${n(head + 0.4 * h)} ${n(x - 0.48 * h)} ${n(head + 0.1 * h)}Z" fill="${c.cabelo}" ${st()}/>
    ${c.chapeu
      ? `<path d="M${n(x - 0.45 * h)} ${n(head - 0.2 * h)}Q${n(x - 0.6 * h)} ${n(head - 1.25 * h)} ${n(x + 0.05 * h)} ${n(head - 1.05 * h)}Q${n(x + 0.7 * h)} ${n(head - 1.25 * h)} ${n(x + 0.55 * h)} ${n(head - 0.2 * h)}Z" fill="${P.branco}" ${st()}/>`
      : `<circle cx="${n(x - 0.55 * h)}" cy="${n(head - 0.25 * h)}" r="${n(0.24 * h)}" fill="${c.cabelo}" ${st()}/>`}
  </g>`;
  return lado === -1 ? `<g transform="matrix(-1 0 0 1 ${n(2 * x)} 0)">${body}</g>` : body;
}

/* ------------------------------------------------------------------------ */
/* Janelas                                                                   */
/* ------------------------------------------------------------------------ */

const floor = (w, h, y, fill) => `<rect x="-2" y="${y}" width="${w + 4}" height="${h - y + 2}" fill="${fill}"/><path d="M0 ${y}H${w}" stroke="${LINE}" stroke-width="${STROKE.janela}"/>`;

const S1 = {
  id: "S1",
  w: 192,
  h: 240,
  piso: 202,
  camadas: {
    chao: () => floor(192, 240, 202, P.terracota200),
    objetos: () =>
      `<rect x="92" y="150" width="64" height="8" rx="3" fill="${P.branco}" ${st()}/><path d="M124 158V202M110 201.5H138" fill="none" ${st()}/>` +
      `<rect x="98" y="136" width="9" height="14" rx="2" fill="${P.mostarda200}" ${st()}/>`,
    suspensos: (e) =>
      `<g transform="rotate(${n(e.luminaria || 0)} 132 0)"><path d="M132 -4V44" ${st(STROKE.detalhe)}/><path d="M114 62Q132 32 150 62Z" fill="${P.mostarda}" ${st()}/><path d="M128 63h8" ${st(STROKE.detalhe)}/></g>`,
    pessoas: (e) => {
      const b = clamp01(e.bandeja || 0);
      const tray = mixPt([72, 30], [124, 147], prog(b, 0, 1, "mover"));
      const trayS = `<g transform="translate(${n(tray[0] - 19)} ${n(tray[1] - 2)})"><rect x="4" y="-14" width="8" height="14" rx="2" fill="${P.mostarda200}" ${st()}/><ellipse cx="26" cy="-2.5" rx="8" ry="3" fill="${P.terracota200}" ${st()}/><rect x="0" y="0" width="38" height="4" rx="2" fill="${P.branco}" ${st()}/></g>`;
      return (
        pessoa({ x: 50, base: 204, H: 20, cores: { pele: P.terracota900, cabelo: C, roupa: P.branco, calca: C, avental: C }, pose: { bracoErguido: 1 - 0.85 * b } }) +
        trayS +
        pessoa({ x: 168, base: 204, H: 19, cores: { pele: P.mostarda, cabelo: P.terracota900, roupa: P.salvia, calca: P.mostarda200 }, pose: { bracoErguido: e.mao || 0 }, lado: -1 })
      );
    },
  },
};

const S2_TABLES = [[52, 44, "r"], [140, 44, "s"], [52, 104, "s"], [140, 104, "r"]];
const S2 = {
  id: "S2",
  w: 192,
  h: 144,
  camadas: {
    objetos: (e) =>
      S2_TABLES.map(([tx, ty, k], i) => {
        const p = e.mesas ? e.mesas[i] ?? 1 : 1;
        if (p <= 0) return "";
        const chairs = [-24, 24].map((dx) => `<rect x="${tx + dx - 6}" y="${ty - 8}" width="12" height="16" rx="3" fill="${P.terracota200}" ${st(STROKE.detalhe)}/>`).join("");
        const top = k === "r" ? `<circle cx="${tx}" cy="${ty}" r="15" fill="${P.branco}" ${st()}/>` : `<rect x="${tx - 15}" y="${ty - 15}" width="30" height="30" fill="${P.branco}" ${st()}/>`;
        const pop = i === 1 ? e.statusEscala || 1 : 1;
        const dot = `<circle cx="${tx}" cy="${ty}" r="${n(5 * pop)}" fill="${i === 1 ? e.status || P.pedra : P.pedra}" ${st(STROKE.detalhe)}/>`;
        const body = chairs + top + dot;
        return p < 1 ? `<g transform="matrix(${n(p)} 0 0 ${n(p)} ${n(tx - p * tx)} ${n(ty - p * ty)})">${body}</g>` : body;
      }).join(""),
  },
};

const S3 = {
  id: "S3",
  w: 96,
  h: 96,
  camadas: {
    porta: (e) => {
      const screen = { x: 27, y: 21, w: 42, h: 56 };
      let s = `<rect x="22" y="16" width="52" height="66" rx="8" fill="${C}"/><rect x="${screen.x}" y="${screen.y}" width="${screen.w}" height="${screen.h}" rx="3" fill="${P.salvia200}"/>` + bars(33, 60, 2, 28);
      if ((e.cartao || 0) > 0) {
        const y = lerp(-6, 28, e.cartao);
        const k = e.ctx ? e.ctx.clipRect(screen) : null;
        const card = `<rect x="31" y="${n(y)}" width="34" height="20" rx="2" fill="${mixColor(P.terracota500, P.salvia200, e.cartaoFrio || 0)}" ${st(STROKE.detalhe)}/><path d="M36 ${n(y + 8)}h18M36 ${n(y + 13)}h11" stroke="${P.branco}" stroke-width="2.5" stroke-linecap="round"/>`;
        s += k ? `<g clip-path="${k}">${card}</g>` : card;
      }
      return s;
    },
  },
};

const C1 = {
  id: "C1",
  w: 192,
  h: 144,
  camadas: {
    objetos: (e) => {
      let s = `<path d="M96 114V128M76 130H116" fill="none" ${st()}/><rect x="22" y="18" width="148" height="96" rx="8" fill="${C}"/>`;
      s += [0, 1].map((i) => `<rect x="${32 + i * 46}" y="28" width="38" height="66" rx="2" fill="${P.branco}" ${st(STROKE.detalhe)}/>${bars(38 + i * 46, 40, 3, 24)}<rect x="${38 + i * 46}" y="80" width="${i ? 14 : 22}" height="5" rx="2" fill="${i ? P.mostarda : P.salvia}"/>`).join("");
      s += `<rect x="124" y="28" width="38" height="66" rx="2" fill="none" stroke="${P.branco}" stroke-opacity=".35" stroke-width="1.5" stroke-dasharray="4 4"/>`;
      const nv = e.novo || 0;
      if (nv > 0) {
        const y = 28 + (1 - nv) * 84 - (e.novoSai || 0) * 84;
        const k = e.ctx ? e.ctx.clipRect({ x: 26, y: 22, w: 140, h: 88 }) : null;
        const card = `<rect x="124" y="${n(y)}" width="38" height="66" rx="2" fill="${mixColor(P.terracota500, P.salvia200, e.novoFrio || 0)}" ${st(STROKE.detalhe)}/>${bars(130, y + 12, 3, 24, P.branco, 0.9)}`;
        s += k ? `<g clip-path="${k}">${card}</g>` : card;
      }
      return s;
    },
  },
};

const C2 = {
  id: "C2",
  w: 192,
  h: 240,
  piso: 202,
  camadas: {
    chao: () => floor(192, 240, 202, P.mostarda200),
    objetos: (e) => {
      let s = `<rect x="70" y="156" width="116" height="46" fill="${P.marfim}" ${st()}/><path d="M78 172h100" ${st(STROKE.detalhe)}/><circle cx="160" cy="186" r="4" fill="${C}"/><circle cx="174" cy="186" r="4" fill="${C}"/>`;
      const a = e.chama ?? 0;
      if (a > 0) {
        const tall = e.chamaForma ? 0 : 4;
        s += `<g opacity="${n(a)}"><path d="M102 156q4 -${8 + tall} 8 0zM112 156q4 -${12 - tall} 8 0zM122 156q4 -${8 + tall} 8 0z" fill="${P.mostarda}" ${st(STROKE.detalhe)}/></g>`;
      }
      s += `<rect x="98" y="138" width="36" height="16" rx="3" fill="${C}"/><path d="M134 142h12" ${st()}/>`;
      const va = e.vaporLiga ?? 0;
      if (va > 0) {
        let v = "";
        [106, 116, 126].forEach((x, i) => {
          const ph = ((e.vapor || 0) + i / 3) % 1;
          const d = `M${x} 132q5 -6 0 -12q-5 -6 0 -12`;
          v += ph < 0.5 ? strokeReveal(d, ph * 2, "start", { stroke: C, "stroke-width": STROKE.detalhe, "stroke-linecap": "round" }) : strokeReveal(d, 1 - (ph - 0.5) * 2, "end", { stroke: C, "stroke-width": STROKE.detalhe, "stroke-linecap": "round" });
        });
        s += `<g opacity="${n(va)}">${v}</g>`;
      }
      return s;
    },
    suspensos: () => `<path d="M98 -4V2" ${st()}/><path d="M60 0H136L128 26H68Z" fill="${P.marfim}" ${st()}/>`,
    pessoas: (e) => {
      const up = e.frigideira || 0;
      const pan = `<g transform="rotate(${n(-8 * up)} 66 132) translate(0 ${n(-6 * up)})"><path d="M48 132h18" ${st()}/><path d="M66 128h24a2 2 0 0 1 0 8h-24z" fill="${C}"/></g>`;
      return pessoa({ x: 40, base: 204, H: 20, cores: { pele: P.terracota200, cabelo: C, roupa: P.branco, calca: C, avental: P.terracota, chapeu: true }, pose: { bracoErguido: 0.45 } }) + pan;
    },
  },
};

const C3 = {
  id: "C3",
  w: 96,
  h: 96,
  camadas: {
    porta: (e) => {
      const ang = -90 + 360 * (e.ponteiro || 0);
      const hp = polarXY(48, 54, 17, ang);
      const faceA = `<circle cx="48" cy="54" r="26" fill="${P.branco}" ${st()}/><rect x="42" y="20" width="12" height="7" rx="1" fill="${C}"/><path d="M48 54L${n(hp.x)} ${n(hp.y)}" ${st()}/><circle cx="48" cy="54" r="2.5" fill="${C}"/>`;
      const bt = e.botao || 0;
      const tq = e.tiques || 0;
      let ticks = "";
      if (tq > 0) {
        ticks = [-40, 0, 40].map((a) => {
          const p0 = polarXY(48, 30, 12, -90 + a);
          const p1 = polarXY(48, 30, 12 + 7 * tq, -90 + a);
          return `<path d="M${n(p0.x)} ${n(p0.y)}L${n(p1.x)} ${n(p1.y)}" ${st()}/>`;
        }).join("");
      }
      const faceB = `<rect x="44" y="${n(38 + 3 * bt)}" width="8" height="6" rx="1.5" fill="${C}"/><path d="M26 68A22 22 0 0 1 70 68Z" fill="${P.branco}" ${st()}/><rect x="21" y="68" width="54" height="7" rx="2" fill="${C}"/>${ticks}`;
      const r = e.rolar || 0;
      if (r < 0) return e.cubeRoll ? e.cubeRoll({ w: 96, h: 96, p: 1 + r, fromSvg: "", toSvg: faceA, fromFill: P.mostarda200, toFill: P.mostarda200 }) : faceA;
      if (r === 0) return faceA;
      if (r >= 1 || !e.cubeRoll) return `<rect width="96" height="96" fill="${P.mostarda100}"/>${faceB}`;
      return e.cubeRoll({ w: 96, h: 96, p: r, fromSvg: faceA, toSvg: faceB, fromFill: P.mostarda200, toFill: P.mostarda100 });
    },
  },
};

const E1_ROUTE = [{ x: 0, y: 75 }, { x: 64, y: 75 }, { x: 64, y: 211 }, { x: 148, y: 211 }, { x: 148, y: 202 }];
const E1_LEN = 64 + 136 + 84 + 9;
const E1 = {
  id: "E1",
  w: 240,
  h: 288,
  camadas: {
    objetos: (e) => {
      let s = "";
      for (let i = 0; i < 4; i++) {
        for (let j = 0; j < 4; j++) {
          const p = typeof e.quarteirao === "function" ? e.quarteirao(i, j) : 1;
          if (p <= 0) continue;
          const x = 14 + i * 56;
          const y = 14 + j * 68;
          if (i === 2 && j === 2) continue; // quarteirão da casa
          const fill = (i * 3 + j) % 4 === 0 ? P.salvia : P.salvia200;
          const r = `<rect x="${x}" y="${y}" width="44" height="54" fill="${fill}" stroke="${LINE}" stroke-width="1.5"/>`;
          s += p < 1 ? `<g transform="matrix(${n(p)} 0 0 ${n(p)} ${n(x + 22 - p * (x + 22))} ${n(y + 27 - p * (y + 27))})">${r}</g>` : r;
        }
      }
      // rota (cápsulas 12×6, vão 8)
      const rt = e.rota || 0;
      if (rt > 0) {
        const L = E1_LEN * rt;
        const pts = [E1_ROUTE[0]];
        let acc = 0;
        for (let k = 1; k < E1_ROUTE.length; k++) {
          const seg = Math.hypot(E1_ROUTE[k].x - E1_ROUTE[k - 1].x, E1_ROUTE[k].y - E1_ROUTE[k - 1].y);
          if (acc + seg >= L) {
            pts.push(pointAlong([E1_ROUTE[k - 1], E1_ROUTE[k]], L - acc));
            break;
          }
          pts.push(E1_ROUTE[k]);
          acc += seg;
        }
        s += `<path d="${pts.map((p, k) => `${k ? "L" : "M"}${n(p.x)} ${n(p.y)}`).join("")}" fill="none" stroke="${mixColor(P.terracota500, P.terracota200, e.rotaFria || 0)}" stroke-width="6" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="6 14"/>`;
      }
      // casa
      const hp = e.casa ?? 1;
      if (hp > 0) {
        const house = `<rect x="128" y="150" width="44" height="54" fill="${P.salvia200}" stroke="${LINE}" stroke-width="1.5"/><rect x="138" y="176" width="22" height="22" fill="${P.branco}" ${st()}/><path d="M134 178L149 163L164 178Z" fill="${P.terracota900}" ${st()}/><rect x="145" y="186" width="7" height="12" fill="${C}"/>`;
        s += hp < 1 ? `<g transform="matrix(${n(hp)} 0 0 ${n(hp)} ${n(150 - hp * 150)} ${n(177 - hp * 177)})">${house}</g>` : house;
      }
      // pino: cai e quica 6 px
      const pn = e.pino || 0;
      if (pn > 0) {
        const y = keys(pn, [[0, -70], [0.6, 0, "sair"], [0.8, -6, "mover"], [1, 0, "mover"]]);
        s += `<g transform="translate(149 ${n(160 + y)})"><path d="M0 0C-14 -17 -14 -30 0 -34C14 -30 14 -17 0 0Z" fill="${mixColor(P.terracota500, P.salvia800, e.pinoFrio || 0)}" ${st()}/><circle cx="0" cy="-22" r="5" fill="${P.branco}"/></g>`;
      }
      return s;
    },
  },
};

const E2 = {
  id: "E2",
  w: 96,
  h: 144,
  camadas: {
    porta: (e) => {
      const screen = { x: 30, y: 26, w: 36, h: 72 };
      let s = `<rect x="26" y="18" width="44" height="88" rx="8" fill="${C}"/><rect x="${screen.x}" y="${screen.y}" width="${screen.w}" height="${screen.h}" rx="3" fill="${P.branco}"/><path d="M44 22h8" stroke="${P.marfim}" stroke-width="2" stroke-linecap="round"/>`;
      const nt = e.notif || 0;
      if (nt > 0) {
        const y = lerp(0, 32, nt);
        const k = e.ctx ? e.ctx.clipRect(screen) : null;
        const card = `<rect x="33" y="${n(y)}" width="30" height="20" rx="2" fill="${P.branco}" ${st(STROKE.detalhe)}/><circle cx="40" cy="${n(y + 10)}" r="3.5" fill="${mixColor(P.terracota500, P.salvia, e.notifFrio || 0)}"/><path d="M46 ${n(y + 7)}h12M46 ${n(y + 13)}h8" stroke="${C}" stroke-opacity=".3" stroke-width="2.5" stroke-linecap="round"/>`;
        s += k ? `<g clip-path="${k}">${card}</g>` : card;
      }
      return s;
    },
  },
};

const E5 = {
  id: "E5",
  w: 96,
  h: 48,
  camadas: {
    objetos: (e) => {
      const body =
        `<rect x="12" y="12" width="72" height="24" fill="${P.branco}" ${st(STROKE.detalhe)}/><rect x="16" y="16" width="14" height="16" fill="${P.terracota}"/>` +
        Array.from({ length: Math.max(0, Math.min(9, Math.floor(e.listras || 0))) }, (_, i) => `<path d="M${38 + i * 5} 17V31" stroke="${C}" stroke-width="1.5"/>`).join("");
      const dx = -96 * (1 - prog(e.entra ?? 1, 0, 1, "linear"));
      return dx ? `<g transform="translate(${n(dx)} 0)">${body}</g>` : body;
    },
  },
};

const E4 = {
  id: "E4",
  w: 192,
  h: 144,
  piso: 121,
  camadas: {
    chao: (e) => {
      const off = e.faixas || 0;
      let marks = "";
      for (let k = 0; k < 6; k++) {
        const x = ((((k * 50 - off) % 250) + 250) % 250) - 30;
        marks += `<rect x="${n(x)}" y="131" width="22" height="3" fill="${P.branco}"/>`;
      }
      return floor(192, 144, 121, P.salvia200) + marks;
    },
    objetos: (e) => {
      const wheel = (wx) => {
        const sp = [0, 45, 90, 135].map((a) => {
          const p0 = polarXY(wx, 109, 7, a + (e.rodas || 0));
          const p1 = polarXY(wx, 109, 7, a + 180 + (e.rodas || 0));
          return `<path d="M${n(p0.x)} ${n(p0.y)}L${n(p1.x)} ${n(p1.y)}" stroke="${P.marfim}" stroke-width="1.5"/>`;
        }).join("");
        return `<circle cx="${wx}" cy="109" r="12" fill="${C}"/>${sp}<circle cx="${wx}" cy="109" r="2.5" fill="${P.marfim}"/>`;
      };
      return wheel(72) + wheel(136) +
        `<path d="M72 105L92 85H124L136 105Z" fill="${P.terracota}" ${st()}/><path d="M128 84l8 -14h8" fill="none" ${st()}/>` +
        `<rect x="64" y="46" width="34" height="34" fill="${P.terracota900}" ${st()}/><path d="M64 60h34" stroke="${P.mostarda200}" stroke-width="4"/>`;
    },
    pessoas: () =>
      `<path d="M104 85L110 50H122L126 85Z" fill="${P.terracota}" ${st()}/><path d="M116 60Q128 66 138 72" fill="none" stroke="${C}" stroke-width="10" stroke-linecap="round"/><path d="M116 60Q128 66 138 72" fill="none" stroke="${P.terracota}" stroke-width="5.5" stroke-linecap="round"/>` +
      `<circle cx="116" cy="40" r="11" fill="${P.mostarda}" ${st()}/><path d="M118 36h9v6h-9Z" fill="${C}"/>`,
  },
};

const K1 = {
  id: "K1",
  w: 144,
  h: 192,
  piso: 161,
  camadas: {
    chao: () => floor(144, 192, 161, P.pedra),
    objetos: (e) => {
      let s = `<rect x="52" y="30" width="54" height="94" rx="8" fill="${C}"/><rect x="60" y="40" width="38" height="26" rx="3" fill="${P.salvia200}"/>`;
      if (e.tela && e.tela !== "vazia" && (e.barra || 0) > 0) {
        const cor = e.tela === "aprovado" ? P.salvia800 : mixColor(P.terracota500, P.salvia800, e.aprovado || 0);
        s += `<rect x="${n(79 - 15 * e.barra)}" y="49" width="${n(30 * e.barra)}" height="8" rx="2" fill="${cor}"/>`;
      }
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) s += `<circle cx="${67 + c * 12}" cy="${82 + r * 12}" r="3.4" fill="${P.marfim}"/>`;
      s += `<rect x="60" y="124" width="38" height="37" fill="${P.marfim}" ${st()}/>`;
      const ar = e.arcos || 0;
      if (ar > 0) {
        [8, 13, 18].forEach((rr, i) => {
          const a = prog(ar * 12, i * 2, i * 2 + 4, "ponto") * (1 - prog(ar * 12, i * 2 + 6, i * 2 + 10, "sair"));
          if (a <= 0) return;
          const p0 = polarXY(48, 54, rr, 140);
          const p1 = polarXY(48, 54, rr, 220);
          s += `<path d="M${n(p0.x)} ${n(p0.y)}A${rr} ${rr} 0 0 1 ${n(p1.x)} ${n(p1.y)}" fill="none" stroke="${C}" stroke-width="${STROKE.detalhe}" stroke-linecap="round" opacity="${n(a)}"/>`;
        });
      }
      return s;
    },
    pessoas: (e) => {
      const dx = 18 * (e.encosta || 0) - 4;
      return `<g transform="translate(${n(dx)} 0)"><path d="M-12 62H8" stroke="${C}" stroke-width="16" stroke-linecap="round"/><path d="M-12 62H8" stroke="${P.salvia}" stroke-width="11.5" stroke-linecap="round"/><ellipse cx="14" cy="60" rx="7" ry="8" fill="${P.terracota200}" ${st()}/><rect x="14" y="44" width="30" height="20" rx="3" fill="${P.mostarda}" ${st()}/><path d="M14 50h30" stroke="${C}" stroke-width="3"/></g>`;
    },
  },
};

const K2_QR = [1, 1, 0, 1, 1, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1];
const K2 = {
  id: "K2",
  w: 96,
  h: 96,
  camadas: {
    porta: (e) => {
      let q = "";
      K2_QR.forEach((v, i) => {
        if (v) q += `<rect x="${32 + (i % 5) * 6.4}" y="${30 + Math.floor(i / 5) * 6.4}" width="5.6" height="5.6" fill="${C}"/>`;
      });
      const faceA = `<rect x="26" y="14" width="44" height="70" rx="8" fill="${C}"/><rect x="30" y="20" width="36" height="58" rx="4" fill="${P.branco}"/>${q}`;
      const ck = e.check || 0;
      const check = ck > 0 ? `<g transform="matrix(${n(ck)} 0 0 ${n(ck)} ${n(48 - ck * 48)} ${n(60 - ck * 60)})"><circle cx="48" cy="60" r="9" fill="${P.salvia800}" ${st()}/><path d="M44 60l3 3.5 6 -7" fill="none" stroke="${P.branco}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></g>` : "";
      const faceB = `<path d="M28 14h40v62l-5 5 -5 -5 -5 5 -5 -5 -5 5 -5 -5 -5 5 -5 -5Z" fill="${P.branco}" ${st()}/>${bars(36, 26, 2, 24)}${check}`;
      const r = e.rolar || 0;
      const en = e.entra ?? 1;
      if (en < 1) return e.cubeRoll ? e.cubeRoll({ w: 96, h: 96, p: en, fromSvg: "", toSvg: faceA, fromFill: P.pedra, toFill: P.pedra }) : faceA;
      if (r <= 0) return faceA;
      if (r >= 1 || !e.cubeRoll) return `<rect width="96" height="96" fill="${P.marfim}"/>${faceB}`;
      return e.cubeRoll({ w: 96, h: 96, p: r, fromSvg: faceA, toSvg: faceB, fromFill: P.pedra, toFill: P.marfim });
    },
  },
};

export const PLACEHOLDERS = Object.freeze({ S1, S2, S3, C1, C2, C3, E1, E2, E5, E4, K1, K2 });

/* ------------------------------------------------------------------------ */
/* Figurantes                                                                */
/* ------------------------------------------------------------------------ */

const FIG = {
  gerente: { x: 1150, base: 1150, cores: { pele: P.terracota200, cabelo: C, roupa: P.salvia800, calca: C }, lado: -1 },
  cliente: { x: 1222, base: 1150, cores: { pele: P.mostarda, cabelo: P.terracota900, roupa: P.terracota, calca: P.salvia200 }, lado: -1 },
  clienteCaixa: { x: 410, base: 890, cores: { pele: P.terracota900, cabelo: C, roupa: P.salvia, calca: C }, lado: 1 },
};

/** Figurantes com um construtor de pessoa (o marcador ou o A0 da arte final). */
export function makeFigurantes(builder = pessoa) {
  return {
    render(id, estado) {
      const f = FIG[id];
      if (!f) return "";
      let pose = {};
      if (id === "gerente") pose = { bracoErguido: estado.gerente?.ergue ?? 0, objeto: "tablet" };
      if (id === "clienteCaixa") pose = { bracoErguido: 0.35, objeto: "celular" };
      return builder({ x: f.x, base: f.base, H: 13, cores: f.cores, pose, lado: f.lado });
    },
  };
}

export const FIGURANTES = makeFigurantes(pessoa);
