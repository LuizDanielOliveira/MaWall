/**
 * Passe (184 × 192, fundo branco, balcão pedra): a ponte entre a cozinha e o resto. Duas lâmpadas
 * de aquecimento penduradas e o sino no balcão.
 *   #128  "Nada sai do passe pela metade." Os três itens chegam de cima, um por praça, na ordem em
 *         que ficaram prontos (bebidas, fritas, burgers), e se juntam na bandeja; com o último, o
 *         sino bate (o aviso vai para a maquininha do Rafa). A bandeja sai pela esquerda, para o
 *         salão.
 *   #232  "Da cozinha até a porta." A sacola de entrega sobe no balcão; a conferência da embalagem
 *         marca três ✓ na etiqueta de papel; a etiqueta sálvia do #232 cola na sacola, e a sacola
 *         desce para a rua (a moto fica logo embaixo).
 *
 * Estado (e.ctx = recortes da camada):
 *   itens   [bebida, fritas, burger] 0..1 cada um descendo até a bandeja
 *   sino    0..1 os tiques do sino;  bate 0..1 o botão desce
 *   bandejaSai 0..1 a bandeja sai pela esquerda
 *   sacola  0..1 a sacola sobe atrás do balcão;  confere 0..3 os ✓ da conferência
 *   etiqueta 0..1 a etiqueta sálvia cola;  sacolaSai 0..1 a sacola desce para a rua
 */
import { PALETTE as P, STROKE } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";
import { inkOver } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/engine.js";
import { C, SW, SD, n, st, caixa, circulo, clamp01, lerp } from "../../../../restaurant-os/apps/web/src/auth/brand-motion/art/util.mjs";
import { TICKET_D, W as TW, H as TH } from "./comanda.mjs";

export const w = 184;
export const h = 192;
export const fundo = P.branco;
export const TOPO = 134;

export function chao() {
  const t = TOPO;
  let s = `<rect x="-2" y="${t + 6}" width="${w + 4}" height="${h - t}" fill="${P.pedra}"/>`;
  s += `<path d="M-2 ${t + 6}H${w + 2}" stroke="${inkOver(0.55, P.pedra)}" stroke-width="${STROKE.janela}"/>`;
  s += `<rect x="-2" y="${t}" width="${w + 4}" height="6" fill="${P.marfim}" stroke="${C}" stroke-width="${SD}"/>`;
  return s;
}

export function suspensos() {
  let s = "";
  for (const x of [58, 116]) {
    s += `<path d="M${x} -2V22" stroke="${C}" stroke-width="${SD}"/>`;
    s += `<path d="M${x - 15} 40C${x - 15} 28 ${x - 8} 22 ${x} 22C${x + 8} 22 ${x + 15} 28 ${x + 15} 40Z" fill="${P.mostarda}" ${st()}/>`;
    s += `<path d="M${x - 5} 40a5 5 0 0 0 10 0" fill="${P.mostarda200}" ${st(SD)}/>`;
  }
  return s;
}

/** os itens do #128 (centro da base em x, y) */
const BEBIDA = (x, y) => [-6, 6].map((dx) => `<path d="M${n(x + dx - 5)} ${n(y - 22)}H${n(x + dx + 5)}L${n(x + dx + 4)} ${n(y)}H${n(x + dx - 4)}Z" fill="${P.terracota200}" ${st(SD)}/>`).join("");
const FRITAS = (x, y) => {
  const sticks = `M${n(x - 4)} ${n(y - 20)}L${n(x - 2.5)} ${n(y - 29)}M${n(x + 0.5)} ${n(y - 20)}L${n(x + 1.5)} ${n(y - 31)}M${n(x + 4.5)} ${n(y - 20)}L${n(x + 5.5)} ${n(y - 28)}`;
  return `<path d="${sticks}" stroke="${C}" stroke-width="5" stroke-linecap="round"/><path d="${sticks}" stroke="${P.mostarda}" stroke-width="2.4" stroke-linecap="round"/><path d="M${n(x - 8)} ${n(y - 20)}H${n(x + 8)}L${n(x + 6)} ${n(y)}H${n(x - 6)}Z" fill="${P.terracota}" ${st(SD)}/>`;
};
const BURGERS = (x, y) =>
  [-9, 9]
    .map((dx) => {
      const bx = x + dx;
      return `<path d="M${n(bx - 8)} ${n(y - 13)}a8 7 0 0 1 16 0Z" fill="${P.mostarda}" ${st(SD)}/>` + caixa(bx - 8.5, y - 13, 17, 4, P.terracota900, { r: 2, sw: SD }) + caixa(bx - 8, y - 9, 16, 5, P.mostarda, { r: 2.5, sw: SD });
    })
    .join("");

const SLOTS = [{ x: 46, f: BEBIDA }, { x: 76, f: FRITAS }, { x: 112, f: BURGERS }];

