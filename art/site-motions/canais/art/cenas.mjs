/**
 * As CENAS das janelas do filme dos canais. Cada função devolve as camadas da janela
 * ({ chao, objetos, suspensos, pessoas }) em coordenadas LOCAIS, para o windowSvg do motor.
 * Gramática do login: elevação frontal com chão, bonequinhos de 8 cabeças sem rosto
 * (art/pessoa.mjs do kit), traço carvão 2,25 / 1,5, cores só da paleta, nada de texto.
 *
 *   salao(e)     278 × 192  garçom SÓ com a maquininha (regra do dono, Smart a ~1,5 cabeça), cliente sentado, mesa com QR
 *   site(e)      216 × 144  busto da cliente atrás da mesinha, celular aberto na loja própria
 *   delivery(e)  254 × 168  o lado do cliente: em casa, no sofá, pedindo pelo app (faixa mostarda) — sem tablet no restaurante
 *   balcaoCena(e) 216 × 120 balcão: a cliente em pé pede, a operadora registra no terminal, o tíquete do pedido sai
 *   kds(e)       458 × 312  o monitor da cozinha no suporte de teto e a bancada (as comandas são camadas à parte)
 *   cozinha(e)   300 × 216  o passe: cozinheiro no centro, sino na frente dele (ele bate), pratos, prateleira
 *   chapa(e)     268 × 180  o fogão: segunda cozinheira com a frigideira, chama e vapor
 *
 * Rodada da crítica (E5, D1, D4, D6): delivery virou o lado do cliente; atuação inteira no canal D
 * (2ª crítica: o canal D virou Balcão, como no site; nada de cobrança); maquininha 1,0 × 1,5 cabeça; cozinheiro no centro com o sino no passe; a faixa
 * de pedra morta do passe foi cortada; janela nova da chapa; faixa de chão no Site e no KDS.
 */
import { PALETTE as P, STROKE, INK_ALPHA } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { pessoa, cadeira, ELENCO, OBJETOS, juntas } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/art/pessoa.mjs";
import { C, SW, SD, n, st, caixa, circulo, barras, lerp, clamp01, mix } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/art/util.mjs";

const JAN = `stroke="${C}" stroke-opacity="${INK_ALPHA.janela}" stroke-width="${STROKE.janela}"`;
const linhaChao = (y, w) => `<path d="M-2 ${n(y)}H${n(w + 2)}" fill="none" ${JAN}/>`;
const arco = (cx, cy, r, a0, a1) => {
  const p = (a) => [cx + r * Math.cos((a * Math.PI) / 180), cy + r * Math.sin((a * Math.PI) / 180)];
  const [x0, y0] = p(a0);
  const [x1, y1] = p(a1);
  return `M${n(x0)} ${n(y0)}A${n(r)} ${n(r)} 0 0 1 ${n(x1)} ${n(y1)}`;
};
/** 3 arcos que abrem em cascata (aviso, toque, voz). k 0..1; dir em graus (centro do leque). */
function arcos(cx, cy, k, dir = -45, abre = 34, raios = [7, 12, 17]) {
  if (k <= 0.001 || k >= 0.999) return "";
  return raios
    .map((r, i) => {
      const a = clamp01(k * 1.6 - i * 0.3);
      if (a <= 0.01) return "";
      const op = Math.min(1, 2.4 * (1 - k));
      return `<path d="${arco(cx, cy, r, dir - abre * a, dir + abre * a)}" fill="none" ${st(SD)}${op < 1 ? ` opacity="${n(op)}"` : ""}/>`;
    })
    .join("");
}
/** Check branco (botão aprovado). */
const check = (cx, cy, k = 1) => `<path d="M${n(cx - 4 * k)} ${n(cy)}L${n(cx - 1.2 * k)} ${n(cy + 2.8 * k)}L${n(cx + 4.4 * k)} ${n(cy - 2.6 * k)}" fill="none" stroke="${P.branco}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`;
/** Anéis de toque saindo de um ponto (toque 0..1). */
function toqueAneis(cx, cy, toque, alcance = 20) {
  if (toque <= 0.02 || toque >= 0.98) return "";
  let s = "";
  for (const [lag, w] of [[0, 2], [0.22, 1.5]]) {
    const u = clamp01((toque - lag) / (1 - lag));
    if (u <= 0.01 || u >= 0.99) continue;
    const r = 4 + alcance * (1 - (1 - u) * (1 - u));
    s += `<circle cx="${n(cx)}" cy="${n(cy)}" r="${n(r)}" fill="none" stroke="${C}" stroke-opacity="${n(0.75 * (1 - u))}" stroke-width="${w}"/>`;
  }
  return s;
}

/* ======================================================================== */
/* A · Salão                                                                 */
/* ======================================================================== */

export const SALAO = Object.freeze({ w: 278, h: 192, piso: 160 });

/**
 * A maquininha (Smart POS) na mão do garçom, de frente para quem olha: ~1,0 × 1,5 cabeça
 * (rodada da crítica: tinha 2,1 cabeças e lia como eletrodoméstico).
 * m = { x, y, H }; tela 0 → 1 (o cartão vivo do pedido sobe); ok 0..1 vira o check sálvia.
 */
