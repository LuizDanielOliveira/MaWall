import type { Product } from "../../../lib/api";
import type { Change, HistoryEntry } from "./historico";

/*
 * O CONTRARIO DE CADA MUDANCA, em UMA chamada: a chave volta pela rota de
 * disponibilidade; preco e "fora do cardapio" voltam por PATCH so com os
 * campos que mudaram. Antes de desfazer, o estado atual do servidor tem de
 * ser o "depois" gravado: se alguem mudou o produto no meio, recusa.
 * Comentario sem acento (catraca de i18n).
 */

export type Inverse =
  | { route: "availability"; isAvailable: boolean }
  | { route: "patch"; body: Change };

export function inverseOf(entry: HistoryEntry): Inverse {
  if (entry.kind === "availability") return { route: "availability", isAvailable: Boolean(entry.before.isAvailable) };
  if (entry.kind === "price") return { route: "patch", body: { priceCents: entry.before.priceCents ?? 0 } };
  // Voltar para fora do cardapio basta `isActive: false` (o servidor zera a
  // disponibilidade); voltar para dentro devolve a disponibilidade de antes.
  return entry.before.isActive
    ? { route: "patch", body: { isActive: true, isAvailable: Boolean(entry.before.isAvailable) } }
    : { route: "patch", body: { isActive: false } };
}

/** O produto mudou depois desta mudanca? (ou sumiu). */
export function driftOf(
  entry: Pick<HistoryEntry, "after">,
  current: Partial<Pick<Product, "isActive" | "isAvailable" | "priceCents" | "categoryId" | "kitchenStationId">> | null | undefined,
): boolean {
  if (!current) return true;
  return (Object.keys(entry.after) as (keyof Change)[]).some((key) => (current[key] ?? null) !== (entry.after[key] ?? null));
}

/** O estado que a inversa deixa, para a tela mostrar na hora. */
export function changeOfInverse(inverse: Inverse): Change {
  if (inverse.route === "availability") return { isAvailable: inverse.isAvailable };
  return inverse.body.isActive === false ? { ...inverse.body, isAvailable: false } : inverse.body;
}
