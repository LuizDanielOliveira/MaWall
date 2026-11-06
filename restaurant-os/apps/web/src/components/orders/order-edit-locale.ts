/**
 * O TEXTO DO EDITAR PEDIDO e da sugestao de cliente, fora do nucleo (06/11/2026).
 *
 * Mesma solucao da nota fiscal (`settings/fiscal/fiscal-locale.ts`): a rota de
 * Entregas e a de Configuracoes moram a centimos do teto de bytes, e o texto no
 * nucleo viaja com TODA rota. Aqui ele chega junto com o modal de edicao e com
 * a caixa de sugestao, que ja sao chunks sob demanda. Os dois idiomas de uma
 * vez, pela mesma razao da nota: a troca de idioma nunca encontra o modal sem
 * texto.
 */
let pending: Promise<void> | null = null;

export function ensureOrderEditLocale(): Promise<void> {
  // O i18n tambem por `import()`: no app ele ja esta carregado (e o mesmo
  // modulo), e quem importa este arquivo nao arrasta a inicializacao do
  // catalogo — o teste de relogio de Pedidos monta a tela com `react-i18next`
  // substituido.
  pending ??= Promise.all([
    import("../../i18n"),
    import("../../i18n/locales/parts/pt-BR.ordersEdit"),
    import("../../i18n/locales/parts/en-US.ordersEdit"),
  ])
    .then(([{ default: i18n }, ptBR, enUS]) => {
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
