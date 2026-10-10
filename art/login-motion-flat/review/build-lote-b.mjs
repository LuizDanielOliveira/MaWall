// Prancha do Lote B: Caixa (K1, K2), Entrega (E1, E2, E4, E5), figurantes,
// centro procedural e decorativos, em vários estados, mais a composição no
// master vista no tamanho do painel do login (0,66 ≈ 950 px).
// Uso: node review/build-lote-b.mjs   → review/lote-b.html + review/lote-b.png (1440 px)
// Recortes ampliados para conferência: LOTE_B_ZOOM=<pasta> LOTE_B_ZOOMS="x,y,w,h,escala;..."
import { writeFileSync, existsSync, mkdirSync } from "node:fs";
import { pathToFileURL } from "node:url";

const ROOT = "C:/Users/Luiz/Documents/GitHub/MaWall/art/login-motion-flat";
const imp = (p) => import(pathToFileURL(`${ROOT}/${p}`).href);
const { PALETTE: P, CALM_ZONES } = await imp("../../restaurant-os/apps/web/src/auth/brand-motion/style.js");
const { LAYOUT_FINAL, WINDOW_FILL, cornerOuterInMark, cantoPath } = await imp("../../restaurant-os/apps/web/src/auth/brand-motion/layout-final.mjs");
const K1 = (await imp("../../restaurant-os/apps/web/src/auth/brand-motion/art/K1.mjs")).default;
const K2 = (await imp("../../restaurant-os/apps/web/src/auth/brand-motion/art/K2.mjs")).default;
const E1 = (await imp("../../restaurant-os/apps/web/src/auth/brand-motion/art/E1.mjs")).default;
const E2 = (await imp("../../restaurant-os/apps/web/src/auth/brand-motion/art/E2.mjs")).default;
const E4 = (await imp("../../restaurant-os/apps/web/src/auth/brand-motion/art/E4.mjs")).default;
const E5 = (await imp("../../restaurant-os/apps/web/src/auth/brand-motion/art/E5.mjs")).default;
const FG = await imp("../../restaurant-os/apps/web/src/auth/brand-motion/art/figurantes.mjs");
const CT = await imp("../../restaurant-os/apps/web/src/auth/brand-motion/art/centro.mjs");
const DC = await imp("../../restaurant-os/apps/web/src/auth/brand-motion/art/decor.mjs");
const { pessoa, ELENCO, OBJETOS } = await imp("../../restaurant-os/apps/web/src/auth/brand-motion/art/pessoa.mjs");
const { shoot } = await imp("review/render-b.mjs");

const OUT_DIR = `${ROOT}/review`;
const ZOOM_DIR = process.env.LOTE_B_ZOOM || "";
mkdirSync(OUT_DIR, { recursive: true });

// Lote A (Salão + Cozinha), se já existir no mesmo formato
const LOTE_A = {};
for (const id of ["S1", "S2", "S3", "C1", "C2", "C3"]) {
  const f = `${ROOT}/../../restaurant-os/apps/web/src/auth/brand-motion/art/${id}.mjs`;
  if (!existsSync(f)) continue;
  try {
    const m = await import(pathToFileURL(f).href);
    const mod = m.default || m[id];
    if (mod?.render) LOTE_A[id] = mod;
  } catch {}
}
const MODS = { K1, K2, E1, E2, E4, E5, ...LOTE_A };
const C = P.carvao;
const LBL = `font-family="Consolas, 'Cascadia Mono', monospace" fill="${C}"`;

/* ------------------------------------------------------- janela isolada --- */

