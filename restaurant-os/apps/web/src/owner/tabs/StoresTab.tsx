/**
 * Aba Lojas do app do dono. Por enquanto, "chega na proxima etapa".
 *
 * A onda F4 substitui ESTE arquivo inteiro (e so ele): o shell carrega a aba
 * por `import()` proprio (um pedaco por aba) e espera a exportacao `StoresTab`.
 * Texto da area em `i18n/locales/parts/{pt-BR,en-US}.owner*.ts` (o par dela).
 */
import { ComingSoon } from "../ui/ComingSoon";

export function StoresTab() {
  return <ComingSoon tab="lojas" />;
}
