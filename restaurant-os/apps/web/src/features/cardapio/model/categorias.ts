import type { Category } from "../../../lib/api";
import { MAIN_STORE_ID } from "../../../lib/brand-lens";
import { compareShowcase } from "./agrupar";
import { storesOfCategory } from "./lojas";

/*
 * CATEGORIAS: a ordem da loja e em quais lojas cada uma aparece.
 * - `sortOrder` e um numero so por categoria, valido em TODAS as lojas. Por
 *   isso a conta e sempre sobre a lista CRUA (todas as categorias), nunca a
 *   recortada pela loja: subir ou descer troca a categoria com a vizinha
 *   VISIVEL e todas as outras (inclusive as que a loja esconde) ficam na
 *   mesma ordem relativa. Sem empate na lista crua: 2 PATCH de `sortOrder`
 *   (nao atomicos; ordem atomica precisa de servidor). Com algum empate
 *   (nunca organizadas): a lista crua inteira e renumerada (1, 2, 3...) ja
 *   com a troca, e so quem muda de numero vai.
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

/**
 * @param all todas as categorias (a lista crua, sem o recorte da loja)
 * @param visible as que a tela mostra (o recorte); `index` e a posicao nela
 */
export function orderPatches(
  all: readonly Ordered[],
  visible: readonly Ordered[],
  index: number,
  step: -1 | 1,
): OrderPatch[] {
  const shown = orderedCategories(visible);
  const target = index + step;
  if (index < 0 || index >= shown.length || target < 0 || target >= shown.length) return [];
  const full = orderedCategories(all);
  const from = full.findIndex((category) => category.id === shown[index].id);
  const to = full.findIndex((category) => category.id === shown[target].id);
  if (from < 0 || to < 0) return [];
  const moving = full[from];
  const other = full[to];
  const tied = full.some((category, position) => position > 0 && full[position - 1].sortOrder === category.sortOrder);
  if (!tied)
    return [
      { id: moving.id, before: moving.sortOrder, sortOrder: other.sortOrder },
      { id: other.id, before: other.sortOrder, sortOrder: moving.sortOrder },
    ];
  const next = [...full];
  [next[from], next[to]] = [next[to], next[from]];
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