let uid = 0;
function winPath(w, h, corner, r = 48) {
  if (corner === "tl") return `M0 ${r} A${r} ${r} 0 0 1 ${r} 0 H${w} V${h} H0 Z`;
  if (corner === "tr") return `M0 0 H${w - r} A${r} ${r} 0 0 1 ${w} ${r} V${h} H0 Z`;
  if (corner === "br") return `M0 0 H${w} V${h - r} A${r} ${r} 0 0 1 ${w - r} ${h} H0 Z`;
  if (corner === "bl") return `M0 0 H${w} V${h} H${r} A${r} ${r} 0 0 1 0 ${h - r} Z`;
  return `M0 0 H${w} V${h} H0 Z`;
}

/** uma janela sozinha em coords locais: fundo, conteúdo recortado, moldura, colchete. */
function janela(mod, estado = {}) {
  const k = `w${uid++}`;
  const corner = CT.CANTO_JANELA[mod.id];
  const d = winPath(mod.w, mod.h, corner);
  const e = { ...estado, idPrefix: `${k}-` };
  let s = `<clipPath id="${k}"><path d="${d}"/></clipPath><path d="${d}" fill="${WINDOW_FILL[mod.id].fundo}"/><g clip-path="url(#${k})">${mod.render(e)}</g><path d="${d}" fill="none" stroke="${C}" stroke-opacity=".55" stroke-width="1.75"/>`;
  if (corner) {
    const ox = corner === "tr" || corner === "br" ? mod.w : 0;
    const oy = corner === "bl" || corner === "br" ? mod.h : 0;
    s += CT.canto(corner, { k: 9 / 8, ox, oy });
  }
  return s;
}

const label = (x, y, t) => `<text x="${x}" y="${y}" font-size="13" ${LBL} opacity=".62">${t}</text>`;
function placa(x, y, w, h, scale, inner, lbl) {
  return `<g transform="translate(${x} ${y}) scale(${scale})">${inner}</g>` + (lbl ? label(x, y + h * scale + 20, lbl) : "");
}

/* --------------------------------------------------- composição no master --- */

function master(st, prefix = "m") {
  const L = LAYOUT_FINAL;
  const e0 = { idPrefix: `${prefix}${uid++}-` };
  let s = "";
  // 1 · raios, conector do pronto, pontas livres
  for (const est of CT.ESTACOES) s += CT.raio({ estacao: est });
  s += CT.conectorPronto({}) + ["s2", "c2", "e4"].map((id) => CT.pontaLivre({ id })).join("");
  // 2 · tampas e abas
  s += DC.tampas({ chev: st.chev ?? [1, 1] }) + DC.abas({});
  // 3 · janelas
  for (const [id, w] of Object.entries(L.W)) {
    const mod = MODS[id];
    const e = { ...(st.win?.[id] ?? {}), idPrefix: `${e0.idPrefix}${id}-` };
    const clip = `${e0.idPrefix}clip-${id}`;
    s += `<clipPath id="${clip}"><path d="${CT.janelaD(id)}"/></clipPath>${CT.fundoJanela(id)}<g clip-path="url(#${clip})"><g transform="translate(${w.x} ${w.y})">${mod ? mod.render(e) : ""}</g></g>${CT.moldura(id)}`;
  }
  // 4 · colchetes
  for (const est of CT.ESTACOES) s += CT.colchete(est);
  // 5 · rosca, ponto, nós, ficha
  s += CT.rosca({ theta: st.theta ?? 186 }) + CT.ponto({});
  for (const a of [-135, -45, 0, 45, 135]) s += CT.noRosca({ ang: a });
  s += CT.noPronto({});
  for (const est of CT.ESTACOES) s += CT.noPorta({ estacao: est, estado: st.nd?.[est] ?? "feito" });
  if (st.ficha) s += CT.ficha(st.ficha);
  // 6 · figurantes e chãos
  s += FG.figurantes({ ...(st.fg ?? {}), idPrefix: e0.idPrefix });
  return s;
}

