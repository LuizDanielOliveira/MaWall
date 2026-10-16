/**
 * CÓPIA NOTURNA (filme da Sinapse, 16/10/2026) do construtor de pessoa do login
 * (restaurant-os/apps/web/src/auth/brand-motion/art/pessoa.mjs). O que mudou: o traço é o
 * creme da noite (./kit.mjs), os padrões de cor vêm da paleta noturna (cabelo, calça e
 * sapato escuros, nunca invertidos), e os objetos acesos (tablet, celular, bandeja, touca,
 * pano) usam as cores do dia (são luz na noite). A geometria é a mesma, linha a linha.
 *
 * A0 — construtor de pessoa (03-storyboard-final §9, Lote A). Proporções de
 * FIGURE (8 cabeças): cabeça lisa sem rosto, cabelo em silhueta separada,
 * tronco em trapézio, braços em tubo de largura constante que dobram macio,
 * mão em luva sem dedos, calça em trapézio com linha central, pés em bloco.
 *
 *   pessoa({ x, base, H, cores, pose, lado, id, estado, segura })
 *
 * - x, base: pé no chão (centro do corpo, linha de base) em coordenadas da janela.
 * - H: diâmetro da cabeça (FIGURE.H: figurante 13, cena 20–22, busto 44).
 * - cores: { pele, cabelo, camisa, calca, sapato, avental, manga, gola,
 *            cabeloEstilo, chapeu, detalhes } — use ELENCO.<papel> como base.
 * - pose: "emPe" | "sentado" | objeto { tipo, bracoErguido, bandeja,
 *         ergueObjeto, seguraJuntoAoPeito, aponta, frente, tras,
 *         inclinaCabeca, alvoPousada }. Valores 0–1 (o animador interpola).
 *         frente/tras aceitam { a1, a2 } (graus; 0 = para baixo, 90 = para a
 *         frente, 180 = para cima) ou { alvo: {x, y} } (IK, coord. da janela).
 * - lado: 1 olha para a direita, -1 para a esquerda (espelha).
 * - segura: { frente: (mao) => svg, tras: (mao) => svg } desenha um objeto na
 *   mão; mao = { x, y, ang, H } em coordenadas LOCAIS do corpo (já espelhadas).
 *   OBJETOS traz bandeja, tablet, celular e frigideira prontos.
 *
 * Também exporta person(x, base, H, {skin, hair, top, bottom, apron, hat,
 * armUp}) com a assinatura do marcador de prancha-final.mjs.
 */
import { FIGURE } from "../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { N as P, D, CREME as C, SW, SD, n, st, lerp, rad, tubo, caixa } from "./kit.mjs";

const idAttr = (estado, id) => (id ? ` id="${(estado && estado.idPrefix) || ""}${id}"` : "");

/* ------------------------------------------------------------------ elenco */

/** Receitas de cor do elenco (01-estilo §3.7 e 03 §9). */
export const ELENCO = Object.freeze({
  garcom: { pele: P.terracota900, cabelo: P.papel, camisa: P.salvia, calca: P.papel, sapato: P.papel, avental: P.papel, aventalTipo: "longo", manga: "longa", gola: "camisa", cabeloEstilo: "coque", detalhes: ["gravata", "pano"] },
  cliente: { pele: P.mostarda, cabelo: P.terracota200, camisa: P.terracota500, calca: P.salvia200, sapato: P.papel, manga: "curta", gola: "camiseta", cabeloEstilo: "curto" },
  cozinheiro: { pele: P.terracota900, cabelo: P.papel, camisa: P.branco, calca: P.papel, sapato: P.papel, avental: P.terracota, aventalTipo: "cintura", manga: "longa", gola: "dolma", cabeloEstilo: "curto", chapeu: "touca", detalhes: ["dolma"] },
  gerente: { pele: P.terracota900, cabelo: P.papel, camisa: P.salvia800, calca: P.papel, sapato: P.papel, manga: "longa", gola: "camisa", cabeloEstilo: "rabo" },
});

/* ------------------------------------------------------------- geometria */

const dir = (a) => [Math.sin(rad(a)), Math.cos(rad(a))]; // 0 = baixo, 90 = frente (+x), 180 = cima
const add = (p, v, k = 1) => ({ x: p.x + v[0] * k, y: p.y + v[1] * k });

/** Juntas em coordenadas locais (x = 0 no eixo do corpo, olhando para +x). */
export function juntas(H, base, tipo = "emPe") {
  const sentado = tipo === "sentado";
  const seatY = base - 2.15 * H; // altura do assento (= joelho)
  const hipY = sentado ? seatY - 0.04 * H : base - (FIGURE.legs + FIGURE.foot.h) * H; // 4,15 H
  const shY = hipY - FIGURE.torso * H; // 2,6 H acima do quadril
  const head = { x: 0.07 * H, y: shY - (FIGURE.neck + 0.5) * H, r: 0.5 * H };
  return {
    sentado,
    seatY,
    hipY,
    shY,
    head,
    ankleY: base - FIGURE.foot.h * H,
    // ombros acompanham o tronco 15 % mais largo (revisão 09/10 b)
    ombroF: { x: 0.44 * H, y: shY + 0.32 * H },
    ombroT: { x: -0.48 * H, y: shY + 0.32 * H },
    L1: 1.5 * H, // braço
    L2: 1.38 * H, // antebraço (+ luva ≈ 3,2 H)
  };
}

/** IK de 2 elos → { a1, a2 } (graus). s = +1: antebraço dobra para a frente/cima. */
function ik(pivot, alvo, L1, L2, s = 1) {
  const dx = alvo.x - pivot.x;
  const dy = alvo.y - pivot.y;
  const d = Math.min(Math.max(Math.hypot(dx, dy), Math.abs(L1 - L2) + 0.01), L1 + L2 - 0.01);
  const at = (Math.atan2(dx, dy) * 180) / Math.PI;
  const al = (Math.acos((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d)) * 180) / Math.PI;
  const be = (Math.acos((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2)) * 180) / Math.PI;
  return { a1: at - s * al, a2: s * (180 - be) };
}

