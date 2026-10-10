/**
 * O login no celular, em coordenadas do MASTER (1440²). Revisão 09/10 b: as
 * medidas passam a ser feitas nos tamanhos REAIS do login.css, e não num
 * 390 × 240 que não existe.
 *
 * Faixas (restaurant-os/apps/web/src/login.css):
 *   largura ≤ 820 px .......... 240 px de altura (641–820: iPad mini/Air em pé, dobráveis)
 *   largura ≤ 640 px .......... 200 px (os celulares: 360–430)
 *   largura ≤ 820 e altura ≤ 700 → 140 px (iPhone SE, Androids com barras do navegador)
 *   altura ≤ 540 .............. a faixa some
 *
 * O vídeo do celular é o recorte FRAME.mobile.crop (1440 × 960 a partir de y 8,
 * escalado para 720 × 480) em object-fit: cover. Como a faixa é larga (3:1 a
 * 6:1), o cover encosta na largura e só o eixo y importa. A REGRA de
 * enquadramento (FRAME.mobile.bottom): a borda de baixo da faixa mostra a linha
 * y 830 do master — a marca (514–786), a rosca e os nós de baixo (794 ± 17)
 * ficam inteiros em qualquer largura. Em CSS isso é um object-position em px:
 *
 *   object-position: 50% calc(<altura da faixa> - 57.08vw)
 *
 * (57,08 = (830 − 8) / 1440 × 100). Uma regra só serve a todas as faixas: nos
 * celulares até ~394 px o pausar fica ACIMA do cacho (a base dele cai acima do
 * y 362, o topo da Cozinha); daí para cima ele já fica À DIREITA do colchete
 * da Cozinha (x > 1192). Medido em validate.mjs, tamanho a tamanho.
 *
 * HTML por cima: a marca no canto superior esquerdo e o pausar de 44 px no
 * superior direito, os dois a 24 px das bordas. Proposta (README): a marca do
 * celular vira um círculo de papel de 44 px só com o símbolo, gêmeo do pausar;
 * a pílula com o texto "Restaurant OS" fica medida como alternativa. Na faixa
 * de 140 px a proposta é o PÔSTER parado (sem vídeo e sem pausar).
 */
import { FRAME } from "../../../restaurant-os/apps/web/src/auth/brand-motion/style.js";

export const MOBILE = FRAME.mobile;

/** Altura da faixa no tamanho de tela W × Hv (null = a faixa some). */
export function bandHeight(W, Hv = 800) {
  if (W > 820) return null;
  if (Hv <= 540) return null;
  if (Hv <= 700) return 140;
  return W <= 640 ? 200 : 240;
}

/** object-position y (px) que o CSS proposto aplica nessa faixa. */
export function objectPositionY(W, H, crop = MOBILE.crop) {
  const k = (MOBILE.bottom - crop.y) / crop.w; // 0,5708
  return H - k * W;
}

/**
 * mobileView(W, H) → { s, offX, offY, top, bottom, toM(u, v) }: escala do
 * master para a tela, deslocamentos e as linhas do master nas bordas.
 */
export function mobileView(W, H, crop = MOBILE.crop, posY = null) {
  const out = { w: 720, h: 480 }; // o MP4 do celular
  const sv = Math.max(W / out.w, H / out.h); // cover do vídeo
  const dispW = out.w * sv;
  const dispH = out.h * sv;
  const offX = (W - dispW) * 0.5;
  // object-position em px (se sobrar borda, aparece o fundo do painel, que é papel — a regra
  // só chega lá abaixo de 355 px de largura)
  const offY = posY ?? objectPositionY(W, H, crop);
  const s = (sv * out.w) / crop.w; // px de tela por px do master
  const toM = (u, v) => ({ x: crop.x + (u - offX) / s, y: crop.y + (v - offY) / s });
  return { s, offX, offY, top: toM(0, 0).y, bottom: toM(0, H).y, toM, dispH };
}

/**
 * Caixas do HTML do celular no master: a marca (círculo de 44 px ou pílula com
 * texto), o pausar, e o retângulo visível. Margem de 4 px em volta de cada uma.
 */
export function mobileBoxes(W, H, { crop = MOBILE.crop, marca = "simbolo" } = {}) {
  const v = mobileView(W, H, crop);
  const box = (u0, v0, u1, v1) => {
    const a = v.toM(u0, v0);
    const b = v.toM(u1, v1);
    return { x0: a.x, y0: a.y, x1: b.x, y1: b.y };
  };
  const pill = W <= 640 ? 157 : 165; // 11 + marca 22 + 10 + "Restaurant OS" (13/15 px) + 14
  return {
    view: v,
    visible: box(0, 0, W, H),
    marca: marca === "simbolo" ? box(20, 20, 72, 72) : box(16, 16, 20 + pill + 4, 68),
    pausar: box(W - 72, 20, W - 20, 72),
  };
}

/** Tamanhos reais medidos (largura × altura da faixa) e o que cada um representa. */
export const MOBILE_SIZES = Object.freeze([
  { W: 360, H: 200, nome: "Android comum" },
  { W: 375, H: 200, nome: "iPhone 12 mini/13 mini" },
  { W: 390, H: 200, nome: "iPhone 12–15" },
  { W: 393, H: 200, nome: "Pixel 7/8, iPhone 15 Pro" },
  { W: 412, H: 200, nome: "Pixel / Galaxy" },
  { W: 414, H: 200, nome: "iPhone 11 / XR" },
  { W: 430, H: 200, nome: "iPhone Pro Max" },
  { W: 600, H: 200, nome: "dobrável aberto / janela" },
  { W: 640, H: 200, nome: "limite da faixa de 200" },
  { W: 744, H: 240, nome: "iPad mini em pé" },
  { W: 820, H: 240, nome: "iPad Air em pé" },
  { W: 375, H: 140, nome: "iPhone SE (tela baixa)" },
  { W: 390, H: 140, nome: "Android com barras (tela baixa)" },
]);

/** Compatibilidade: as três faixas. */
export const MOBILE_STRIPS = Object.freeze([240, 200, 140]);
