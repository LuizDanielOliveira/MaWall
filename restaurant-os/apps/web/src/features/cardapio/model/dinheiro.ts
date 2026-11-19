import { formatCurrency, parseMoneyInput, type MoneyParseResult } from "../../../ui/formatters";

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

export function parseMoney(value: string): MoneyParseResult {
  return parseMoneyInput(value);
}