const maquininha = (tela, ok) => (m) => {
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

/** Plaquinha da mesa com o QR (padrão abstrato, ilegível). */
function plaquinhaQR(x, base) {
  let s = `<path d="M${x - 9} ${base}L${x - 5} ${base - 22}H${x + 5}L${x + 9} ${base}Z" fill="${P.branco}" ${st(SD)}/>`;
  const cells = [1, 1, 0, 1, 0, 1, 0, 1, 1];
  const q = 2.6;
  cells.forEach((v, i) => {
    if (v) s += `<rect x="${n(x - 4.2 + (i % 3) * (q + 0.3))}" y="${n(base - 17 + Math.floor(i / 3) * (q + 0.3))}" width="${q}" height="${q}" fill="${C}"/>`;
  });
  return s;
}

/** e = { pede, ergue, tela, ok, luz } */
export function salao(e) {
  const { w, piso } = SALAO;
  const chao = `<rect x="-2" y="${piso}" width="${w + 4}" height="${SALAO.h - piso + 2}" fill="${P.terracota200}"/>` + linhaChao(piso, w);
  const mx = 166;
  const topo = 116;
  let mesa = caixa(mx - 2.5, topo + 6, 5, piso - topo - 9, C, { sw: 0 }) + caixa(mx - 13, piso - 4, 26, 5, C, { r: 2.5, sw: 0 });
  mesa += caixa(mx - 38, topo, 76, 8, P.branco, { r: 3 });
  mesa += plaquinhaQR(mx + 18, topo);
  mesa += `<path d="M${mx - 26} ${topo - 15}H${mx - 16}L${mx - 17.5} ${topo}H${mx - 24.5}Z" fill="${P.mostarda200}" ${st(SD)}/>`;
  const cad = cadeira({ x: 234, base: piso, H: 17, lado: -1 });
  const lx = 158;
  let lum = `<path d="M${lx} 0V30" fill="none" ${st(SD)}/>` + caixa(lx - 4, 27, 8, 6, C, { r: 1.5, sw: 0 });
  lum += `<path d="M${lx - 3.5} 56a3.5 3.5 0 0 0 7 0" fill="${P.mostarda200}" ${st(SD)}/>`;
  lum += `<path d="M${lx - 17} 56C${lx - 17} 38 ${lx - 9} 32 ${lx} 32C${lx + 9} 32 ${lx + 17} 38 ${lx + 17} 56Z" fill="${P.mostarda}" ${st()}/>`;
  const suspensos = Math.abs(e.luz || 0) > 1e-3 ? `<g transform="rotate(${n(e.luz)} ${lx} 0)">${lum}</g>` : lum;
  const pede = clamp01(e.pede || 0);
  const cliente = pessoa({
    x: 234,
    base: piso,
    H: 17,
    lado: -1,
    cores: ELENCO.cliente,
    pose: { tipo: "sentado", frente: { alvo: { x: 198, y: topo - 4 } }, frenteMix: { para: { a1: 104, a2: 34 }, t: pede }, inclinaCabeca: lerp(0, -5, pede), maoAberta: pede > 0.5 },
  });
  const ergue = clamp01(e.ergue || 0);
  const alvo = { x: lerp(112, 118, ergue), y: lerp(124, 106, ergue) };
  const garcom = pessoa({
    x: 84,
    base: piso + 16,
    H: 18,
    lado: 1,
    cores: ELENCO.garcom,
    pose: { tipo: "emPe", frente: { alvo }, tras: { a1: -8, a2: 22 }, inclinaCabeca: lerp(4, 12, ergue), passo: 0.5 },
    segura: { frente: maquininha(e.tela || 0, e.ok || 0) },
    maoSobreObjeto: true,
  });
  return { chao, objetos: cad + mesa, suspensos, pessoas: cliente + garcom };
}

/* ======================================================================== */
/* B · Site próprio                                                          */
/* ======================================================================== */

export const SITE = Object.freeze({ w: 216, h: 144, piso: 128 });

/** O celular aberto na loja: cabeçalho, 2 × 2 produtos, botão de pedir. toque 0..1, ok 0..1. */
function celularLoja(x, y, toque, ok) {
  const w = 50;
  const h = 86;
  let s = caixa(x, y, w, h, C, { r: 8 });
  const tx = x + 4;
  const ty = y + 7;
  const tw = w - 8;
  const th = h - 13;
  s += caixa(tx, ty, tw, th, P.branco, { sw: 0, r: 3 });
  s += caixa(x + w / 2 - 6, y + 2.5, 12, 2.6, P.salvia200, { sw: 0, r: 1.3 });
  s += caixa(tx, ty, tw, 10, P.salvia800, { sw: 0, r: 3 }) + caixa(tx, ty + 6, tw, 4, P.salvia800, { sw: 0 });
  s += barras(tx + 4, ty + 5, 1, 14, { cor: P.branco, alfa: 0.9, esp: 2.2 });
  const foods = [P.mostarda, P.terracota200, P.salvia, P.mostarda200];
  for (let i = 0; i < 4; i++) {
    const cx = tx + 3 + (i % 2) * 19;
    const cy = ty + 14 + Math.floor(i / 2) * 22;
    s += caixa(cx, cy, 17, 19, P.marfim, { sw: 1.2, r: 2 });
    s += `<circle cx="${n(cx + 8.5)}" cy="${n(cy + 7.5)}" r="4.6" fill="${foods[i]}" stroke="${C}" stroke-width="1.2"/>`;
    s += `<path d="M${n(cx + 3.5)} ${n(cy + 15.2)}h10" stroke="${C}" stroke-opacity=".3" stroke-width="2" stroke-linecap="round"/>`;
  }
  const by = ty + th - 13;
  const bf = mix(mix(P.terracota500, P.terracota, clamp01(toque)), P.salvia800, clamp01(ok));
  s += caixa(tx + 3, by, tw - 6, 10, bf, { sw: 1.2, r: 5 });
  if (ok > 0.3) s += check(tx + tw / 2, by + 5);
  else s += barras(tx + tw / 2 - 7, by + 5, 1, 14, { cor: P.branco, alfa: 0.95, esp: 2.2 });
  s += toqueAneis(tx + tw / 2, by + 5, toque, 22);
  return s;
}

/** e = { toque, ok } */
export function site(e) {
  const { w, h, piso } = SITE;
  // a mesinha do café na frente (faixa de chão): tampo branco e frente pedra
  const mesa = caixa(-2, piso, w + 4, 6, P.branco, { sw: SD }) + `<rect x="-2" y="${piso + 6}" width="${w + 4}" height="${h - piso}" fill="${P.pedra}"/>` + `<path d="M-2 ${piso + 6}H${w + 2}" fill="none" ${JAN}/>`;
  let obj = caixa(150, 58, 42, 5, P.branco, { r: 1 }) + `<path d="M158 63V69" fill="none" ${st(SD)}/>`;
  obj += `<path d="M163 58h11l-1.5 -11h-8Z" fill="${P.terracota200}" ${st(SD)}/>` + `<path d="M174 51.5c3.5 0 4 4.5 0.5 4.5" fill="none" ${st(SD)}/>`;
  // xícara na mesinha
  obj += `<path d="M178 ${piso}L176 ${piso - 14}H192L190 ${piso}Z" fill="${P.branco}" ${st(SD)}/><path d="M192 ${piso - 11}c4.5 0 4.5 7 0 7" fill="none" ${st(SD)}/>`;
  const PHONE = { x: 92, y: 30 };
  const cel = celularLoja(PHONE.x, PHONE.y, e.toque || 0, e.ok || 0);
  const corpo = pessoa({
    x: 52,
    base: 232,
    H: 24,
    lado: 1,
    cores: { pele: P.mostarda, cabelo: P.terracota900, camisa: P.terracota200, calca: C, manga: "longa", gola: "camiseta", cabeloEstilo: "cachos" },
    pose: { tipo: "emPe", frente: { alvo: { x: PHONE.x + 6, y: PHONE.y + 70 } }, tras: { a1: -4, a2: 16 }, inclinaCabeca: 12 },
    segura: { frente: () => `<g transform="translate(-52 0)">${cel}</g>` },
    maoSobreObjeto: true,
  });
  return { chao: "", objetos: obj, suspensos: "", pessoas: corpo + mesa };
}

/* ======================================================================== */
/* C · Delivery (o lado do cliente, em casa)                                 */
/* ======================================================================== */

export const DELIVERY = Object.freeze({ w: 254, h: 168, piso: 144 });

/**
 * O celular do cliente no app de delivery (rodada da 2ª crítica: "que leia como delivery"): faixa
 * mostarda com a sacola térmica, mapinha com a rota até a casa e a MOTINHO na rota — depois do
 * "pedir" ela anda um trecho. Botão mostarda que vira check.
 */
const celularApp = (toque, ok, moto) => (m) => {
  const H = m.H;
  const w = 1.6 * H;
  const h = 2.62 * H;
  const x = m.x - 0.3 * H;
  const y = m.y - h + 0.3 * H;
  let s = caixa(x, y, w, h, C, { r: 0.22 * H });
  const tx = x + 0.1 * H;
  const ty = y + 0.2 * H;
  const tw = w - 0.2 * H;
  const th = h - 0.32 * H;
  s += caixa(tx, ty, tw, th, P.branco, { sw: 0, r: 0.07 * H });
  // cabeçalho mostarda com a sacola térmica
  s += caixa(tx, ty, tw, 0.42 * H, P.mostarda, { sw: 0, r: 0.07 * H });
  const sx = tx + 0.14 * H;
  const sy = ty + 0.08 * H;
  s += `<rect x="${n(sx)}" y="${n(sy + 0.08 * H)}" width="${n(0.34 * H)}" height="${n(0.24 * H)}" rx="0.8" fill="${P.terracota900}" stroke="${C}" stroke-width="0.9"/><path d="M${n(sx + 0.08 * H)} ${n(sy + 0.08 * H)}v${n(-0.06 * H)}h${n(0.18 * H)}v${n(0.06 * H)}" fill="none" stroke="${C}" stroke-width="0.9"/>`;
  s += barras(sx + 0.48 * H, sy + 0.2 * H, 1, tw - 0.75 * H, { esp: 1.6, alfa: 0.45 });
  // mapinha: quarteirões, rota tracejada até a casa, a motinho na rota
  const mx = tx + 0.07 * H;
  const my = ty + 0.52 * H;
  const mw = tw - 0.14 * H;
  const mh = 1.02 * H;
  s += caixa(mx, my, mw, mh, P.salvia200, { sw: 0, r: 0.05 * H });
  s += caixa(mx + 0.08 * H, my + 0.08 * H, 0.4 * H, 0.32 * H, P.salvia, { sw: 0, r: 0.03 * H }) + caixa(mx + mw - 0.5 * H, my + mh - 0.4 * H, 0.42 * H, 0.32 * H, P.salvia, { sw: 0, r: 0.03 * H });
  const R0 = { x: mx + 0.12 * H, y: my + mh - 0.18 * H };
  const R1 = { x: mx + mw * 0.6, y: my + mh - 0.18 * H };
  const R2 = { x: mx + mw * 0.6, y: my + 0.24 * H };
  const R3 = { x: mx + mw - 0.2 * H, y: my + 0.24 * H };
  s += `<path d="M${n(R0.x)} ${n(R0.y)}H${n(R1.x)}V${n(R2.y)}H${n(R3.x)}" fill="none" stroke="${P.terracota}" stroke-width="1.1" stroke-dasharray="1.8 1.4"/>`;
  // a casa no fim da rota
  s += `<path d="M${n(R3.x - 0.13 * H)} ${n(R3.y + 0.02 * H)}V${n(R3.y - 0.1 * H)}L${n(R3.x)} ${n(R3.y - 0.22 * H)}L${n(R3.x + 0.13 * H)} ${n(R3.y - 0.1 * H)}V${n(R3.y + 0.02 * H)}Z" fill="${P.terracota}" stroke="${C}" stroke-width="0.8"/>`;
  // a motinho: anda de R0 até perto da quebra depois do "pedir"
  const L1 = R1.x - R0.x;
  const L2 = R1.y - R2.y;
  const d = clamp01(moto) * (L1 + 0.5 * L2);
  const mp = d <= L1 ? { x: R0.x + d, y: R0.y } : { x: R1.x, y: R1.y - (d - L1) };
  const k = 0.11 * H;
  s += `<g transform="translate(${n(mp.x)} ${n(mp.y)})"><circle cx="${n(-1.6 * k)}" cy="${n(0.6 * k)}" r="${n(0.75 * k)}" fill="${C}"/><circle cx="${n(1.6 * k)}" cy="${n(0.6 * k)}" r="${n(0.75 * k)}" fill="${C}"/><path d="M${n(-1.9 * k)} ${n(0.2 * k)}H${n(1.4 * k)}L${n(1.9 * k)} ${n(-0.6 * k)}" fill="none" stroke="${C}" stroke-width="${n(0.55 * k)}" stroke-linecap="round" stroke-linejoin="round"/><rect x="${n(-2.1 * k)}" y="${n(-1.5 * k)}" width="${n(1.3 * k)}" height="${n(1.2 * k)}" fill="${P.terracota900}"/><circle cx="${n(0)}" cy="${n(-1.3 * k)}" r="${n(0.6 * k)}" fill="${P.mostarda}" stroke="${C}" stroke-width="0.5"/></g>`;
  const by = ty + th - 0.42 * H;
  s += caixa(tx + 0.06 * H, by, tw - 0.12 * H, 0.3 * H, mix(P.mostarda, P.salvia800, clamp01(ok)), { sw: 1, r: 0.15 * H });
  if (ok > 0.3) s += check(tx + tw / 2, by + 0.15 * H, 0.6);
  s += toqueAneis(tx + tw / 2, by + 0.15 * H, toque, 18);
  return s;
};

/** e = { toque, ok, moto (0..1 a motinho anda na rota), enviado, ctx } */
export function delivery(e) {
  const { w, h, piso } = DELIVERY;
  const chao = `<rect x="-2" y="${piso}" width="${w + 4}" height="${h - piso + 2}" fill="${P.mostarda200}"/>` + linhaChao(piso, w);
  // a janela da casa, o abajur de pé e a mesinha com a planta
  let obj = caixa(168, 22, 58, 50, P.branco, { sw: SW });
  obj += caixa(173, 27, 48, 40, P.salvia200, { sw: 0 });
  obj += `<path d="M173 52C185 44 194 47 204 40S216 36 221 38V67H173Z" fill="${P.salvia}"/><path d="M197 27V67M173 47H221" fill="none" ${st(SD)}/>`;
  obj += `<path d="M24 ${piso}V58" fill="none" stroke="${C}" stroke-width="2.6"/>` + caixa(14, piso - 4, 20, 4, C, { sw: 0, r: 2 });
  obj += `<path d="M8 58L14 36H34L40 58Z" fill="${P.mostarda}" ${st()}/>`;
  // sofá: encosto, assento, braços
  const sx0 = 52;
  const sx1 = 170;
  let sofa = caixa(sx0 + 6, 82, sx1 - sx0 - 12, 36, P.salvia, { r: 8 });
  sofa += caixa(sx0 + 8, 108, sx1 - sx0 - 16, 16, P.salvia200, { r: 5 });
  sofa += caixa(sx0 + 4, 120, sx1 - sx0 - 8, piso - 6 - 120, P.salvia, { r: 3 });
  sofa += caixa(sx0 - 6, 98, 18, piso - 6 - 98, P.salvia, { r: 7 }) + caixa(sx1 - 12, 98, 18, piso - 6 - 98, P.salvia, { r: 7 });
  sofa += `<path d="M${sx0 + 6} ${piso - 6}V${piso}M${sx1 - 6} ${piso - 6}V${piso}" fill="none" stroke="${C}" stroke-width="3" stroke-linecap="round"/>`;
  // mesinha lateral com o copo
  obj += `<path d="M196 ${piso}V114" fill="none" stroke="${C}" stroke-width="2.6"/>` + caixa(180, 108, 32, 6, P.terracota900, { r: 2 }) + caixa(188, 140, 16, 4, C, { sw: 0, r: 2 });
  obj += `<path d="M190 108L189 96H199L198 108Z" fill="${P.mostarda200}" ${st(SD)}/>`;
  // a cliente sentada, celular nas mãos, cabeça baixa para a tela
  const H = 18;
  const cliente = pessoa({
    x: 104,
    base: piso - 6,
    H,
    lado: 1,
    cores: { pele: P.terracota900, cabelo: C, camisa: P.terracota200, calca: P.salvia800, manga: "longa", gola: "camiseta", cabeloEstilo: "longo" },
    pose: { tipo: "sentado", frente: { alvo: { x: 132, y: 96 } }, tras: { a1: 30, a2: 70 }, inclinaCabeca: 14 },
    segura: { frente: celularApp(e.toque || 0, e.ok || 0, e.moto || 0) },
    maoSobreObjeto: true,
  });
  const aviso = arcos(150, 62, e.enviado || 0, -40, 30, [6, 11, 16]);
  return { chao, objetos: obj + sofa, suspensos: "", pessoas: cliente + aviso };
}

/* ======================================================================== */
/* D · Balcão (pedido feito no balcão)                                      */
/* ======================================================================== */

export const BALCAO = Object.freeze({ w: 216, h: 120, piso: 90 });

/**
 * Rodada da 2ª crítica: o canal D segue o site — "Balcão", do módulo "Salão · Balcão" (o telefone
 * saiu; "Caixa · Pagamentos" está em desenho na letra miúda, então NADA de cobrança aqui). A cliente
 * em pé no balcão pede; a operadora registra o pedido no terminal do balcão; a tela confirma o
 * pedido; o tíquete do pedido sai da impressora para o lado da cliente e ela o pega. Sem maquininha,
 * sem gaveta, sem pagamento: só o pedido entrando.
 * e = { pede (0..1 a cliente ergue a mão), olha (0..1 a operadora vira para ela), toca (0..1 a mão
 *       vai à tela), toque (anéis), tela (0..1 o pedido sobe na tela), ok (0..1 check), imprime
 *       (0..1 o tíquete sai), pega (0..1 a cliente pega o tíquete), ctx }
 */
export function balcaoCena(e) {
  const { w, h, piso } = BALCAO;
  const topo = piso - 5;
  const bx = 70; // começo do balcão
  // balcão: tampo marfim, frente pedra com as portas do armário (nada de gaveta de dinheiro)
  let balcao = `<rect x="${bx}" y="${piso}" width="${w - bx + 2}" height="${h - piso + 2}" fill="${P.pedra}"/>` + caixa(bx - 2, topo, w - bx + 4, 5, P.marfim);
  balcao += `<path d="M${bx} ${piso}V${h + 2}" fill="none" ${JAN}/>`;
  balcao += `<path d="M${bx + 50} ${piso + 6}V${h + 2}M${bx + 100} ${piso + 6}V${h + 2}" fill="none" ${JAN}/>` + `<path d="M${bx + 44} ${piso + 16}v8M${bx + 56} ${piso + 16}v8M${bx + 106} ${piso + 16}v8" stroke="${C}" stroke-width="2.2" stroke-linecap="round"/>`;
  // impressora de tíquete (perto da cliente) e o tíquete que sai para cima
  let obj = caixa(76, topo - 14, 20, 14, C, { r: 2.5 }) + `<path d="M80 ${topo - 14}H92" stroke="${P.pedra}" stroke-width="1.6"/>`;
  const im = clamp01(e.imprime || 0);
  const pg = clamp01(e.pega || 0);
  // o tíquete sai da impressora (topo em P0) e, na segunda metade do "pega", vai com a mão até o peito (P1)
  const P0 = { x: 79, y: topo - 14 - 26 };
  const P1 = { x: 58, y: 60 };
  const leva = prog01(clamp01((pg - 0.5) / 0.5));
  const tk = { x: lerp(P0.x, P1.x, leva), y: lerp(P0.y, P1.y, leva) };
  let ticket = "";
  if (im > 0.01) {
    const th = 26 * im;
    const tx = tk.x;
    const ty = pg > 0 ? tk.y : topo - 14 - th;
    ticket = `<path d="M${n(tx)} ${n(ty + th)}V${n(ty + 2)}l2 -2l2 2l2 -2l2 2l2 -2l2 2V${n(ty + th)}Z" fill="${P.branco}" ${st(SD)}/>`;
    if (th > 10) ticket += barras(tx + 2.5, ty + 6, Math.min(3, Math.floor(th / 7)), 9, { gap: 5, esp: 1.8 });
  }
  if (pg <= 0) obj += ticket;
  // terminal do balcão (registra o pedido): suporte e tela de frente para quem olha
  obj += `<path d="M110 ${topo}L114 ${topo - 9}H126L130 ${topo}Z" fill="${C}" ${st(SD)}/>`;
  obj += caixa(96, 40, 48, 36, C, { r: 4 });
  const sx = 100;
  const sy = 44;
  const sw = 40;
  const sh = 28;
  obj += caixa(sx, sy, sw, sh, P.salvia200, { sw: 0, r: 2 });
  const tela = clamp01(e.tela || 0);
  if (tela < 1) obj += barras(sx + 6, sy + 8, 3, 26, { gap: 6, esp: 2.2 });
  if (tela > 0.01) {
    const cy = sy + 7 + (1 - tela) * 12;
    obj += caixa(sx + 5, cy, sw - 10, 14, mix(P.terracota500, P.salvia800, clamp01(e.ok || 0)), { sw: 1.2, r: 2.5, extra: tela < 1 ? `opacity="${n(tela)}"` : "" });
    if ((e.ok || 0) > 0.3) obj += check(sx + sw / 2, cy + 7, 0.8);
    else obj += barras(sx + 10, cy + 7, 1, 18, { cor: P.branco, alfa: 0.95, esp: 2 });
  }
  obj += toqueAneis(sx + sw / 2 + 6, sy + 16, e.toque || 0, 16);
  // a cliente em pé, do lado de fora do balcão: ergue a mão para pedir e depois pega o tíquete
  const pede = clamp01(e.pede || 0);
  // a mão da cliente (alvos de IK): ao lado do corpo → ergue aberta para pedir → pega o tíquete → segura no peito
  const REPOUSO = { x: 58, y: 116 };
  const PEDE = { x: 70, y: 62 };
  const PEGA = { x: P0.x + 6, y: P0.y + 18 };
  const base0 = { x: lerp(REPOUSO.x, PEDE.x, pede), y: lerp(REPOUSO.y, PEDE.y, pede) };
  const vai = prog01(clamp01(pg / 0.5));
  let alvoMao = { x: lerp(base0.x, PEGA.x, vai), y: lerp(base0.y, PEGA.y, vai) - 8 * Math.sin(Math.PI * vai) };
  if (pg > 0.5) alvoMao = { x: tk.x + 6, y: tk.y + 18 };
  const cliente = pessoa({
    x: 40,
    base: 208,
    H: 22,
    lado: 1,
    cores: { pele: P.terracota900, cabelo: C, camisa: P.salvia, calca: C, manga: "curta", gola: "camiseta", cabeloEstilo: "curto", chapeu: "bone", boneCor: P.mostarda },
    pose: { tipo: "emPe", frente: { alvo: alvoMao, dobra: 1 }, tras: { a1: -6, a2: 22 }, inclinaCabeca: lerp(2, -4, pede) + 6 * leva, maoAberta: pede > 0.5 && pg <= 0 },
  });
  // a operadora atrás do balcão (recortada no tampo): olha a cliente e toca a tela
  const toca = clamp01(e.toca || 0);
  const repouso = { x: 150, y: topo - 2 };
  const naTela = { x: sx + sw / 2 + 8, y: sy + 18 };
  const operadora = pessoa({
    x: 174,
    base: 204,
    H: 22,
    lado: -1,
    cores: { pele: P.terracota200, cabelo: P.salvia800, camisa: P.mostarda, calca: C, manga: "longa", gola: "camisa", cabeloEstilo: "coque", avental: P.terracota900, aventalTipo: "longo" },
    pose: { tipo: "emPe", frente: { alvo: { x: lerp(repouso.x, naTela.x, toca), y: lerp(repouso.y, naTela.y, toca) - 6 * Math.sin(Math.PI * toca) }, dobra: 1 }, tras: { a1: -6, a2: 26 }, inclinaCabeca: lerp(2, 9, clamp01(e.olha || 0)) },
  });
  const corte = e.ctx ? e.ctx.clipRect({ x: bx - 2, y: -2, w: w - bx + 6, h: topo + 2 }) : null;
  const op = corte ? `<g clip-path="${corte}">${operadora}</g>` : operadora;
  // ordem: a operadora atrás, o balcão, os objetos no balcão, a cliente na frente
  // depois que ela pega, o tíquete vai junto com a mão (desenhado antes da cliente: a luva fica por cima)
  return { chao: op, objetos: balcao, suspensos: obj, pessoas: (pg > 0 ? ticket : "") + cliente };
}
const prog01 = (u) => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));

