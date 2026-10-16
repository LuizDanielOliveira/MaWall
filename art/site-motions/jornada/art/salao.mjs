/**
 * Salão — a Mesa 12 (344 × 396, fundo terracota100, chão terracota200 de 46 px). Elevação frontal:
 * a mesa de pé no meio, duas clientes sentadas dos dois lados (a da direita pede e paga), o garçom
 * Rafa de pé atrás da mesa, SÓ com a maquininha (regra do dono: na mesa o garçom leva só ela),
 * a luminária sobre a mesa, uma prateleira e um quadro. Cabeça dos bonecos: 25.
 *
 * Estado:
 *   pede     0 → 1 a cliente da direita ergue a mão (a Mesa 12 pede)
 *   toque    0 → 1 a mão da frente do Rafa vai à tela da maquininha (registra / envia)
 *   tela     cor da telinha da maquininha na mão (acompanha a MAQ)
 *   voa      0 → 1 a bandeja chega deslizando pela direita até a mão erguida do Rafa
 *   recebe   0 → 1 o braço da frente sobe para receber a bandeja
 *   pousa    0 → 1 a bandeja desce até a mesa
 *   solta    0 → 1 a mão volta ao repouso (a bandeja fica na mesa)
 *   pix      0 → 1 o Rafa estende a maquininha para a cliente (Pix)
 *   celular  0 → 1 a cliente ergue o celular até a maquininha
 *   come     0 → 1 → 0 a cliente da esquerda leva o garfo à boca
 *   status   cor do ponto da plaquinha da mesa (terracota ocupada → sálvia liberada)
 */
import { PALETTE as P, STROKE } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { inkOver } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { pessoa, cadeira, ELENCO, OBJETOS } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/art/pessoa.mjs";
import { C, SD, n, st, caixa, circulo, lerp, clamp01 } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/art/util.mjs";

export const w = 344;
export const h = 396;
export const G = 350;
export const fundo = P.terracota100;
const H = 25;

export const GEO = Object.freeze({
  rafa: { x: 172, base: 372 },
  clienteA: { x: 84, base: 362 },
  clienteB: { x: 262, base: 362 },
  mesa: { cx: 174, topo: 272, base: 364, w: 128 },
  luminaria: { x: 174, fio: 64, w: 44, h: 32 },
  // braço da frente do Rafa (alvos de IK, coordenadas da janela)
  repouso: { x: 206, y: 256 },
  toqueTela: { x: 199, y: 220 },
  erguida: { x: 214, y: 166 },
  mesaPouso: { x: 198, y: 266 },
  // maquininha na mão de trás, à frente do peito; estendida para a cliente no Pix
  maq: { x: 197, y: 236 },
  maqPix: { x: 216, y: 254 }, // Pix sobre a mesa, abaixo dos rostos (2ª crítica, E2): o tampo está em y 272
  maoTampoA: { x: 128, y: 268 },
  maoTampoB: { x: 222, y: 268 },
  celularPix: { x: 234, y: 266 }, // o celular encosta na maquininha por baixo, na altura do peito da cliente
  bandejaMesa: { x: 194, y: 272 },
});

export function chao() {
  return `<rect x="-2" y="${G}" width="${w + 4}" height="${h - G + 2}" fill="${P.terracota200}"/><path d="M-2 ${G}H${w + 2}" stroke="${inkOver(0.55, P.terracota200)}" stroke-width="${STROKE.janela}"/>`;
}