const mixAng = (A, B, t) => ({ a1: lerp(A.a1, B.a1, t), a2: lerp(A.a2, B.a2, t) });

/**
 * Ângulos de pose prontos (braço da frente). Revisão 09/10: todo braço tem
 * cotovelo (a2 ≥ 18°) — o painel reprovou os tubos retos ("pictograma").
 */
export const POSES = Object.freeze({
  solto: { a1: 8, a2: 24 },
  soltoTras: { a1: -10, a2: 20 },
  erguido: { a1: 150, a2: 26 },
  peito: { a1: 8, a2: 118 },
  ergueAlto: { a1: 104, a2: 40 },
  aponta: { a1: 112, a2: 18 },
  acena: { a1: 128, a2: 48 }, // mão aberta ao lado da cabeça
  mesa: { a1: 22, a2: 62 }, // sentado: antebraço apoiado no tampo
});

/* ------------------------------------------------------------------ partes */

function bracoPontos(pivot, ang, j) {
  const cot = add(pivot, dir(ang.a1), j.L1);
  const pul = add(cot, dir(ang.a1 + ang.a2), j.L2);
  return { o: pivot, c: cot, p: pul, aMao: ang.a1 + ang.a2 };
}

/** caminho macio ombro → cotovelo → pulso (cúbica que arredonda o cotovelo) */
function bracoD(b) {
  const k = 0.72;
  const c1 = { x: b.o.x + (b.c.x - b.o.x) * k, y: b.o.y + (b.c.y - b.o.y) * k };
  const c2 = { x: b.p.x + (b.c.x - b.p.x) * k, y: b.p.y + (b.c.y - b.p.y) * k };
  return `M${n(b.o.x)} ${n(b.o.y)}C${n(c1.x)} ${n(c1.y)} ${n(c2.x)} ${n(c2.y)} ${n(b.p.x)} ${n(b.p.y)}`;
}

function braco(b, H, cores) {
  const w = FIGURE.arm.width * H;
  if (cores.manga !== "curta") return tubo(bracoD(b), w, cores.camisa);
  // manga curta: braço em pele + manga (ombro → 55 % do braço) com bainha reta
  let s = tubo(bracoD(b), w, cores.pele);
  const ws = w + 1.6;
  const m = { x: lerp(b.o.x, b.c.x, 0.55), y: lerp(b.o.y, b.c.y, 0.55) };
  const L = Math.hypot(b.c.x - b.o.x, b.c.y - b.o.y) || 1;
  const u = [(b.c.x - b.o.x) / L, (b.c.y - b.o.y) / L];
  const nr = [-u[1], u[0]];
  const d = `M${n(b.o.x)} ${n(b.o.y)}L${n(m.x)} ${n(m.y)}`;
  s += `<circle cx="${n(b.o.x)}" cy="${n(b.o.y)}" r="${n(ws / 2 + SW)}" fill="${C}"/>`;
  s += `<path d="${d}" stroke="${C}" stroke-width="${n(ws + 2 * SW)}" stroke-linecap="butt"/>`;
  s += `<circle cx="${n(b.o.x)}" cy="${n(b.o.y)}" r="${n(ws / 2)}" fill="${cores.camisa}"/>`;
  s += `<path d="${d}" stroke="${cores.camisa}" stroke-width="${n(ws)}" stroke-linecap="butt"/>`;
  const h = ws / 2 + SW / 2;
  s += `<path d="M${n(m.x + nr[0] * h)} ${n(m.y + nr[1] * h)}L${n(m.x - nr[0] * h)} ${n(m.y - nr[1] * h)}" ${st()}/>`;
  return s;
}

function mao(b, H, pele, aberta = false) {
  const v = dir(b.aMao);
  const cx = b.p.x + v[0] * 0.12 * H;
  const cy = b.p.y + v[1] * 0.12 * H;
  const rot = 90 - b.aMao;
  let s = "";
  if (aberta) {
    // luva aberta: o polegar sai para cima, a 50° do eixo da mão (gesto de mostrar, não de soco)
    const a = b.aMao + 50;
    const tv = dir(a);
    const tx = cx + tv[0] * 0.3 * H - v[0] * 0.06 * H;
    const ty = cy + tv[1] * 0.3 * H - v[1] * 0.06 * H;
    s += `<ellipse cx="${n(tx)}" cy="${n(ty)}" rx="${n(0.2 * H)}" ry="${n(0.12 * H)}" transform="rotate(${n(90 - a)} ${n(tx)} ${n(ty)})" fill="${pele}" ${st()}/>`;
  }
  const rx = (aberta ? 0.66 : FIGURE.mitten.w) / 2;
  s += `<ellipse cx="${n(cx)}" cy="${n(cy)}" rx="${n(rx * H)}" ry="${n((FIGURE.mitten.h / 2) * H)}" transform="rotate(${n(rot)} ${n(cx)} ${n(cy)})" fill="${pele}" ${st()}/>`;
  return s;
}

function tronco(j, H, cor) {
  const t = j.shY;
  const b = j.hipY + 0.02 * H;
  const k = FIGURE.torsoWidth ?? 1;
  const wt = 0.71 * k * H;
  const wb = 0.57 * k * H;
  const r = 0.34 * H;
  return `<path d="M${n(-wb)} ${n(b)}L${n(-wt)} ${n(t + r)}Q${n(-wt)} ${n(t)} ${n(-wt + r)} ${n(t)}L${n(wt - r)} ${n(t)}Q${n(wt)} ${n(t)} ${n(wt)} ${n(t + r)}L${n(wb)} ${n(b)}Z" fill="${cor}" ${st()}/>`;
}

