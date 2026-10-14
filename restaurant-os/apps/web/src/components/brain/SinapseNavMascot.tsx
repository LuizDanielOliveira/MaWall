import { createElement } from "react";
import { SinapseMascot } from "./SinapseMascot";
import { useSinapseMascotStatus } from "./sinapse-mascot-status";

/*
 * O MASCOTE COMPACTO DO MENU.
 *
 * Escuta o estado que o chat publica (pensando, respondendo, feito, erro) e os
 * eventos do proprio botao que o contem: ponteiro, foco do teclado e clique.
 * Nao muda o nome acessivel nem o destino do botao, e nao sai da caixa do
 * icone. Movimento menor que o do centro: a variante `sidebar` do arquivo e
 * uma intensidade mais baixa para o ponteiro.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
export function SinapseNavMascot() {
  const status = useSinapseMascotStatus();
  return createElement(SinapseMascot, { variant: "sidebar", status, intensity: 0.6 });
}