function sino(tiques, bate) {
  const cx = 158;
  const yb = TOPO - 4;
  let s = "";
  const k = clamp01(tiques);
  if (k > 0.01) {
    for (const a of [-140, -90, -40]) {
      const ar = (a * Math.PI) / 180;
      const r0 = 18 + 2 * k;
      const r1 = r0 + 8 * k;
      s += `<path d="M${n(cx + r0 * Math.cos(ar))} ${n(yb - 20 + r0 * Math.sin(ar))}L${n(cx + r1 * Math.cos(ar))} ${n(yb - 20 + r1 * Math.sin(ar))}" ${st(SW)} stroke-opacity="${n(Math.min(1, k * 1.4))}"/>`;
    }
  }
  const by = 3 * clamp01(bate);
  s += caixa(cx - 2, yb - 26 + by, 4, 7, C, { sw: 0 }) + caixa(cx - 5.5, yb - 30 + by, 11, 5, C, { r: 2, sw: 0 });
  s += `<path d="M${cx - 16} ${yb}C${cx - 16} ${yb - 13} ${cx - 9} ${yb - 20} ${cx} ${yb - 20}C${cx + 9} ${yb - 20} ${cx + 16} ${yb - 13} ${cx + 16} ${yb}Z" fill="${P.branco}" ${st()}/>`;
  s += caixa(cx - 19, yb, 38, 5, C, { r: 2, sw: 0 });
  return s;
}

/** a sacola de entrega com a etiqueta de conferência (3 linhas) e, colada, a etiqueta do #232 */
function sacola(confere, etiqueta) {
  const cx = 80;
  const bw = 66;
  const bh = 70;
  const x = cx - bw / 2;
  const y = TOPO - bh;
  let s = caixa(x, y, bw, bh, P.mostarda200);
  s += caixa(x - 1, y, bw + 2, 14, P.mostarda, { r: 1.5, sw: SD });
  s += `<path d="M${x + 7} ${y + 18}V${TOPO - 3}M${x + bw - 7} ${y + 18}V${TOPO - 3}" fill="none" stroke="${C}" stroke-opacity=".3" stroke-width="${SD}" stroke-linecap="round"/>`;
  // etiqueta de conferência: papel branco pendurado à direita, com 3 linhas que ganham ✓
  const tx = x + bw + 4;
  const ty = y + 16;
  s += `<path d="M${x + bw - 4} ${y + 10}L${tx + 9} ${ty}" stroke="${C}" stroke-width="${SD}"/>`;
  s += caixa(tx, ty, 30, 38, P.branco, { r: 2 });
  for (let i = 0; i < 3; i++) {
    const ly = ty + 9 + i * 10;
    s += `<path d="M${tx + 13} ${ly}H${tx + 25}" stroke="${C}" stroke-opacity=".3" stroke-width="3" stroke-linecap="round"/>`;
    const k = clamp01(confere - i);
    if (k > 0) s += `<path d="M${tx + 4} ${ly}L${tx + 6.5} ${ly + 2.6}L${tx + 10.5} ${ly - 2.8}" fill="none" stroke="${P.salvia800}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="${n(k)} 2"/>`;
  }
  // a etiqueta do #232: a forma do bilhete em miniatura, sálvia
  const e = clamp01(etiqueta);
  if (e > 0) {
    const k = 0.34 * (0.6 + 0.4 * e);
    const lx = cx;
    const ly = y + 14 + (bh - 14) / 2 + 2 - 18 * (1 - e);
    s += `<g transform="translate(${n(lx)} ${n(ly)}) scale(${n(k)}) translate(${-TW / 2} ${-TH / 2})"><path d="${TICKET_D}" fill="${P.salvia800}" stroke="${C}" stroke-width="5.5" stroke-linejoin="round"/><circle cx="14.5" cy="24" r="6" fill="${P.branco}"/><path d="M48 18H104M48 31H90" stroke="${P.branco}" stroke-width="6" stroke-linecap="round"/></g>`;
  }
  return s;
}

export function objetos(e) {
  let s = "";
  const itens = e.itens || [0, 0, 0];
  const sai = clamp01(e.bandejaSai || 0);
  const algum = itens.some((v) => v > 0);
  if (algum && sai < 1) {
    let tray = "";
    const dx = -sai * 170;
    const base = TOPO - 4;
    tray += caixa(20 + dx, base, 122, 5, P.branco, { r: 2.5, sw: SD });
    SLOTS.forEach((sl, i) => {
      const k = clamp01(itens[i]);
      if (k <= 0) return;
      const y = lerp(-20, base, k);
      tray += sl.f(sl.x + dx, y);
    });
    s += `<g clip-path="${e.ctx.clipRect({ x: -2, y: -40, w: w + 4, h: TOPO + 46 })}">${tray}</g>`;
  }
  const sb = clamp01(e.sacola || 0);
  const sbSai = clamp01(e.sacolaSai || 0);
  if (sb > 0 && sbSai < 1) {
    const dy = (1 - sb) * 80 + sbSai * 86;
    s += `<g clip-path="${e.ctx.clipRect({ x: -2, y: -40, w: w + 4, h: TOPO + 41 })}"><g transform="translate(0 ${n(dy)})">${sacola(e.confere || 0, e.etiqueta || 0)}</g></g>`;
  }
  s += sino(e.sino || 0, e.bate || 0);
  return s;
}