function golaDetalhe(j, H, cores) {
  const t = j.shY;
  const x0 = j.head.x - 0.03 * H;
  switch (cores.gola) {
    case "camiseta":
      return `<path d="M${n(x0 - 0.24 * H)} ${n(t + 0.02 * H)}Q${n(x0)} ${n(t + 0.3 * H)} ${n(x0 + 0.24 * H)} ${n(t + 0.02 * H)}" fill="none" ${st(SD)}/>`;
    case "camisa":
      // duas abas de colarinho
      return `<path d="M${n(x0 - 0.26 * H)} ${n(t - 0.04 * H)}L${n(x0)} ${n(t + 0.3 * H)}L${n(x0 - 0.06 * H)} ${n(t + 0.36 * H)}L${n(x0 - 0.3 * H)} ${n(t + 0.16 * H)}Z" fill="${cores.camisa}" ${st(SD)}/>` +
        `<path d="M${n(x0 + 0.26 * H)} ${n(t - 0.04 * H)}L${n(x0)} ${n(t + 0.3 * H)}L${n(x0 + 0.06 * H)} ${n(t + 0.36 * H)}L${n(x0 + 0.3 * H)} ${n(t + 0.16 * H)}Z" fill="${cores.camisa}" ${st(SD)}/>`;
    case "dolma":
      return caixa(x0 - 0.27 * H, t - 0.14 * H, 0.54 * H, 0.22 * H, cores.camisa, { r: 0.06 * H, sw: SD });
    case "jaqueta":
      return `<path d="M${n(x0 + 0.04 * H)} ${n(t + 0.05 * H)}V${n(j.hipY - 0.05 * H)}" fill="none" ${st(SD)}/>` +
        caixa(x0 - 0.28 * H, t - 0.16 * H, 0.56 * H, 0.24 * H, cores.camisa, { r: 0.08 * H, sw: SD });
    default:
      return "";
  }
}

function detalhesTronco(j, H, cores) {
  const d = cores.detalhes || [];
  const x0 = j.head.x - 0.03 * H;
  // noite: sobre roupa clara (dólmã), o detalhe interno vai no escuro (TRACO_SOBRE_CLARO)
  const dc = cores.detalheCor || C;
  let s = "";
  if (d.includes("dolma")) {
    // dólmã trespassada: 2 colunas de 3 botões
    for (let i = 0; i < 3; i++) {
      for (const dx of [-0.2, 0.26]) s += `<circle cx="${n(x0 + dx * H)}" cy="${n(j.shY + (0.55 + i * 0.42) * H)}" r="${n(Math.max(1.3, 0.085 * H))}" fill="${dc}"/>`;
    }
  }
  if (d.includes("gravata")) {
    const y = j.shY + 0.3 * H;
    const w = 0.26 * H;
    const h = 0.16 * H;
    s += `<path d="M${n(x0)} ${n(y)}L${n(x0 - w)} ${n(y - h)}V${n(y + h)}Z M${n(x0)} ${n(y)}L${n(x0 + w)} ${n(y - h)}V${n(y + h)}Z" fill="${C}" ${st(1)}/>`;
  }
  return s;
}

/**
 * Calça em duas pernas (revisão 09/10): o trapézio único lia como um bloco.
 * As pernas dividem a cintura, separam na virilha e abrem um "passo" (fração
 * de H entre os tornozelos): a de trás recua, a da frente avança, e entre
 * elas aparece o fundo — a silhueta ganha a postura em S da referência.
 */
function calca(j, H, cor, sapato, passo = 0.62) {
  const t = j.hipY - 0.1 * H;
  const c = j.hipY + 0.62 * H; // virilha
  const b = j.ankleY;
  const k = FIGURE.torsoWidth ?? 1;
  const wt = 0.57 * k * H;
  const lw = 0.4 * H; // largura da perna no tornozelo (era 0,34: pernas de palito)
  const bx = -0.17 * H - 0.5 * passo * H; // tornozelo de trás
  const fx = 0.21 * H + 0.5 * passo * H; // tornozelo da frente
  const cx0 = 0.02 * H;
  const tras = `M${n(-wt)} ${n(t)}L${n(cx0)} ${n(t)}L${n(cx0)} ${n(c)}L${n(bx + lw / 2)} ${n(b)}L${n(bx - lw / 2)} ${n(b)}Z`;
  const frente = `M${n(cx0)} ${n(t)}L${n(wt)} ${n(t)}L${n(fx + lw / 2)} ${n(b)}L${n(fx - lw / 2)} ${n(b)}L${n(cx0)} ${n(c)}Z`;
  let s = pes(bx - 0.3 * H, 0.78 * H, b, H, sapato);
  s += `<path d="${tras}" fill="${cor}" ${st()}/>`;
  s += pes(fx - 0.24 * H, 0.82 * H, b, H, sapato);
  s += `<path d="${frente}" fill="${cor}" ${st()}/>`;
  return s;
}

function pes(x0, w, top, H, cor) {
  const h = FIGURE.foot.h * H + 0.02 * H;
  return caixa(x0, top - 0.02 * H, w, h, cor, { r: h / 2, sw: cor === C ? 0 : SW });
}

function pernasSentado(j, H, cor, sapato, pesY = null) {
  const yT = j.seatY - 0.34 * H; // eixo da coxa
  const joelho = { x: 1.82 * H, y: yT };
  // pesY: altura do apoio dos pés (cadeira de rodas: no estribo, acima do chão)
  const ankle = pesY == null ? j.ankleY : pesY - FIGURE.foot.h * H;
  const tornoz = { x: pesY == null ? 1.72 * H : 1.95 * H, y: ankle - 0.18 * H };
  j = pesY == null ? j : { ...j, ankleY: ankle };
  const w = 0.66 * H;
  const d = `M${n(-0.2 * H)} ${n(yT)}L${n(joelho.x - 0.2 * H)} ${n(yT)}Q${n(joelho.x)} ${n(yT)} ${n(joelho.x)} ${n(yT + 0.25 * H)}L${n(tornoz.x)} ${n(tornoz.y)}`;
  let s = tubo(d, w, cor, { cap: "butt" });
  s += pes(tornoz.x - 0.32 * H, 0.96 * H, j.ankleY, H, sapato);
  return s;
}

