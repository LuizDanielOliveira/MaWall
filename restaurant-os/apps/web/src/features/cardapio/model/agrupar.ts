import type { Category, Product } from "../../../lib/api";

/*
 * LISTA AGRUPADA POR CATEGORIA, na ordem que o cliente ve.
 *
 * Categorias por `sortOrder` (desempate pelo nome); dentro de cada uma, a
 * ordem da vitrine: `sortOrder` e depois o nome comparado por code unit, que
 * e o que o banco faz (a regra e o motivo moram em
 * `components/menu/menu.showcase.js`, `compareShowcase`). A copia aqui evita
 * que o pedaco da tela nova divida modulo com o pedaco do Cardapio de antes;
 * um teste confere que as duas ordens batem.
 * Comentario sem acento (catraca de i18n).
 */

type Ordered = { sortOrder: number; name: string };

export function compareShowcase(left: Ordered, right: Ordered): number {
  if (left.sortOrder !== right.sortOrder) return left.sortOrder - right.sortOrder;
  if (left.name === right.name) return 0;
  return left.name < right.name ? -1 : 1;
}

export function sortCategories(categories: readonly Category[]): Category[] {
  return [...categories].sort(compareShowcase);
}

export type ProductGroup = {
  /** `null` = produtos sem categoria (ou de categoria fora da lista). */
  category: Category | null;
  /** Posicao da categoria na lista inteira (cor estavel de 1 a 6). */
  tone: number;
  products: Product[];
};

export function groupByCategory(
  products: readonly Product[],
  categories: readonly Category[],
): ProductGroup[] {
  const ordered = sortCategories(categories);
  const known = new Set(ordered.map((category) => category.id));
  const byCategory = new Map<string | null, Product[]>();
  for (const product of products) {
    const key = product.categoryId && known.has(product.categoryId) ? product.categoryId : null;
    const list = byCategory.get(key);
    if (list) list.push(product);
    else byCategory.set(key, [product]);
  }
  const groups: ProductGroup[] = [];
  ordered.forEach((category, index) => {
    const list = byCategory.get(category.id);
    if (list?.length) groups.push({ category, tone: (index % 6) + 1, products: list.sort(compareShowcase) });
  });
  const loose = byCategory.get(null);
  if (loose?.length) groups.push({ category: null, tone: 0, products: loose.sort(compareShowcase) });
  return groups;
}

/** A cor de cada categoria (1 a 6) pela posicao na lista inteira. */
export function categoryTones(categories: readonly Category[]): Map<string, number> {
  return new Map(sortCategories(categories).map((category, index) => [category.id, (index % 6) + 1]));
}
