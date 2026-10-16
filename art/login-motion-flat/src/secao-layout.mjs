/**
 * Composto de SEÇÃO: como um quadro do filme fica dentro da seção do site medida em
 * art/site-motions/secoes.json (00-secoes.md). Usado pelo palco (vistas "Seção …",
 * ao vivo) e por review/secao.mjs (PNG).
 *
 * A captura da seção é cortada em duas faixas: tudo até o fim da caixa do filme e tudo
 * abaixo do visual atual, puxado para cima quando a caixa recomendada é mais baixa que o
 * visual de hoje (no tablet e no celular os painéis viram uma caixa de proporção fixa: o
 * resto da seção sobe, como sobe no site). A caixa é pintada com o fundo da seção e o
 * filme entra nela com o enquadramento recomendado (cover = xMidYMid slice; contain =
 * meet). Na jornada em desktop, o composto é a TELA com o palco preso (palcoPreso).
 *
 * Neutro de ambiente; os caminhos das capturas são relativos a art/site-motions.
 */

/** Vistas medidas de uma seção (`secoes.json` → secoes[chave]). */
export const vistasDe = (sec) => Object.keys(sec?.vistas || {});

/**
 * → { width, height, scale, bg, fit, box: {x,y,w,h}, slices: [{ src, x, y, w, h, dy, imgW, imgH }], label }
 * px CSS da seção (ou da tela, no palco preso); `scale` = densidade da captura (2 no tablet e no celular).
 */
export function sectionComposite(sec, vista) {
  const v = sec.vistas[vista];
  if (!v) throw new Error(`vista ${vista} não medida (há: ${vistasDe(sec).join(", ")})`);
  const fit = String(v.enquadramento?.fit || sec.fit || "cover").startsWith("contain") ? "contain" : "cover";
  const scale = v.escalaCaptura || 1;
  if (v.palcoPreso?.captura) {
    const [W, H] = vista.split("x").map(Number);
    const b = v.palcoPreso.palcoNaTela;
    return { width: W, height: H, scale, bg: sec.bg, fit, box: { x: b.x, y: b.y, w: b.w, h: b.h }, slices: [{ src: v.palcoPreso.captura, x: 0, y: 0, w: W, h: H, dy: 0, imgW: W, imgH: H }], label: `${vista} · palco preso (a tela)` };
  }
  const S = v.secao;
  const e = v.espaco;
  const c = v.caixaRecomendada || e;
  const top = e.y + c.h;
  const below = e.y + e.h;
  return {
    width: S.w,
    height: Math.round(S.h - (e.h - c.h)),
    scale,
    bg: sec.bg,
    fit,
    box: { x: e.x, y: e.y, w: c.w, h: c.h },
    slices: [
      { src: v.captura, x: 0, y: 0, w: S.w, h: top, dy: 0, imgW: S.w, imgH: S.h },
      ...(S.h > below ? [{ src: v.captura, x: 0, y: below, w: S.w, h: S.h - below, dy: top, imgW: S.w, imgH: S.h }] : []),
    ],
    label: `${vista} · caixa ${Math.round(c.w)} × ${Math.round(c.h)} (${c.de || "o espaço medido"})`,
  };
}

/** preserveAspectRatio do filme na caixa. */
export const aspectOf = (fit) => (fit === "contain" ? "xMidYMid meet" : "xMidYMid slice");

/**
 * HTML do composto (posição absoluta, px CSS). `url(src)` resolve o caminho de uma captura;
 * `filmHtml` é o <svg> do quadro (ou um <div id> que o palco preenche).
 */
export function compositeHtml(comp, { url, filmHtml, outline = false }) {
  const slice = (s) =>
    `<div style="position:absolute;left:0;top:${s.dy}px;width:${s.w}px;height:${s.h}px;background:url('${url(s.src)}') ${-s.x}px ${-s.y}px / ${s.imgW}px ${s.imgH}px no-repeat"></div>`;
  const b = comp.box;
  return (
    `<div style="position:relative;width:${comp.width}px;height:${comp.height}px;overflow:hidden;background:${comp.bg}">` +
    comp.slices.map(slice).join("") +
    `<div style="position:absolute;left:${b.x}px;top:${b.y}px;width:${b.w}px;height:${b.h}px;background:${comp.bg};overflow:hidden${outline ? ";outline:1px dashed rgba(195,60,24,.6)" : ""}">${filmHtml}</div>` +
    `</div>`
  );
}
