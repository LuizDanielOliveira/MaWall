// Importa a FOLHA, e nao o barril `index.js`.
//
// O `index.js` reexporta o catalogo e os procedimentos, entao pedir uma unica
// bandeira por ele arrastava 90 KiB brutos de conteudo de ajuda para qualquer
// chunk que tocasse este arquivo. Este modulo e usado por `OperationalDashboard`
// e por `StandaloneHelpEntry`, que estao no caminho quente.
//
// E a folha e `flags.js`, nao `inventory.js` (09/10/2026): o inventario e
// dividido com o chunk da Ajuda, e o empacotador nao parte modulo — pedir a
// bandeira por ele levava o inventario inteiro (~1,9 KB transferidos) para o
// fecho estatico de TODA rota do painel.
import { HELP_CENTER_FLAG } from "../../../../../packages/help-catalog/dist/flags.js";

export function enabledHelpFlags(enabled: boolean): readonly string[] {
  return enabled ? [HELP_CENTER_FLAG] : [];
}
