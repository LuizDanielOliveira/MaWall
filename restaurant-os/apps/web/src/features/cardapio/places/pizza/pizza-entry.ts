import { retryableLazyComponent } from "../../../../lib/retryable-lazy";

/*
 * Pizza meio a meio chega sob demanda, num pedaco proprio.
 * Comentario sem acento (catraca de i18n).
 */
export const PizzaPlaceLazy = retryableLazyComponent(() => import("./PizzaPlace"));
