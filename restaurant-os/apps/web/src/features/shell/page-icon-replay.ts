/*
 * A PLACA DO TITULO TOCA DE NOVO (29/11/2026).
 *
 * A placa da barra de cima (`.app-page-icon`) toca o gesto do icone da secao
 * uma vez por montagem (`shell-icon-motion.css`, a dobra do livro no
 * Cardapio). Quando uma tela quer repetir o gesto num evento real (o Cardapio
 * abre um produto e a pagina vira), ela chama `replayPageIcon()`: a casca
 * ouve o evento e remonta so a placa, nunca o titulo.
 *
 * Nao toca no modo leve (`html[data-ros-power="lite"]`, o Mac Intel do dono)
 * nem com movimento reduzido: ali a placa fica parada.
 * Comentario sem acento (catraca de i18n).
 */

import { PAGE_ICON_REPLAY_EVENT } from "./page-icon-replay-event";

export { PAGE_ICON_REPLAY_EVENT };

export function replayPageIcon(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  if (document.documentElement.getAttribute("data-ros-power") === "lite") return;
  if (typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  window.dispatchEvent(new Event(PAGE_ICON_REPLAY_EVENT));
}
