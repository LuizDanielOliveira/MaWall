import { retryableLazyComponent } from "../../../../lib/retryable-lazy";

/*
 * O envio de foto da fila "Sem foto" (`PhotoQuick`, sobre o mesmo envio da
 * tela de antes), sob demanda: Hoje mora no pedaco da casca e so paga os
 * bytes do envio quando a fila tem produto sem foto.
 * Comentario sem acento (catraca de i18n).
 */
export const PhotoUploadLazy = retryableLazyComponent(() => import("./PhotoQuick"));
