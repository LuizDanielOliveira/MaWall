/**
 * QUANDO UM AQUECIMENTO ESPECULATIVO PODE ACONTECER.
 *
 * Aquecer chunk e baixar codigo que NINGUEM PEDIU AINDA. Feito na hora certa,
 * ele troca a espera do primeiro clique por rede ociosa; feito enquanto a rota
 * que a pessoa de fato abriu ainda esta carregando, ele vira peso — a tela que
 * ela esta olhando disputa banda com telas que ela talvez nunca abra.
 *
 * O relogio ja provou ser o gatilho errado DUAS vezes, e as duas com numero:
 *
 *   - `/login` (App.tsx): um `requestIdleCallback` de ~1 s caia dentro da
 *     janela em que o gate de navegador amostra a transferencia e cobrava ~68 kB
 *     do teto daquela rota (medido: 742.804 > 716.800).
 *   - Painel (OperationalDashboard.tsx): `requestIdleCallback(..., 1_800)` com
 *     queda para `setTimeout(900)` aquecia Cozinha e Pedidos em TODA rota `/app`
 *     — 34 chunks, 70.145 bytes de transferencia — e por isso `/app/delivery`
 *     (413.642) e `/app/integrations` (420.271) estouravam o teto de 409.600
 *     mostrando duas telas que nao contem nada daquele codigo.
 *
 * O gatilho certo e o PRIMEIRO GESTO REAL. Ele acontece em segundos, muito
 * antes de qualquer troca de tela, e por definicao fora do carregamento.
 *
 * `keydown` NAO entra na lista: a auditoria de foco do gate de navegador
 * percorre a tela com Tab antes de amostrar o desempenho, e um gatilho de
 * teclado devolveria o aquecimento inteiro para dentro do orcamento — que e
 * exatamente o defeito que este modulo existe para impedir.
 */
export const WARM_GESTURES = Object.freeze(["pointerdown", "input"]);

/**
 * Executa `warm` no primeiro gesto do usuario e nunca mais.
 *
 * Captura (`true`) para que um `stopPropagation` de qualquer superficie no meio
 * do caminho nao apague o aquecimento em silencio. Devolve a funcao de
 * cancelamento que o efeito do React precisa: sem ela, trocar de secao deixaria
 * ouvintes vivos apontando para um contexto velho.
 *
 * @param {EventTarget} target
 * @param {() => void} warm
 * @returns {() => void}
 */
export function warmOnFirstGesture(target, warm) {
  let done = false;

  function stop() {
    for (const gesture of WARM_GESTURES) {
      target.removeEventListener(gesture, run, true);
    }
  }

  function run() {
    if (done) return;
    done = true;
    stop();
    warm();
  }

  for (const gesture of WARM_GESTURES) {
    target.addEventListener(gesture, run, true);
  }

  return stop;
}
