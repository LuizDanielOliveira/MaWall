import { retryableLazyComponent } from "../../../../lib/retryable-lazy";

/*
 * Complementos chega sob demanda, num pedaco proprio.
 * Comentario sem acento (catraca de i18n).
 */
export const ComplementosPlaceLazy = retryableLazyComponent(() => import("./ComplementosPlace"));
