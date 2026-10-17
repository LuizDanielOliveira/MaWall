import { withFiscalLocale } from "./fiscal-locale";
import { FiscalBillStrip } from "./FiscalBillStrip";

/**
 * A ENTRADA SOB DEMANDA do quadro da nota dentro da conta (nota fiscal F5).
 *
 * Contas, a mesa e o balcao buscam ESTE modulo por `import()`, e e aqui que o
 * texto fiscal chega junto: o `lazy` so resolve com os dois, entao o quadro
 * nunca pinta chave crua, e nenhuma dessas telas ganha o texto fiscal na
 * abertura.
 */
export const loadFiscalBillStrip = withFiscalLocale(() =>
  Promise.resolve({ default: FiscalBillStrip }),
);