const CLIMAX = {
  theta: 186,
  win: {
    S1: { bandeja: 1, status: P.salvia },
    S2: { status: P.salvia },
    S3: { cartao: 1, cartaoFrio: 1 },
    C1: { novo: 1, novoFrio: 1, novoSai: 1 },
    C2: { chama: 0, vaporLiga: 0 },
    C3: { rolar: 1 },
    K1: { tela: "aprovado", encosta: 1, papel: 1 },
    K2: { rolar: 1, check: 1 },
    E1: { rota: 1, rotaFria: 1, pino: 1, pinoFrio: 1 },
    E2: { notif: 1, notifFrio: 1 },
    E5: { listras: 9 },
  },
  fg: { gerente: { ergue: 1 } },
};
const ENTREGUE = {
  theta: 45,
  nd: { salao: "feito", cozinha: "feito", entrega: "encaixado", caixa: "vazio" },
  win: {
    S1: { bandeja: 0.6, status: P.mostarda },
    S2: { status: P.mostarda },
    S3: { cartao: 1, cartaoFrio: 1 },
    C3: { rolar: 1 },
    E1: { rota: 1, pino: 1 },
    E2: { notif: 1 },
    E4: { rodas: 25, faixas: 18, vento: 1 },
    E5: { listras: 9 },
  },
};

/* ------------------------------------------------------------- prancha --- */

const svgW = 1440;
let y = 0;
const parts = [];
const head = (title, sub) => {
  parts.push(`<text x="40" y="${y + 34}" font-size="22" font-weight="600" font-family="'Segoe UI', system-ui, sans-serif" fill="${C}">${title}</text>` + (sub ? `<text x="40" y="${y + 58}" font-size="13.5" ${LBL} opacity=".6">${sub}</text>` : ""));
  y += sub ? 78 : 56;
};

parts.push(
  `<text x="40" y="44" font-size="28" font-weight="650" font-family="'Segoe UI', system-ui, sans-serif" fill="${C}">Lote B — Caixa, Entrega, centro e decoração</text>` +
    `<text x="40" y="70" font-size="14" ${LBL} opacity=".6">src/art/{K1,K2,E1,E2,E4,E5,figurantes,centro,decor}.mjs · master 1440 · traço 2,25 / 1,5 · só PALETTE · sem texto, rosto ou dedos · bonecos pelo A0 (pessoa.mjs)</text>`,
);
y = 96;

// 1 — CAIXA
head("Caixa · K1 (144×192, canto BL) e K2 ◆ (96×96, cubo)", "K1 a 2×: repouso → total + cartão encostando + arcos → aprovado (bobina sai) · K2 a 1,25×: face A (Pix) → giro → face B (comprovante + check)");
{
  let x = 40;
  for (const [e, l] of [
    [{}, "K1 · repouso"],
    [{ tela: "total", encosta: 1, arcos: 1 }, "K1 · total, cartão encosta, arcos"],
    [{ tela: "aprovado", encosta: 1, papel: 1 }, "K1 · aprovado (salvia800)"],
  ]) {
    parts.push(placa(x, y, 144, 192, 2, janela(K1, e), l));
    x += 288 + 26;
  }
  let yy = y;
  for (const [e, l] of [
    [{}, "K2 · face A"],
    [{ rolar: 0.45 }, "K2 · rolando (0,45)"],
    [{ rolar: 1, check: 1 }, "K2 · face B + check"],
  ]) {
    parts.push(placa(x, yy, 96, 96, 1.25, janela(K2, e), l));
    yy += 96 * 1.25 + 30;
  }
  parts.push(placa(x + 160, y, 96, 96, 1.25, janela(K2, { entra: 0.5 }), "K2 · entrando (Q05)"));
  parts.push(placa(x + 160, y + 150, 96, 96, 1.25, janela(K2, { rolar: 1, check: 0.6 }), "K2 · check 0,6"));
  y += 384 + 50;
}

