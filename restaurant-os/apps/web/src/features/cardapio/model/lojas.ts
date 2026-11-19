import type { Category, Product } from "../../../lib/api";
import { MAIN_STORE_ID } from "../../../lib/brand-lens";
import { categoryInBrand, productInBrand } from "../../../lib/brand-lens-scope";

/*
 * O RECORTE POR LOJA do Cardapio novo. A loja e a lente GLOBAL do painel
 * (`useBrandLens`): `null` = todas as lojas, `MAIN_STORE_ID` ("none") = a
 * loja principal, qualquer outro id = a marca. A regra mora em
 * `lib/brand-lens-scope.ts`; aqui so se aplica a lista.
 * Comentario sem acento (catraca de i18n).
 */

export function scopeProducts(products: readonly Product[], activeBrandId: string | null): Product[] {
  return products.filter((product) => productInBrand(product, activeBrandId));
}

export function scopeCategories(categories: readonly Category[], activeBrandId: string | null): Category[] {
  return categories.filter((category) => categoryInBrand(category, activeBrandId));
}

/** As lojas onde a categoria vende: a principal (se nao foi tirada) e as marcas ligadas. */
export function storesOfCategory(
  category: Pick<Category, "brands" | "mainStoreHidden">,
  brands: readonly { id: string }[],
): string[] {
  const linked = new Set((category.brands ?? []).map((link) => link.brandId));
  const stores = category.mainStoreHidden ? [] : [MAIN_STORE_ID];
  for (const brand of brands) if (linked.has(brand.id)) stores.push(brand.id);
  return stores;
}
