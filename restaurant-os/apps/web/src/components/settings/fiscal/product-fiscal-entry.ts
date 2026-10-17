import { withFiscalLocale } from "./fiscal-locale";
import { ProductFiscalPanel } from "./ProductFiscalPanel";

/**
 * A ENTRADA SOB DEMANDA do painel fiscal do produto (nota fiscal, passo F1).
 *
 * O inspetor do cardapio busca ESTE modulo por `import()`, e e aqui (no chunk
 * lazy, e nao no inspetor) que o texto fiscal e pedido junto com o painel: o
 * `lazy` so resolve quando os dois chegam, entao o painel nunca pinta chave
 * crua. O inspetor fica sem import estatico do i18n — o cardapio nao ganha
 * dependencia nova na abertura.
 */
export const loadProductFiscalPanel = withFiscalLocale(() =>
  Promise.resolve({ default: ProductFiscalPanel }),
);