// 2 — ENTREGA: mapa e celular
head("Entrega · E1 (240×288, canto BR) e E2 ◆ (96×144)", "E1 a 2×: rota viva + pino · a 1× e 0,84×: cascata, entregue frio, rota a 55 %, pino quicando · E2 a 2×: tela vazia → aviso chegando → entregue");
{
  let x = 40;
  parts.push(placa(x, y, 240, 288, 2, janela(E1, { rota: 1, pino: 1 }), "E1 · rota viva + pino pousado"));
  x += 480 + 26;
  parts.push(placa(x, y, 240, 288, 1, janela(E1, { quarteirao: (i, j) => Math.max(0, Math.min(1, 1.6 - (i + j) * 0.32)), casa: 0 }), "E1 · cascata (0,5)"));
  parts.push(placa(x, y + 288 + 40, 240, 288, 0.84, janela(E1, { rota: 0.55 }), "E1 · rota a 55 %"));
  x += 240 + 26;
  parts.push(placa(x, y, 240, 288, 1, janela(E1, { rota: 1, rotaFria: 1, pino: 1, pinoFrio: 1 }), "E1 · entregue (frio)"));
  parts.push(placa(x, y + 288 + 40, 240, 288, 0.84, janela(E1, { rota: 1, pino: 0.7 }), "E1 · pino quicando (0,7)"));
  x += 240 + 26;
  parts.push(placa(x, y, 96, 144, 2, janela(E2, {}), "E2 · vazio"));
  parts.push(placa(x + 192 + 20, y, 96, 144, 2, janela(E2, { notif: 1 }), "E2 · aviso (vivo)"));
  parts.push(placa(x + 96, y + 288 + 40, 96, 144, 1.5, janela(E2, { notif: 1, notifFrio: 1 }), "E2 · entregue"));
  y += 576 + 70;
}

// 3 — ENTREGA: moto e etiqueta
head("Entrega · E4 (192×144) e E5 (96×48)", "E4 a 2×: parado · andando (rua e copas correm, rodas giram, vento) · E5 a 2×: listras 0 → 5 → 9");
{
  let x = 40;
  parts.push(placa(x, y, 192, 144, 2, janela(E4, {}), "E4 · parado"));
  x += 384 + 26;
  parts.push(placa(x, y, 192, 144, 2, janela(E4, { rodas: 150, faixas: 31, vento: 1 }), "E4 · andando (rodas 150°, faixas 31 px, vento)"));
  x += 384 + 26;
  for (const [i, k] of [0, 5, 9].entries()) {
    parts.push(placa(x, y + i * 98, 96, 48, 2, janela(E5, { listras: k }), ""));
    parts.push(label(x + 200, y + 40 + i * 98, `E5 · ${k}`));
  }
  y += 288 + 60;
}

// 4 — FIGURANTES (A0)
head("Figurantes · H 13 (≈105 px) pelo A0 do Lote A, a 3× e a 1×", "gerente (ergue 0 → 0,5 → 1) · cliente com a sacola do pedido · cliente do caixa pagando pelo celular · à direita, o motoboy do E4 a 2,6×");
{
  const s = 3;
  const base = y + 112 * s;
  const fig = (x, o, sc = s, b = base) => `<g transform="translate(${x} ${b}) scale(${sc})">${pessoa({ H: 13, base: 0, x: 0, ...o })}</g>`;
  const ger = (e) => ({ lado: -1, cores: ELENCO.gerente, pose: { tipo: "emPe", seguraJuntoAoPeito: 1, ergueObjeto: e }, segura: { frente: OBJETOS.tablet } });
  const cli = { lado: -1, cores: ELENCO.clienteFila, pose: { tipo: "emPe", frente: { a1: 4, a2: 6 } }, segura: { frente: FG.sacola } };
  const cxa = { lado: 1, cores: ELENCO.clienteCaixa, pose: { tipo: "emPe", seguraJuntoAoPeito: 1 }, segura: { frente: OBJETOS.celular } };
  parts.push(fig(150, ger(0)) + fig(330, ger(0.5)) + fig(500, ger(1)) + fig(640, cli) + fig(740, cxa));
  parts.push(`<path d="M40 ${base} H790" stroke="${C}" stroke-opacity=".55" stroke-width="1.75"/>`);
  const b1 = y + 300;
  parts.push(fig(820, ger(1), 1, b1) + fig(862, cli, 1, b1) + fig(900, cxa, 1, b1));
  parts.push(`<path d="M800 ${b1} H930" stroke="${C}" stroke-opacity=".55" stroke-width="1.75"/>` + label(800, b1 + 22, "1× (master)"));
  parts.push(`<g transform="translate(980 ${y}) scale(2.6)"><svg width="160" height="128" viewBox="22 8 140 112">${janela(E4, { rodas: 10 })}</svg></g>` + label(980, y + 128 * 2.6 + 20, "motoboy · detalhe a 2,6×"));
  y += 128 * 2.6 + 60;
}

