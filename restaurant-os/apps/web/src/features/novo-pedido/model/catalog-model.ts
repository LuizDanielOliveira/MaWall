/*
 * O CARDAPIO DO NOVO PEDIDO: busca, categorias, pausados e marca.
 *
 * - A busca ignora acento e caixa ("agua" acha "Agua sem Gas"), procura cada
 *   palavra no nome e na categoria, e entende quantidade na frente
 *   ("3 coca" = tres da primeira coca; "2x x-bacon" tambem).
 * - Pausado (produto indisponivel, praca sem estacao, categoria inativa) NAO
 *   some: fica riscado no fim, para o caixa dizer "acabou" ao cliente. Ele
 *   tambem nao sai do lugar quando acaba no meio do envio (B5): a ordem vem do
 *   cadastro, nunca do estado.
 * - Marca (#500): com a lente de marcas, o produto e da marca pela categoria
 *   (`productInBrand`); item de outra marca aparece com aviso na busca.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
import type { Category, Product } from "../../../lib/api";
import { productInBrand } from "../../../lib/brand-lens-scope";
import { productIsSellable } from "../../../components/orders/direct-cart.js";

export type Unavailable = "paused" | "category" | "station";

/**
 * O produto e da marca? `lensBrandId` fala a lingua da LENTE (`null` = todas
 * as marcas, "none" = a loja principal): e a marca do rascunho, que nasce da
 * lente ativa e so muda por escolha do operador no modal. Toda pergunta de
 * marca do Novo pedido passa por aqui.
 */
export function inBrand(
  product: Pick<Product, "category">,
  lensBrandId: string | null,
): boolean {
  return productInBrand(product, lensBrandId);
}

export type CatalogEntry = {
  product: Product;
  /** Por que nao vende agora; `null` = vende. */
  unavailable: Unavailable | null;
  /** Produto com grupo de complemento: o toque abre a montagem. */
  hasChoices: boolean;
  /** Fora da marca do pedido (so aparece na busca, com aviso). */
  otherBrand: boolean;
};

export type CategoryChip = { id: string; name: string; count: number; sortOrder: number };

export const fold = (value: string) =>
  String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** "3 coca" -> 3 x "coca"; sem numero, 1. Ate 99 de uma vez. */
export function parseQuery(raw: string): { qty: number; term: string } {
  const text = fold(raw).trim();
  const match = text.match(/^(\d{1,2})\s*[x*]?\s+(.+)$/);
  if (match) {
    return { qty: Math.max(1, Math.min(99, Number(match[1]))), term: match[2].trim() };
  }
  return { qty: 1, term: text };
}

function unavailableOf(
  product: Product,
  streetSale: boolean,
): Unavailable | null {
  if (product.category && product.category.isActive === false) return "category";
  if (productIsSellable(product, { streetSale })) return null;
  if (product.isActive && product.isAvailable) return "station";
  return "paused";
}

const byShelf = (left: Product, right: Product) =>
  (left.category?.sortOrder ?? 9_999) - (right.category?.sortOrder ?? 9_999) ||
  (left.category?.name ?? "").localeCompare(right.category?.name ?? "") ||
  left.sortOrder - right.sortOrder ||
  left.name.localeCompare(right.name);

/**
 * O cardapio na ordem da vitrine, com os que nao vendem agora no fim (cada
 * grupo na ordem do cadastro). Produto inativo de vez (`isActive` falso) nem
 * entra: e item apagado, nao pausado.
 */
