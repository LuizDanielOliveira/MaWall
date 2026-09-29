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

export function igniteEmber(
  element: HTMLElement,
  clientX: number,
  clientY: number,
) {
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

/*
 * O TOQUE PINTA ANTES DO TRABALHO (29/09/2026, V3-PER01 / V2-P04).
 *
 * O tratador do toque muda so o estado LOCAL do elemento tocado (ocupado,
 * rotulo) e empurra o comando para fora dele. Assim o quadro do toque nao
 * espera o trabalho caro que o comando dispara: o re-render da Central
 * inteira e o `mutate` do TanStack Query, cujo aviso de "pendente"
 * re-renderiza a pagina por `useSyncExternalStore` — que nao entra em
 * transicao. Mora ao lado da brasa porque e a mesma promessa (o toque responde
 * no quadro dele), e porque um modulo proprio custava um chunk e uma resposta
 * a mais em `/app/delivery`.
 *
 * `afterPaint(task)`: UMA tarefa nova da fila (MessageChannel). Depois de um
 * toque que sujou a tela, o Chromium pinta o quadro antes das tarefas comuns:
 * no Chromium do bench a mensagem postada no `click` rodou depois do quadro
 * em todas as amostras (experimento e traces de 29/09/2026). Nao e garantia
 * de especificacao — outro navegador pode rodar a tarefa antes do quadro, e
 * ai fica como era antes, nunca pior.
 *
 * Por que nao rAF, nem duas mensagens: as duas coisas atrasam o comando e
 * quebram a folga das provas da Central no jsdom. Uma mensagem so ainda cai
 * dentro do `act` do clique (o `act` cede uma volta do laco do Node, e a porta
 * entrega antes); rAF ou uma segunda mensagem caem no `flush` seguinte, e o
 * planejador abre sem as rotas que a prova espera (delivery-workspace), ou o
 * 409 do Recolher passa dos 10 ms do P18 (delivery-run-dock).
 *
 * A tarefa tem de ser BARATA ela mesma (chamar `mutate`, marcar estado): o
 * render que ela agenda sai numa tarefa seguinte. A porta fecha ao receber: no
 * Node (testes) uma porta aberta segura o processo vivo.
 */
export function afterPaint(task: () => void) {
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    channel.port1.close();
    channel.port2.close();
    task();
  };
  channel.port2.postMessage(null);
}
