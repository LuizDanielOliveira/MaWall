import type { Product } from "../../../lib/api";
import { parseMoney } from "./dinheiro";

/*
 * O REAJUSTE DE PRECO em lote: subir ou baixar em % ou em dinheiro, com a
 * opcao de terminar em ,90. A base e a conta do prototipo aprovado
 * (`newPrice`), com tres correcoes da revisao (19/11):
 * - o valor e lido pelo leitor de dinheiro da casa (milhar e virgula do
 *   locale): "1.000" e mil, nao 1; texto invalido vale 0 (nada muda);
 * - o ",90" respeita o sentido: ao subir, o menor ,90 que seja >= a conta;
 *   ao baixar, o maior ,90 que seja <= a conta (subir nunca fica abaixo do
 *   preco de antes, baixar nunca acima);
 * - nenhum preco pode sair <= 0: `zeroedRows` aponta quem zeraria, o dialogo
 *   trava o Aplicar e quem grava recusa.
 * Produto com preco 0 (o preco vem do sabor) fica de fora: o reajuste dele e
 * nos sabores.
 * Comentario sem acento (catraca de i18n).
 */

export type ReajusteSign = "+" | "-";
export type ReajusteMode = "pct" | "abs";
export type ReajusteRule = { value: string; sign: ReajusteSign; mode: ReajusteMode; round: boolean };

export const DEFAULT_RULE: ReajusteRule = { value: "10", sign: "+", mode: "pct", round: false };

/** O valor digitado (em % ou em dinheiro), com milhar e virgula do locale; invalido = 0. */
export function ruleAmount(value: string): number {
  const parsed = parseMoney(value);
  return parsed.ok ? parsed.cents / 100 : 0;
}

/** O ",90" no sentido pedido: subir vai ao ,90 de cima; baixar, ao de baixo. */
export function endIn90(cents: number, sign: ReajusteSign): number {
  const step = (cents - 90) / 100;
  return (sign === "+" ? Math.ceil(step) : Math.floor(step)) * 100 + 90;
}

/** O preco novo; pode dar 0 (quem chama trava: preco <= 0 nunca grava). */
export function newPrice(old: number, rule: ReajusteRule): number {
  const amount = ruleAmount(rule.value);
  const signed = rule.sign === "+" ? amount : -amount;
  let next = Math.round(rule.mode === "pct" ? old * (1 + signed / 100) : old + signed * 100);
  if (rule.round) next = endIn90(next, rule.sign);
  return Math.max(0, next);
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
