/*
 * A instancia PADRAO do i18next, e nao `../../i18n`: o painel inicializa
 * exatamente essa instancia, entao registrar nela e o mesmo que registrar no
 * catalogo (a tecnica de `features/novo-pedido/novo-pedido-locale.ts`).
 */
import i18n from "i18next";

/**
 * O TEXTO DO CARDAPIO NOVO chega com a tela, nunca no nucleo nem em
 * `LOCALE_PARTS` (cada parte la custa dois carregadores na entrada, que mora
 * a centimos do teto). Os dois idiomas de uma vez: a troca de idioma nunca
 * encontra a tela sem texto.
 * Comentario sem acento (catraca de i18n).
 */
let pending: Promise<void> | null = null;

export function ensureCardapioLocale(): Promise<void> {
  pending ??= Promise.all([
    import("../../i18n/locales/parts/pt-BR.cardapio"),
    import("../../i18n/locales/parts/en-US.cardapio"),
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
