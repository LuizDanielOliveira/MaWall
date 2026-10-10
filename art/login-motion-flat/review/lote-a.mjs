// Prancha do Lote A: as cenas no lugar (1:1 e na escala do painel), ampliadas,
// em estados-chave, e o elenco do construtor de pessoa.
// Uso: node review/lote-a.mjs  →  review/lote-a.html + review/lote-a.png (1440 px)
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const imp = (p) => import(pathToFileURL(join(ROOT, p)).href);
const { PALETTE: P, STROKE, ink, MARK } = await imp("../../restaurant-os/apps/web/src/auth/brand-motion/style.js");
const F = await imp("../../restaurant-os/apps/web/src/auth/brand-motion/layout-final.mjs");
const A = await imp("../../restaurant-os/apps/web/src/auth/brand-motion/art/index.mjs");
const { LOTE_A, CANTO, pessoa, cadeira, ELENCO, OBJETOS } = A;
const { buildLayout, WINDOW_FILL, cantoPath, polar, DONUT, CENTER, tampas } = F;
const { W, blocks } = buildLayout(48);
const C = P.carvao;
const st = (w = STROKE.contorno) => `stroke="${C}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`;
const winS = `stroke="${ink("janela")}" stroke-width="${STROKE.janela}"`;
let uid = 0;

/* ---------------------------------------------------------- janela isolada */
function winPath(x, y, w, h, corner, r = 48) {
  const X = x + w;
  const Y = y + h;
  if (corner === "tl") return `M${x} ${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}H${X}V${Y}H${x}Z`;
  if (corner === "tr") return `M${x} ${y}H${X - r}A${r} ${r} 0 0 1 ${X} ${y + r}V${Y}H${x}Z`;
  if (corner === "br") return `M${x} ${y}H${X}V${Y - r}A${r} ${r} 0 0 1 ${X - r} ${Y}H${x}Z`;
  if (corner === "bl") return `M${x} ${y}H${X}V${Y}H${x + r}A${r} ${r} 0 0 1 ${x} ${Y - r}Z`;
  return `M${x} ${y}H${X}V${Y}H${x}Z`;
}
const OP = { tl: 1, tr: 0.72, br: 1, bl: 0.72 };

/** uma janela em coordenadas locais: fundo, conteúdo recortado, moldura, colchete */
function janela(mod, estado = {}, { colchete = true } = {}) {
  const { id, w, h } = mod;
  const corner = CANTO[id];
  const d = winPath(0, 0, w, h, corner);
  const k = `j${++uid}`;
  const e = { ...estado, idPrefix: `${k}-` };
  let s = `<clipPath id="${k}"><path d="${d}"/></clipPath><path d="${d}" fill="${WINDOW_FILL[id].fundo}"/>`;
  s += `<g clip-path="url(#${k})">${mod.render(e)}</g><path d="${d}" fill="none" ${winS}/>`;
  if (corner && colchete) {
    const ox = corner === "tr" || corner === "br" ? w : 0;
    const oy = corner === "bl" || corner === "br" ? h : 0;
    s += `<path d="${cantoPath(corner, 9 / 8, ox, oy)}" fill="${P.terracota}" opacity="${OP[corner]}"/>`;
  }
  return s;
}

/* ------------------------------------------------------- composição no lugar */
function arcPath(r0, r1, a0, a1, c = CENTER) {
  const p = (r, a) => polar(r, a, c);
  const large = a1 - a0 > 180 ? 1 : 0;
  const A0 = p(r1, a0);
  const B = p(r1, a1);
  const C0 = p(r0, a1);
  const D = p(r0, a0);
  return `M${A0.x} ${A0.y}A${r1} ${r1} 0 ${large} 1 ${B.x} ${B.y}L${C0.x} ${C0.y}A${r0} ${r0} 0 ${large} 0 ${D.x} ${D.y}Z`;
}

const MEIO = {
  S1: { bandeja: 0, mao: 0, status: P.mostarda },
  S2: { status: P.mostarda },
  S3: { cartao: 1, cartaoFrio: 1 },
  C1: { novo: 1, tempo: 0.5 },
  C2: { frigideira: 0.55, chama: 1, chamaForma: 0, vapor: 0.3, vaporLiga: 1 },
  C3: { rolar: 0, ponteiro: 0.4 },
};

