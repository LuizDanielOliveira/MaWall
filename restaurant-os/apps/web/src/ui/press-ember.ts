import type { PointerEvent as ReactPointerEvent } from "react";

/*
 * BRASA — o toque acende no ponto exato.
 *
 * O botao (e qualquer superficie que opte por `usePressEmber`) recebe duas
 * variaveis CSS com a posicao do ponteiro em porcentagem do proprio retangulo
 * e a classe `is-pressed` enquanto o botao estiver apertado. O CSS
 * (`.ds-btn::after` em ui/components.css) desenha um circulo suave nessa
 * posicao e o apaga sozinho quando a classe sai: a animacao e toda do
 * compositor (opacity), o JS so mede uma vez por toque.
 *
 * Por que nao `:active`: ele nao sabe ONDE o dedo esta. E por que nao um
 * `ripple` de Material: o ripple cresce e viaja; a brasa acende parada e se
 * apaga — e a assinatura do sistema, nao uma citacao.
 *
 * Sem estado React: o toque e resolvido no proprio elemento, entao 58 botoes
 * numa tela nao ganham 58 re-renders por clique. Movimento reduzido: a
 * variavel e escrita mesmo assim (e barata) e o CSS decide nao pintar.
 *
 * Comentario sem acento de proposito: a catraca de i18n conta acento em
 * qualquer arquivo de apps/web fora de src/i18n, inclusive comentarios.
 */

export const PRESS_EMBER_CLASS = "is-pressed";

export function igniteEmber(element: HTMLElement, clientX: number, clientY: number) {
  const rect = element.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    element.style.setProperty(
      "--ros-press-x",
      `${(((clientX - rect.left) / rect.width) * 100).toFixed(1)}%`,
    );
    element.style.setProperty(
      "--ros-press-y",
      `${(((clientY - rect.top) / rect.height) * 100).toFixed(1)}%`,
    );
  }
  element.classList.add(PRESS_EMBER_CLASS);
  const view = element.ownerDocument.defaultView;
  if (!view) return;
  const release = () => {
    element.classList.remove(PRESS_EMBER_CLASS);
    view.removeEventListener("pointerup", release);
    view.removeEventListener("pointercancel", release);
  };
  view.addEventListener("pointerup", release);
  view.addEventListener("pointercancel", release);
}

/** Handler de `onPointerDown` para elementos que acendem a brasa ao toque. */
export function emberPointerDown<T extends HTMLElement>(
  event: ReactPointerEvent<T>,
) {
  // Botao secundario/direito nao e um toque de acao.
  if (event.button !== 0) return;
  igniteEmber(event.currentTarget, event.clientX, event.clientY);
}
