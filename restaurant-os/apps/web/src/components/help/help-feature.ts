// Importa a FOLHA, e nao o barril `index.js`.
//
// `inventory.ts` nao importa nada — e so uma lista de constantes. O `index.js`,
// ao contrario, reexporta o catalogo e os procedimentos, entao pedir uma unica
// bandeira por ele arrastava 90 KiB brutos de conteudo de ajuda para qualquer
// chunk que tocasse este arquivo. Este modulo e usado por `OperationalDashboard`
// e por `StandaloneHelpEntry`, que estao no caminho quente.
import { HELP_CENTER_FLAG } from "../../../../../packages/help-catalog/dist/inventory.js";

export function enabledHelpFlags(enabled: boolean): readonly string[] {
  return enabled ? [HELP_CENTER_FLAG] : [];
}