function montado(estados = MEIO, aro = { lit: 1, ate: -45, feitos: ["salao"], ficha: "cozinha" }) {
  let s = "";
  const line = (pts) => `<path d="M${pts.map((p) => `${p[0]} ${p[1]}`).join(" L")}" fill="none" stroke="${ink("conector")}" stroke-width="${STROKE.conector}"/>`;
  for (const [k, b] of Object.entries(blocks)) {
    const p0 = polar(DONUT.rOuter, DONUT.rays[k]);
    s += line([[p0.x, p0.y], [b.node.x, b.node.y]]);
  }
  const c3 = W.C3;
  const pa = polar(DONUT.rOuter, 0);
  s += line([[pa.x, pa.y], [c3.x + c3.w / 2, CENTER.y], [c3.x + c3.w / 2, c3.y + c3.h]]);
  s += line([[664, 362], [664, 322]]) + `<circle cx="664" cy="322" r="6.5" fill="${P.mostarda}" stroke="${ink("janela")}" stroke-width="1.5"/>`;
  s += line([[1192, 398], [1228, 398]]) + `<circle cx="1228" cy="398" r="6.5" fill="${P.mostarda}" stroke="${ink("janela")}" stroke-width="1.5"/>`;
  // abas
  s += `<rect x="301" y="434" width="27" height="90" fill="${P.papel}" ${winS}/>` + Array.from({ length: 12 }, (_, i) => `<path d="M304 ${440 + i * 6.5}H325" stroke="${C}" stroke-width="1.5"/>`).join("");
  s += `<rect x="1192" y="452" width="27" height="81" fill="${P.salvia}" ${winS}/><rect x="1192" y="533" width="27" height="27" fill="${P.salvia800}" ${winS}/>`;
  // janelas do Lote A no lugar
  for (const id of ["S1", "S2", "S3", "C1", "C2", "C3"]) {
    const r = W[id];
    s += `<g transform="translate(${r.x} ${r.y})">${janela(LOTE_A[id], estados[id])}</g>`;
  }
  // Lote B: só o fundo, apagado
  for (const id of ["E1", "E2", "E5", "E4", "K1", "K2"]) {
    const r = W[id];
    s += `<path d="${winPath(r.x, r.y, r.w, r.h, CANTO[id])}" fill="${WINDOW_FILL[id].fundo}" opacity=".55" ${winS}/>`;
  }
  // rosca (chega aceso, cozinha aceso até −45°), ponto, nós, ficha na porta da cozinha
  DONUT.segments.forEach((g, i) => {
    s += `<path d="${arcPath(DONUT.rInner, DONUT.rOuter, g.from, g.to)}" fill="${i < aro.lit ? g.aceso : g.base}" ${st()}/>`;
    if (i === aro.lit && aro.ate != null) s += `<path d="${arcPath(DONUT.rInner, DONUT.rOuter, g.from, aro.ate)}" fill="${g.aceso}" ${st()}/>`;
  });
  s += `<circle cx="${CENTER.x}" cy="${CENTER.y}" r="44" fill="${P.terracota}"/>`;
  for (const [k, b] of Object.entries(blocks)) {
    const p0 = polar(DONUT.rOuter, DONUT.rays[k]);
    s += `<circle cx="${p0.x}" cy="${p0.y}" r="6" fill="${P.branco}" stroke="${ink("janela")}" stroke-width="1.5"/>`;
    s += `<circle cx="${b.node.x}" cy="${b.node.y}" r="13" fill="${aro.feitos.includes(k) ? P.salvia : P.branco}" ${st()}/>`;
  }
  s += `<circle cx="${pa.x}" cy="${pa.y}" r="6" fill="${P.branco}" stroke="${ink("janela")}" stroke-width="1.5"/><circle cx="${c3.x + c3.w / 2}" cy="${CENTER.y}" r="6" fill="${P.marfim}" stroke="${ink("janela")}" stroke-width="1.5"/>`;
  const nd = aro.ficha ? blocks[aro.ficha].node : null;
  if (nd) s += `<circle cx="${nd.x}" cy="${nd.y}" r="11" fill="${P.terracota500}" ${st()}/><circle cx="${nd.x}" cy="${nd.y}" r="3.5" fill="${P.branco}"/>`;
  // tampas
  const t = tampas(48);
  for (const v of Object.values(t)) {
    s += `<rect x="${v.bar.x}" y="${v.bar.y}" width="${v.bar.w}" height="${v.bar.h}" fill="${v.barFill}" ${winS}/>`;
    if (v.cap) s += `<rect x="${v.cap.x}" y="${v.cap.y}" width="${v.cap.w}" height="${v.cap.h}" fill="${v.capFill}" ${winS}/>`;
  }
  const b = t.topo.bar;
  const ch = (x) => `<path d="M${x} ${b.y + 5} L${x + 11} ${b.y + 12} L${x} ${b.y + 19} L${x + 4} ${b.y + 12} Z" fill="${P.mostarda}" stroke="${C}" stroke-width="1.5" stroke-linejoin="round"/>`;
  s += ch(b.x + 26) + ch(b.x + 40);
  return s;
}

