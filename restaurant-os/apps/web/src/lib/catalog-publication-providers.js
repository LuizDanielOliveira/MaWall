/**
 * Providers que sabem receber o nosso cardapio - modulo PURO e pequeno.
 *
 * Lista explicita, nao heuristica: um provider novo aparecer com o botao de
 * publicar por padrao ofereceria uma escrita que o adapter nao implementa, e a
 * falha apareceria so depois do gate de confirmacao - no pior momento
 * possivel, quando o operador ja acredita que a operacao vai acontecer.
 *
 * Mora fora de catalog-publication-ui.js (que o reexporta) porque o Cardapio
 * faz esta pergunta ao abrir, para saber o papel de cada conexao, e nao deve
 * baixar junto a aritmetica inteira da revisao da publicacao.
 */
const PROVIDERS_WITH_CATALOG_PUBLICATION = new Set(["ifood"]);

export function providerSupportsCatalogPublication(provider) {
  return PROVIDERS_WITH_CATALOG_PUBLICATION.has(provider);
}
