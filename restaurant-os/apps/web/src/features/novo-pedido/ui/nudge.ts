/*
 * O sinal da casa para um toque que nao valeu (o mesmo `np-nudge` da
 * montagem): o elemento balanca no lugar, sem toast e sem texto novo.
 * Comentario sem acento (catraca de i18n).
 */
export function nudge(target: Element | null | undefined) {
  if (!(target instanceof HTMLElement)) return;
  target.classList.remove("np-nudge");
  void target.offsetWidth;
  target.classList.add("np-nudge");
  window.setTimeout(() => target.classList.remove("np-nudge"), 260);
}
