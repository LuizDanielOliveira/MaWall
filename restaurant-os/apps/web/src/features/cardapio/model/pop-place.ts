/*
 * ONDE O MENU FLUTUANTE FICA: copia das contas puras de
 * `features/novo-pedido/ui/pop-place.ts` (sem dependencia entre telas).
 * Coordenadas da janela.
 * Comentario sem acento (catraca de i18n).
 */

export type PopRect = { left: number; top: number; right: number; bottom: number };

export const POP_EDGE = 8;
export const POP_GAP = 6;

export function popBox(view: { width: number; height: number }): PopRect {
  return { left: POP_EDGE, top: POP_EDGE, right: view.width - POP_EDGE, bottom: view.height - POP_EDGE };
}

/** Embaixo do gatilho e alinhado pela esquerda dele; sem lugar, em cima; sempre dentro da janela. */
export function popPlacement(anchor: PopRect, size: { width: number; height: number }, box: PopRect) {
  let left = anchor.left;
  left = Math.min(Math.max(left, box.left), Math.max(box.left, box.right - size.width));
  let top = anchor.bottom + POP_GAP;
  if (top + size.height > box.bottom) top = anchor.top - size.height - POP_GAP;
  top = Math.min(Math.max(top, box.top), Math.max(box.top, box.bottom - size.height));
  return { left, top };
}