/** parede: prateleira com garrafa e vaso (esquerda) e quadro (direita) */
function parede() {
  let s = caixa(26, 138, 92, 6, P.marfim, { r: 1.5, sw: SD });
  s += `<path d="M36 144V154M108 144V154" fill="none" ${st(SD)}/>`;
  // garrafa e copo
  s += `<path d="M44 138V112Q44 104 49 102V94H55V102Q60 104 60 112V138Z" fill="${P.salvia800}" ${st()}/>`;
  s += caixa(66, 122, 12, 16, P.branco, { r: 1.5, sw: SD });
  // vasinho com folhas
  s += `<path d="M98 126C96 110 88 104 84 103C84 112 90 122 98 126Z" fill="${P.salvia}" ${st(1.5)}/>`;
  s += `<path d="M99 126C100 108 108 100 113 99C114 110 107 121 99 126Z" fill="${P.salvia800}" ${st(1.5)}/>`;
  s += `<path d="M90 124H108L105 138H93Z" fill="${P.terracota}" ${st()}/>`;
  // quadro
  const x = 258;
  const y = 52;
  const qw = 64;
  const qh = 50;
  s += caixa(x, y, qw, qh, P.branco, { r: 2 });
  s += caixa(x + 6, y + 6, qw - 12, qh - 12, P.salvia100, { sw: STROKE.detalhe });
  s += circulo(x + qw - 21, y + 18, 6, P.mostarda, SD);
  s += `<path d="M${x + 6} ${y + qh - 6}V${y + qh - 16}Q${x + 19} ${y + qh - 28} ${x + 34} ${y + qh - 16}Q${x + 45} ${y + qh - 24} ${x + qw - 6} ${y + qh - 15}V${y + qh - 6}Z" fill="${P.salvia}" ${st(SD)}/>`;
  return s;
}

export function suspensos(e) {
  const l = GEO.luminaria;
  const x = l.x;
  const y0 = l.fio;
  let s = `<path d="M${x} -2V${y0 + 2}" fill="none" ${st(SD)}/>`;
  s += caixa(x - 5, y0 - 2, 10, 7, C, { r: 1.5, sw: 0 });
  const yb = y0 + l.h;
  const hw = l.w / 2;
  s += `<path d="M${x - 4.5} ${yb}a4.5 4.5 0 0 0 9 0" fill="${P.mostarda200}" ${st(SD)}/>`;
  s += `<path d="M${x - hw} ${yb}C${x - hw} ${y0 + 10} ${x - 11} ${y0 + 2} ${x} ${y0 + 2}C${x + 11} ${y0 + 2} ${x + hw} ${y0 + 10} ${x + hw} ${yb}Z" fill="${P.mostarda}" ${st()}/>`;
  s += `<path d="M${x - hw + 4} ${yb - 8}H${x + hw - 4}" fill="none" ${st(SD)}/>`;
  const a = e.luminaria || 0;
  return Math.abs(a) > 1e-3 ? `<g transform="rotate(${n(a)} ${x} 0)">${s}</g>` : s;
}

/** a maquininha do Rafa (vista de lado, inclinada para ele) */
function maquininha(tela) {
  return (m) => {
    const x = m.x + 1;
    const y = m.y - 25;
    let s = `<g transform="rotate(-14 ${n(x)} ${n(y + 25)})">`;
    s += caixa(x - 8, y - 2.5, 16, 6, P.branco, { r: 1, sw: STROKE.detalhe });
    s += caixa(x - 9, y, 18, 32, C, { r: 4, sw: 0 });
    s += caixa(x - 6.5, y + 3.5, 13, 11, tela, { r: 1.5, sw: 0 });
    for (let r = 0; r < 2; r++) for (let c = 0; c < 3; c++) s += `<circle cx="${n(x - 4 + c * 4)}" cy="${n(y + 20 + r * 5)}" r="1.4" fill="${P.marfim}"/>`;
    return s + "</g>";
  };
}