/* ======================================================================== */
/* K1 · KDS (o monitor; as comandas são camadas à parte)                    */
/* ======================================================================== */

export const KDS = Object.freeze({ w: 458, h: 312, bezel: { x: 22, y: 46, w: 414, h: 206 }, tela: { x: 30, y: 54, w: 398, h: 190 }, vaga0: 13, passo: 96 });

/** e = { aoVivo (0..1), regua: { y, k } } — o monitor desce do teto na montagem (camada objetos). */
export function kds(e) {
  const { bezel: b, tela: t, w, h } = KDS;
  let s = caixa(w / 2 - 4, -4, 8, b.y + 6, C, { sw: 0 }) + caixa(w / 2 - 18, -4, 36, 6, C, { r: 2, sw: 0 });
  s += caixa(b.x, b.y, b.w, b.h, C, { r: 9 });
  s += barras(t.x + 10, t.y + 11, 1, 46, { cor: P.branco, alfa: 0.4, esp: 3.4 });
  [0, 1, 2].forEach((i) => (s += `<rect x="${t.x + 92 + i * 30}" y="${t.y + 7}" width="24" height="8" rx="4" fill="${P.branco}" fill-opacity="${i === 0 ? 0.55 : 0.18}"/>`));
  s += `<circle cx="${t.x + t.w - 12}" cy="${t.y + 11}" r="3.4" fill="${P.mostarda}"${(e.aoVivo ?? 1) < 1 ? ` fill-opacity="${n(e.aoVivo)}"` : ""}/>`;
  for (let i = 0; i < 4; i++) s += `<rect x="${t.x + KDS.vaga0 + i * KDS.passo}" y="${t.y + 28}" width="84" height="152" rx="4" fill="none" stroke="${P.branco}" stroke-opacity=".3" stroke-width="1.5" stroke-dasharray="4 4"/>`;
  const rg = e.regua;
  if (rg && rg.k > 0.002) {
    const y = t.y + 28 + rg.y;
    s += `<path d="M${t.x + 2} ${n(y)}H${t.x + t.w - 2}" stroke="${P.mostarda}" stroke-width="4" stroke-linecap="round"${rg.k < 1 ? ` stroke-opacity="${n(rg.k)}"` : ""}/>`;
    for (const x of [t.x + 5, t.x + t.w - 5]) s += `<circle cx="${x}" cy="${n(y)}" r="${n(4 * rg.k)}" fill="${P.mostarda}"/>`;
  }
  // bancada embaixo do monitor (faixa de chão) com os potes
  const by = 282;
  let banc = caixa(-2, by, w + 4, 6, P.branco, { sw: SD }) + `<rect x="-2" y="${by + 6}" width="${w + 4}" height="${h - by}" fill="${P.pedra}"/>` + `<path d="M-2 ${by + 6}H${w + 2}" fill="none" ${JAN}/>`;
  [[300, P.mostarda, 18], [324, P.terracota200, 24], [352, P.salvia, 16], [376, P.mostarda200, 20], [402, P.terracota900, 14]].forEach(([x, cor, hh]) => {
    banc += caixa(x, by - hh, 18, hh, cor, { r: 2.5 }) + caixa(x - 1, by - hh - 4, 20, 5, C, { sw: 0, r: 1.5 });
  });
  return { chao: banc, objetos: s, suspensos: "", pessoas: "" };
}

