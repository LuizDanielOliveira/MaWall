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

let liveTimer = 0;

/**
 * O gesto engolido pelas travas (o 2o toque, o Enter dentro da janela): o
 * balanco da casa e, para quem usa leitor de tela, o motivo na regiao
 * invisivel `#np-guard-live` (aria-live polite, a frase vem traduzida no
 * `data-msg` dela). A regiao esvazia sozinha (C7).
 */
export function swallowed(target: Element | null | undefined) {
  nudge(target);
  const live = document.getElementById("np-guard-live");
  if (!live) return;
  // Esvazia ANTES de escrever: dois gestos engolidos seguidos escreveriam o
  // mesmo texto, e alguns leitores nao repetem um anuncio igual.
  live.textContent = "";
  window.clearTimeout(liveTimer);
  window.setTimeout(() => {
    live.textContent = live.getAttribute("data-msg") ?? "";
  }, 50);
  liveTimer = window.setTimeout(() => {
    live.textContent = "";
  }, 2_500);
}