/* ------------------------------------------------------------------ página */
const label = (t) => `<div class="lbl">${t}</div>`;
const svgBox = (vb, wpx, hpx, body, bg = P.papel) => `<svg viewBox="${vb}" width="${wpx}" height="${hpx}" style="background:${bg}">${body}</svg>`;

const comp = montado();
const CLIMAX = {
  S1: { bandeja: 1, status: P.salvia },
  S2: { status: P.salvia },
  S3: { cartao: 1, cartaoFrio: 1 },
  C1: { novo: 1, novoFrio: 1, novoSai: 1, tempo: 1 },
  C2: { chama: 0, vaporLiga: 0 },
  C3: { rolar: 1 },
};
const compClimax = montado(CLIMAX, { lit: 5, ate: null, feitos: ["salao", "cozinha", "entrega", "caixa"], ficha: null });
// recorte do master com os dois blocos e a rosca
const VB = "290 296 960 420";
let html = "";
html += `<header><b>Lote A</b> — Salão + Cozinha · ilustrações de <code>src/art/</code> · paleta e traço de <code>src/style.js</code></header>`;

html += `<section>${label("1 · No lugar, master 1:1 (recorte x 290–1250 · y 296–716), passo COZINHA (q ≈ 240)")}${svgBox(VB, 960, 420, comp)}</section>`;
html += `<section class="row">`;
html += `<div>${label("2 · Escala do painel no notebook (0,66 ≈ 950 px)")}${svgBox(VB, 634, 277, comp)}</div>`;
html += `<div>${label("3 · Clímax (q ≈ 425) na escala do painel (0,66)")}${svgBox(VB, 634, 277, compClimax)}</div>`;
html += `</section>`;

// cenas ampliadas: bloco Salão e bloco Cozinha a 1,75×
const blocoSalao = ["S1", "S2", "S3"].map((id) => `<g transform="translate(${W[id].x - 328} ${W[id].y - 362})">${janela(LOTE_A[id], MEIO[id])}</g>`).join("");
const blocoCoz = ["C1", "C2", "C3"].map((id) => `<g transform="translate(${W[id].x - 808} ${W[id].y - 362})">${janela(LOTE_A[id], MEIO[id])}</g>`).join("");
html += `<section class="row">`;
html += `<div>${label("4 · Bloco Salão, 1,75×")}${svgBox("-4 -4 392 248", 686, 434, blocoSalao)}</div>`;
html += `<div>${label("5 · Bloco Cozinha, 1,75×")}${svgBox("-4 -4 392 248", 686, 434, blocoCoz)}</div>`;
html += `</section>`;

