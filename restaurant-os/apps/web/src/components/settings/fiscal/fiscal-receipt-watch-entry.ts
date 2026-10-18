import { withFiscalLocale } from "./fiscal-locale";
import { FiscalReceiptWatcher } from "./FiscalReceiptWatcher";

/**
 * A ENTRADA SOB DEMANDA do vigia da nota (nota fiscal F5): o painel busca este
 * modulo por `import()` com o texto fiscal junto.
 */
export const loadFiscalReceiptWatcher = withFiscalLocale(() =>
  Promise.resolve({ default: FiscalReceiptWatcher }),
);
