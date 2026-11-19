import { Search } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { CardapioData } from "../../hooks/use-cardapio-data";
import { groupByCategory } from "../../model/agrupar";
import { filterProducts, NO_FILTERS, type ProductFilters } from "../../model/filtros";
import { storesOfCategory } from "../../model/lojas";
import { joinList } from "../../model/texto";
import { MAIN_STORE_ID } from "../../../../lib/brand-lens";
import { ProductRow } from "./ProductRow";

/*
 * PRODUTOS: a lista agrupada por categoria, na ordem da vitrine, com busca.
 * Comentario sem acento (catraca de i18n).
 */
export function ProdutosPlace({ data }: { data: CardapioData }) {
  const { t, i18n } = useTranslation();
  const [filters, setFilters] = useState<ProductFilters>(NO_FILTERS);
  const query = useDeferredValue(filters.query);
  const { products, categories, views, stations, lens } = data;
  const visible = useMemo(
    () =>
      filterProducts(products, { ...filters, query }, (product) => {
        const view = views.get(product.id);
        return { off: view?.off ?? true, missing: Boolean(view?.missing.length) };
      }),
    [products, filters, query, views],
  );
  const groups = useMemo(() => groupByCategory(visible, categories), [visible, categories]);
  const showStores = lens.enabled && !lens.activeBrandId;
  const storeName = (id: string) =>
    id === MAIN_STORE_ID ? t("cardapio.store.main") : (lens.brands.find((brand) => brand.id === id)?.name ?? "");

  return (
    <div className="cdp-place">
      <div className="cdp-head">
        <div>
          <h3>{t("cardapio.produtos.title")}</h3>
          <p>{t("cardapio.produtos.lead")}</p>
        </div>
      </div>
      <div className="cdp-tools">
        <label className="cdp-search">
          <Search aria-hidden="true" />
          <input
            type="search"
            value={filters.query}
            onChange={(event) => setFilters((current) => ({ ...current, query: event.target.value }))}
            placeholder={t("cardapio.produtos.searchPlaceholder")}
            aria-label={t("cardapio.produtos.searchLabel")}
          />
        </label>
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
            className={`cdp-card cdp-grp cdp-tone-${group.tone}`}
            aria-label={group.category?.name ?? t("cardapio.produtos.noCategory")}
          >
            <div className="cdp-grp-h">
              <i className="cdp-cbar" aria-hidden="true" />
              <h4>{group.category?.name ?? t("cardapio.produtos.noCategory")}</h4>
              <span>{t("cardapio.produtos.count", { count: group.products.length })}</span>
              {showStores && group.category && (
                <span className="cdp-stl">
                  {joinList(i18n.language, storesOfCategory(group.category, lens.brands).map(storeName))}
                </span>
              )}
              {group.category && !group.category.isActive && (
                <span className="cdp-tag is-warn">{t("cardapio.produtos.categoryOff")}</span>
              )}
            </div>
            {group.products.map((product) => (
              <ProductRow key={product.id} product={product} view={views.get(product.id)} stations={stations} />
            ))}
          </section>
        ))
      )}
    </div>
  );
}
