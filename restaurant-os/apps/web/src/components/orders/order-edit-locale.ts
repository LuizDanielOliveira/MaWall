/*
 * A instancia PADRAO do i18next, e nao `../../i18n`: o painel inicializa
 * exatamente essa instancia (`i18n/index.ts`), entao registrar nela e o mesmo
 * que registrar no catalogo. Importar o modulo do painel daqui (mesmo por
 * `import()`) faria o empacotador embrulhar a inicializacao do catalogo e
 * custava ~190 B comprimidos em TODA rota; e arrastaria `initReactI18next`
 * para os testes de Pedidos, que montam a tela com `react-i18next` substituido.
 */
import i18n from "i18next";

/**
 * O TEXTO DO EDITAR PEDIDO e da forma de pagamento do detalhe do pedido, fora
 * do nucleo (06/11/2026; a sugestao de cliente que morava aqui saiu na onda 5).
 *
 * Mesma solucao da nota fiscal (`settings/fiscal/fiscal-locale.ts`): a rota de
 * Entregas e a de Configuracoes moram a centimos do teto de bytes, e o texto no
 * nucleo viaja com TODA rota. Aqui ele chega junto com os dois chunks sob
 * demanda que o usam: o modal Editar pedido (`EditOrderModal`, em Pedidos) e a
 * linha "Pagamento" do detalhe do pedido, com o que a conta recebeu
 * (`PaymentIntentDetailRow` e `BillReceivedLine`, em `OrderDetailPanel`). Os
 * dois idiomas de uma vez, pela mesma razao da nota: a troca de idioma nunca
 * encontra o modal sem texto.
 */
let pending: Promise<void> | null = null;

export function ensureOrderEditLocale(): Promise<void> {
  pending ??= Promise.all([
    import("../../i18n/locales/parts/pt-BR.ordersEdit"),
    import("../../i18n/locales/parts/en-US.ordersEdit"),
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
export function withOrderEditLocale<T>(
  load: () => Promise<T>,
): () => Promise<T> {
  return () =>
    Promise.all([load(), ensureOrderEditLocale()]).then(([module]) => module);
}
