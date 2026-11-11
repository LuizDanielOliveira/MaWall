/*
 * ONDE O MENU FLUTUANTE FICA (critico A, M3).
 *
 * As contas em coordenadas da janela, puras para o teste. O `PopFrame` mede o
 * gatilho, o menu e a caixa (o modal, cortado pela janela) e converte o
 * resultado para o bloco que contem o menu. Comentario sem acento (catraca de
 * i18n).
 */

export type PopRect = { left: number; top: number; right: number; bottom: number };

/** Margem do menu ate a borda da caixa. */
export const POP_EDGE = 8;
/** Distancia entre o gatilho e o menu. */
export const POP_GAP = 6;

/** A caixa do menu: o modal cortado pela janela, com a margem; sem modal, a janela. */
export function popBox(frame: PopRect | null, view: { width: number; height: number }): PopRect {
  return {
    left: Math.max(frame?.left ?? 0, 0) + POP_EDGE,
    top: Math.max(frame?.top ?? 0, 0) + POP_EDGE,
    right: Math.min(frame?.right ?? view.width, view.width) - POP_EDGE,
    bottom: Math.min(frame?.bottom ?? view.height, view.height) - POP_EDGE,
  };
}

/**
 * Alinhado pela direita do gatilho (sem lugar, pela esquerda) e embaixo dele
 * (sem lugar, em cima), e sempre dentro da caixa: o menu nunca sai do modal.
 */
export function popPlacement(anchor: PopRect, size: { width: number; height: number }, box: PopRect) {
  let left = anchor.right - size.width;
  if (left < box.left) left = anchor.left;
  left = Math.min(Math.max(left, box.left), Math.max(box.left, box.right - size.width));
  let top = anchor.bottom + POP_GAP;
  if (top + size.height > box.bottom) top = anchor.top - size.height - POP_GAP;
  top = Math.min(Math.max(top, box.top), Math.max(box.top, box.bottom - size.height));
  return { left, top };
}