export function catalogEntries(
  products: readonly Product[],
  options: {
    brandId: string | null;
    streetSale?: boolean;
    /**
     * Vendiam quando o modal abriu: se acabarem agora (recusa no envio),
     * ficam NO LUGAR, riscados (B5), em vez de pular para o fim.
     */
    keepInPlace?: ReadonlySet<string> | null;
  },
): CatalogEntry[] {
  const entries = products
    .filter((product) => product.isActive)
    .map((product) => ({
      product,
      unavailable: unavailableOf(product, Boolean(options.streetSale)),
      hasChoices: (product.modifierGroups ?? []).length > 0,
      otherBrand: options.brandId ? !inBrand(product, options.brandId) : false,
    }))
    .sort((left, right) => byShelf(left.product, right.product));
  const inPlace = (entry: CatalogEntry) =>
    !entry.unavailable || Boolean(options.keepInPlace?.has(entry.product.id));
  return [...entries.filter(inPlace), ...entries.filter((entry) => !inPlace(entry))];
}

/** Os que vendem agora: quem acabar depois disto fica no lugar. */
export function sellableIds(entries: readonly CatalogEntry[]): Set<string> {
  return new Set(entries.filter((entry) => !entry.unavailable).map((entry) => entry.product.id));
}

/** As categorias com o que tem dentro (na marca), na ordem da vitrine. */
export function categoryChips(entries: readonly CatalogEntry[]): CategoryChip[] {
  const map = new Map<string, CategoryChip>();
  for (const entry of entries) {
    if (entry.otherBrand) continue;
    const category = entry.product.category as Category | null | undefined;
    const id = category?.id ?? entry.product.categoryId ?? "__none";
    const current = map.get(id) ?? {
      id,
      name: category?.name ?? "",
      count: 0,
      sortOrder: category?.sortOrder ?? 9_999,
    };
    current.count += 1;
    map.set(id, current);
  }
  return [...map.values()].sort(
    (left, right) => left.sortOrder - right.sortOrder || left.name.localeCompare(right.name),
  );
}

export const ALL = "__all";
export const PAUSED = "__paused";

/** O que a grade mostra: categoria escolhida ou resultado da busca. */
export function visibleEntries(
  entries: readonly CatalogEntry[],
  input: { category: string; query: string },
): { list: CatalogEntry[]; qty: number; term: string } {
  const { qty, term } = parseQuery(input.query);
  if (term) {
    const words = term.split(/\s+/).filter(Boolean);
    const found = entries.filter((entry) => {
      const hay = fold(`${entry.product.name} ${entry.product.category?.name ?? ""}`);
      return words.every((word) => hay.includes(word));
    });
    // Da marca primeiro; de outra marca no fim (com aviso no ladrilho).
    return {
      qty,
      term,
      list: [
        ...found.filter((entry) => !entry.otherBrand),
        ...found.filter((entry) => entry.otherBrand),
      ],
    };
  }
  const mine = entries.filter((entry) => !entry.otherBrand);
  if (input.category === PAUSED) {
    return { qty: 1, term: "", list: mine.filter((entry) => entry.unavailable) };
  }
  if (input.category === ALL || !input.category) return { qty: 1, term: "", list: mine };
  return {
    qty: 1,
    term: "",
    list: mine.filter(
      (entry) =>
        (entry.product.category?.id ?? entry.product.categoryId ?? "__none") === input.category,
    ),
  };
}

/**
 * Marcas (da lente) que vendem este produto. Um produto so de uma marca trava
 * a marca do pedido no primeiro item (bebida das duas nao decide).
 */
export function brandsOfProduct(
  product: Product,
  brandIds: readonly string[],
): string[] {
  return brandIds.filter((brandId) => inBrand(product, brandId));
}

/**
 * Pedacos do nome que nao quebram no ladrilho: a palavra com hifen
 * ("Coca-Cola") e o numero com a unidade ("2 L", "350 ml"). O texto continua
 * o mesmo (busca e leitor de tela acham), so a quebra muda.
 */
export function nameParts(name: string): Array<{ text: string; keep: boolean }> {
  const glued = name.replace(/(\d)\s+([A-Za-z]{1,3}\.?)(?=\s|$)/g, "$1\u00a0$2");
  return glued
    .split(/(\S*-\S*)/)
    .filter((text) => text !== "")
    .map((text) => ({ text, keep: /-/.test(text) && !/\s/.test(text) }));
}
