import { useMemo } from "react";
import { useNp } from "../np-context";
import { categoryChips, inBrand, shelfEntries, type CatalogEntry } from "../model/catalog-model";

/*
 * O MODELO DO TRILHO DE CATEGORIAS (Comanda viva): a categoria de cada entrada
 * e as categorias do trilho com as contagens. Mora fora de `CategoryRail.tsx`
 * para o arquivo de componente so exportar componente (react-refresh); o
 * cardapio usa as mesmas pecas para acompanhar a rolagem.
 *
 * Comentario sem acento (catraca de i18n).
 */

export type RailChip = { id: string; name: string; count: number; brand: number };

export const categoryOf = (entry: CatalogEntry) => entry.product.category?.id ?? entry.product.categoryId ?? "__none";

/**
 * As categorias do trilho na ordem em que o cardapio desenha as secoes (na
 * Mesa, por marca), so as que tem algo na prateleira; o total que vende e
 * quantos estao pausados. Com "Mostrar pausados" ligado a contagem soma os
 * pausados (o numero e o de cartoes que a secao mostra).
 */
export function useRailChips() {
  const np = useNp();
  const { t, ui, draft } = np;
  const shown = Boolean(ui.pausedShown);
  // Por marca na Mesa e tambem quando nenhuma marca foi escolhida ("Pelo 1o
  // item"): duas marcas podem ter categorias com o mesmo nome.
  const byBrand = (draft.channel === "mesa" || !draft.brandId) && np.brands.length >= 2;
  return useMemo(() => {
    const entries = np.entries.filter((entry) => !entry.otherBrand);
    const selling = new Map<string, number>();
    let pausedCount = 0;
    for (const entry of entries) {
      if (entry.unavailable) pausedCount += 1;
      if (!entry.unavailable || shown) selling.set(categoryOf(entry), (selling.get(categoryOf(entry)) ?? 0) + 1);
    }
    // Na Mesa, a marca de cada categoria e a 1a (na ordem das marcas) que vende algo dela.
    const ownerOf = (id: string) => {
      if (!byBrand) return 0;
      const products = entries.filter((entry) => categoryOf(entry) === id).map((entry) => entry.product);
      const index = np.brands.findIndex((brand) => products.some((product) => inBrand(product, brand.id)));
      return index < 0 ? np.brands.length : index;
    };
    const list: RailChip[] = categoryChips(entries).map((chip) => ({
      id: chip.id,
      name: chip.name || t("novoPedido.catalog.noCategory"),
      count: selling.get(chip.id) ?? 0,
      brand: ownerOf(chip.id),
    }));
    const ordered = byBrand
      ? list
          .map((chip, index) => ({ chip, index }))
          .sort((a, b) => a.chip.brand - b.chip.brand || a.index - b.index)
          .map(({ chip }) => chip)
      : list;
    // Categoria so de pausados: some junto com eles (volta com o "Mostrar pausados").
    const onShelf = new Set(shelfEntries(entries, shown, np.soldAtOpen).map(categoryOf));
    return {
      chips: ordered.filter((chip) => onShelf.has(chip.id)),
      total: [...selling.values()].reduce((sum, count) => sum + count, 0),
      paused: pausedCount,
      byBrand,
    };
  }, [np.entries, byBrand, np.brands, np.soldAtOpen, shown, t]);
}
