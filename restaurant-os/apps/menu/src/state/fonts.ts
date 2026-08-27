/**
 * AS FONTES ANTES DO CONTEÚDO — a defesa de CLS que nenhum skeleton resolve.
 *
 * As duas famílias da loja chegam por `@font-face` com `font-display: swap`:
 * o navegador pinta o texto na fonte reserva e TROCA quando o arquivo chega.
 * A troca re-metrifica cada linha, e onde uma linha cruza a fronteira de
 * quebra a página inteira se move sem nenhum gesto do cliente. Medido pelo
 * gate de navegador em 360px: o prazo de preparo do cabeçalho saltava 114px
 * de coluna quando a linha desquebrava — 0,125 de CLS numa troca de fonte.
 *
 * A saída não é adivinhar métricas de fallback (`size-adjust` exigiria uma
 * calibração por família e por sistema): é segurar a troca skeleton→conteúdo
 * até as fontes assentarem. O skeleton é feito de barras — quase não tem
 * texto — então a troca de fonte nele não move nada; e o conteúdo real nasce
 * DIRETO nas métricas finais, sem segunda pintura.
 *
 * O teto existe porque fonte é rede: numa conexão lenta o cardápio não pode
 * esperar a tipografia. Estourado o teto, o conteúdo entra na fonte reserva e
 * a troca posterior volta a ser possível — o comportamento de hoje, só que
 * restrito a quem está numa rede em que TUDO já desliza.
 */

/** Rede lenta não segura comida: meio segundo de tipografia é o máximo. */
const FONT_WAIT_CAP_MS = 350;

export function fontsSettled(capMs = FONT_WAIT_CAP_MS): Promise<void> {
  const fonts = (
    document as Document & {
      fonts?: {
        load: (font: string) => Promise<unknown>;
      };
    }
  ).fonts;
  if (!fonts || typeof fonts.load !== 'function') return Promise.resolve();

  // `load()` com a família exata dispara a busca AGORA, em vez de esperar o
  // primeiro glifo pintado — que é tarde demais por definição. Os dois pesos
  // cobrem o que a primeira tela usa: texto corrente e os títulos/preços da
  // display em 700.
  const wanted = [
    '1rem "Hanken Grotesk Variable"',
    '700 1rem "Space Grotesk Variable"',
  ];
  const loading = Promise.all(wanted.map((font) => fonts.load(font))).then(
    () => undefined,
    // Fonte que falhou nunca pode segurar o cardápio: sem ela a reserva é o
    // estado final e não existe troca para esperar.
    () => undefined,
  );
  const cap = new Promise<void>((resolve) => {
    window.setTimeout(resolve, capMs);
  });
  return Promise.race([loading, cap]);
}