/* ======================================================================== */
/* K2 · Cozinha (o passe)                                                    */
/* ======================================================================== */

export const COZINHA = Object.freeze({ w: 300, h: 216, piso: 162, sino: { x: 118 } });

/**
 * e = { bate (0..1 o cozinheiro bate no sino: ergue a mão 0–0,45, bate 0,45–0,6, volta 0,6–1),
 *       toca (0..1 os tiques do sino) }
 */
export function cozinha(e) {
  const { w, h, piso } = COZINHA;
  // luminária de calor sobre os pratos (esquerda) e prateleira com panelas (direita)
  const lx = 58;
  let sus = `<path d="M${lx} 0V22" fill="none" ${st(SD)}/>`;
  sus += `<path d="M${lx - 32} 42L${lx - 21} 22H${lx + 21}L${lx + 32} 42Z" fill="${P.mostarda}" ${st()}/>`;
  sus += `<path d="M${lx - 28} 42H${lx + 28}" fill="none" stroke="${P.mostarda200}" stroke-width="3"/>`;
  sus += caixa(206, 64, 86, 5, P.pedra, { sw: SD, r: 1.5 }) + `<path d="M214 69V77M284 69V77" fill="none" ${st(SD)}/>`;
  sus += caixa(212, 40, 30, 24, P.salvia, { r: 3 }) + caixa(209, 36, 36, 6, C, { sw: 0, r: 2 }) + `<path d="M222 32h10" stroke="${C}" stroke-width="3" stroke-linecap="round"/>`;
  sus += caixa(252, 48, 34, 16, P.terracota900, { r: 3 }) + `<path d="M286 54h6" stroke="${C}" stroke-width="3" stroke-linecap="round"/>`;
  sus += `<path d="M226 0V18" fill="none" ${st(SD)}/>` + caixa(216, 18, 20, 4, C, { sw: 0, r: 2 });
  // cozinheiro no centro do passe; a mão da frente bate no sino
  const b = clamp01(e.bate || 0);
  const SX = COZINHA.sino.x;
  const descanso = { x: SX + 22, y: piso - 3 };
  const alto = { x: SX + 4, y: piso - 40 };
  const botao = { x: SX + 2, y: piso - 25 };
  let alvo = descanso;
  if (b > 0 && b < 0.45) alvo = { x: lerp(descanso.x, alto.x, b / 0.45), y: lerp(descanso.y, alto.y, Math.sin((b / 0.45) * Math.PI * 0.5)) };
  else if (b >= 0.45 && b < 0.6) alvo = { x: lerp(alto.x, botao.x, (b - 0.45) / 0.15), y: lerp(alto.y, botao.y, (b - 0.45) / 0.15) };
  else if (b >= 0.6 && b < 1) alvo = { x: lerp(botao.x, descanso.x, (b - 0.6) / 0.4), y: lerp(botao.y, descanso.y, (b - 0.6) / 0.4) };
  const aperta = b >= 0.5 && b < 0.75 ? 1 - Math.abs(b - 0.6) / 0.15 : 0;
  const coz = pessoa({
    x: 168,
    base: 230,
    H: 20,
    lado: -1,
    cores: ELENCO.cozinheiro,
    pose: { tipo: "emPe", frente: { alvo, dobra: 1 }, tras: { a1: -6, a2: 34 }, inclinaCabeca: lerp(4, 10, Math.min(1, b * 2)) },
  });
  // o passe: tampo branco, frente pedra (cortada: só a borda)
  let passe = caixa(-2, piso, w + 4, 8, P.branco, { sw: SD }) + `<rect x="-2" y="${piso + 8}" width="${w + 4}" height="${h - piso}" fill="${P.pedra}"/>` + `<path d="M-2 ${piso + 8}H${w + 2}" fill="none" ${JAN}/>`;
  for (const [x, cor] of [[34, P.terracota200], [86, P.salvia]]) {
    passe += `<path d="M${x - 24} ${piso}A24 8 0 0 0 ${x + 24} ${piso}Z" fill="${P.branco}" ${st(SD)}/>`;
    passe += `<path d="M${x - 15} ${piso - 2}C${x - 15} ${piso - 19} ${x + 15} ${piso - 19} ${x + 15} ${piso - 2}Z" fill="${cor}" ${st(SD)}/>`;
    passe += `<circle cx="${x + 5}" cy="${piso - 10}" r="3" fill="${P.mostarda}" stroke="${C}" stroke-width="1.2"/>`;
  }
  // o sino em cima do passe
  let sino = caixa(SX - 17, piso - 5, 34, 5, C, { r: 2 });
  sino += `<path d="M${SX - 14} ${piso - 5}C${SX - 14} ${piso - 24} ${SX + 14} ${piso - 24} ${SX + 14} ${piso - 5}Z" fill="${P.branco}" ${st()}/>`;
  sino += caixa(SX - 1.8, piso - 26 + 2 * aperta, 3.6, 5, C, { sw: 0 }) + caixa(SX - 5, piso - 29 + 2 * aperta, 10, 3.6, C, { r: 1.8, sw: 0 });
  const k = clamp01(e.toca || 0);
  if (k > 0.01 && k < 0.99) {
    const op = n(Math.min(1, 2.2 * (1 - k)) * Math.min(1, k * 4));
    const r0 = 20 + 5 * k;
    let t = "";
    for (const a of [-150, -120, -60, -30]) {
      const c = Math.cos((a * Math.PI) / 180);
      const sn = Math.sin((a * Math.PI) / 180);
      t += `M${n(SX + r0 * c)} ${n(piso - 12 + r0 * sn)}L${n(SX + (r0 + 7) * c)} ${n(piso - 12 + (r0 + 7) * sn)}`;
    }
    sino += `<path d="${t}" fill="none" stroke="${C}" stroke-width="2.25" stroke-linecap="round" opacity="${op}"/>`;
  }
  return { chao: "", objetos: "", suspensos: sus, pessoas: coz + passe + sino };
}

