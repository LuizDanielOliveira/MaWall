import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BookOpenText, ChefHat, PackageSearch, Settings2, X } from "lucide-react";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type Product,
  type ProductInput,
  type ProductsQuery,
} from "../../lib/api";
import { ModifierGroupsCenter } from "../modifiers/ModifierGroupsCenter";
import { StationsCenter } from "./StationsCenter";
import { CategoriesSidebar } from "./CategoriesSidebar";
import { CategoryForm } from "./CategoryForm";
import { MenuMetrics } from "./MenuMetrics";
import { MenuOperationsPanel } from "./MenuOperationsPanel";
import { MenuToolbar } from "./MenuToolbar";
import type { MenuFilters, MenuPanelState } from "./menu.types";
import { getMenuErrorMessage } from "./menu.utils";
import { ProductDetailPanel } from "./ProductDetailPanel";
import { ProductForm } from "./ProductForm";
import { ProductsList } from "./ProductsList";

const initialFilters: MenuFilters = {
  search: "",
  categoryId: "ALL",
  stationId: "ALL",
  status: "ALL",
  availability: "ALL",
  type: "ALL",
};

export function MenuCenter({
  token,
  canView,
  canManage,
  canViewInventory,
  canManageInventory,
  realtimeActive,
}: {
  token: string | null;
  canView: boolean;
  canManage: boolean;
  canViewInventory: boolean;
  canManageInventory: boolean;
  realtimeActive: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [view, setView] = useState<"products" | "modifiers" | "stations">(
    "products",
  );
  const [filters, setFilters] = useState(initialFilters);
  const [panel, setPanel] = useState<MenuPanelState>({
    mode: "detail",
    productId: null,
  });
  const [lastProductId, setLastProductId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [availabilityBusyId, setAvailabilityBusyId] = useState<string | null>(
    null,
  );
  const [message, setMessage] = useState<string | null>(null);
  const deferredSearch = useDeferredValue(filters.search.trim());

  const productQueryParams = useMemo<ProductsQuery>(
    () => ({
      search: deferredSearch || undefined,
      categoryId: filters.categoryId === "ALL" ? undefined : filters.categoryId,
      kitchenStationId:
        filters.stationId === "ALL" ? undefined : filters.stationId,
      isActive:
        filters.status === "ALL" ? undefined : filters.status === "ACTIVE",
      isAvailable:
        filters.availability === "ALL"
          ? undefined
          : filters.availability === "AVAILABLE",
      type: filters.type === "ALL" ? undefined : filters.type,
    }),
    [deferredSearch, filters],
  );

  const categoriesQuery = useQuery({
    queryKey: ["categories"],
    queryFn: () => api.categories(token as string),
    enabled: Boolean(token && canView),
  });

  const allProductsQuery = useQuery({
    queryKey: ["products", "menu", "all"],
    queryFn: () => api.products(token as string),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? false : 30_000,
  });

  const productsQuery = useQuery({
    queryKey: ["products", "menu", productQueryParams],
    queryFn: () => api.products(token as string, productQueryParams),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? false : 30_000,
  });

  const stationsQuery = useQuery({
    queryKey: ["kitchen-stations"],
    queryFn: () => api.kitchenStations(token as string),
    enabled: Boolean(token && canView),
  });

  const categories = categoriesQuery.data ?? [];
  const allProducts = allProductsQuery.data ?? [];
  const products = productsQuery.data ?? [];
  const stations = stationsQuery.data ?? [];
  const selectedProductId =
    panel.mode === "detail"
      ? panel.productId
      : panel.mode === "product-form"
        ? (panel.product?.id ?? null)
        : null;
  const selectedProduct =
    allProducts.find((product) => product.id === selectedProductId) ?? null;

  useEffect(() => {
    if (panel.mode !== "detail" || panel.productId || !products[0]) return;
    setLastProductId(products[0].id);
    setPanel({ mode: "detail", productId: products[0].id });
  }, [panel, products]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 5_000);
    return () => window.clearTimeout(timer);
  }, [message]);

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["products"] }),
      queryClient.invalidateQueries({ queryKey: ["categories"] }),
      queryClient.invalidateQueries({ queryKey: ["kitchen-stations"] }),
      queryClient.invalidateQueries({ queryKey: ["product-recipe"] }),
      queryClient.invalidateQueries({ queryKey: ["report"] }),
      queryClient.invalidateQueries({ queryKey: ["operational-alerts"] }),
      queryClient.invalidateQueries({
        queryKey: ["operational-alerts-summary"],
      }),
    ]);
  }

  async function saveProduct(input: ProductInput) {
    if (!token) return false;
    setSaving(true);
    setMessage(null);

    try {
      const current = panel.mode === "product-form" ? panel.product : null;
      const product = current
        ? await api.updateProduct(token, current.id, input)
        : await api.createProduct(token, input);
      await refresh();
      setLastProductId(product.id);
      setPanel({ mode: "detail", productId: product.id });
      setMessage(
        current
          ? t("menu.center.toasts.productUpdated")
          : t("menu.center.toasts.productCreated"),
      );
      return true;
    } catch (error) {
      setMessage(getMenuErrorMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveCategory(input: {
    name: string;
    sortOrder: number;
    isActive: boolean;
  }) {
    if (!token) return false;
    setSaving(true);
    setMessage(null);

    try {
      const current = panel.mode === "category-form" ? panel.category : null;
      await (current
        ? api.updateCategory(token, current.id, input)
        : api.createCategory(token, input));
      await refresh();
      setPanel({ mode: "detail", productId: lastProductId });
      setMessage(
        current
          ? t("menu.center.toasts.categoryUpdated")
          : t("menu.center.toasts.categoryCreated"),
      );
      return true;
    } catch (error) {
      setMessage(getMenuErrorMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function updateAvailability(product: Product, available: boolean) {
    if (!token) return;
    setAvailabilityBusyId(product.id);
    setMessage(null);

    try {
      await api.updateProductAvailability(token, product.id, available);
      await refresh();
      setMessage(
        available
          ? t("menu.center.toasts.availabilityOn", { name: product.name })
          : t("menu.center.toasts.availabilityOff", { name: product.name }),
      );
    } catch (error) {
      setMessage(getMenuErrorMessage(error));
    } finally {
      setAvailabilityBusyId(null);
    }
  }

  async function toggleActive(product: Product) {
    if (!token) return;
    setAvailabilityBusyId(product.id);
    setMessage(null);

    try {
      await api.updateProduct(token, product.id, {
        isActive: !product.isActive,
        isAvailable: product.isActive ? false : product.isAvailable,
      });
      await refresh();
      setMessage(
        product.isActive
          ? t("menu.center.toasts.deactivated")
          : t("menu.center.toasts.reactivated"),
      );
    } catch (error) {
      setMessage(getMenuErrorMessage(error));
    } finally {
      setAvailabilityBusyId(null);
    }
  }

  if (!canView) {
    return (
      <section className="menu-access-state">
        <BookOpenText size={28} />
        <strong>{t("common.accessRestricted")}</strong>
        <span>{t("menu.center.accessHint")}</span>
      </section>
    );
  }

  const hasFilters =
    filters.search.trim().length > 0 ||
    filters.categoryId !== "ALL" ||
    filters.stationId !== "ALL" ||
    filters.status !== "ALL" ||
    filters.availability !== "ALL" ||
    filters.type !== "ALL";

  return (
    <section className="menu-center">
      <header className="menu-center-header">
        <div>
          <span>{t("menu.center.kicker")}</span>
          <h2>{t("menu.center.title")}</h2>
        </div>
        <span className={realtimeActive ? "menu-live is-active" : "menu-live"}>
          <i />
          {realtimeActive
            ? t("menu.center.liveOn")
            : t("menu.center.liveOff")}
        </span>
      </header>

      <div className="menu-view-switch" aria-label={t("menu.center.viewSwitchAria")}>
        <button
          type="button"
          className={view === "products" ? "is-active" : ""}
          onClick={() => setView("products")}
        >
          <PackageSearch size={16} />
          {t("menu.center.tabs.products")}
          <span className="menu-tab-badge">{allProducts.length}</span>
        </button>
        <button
          type="button"
          className={view === "modifiers" ? "is-active" : ""}
          onClick={() => setView("modifiers")}
        >
          <Settings2 size={16} />
          {t("menu.center.tabs.modifiers")}
        </button>
        <button
          type="button"
          className={view === "stations" ? "is-active" : ""}
          onClick={() => setView("stations")}
        >
          <ChefHat size={16} />
          <span className="menu-tab-badge">{stations.length}</span>
          {t("menu.center.tabs.stations")}
        </button>
      </div>

      {view === "stations" ? (
        token && <StationsCenter token={token} canManage={canManage} />
      ) : view === "modifiers" ? (
        token && (
          <ModifierGroupsCenter
            token={token}
            canManage={canManage}
            realtimeActive={realtimeActive}
          />
        )
      ) : (
        <>
          <MenuToolbar
            filters={filters}
            categories={categories}
            stations={stations}
            refreshing={
              productsQuery.isFetching ||
              categoriesQuery.isFetching ||
              stationsQuery.isFetching
            }
            canManage={canManage}
            onChange={(next) =>
              setFilters((current) => ({ ...current, ...next }))
            }
            onRefresh={() => void refresh()}
            onNewProduct={() =>
              setPanel({ mode: "product-form", product: null })
            }
            onNewCategory={() =>
              setPanel({ mode: "category-form", category: null })
            }
          />

          <MenuMetrics
            products={allProducts}
            categories={categories}
            stations={stations}
          />

          <MenuOperationsPanel
            products={allProducts}
            categories={categories}
            stations={stations}
            canManage={canManage}
            onFilter={(next) =>
              setFilters((current) => ({ ...current, ...next }))
            }
            onSelectProduct={(product) => {
              setLastProductId(product.id);
              setPanel({ mode: "detail", productId: product.id });
            }}
            onNewProduct={() =>
              setPanel({ mode: "product-form", product: null })
            }
            onNewCategory={() =>
              setPanel({ mode: "category-form", category: null })
            }
            onOpenStations={() => setView("stations")}
          />

          <div className="menu-workspace">
            <CategoriesSidebar
              categories={categories}
              products={allProducts}
              selectedId={filters.categoryId}
              canManage={canManage}
              onSelect={(categoryId) =>
                setFilters((current) => ({ ...current, categoryId }))
              }
              onEdit={(category) =>
                setPanel({ mode: "category-form", category })
              }
              onCreate={() =>
                setPanel({ mode: "category-form", category: null })
              }
            />

            <section
              className="menu-products-panel"
              aria-label={t("menu.center.productsPanelAria")}
            >
              <header>
                <div>
                  <strong>
                    {t("menu.center.productCount", { count: products.length })}
                  </strong>
                  <span>
                    {hasFilters
                      ? t("menu.center.filteredHint")
                      : t("menu.center.sortedHint")}
                  </span>
                </div>
                {hasFilters && (
                  <button
                    type="button"
                    onClick={() => setFilters(initialFilters)}
                  >
                    {t("menu.center.clearFilters")}
                  </button>
                )}
              </header>

              <ProductsList
                products={products}
                selectedId={selectedProductId}
                loading={productsQuery.isLoading}
                filtered={hasFilters}
                canManage={canManage}
                availabilityBusyId={availabilityBusyId}
                onSelect={(product) => {
                  setLastProductId(product.id);
                  setPanel({ mode: "detail", productId: product.id });
                }}
                onEdit={(product) => {
                  setLastProductId(product.id);
                  setPanel({ mode: "product-form", product });
                }}
                onAvailabilityChange={(product, available) =>
                  void updateAvailability(product, available)
                }
              />
            </section>

            {panel.mode === "product-form" ? (
              <ProductForm
                product={panel.product}
                categories={categories}
                stations={stations}
                saving={saving}
                onSave={saveProduct}
                onCancel={() =>
                  setPanel({
                    mode: "detail",
                    productId: panel.product?.id ?? lastProductId,
                  })
                }
              />
            ) : panel.mode === "category-form" ? (
              <CategoryForm
                category={panel.category}
                saving={saving}
                onSave={saveCategory}
                onCancel={() =>
                  setPanel({ mode: "detail", productId: lastProductId })
                }
              />
            ) : (
              <ProductDetailPanel
                token={token as string}
                product={selectedProduct}
                canManage={canManage}
                canViewInventory={canViewInventory}
                canManageInventory={canManageInventory}
                busy={availabilityBusyId === selectedProduct?.id}
                onEdit={() =>
                  selectedProduct &&
                  setPanel({ mode: "product-form", product: selectedProduct })
                }
                onToggleAvailability={() =>
                  selectedProduct &&
                  void updateAvailability(
                    selectedProduct,
                    !selectedProduct.isAvailable,
                  )
                }
                onToggleActive={() =>
                  selectedProduct && void toggleActive(selectedProduct)
                }
                onOpenStations={() => setView("stations")}
                onClose={() => setPanel({ mode: "detail", productId: null })}
              />
            )}
          </div>
        </>
      )}

      {message && (
        <div className="menu-message" role="status">
          <span>{message}</span>
          <button
            type="button"
            onClick={() => setMessage(null)}
            aria-label={t("menu.center.closeMessage")}
          >
            <X size={14} />
          </button>
        </div>
      )}
    </section>
  );
}
