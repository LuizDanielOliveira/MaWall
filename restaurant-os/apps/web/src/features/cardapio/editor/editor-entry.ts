import { retryableLazyComponent } from "../../../lib/retryable-lazy";

/*
 * A pagina do produto chega sob demanda, num pedaco proprio: a lista de
 * Produtos abre sem pagar os bytes do editor.
 * Comentario sem acento (catraca de i18n).
 */
export const ProductPageLazy = retryableLazyComponent(() => import("./ProductPage"));
