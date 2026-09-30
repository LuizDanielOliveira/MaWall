/**
 * O EMPURRAO DE ASSENTAMENTO DO iOS.
 *
 * As capturas de producao (28/08) mostram a pill da sacola, o toast de
 * desfazer e o rodape do checkout PENDURADOS no meio da tela, com conteudo
 * visivel por baixo. Nao e CSS: `position: fixed` esta certo e o desktop
 * nunca reproduz. E o Safari do iOS — ao fechar o teclado ou recolher a
 * barra de endereco, ele restaura o visual viewport sem repintar os
 * elementos fixos, que ficam onde o viewport ANTIGO os deixou ate o proximo
 * scroll.
 *
 * A saida e forcar uma repintura dos fixos quando o visual viewport muda de
 * tamanho: alternar `will-change` promove/despromove a camada do compositor
 * e obriga o navegador a reposicionar. Nenhum pixel muda em navegador sao —
 * o empurrao e invisivel por definicao.
 *
 * Vive fora do React de proposito: os fixos moram em arvores diferentes
 * (cardapio, checkout, acompanhamento) e um hook por tela seria a mesma
 * logica quatro vezes.
 */

/** Os fixos de rodape da loja — os que as capturas mostram pendurados. */
const FIXED_SELECTORS = '.shop-orderbar, .shop-tabbar, .shop-bar, .shop-undo, .shop-trkfooter';

export function installViewportSettle(): () => void {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};

  let frame = 0;
  const nudge = () => {
    if (frame) return;
    frame = window.requestAnimationFrame(() => {
      frame = 0;
      const fixed = document.querySelectorAll<HTMLElement>(FIXED_SELECTORS);
      for (const el of fixed) el.style.willChange = 'transform';
      window.requestAnimationFrame(() => {
        for (const el of fixed) el.style.willChange = '';
      });
    });
  };

  viewport.addEventListener('resize', nudge);
  viewport.addEventListener('scroll', nudge);
  return () => {
    viewport.removeEventListener('resize', nudge);
    viewport.removeEventListener('scroll', nudge);
    if (frame) window.cancelAnimationFrame(frame);
  };
}