// 5 — CENTRO
head("Centro procedural · a marca vira a rosca (recorte 480×480 do master em volta de (760, 650))", "pôster → despertar (nós + raios) → L em viagem + anel engordando → rosca apagada + ligações → COZINHA (rastro, ficha encaixada, chevrons) → PRONTO (ficha no passe)");
{
  const crop = (body, lbl, x, yy, s = 0.9) => parts.push(`<g transform="translate(${x} ${yy}) scale(${s})"><svg width="480" height="480" viewBox="520 410 480 480"><rect x="0" y="0" width="1440" height="1440" fill="${P.papel}"/>${body}</svg></g><rect x="${x}" y="${yy}" width="${480 * s}" height="${480 * s}" fill="none" stroke="${C}" stroke-opacity=".15"/>` + label(x, yy + 480 * s + 20, lbl));
  const nodesAll = (estado) => CT.ESTACOES.map((e) => CT.noPorta({ estacao: e, estado: typeof estado === "string" ? estado : estado[e] })).join("");
  const raysAll = (p = 1) => CT.ESTACOES.map((e) => CT.raio({ estacao: e, p })).join("");
  const s = 0.9;
  const X = [40, 40 + 432 + 30, 40 + 2 * (432 + 30)];
  crop(DC.tampas({}) + CT.marca({}), "q 0 · pôster (marca exata + tampas)", X[0], y, s);
  crop(raysAll(1) + DC.tampas({}) + CT.marca({ }) + nodesAll("vazio"), "q 35 · despertar: nós vazios e raios até r 98", X[1], y, s);
  const travel = (c, t) => {
    const a = cornerOuterInMark(c);
    const b = LAYOUT_FINAL.blocks[{ tl: "salao", tr: "cozinha", br: "entrega", bl: "caixa" }[c]].outer;
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  };
  crop(raysAll(1) + DC.tampas({}) + ["tl", "tr", "br", "bl"].map((c) => CT.canto(c, { k: 4.2, ox: travel(c, 0.62).x, oy: travel(c, 0.62).y })).join("") + CT.rosca({ morph: 0.5, segs: [1, 0.6, 0, 0, 0], rot: -14 }) + CT.ponto({}) + nodesAll("vazio"), "q 102 · L em viagem (k 4,2) · anel a 0,5", X[2], y, s);
  y += 480 * s + 46;
  const lig = raysAll(1) + CT.conectorPronto({}) + ["s2", "c2", "e4"].map((id) => CT.pontaLivre({ id })).join("");
  const nr = [-135, -45, 0, 45, 135].map((a) => CT.noRosca({ ang: a })).join("") + CT.noPronto({});
  const ghost = Object.keys(LAYOUT_FINAL.W).map((id) => CT.fundoJanela(id) + CT.moldura(id)).join("") + CT.ESTACOES.map((e) => CT.colchete(e)).join("");
  crop(lig + DC.tampas({}) + ghost + CT.rosca({ theta: -170 }) + CT.ponto({}) + nr + nodesAll("vazio"), "q 157 · rosca apagada, ligações, nós", X[0], y, s);
  crop(lig + DC.tampas({ chev: [1, 1] }) + ghost + CT.rosca({ theta: -45 }) + CT.ponto({}) + nr + nodesAll({ salao: "feito", cozinha: "encaixado", entrega: "vazio", caixa: "vazio" }), "q 225 · COZINHA: rastro até −45°, ficha encaixada", X[1], y, s);
  const fp = CT.fichaPasse(0.62);
  crop(lig + DC.tampas({ chev: [1, 1] }) + ghost + CT.rosca({ theta: 8 }) + CT.ponto({}) + nr + nodesAll({ salao: "feito", cozinha: "feito", entrega: "vazio", caixa: "vazio" }) + CT.ficha({ x: fp.x, y: fp.y }), "q 284 · PRONTO: a ficha sai pelo passe", X[2], y, s);
  y += 480 * s + 50;
}

