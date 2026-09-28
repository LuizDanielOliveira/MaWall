import type { TFunction } from "i18next";
import { formatCurrency, formatDateTime } from "../../../ui/formatters";
import type { ReceiptText, ReceiptValue } from "./run-receipt-model";

/**
 * O texto de um rotulo do modelo: a chave do catalogo `runReceipt` com os
 * parametros FORMATADOS aqui (dinheiro, hora e rotulos aninhados). O modelo
 * nunca formata e a tela nunca calcula: dinheiro sai do servidor, passa pelo
 * modelo como numero e so vira texto nesta funcao.
 */
export function receiptText(t: TFunction, value: ReceiptText): string {
  if ("raw" in value) return value.raw;
  if (!value.params) return t(value.key);
  const params: Record<string, string | number> = {};
  for (const [name, param] of Object.entries(value.params)) {
    if (typeof param !== "object") params[name] = param;
    else if ("money" in param) params[name] = formatCurrency(param.money);
    else if ("time" in param) params[name] = formatDateTime(param.time);
    else params[name] = receiptText(t, param.text);
  }
  return t(value.key, params);
}

export function receiptValueText(t: TFunction, value: ReceiptValue): string {
  if (value.kind === "money") return formatCurrency(value.cents);
  if (value.kind === "time") return formatDateTime(value.at);
  return receiptText(t, value.text);
}