function avental(j, H, cor, tipo, comPano) {
  let s = "";
  if (tipo === "longo" || tipo === "cintura") {
    const top = j.hipY - (tipo === "longo" ? 0.55 : 0.45) * H;
    const bot = j.hipY + (tipo === "longo" ? 2.45 : 1.85) * H;
    if (j.sentado) {
      // sentado: o avental cai sobre a coxa (vista de lado)
      s += `<path d="M${n(-0.5 * H)} ${n(top)}H${n(0.66 * H)}L${n(1.5 * H)} ${n(j.seatY - 0.66 * H)}V${n(j.seatY)}H${n(-0.1 * H)}Z" fill="${cor}" ${st()}/>`;
    } else {
      // avental de bistrô: abre um pouco embaixo (a silhueta mostra a barra sobre a canela)
      s += `<path d="M${n(-0.56 * H)} ${n(top)}H${n(0.66 * H)}L${n(0.82 * H)} ${n(bot)}H${n(-0.7 * H)}Z" fill="${cor}" ${st()}/>`;
    }
    if (comPano && !j.sentado) {
      // pano branco preso na cintura, do lado de trás (longe da mesa), com 2 listras
      const px = -0.66 * H;
      const pw = 0.46 * H;
      const pt = top - 0.12 * H;
      const ph = 1.25 * H;
      s += `<path d="M${n(px)} ${n(pt)}H${n(px + pw)}L${n(px + pw + 0.04 * H)} ${n(pt + ph)}H${n(px + 0.02 * H)}Z" fill="${D.marfim}" ${st()}/>`;
      for (const k of [0.62, 0.78]) s += `<rect x="${n(px + 0.03 * H)}" y="${n(pt + ph * k)}" width="${n(pw - 0.02 * H)}" height="${n(0.1 * H)}" fill="${D.terracota200}"/>`;
      s += `<path d="M${n(px - 0.06 * H)} ${n(pt + 0.02 * H)}H${n(px + pw + 0.08 * H)}" fill="none" ${st()}/>`;
    }
  }
  return s;
}

/* ------------------------------------------------------------------ cabeça */