// 5b — SEQUÊNCIAS (prova de que o procedural anima)
head("Sequências · Q03 a marca puxa a grade · Q05 o anel vira rosca (master inteiro a 0,19)", "Q03: L viajam e esvaziam (k 8 → 1,125 depois de 40 % da viagem), ladrilhos nascem pela projeção do canto e abrem como dobradiça · Q05: espessura 12 → 44, segmentos se soltam em cascata, giro −24° → 0°");
{
  const s = 0.19;
  const ease = (t) => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);
  const frameQ03 = (u) => {
    let b = CT.ESTACOES.map((e) => CT.raio({ estacao: e })).join("") + DC.tampas({});
    const cantos = [];
    for (const [est, blk] of Object.entries(LAYOUT_FINAL.blocks)) {
      const a = cornerOuterInMark(blk.corner);
      const o = blk.outer;
      const x = a.x + (o.x - a.x) * ease(u);
      const yy = a.y + (o.y - a.y) * ease(u);
      const k = u < 0.4 ? 8 : 8 + (1.125 - 8) * ease((u - 0.4) / 0.6);
      for (const id of blk.windows) {
        for (const t of CT.ladrilhosDe(id)) {
          if (t.quarter && u < 1) continue;
          const q = (ease(u) - t.t) / 0.12;
          if (q <= 0) continue;
          b += CT.ladrilho(t, { sx: Math.min(1, q * 1.3), sy: Math.min(1, q) });
        }
      }
      cantos.push(CT.canto(blk.corner, { k, ox: x, oy: yy }));
    }
    b += CT.anel({}) + cantos.join("") + CT.ponto({}) + CT.ESTACOES.map((e) => CT.noPorta({ estacao: e })).join("");
    return b;
  };
  const ghostWins = Object.keys(LAYOUT_FINAL.W).map((id) => CT.fundoJanela(id) + CT.moldura(id)).join("") + CT.ESTACOES.map((e) => CT.colchete(e)).join("");
  const frameQ05 = (u) => {
    const segs = [0, 1, 2, 3, 4].map((i) => Math.max(0, Math.min(1, (u - 0.1 - i * 0.12) / 0.3)));
    return CT.ESTACOES.map((e) => CT.raio({ estacao: e })).join("") + DC.tampas({}) + ghostWins + CT.rosca({ morph: ease(u / 0.6), segs, rot: -24 * (1 - ease(u)) }) + CT.ponto({}) + CT.ESTACOES.map((e) => CT.noPorta({ estacao: e })).join("");
  };
  const strip = (fn, us, yy, nm) =>
    us.forEach((u, i) => {
      const x = 40 + i * (1440 * s + 8);
      parts.push(`<g transform="translate(${x} ${yy}) scale(${s})"><rect width="1440" height="1440" fill="${P.papel}"/>${fn(u)}</g><rect x="${x}" y="${yy}" width="${1440 * s}" height="${1440 * s}" fill="none" stroke="${C}" stroke-opacity=".15"/>` + label(x, yy + 1440 * s + 18, `${nm} ${Math.round(u * 100)} %`));
    });
  strip(frameQ03, [0, 0.25, 0.5, 0.75, 1], y, "Q03 ·");
  y += 1440 * s + 40;
  strip(frameQ05, [0, 0.25, 0.5, 0.75, 1], y, "Q05 ·");
  y += 1440 * s + 50;
}

