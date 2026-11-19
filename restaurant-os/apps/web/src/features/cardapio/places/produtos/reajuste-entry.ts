import { retryableLazyComponent } from "../../../../lib/retryable-lazy";

/*
 * O dialogo de reajuste chega sob demanda, num pedaco proprio: quem nunca
 * reajusta nao paga os bytes dele.
 * Comentario sem acento (catraca de i18n).
 */
export const ReajusteDialogLazy = retryableLazyComponent(() => import("./ReajusteDialog"));