function cabeca(j, H, cores) {
  const { x: hx, y: hy, r } = j.head;
  const est = cores.cabeloEstilo || "curto";
  const cab = cores.cabelo;
  const pt = (ang, rr = r) => ({ x: hx + rr * Math.cos(rad(ang)), y: hy + rr * Math.sin(rad(ang)) });
  let atras = "";
  let frente = "";
  // pescoço
  const pesc = caixa(hx - 0.2 * H, hy + 0.2 * H, 0.36 * H, j.shY - hy - 0.08 * H, cores.pele, { sw: SW });
  if (est === "coque") {
    const c = pt(-150, r * 1.02);
    atras += `<circle cx="${n(c.x)}" cy="${n(c.y)}" r="${n(0.27 * H)}" fill="${cab}" ${st()}/>`;
  }
  if (est === "rabo") {
    const a = pt(-172, r * 0.92);
    atras += `<path d="M${n(a.x + 0.06 * H)} ${n(a.y - 0.18 * H)}C${n(a.x - 0.5 * H)} ${n(a.y - 0.05 * H)} ${n(a.x - 0.5 * H)} ${n(a.y + 0.75 * H)} ${n(a.x - 0.18 * H)} ${n(a.y + 1.05 * H)}C${n(a.x - 0.12 * H)} ${n(a.y + 0.6 * H)} ${n(a.x + 0.1 * H)} ${n(a.y + 0.3 * H)} ${n(a.x + 0.2 * H)} ${n(a.y + 0.1 * H)}Z" fill="${cab}" ${st()}/>`;
  }
  if (est === "cachos") {
    // black power em festão: bolhas num anel atrás e acima da cabeça (contorno só por fora)
    const cxh = hx - 0.22 * r;
    const cyh = hy - 0.28 * r;
    const bolhas = [];
    for (let i = 0; i < 9; i++) {
      const a = -215 + i * 30;
      bolhas.push({ x: cxh + 1.02 * r * Math.cos(rad(a)), y: cyh + 1.02 * r * Math.sin(rad(a)), rr: 0.5 * r });
    }
    bolhas.push({ x: cxh, y: cyh, rr: 1.05 * r });
    atras += bolhas.map((b) => `<circle cx="${n(b.x)}" cy="${n(b.y)}" r="${n(b.rr + SW / 2)}" fill="${C}"/>`).join("");
    atras += bolhas.map((b) => `<circle cx="${n(b.x)}" cy="${n(b.y)}" r="${n(b.rr - SW / 2)}" fill="${cab}"/>`).join("");
  }
  if (est === "longo") {
    // cabelo comprido caindo atrás dos ombros (silhueta separada da cabeça)
    const top = pt(-120, r * 1.06);
    const nape = pt(150, r * 0.9);
    const yb = j.shY + 0.95 * H;
    atras += `<path d="M${n(top.x)} ${n(top.y)}C${n(hx - 1.5 * r)} ${n(hy - 0.6 * r)} ${n(hx - 1.55 * r)} ${n(yb - 0.6 * H)} ${n(hx - 1.2 * r)} ${n(yb)}L${n(nape.x + 0.2 * r)} ${n(yb - 0.05 * H)}C${n(nape.x + 0.1 * r)} ${n(yb - 0.5 * H)} ${n(nape.x)} ${n(nape.y + 0.3 * r)} ${n(nape.x)} ${n(nape.y)}Z" fill="${cab}" ${st()}/>`;
  }
  if (est === "lenco") {
    // lenço amarrado: nó e duas pontas atrás da nuca
    const k = pt(-175, r * 1.02);
    atras += `<path d="M${n(k.x)} ${n(k.y)}l${n(-0.55 * r)} ${n(0.75 * r)}l${n(0.42 * r)} ${n(0.12 * r)}Z M${n(k.x)} ${n(k.y)}l${n(-0.78 * r)} ${n(0.32 * r)}l${n(0.2 * r)} ${n(0.38 * r)}Z" fill="${cab}" ${st(SD)}/>`;
    atras += `<circle cx="${n(k.x - 0.05 * r)}" cy="${n(k.y)}" r="${n(0.3 * r)}" fill="${cab}" ${st(SD)}/>`;
  }
  const rosto = `<circle cx="${n(hx)}" cy="${n(hy)}" r="${n(r)}" fill="${cores.pele}" ${st()}/>`;
  // capa de cabelo: cobre o alto e a nuca; o rosto (lado +x) fica liso
  const R = r * 1.07;
  const F = pt(-38, R);
  const B = pt(128, R * 0.98);
  const capa = `<path d="M${n(F.x)} ${n(F.y)}A${n(R)} ${n(R)} 0 0 0 ${n(B.x)} ${n(B.y)}C${n(hx - 0.3 * r)} ${n(hy + 0.5 * r)} ${n(hx - 0.42 * r)} ${n(hy - 0.05 * r)} ${n(hx - 0.12 * r)} ${n(hy - 0.4 * r)}C${n(hx + 0.12 * r)} ${n(hy - 0.62 * r)} ${n(hx + 0.5 * r)} ${n(hy - 0.62 * r)} ${n(F.x)} ${n(F.y)}Z" fill="${cab}" ${st()}/>`;
  if (cores.chapeu === "touca") {
    // touca de cozinha em cúpula, com faixa
    const nuca = `<path d="M${n(pt(196, R).x)} ${n(pt(196, R).y)}A${n(R)} ${n(R)} 0 0 0 ${n(pt(118, R).x)} ${n(pt(118, R).y)}C${n(hx - 0.42 * r)} ${n(hy + 0.42 * r)} ${n(hx - 0.62 * r)} ${n(hy + 0.05 * r)} ${n(hx - 0.56 * r)} ${n(hy - 0.3 * r)}Z" fill="${cab}" ${st()}/>`;
    const bt = hy - 0.98 * r;
    const bb = hy - 0.36 * r;
    const bl = hx - 1.04 * r;
    const br = hx + 1.04 * r;
    const cup = `<path d="M${n(bl + 0.06 * r)} ${n(bt)}C${n(bl - 0.55 * r)} ${n(bt - 0.6 * r)} ${n(bl - 0.05 * r)} ${n(bt - 1.55 * r)} ${n(hx - 0.25 * r)} ${n(bt - 1.25 * r)}C${n(hx)} ${n(bt - 1.7 * r)} ${n(hx + 0.75 * r)} ${n(bt - 1.6 * r)} ${n(hx + 0.7 * r)} ${n(bt - 1.12 * r)}C${n(br + 0.5 * r)} ${n(bt - 1.2 * r)} ${n(br + 0.45 * r)} ${n(bt - 0.35 * r)} ${n(br - 0.06 * r)} ${n(bt)}Z" fill="${cores.toucaCor || D.marfim}" ${st()}/>`;
    const dobra = `<path d="M${n(hx - 0.28 * r)} ${n(bt - 0.15 * r)}q${n(-0.02 * r)} ${n(-0.5 * r)} ${n(0.02 * r)} ${n(-0.75 * r)} M${n(hx + 0.42 * r)} ${n(bt - 0.15 * r)}q${n(0.05 * r)} ${n(-0.4 * r)} ${n(0.08 * r)} ${n(-0.62 * r)}" fill="none" ${st(SD)}/>`;
    const faixa = `<path d="M${n(bl)} ${n(bt)}H${n(br)}V${n(bb)}Q${n(hx)} ${n(bb + 0.1 * r)} ${n(bl)} ${n(bb)}Z" fill="${cores.toucaCor || D.marfim}" ${st()}/>`;
    frente = nuca + cup + dobra + faixa;
  } else if (cores.chapeu === "capacete") {
    const Rc = r * 1.3;
    const cx = hx - 0.06 * r;
    const cy = hy - 0.08 * r;
    const casco = `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(Rc)}" fill="${P.mostarda}" ${st()}/>`;
    const visor = `<path d="M${n(cx + 0.15 * r)} ${n(cy - 0.32 * r)}H${n(cx + Rc + 0.08 * r)}Q${n(cx + Rc + 0.2 * r)} ${n(cy + 0.05 * r)} ${n(cx + Rc - 0.05 * r)} ${n(cy + 0.4 * r)}H${n(cx + 0.15 * r)}Z" fill="${P.papel}" ${st()}/>`;
    const friso = `<path d="M${n(cx - Rc * 0.92)} ${n(cy + 0.42 * r)}Q${n(cx)} ${n(cy + 0.62 * r)} ${n(cx + 0.15 * r)} ${n(cy + 0.4 * r)}" fill="none" ${st(SD)}/>`;
    frente = casco + visor + friso;
  } else if (cores.chapeu === "bone") {
    // boné: cúpula sobre a capa de cabelo e aba para a frente
    const Rb = r * 1.08;
    const dome = `<path d="M${n(hx - Rb)} ${n(hy - 0.12 * r)}A${n(Rb)} ${n(Rb)} 0 0 1 ${n(hx + Rb)} ${n(hy - 0.12 * r)}Z" fill="${cores.boneCor || P.terracota}" ${st()}/>`;
    const aba = `<path d="M${n(hx + 0.55 * r)} ${n(hy - 0.12 * r)}H${n(hx + 1.75 * r)}Q${n(hx + 1.78 * r)} ${n(hy + 0.12 * r)} ${n(hx + 1.5 * r)} ${n(hy + 0.12 * r)}H${n(hx + 0.55 * r)}Z" fill="${cores.boneCor || P.terracota}" ${st(SD)}/>`;
    const nuca = `<path d="M${n(hx - Rb)} ${n(hy - 0.12 * r)}C${n(hx - Rb)} ${n(hy + 0.5 * r)} ${n(hx - 0.6 * r)} ${n(hy + 0.75 * r)} ${n(hx - 0.25 * r)} ${n(hy + 0.62 * r)}L${n(hx - 0.2 * r)} ${n(hy - 0.12 * r)}Z" fill="${cab}" ${st()}/>`;
    frente = nuca + dome + aba;
  } else if (est === "lenco") {
    // lenço: cobre o alto e a nuca como uma capa maior, com a dobra na testa
    const R2 = r * 1.12;
    const F2 = pt(-28, R2);
    const B2 = pt(140, R2 * 0.98);
    frente = `<path d="M${n(F2.x)} ${n(F2.y)}A${n(R2)} ${n(R2)} 0 0 0 ${n(B2.x)} ${n(B2.y)}C${n(hx - 0.2 * r)} ${n(hy + 0.55 * r)} ${n(hx - 0.35 * r)} ${n(hy - 0.1 * r)} ${n(hx)} ${n(hy - 0.32 * r)}C${n(hx + 0.3 * r)} ${n(hy - 0.48 * r)} ${n(hx + 0.6 * r)} ${n(hy - 0.5 * r)} ${n(F2.x)} ${n(F2.y)}Z" fill="${cab}" ${st()}/>`;
  } else if (est === "careca") {
    frente = "";
  } else {
    frente = capa;
  }
  return { pesc, atras, rosto, frente };
}

