import i18n from "../../../i18n";

/**
 * O TEXTO DA NOTA FISCAL, fora do nucleo E fora do registro de partes (nota
 * fiscal, passo F1).
 *
 * As partes do catalogo (`LOCALE_PARTS` em `i18n/index.ts`) pagam o
 * carregador de cada idioma no fecho de ENTRADA do painel: dois `import()`
 * com o nome do chunk e a lista de pre-carga. Medido em 16/10/2026 com
 * `check:web:bundle`: com a parte `fiscal` no registro a entrada dava
 * 165,03 KiB contra o teto de 165; sem ela, 164,98. A regra do gate e
 * "divida ou remova antes de subir o teto". Aqui os
 * carregadores moram no chunk que ja e sob demanda: a aba "Nota fiscal" e o
 * painel fiscal do produto pedem o texto junto com o proprio codigo, e
 * nenhuma rota paga por ele na abertura.
 *
 * OS DOIS IDIOMAS DE UMA VEZ, de proposito. O registro de partes recarrega o
 * que foi pedido quando o idioma da filial troca (`prepareLocale`); fora dele
 * esse gancho nao existe, e carregar so o idioma ativo deixaria a aba aberta
 * em pt-BR depois de uma troca para en-US (o `lazy` ja resolvido nao pede o
 * texto de novo). O segundo idioma custa ~4,6 KiB comprimidos a mais, so a
 * quem abre a nota — e a troca de idioma nunca encontra a aba sem texto.
 */

let pending: Promise<void> | null = null;

/** Registra o texto fiscal nos dois idiomas. Idempotente; a falha libera o retry. */
export function ensureFiscalLocale(): Promise<void> {
  pending ??= Promise.all([
    import("../../../i18n/locales/parts/pt-BR.fiscal"),
    import("../../../i18n/locales/parts/en-US.fiscal"),
  ])
    .then(([ptBR, enUS]) => {
      // deep + overwrite, como o registro: a arvore `fiscal` reencontra o
      // nucleo na mesma `translation` e nada mais precisa saber da divisao.
      i18n.addResourceBundle("pt-BR", "translation", ptBR.default, true, true);
      i18n.addResourceBundle("en-US", "translation", enUS.default, true, true);
    })
    .catch((error: unknown) => {
      // Um chunk que falhou (deploy novo, rede) nao pode ficar memorizado: o
      // `retryableLazyComponent` tenta de novo e precisa de um pedido novo.
      pending = null;
      throw error;
    });
  return pending;
}

/**
 * Envolve o carregador de um painel fiscal: o `lazy` so resolve quando o
 * codigo E o texto chegaram, entao o painel nunca pinta chave crua (o mesmo
 * contrato do `withLocalePart`).
 */
export function withFiscalLocale<T>(load: () => Promise<T>): () => Promise<T> {
  return () =>
    Promise.all([load(), ensureFiscalLocale()]).then(([module]) => module);
}
