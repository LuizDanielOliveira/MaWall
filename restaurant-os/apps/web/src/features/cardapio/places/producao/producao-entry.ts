import { retryableLazyComponent } from "../../../../lib/retryable-lazy";

/*
 * Producao chega sob demanda, num pedaco proprio.
 * Comentario sem acento (catraca de i18n).
 */
export const ProducaoPlaceLazy = retryableLazyComponent(() => import("./ProducaoPlace"));
