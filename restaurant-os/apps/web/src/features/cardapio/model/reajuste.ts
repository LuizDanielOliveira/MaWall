import type { Product } from "../../../lib/api";

/*
 * O REAJUSTE DE PRECO em lote: subir ou baixar em % ou em dinheiro, com a
 * opcao de terminar em ,90. A conta e a do prototipo aprovado (`newPrice`):
 * arredonda para o centavo, nunca fica negativo, e o ",90" leva ao inteiro
 * mais perto menos 10 centavos (minimo 0,90).
 * Nenhum preco pode sair <= 0: `zeroedRows` aponta quem zeraria, o dialogo
 * trava o Aplicar e quem grava recusa (revisao de 19/11).
 * Produto com preco 0 (o preco vem do sabor) fica de fora: o reajuste dele e
 * nos sabores.
 * Comentario sem acento (catraca de i18n).
 */

export type ReajusteSign = "+" | "-";
export type ReajusteMode = "pct" | "abs";
export type ReajusteRule = { value: string; sign: ReajusteSign; mode: ReajusteMode; round: boolean };

export const DEFAULT_RULE: ReajusteRule = { value: "10", sign: "+", mode: "pct", round: false };

export function ruleAmount(value: string): number {
  return parseFloat(value.replace(",", ".")) || 0;
}

export function newPrice(old: number, rule: ReajusteRule): number {
  const amount = ruleAmount(rule.value);
  const signed = rule.sign === "+" ? amount : -amount;
  let next = rule.mode === "pct" ? old * (1 + signed / 100) : old + signed * 100;
  next = Math.max(0, Math.round(next));
  if (rule.round) next = Math.max(90, Math.round(next / 100) * 100 - 10);
  return next;
}

/** Quem ficaria com preco <= 0: com algum, o reajuste nao aplica. */
export function zeroedRows<T extends { next: number }>(rows: readonly T[]): T[] {
  return rows.filter((row) => !(row.next > 0));
}

export function splitReajuste(products: readonly Product[]): { items: Product[]; skipped: Product[] } {
  const items: Product[] = [];
  const skipped: Product[] = [];
  for (const product of products) (product.priceCents > 0 ? items : skipped).push(product);
  return { items, skipped };
}

/** A media da mudanca em %, pelo total antes e depois (0 sem preco). */
export function averageChange(rows: readonly { old: number; next: number }[]): number {
  let before = 0;
  let after = 0;
  for (const row of rows) {
    before += row.old;
    after += row.next;
  }
  return before ? (after / before - 1) * 100 : 0;
}