// estados
function tira(titulo, mod, estados, legendas) {
  const gap = 14;
  const wv = mod.w;
  const tot = estados.length * (wv + gap) - gap;
  const body = estados.map((e, i) => `<g transform="translate(${i * (wv + gap)} 0)">${janela(mod, e)}</g>`).join("");
  const leg = legendas.map((t, i) => `<span style="left:${i * (wv + gap)}px;width:${wv}px">${t}</span>`).join("");
  return `<div class="tira">${label(titulo)}<div class="tw" style="width:${tot}px">${svgBox(`-1 -1 ${tot + 2} ${mod.h + 2}`, tot + 2, mod.h + 2, body)}<div class="leg">${leg}</div></div></div>`;
}
const S1 = LOTE_A.S1;
html += `<section>${tira("6 · S1 — bandeja, chamado, luminária, plaquinha", S1, [
  { bandeja: 0, mao: 0, status: P.pedra },
  { bandeja: 0, mao: 1, luminaria: -2, status: P.terracota },
  { bandeja: 0.5, mao: 0, status: P.mostarda },
  { bandeja: 1, mao: 0, luminaria: 2, status: P.salvia },
  { bandeja: 1, mao: 0.5, status: P.salvia },
], ["repouso", "mao 1 · lum −2°", "bandeja 0,5", "bandeja 1 · lum +2°", "mao 0,5"])}</section>`;
html += `<section class="row3">`;
html += tira("7 · S2 — status da mesa 2 e entrada", LOTE_A.S2, [{}, { status: P.terracota, statusEscala: 1.15 }, { status: P.mostarda }, { status: P.salvia }, { mesas: [1, 0.5, 0.2, 0] }], ["pedra", "terracota (clique)", "mostarda", "salvia", "mesas entrando"]);
html += `</section>`;
html += `<section class="row3">`;
html += tira("8 · S3 ◆ — cartão do pedido", LOTE_A.S3, [{}, { cartao: 0.5 }, { cartao: 1 }, { cartao: 1, cartaoFrio: 0.5 }, { cartao: 1, cartaoFrio: 1 }], ["vazio", "desce", "chegou", "esfriando", "atendido"]);
html += tira("9 · C3 ◆ — cubo timer → sino", LOTE_A.C3, [{ rolar: -0.5 }, { rolar: 0, ponteiro: 0.35 }, { rolar: 0.3, ponteiro: 0.9 }, { rolar: 0.7 }, { rolar: 1, tiques: 1, botao: 1 }], ["entra rolando", "timer 0,35", "rolar 0,3", "rolar 0,7", "sino toca"]);
html += `</section>`;
html += `<section>${tira("10 · C1 — o pedido no KDS", LOTE_A.C1, [{}, { novo: 0.5 }, { novo: 1, tempo: 0.6 }, { novo: 1, novoFrio: 1, tempo: 1 }, { novo: 1, novoFrio: 1, novoSai: 0.5 }], ["vaga", "sobe", "na vaga", "esfriou", "sai p/ o passe"])}</section>`;
html += `<section>${tira("11 · C2 — frigideira, chama, vapor", LOTE_A.C2, [{}, { frigideira: 0.5, chamaForma: 1, vapor: 0.6 }, { frigideira: 1, vapor: 0.85 }, { chama: 0, vaporLiga: 0 }, { chama: 0.5, vaporLiga: 0.4, vapor: 0.1 }], ["repouso ativo", "frigideira 0,5 · chama B", "frigideira 1", "apagado", "apagando"])}</section>`;

