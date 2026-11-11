/*
 * A instancia PADRAO do i18next, e nao `../../i18n`: o painel inicializa
 * exatamente essa instancia, entao registrar nela e o mesmo que registrar no
 * catalogo (a tecnica de `components/orders/order-edit-locale.ts`).
 */
import i18n from "i18next";

/**
 * O TEXTO DO NOVO PEDIDO chega com o modal, nunca no nucleo.
 *
 * Uma parte em `LOCALE_PARTS` custaria dois carregadores no fecho de ENTRADA,
 * que mora a centimos do teto; o nucleo viaja com toda rota. Os dois idiomas
 * de uma vez: a troca de idioma nunca encontra o modal sem texto.
 */
let pending: Promise<void> | null = null;

export function ensureNovoPedidoLocale(): Promise<void> {
  pending ??= Promise.all([
    import("../../i18n/locales/parts/pt-BR.novoPedido"),
    import("../../i18n/locales/parts/en-US.novoPedido"),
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

/** O `lazy` so resolve quando o codigo E o texto chegaram: nunca chave crua. */
export function withNovoPedidoLocale<T>(load: () => Promise<T>): () => Promise<T> {
  return () => Promise.all([load(), ensureNovoPedidoLocale()]).then(([module]) => module);
}
