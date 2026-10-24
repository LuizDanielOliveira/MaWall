import { useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../lib/api";
import type { ProductState } from "../../lib/menu-product-state";
import { ProductRow } from "./ProductTable";

/** Bounded pages keep large catalogs responsive; search covers the full list. */
export function ProductRows({
  products,
  states,
  stationById,
  loading,
  hasProducts,
  filtered,
  canManage,
  selectedId,
  selection,
  onSelect,
  onToggleCheck,
  onOpenActions,
  onPageChange,
  pageResetKey = "",
}: {
  products: Product[];
  states: Map<string, ProductState>;
  stationById: Map<string, { id: string; name: string }>;
  loading: boolean;
  hasProducts: boolean;
  filtered: boolean;
  canManage: boolean;
  selectedId: string | null;
  selection: Set<string>;
  onSelect: (product: Product) => void;
  onToggleCheck: (product: Product) => void;
  onOpenActions: (product: Product) => void;
  onPageChange?: () => void;
  pageResetKey?: string;
}) {
  const { t } = useTranslation();
  const [pagination, setPagination] = useState({ key: pageResetKey, page: 0 });
  const currentPage = pagination.key === pageResetKey ? Math.min(pagination.page, Math.max(0, Math.ceil(products.length / 40) - 1)) : 0;
  const pageCount = Math.ceil(products.length / 40);
  const pageProducts = products.slice(currentPage * 40, (currentPage + 1) * 40);
  // Refetch may replace every object without changing the displayed selection.
  // Compare IDs, not array identity; ordering within the same page is harmless.
  const selectionScope = JSON.stringify([pageResetKey, currentPage, pageProducts.map(product => product.id).sort()]);
  const previousSelectionScope = useRef(selectionScope);
  const rowsRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (pagination.key !== pageResetKey || pagination.page !== currentPage) {
      setPagination({ key: pageResetKey, page: currentPage });
      rowsRef.current?.scrollTo?.({ top: 0 });
    }
    if (previousSelectionScope.current !== selectionScope) {
      previousSelectionScope.current = selectionScope;
      // Clear before paint so the bulk bar never targets a now-hidden row.
      if (selection.size > 0) onPageChange?.();
    }
  }, [currentPage, onPageChange, pageResetKey, pagination.key, pagination.page, selection.size, selectionScope]);
  function turnPage(page: number) {
    setPagination({ key: pageResetKey, page });
    rowsRef.current?.scrollTo?.({ top: 0 });
  }

  if (loading) {
    return (
      <div className="mw-rows is-loading" role="status">
        <span className="ros-sr-only">{t("menu.workspace.list.loading")}</span>
        {[0, 1, 2, 3, 4, 5].map((index) => (
          <div key={index} className="mw-row is-skeleton" />
        ))}
      </div>
    );
  }

  if (products.length === 0) {
    const scope = !hasProducts
      ? "emptyCatalog"
      : filtered
        ? "emptyFiltered"
        : "emptyCategory";
    return (
      <div className="mw-empty">
        <strong>{t(`menu.workspace.list.${scope}.title`)}</strong>
        <span>{t(`menu.workspace.list.${scope}.body`)}</span>
      </div>
    );
  }

  return (
    <>
    <div ref={rowsRef} className="mw-rows" role="table" aria-label={t("menu.workspace.list.aria")}>
      {pageProducts.map((product) => {
        const state = states.get(product.id);
        if (!state) return null;
        return (
          <ProductRow
            key={product.id}
            product={product}
            state={state}
            stationName={
              product.kitchenStationId
                ? (stationById.get(product.kitchenStationId)?.name ?? null)
                : null
            }
            selected={product.id === selectedId}
            checked={selection.has(product.id)}
            canManage={canManage}
            onSelect={() => onSelect(product)}
            onToggleCheck={() => onToggleCheck(product)}
            onOpenActions={() => onOpenActions(product)}
          />
        );
      })}
    </div>
    {pageCount > 1 && <nav className="mw-pagination" aria-label={t("menu.editor.pagination")}><span role="status">{t("menu.editor.page", { page: currentPage + 1, pages: pageCount, total: products.length })}</span><button type="button" className="mw-btn" disabled={currentPage === 0} onClick={() => turnPage(currentPage - 1)}>{t("menu.editor.previous")}</button><button type="button" className="mw-btn" disabled={currentPage + 1 >= pageCount} onClick={() => turnPage(currentPage + 1)}>{t("menu.editor.next")}</button></nav>}
    </>
  );
}
