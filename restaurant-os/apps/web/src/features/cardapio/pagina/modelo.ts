import type { Category, ModifierGroup, Product } from "../../../lib/api";
import type { ProductView } from "../hooks/use-cardapio-data";
import { compareShowcase, sortCategories } from "../model/agrupar";
import { normalizeText } from "../model/filtros";
import { priceGroupOf } from "../model/venda";

/*
 * O CARDAPIO EM UMA PAGINA: as contas puras da tela (o que aparece, em que
 * ordem, o que a busca achou, o resumo do topo). Sem React, para o teste
 * conferir sozinho.
 * - "No cardapio" = produto ativo (`isActive`). Quem foi tirado do cardapio
 *   so aparece no filtro proprio, com o botao de por de volta.
 * - A busca olha nome, descricao e os SABORES (as opcoes do grupo que da o
 *   preco): achar "calabresa" mostra a pizza que tem esse sabor.
 * Comentario sem acento (catraca de i18n).
 */

export type PageFilter = "all" | "paused" | "missing" | "removed";

export type PageRow = {
  product: Product;
  view: ProductView | undefined;
  /** Sabores que a busca achou (so quando nome e descricao nao bateram). */
  flavorHits: string[];
};

export type PageSection = {
  /** `null` = produtos sem categoria. */
  category: Category | null;
  key: string;
  rows: PageRow[];
  /** Produtos no cardapio desta categoria (sem filtro nem busca). */
  total: number;
  paused: number;
};

export type PageSummary = { total: number; selling: number; paused: number; missing: number; removed: number };

export const NO_CATEGORY_KEY = "sem-categoria";
export const FLAVORS_SHORT = 6;

export function sectionKey(category: Category | null): string {
  return category ? category.id : NO_CATEGORY_KEY;
}

function matches(product: Product, needle: string): boolean {
  return normalizeText(product.name).includes(needle) || normalizeText(product.description ?? "").includes(needle);
}

/** Os sabores do produto que batem com a busca (nomes), na ordem do grupo. */
export function flavorHitsOf(product: Product, needle: string, groupsById: ReadonlyMap<string, ModifierGroup>): string[] {
  if (!needle) return [];
  const group = priceGroupOf(product, groupsById);
  if (!group) return [];
  return group.modifiers.filter((option) => normalizeText(option.name).includes(needle)).map((option) => option.name);
}

function passes(filter: PageFilter, product: Product, view: ProductView | undefined): boolean {
  if (filter === "removed") return !product.isActive;
  if (!product.isActive) return false;
  if (filter === "paused") return !product.isAvailable;
  if (filter === "missing") return Boolean(view && (view.missing.includes("description") || view.missing.includes("photo")));
  return true;
}

export function summaryOf(products: readonly Product[], views: ReadonlyMap<string, ProductView>): PageSummary {
  const summary: PageSummary = { total: 0, selling: 0, paused: 0, missing: 0, removed: 0 };
  for (const product of products) {
    if (!product.isActive) {
      summary.removed += 1;
      continue;
    }
    summary.total += 1;
    if (product.isAvailable) summary.selling += 1;
    else summary.paused += 1;
    const view = views.get(product.id);
    if (view && (view.missing.includes("description") || view.missing.includes("photo"))) summary.missing += 1;
  }
  return summary;
}

/**
 * As secoes da pagina, na ordem da vitrine. Sem filtro nem busca, a categoria
 * vazia tambem aparece (e nela que se adiciona o primeiro produto); filtrando,
 * so quem tem linha.
 */
export function pageSections(input: {
  products: readonly Product[];
  categories: readonly Category[];
  views: ReadonlyMap<string, ProductView>;
  groupsById: ReadonlyMap<string, ModifierGroup>;
  filter: PageFilter;
  query: string;
}): PageSection[] {
  const { products, categories, views, groupsById, filter } = input;
  const needle = normalizeText(input.query);
  const filtering = filter !== "all" || needle !== "";
  const ordered = sortCategories(categories);
  const known = new Set(ordered.map((category) => category.id));
  const buckets = new Map<string, { rows: PageRow[]; total: number; paused: number }>();
  const bucket = (key: string) => {
    let entry = buckets.get(key);
    if (!entry) buckets.set(key, (entry = { rows: [], total: 0, paused: 0 }));
    return entry;
  };
  for (const product of [...products].sort(compareShowcase)) {
    const key = product.categoryId && known.has(product.categoryId) ? product.categoryId : NO_CATEGORY_KEY;
    const entry = bucket(key);
    if (product.isActive) {
      entry.total += 1;
      if (!product.isAvailable) entry.paused += 1;
    }
    const view = views.get(product.id);
    if (!passes(filter, product, view)) continue;
    let flavorHits: string[] = [];
    if (needle && !matches(product, needle)) {
      flavorHits = flavorHitsOf(product, needle, groupsById);
      if (!flavorHits.length) continue;
    }
    entry.rows.push({ product, view, flavorHits });
  }
  const sections: PageSection[] = [];
  for (const category of ordered) {
    const entry = buckets.get(category.id) ?? { rows: [], total: 0, paused: 0 };
    if (filtering && !entry.rows.length) continue;
    sections.push({ category, key: category.id, ...entry });
  }
  const loose = buckets.get(NO_CATEGORY_KEY);
  if (loose && (loose.rows.length || (!filtering && loose.total))) sections.push({ category: null, key: NO_CATEGORY_KEY, ...loose });
  return sections;
}

/** Os sabores que a lista mostra: os que batem com a busca; sem busca, os 6 primeiros ou todos. */
export function shownFlavors<T extends { name: string; description?: string | null; sortOrder: number }>(
  options: readonly T[],
  query: string,
  showAll: boolean,
): { list: T[]; matched: number } {
  const needle = normalizeText(query);
  const ordered = [...options].sort((left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name));
  const matched = needle
    ? ordered.filter((option) => normalizeText(option.name).includes(needle) || normalizeText(option.description ?? "").includes(needle))
    : ordered;
  return { list: needle || showAll ? matched : matched.slice(0, FLAVORS_SHORT), matched: matched.length };
}

/**
 * A frase da regra do grupo ("O cliente precisa escolher 1"), como chave e
 * numeros: quem le nao precisa saber o que e minimo e maximo.
 */
export function ruleOf(group: Pick<ModifierGroup, "minSelected" | "maxSelected">): { key: string; params: { min: number; max: number; count: number } } {
  const min = Math.max(0, group.minSelected);
  const max = Math.max(1, group.maxSelected);
  if (min === 0) return { key: "cardapio.pagina.rule.optional", params: { min, max, count: max } };
  if (min === max) return { key: "cardapio.pagina.rule.exact", params: { min, max, count: max } };
  return { key: "cardapio.pagina.rule.range", params: { min, max, count: max } };
}

/** A lista inteira da categoria (ativos e inativos) com o produto uma casa acima ou abaixo entre os VISIVEIS. */
export function movedOrder(
  all: readonly Product[],
  visibleIds: readonly string[],
  productId: string,
  step: -1 | 1,
): string[] | null {
  const index = visibleIds.indexOf(productId);
  const other = visibleIds[index + step];
  if (index < 0 || !other) return null;
  const ids = [...all].sort(compareShowcase).map((product) => product.id);
  const from = ids.indexOf(productId);
  const to = ids.indexOf(other);
  if (from < 0 || to < 0) return null;
  ids.splice(from, 1);
  ids.splice(to, 0, productId);
  return ids;
}
