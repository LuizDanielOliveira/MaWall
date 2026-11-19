import type { Product } from "../../../lib/api";

/*
 * FILTROS DE PRODUTOS: categoria, situacao (todos, fora de venda, falta
 * completar) e busca pelo nome sem diferenca de acento nem de maiuscula.
 * Comentario sem acento (catraca de i18n).
 */

export type StatusFilter = "all" | "off" | "missing";

export type ProductFilters = {
  query: string;
  categoryId: string | null;
  status: StatusFilter;
};

export type ProductFacts = { off: boolean; missing: boolean };

export const NO_FILTERS: ProductFilters = { query: "", categoryId: null, status: "all" };

/** Minusculas, sem acento, espaco unico. */
export function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function filterProducts(
  products: readonly Product[],
  filters: ProductFilters,
  factsOf: (product: Product) => ProductFacts,
): Product[] {
  const query = normalizeText(filters.query);
  return products.filter((product) => {
    if (filters.categoryId && product.categoryId !== filters.categoryId) return false;
    if (query && !normalizeText(product.name).includes(query)) return false;
    if (filters.status === "all") return true;
    const facts = factsOf(product);
    return filters.status === "off" ? facts.off : facts.missing;
  });
}

export function countByStatus(
  products: readonly Product[],
  factsOf: (product: Product) => ProductFacts,
): Record<StatusFilter, number> {
  let off = 0;
  let missing = 0;
  for (const product of products) {
    const facts = factsOf(product);
    if (facts.off) off += 1;
    if (facts.missing) missing += 1;
  }
  return { all: products.length, off, missing };
}
