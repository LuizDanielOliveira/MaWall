import { retryableLazyComponent } from "../../../lib/retryable-lazy";

/*
 * O PAINEL FISCAL DO PRODUTO, o mesmo do Cardapio de antes, sob demanda e com
 * o texto fiscal junto (`product-fiscal-entry`). So carrega quando alguem abre
 * o atalho na pagina do produto.
 * Comentario sem acento (catraca de i18n).
 */
export const ProductFiscalLazy = retryableLazyComponent(() =>
  import("../../../components/settings/fiscal/product-fiscal-entry").then((module) => module.loadProductFiscalPanel()),
);
