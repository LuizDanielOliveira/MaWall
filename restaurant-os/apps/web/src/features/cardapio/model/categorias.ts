import type { Category } from "../../../lib/api";
import { MAIN_STORE_ID } from "../../../lib/brand-lens";
import { compareShowcase } from "./agrupar";
import { storesOfCategory } from "./lojas";

/*
 * CATEGORIAS: a ordem da loja e em quais lojas cada uma aparece.
 * - Subir ou descer troca a posicao com a vizinha: 2 PATCH de `sortOrder`
 *   (nao atomicos; ordem atomica precisa de servidor). Se as duas tem o
 *   mesmo numero (nunca organizadas), trocar nao muda nada: ai a lista
 *   inteira e renumerada (1, 2, 3...) e so quem muda de numero vai.
 * - Lojas: a principal sai por `mainStoreHidden`; a marca, por `brandIds`. A
 *   ultima loja nao sai (para sumir de todas, desliga-se a categoria).
 * Comentario sem acento (catraca de i18n).
 */

type Ordered = Pick<Category, "id" | "name" | "sortOrder">;

/** A ordem da vitrine (a mesma de Produtos e da loja). */
export function orderedCategories<T extends Ordered>(categories: readonly T[]): T[] {
  return [...categories].sort(compareShowcase);
}

export type OrderPatch = { id: string; before: number; sortOrder: number };

export function orderPatches(categories: readonly Ordered[], index: number, step: -1 | 1): OrderPatch[] {
  const list = orderedCategories(categories);
  const target = index + step;
  if (index < 0 || index >= list.length || target < 0 || target >= list.length) return [];
  const moving = list[index];
  const other = list[target];
  if (moving.sortOrder !== other.sortOrder)
    return [
      { id: moving.id, before: moving.sortOrder, sortOrder: other.sortOrder },
      { id: other.id, before: other.sortOrder, sortOrder: moving.sortOrder },
    ];
  const next = [...list];
  [next[index], next[target]] = [next[target], next[index]];
  return next
    .map((category, position) => ({ id: category.id, before: category.sortOrder, sortOrder: position + 1 }))
    .filter((patch) => patch.before !== patch.sortOrder);
}

export type StoresBody = { brandIds: string[]; mainStoreHidden: boolean };

export function storesBodyOf(category: Pick<Category, "brands" | "mainStoreHidden">): StoresBody {
  return { brandIds: (category.brands ?? []).map((link) => link.brandId), mainStoreHidden: category.mainStoreHidden === true };
}

/** Liga ou tira uma loja; `null` quando e a ultima (nao sai). */
export function toggleStore(
  category: Pick<Category, "brands" | "mainStoreHidden">,
  storeId: string,
  brands: readonly { id: string }[],
): StoresBody | null {
  const stores = storesOfCategory(category, brands);
  const current = storesBodyOf(category);
  const on = stores.includes(storeId);
  if (on && stores.length <= 1) return null;
  if (storeId === MAIN_STORE_ID) return { ...current, mainStoreHidden: on };
  return {
    ...current,
    brandIds: on ? current.brandIds.filter((id) => id !== storeId) : [...current.brandIds, storeId],
  };
}

/** Onde a categoria nova nasce: dentro de uma marca, so nela; em "todas", em todas as lojas. */
export function newCategoryStores(activeBrandId: string | null, brands: readonly { id: string }[]): StoresBody {
  const real = brands.filter((brand) => brand.id !== MAIN_STORE_ID).map((brand) => brand.id);
  if (!activeBrandId) return { brandIds: real, mainStoreHidden: false };
  if (activeBrandId === MAIN_STORE_ID) return { brandIds: [], mainStoreHidden: false };
  return { brandIds: [activeBrandId], mainStoreHidden: true };
}

export const PUBLIC_NOTE_MAX = 160;
