import { formatCurrency, parseMoneyInput, type MoneyParseErrorCode, type MoneyParseResult } from "../../../ui/formatters";

/*
 * DINHEIRO NA LINHA: o simbolo da moeda da filial fica fora do campo (o
 * prefixo) e o campo mostra so o numero. Formatar e ler pelo formatador da
 * casa (`ui/formatters.ts`, o mesmo do `parseMenuMoney` da tela de antes).
 * Comentario sem acento (catraca de i18n).
 */

export function formatMoney(cents: number): string {
  return formatCurrency(cents);
}

export function moneyParts(cents: number): { symbol: string; amount: string } {
  const full = formatCurrency(cents);
  const symbol = full.replace(/[\d.,\s-]/g, "");
  const amount = full.replace(symbol, "").replace(/\s/g, "");
  return { symbol, amount };
}

/**
 * "7.50" do teclado numerico vira "7,50" quando a moeda escreve os centavos
 * com virgula: um ponto so, com 1 ou 2 casas no fim e nenhuma virgula. Ponto
 * com 3 casas ("1.250") continua sendo milhar, como o formatador da casa le.
 */
export function dotAsDecimal(value: string): string {
  if (!/^\D*\d+\.\d{1,2}\s*$/.test(value)) return value;
  if (!moneyParts(150).amount.includes(",")) return value;
  return value.replace(".", ",");
}

export function parseMoney(value: string): MoneyParseResult {
  return parseMoneyInput(value);
}

/**
 * O campo de UM preco (`MoneyField`): aceita o ponto do teclado numerico. O
 * reajuste em lote continua no leitor estrito (`parseMoney`), onde "3.25"
 * ambiguo nao se le: la o erro custaria um preco errado em muitos produtos.
 */
export function parseMoneyTyped(value: string): MoneyParseResult {
  return parseMoneyInput(dotAsDecimal(value));
}

/** O erro do campo de dinheiro em fala de gente, com exemplo (`cardapio.price.*`). */
export function moneyErrorKey(code: MoneyParseErrorCode): string {
  switch (code) {
    case "EMPTY":
      return "cardapio.price.empty";
    case "NEGATIVE_NOT_ALLOWED":
      return "cardapio.price.negative";
    case "TOO_MANY_FRACTION_DIGITS":
      return "cardapio.price.fraction";
    case "OUT_OF_RANGE":
    case "UNSAFE_INTEGER":
      return "cardapio.price.range";
    case "INVALID_FORMAT":
      return "cardapio.price.format";
  }
}