/* ------------------------------------------------------------------ objetos */

/** Objetos prontos para segura.frente/tras. mao = { x, y, ang, H } (local). */
export const OBJETOS = Object.freeze({
  /** bandeja na palma (horizontal): copo mostarda200 + prato terracota200 */
  bandeja: (itens = true) => (m) => {
    const H = m.H;
    const w = 1.95 * H;
    const cx = m.x + 0.05 * H;
    const y = m.y - 0.3 * H; // topo da luva
    return bandejaSvg(cx, y, H, w, itens);
  },
  /**
   * tablet do gerente. Revisão 09/10: o mini gráfico de 3 barras sumia a 0,66;
   * agora é um ícone só — tela clara com um ponto terracota (o pedido).
   */
  tablet: (m) => {
    const H = m.H;
    const w = 1.3 * H;
    const h = 0.95 * H;
    const x = m.x - 0.1 * H;
    const y = m.y - h + 0.15 * H;
    let s = caixa(x, y, w, h, P.papel, { r: 0.14 * H });
    s += caixa(x + 0.12 * H, y + 0.12 * H, w - 0.24 * H, h - 0.24 * H, D.salvia200, { sw: 0, r: 0.05 * H });
    s += `<circle cx="${n(x + w / 2)}" cy="${n(y + h / 2)}" r="${n(0.2 * H)}" fill="${P.terracota}"/>`;
    return s;
  },
  /** celular na mão: tela salvia200 */
  celular: (m) => {
    const H = m.H;
    const w = 0.5 * H;
    const h = 0.9 * H;
    const x = m.x - w / 2 + 0.1 * H;
    const y = m.y - h + 0.1 * H;
    return caixa(x, y, w, h, P.papel, { r: 0.1 * H }) + caixa(x + 0.07 * H, y + 0.09 * H, w - 0.14 * H, h - 0.2 * H, D.salvia200, { sw: 0, r: 0.03 * H });
  },
  /** frigideira pelo cabo (inclina com "incl" graus; "pulo" 0–1 joga a comida) */
  frigideira: (incl = 0, pulo = 0) => (m) => {
    const H = m.H;
    const hx = m.x + 0.05 * H;
    const hy = m.y - 0.02 * H;
    const cabo = 0.95 * H;
    const pw = 1.15 * H;
    const ph = 0.38 * H;
    let s = `<g transform="rotate(${n(-incl)} ${n(hx)} ${n(hy)})">`;
    s += `<path d="M${n(hx - 0.2 * H)} ${n(hy)}H${n(hx + cabo)}" stroke="${C}" stroke-width="${n(0.2 * H)}" stroke-linecap="round"/>`;
    // panela rasa vista de lado: borda reta no alto, fundo mais estreito
    const x0 = hx + cabo - 0.05 * H;
    s += `<path d="M${n(x0)} ${n(hy - 0.08 * H)}H${n(x0 + pw)}L${n(x0 + pw - 0.14 * H)} ${n(hy + ph - 0.08 * H)}H${n(x0 + 0.14 * H)}Z" fill="${P.papel}" ${st()}/>`;
    // comida: 3 pedaços que pulam
    const up = Math.sin(Math.PI * Math.min(1, Math.max(0, pulo))) * 0.55 * H;
    const bits = [
      [0.3, D.terracota200, 0.16, 1],
      [0.62, P.salvia, 0.13, 1.25],
      [0.86, P.mostarda, 0.12, 0.85],
    ];
    for (const [fx, cor, rr, k] of bits) {
      s += `<circle cx="${n(x0 + fx * pw)}" cy="${n(hy - 0.14 * H - up * k)}" r="${n(rr * H)}" fill="${cor}" ${st(SD)}/>`;
    }
    s += "</g>";
    return s;
  },
});

function bandejaSvg(cx, y, H, w, itens) {
  const th = 0.2 * H;
  let s = "";
  if (itens) {
    // copo (mostarda200, suco) e prato fundo terracota200 com cúpula
    const gx = cx - w * 0.27;
    const gw = 0.42 * H;
    const gh = 0.74 * H;
    s += `<path d="M${n(gx - gw / 2)} ${n(y - th - gh)}H${n(gx + gw / 2)}L${n(gx + gw / 2 - 0.06 * H)} ${n(y - th)}H${n(gx - gw / 2 + 0.06 * H)}Z" fill="${D.mostarda200}" ${st()}/>`;
    s += `<path d="M${n(gx + 0.04 * H)} ${n(y - th - gh + 0.04 * H)}L${n(gx + 0.24 * H)} ${n(y - th - gh - 0.32 * H)}" fill="none" ${st(SD)}/>`;
    const px = cx + w * 0.16;
    const pr = 0.4 * H;
    s += `<path d="M${n(px - pr)} ${n(y - th - 0.16 * H)}A${n(pr)} ${n(pr * 0.95)} 0 0 1 ${n(px + pr)} ${n(y - th - 0.16 * H)}Z" fill="${D.terracota200}" ${st()}/>`;
    s += `<circle cx="${n(px)}" cy="${n(y - th - 0.16 * H - pr * 0.95 - 0.08 * H)}" r="${n(0.08 * H)}" fill="${C}"/>`;
    s += caixa(px - 0.62 * H, y - th - 0.18 * H, 1.24 * H, 0.18 * H, D.marfim, { r: 0.08 * H, sw: SD });
  }
  s += caixa(cx - w / 2, y - th, w, th, D.marfim, { r: th / 2 });
  return s;
}
export { bandejaSvg };

