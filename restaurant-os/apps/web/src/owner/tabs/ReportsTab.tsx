/**
 * Aba Relatorios do app do dono. Por enquanto, "chega na proxima etapa".
 *
 * A onda F5 substitui ESTE arquivo inteiro (e so ele): o shell carrega a aba
 * por `import()` proprio (um pedaco por aba) e espera a exportacao `ReportsTab`.
 * Texto da area em `i18n/locales/parts/{pt-BR,en-US}.owner*.ts` (o par dela).
 */
import { ComingSoon } from "../ui/ComingSoon";

export function ReportsTab() {
  return <ComingSoon tab="relatorios" />;
}