// elenco
function elenco() {
  const H = 20;
  const base = 196;
  const items = [
    ["garçom · bandeja 0", { cores: ELENCO.garcom, pose: { tipo: "emPe", bandeja: 0 }, segura: { frente: OBJETOS.bandeja(true) } }],
    ["garçom · em pé", { cores: ELENCO.garcom, pose: "emPe" }],
    ["cliente · sentado", { cores: ELENCO.cliente, pose: { tipo: "sentado" } }, true],
    ["cliente · chama", { cores: ELENCO.cliente, pose: { tipo: "sentado", frenteMix: { para: { a1: 132, a2: 30 }, t: 1 } } }, true],
    ["cozinheiro · frigideira", { cores: ELENCO.cozinheiro, pose: { tipo: "emPe", frente: { a1: 64, a2: 26 } }, segura: { frente: OBJETOS.frigideira(0, 0) } }],
    ["cozinheiro · peito", { cores: ELENCO.cozinheiro, pose: { tipo: "emPe", seguraJuntoAoPeito: 1 } }],
    ["gerente · ergue (B)", { cores: ELENCO.gerente, pose: { tipo: "emPe", ergueObjeto: 1 }, segura: { frente: OBJETOS.tablet } }],
    ["cliente fila (B)", { cores: ELENCO.clienteFila, pose: { tipo: "emPe", aponta: 0.8 } }],
    ["cliente caixa (B)", { cores: ELENCO.clienteCaixa, pose: { tipo: "emPe", seguraJuntoAoPeito: 1 }, segura: { frente: OBJETOS.celular } }],
    ["entregador (B)", { cores: ELENCO.entregador, pose: { tipo: "sentado", frente: { a1: 70, a2: 10 } } }, true],
  ];
  const gw = 136;
  let s = "";
  let leg = "";
  items.forEach(([t, o, cad], i) => {
    const x = 46 + i * gw;
    s += `<path d="M${x - 40} ${base}H${x + 80}" stroke="${ink("janela")}" stroke-width="1.75"/>`;
    if (cad) s += cadeira({ x, base, H, lado: 1 });
    s += pessoa({ x, base, H, lado: 1, ...o });
    // figurante H13 ao lado
    leg += `<span style="left:${i * gw}px;width:${gw}px">${t}</span>`;
  });
  const tot = items.length * gw;
  return `<div class="tira">${label("12 · Elenco do construtor de pessoa (H 20; (B) = prova para o Lote B)")}<div class="tw" style="width:${tot}px">${svgBox(`0 0 ${tot} 214`, tot, 214, s, P.terracota100)}<div class="leg">${leg}</div></div></div>`;
}
html += `<section>${elenco()}</section>`;

// figurantes H13 + escala 0,66
function figurantes() {
  const H = 13;
  const base = 120;
  let s = `<path d="M10 ${base}H520" stroke="${ink("janela")}" stroke-width="1.75"/>`;
  s += pessoa({ x: 60, base, H, cores: ELENCO.gerente, pose: { tipo: "emPe", ergueObjeto: 0.6 }, segura: { frente: OBJETOS.tablet } });
  s += pessoa({ x: 130, base, H, cores: ELENCO.clienteFila, pose: "emPe", lado: -1 });
  s += pessoa({ x: 200, base, H, cores: ELENCO.clienteCaixa, pose: { tipo: "emPe", seguraJuntoAoPeito: 1 }, segura: { frente: OBJETOS.celular } });
  s += pessoa({ x: 290, base, H, cores: ELENCO.garcom, pose: { tipo: "emPe", bandeja: 0 }, segura: { frente: OBJETOS.bandeja(true) } });
  s += pessoa({ x: 360, base, H, cores: ELENCO.cozinheiro, pose: "emPe" });
  s += pessoa({ x: 430, base, H, cores: ELENCO.cliente, pose: { tipo: "emPe", bracoErguido: 1 } });
  return `<div class="row"><div>${label("13 · Figurantes H 13 (≈105 px), 1:1")}${svgBox("0 0 530 130", 530, 130, s)}</div><div>${label("14 · os mesmos a 0,66")}${svgBox("0 0 530 130", 350, 86, s)}</div></div>`;
}
html += `<section>${figurantes()}</section>`;

const page = `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Lote A</title><style>
  html,body{margin:0;background:${P.papel};color:${C};font-family:"Segoe UI",system-ui,sans-serif}
  body{width:1440px;padding:28px 40px 40px;box-sizing:border-box}
  header{font-size:15px;margin-bottom:18px;opacity:.85} code{font-family:Consolas,monospace;font-size:13px}
  section{margin:0 0 22px} .row{display:flex;gap:40px;align-items:flex-start} .row3{display:flex;gap:28px;flex-wrap:wrap}
  .lbl{font:12.5px Consolas,monospace;opacity:.6;margin:0 0 8px}
  svg{display:block} .tw{position:relative} .leg{position:relative;height:18px}
  .leg span{position:absolute;top:4px;text-align:center;font:11.5px Consolas,monospace;opacity:.55}
</style></head><body>${html}</body></html>`;

writeFileSync(join(HERE, "lote-a.html"), page);
console.log("ok lote-a.html");
execFileSync(process.execPath, [join(HERE, "render.mjs"), join(HERE, "lote-a.html"), join(HERE, "lote-a.png"), "1440", ...process.argv.slice(2)], { stdio: "inherit" });