/* ======================================================================== */
/* K4 · Chapa (o fogão)                                                      */
/* ======================================================================== */

export const CHAPA = Object.freeze({ w: 268, h: 180, piso: 152 });

/** e = { chama (0|1 forma), vapor (0..1 fase), lance (0..1 a frigideira sobe e a comida pula) } */
export function chapa(e) {
  const { w, h, piso } = CHAPA;
  const chao = `<rect x="-2" y="${piso}" width="${w + 4}" height="${h - piso + 2}" fill="${P.mostarda200}"/>` + linhaChao(piso, w);
  // coifa
  let sus = `<path d="M198 0V14" fill="none" stroke="${C}" stroke-width="10"/><path d="M198 0V14" fill="none" stroke="${P.pedra}" stroke-width="6"/>`;
  sus += `<path d="M140 40L160 14H236L256 40Z" fill="${P.pedra}" ${st()}/><path d="M146 40H250" fill="none" stroke="${C}" stroke-width="3"/>`;
  // fogão: corpo branco, porta do forno, botões, tampo carvão
  const fx0 = 136;
  const fx1 = 260;
  const top = 108;
  let obj = caixa(fx0, top, fx1 - fx0, piso - top, P.branco);
  obj += caixa(fx0 + 12, top + 16, fx1 - fx0 - 24, 22, P.pedra, { sw: SD, r: 3 }) + `<path d="M${fx0 + 22} ${top + 12}H${fx1 - 22}" fill="none" ${st(SD)}/>`;
  [fx0 + 20, fx0 + 34, fx1 - 34, fx1 - 20].forEach((x) => (obj += `<circle cx="${x}" cy="${top + 7}" r="2.6" fill="${C}"/>`));
  obj += caixa(fx0 - 4, top - 6, fx1 - fx0 + 8, 6, C, { sw: 0, r: 2 });
  // panela no fogo de trás, com vapor em laço
  const px = 226;
  obj += caixa(px - 20, top - 32, 40, 26, P.salvia, { r: 3 }) + caixa(px - 23, top - 36, 46, 6, C, { sw: 0, r: 2 }) + `<path d="M${px - 4} ${top - 40}h8" stroke="${C}" stroke-width="3" stroke-linecap="round"/>`;
  const v = e.vapor ?? 0;
  for (let i = 0; i < 3; i++) {
    const ph = (v + i / 3) % 1;
    const y0 = top - 44 - ph * 26;
    const op = Math.sin(ph * Math.PI);
    if (op > 0.05) obj += `<path d="M${px - 10 + i * 10} ${n(y0)}c-3 -4 3 -6 0 -10" fill="none" stroke="${C}" stroke-width="1.5" stroke-linecap="round" stroke-opacity="${n(0.55 * op)}"/>`;
  }
  // chama sob a frigideira (duas formas alternando)
  const cx = 168;
  const f = e.chama ? `M${cx - 9} ${top - 6}C${cx - 10} ${top - 14} ${cx - 3} ${top - 16} ${cx - 2} ${top - 22}C${cx + 4} ${top - 16} ${cx + 10} ${top - 13} ${cx + 9} ${top - 6}Z` : `M${cx - 9} ${top - 6}C${cx - 8} ${top - 15} ${cx} ${top - 13} ${cx + 2} ${top - 21}C${cx + 6} ${top - 14} ${cx + 10} ${top - 12} ${cx + 9} ${top - 6}Z`;
  obj += `<path d="${f}" fill="${P.mostarda}" ${st(SD)}/>`;
  // a cozinheira com a frigideira sobre o fogo
  const L = clamp01(e.lance || 0);
  const up = Math.sin(Math.PI * L);
  const coz = pessoa({
    x: 88,
    base: piso + 10,
    H: 17,
    lado: 1,
    cores: { pele: P.mostarda, cabelo: C, camisa: P.branco, calca: C, avental: P.terracota900, aventalTipo: "cintura", manga: "longa", gola: "dolma", cabeloEstilo: "curto", chapeu: "touca", detalhes: ["dolma"] },
    pose: { tipo: "emPe", frente: { alvo: { x: 124, y: top - 14 - 10 * up } }, tras: { a1: -6, a2: 30 }, inclinaCabeca: 6 },
    segura: { frente: OBJETOS.frigideira(8 * up, L) },
  });
  return { chao, objetos: obj, suspensos: sus, pessoas: coz };
}