// 6 — PEÇAS DO CENTRO
head("Peças do centro a 2,5×", "nó de porta: vazio · encaixado · feito · clique 1,12 — nó da rosca · nó do pronto · ponta livre — ladrilho: dobradiça (0,35 / 0,7 / 1) e quarto de disco — morfose do canto k 8 → 1,125");
{
  const s = 2.5;
  const node = (estado, k, x) => `<g transform="translate(${x} ${y + 40}) scale(${s}) translate(-616 -506)">${CT.noPorta({ estacao: "salao", estado, s: k })}</g>`;
  parts.push(node("vazio", 1, 80) + node("encaixado", 1, 170) + node("feito", 1, 260) + node("feito", 1.12, 350));
  parts.push(`<g transform="translate(440 ${y + 40}) scale(${s}) translate(-874 -650)">${CT.noRosca({ ang: 0 })}</g>`);
  parts.push(`<g transform="translate(500 ${y + 40}) scale(${s}) translate(-952 -650)">${CT.noPronto({})}</g>`);
  parts.push(`<g transform="translate(560 ${y + 14}) scale(1.6) translate(-856 -986)">${CT.pontaLivre({ id: "e4", p: 1 })}</g>`);
  parts.push(label(60, y + 100, "nd: vazio · encaixado · feito · clique        nr · nq · pl"));
  const tiles = CT.ladrilhosDe("K1");
  const t0 = tiles.find((t) => t.i === 2 && t.j === 1);
  const tq = tiles.find((t) => t.quarter);
  const lt = (tile, sx, sy, x) => `<g transform="translate(${x} ${y + 12}) scale(1.3) translate(${-tile.x} ${-tile.y})">${CT.ladrilho(tile, { sx, sy })}</g>`;
  parts.push(lt(t0, 0.35, 0.12, 680) + lt(t0, 0.7, 0.45, 760) + lt(t0, 1, 1, 840) + lt(tq, 1, 1, 920));
  parts.push(label(680, y + 100, "ld: dobradiça a partir do canto do nó · quarto de disco"));
  [8, 5.5, 3, 1.125].forEach((k, i) => parts.push(`<g transform="translate(${1040 + i * 92} ${y + 8}) scale(0.62) translate(-328 -362)">${CT.canto("tl", { k, ox: 328, oy: 362 })}</g>`));
  parts.push(label(1040, y + 100, "mk.tl: k 8 · 5,5 · 3 · 1,125"));
  y += 130;
}

// 7 — DECORAÇÃO
head("Decoração · tampas (fixas) e abas (crescem pelo eixo longo) a 1,5–2×", "tp.topo com os chevrons (branco → mostarda) · tp.esq · tp.dir · tp.baixo · ab.s1 · ab.c2 (0,4 e inteira) · ab.e1 (0,4 e inteira)");
{
  const vb = (x0, y0, w, h, body, x, yy, s = 1) => `<g transform="translate(${x} ${yy}) scale(${s})"><svg width="${w}" height="${h}" viewBox="${x0} ${y0} ${w} ${h}">${body}</svg></g>`;
  parts.push(vb(700, 316, 120, 44, DC.tampas({}), 40, y, 2) + vb(700, 316, 120, 44, DC.tampas({ chev: [1, 0.5] }), 300, y, 2));
  parts.push(vb(320, 624, 52, 52, DC.tampas({}), 560, y, 1.5) + vb(1196, 624, 52, 52, DC.tampas({}), 650, y, 1.5) + vb(704, 892, 112, 34, DC.tampas({}), 740, y, 1.5));
  parts.push(vb(295, 428, 40, 100, DC.aba("s1", { p: 1 }), 950, y) + vb(1186, 446, 40, 120, DC.aba("c2", { p: 0.4 }), 1000, y) + vb(1186, 446, 40, 120, DC.aba("c2", { p: 1 }), 1050, y));
  parts.push(vb(1027, 980, 220, 40, DC.aba("e1", { p: 0.4 }), 1110, y) + vb(1027, 980, 220, 40, DC.aba("e1", { p: 1 }), 1110, y + 50));
  y += 140;
}

