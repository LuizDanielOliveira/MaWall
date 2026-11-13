import type { KeyboardEvent } from "react";

/*
 * AS SETAS PELO VIZINHO MAIS PERTO (prototipo v4): num quadro de colunas de
 * alturas diferentes (blocos do "Tudo", linha recolhida), a seta vai para o
 * item mais perto na direcao, nao para o "proximo da lista". Uma parada de Tab
 * por grupo (tabindex roving). Home/End: o primeiro e o ultimo.
 * Comentario sem acento (catraca de i18n).
 */

const DIRS: Record<string, [number, number]> = {
  ArrowDown: [0, 1],
  ArrowUp: [0, -1],
  ArrowRight: [1, 0],
  ArrowLeft: [-1, 0],
};

type Rect = { left: number; top: number; width: number; height: number };

/**
 * O vizinho na direcao: o que esta a frente (mais de 2 px) com a menor
 * distancia ao longo + 3x a de lado. Sem nenhum a frente, -1.
 */
export function nearestIndex(rects: readonly Rect[], from: number, dir: [number, number]) {
  const r0 = rects[from];
  if (!r0) return -1;
  const cx = r0.left + r0.width / 2;
  const cy = r0.top + r0.height / 2;
  let best = -1;
  let score = Infinity;
  rects.forEach((rect, index) => {
    if (index === from) return;
    const dx = rect.left + rect.width / 2 - cx;
    const dy = rect.top + rect.height / 2 - cy;
    const along = dx * dir[0] + dy * dir[1];
    if (along <= 2) return;
    const across = Math.abs(dx * dir[1]) + Math.abs(dy * dir[0]);
    const value = along + across * 3;
    if (value < score) {
      score = value;
      best = index;
    }
  });
  return best;
}

/** As setas dentro do grupo `event.currentTarget` (itens marcados com `data-rv`). */
export function roveNearest(event: KeyboardEvent<HTMLElement>) {
  const dir = DIRS[event.key];
  if (!dir && event.key !== "Home" && event.key !== "End") return false;
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-rv]")];
  // So os desenhados; sem nenhuma caixa medida (jsdom), todos, na ordem da lista.
  const drawn = all.filter((item) => item.getClientRects().length > 0);
  const items = drawn.length ? drawn : all;
  const index = items.indexOf(document.activeElement as HTMLElement);
  if (index < 0) return false;
  event.preventDefault();
  let next: number;
  if (event.key === "Home") next = 0;
  else if (event.key === "End") next = items.length - 1;
  else {
    next = nearestIndex(
      items.map((item) => item.getBoundingClientRect()),
      index,
      dir,
    );
    // Sem vizinho medido (sem caixa: jsdom) ou na borda: o da lista na direcao.
    if (next < 0) next = Math.max(0, Math.min(items.length - 1, index + (dir[0] + dir[1] > 0 ? 1 : -1)));
  }
  items.forEach((item, position) => {
    item.tabIndex = position === next ? 0 : -1;
  });
  items[next].focus({ preventScroll: true });
  return true;
}
