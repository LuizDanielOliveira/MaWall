import { LayoutGrid, List, Search } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Category, Product } from "../../../../lib/api";
import { MAIN_STORE_ID } from "../../../../lib/brand-lens";
import type { CardapioActions } from "../../hooks/use-cardapio-actions";
import type { CardapioData } from "../../hooks/use-cardapio-data";
import { categoryTones, groupByCategory } from "../../model/agrupar";
import { countByStatus, filterProducts, NO_FILTERS, type ProductFilters, type StatusFilter } from "../../model/filtros";
import { storesOfCategory } from "../../model/lojas";
import { joinList } from "../../model/texto";
import { Seg } from "../../ui/Seg";
import { CategoryMenu } from "./CategoryMenu";
import { ProductCard } from "./ProductCard";
import { ProductRow } from "./ProductRow";

/*
 * PRODUTOS: a lista agrupada por categoria, na ordem da vitrine, com busca,
 * categoria, situacao (todos, fora de venda, falta completar) e o modo Fotos.
 * Comentario sem acento (catraca de i18n).
 */
type ViewMode = "lista" | "fotos";

export function ProdutosPlace({ data, actions }: { data: CardapioData; actions: CardapioActions | null }) {
  const { t, i18n } = useTranslation();
  const [filters, setFilters] = useState<ProductFilters>(NO_FILTERS);
  const [mode, setMode] = useState<ViewMode>("lista");
  const query = useDeferredValue(filters.query);
  const { products, categories, views, stations, lens } = data;
  const factsOf = useMemo(
    () => (product: Product) => {
      const view = views.get(product.id);
      return { off: view?.off ?? true, missing: Boolean(view?.missing.length) };
    },
    [views],
  );
  const visible = useMemo(
    () => filterProducts(products, { ...filters, query }, factsOf),
    [products, filters, query, factsOf],
  );
  const counts = useMemo(() => countByStatus(products, factsOf), [products, factsOf]);
  const groups = useMemo(() => groupByCategory(visible, categories), [visible, categories]);
  const tones = useMemo(() => categoryTones(categories), [categories]);
  const showStores = lens.enabled && !lens.activeBrandId;
  const storeName = (id: string) =>
    id === MAIN_STORE_ID ? t("cardapio.store.main") : (lens.brands.find((brand) => brand.id === id)?.name ?? "");
  const storesText = (category: Category) =>
    joinList(i18n.language, storesOfCategory(category, lens.brands).map(storeName));
  const set = (patch: Partial<ProductFilters>) => setFilters((current) => ({ ...current, ...patch }));

  return (
    <div className="cdp-place">
      <div className="cdp-head">
        <div>
          <h3>{t("cardapio.produtos.title")}</h3>
          <p>{t(actions?.enabled ? "cardapio.produtos.leadManage" : "cardapio.produtos.lead")}</p>
        </div>
        <Seg<ViewMode>
          label={t("cardapio.produtos.viewLabel")}
          value={mode}
          onChange={setMode}
          options={[
            { value: "lista", label: t("cardapio.produtos.viewList"), icon: <List aria-hidden="true" /> },
            { value: "fotos", label: t("cardapio.produtos.viewPhotos"), icon: <LayoutGrid aria-hidden="true" /> },
          ]}
        />
      </div>
      <div className="cdp-tools">
        <label className="cdp-search">
          <Search aria-hidden="true" />
          <input
            type="search"
            value={filters.query}
            onChange={(event) => set({ query: event.target.value })}
            placeholder={t("cardapio.produtos.searchPlaceholder")}
            aria-label={t("cardapio.produtos.searchLabel")}
          />
        </label>
        <CategoryMenu
          categories={categories}
          products={products}
          value={filters.categoryId}
          tones={tones}
          storesText={showStores ? storesText : null}
          onChange={(categoryId) => set({ categoryId })}
        />
        <Seg<StatusFilter>
          className="is-stat"
          label={t("cardapio.produtos.statusLabel")}
          value={filters.status}
          onChange={(status) => set({ status })}
          options={[
            { value: "all", label: t("cardapio.produtos.statusAll"), count: counts.all },
            { value: "off", label: t("cardapio.produtos.statusOff"), count: counts.off },
            { value: "missing", label: t("cardapio.produtos.statusMissing"), count: counts.missing },
          ]}
        />
      </div>
      {groups.length === 0 ? (
        <div className="cdp-card cdp-empty">
          <p>{t("cardapio.produtos.empty")}</p>
          <button type="button" className="cdp-link" onClick={() => setFilters(NO_FILTERS)}>
            {t("cardapio.produtos.showAll")}
          </button>
        </div>
      ) : (
        groups.map((group) => (
          <section
            key={group.category?.id ?? "loose"}
            className={`cdp-card cdp-grp cdp-tone-${group.category ? (tones.get(group.category.id) ?? 0) : 0}`}
            aria-label={group.category?.name ?? t("cardapio.produtos.noCategory")}
          >
            <div className="cdp-grp-h">
              <i className="cdp-cbar" aria-hidden="true" />
              <h4>{group.category?.name ?? t("cardapio.produtos.noCategory")}</h4>
              <span>{t("cardapio.produtos.count", { count: group.products.length })}</span>
              {showStores && group.category && <span className="cdp-stl">{storesText(group.category)}</span>}
              {group.category && !group.category.isActive && (
                <span className="cdp-tag is-warn">{t("cardapio.produtos.categoryOff")}</span>
              )}
            </div>
            {mode === "fotos" ? (
              <div className="cdp-pgrid">
                {group.products.map((product) => (
                  <ProductCard
                    key={product.id}
                    product={product}
                    view={views.get(product.id)}
                    stations={stations}
                    actions={actions}
                  />
                ))}
              </div>
            ) : (
              group.products.map((product) => (
                <ProductRow
                  key={product.id}
                  product={product}
                  view={views.get(product.id)}
                  stations={stations}
                  actions={actions}
                />
              ))
            )}
          </section>
        ))
      )}
    </div>
  );
}
