/**
 * AS RESPOSTAS QUE CHEGAM NO MESMO QUADRO VIRAM UM RENDER SO (04/10/2026,
 * rodada 3 da lisura do painel no Mac Intel).
 *
 * POR QUE EXISTE. O react-query avisa os componentes de cada resposta num
 * `setTimeout(0)` proprio. Na abertura do painel chegam de uma vez as mesas,
 * a Cozinha, o Bar, os alertas, o caixa e as entregas — e cada aviso virava um
 * render inteiro do painel (o `useSyncExternalStore` do react-query renderiza
 * sincrono, sem fatiar). No Mac Intel emulado (CPU 4x) eram 2 a 4 renders de
 * 60-170 ms seguidos, a maior parte do tempo bloqueado da abertura fria
 * (auditoria/desktop-mac-20261004-desempenho/lisura-painel.md, "Fora do
 * orcamento"; rodada3/A.md).
 *
 * O QUE FAZ. Junta os avisos ate o proximo quadro: tudo que chegou antes do
 * navegador pintar entra num render so, logo antes da pintura. Ninguem ve a
 * diferenca — o dado nunca aparece mais tarde que o quadro em que apareceria —,
 * so deixam de existir os renders intermediarios que nenhum quadro mostrava.
 *
 * O QUE NAO PODE ACONTECER, e por isso:
 * - ABA OU JANELA ESCONDIDA nao tem quadro (o `requestAnimationFrame` para).
 *   O aviso de pedido novo da loja toca som e a impressao automatica imprime
 *   com o painel escondido: escondida, o aviso sai no `setTimeout(0)` de
 *   sempre;
 * - QUADRO ESTRANGULADO (janela coberta, economia de energia): o teto
 *   `maxWaitMs` solta o aviso mesmo sem quadro;
 * - UM AVISO QUE LANCA ERRO nao leva os outros junto: cada um roda isolado e o
 *   erro sobe sozinho, como subia no `setTimeout` proprio de antes.
 */

/**
 * @param {{
 *   win?: {
 *     document?: { visibilityState?: string },
 *     requestAnimationFrame?: (callback: () => void) => number,
 *     cancelAnimationFrame?: (handle: number) => void,
 *     setTimeout: (callback: () => void, ms?: number) => unknown,
 *     clearTimeout: (handle: unknown) => void,
 *   },
 *   maxWaitMs?: number,
 * }} [options]
 * @returns {(callback: () => void) => void}
 */
export function createFrameNotifyScheduler(options = {}) {
  const win = options.win ?? globalThis;
  const maxWaitMs = options.maxWaitMs ?? 50;
  /** @type {Array<() => void>} */
  let queue = [];
  let armed = false;
  /** @type {number | null} */
  let frame = null;
  /** @type {unknown} */
  let timer = null;

  const flush = () => {
    if (!armed) return;
    armed = false;
    if (frame !== null) win.cancelAnimationFrame?.(frame);
    if (timer !== null) win.clearTimeout(timer);
    frame = null;
    timer = null;
    const run = queue;
    queue = [];
    for (const callback of run) {
      try {
        callback();
      } catch (error) {
        // Sobe como subia antes (erro nao tratado de uma tarefa propria), sem
        // impedir os avisos seguintes deste quadro.
        win.setTimeout(() => {
          throw error;
        }, 0);
      }
    }
  };

  return (callback) => {
    queue.push(callback);
    if (armed) return;
    armed = true;
    const visible = win.document?.visibilityState === "visible";
    if (visible && typeof win.requestAnimationFrame === "function") {
      frame = win.requestAnimationFrame(flush);
      timer = win.setTimeout(flush, maxWaitMs);
    } else {
      timer = win.setTimeout(flush, 0);
    }
  };
}
