/*
 * A instancia PADRAO do i18next (a tecnica de `novo-pedido-locale.ts`): o
 * texto da caixa do gerente chega com ela, nunca no nucleo nem na rota.
 */
import i18n from "i18next";

let pending: Promise<void> | null = null;

export function ensureManagerApprovalLocale(): Promise<void> {
  pending ??= Promise.all([
    import("../../i18n/locales/parts/pt-BR.managerApproval"),
    import("../../i18n/locales/parts/en-US.managerApproval"),
  ])
    .then(([ptBR, enUS]) => {
      i18n.addResourceBundle("pt-BR", "translation", ptBR.default, true, true);
      i18n.addResourceBundle("en-US", "translation", enUS.default, true, true);
    })
    .catch((error: unknown) => {
      pending = null;
      throw error;
    });
  return pending;
}
