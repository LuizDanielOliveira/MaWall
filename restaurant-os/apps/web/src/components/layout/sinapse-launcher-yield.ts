/*
 * O BOTAO FLUTUANTE DA SINAPSE CEDE O CANTO A UMA TELA DE TRABALHO INLINE.
 *
 * Ele ja some sob qualquer camada modal (`data-overlay-open`, publicado pelo
 * dialog-lifecycle) e sob os formularios inline do cardapio
 * (`data-menu-form-open`, ver components/menu/menu-form-shell.ts). Faltava o
 * caso da tela que NAO e camada e NAO e formulario do cardapio, mas vive no
 * canto inferior direito: a aba Loja online de Configuracoes, onde o circulo
 * cobria o "Proximo" do paginador e os botoes de salvar em todas as paginas
 * (relatorio de 01/10/2026, X23; capturas 1440 e 390 da aba).
 *
 * Generico de proposito: quem precisar do canto passa este ref no elemento
 * que existe enquanto a tela esta aberta, e o botao volta sozinho quando o
 * ultimo elemento sai — inclusive na troca de rota, porque e o ciclo de vida
 * do proprio no (cleanup de ref do React 19) que devolve o canto, e nao um
 * efeito que alguem pode esquecer de desfazer.
 *
 * Contagem por shell, e nao booleano: duas telas cedendo ao mesmo tempo nao
 * podem devolver o canto quando so a primeira fecha.
 *
 * `display: none` (operations-shell-v2.css), e nao opacidade: um alvo
 * transparente continua clicavel e continua na ordem de tabulacao.
 */
export const SINAPSE_LAUNCHER_YIELD_ATTRIBUTE = "data-sinapse-yield";

const yielding = new WeakMap<Element, number>();

export function sinapseLauncherYieldRef(node: HTMLElement | null) {
  const shell = node?.closest(".ros-operations-shell");
  if (!shell) return;
  yielding.set(shell, (yielding.get(shell) ?? 0) + 1);
  shell.setAttribute(SINAPSE_LAUNCHER_YIELD_ATTRIBUTE, "");
  return () => {
    const remaining = (yielding.get(shell) ?? 1) - 1;
    if (remaining > 0) {
      yielding.set(shell, remaining);
    } else {
      yielding.delete(shell);
      shell.removeAttribute(SINAPSE_LAUNCHER_YIELD_ATTRIBUTE);
    }
  };
}
