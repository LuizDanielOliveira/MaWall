/**
 * A CALHA DA BARRA DE ROLAGEM, QUANDO UMA TELA A TIRA (12/10/2026).
 *
 * A casca reserva a calha no `html` (`scrollbar-gutter: stable`, styles.css)
 * para a pagina nao pular quando a barra aparece. Telas que ocupam a janela e
 * nao rolam por fora (a Sinapse, Entregas) tiram a calha por atributo no
 * `html`, e ela deixava de ser uma faixa vazia de ~12px na direita.
 *
 * So que a barra do topo cresce junto, e os botoes da direita pulavam 12px a
 * cada troca de tela. Esta funcao mede a calha ANTES de ela sair (a largura da
 * janela menos a CAIXA do `html`) e publica o valor em `--ros-gutter-comp`,
 * que a barra soma ao respiro da direita (operations-shell-v2.css). Com barra
 * de rolagem sobreposta (macOS no Firefox), a calha mede 0 e nada muda.
 *
 * A caixa, e nao `clientWidth`: no Chromium o `clientWidth` do `html` ignora a
 * calha reservada enquanto nao ha barra visivel (mede 1919 numa janela de 1919
 * com 12px reservados), e a compensacao saia zero (medido em 12/10/2026).
 *
 * O teto de 24px e so protecao: uma barra de rolagem real tem 12px aqui (e ate
 * 17px no Windows sem o estilo da casca); qualquer diferenca maior nao e calha
 * (zoom de pinca num tablet, por exemplo) e nao pode empurrar a barra.
 *
 * Chame antes de colocar o atributo que tira a calha; devolve a limpeza.
 */
export function publishGutterCompensation(root: HTMLElement): () => void {
  const measured = window.innerWidth - root.getBoundingClientRect().width;
  const gutter = measured > 24 ? 0 : Math.max(0, Math.round(measured));
  root.style.setProperty("--ros-gutter-comp", `${gutter}px`);
  return () => {
    root.style.removeProperty("--ros-gutter-comp");
  };
}
