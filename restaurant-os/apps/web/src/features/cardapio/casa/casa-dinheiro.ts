/*
 * O ERRO DO CAMPO DE DINHEIRO EM FALA DE GENTE (o ramo comum da casa): o
 * codigo da leitura (`parseMoneyTyped`) e o "ZERO" do campo que recusa zero.
 * UMA TABELA SO para a casa inteira: Inicio, Produtos, o produto aberto,
 * Sabores, Canais e Custo leem daqui (cada um com o seu `t`). Folha pura e
 * sem import de proposito: quem importa nao puxa pedaco nenhum.
 * Mapa de literais: o contrato de idioma confere cada chave.
 * Comentario sem acento (catraca de i18n).
 */

const ERRO_DO_DINHEIRO: Readonly<Record<string, string>> = {
  EMPTY: "cardapio.casa.comum.dinheiro.vazio",
  ZERO: "cardapio.casa.comum.dinheiro.zero",
  INVALID_FORMAT: "cardapio.casa.comum.dinheiro.formato",
  NEGATIVE_NOT_ALLOWED: "cardapio.casa.comum.dinheiro.negativo",
  TOO_MANY_FRACTION_DIGITS: "cardapio.casa.comum.dinheiro.casas",
  OUT_OF_RANGE: "cardapio.casa.comum.dinheiro.alto",
  UNSAFE_INTEGER: "cardapio.casa.comum.dinheiro.alto",
};

/** A chave do texto do erro de dinheiro; codigo desconhecido cai no "formato". */
export function chaveDoErroDoDinheiro(codigo: string): string {
  return ERRO_DO_DINHEIRO[codigo] ?? "cardapio.casa.comum.dinheiro.formato";
}