// 8 — NO PAINEL
head("No painel do login · composição no master a 0,66 (≈ 950 px): clímax", `Salão e Cozinha: ${Object.keys(LOTE_A).length ? "arte do Lote A (src/art)" : "vazios (Lote A ausente)"} · zonas calmas tracejadas · à direita: ENTREGUE a 0,3 e o clímax a 1:1 em volta do Caixa e da Entrega`);
{
  const zones = Object.values(CALM_ZONES).map((z) => `<rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" fill="none" stroke="#c33c18" stroke-opacity=".35" stroke-dasharray="10 8" stroke-width="2.5"/>`).join("");
  const s = 0.66;
  parts.push(`<g transform="translate(40 ${y}) scale(${s})"><rect width="1440" height="1440" fill="${P.papel}"/>${master(CLIMAX)}${zones}</g><rect x="40" y="${y}" width="${1440 * s}" height="${1440 * s}" fill="none" stroke="${C}" stroke-opacity=".2"/>`);
  const s2 = 0.3;
  parts.push(`<g transform="translate(1010 ${y}) scale(${s2})"><rect width="1440" height="1440" fill="${P.papel}"/>${master(ENTREGUE)}</g><rect x="1010" y="${y}" width="${1440 * s2}" height="${1440 * s2}" fill="none" stroke="${C}" stroke-opacity=".2"/>` + label(1010, y + 1440 * s2 + 20, "ENTREGUE a 0,3"));
  parts.push(`<g transform="translate(1010 ${y + 470})"><svg width="390" height="480" viewBox="440 680 390 480"><rect x="0" y="0" width="1440" height="1440" fill="${P.papel}"/>${master(CLIMAX)}</svg></g><rect x="1010" y="${y + 470}" width="390" height="480" fill="none" stroke="${C}" stroke-opacity=".2"/>` + label(1010, y + 470 + 500, "clímax a 1:1 (x 440–830 · y 680–1160)"));
  y += 1440 * s + 60;
}

const Hh = Math.ceil(y + 20);
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${svgW}" height="${Hh}" viewBox="0 0 ${svgW} ${Hh}"><rect width="${svgW}" height="${Hh}" fill="${P.papel}"/>${parts.join("\n")}</svg>`;
writeFileSync(`${OUT_DIR}/lote-b.html`, `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Lote B · prancha</title><style>html,body{margin:0;background:${P.papel}}svg{display:block}</style></head><body>${svg}</body></html>`);
const shots = [{ out: `${OUT_DIR}/lote-b.png`, width: 1440 }];
if (ZOOM_DIR) {
  (process.env.LOTE_B_ZOOMS || "").split(";").filter(Boolean).forEach((z, i) => {
    const [x, yy, w, h, sc] = z.split(",").map(Number);
    shots.push({ out: `${ZOOM_DIR}/zoom-${i}.png`, clip: { x, y: yy, w, h }, scale: sc || 1 });
  });
}
const info = await shoot(`${OUT_DIR}/lote-b.html`, shots);
console.log("prancha", info, "· lote A:", Object.keys(LOTE_A).join(",") || "nenhum");