/* ------------------------------------------------------------------ cadeira */

/** Cadeira de perfil casada com a pose "sentado" (encosto atrás, do lado -x). */
export function cadeira({ x, base, H, lado = 1, cor = P.terracota900, id, estado }) {
  const j = juntas(H, base, "sentado");
  const sy = j.seatY;
  const t = 0.2 * H;
  let s = "";
  s += `<path d="M${n(-0.62 * H)} ${n(sy + t)}V${n(base)} M${n(0.88 * H)} ${n(sy + t)}V${n(base)}" fill="none" stroke="${C}" stroke-width="${n(0.16 * H + 2 * SW)}" stroke-linecap="round"/>`;
  s += `<path d="M${n(-0.62 * H)} ${n(sy + t)}V${n(base)} M${n(0.88 * H)} ${n(sy + t)}V${n(base)}" fill="none" stroke="${cor}" stroke-width="${n(0.16 * H)}" stroke-linecap="round"/>`;
  s += caixa(-0.82 * H, sy - 1.85 * H, 0.26 * H, 2.0 * H, cor, { r: 0.1 * H });
  s += caixa(-0.82 * H, sy, 1.86 * H, t, cor, { r: t / 2 });
  return `<g${idAttr(estado, id)} transform="translate(${n(x)} 0) scale(${lado} 1)">${s}</g>`;
}

/* ---------------------------------------------------------- cadeira de rodas */

/**
 * Cadeira de rodas de perfil (olhando para +x), casada com a pose "sentado"
 * com pesY = estribo. Devolve { atras, frente }: a pessoa vai entre os dois
 * (a roda grande fica NA FRENTE do quadril, vazada, como na referência).
 */
export function cadeiraRodas({ x = 0, base = 0, H = FIGURE.H.figurante, lado = 1, estofado = P.salvia800 } = {}) {
  const j = juntas(H, base, "sentado");
  const sy = j.seatY;
  const R = 1.18 * H;
  const wc = { x: -0.18 * H, y: base - R };
  const tube = (d, w = 0.17 * H) => `<path d="${d}" fill="none" stroke="${C}" stroke-width="${n(w)}" stroke-linecap="round" stroke-linejoin="round"/>`;
  let atras = "";
  // encosto, punho de empurrar, assento e estribo (carvão), estofado na cor
  atras += tube(`M${n(-0.78 * H)} ${n(sy + 0.1 * H)}L${n(-0.9 * H)} ${n(sy - 1.95 * H)}L${n(-1.22 * H)} ${n(sy - 1.92 * H)}`);
  atras += caixa(-0.86 * H, sy - 1.7 * H, 0.32 * H, 1.55 * H, estofado, { r: 0.1 * H });
  atras += tube(`M${n(-0.8 * H)} ${n(sy + 0.12 * H)}H${n(1.02 * H)}L${n(1.62 * H)} ${n(base - 0.62 * H)}`);
  atras += tube(`M${n(1.1 * H)} ${n(sy + 0.25 * H)}L${n(1.72 * H)} ${n(base - 0.52 * H)}H${n(2.32 * H)}`, 0.14 * H);
  atras += caixa(-0.62 * H, sy - 0.02 * H, 1.6 * H, 0.2 * H, estofado, { r: 0.1 * H, sw: SD });
  // rodinha da frente
  atras += `<circle cx="${n(1.62 * H)}" cy="${n(base - 0.3 * H)}" r="${n(0.3 * H)}" fill="${C}"/>`;
  atras += `<circle cx="${n(1.62 * H)}" cy="${n(base - 0.3 * H)}" r="${n(0.1 * H)}" fill="${P.marfim}"/>`;
  // roda grande: pneu, aro de empurrar, 3 raios e cubo (vazada)
  let frente = `<circle cx="${n(wc.x)}" cy="${n(wc.y)}" r="${n(R - 0.1 * H)}" fill="none" stroke="${C}" stroke-width="${n(0.22 * H)}"/>`;
  frente += `<circle cx="${n(wc.x)}" cy="${n(wc.y)}" r="${n(R - 0.36 * H)}" fill="none" stroke="${C}" stroke-width="${n(SD)}"/>`;
  for (const a of [20, 140, 260]) {
    const t = rad(a);
    frente += `<path d="M${n(wc.x)} ${n(wc.y)}L${n(wc.x + (R - 0.36 * H) * Math.cos(t))} ${n(wc.y + (R - 0.36 * H) * Math.sin(t))}" stroke="${C}" stroke-width="1.2"/>`;
  }
  frente += `<circle cx="${n(wc.x)}" cy="${n(wc.y)}" r="${n(0.16 * H)}" fill="${P.marfim}" ${st(SD)}/>`;
  const wrap = (s) => `<g transform="translate(${n(x)} 0) scale(${lado} 1)">${s}</g>`;
  return { atras: wrap(atras), frente: wrap(frente) };
}

/* ------------------------------------------------------------------ pessoa */

/**
 * Opções da revisão 09/10:
 *   pose.inclina  graus: o tronco (com braços e cabeça) gira sobre o quadril — a postura em S
 *   pose.passo    fração de H entre os tornozelos (padrão 0,3; 0 = pés juntos)
 *   pose.pesY     sentado: altura do apoio dos pés (estribo da cadeira de rodas)
 *   maoSobreObjeto  a luva da frente é desenhada POR CIMA do objeto (segura de verdade)
 */