/** a bandeja do pedido #128: 2 burgers, fritas e 2 bebidas (centro da base em cx, base) */
export function bandeja(cx, base) {
  const tw = 70;
  let s = "";
  // bebidas (o bar)
  for (const dx of [-27, -17]) {
    s += `<path d="M${n(cx + dx - 4.5)} ${n(base - 24)}H${n(cx + dx + 4.5)}L${n(cx + dx + 3.5)} ${n(base - 4)}H${n(cx + dx - 3.5)}Z" fill="${P.mostarda200}" ${st(SD)}/>`;
  }
  // fritas (a fritadeira): cone terracota com palitos mostarda
  const fx = cx - 3;
  s += `<path d="M${n(fx - 4)} ${n(base - 22)}L${n(fx - 2)} ${n(base - 30)}M${n(fx)} ${n(base - 22)}L${n(fx + 1)} ${n(base - 32)}M${n(fx + 4)} ${n(base - 22)}L${n(fx + 5)} ${n(base - 29)}" stroke="${C}" stroke-width="4.6" stroke-linecap="round"/>`;
  s += `<path d="M${n(fx - 4)} ${n(base - 22)}L${n(fx - 2)} ${n(base - 30)}M${n(fx)} ${n(base - 22)}L${n(fx + 1)} ${n(base - 32)}M${n(fx + 4)} ${n(base - 22)}L${n(fx + 5)} ${n(base - 29)}" stroke="${P.mostarda}" stroke-width="2" stroke-linecap="round"/>`;
  s += `<path d="M${n(fx - 7)} ${n(base - 22)}H${n(fx + 7)}L${n(fx + 5)} ${n(base - 4)}H${n(fx - 5)}Z" fill="${P.terracota}" ${st(SD)}/>`;
  // dois burgers (a grelha)
  for (const dx of [14, 28]) {
    const bx = cx + dx;
    s += `<path d="M${n(bx - 7)} ${n(base - 12)}a7 6 0 0 1 14 0Z" fill="${P.mostarda}" ${st(SD)}/>`;
    s += caixa(bx - 7.5, base - 12, 15, 3.5, P.terracota900, { r: 1.5, sw: SD });
    s += caixa(bx - 7, base - 8.5, 14, 4, P.mostarda, { r: 2, sw: SD });
  }
  s += caixa(cx - tw / 2, base - 4, tw, 4.5, P.branco, { r: 2.25, sw: SD });
  return s;
}

export function objetos() {
  let s = parede();
  s += cadeira({ x: GEO.clienteA.x, base: GEO.clienteA.base, H, lado: 1 });
  s += cadeira({ x: GEO.clienteB.x, base: GEO.clienteB.base, H, lado: -1 });
  return s;
}

/** a mesa (por cima do Rafa, que está atrás dela) com plaquinha, vaso e, depois, a bandeja */
export function mesa(e) {
  const m = GEO.mesa;
  const L = m.cx - m.w / 2;
  let s = caixa(m.cx - 3, m.topo + 6, 6, m.base - m.topo - 10, C, { sw: 0 });
  s += caixa(m.cx - 16, m.base - 5, 32, 6, C, { r: 3, sw: 0 });
  // plaquinha da mesa: tenda branca com o ponto de status
  const px = m.cx - 40;
  s += `<path d="M${px - 7} ${m.topo}L${px - 2.5} ${m.topo - 17}H${px + 2.5}L${px + 7} ${m.topo}Z" fill="${P.branco}" ${st()}/>` + circulo(px, m.topo - 8.5, 3.2, e.status || P.terracota, SD);
  // vasinho com flor
  const vx = m.cx - 22;
  s += `<path d="M${vx} ${m.topo - 14}V${m.topo - 30}" fill="none" stroke="${P.salvia800}" stroke-width="1.9" stroke-linecap="round"/>`;
  s += circulo(vx, m.topo - 33, 5, P.terracota, SD);
  s += `<path d="M${vx - 5.5} ${m.topo - 15}H${vx + 5.5}L${vx + 4} ${m.topo}H${vx - 4}Z" fill="${P.terracota200}" ${st(SD)}/>`;
  s += caixa(L, m.topo, m.w, 9, P.branco, { r: 3.5 });
  if ((e.pousa || 0) >= 1) s += bandeja(GEO.bandejaMesa.x, GEO.bandejaMesa.y);
  return s;
}

