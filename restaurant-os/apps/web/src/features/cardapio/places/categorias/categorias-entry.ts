import { retryableLazyComponent } from "../../../../lib/retryable-lazy";

/*
 * Categorias chega sob demanda, num pedaco proprio.
 * Comentario sem acento (catraca de i18n).
 */
export const CategoriasPlaceLazy = retryableLazyComponent(() => import("./CategoriasPlace"));