export function pessoa({ x = 0, base = 0, H = FIGURE.H.cena, cores = {}, pose = "emPe", lado = 1, id, estado, segura = {}, maoSobreObjeto = false } = {}) {
  const p = typeof pose === "string" ? { tipo: pose } : { tipo: "emPe", ...pose };
  const co = { pele: P.terracota900, cabelo: P.papel, camisa: P.salvia, calca: P.papel, sapato: P.papel, manga: "longa", ...cores };
  const j = juntas(H, base, p.tipo);
  const lean = p.inclina || 0;
  const unLean = (q) => {
    // alvo de IK em coordenadas do corpo inclinado: gira de volta sobre o quadril
    if (!lean) return q;
    const a = rad(-lean);
    const dx = q.x;
    const dy = q.y - j.hipY;
    return { x: dx * Math.cos(a) - dy * Math.sin(a), y: j.hipY + dx * Math.sin(a) + dy * Math.cos(a) };
  };
  const toLocal = (q) => unLean({ x: (q.x - x) * lado, y: q.y });

  // ----- braço da frente
  let aF = { ...POSES.solto };
  if (p.tipo === "sentado") aF = { ...POSES.mesa };
  if (p.frente) aF = p.frente.alvo ? ik(j.ombroF, toLocal(p.frente.alvo), j.L1, j.L2, p.frente.dobra ?? 1) : { ...aF, ...p.frente };
  if (p.seguraJuntoAoPeito) aF = mixAng(aF, POSES.peito, p.seguraJuntoAoPeito === true ? 1 : p.seguraJuntoAoPeito);
  if (p.bracoErguido != null) aF = mixAng(aF, POSES.erguido, p.bracoErguido);
  if (p.ergueObjeto != null) aF = mixAng(p.seguraJuntoAoPeito ? POSES.peito : aF, POSES.ergueAlto, p.ergueObjeto);
  if (p.aponta != null) aF = mixAng(aF, POSES.aponta, p.aponta);
  // mistura genérica com uma segunda pose: { para: {a1,a2} | {alvo}, t }
  if (p.frenteMix && p.frenteMix.t) {
    const q = p.frenteMix.para;
    const B = q.alvo ? ik(j.ombroF, toLocal(q.alvo), j.L1, j.L2, q.dobra ?? 1) : q;
    aF = mixAng(aF, B, p.frenteMix.t);
  }
  let bandejaPousada = null;
  if (p.bandeja != null) {
    // erguida: cotovelo à frente, antebraço em pé, bandeja logo acima e à frente da cabeça
    const alta = ik(j.ombroF, { x: j.ombroF.x + 1.1 * H, y: j.ombroF.y - 1.55 * H }, j.L1, j.L2, 1);
    let baixa = { a1: 40, a2: 18 };
    if (p.alvoPousada) {
      // alvo = centro da base da bandeja pousada → pulso logo abaixo/atrás
      const a = toLocal(p.alvoPousada);
      bandejaPousada = a;
      baixa = ik(j.ombroF, { x: a.x - 0.05 * H, y: a.y + 0.3 * H }, j.L1, j.L2, 1);
    }
    aF = mixAng(alta, baixa, p.bandeja);
  }
  // ----- braço de trás
  let aT = { ...POSES.soltoTras };
  if (p.tipo === "sentado") aT = { a1: 12, a2: 56 };
  if (p.tras) aT = p.tras.alvo ? ik(j.ombroT, toLocal(p.tras.alvo), j.L1, j.L2, p.tras.dobra ?? 1) : { ...aT, ...p.tras };

  const bF = bracoPontos(j.ombroF, aF, j);
  const bT = bracoPontos(j.ombroT, aT, j);
  const mF = { x: bF.p.x, y: bF.p.y, ang: bF.aMao, H };
  const mT = { x: bT.p.x, y: bT.p.y, ang: bT.aMao, H };

  const cab = cabeca(j, H, co);
  const incl = p.inclinaCabeca || 0;
  const cabG = (body) => (incl ? `<g transform="rotate(${n(incl)} ${n(j.head.x)} ${n(j.shY)})">${body}</g>` : body);

  // o tronco inclinado leva junto braços e cabeça (as pernas ficam no chão)
  const leanG = (body) => (lean ? `<g transform="rotate(${n(lean)} 0 ${n(j.hipY)})">${body}</g>` : body);
  let s = "";
  // 1. braço de trás (atrás de tudo)
  s += leanG(braco(bT, H, co) + mao(bT, H, co.pele) + (segura.tras ? segura.tras(mT) : ""));
  // 2. pernas
  if (p.tipo === "sentado") s += pernasSentado(j, H, co.calca, co.sapato, p.pesY ?? null);
  else s += calca(j, H, co.calca, co.sapato, p.passo ?? 0.62);
  // 3. pescoço, tronco e detalhes
  let up = cabG(cab.pesc);
  up += tronco(j, H, co.camisa) + golaDetalhe(j, H, co) + detalhesTronco(j, H, co);
  if (co.avental) up += avental(j, H, co.avental, co.aventalTipo || "cintura", (co.detalhes || []).includes("pano"));
  // 4. cabeça
  up += cabG(cab.atras + cab.rosto + cab.frente);
  // 5. braço da frente + objeto
  if (bandejaPousada && p.bandeja >= 0.999) {
    up += braco(bF, H, co) + mao(bF, H, co.pele);
    up += bandejaSvg(bandejaPousada.x, bandejaPousada.y, H, 1.95 * H, true);
  } else if (maoSobreObjeto) {
    up += braco(bF, H, co) + (segura.frente ? segura.frente(mF) : "") + mao(bF, H, co.pele);
  } else {
    up += braco(bF, H, co) + mao(bF, H, co.pele, !!p.maoAberta) + (segura.frente ? segura.frente(mF) : "");
  }
  s += leanG(up);
  return `<g${idAttr(estado, id)} transform="translate(${n(x)} 0) scale(${lado} 1)">${s}</g>`;
}

/** Assinatura do marcador de prancha-final.mjs (o Lote B pode trocar 1:1). */
export function person(x, base, H, { skin, hair, top, bottom, apron, hat, armUp } = {}) {
  return pessoa({
    x,
    base,
    H,
    cores: { pele: skin, cabelo: hair, camisa: top, calca: bottom, avental: apron, aventalTipo: apron ? "cintura" : undefined, chapeu: hat ? "touca" : undefined, gola: hat ? "dolma" : "camiseta", manga: "longa" },
    pose: armUp ? { tipo: "emPe", bracoErguido: 1 } : "emPe",
  });
}
