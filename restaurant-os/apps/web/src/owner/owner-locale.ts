import i18n from "../i18n";

/**
 * O TEXTO DO APP DO DONO, fora do nucleo E fora do registro de partes.
 *
 * Mesmo desenho de `components/settings/fiscal/fiscal-locale.ts`: cada parte
 * registrada em `LOCALE_PARTS` paga dois carregadores no fecho de ENTRADA do
 * painel, e a entrada vive encostada no teto de 165 KiB. Aqui os carregadores
 * moram no chunk do proprio app, que ja e sob demanda: quem nunca abre `/dono`
 * nao paga um byte por este texto.
 *
 * OS DOIS IDIOMAS DE UMA VEZ, pelo mesmo motivo de la: fora do registro nao
 * existe o gancho que recarrega a parte quando o idioma da filial troca, e o
 * `lazy` ja resolvido nao pede o texto de novo.
 */

let pending: Promise<void> | null = null;

/** Registra o texto do app do dono nos dois idiomas. Idempotente; a falha libera o retry. */
export function ensureOwnerLocale(): Promise<void> {
  pending ??= Promise.all([
    import("../i18n/locales/parts/pt-BR.owner"),
    import("../i18n/locales/parts/en-US.owner"),
  ])
    .then(([ptBR, enUS]) => {
      i18n.addResourceBundle("pt-BR", "translation", ptBR.default, true, true);
      i18n.addResourceBundle("en-US", "translation", enUS.default, true, true);
    })
    .catch((error: unknown) => {
      // Um chunk que falhou (deploy novo, rede) nao pode ficar memorizado: o
      // carregador da rota tenta de novo e precisa de um pedido novo.
      pending = null;
      throw error;
    });
  return pending;
}
