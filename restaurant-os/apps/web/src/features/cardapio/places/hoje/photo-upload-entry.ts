import { retryableLazyComponent } from "../../../../lib/retryable-lazy";

/*
 * O envio de foto da fila "Sem foto" e o da tela de antes
 * (`ProductMediaUpload`), sob demanda: Hoje mora no pedaco da casca e so paga
 * os bytes do envio quando a fila tem produto sem foto.
 * Comentario sem acento (catraca de i18n).
 */
export const PhotoUploadLazy = retryableLazyComponent(() =>
  import("../../../../components/menu/ProductMediaUpload").then((module) => ({ default: module.ProductMediaUpload })),
);
