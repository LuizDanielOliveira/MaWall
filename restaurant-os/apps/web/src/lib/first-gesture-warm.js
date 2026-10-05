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
 * O AQUECIMENTO SAI DE DENTRO DO GESTO (04/10/2026).
 *
 * O gatilho continua sendo o primeiro gesto; o que muda e ONDE o trabalho
 * roda. Ele rodava dentro do proprio `pointerdown`, e o primeiro clique de
 * cada abertura do painel pagava o aquecimento antes de ser respondido: o
 * `import()` das secoes, com o preload do Vite procurando e inserindo dezenas
 * de `<link>` no documento, saia do bolso do clique. Medido na bancada do Mac
 * Intel (CPU 4x mais lenta, Retina 2x; auditoria/desktop-mac-20261004-
 * desempenho): 37 a 122 ms SO deste ouvinte no primeiro clique, em todas as
 * telas — o maior pedaco do atraso do "Todos os modulos" (384 ms).
 *
 * Agora o gesto so AGENDA: espera o proximo quadro (o clique pinta primeiro) e
 * entao o primeiro respiro ocioso, com teto de 2 s para nao ficar refem de uma
 * tela que nunca ociosa. Continua sendo segundos antes de qualquer troca de
 * tela, e continua fora da janela de carregamento — o defeito que este modulo
 * existe para impedir nao volta, porque nada aqui dispara sem gesto.
 *
 * Escrito curto de proposito: mora no caminho de TODA rota, e o script de
 * Entregas esta a menos de 1 KiB do teto por rota (check-web-bundle-budget).
 * Sem `requestIdleCallback` (Safari), o `setTimeout` depois do quadro ja tira o
 * trabalho do caminho do clique; o objeto de opcoes vira atraso zero.
 *
 * @param {() => void} work
 */
export function deferPastGesture(work) {
  requestAnimationFrame(() =>
    (globalThis.requestIdleCallback ?? setTimeout)(work, { timeout: 2_000 }),
  );
}

/**
 * Executa `warm` no primeiro gesto do usuario e nunca mais.
 *
 * Captura (`true`) para que um `stopPropagation` de qualquer superficie no meio
 * do caminho nao apague o aquecimento em silencio. Devolve a funcao de
 * cancelamento que o efeito do React precisa: sem ela, trocar de secao deixaria
 * ouvintes vivos apontando para um contexto velho. Cancelar DEPOIS do gesto
 * so larga os ouvintes: o aquecimento ja agendado segue, como seguia quando
 * rodava na hora — o mesmo clique que troca de secao nao pode apaga-lo.
 *
 * @param {EventTarget} target
 * @param {() => void} warm
 * @param {(work: () => void) => void} [schedule] quando rodar o trabalho;
 *   o padrao tira o aquecimento de dentro do gesto (`deferPastGesture`).
 * @param {(event: Event) => boolean} [acceptGesture] filtro local opcional;
 *   false nao consome o primeiro gesto nem remove os ouvintes.
 * @returns {() => void}
 */
export function warmOnFirstGesture(target, warm, schedule = deferPastGesture, acceptGesture) {
  let done = false;

  function stop() {
    for (const gesture of WARM_GESTURES) {
      target.removeEventListener(gesture, run, true);
    }
  }

  function run(event) {
    if (done || (acceptGesture && !acceptGesture(event))) return;
    done = true;
    stop();
    schedule(warm);
  }

  for (const gesture of WARM_GESTURES) {
    target.addEventListener(gesture, run, true);
  }

  return stop;
}
