import { retryableLazyComponent } from "../../../lib/retryable-lazy";

/*
 * A busca universal (Ctrl K) num pedaco proprio: so chega quando a pessoa
 * abre a busca pela primeira vez.
 * Comentario sem acento (catraca de i18n).
 */
export const CommandPaletteLazy = retryableLazyComponent(() => import("./CommandPalette"));