export function rafa(e) {
  const g = GEO;
  const toque = clamp01(e.toque || 0);
  const recebe = clamp01(e.recebe || 0);
  const pousa = clamp01(e.pousa || 0);
  const solta = clamp01(e.solta || 0);
  let alvo = { x: lerp(g.repouso.x, g.toqueTela.x, toque), y: lerp(g.repouso.y, g.toqueTela.y, toque) };
  if (recebe > 0) alvo = { x: lerp(alvo.x, g.erguida.x, recebe), y: lerp(alvo.y, g.erguida.y, recebe) };
  if (pousa > 0) alvo = { x: lerp(g.erguida.x, g.mesaPouso.x, pousa), y: lerp(g.erguida.y, g.mesaPouso.y, pousa) };
  if (solta > 0) alvo = { x: lerp(g.mesaPouso.x, g.repouso.x, solta), y: lerp(g.mesaPouso.y, g.repouso.y, solta) };
  // uma bandeja só: ela vai para a mão quando o voo terminou (nunca na mão e no ar ao mesmo tempo)
  const segura = recebe >= 1 && (e.voa ?? 1) >= 1 && pousa < 1 ? { frente: (m) => bandeja(m.x + 2, m.y - 5) } : {};
  const pix = clamp01(e.pix || 0);
  const maqAlvo = { x: lerp(g.maq.x, g.maqPix.x, pix), y: lerp(g.maq.y, g.maqPix.y, pix) };
  return pessoa({
    x: g.rafa.x,
    base: g.rafa.base,
    H,
    lado: 1,
    cores: ELENCO.garcom,
    pose: { tipo: "emPe", tras: { alvo: maqAlvo, dobra: 1 }, frente: { alvo }, inclinaCabeca: lerp(9, 2, Math.max(recebe, pix)), passo: 0.45 },
    segura: { tras: maquininha(e.tela || P.salvia200), ...segura },
  });
}

/** a bandeja chegando pela direita (o passe mandou) até a mão erguida do Rafa */
export function bandejaVoando(e) {
  const v = clamp01(e.voa || 0);
  if (v <= 0 || v >= 1) return "";
  const g = GEO.erguida;
  const x = lerp(w + 50, g.x + 2, v);
  const y = g.y - 5 - 10 * Math.sin(Math.PI * v);
  return bandeja(x, y);
}

export function clientes(e) {
  const a = GEO.clienteA;
  const b = GEO.clienteB;
  const pede = clamp01(e.pede || 0);
  const cel = clamp01(e.celular || 0);
  const come = clamp01(e.come || 0);
  const A = pessoa({
    x: a.x,
    base: a.base,
    H,
    lado: 1,
    cores: { ...ELENCO.cliente, camisa: P.terracota, calca: P.carvao, cabelo: P.carvao, cabeloEstilo: "coque" },
    pose: { tipo: "sentado", frente: { alvo: { x: lerp(GEO.maoTampoA.x, a.x + 70, come), y: lerp(GEO.maoTampoA.y, a.base - 100, come) } }, inclinaCabeca: lerp(0, 6, come) },
  });
  const alvoB = cel > 0 ? { x: lerp(GEO.maoTampoB.x, GEO.celularPix.x, cel), y: lerp(GEO.maoTampoB.y, GEO.celularPix.y, cel) } : GEO.maoTampoB;
  const B = pessoa({
    x: b.x,
    base: b.base,
    H,
    lado: -1,
    cores: { ...ELENCO.cliente, cabeloEstilo: "rabo", cabelo: P.terracota900 },
    pose: { tipo: "sentado", frente: { alvo: alvoB }, frenteMix: { para: { a1: 138, a2: 34 }, t: pede }, inclinaCabeca: lerp(0, -6, pede), maoAberta: pede > 0.5 },
    segura: cel > 0.05 ? { frente: OBJETOS.celular } : {},
  });
  return A + B;
}

