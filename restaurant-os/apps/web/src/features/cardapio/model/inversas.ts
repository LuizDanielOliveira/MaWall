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
  if (entry.kind === "description") return { route: "patch", body: { description: entry.before.description ?? null } };
  if (entry.kind === "image") return { route: "patch", body: { imageUrl: entry.before.imageUrl ?? null } };
  // Campo solto (nome, tempo, preco de antes, categoria, estacao): volta o "antes" inteiro.
  if (entry.kind === "field") return { route: "patch", body: { ...entry.before } };
  if (entry.kind === "builder") return { route: "patch", body: { builderKind: entry.before.builderKind ?? "NONE" } };
  // Voltar para fora do cardapio basta `isActive: false` (o servidor zera a
  // disponibilidade); voltar para dentro devolve a disponibilidade de antes.
  return entry.before.isActive
    ? { route: "patch", body: { isActive: true, isAvailable: Boolean(entry.before.isAvailable) } }
    : { route: "patch", body: { isActive: false } };
}

/** O produto mudou depois desta mudanca? (ou sumiu). */
export function driftOf(
  entry: Pick<HistoryEntry, "after">,
  current:
    | Partial<
        Pick<
          Product,
          | "isActive"
          | "isAvailable"
          | "priceCents"
          | "categoryId"
          | "kitchenStationId"
          | "description"
          | "imageUrl"
          | "builderKind"
          | "name"
          | "compareAtCents"
          | "preparationTimeMinutes"
          | "sku"
          | "type"
          | "tags"
          | "costCents"
          | "galleryImageUrls"
          | "videoUrl"
        >
      >
    | null
    | undefined,
): boolean {
  if (!current) return true;
  return (Object.keys(entry.after) as (keyof Change)[]).some((key) => {
    // Produto sem `builderKind` (servidor anterior) e um sabor so.
    const now = key === "builderKind" ? (current.builderKind ?? "NONE") : (current[key] ?? null);
    // Lista: a galeria vale na ORDEM (a 1a foto e a capa); etiquetas, nao.
    if (key === "galleryImageUrls") return !sameOrder(now, entry.after[key]);
    if (Array.isArray(now) || Array.isArray(entry.after[key])) return !sameValue(now, entry.after[key]);
    return now !== (entry.after[key] ?? null);
  });
}

/** Um item de catalogo mudou depois? (ou sumiu). Compara so os campos gravados. */
export function catalogDriftOf(
  item: { after: Record<string, unknown> },
  current: Record<string, unknown> | null | undefined,
): boolean {
  if (!current) return true;
  return Object.keys(item.after).some((key) => !sameValue(current[key], item.after[key]));
}

/** Duas listas iguais na mesma ordem (galeria: a ordem e o que a loja mostra). */
function sameOrder(left: unknown, right: unknown): boolean {
  const a = Array.isArray(left) ? left.map(String) : [];
  const b = Array.isArray(right) ? right.map(String) : [];
  return a.length === b.length && a.every((value, index) => value === b[index]);
}

function sameValue(left: unknown, right: unknown): boolean {
  if (Array.isArray(left) || Array.isArray(right)) {
    const a = Array.isArray(left) ? [...left].map(String).sort() : [];
    const b = Array.isArray(right) ? [...right].map(String).sort() : [];
    return a.length === b.length && a.every((value, index) => value === b[index]);
  }
  return (left ?? null) === (right ?? null);
}

/** O estado que a inversa deixa, para a tela mostrar na hora. */
export function changeOfInverse(inverse: Inverse): Change {
  if (inverse.route === "availability") return { isAvailable: inverse.isAvailable };
  return inverse.body.isActive === false ? { ...inverse.body, isAvailable: false } : inverse.body;
}
