import { ensureLocalePart } from "../../../i18n";
import { retryableLazyComponent } from "../../../lib/retryable-lazy";

/*
 * A pagina do produto chega sob demanda, num pedaco proprio: a lista de
 * Produtos abre sem pagar os bytes do editor. Junto, a parte "inventory" do
 * catalogo: a ficha tecnica embutida (a de sempre) fala por ela; o `lazy` so
 * resolve com o texto ja registrado (nunca chave crua, nem na ficha).
 * Comentario sem acento (catraca de i18n).
 */
export const ProductPageLazy = retryableLazyComponent(() =>
  Promise.all([import("./ProductPage"), ensureLocalePart("inventory")]).then(([module]) => module),
);
