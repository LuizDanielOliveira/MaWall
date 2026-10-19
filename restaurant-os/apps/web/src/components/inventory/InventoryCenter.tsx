import "./substrate.css";
import { DialogPresence } from "../../ui/dialog-presence";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { formatDate, formatDateTime } from "../../ui/formatters";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Boxes,
  ClipboardList,
  PackageCheck,
  PackagePlus,
  Pencil,
  RefreshCcw,
  Search,
  Scale,
  ShoppingCart,
  Trash2,
  TriangleAlert,
  Truck,
  Users,
  UtensilsCrossed,
  X,
} from "lucide-react";
import {
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { MenuStockDiagnosis } from "./MenuStockDiagnosis";
import {
  api,
  type Ingredient,
  type IngredientInput,
  type PurchaseOrder,
  type Supplier,
  type UnitOfMeasure,
  type WasteReason,
} from "../../lib/api";
import { PrintButton } from "../documents/PrintButton";
import { Skeleton } from "../../ui/components";
import {
  IngredientDialog,
  PurchaseOrderDialog,
  StockActionDialog,
  SupplierDialog,
  type StockActionMode,
} from "./InventoryDialogs";
import {
  formatInventoryMoney,
  formatQuantity,
  getInventoryErrorMessage,
  movementLabel,
  unitLabel,
} from "./inventory.utils";
import {
  deriveRemoteDataState,
  oldestRemoteUpdate,
} from "../../lib/remote-data-state";
import {
  RemoteDataBoundary,
} from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";
import { RemoteDataGroup } from "../remote-data/RemoteDataGroup";

type InventoryTab =
  | "ingredients"
  | "menu"
  | "movements"
  | "suppliers"
  | "purchases";
type StockFilter = "ALL" | "OK" | "LOW" | "OUT";
type PurchaseSeedLine = {
  ingredientId: string;
  quantity: number;
  unitCostCents: number;
};
type DialogState =
  | { type: "ingredient"; ingredient: Ingredient | null }
  | {
      type: "stock";
      mode: StockActionMode;
      ingredientId?: string | null;
    }
  | { type: "supplier"; supplier: Supplier | null }
  | { type: "purchase"; initialLine?: PurchaseSeedLine }
  | null;

export function InventoryCenter({
  token,
  canView,
  canManage,
  canManageSuppliers,
  realtimeActive,
  focusedIngredientId,
  canViewProducts,
  onRemoteStateChange,
}: {
  token: string | null;
  canView: boolean;
  /** `product.view` — o diagnóstico cruza cardápio e estoque. */
  canViewProducts: boolean;
  canManage: boolean;
  canManageSuppliers: boolean;
  realtimeActive: boolean;
  focusedIngredientId?: string | null;
  onRemoteStateChange?: (
    state: ReturnType<typeof deriveRemoteDataState>,
    updatedAt: number,
  ) => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const online = useOnlineStatus();
  const [tab, setTab] = useState<InventoryTab>("ingredients");
  const [search, setSearch] = useState("");
  const deferredSearch = useDeferredValue(search.trim().toLocaleLowerCase());
  const [stockFilter, setStockFilter] = useState<StockFilter>("ALL");
  const [unitFilter, setUnitFilter] = useState<"ALL" | UnitOfMeasure>("ALL");
  const [selectedIngredientId, setSelectedIngredientId] = useState<
    string | null
  >(null);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  // Cadencia garantida < staleAfterMs: o agregado do estoque usa 2min, entao
  // TODA fonte dele (inclusive fornecedores, cuja propria janela e 5min)
  // precisa de retaguarda W/2 da janela mais apertada que alimenta.
  const ingredientsQuery = useQuery({
    queryKey: ["ingredients", "inventory"],
    queryFn: () =>
      api.ingredients(token as string, { limit: 200, sort: "low-stock" }),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? 60_000 : 30_000,
    refetchIntervalInBackground: false,
  });
  const detailQuery = useQuery({
    queryKey: ["ingredient-detail", selectedIngredientId],
    queryFn: () =>
      api.ingredient(token as string, selectedIngredientId as string),
    enabled: Boolean(token && canView && selectedIngredientId),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const movementsQuery = useQuery({
    queryKey: ["stock-movements"],
    queryFn: () => api.stockMovements(token as string, { limit: 200 }),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? 60_000 : 30_000,
    refetchIntervalInBackground: false,
  });
  const suppliersQuery = useQuery({
    queryKey: ["suppliers"],
    queryFn: () => api.suppliers(token as string),
    enabled: Boolean(token && canView),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const purchasesQuery = useQuery({
    queryKey: ["purchase-orders"],
    queryFn: () => api.purchaseOrders(token as string),
    enabled: Boolean(token && canView),
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });

  const ingredients = ingredientsQuery.data?.data ?? [];
  const movements = movementsQuery.data?.data ?? [];
  const suppliers = suppliersQuery.data ?? [];
  const purchases = purchasesQuery.data ?? [];
  const ingredientsState = deriveRemoteDataState({
    signals: [ingredientsQuery],
    hasData: ingredientsQuery.data !== undefined,
    isEmpty:
      ingredientsQuery.data !== undefined &&
      ingredientsQuery.data.data.length === 0,
    online,
    unavailable: !canView,
    staleAfterMs: 2 * 60_000,
  });
  const movementsState = deriveRemoteDataState({
    signals: [movementsQuery],
    hasData: movementsQuery.data !== undefined,
    isEmpty:
      movementsQuery.data !== undefined &&
      movementsQuery.data.data.length === 0,
    online,
    unavailable: !canView,
    staleAfterMs: 2 * 60_000,
  });
  const suppliersState = deriveRemoteDataState({
    signals: [suppliersQuery],
    hasData: suppliersQuery.data !== undefined,
    isEmpty:
      suppliersQuery.data !== undefined && suppliersQuery.data.length === 0,
    online,
    unavailable: !canView,
    staleAfterMs: 5 * 60_000,
  });
  const purchasesState = deriveRemoteDataState({
    signals: [purchasesQuery],
    hasData: purchasesQuery.data !== undefined,
    isEmpty:
      purchasesQuery.data !== undefined && purchasesQuery.data.length === 0,
    online,
    unavailable: !canView,
    staleAfterMs: 2 * 60_000,
  });
  const detailState = selectedIngredientId
    ? deriveRemoteDataState({
        signals: [detailQuery],
        hasData: detailQuery.data !== undefined,
        isEmpty: false,
        online,
        staleAfterMs: 2 * 60_000,
      })
    : "ready-empty";
  const inventoryRemoteSignals = [
    ingredientsQuery,
    movementsQuery,
    suppliersQuery,
    purchasesQuery,
    ...(selectedIngredientId ? [detailQuery] : []),
  ];
  const inventoryHasData =
    ingredientsQuery.data !== undefined &&
    movementsQuery.data !== undefined &&
    suppliersQuery.data !== undefined &&
    purchasesQuery.data !== undefined &&
    (!selectedIngredientId || detailQuery.data !== undefined);
  const inventoryState = deriveRemoteDataState({
    signals: inventoryRemoteSignals,
    hasData: inventoryHasData,
    isEmpty: inventoryHasData && ingredients.length === 0,
    online,
    unavailable: !canView,
    staleAfterMs: 2 * 60_000,
  });
  const inventoryUpdatedAt = oldestRemoteUpdate(inventoryRemoteSignals);
  const selectedIngredient =
    detailQuery.data ??
    ingredients.find((ingredient) => ingredient.id === selectedIngredientId) ??
    null;

  useEffect(() => {
    onRemoteStateChange?.(inventoryState, inventoryUpdatedAt);
  }, [inventoryState, inventoryUpdatedAt, onRemoteStateChange]);
  const inventorySignals = useMemo(() => {
    const critical = ingredients.filter(
      (ingredient) => ingredient.isActive && ingredient.stockStatus === "OUT",
    );
    const low = ingredients.filter(
      (ingredient) => ingredient.isActive && ingredient.stockStatus === "LOW",
    );
    const openPurchases = purchases.filter(
      (purchase) =>
        purchase.status !== "RECEIVED" && purchase.status !== "CANCELLED",
    );
    const since = Date.now() - 24 * 60 * 60 * 1000;
    const recentConsumption = movements.filter(
      (movement) =>
        movement.type === "SALE_CONSUMPTION" &&
        new Date(movement.createdAt).getTime() >= since,
    );

    return {
      critical,
      low,
      openPurchases,
      openPurchaseTotalCents: openPurchases.reduce(
        (total, purchase) => total + purchase.totalCents,
        0,
      ),
      recentConsumptionCount: recentConsumption.length,
      recentConsumptionCostCents: recentConsumption.reduce(
        (total, movement) => total + (movement.totalCostCents ?? 0),
        0,
      ),
    };
  }, [ingredients, movements, purchases]);

  useEffect(() => {
    if (!selectedIngredientId && ingredients[0]) {
      setSelectedIngredientId(ingredients[0].id);
      return;
    }
    if (
      selectedIngredientId &&
      !ingredients.some((ingredient) => ingredient.id === selectedIngredientId)
    ) {
      setSelectedIngredientId(ingredients[0]?.id ?? null);
    }
  }, [ingredients, selectedIngredientId]);

  useEffect(() => {
    if (!focusedIngredientId) return;
    setTab("ingredients");
    setSelectedIngredientId(focusedIngredientId);
    const timer = window.setTimeout(() => {
      document
        .querySelector<HTMLElement>(
          `[data-inventory-ingredient-id="${focusedIngredientId}"]`,
        )
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [focusedIngredientId, ingredients]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 5_000);
    return () => window.clearTimeout(timer);
  }, [message]);

  const filteredIngredients = useMemo(
    () =>
      ingredients.filter((ingredient) => {
        if (
          deferredSearch &&
          !ingredient.name.toLocaleLowerCase().includes(deferredSearch)
        ) {
          return false;
        }
        if (stockFilter !== "ALL" && ingredient.stockStatus !== stockFilter) {
          return false;
        }
        if (unitFilter !== "ALL" && ingredient.unit !== unitFilter) {
          return false;
        }
        return true;
      }),
    [deferredSearch, ingredients, stockFilter, unitFilter],
  );
  const ingredientQueryActive =
    deferredSearch !== "" || stockFilter !== "ALL" || unitFilter !== "ALL";

  const metrics = useMemo(
    () => ({
      total: ingredients.filter((ingredient) => ingredient.isActive).length,
      low: ingredients.filter((ingredient) => ingredient.stockStatus === "LOW")
        .length,
      out: ingredients.filter((ingredient) => ingredient.stockStatus === "OUT")
        .length,
      value: ingredients.reduce(
        (total, ingredient) => total + ingredient.stockValueCents,
        0,
      ),
    }),
    [ingredients],
  );

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["ingredients"] }),
      queryClient.invalidateQueries({ queryKey: ["ingredient-detail"] }),
      queryClient.invalidateQueries({ queryKey: ["stock-movements"] }),
      queryClient.invalidateQueries({ queryKey: ["suppliers"] }),
      queryClient.invalidateQueries({ queryKey: ["purchase-orders"] }),
      queryClient.invalidateQueries({ queryKey: ["product-recipe"] }),
      queryClient.invalidateQueries({ queryKey: ["products"] }),
      queryClient.invalidateQueries({ queryKey: ["product-detail"] }),
      queryClient.invalidateQueries({ queryKey: ["report"] }),
      queryClient.invalidateQueries({ queryKey: ["operational-alerts"] }),
      queryClient.invalidateQueries({ queryKey: ["operational-alerts-summary"] }),
    ]);
  }

  function purchaseSeedFor(ingredient: Ingredient): PurchaseSeedLine {
    const deficit = Math.max(
      ingredient.minimumStock - ingredient.currentStock,
      0,
    );
    return {
      ingredientId: ingredient.id,
      quantity: deficit > 0 ? deficit : 1,
      unitCostCents: ingredient.averageCostCents,
    };
  }

  function openPurchaseForIngredient(ingredient: Ingredient) {
    setDialog({ type: "purchase", initialLine: purchaseSeedFor(ingredient) });
  }

  async function saveIngredient(input: IngredientInput) {
    if (!token || dialog?.type !== "ingredient") return false;
    setSaving(true);
    try {
      const result = dialog.ingredient
        ? await api.updateIngredient(token, dialog.ingredient.id, input)
        : await api.createIngredient(token, input);
      await refresh();
      setSelectedIngredientId(result.id);
      setDialog(null);
      setMessage(
        dialog.ingredient
          ? t("inventory.center.toasts.ingredientUpdated")
          : t("inventory.center.toasts.ingredientCreated"),
      );
      return true;
    } catch (error) {
      setMessage(getInventoryErrorMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveStockAction(input: {
    mode: StockActionMode;
    ingredientId: string;
    quantity: number;
    unitCostCents?: number;
    reason?: string;
    wasteReason?: WasteReason;
  }) {
    if (!token) return false;
    setSaving(true);
    try {
      if (input.mode === "in") {
        await api.manualStockIn(token, {
          ingredientId: input.ingredientId,
          quantity: input.quantity,
          unitCostCents: input.unitCostCents,
          reason: input.reason,
        });
      } else if (input.mode === "out") {
        await api.manualStockOut(token, {
          ingredientId: input.ingredientId,
          quantity: input.quantity,
          reason: input.reason as string,
        });
      } else if (input.mode === "adjust") {
        await api.adjustStock(token, {
          ingredientId: input.ingredientId,
          newQuantity: input.quantity,
          reason: input.reason as string,
        });
      } else {
        await api.createWaste(token, {
          ingredientId: input.ingredientId,
          quantity: input.quantity,
          reason: input.wasteReason as WasteReason,
          note: input.reason,
        });
      }
      await refresh();
      setSelectedIngredientId(input.ingredientId);
      setDialog(null);
      setMessage(t("inventory.center.toasts.movementRegistered"));
      return true;
    } catch (error) {
      setMessage(getInventoryErrorMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function saveSupplier(input: {
    name: string;
    phone?: string | null;
    email?: string | null;
    document?: string | null;
    notes?: string | null;
    isActive?: boolean;
  }) {
    if (!token || dialog?.type !== "supplier") return false;
    setSaving(true);
    try {
      await (dialog.supplier
        ? api.updateSupplier(token, dialog.supplier.id, input)
        : api.createSupplier(token, input));
      await refresh();
      setDialog(null);
      setMessage(
        dialog.supplier
          ? t("inventory.center.toasts.supplierUpdated")
          : t("inventory.center.toasts.supplierCreated"),
      );
      return true;
    } catch (error) {
      setMessage(getInventoryErrorMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function savePurchase(input: {
    supplierId?: string | null;
    notes?: string | null;
    items: Array<{
      ingredientId: string;
      quantity: number;
      unitCostCents: number;
    }>;
  }) {
    if (!token) return false;
    setSaving(true);
    try {
      await api.createPurchaseOrder(token, input);
      await refresh();
      setDialog(null);
      setTab("purchases");
      setMessage(t("inventory.center.toasts.purchaseCreated"));
      return true;
    } catch (error) {
      setMessage(getInventoryErrorMessage(error));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function receivePurchase(purchase: PurchaseOrder) {
    if (!token) return;
    setSaving(true);
    try {
      await api.receivePurchaseOrder(token, purchase.id);
      await refresh();
      setMessage(t("inventory.center.toasts.purchaseReceived"));
    } catch (error) {
      setMessage(getInventoryErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  if (!canView) {
    return (
      <section className="inventory-access-state">
        <Boxes size={28} />
        <strong>{t("common.accessRestricted")}</strong>
        <span>{t("inventory.center.accessHint")}</span>
      </section>
    );
  }

  return (
    <RemoteDataGroup
      sources={[
        {
          state: ingredientsState,
          updatedAt: ingredientsQuery.dataUpdatedAt,
          surface: "inventory-ingredients",
          onRetry: () => ingredientsQuery.refetch(),
          blockInteractionWhenStale: true,
        },
        {
          state: movementsState,
          updatedAt: movementsQuery.dataUpdatedAt,
          surface: "inventory-movements",
          onRetry: () => movementsQuery.refetch(),
          blockInteractionWhenStale: true,
        },
        {
          state: suppliersState,
          updatedAt: suppliersQuery.dataUpdatedAt,
          surface: "inventory-suppliers",
          onRetry: () => suppliersQuery.refetch(),
          blockInteractionWhenStale: true,
        },
        {
          state: purchasesState,
          updatedAt: purchasesQuery.dataUpdatedAt,
          surface: "inventory-purchases",
          onRetry: () => purchasesQuery.refetch(),
          blockInteractionWhenStale: true,
        },
      ]}
    >
      <section className="inventory-center">
      <header className="inventory-header">
        <div>
          <span>{t("inventory.center.kicker")}</span>
          <h2>{t("inventory.center.title")}</h2>
          <p>{t("inventory.center.subtitle")}</p>
        </div>
        <div className="inventory-header-actions">
          <span
            className={
              realtimeActive ? "inventory-live is-active" : "inventory-live"
            }
          >
            <i />
            {realtimeActive
              ? t("inventory.center.liveOn")
              : t("inventory.center.liveOff")}
          </span>
          <button
            type="button"
            title={t("inventory.center.refresh")}
            onClick={() => void refresh()}
          >
            <RefreshCcw size={15} />
          </button>
        </div>
      </header>

      <nav className="inventory-tabs" aria-label={t("inventory.center.tabsAria")}>
        <InventoryTabButton
          active={tab === "ingredients"}
          onClick={() => setTab("ingredients")}
          icon={<Boxes size={16} />}
          label={t("inventory.center.tabs.ingredients")}
          badge={metrics.total}
        />
        <InventoryTabButton
          active={tab === "menu"}
          onClick={() => setTab("menu")}
          icon={<UtensilsCrossed size={16} />}
          label={t("inventory.center.tabs.menu")}
        />
        <InventoryTabButton
          active={tab === "movements"}
          onClick={() => setTab("movements")}
          icon={<ClipboardList size={16} />}
          label={t("inventory.center.tabs.movements")}
          badge={movements.length}
        />
        <InventoryTabButton
          active={tab === "suppliers"}
          onClick={() => setTab("suppliers")}
          icon={<Users size={16} />}
          label={t("inventory.center.tabs.suppliers")}
          badge={suppliers.filter((supplier) => supplier.isActive).length}
        />
        <InventoryTabButton
          active={tab === "purchases"}
          onClick={() => setTab("purchases")}
          icon={<Truck size={16} />}
          label={t("inventory.center.tabs.purchases")}
          badge={inventorySignals.openPurchases.length}
        />
      </nav>

      <div className="inventory-metrics">
        <Metric
          icon={<Boxes size={17} />}
          value={metrics.total}
          label={t("inventory.center.metrics.activeIngredients")}
        />
        <Metric
          icon={<TriangleAlert size={17} />}
          value={metrics.low}
          label={t("inventory.center.metrics.belowMin")}
          tone="warning"
        />
        <Metric
          icon={<PackageCheck size={17} />}
          value={metrics.out}
          label={t("inventory.center.metrics.outOfStock")}
          tone="danger"
        />
        <Metric
          icon={<ShoppingCart size={17} />}
          value={formatInventoryMoney(metrics.value)}
          label={t("inventory.center.metrics.stockValue")}
          tone="info"
        />
      </div>

      <InventoryOperationsPanel
        critical={inventorySignals.critical}
        low={inventorySignals.low}
        openPurchases={inventorySignals.openPurchases}
        openPurchaseTotalCents={inventorySignals.openPurchaseTotalCents}
        recentConsumptionCount={inventorySignals.recentConsumptionCount}
        recentConsumptionCostCents={inventorySignals.recentConsumptionCostCents}
        onShowLow={() => {
          setTab("ingredients");
          setStockFilter("LOW");
        }}
        onShowOut={() => {
          setTab("ingredients");
          setStockFilter("OUT");
        }}
        onShowPurchases={() => setTab("purchases")}
        onPurchaseIngredient={openPurchaseForIngredient}
      />

      {tab === "ingredients" && (
        <>
          <div className="inventory-toolbar">
            <label className="inventory-search">
              <Search size={15} />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={t("inventory.center.searchPlaceholder")}
              />
            </label>
            <div
              className="inventory-segmented"
              aria-label={t("inventory.center.balanceFilterAria")}
            >
              {(["ALL", "OK", "LOW", "OUT"] as StockFilter[]).map((value) => (
                <button
                  type="button"
                  className={stockFilter === value ? "is-active" : ""}
                  onClick={() => setStockFilter(value)}
                  key={value}
                >
                  {
                    {
                      ALL: t("inventory.center.filterAll"),
                      OK: t("inventory.center.stockStatus.ok"),
                      LOW: t("inventory.center.stockStatus.low"),
                      OUT: t("inventory.center.stockStatus.out"),
                    }[value]
                  }
                </button>
              ))}
            </div>
            <select
              value={unitFilter}
              onChange={(event) =>
                setUnitFilter(event.target.value as "ALL" | UnitOfMeasure)
              }
              aria-label={t("inventory.center.unitFilterAria")}
            >
              <option value="ALL">{t("inventory.center.allUnits")}</option>
              {(Object.keys(unitLabel) as UnitOfMeasure[]).map((unit) => (
                <option value={unit} key={unit}>
                  {unitLabel[unit]}
                </option>
              ))}
            </select>
            {canManage && (
              <button
                className="is-primary"
                type="button"
                onClick={() =>
                  setDialog({ type: "ingredient", ingredient: null })
                }
              >
                <PackagePlus size={15} />
                {t("inventory.center.newIngredient")}
              </button>
            )}
          </div>

          <div className="inventory-workspace">
            <div className="inventory-list-panel">
              <header>
                <div>
                  <strong>
                    {t("inventory.center.ingredientCount", {
                      count: filteredIngredients.length,
                    })}
                  </strong>
                  <span>{t("inventory.center.sortedByNeed")}</span>
                </div>
              </header>
              {ingredientsQuery.isLoading ? (
                <InventoryLoading
                  label={t("inventory.center.loadingStock")}
                  variant="table"
                />
              ) : filteredIngredients.length === 0 ? (
                // A lupa e "nada encontrado" so quando alguem buscou ou
                // filtrou. Sem busca, a lista vazia e um estoque sem insumos:
                // diz isso e oferece o primeiro cadastro.
                ingredientQueryActive ? (
                  <InventoryEmpty
                    icon={<Search size={20} />}
                    title={t("inventory.center.emptySearch")}
                  />
                ) : (
                  <InventoryEmpty
                    icon={<Boxes size={20} />}
                    title={t("inventory.center.emptyNoIngredients")}
                    detail={t("inventory.center.emptyNoIngredientsHint")}
                    action={
                      canManage ? (
                        <div className="inventory-section-actions">
                          <button
                            type="button"
                            onClick={() =>
                              setDialog({ type: "ingredient", ingredient: null })
                            }
                          >
                            <PackagePlus size={15} />
                            {t("inventory.center.newIngredient")}
                          </button>
                        </div>
                      ) : undefined
                    }
                  />
                )
              ) : (
                <div className="inventory-table-wrap">
                  <table className="inventory-table">
                    <thead>
                      <tr>
                        <th>{t("inventory.center.table.ingredient")}</th>
                        <th>{t("inventory.center.table.balance")}</th>
                        <th>{t("inventory.center.table.minimum")}</th>
                        <th>{t("inventory.center.table.avgCost")}</th>
                        <th>{t("inventory.center.table.status")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredIngredients.map((ingredient) => (
                        <tr
                          key={ingredient.id}
                          data-inventory-ingredient-id={ingredient.id}
                          className={
                            [
                              selectedIngredientId === ingredient.id
                                ? "is-selected"
                                : "",
                              focusedIngredientId === ingredient.id
                                ? "is-operation-focus"
                                : "",
                            ]
                              .filter(Boolean)
                              .join(" ")
                          }
                          onClick={() => setSelectedIngredientId(ingredient.id)}
                        >
                          <td>
                            <strong>{ingredient.name}</strong>
                            <span>
                              {t("inventory.center.recipeCount", {
                                count: ingredient._count?.recipeItems ?? 0,
                              })}
                            </span>
                          </td>
                          <td>
                            {formatQuantity(
                              ingredient.currentStock,
                              ingredient.unit,
                            )}
                          </td>
                          <td>
                            {formatQuantity(
                              ingredient.minimumStock,
                              ingredient.unit,
                            )}
                          </td>
                          <td>
                            {formatInventoryMoney(ingredient.averageCostCents)}
                          </td>
                          <td>
                            <StockStatus status={ingredient.stockStatus} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <RemoteDataBoundary
              state={detailState}
              updatedAt={detailQuery.dataUpdatedAt}
              surface="inventory-ingredient-detail"
              onRetry={
                selectedIngredientId ? () => detailQuery.refetch() : undefined
              }
              blockInteractionWhenStale
            >
              <IngredientDetailPanel
                ingredient={selectedIngredient}
                loading={detailQuery.isFetching}
                canManage={canManage}
                onEdit={() =>
                  selectedIngredient &&
                  setDialog({
                    type: "ingredient",
                    ingredient: selectedIngredient,
                  })
                }
                onAction={(mode) =>
                  setDialog({
                    type: "stock",
                    mode,
                    ingredientId: selectedIngredient?.id,
                  })
                }
                onPurchase={() =>
                  selectedIngredient &&
                  openPurchaseForIngredient(selectedIngredient)
                }
              />
            </RemoteDataBoundary>
          </div>
        </>
      )}

      {tab === "movements" && (
        <MovementsView
          movements={movements}
          loading={movementsQuery.isLoading}
          canManage={canManage}
          onAction={(mode) => setDialog({ type: "stock", mode })}
        />
      )}

      {tab === "suppliers" && (
        <SuppliersView
          suppliers={suppliers}
          loading={suppliersQuery.isLoading}
          canManage={canManageSuppliers}
          onCreate={() => setDialog({ type: "supplier", supplier: null })}
          onEdit={(supplier) => setDialog({ type: "supplier", supplier })}
        />
      )}

      {tab === "menu" && (
        <MenuStockDiagnosis
          token={token}
          canView={canView && canViewProducts}
        />
      )}

      {tab === "purchases" && (
        <PurchasesView
          purchases={purchases}
          loading={purchasesQuery.isLoading}
          canManage={canManage}
          saving={saving}
          onCreate={() => setDialog({ type: "purchase" })}
          onReceive={(purchase) => void receivePurchase(purchase)}
        />
      )}

      <DialogPresence>{dialog?.type === "ingredient" && (
        <IngredientDialog
          ingredient={dialog.ingredient}
          saving={saving}
          onSave={saveIngredient}
          onClose={() => setDialog(null)}
        />
      )}</DialogPresence>
      <DialogPresence>{dialog?.type === "stock" && (
        <StockActionDialog
          mode={dialog.mode}
          ingredients={ingredients}
          initialIngredientId={dialog.ingredientId}
          saving={saving}
          onSave={saveStockAction}
          onClose={() => setDialog(null)}
        />
      )}</DialogPresence>
      <DialogPresence>{dialog?.type === "supplier" && (
        <SupplierDialog
          supplier={dialog.supplier}
          saving={saving}
          onSave={saveSupplier}
          onClose={() => setDialog(null)}
        />
      )}</DialogPresence>
      <DialogPresence>{dialog?.type === "purchase" && (
        <PurchaseOrderDialog
          ingredients={ingredients}
          suppliers={suppliers}
          initialLine={dialog.initialLine}
          saving={saving}
          onSave={savePurchase}
          onClose={() => setDialog(null)}
        />
      )}</DialogPresence>

      {message && (
        <div className="inventory-message" role="status">
          <span>{message}</span>
          <button
            type="button"
            onClick={() => setMessage(null)}
            aria-label={t("inventory.center.closeMessage")}
          >
            <X size={14} />
          </button>
        </div>
      )}
      </section>
    </RemoteDataGroup>
  );
}

function InventoryOperationsPanel({
  critical,
  low,
  openPurchases,
  openPurchaseTotalCents,
  recentConsumptionCount,
  recentConsumptionCostCents,
  onShowLow,
  onShowOut,
  onShowPurchases,
  onPurchaseIngredient,
}: {
  critical: Ingredient[];
  low: Ingredient[];
  openPurchases: PurchaseOrder[];
  openPurchaseTotalCents: number;
  recentConsumptionCount: number;
  recentConsumptionCostCents: number;
  onShowLow: () => void;
  onShowOut: () => void;
  onShowPurchases: () => void;
  onPurchaseIngredient: (ingredient: Ingredient) => void;
}) {
  const { t } = useTranslation();
  const attention = [...critical, ...low].slice(0, 4);
  const healthTone = critical.length
    ? "is-danger"
    : low.length
      ? "is-warning"
      : "is-ok";

  return (
    <section
      className="inventory-ops-panel"
      aria-label={t("inventory.center.ops.panelAria")}
    >
      <article className={healthTone}>
        <div>
          <span>{t("inventory.center.ops.priorityNow")}</span>
          <strong>
            {critical.length
              ? t("inventory.center.ops.zeroCount", { count: critical.length })
              : low.length
                ? t("inventory.center.ops.belowMinCount", {
                    count: low.length,
                  })
                : t("inventory.center.ops.withinMin")}
          </strong>
          <p>
            {critical.length
              ? t("inventory.center.ops.zeroHint")
              : low.length
                ? t("inventory.center.ops.lowHint")
                : t("inventory.center.ops.okHint")}
          </p>
        </div>
        <div className="inventory-ops-actions">
          {critical.length > 0 && (
            <button type="button" onClick={onShowOut}>
              {t("inventory.center.ops.viewZero")}
            </button>
          )}
          {low.length > 0 && (
            <button type="button" onClick={onShowLow}>
              {t("inventory.center.ops.viewLow")}
            </button>
          )}
        </div>
      </article>

      <article>
        <div>
          <span>{t("inventory.center.ops.openPurchases")}</span>
          <strong>{openPurchases.length}</strong>
          <p>
            {t("inventory.center.ops.awaitingReceipt", {
              amount: formatInventoryMoney(openPurchaseTotalCents),
            })}
          </p>
        </div>
        <button type="button" onClick={onShowPurchases}>
          {t("inventory.center.ops.openPurchasesButton")}
        </button>
      </article>

      <article>
        <div>
          <span>{t("inventory.center.ops.consumption24h")}</span>
          <strong>{recentConsumptionCount}</strong>
          <p>
            {t("inventory.center.ops.consumedBySales", {
              amount: formatInventoryMoney(recentConsumptionCostCents),
            })}
          </p>
        </div>
      </article>

      <article className="inventory-restock-card">
        <div>
          <span>{t("inventory.center.ops.restockQueue")}</span>
          <strong>{attention.length || t("inventory.center.ops.free")}</strong>
        </div>
        {attention.length ? (
          <ul>
            {attention.map((ingredient) => (
              <li key={ingredient.id}>
                <span>
                  {ingredient.name}
                  <small>
                    {t("inventory.center.ops.currentVsMin", {
                      current: formatQuantity(
                        ingredient.currentStock,
                        ingredient.unit,
                      ),
                      minimum: formatQuantity(
                        ingredient.minimumStock,
                        ingredient.unit,
                      ),
                    })}
                  </small>
                </span>
                <button
                  type="button"
                  onClick={() => onPurchaseIngredient(ingredient)}
                >
                  {t("inventory.center.ops.buy")}
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p>{t("inventory.center.ops.noRestock")}</p>
        )}
      </article>
    </section>
  );
}

function IngredientDetailPanel({
  ingredient,
  loading,
  canManage,
  onEdit,
  onAction,
  onPurchase,
}: {
  ingredient: Awaited<ReturnType<typeof api.ingredient>> | Ingredient | null;
  loading: boolean;
  canManage: boolean;
  onEdit: () => void;
  onAction: (mode: StockActionMode) => void;
  onPurchase: () => void;
}) {
  const { t } = useTranslation();
  if (!ingredient) {
    return (
      <aside className="inventory-detail is-empty">
        <Boxes size={24} />
        <strong>{t("inventory.center.detail.emptyTitle")}</strong>
        <span>{t("inventory.center.detail.emptyHint")}</span>
      </aside>
    );
  }
  const detail = "stockMovements" in ingredient ? ingredient : null;
  return (
    <aside className="inventory-detail">
      <header>
        <div>
          <span>{t("inventory.center.detail.kicker")}</span>
          <h3>{ingredient.name}</h3>
        </div>
        {canManage && (
          <button
            type="button"
            title={t("inventory.center.detail.edit")}
            onClick={onEdit}
          >
            <Pencil size={15} />
          </button>
        )}
      </header>
      <div className="inventory-detail-status">
        <StockStatus status={ingredient.stockStatus} />
        {!ingredient.isActive && (
          <span className="inventory-inactive">
            {t("inventory.center.detail.inactive")}
          </span>
        )}
      </div>
      <dl className="inventory-detail-grid">
        <div>
          <dt>{t("inventory.center.detail.currentBalance")}</dt>
          <dd>{formatQuantity(ingredient.currentStock, ingredient.unit)}</dd>
        </div>
        <div>
          <dt>{t("inventory.center.detail.minStock")}</dt>
          <dd>{formatQuantity(ingredient.minimumStock, ingredient.unit)}</dd>
        </div>
        <div>
          <dt>{t("inventory.center.detail.avgCost")}</dt>
          <dd>{formatInventoryMoney(ingredient.averageCostCents)}</dd>
        </div>
        <div>
          <dt>{t("inventory.center.detail.stockValue")}</dt>
          <dd>{formatInventoryMoney(ingredient.stockValueCents)}</dd>
        </div>
      </dl>
      {canManage && (
        <div className="inventory-quick-actions">
          <button type="button" onClick={() => onAction("in")}>
            <ArrowDownToLine size={15} />
            {t("inventory.center.detail.in")}
          </button>
          <button type="button" onClick={() => onAction("out")}>
            <ArrowUpFromLine size={15} />
            {t("inventory.center.detail.out")}
          </button>
          <button type="button" onClick={() => onAction("adjust")}>
            <Scale size={15} />
            {t("inventory.center.detail.adjust")}
          </button>
          <button
            type="button"
            className="is-danger"
            onClick={() => onAction("waste")}
          >
            <Trash2 size={15} />
            {t("inventory.center.detail.waste")}
          </button>
          <button type="button" className="is-wide" onClick={onPurchase}>
            <ShoppingCart size={15} />
            {t("inventory.center.detail.createPurchase")}
          </button>
        </div>
      )}
      <section className="inventory-detail-section">
        <header>
          <strong>{t("inventory.center.detail.usedInProducts")}</strong>
          <span>
            {detail?.recipeItems.length ?? ingredient._count?.recipeItems ?? 0}
          </span>
        </header>
        {detail?.recipeItems.length ? (
          <ul>
            {detail.recipeItems.slice(0, 6).map((item) => (
              <li key={item.id}>
                <span>{item.recipe.product.name}</span>
                <strong>
                  {formatQuantity(item.quantity, ingredient.unit)}
                </strong>
              </li>
            ))}
          </ul>
        ) : (
          <p>{t("inventory.center.detail.noRecipes")}</p>
        )}
      </section>
      <section className="inventory-detail-section">
        <header>
          <strong>{t("inventory.center.detail.lastMovements")}</strong>
          {loading && <RefreshCcw size={13} />}
        </header>
        {detail?.stockMovements.length ? (
          <ul>
            {detail.stockMovements.slice(0, 6).map((movement) => (
              <li key={movement.id}>
                <span>{movementLabel[movement.type]}</span>
                <strong
                  className={
                    movement.quantity < 0 ? "is-negative" : "is-positive"
                  }
                >
                  {movement.quantity > 0 ? "+" : ""}
                  {formatQuantity(movement.quantity, ingredient.unit)}
                </strong>
              </li>
            ))}
          </ul>
        ) : (
          <p>{t("inventory.center.detail.noMovements")}</p>
        )}
      </section>
    </aside>
  );
}

function MovementsView({
  movements,
  loading,
  canManage,
  onAction,
}: {
  movements: Awaited<ReturnType<typeof api.stockMovements>>["data"];
  loading: boolean;
  canManage: boolean;
  onAction: (mode: StockActionMode) => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="inventory-section-view">
      <header>
        <div>
          <span>{t("inventory.center.movements.kicker")}</span>
          <h3>{t("inventory.center.movements.title")}</h3>
        </div>
        {canManage && (
          <div className="inventory-section-actions">
            <button type="button" onClick={() => onAction("in")}>
              <ArrowDownToLine size={15} />
              {t("inventory.center.detail.in")}
            </button>
            <button type="button" onClick={() => onAction("out")}>
              <ArrowUpFromLine size={15} />
              {t("inventory.center.detail.out")}
            </button>
            <button type="button" onClick={() => onAction("adjust")}>
              <Scale size={15} />
              {t("inventory.center.movements.adjust")}
            </button>
            <button type="button" onClick={() => onAction("waste")}>
              <Trash2 size={15} />
              {t("inventory.center.detail.waste")}
            </button>
          </div>
        )}
      </header>
      {loading ? (
        <InventoryLoading
          label={t("inventory.center.movements.loading")}
          variant="table"
        />
      ) : movements.length === 0 ? (
        <InventoryEmpty
          icon={<ClipboardList size={20} />}
          title={t("inventory.center.movements.empty")}
        />
      ) : (
        <div className="inventory-table-wrap">
          <table className="inventory-table">
            <thead>
              <tr>
                <th>{t("inventory.center.movements.date")}</th>
                <th>{t("inventory.center.table.ingredient")}</th>
                <th>{t("inventory.center.movements.movement")}</th>
                <th>{t("inventory.center.movements.quantity")}</th>
                <th>{t("inventory.center.movements.reason")}</th>
                <th>{t("inventory.center.movements.cost")}</th>
              </tr>
            </thead>
            <tbody>
              {movements.map((movement) => (
                <tr key={movement.id}>
                  <td>
                    {formatDateTime(movement.createdAt)}
                  </td>
                  <td>
                    <strong>{movement.ingredient.name}</strong>
                  </td>
                  <td>{movementLabel[movement.type]}</td>
                  <td
                    className={
                      movement.quantity < 0 ? "is-negative" : "is-positive"
                    }
                  >
                    {movement.quantity > 0 ? "+" : ""}
                    {formatQuantity(
                      movement.quantity,
                      movement.ingredient.unit,
                    )}
                  </td>
                  <td>
                    {movement.reason || t("inventory.center.movements.noNote")}
                  </td>
                  <td>
                    {movement.totalCostCents == null
                      ? "—"
                      : formatInventoryMoney(movement.totalCostCents)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function SuppliersView({
  suppliers,
  loading,
  canManage,
  onCreate,
  onEdit,
}: {
  suppliers: Supplier[];
  loading: boolean;
  canManage: boolean;
  onCreate: () => void;
  onEdit: (supplier: Supplier) => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="inventory-section-view">
      <header>
        <div>
          <span>{t("inventory.center.suppliers.kicker")}</span>
          <h3>{t("inventory.center.suppliers.title")}</h3>
        </div>
        {canManage && (
          <button type="button" className="is-primary" onClick={onCreate}>
            <PackagePlus size={15} />
            {t("inventory.center.suppliers.newSupplier")}
          </button>
        )}
      </header>
      {loading ? (
        <InventoryLoading
          label={t("inventory.center.suppliers.loading")}
          variant="cards"
        />
      ) : suppliers.length === 0 ? (
        <InventoryEmpty
          icon={<Users size={20} />}
          title={t("inventory.center.suppliers.empty")}
        />
      ) : (
        <div className="supplier-list">
          {suppliers.map((supplier) => (
            <article key={supplier.id}>
              <div>
                <strong>{supplier.name}</strong>
                <span>
                  {supplier.document ||
                    supplier.email ||
                    t("inventory.center.suppliers.noDocEmail")}
                </span>
              </div>
              <dl>
                <div>
                  <dt>{t("inventory.center.suppliers.phone")}</dt>
                  <dd>
                    {supplier.phone ||
                      t("inventory.center.suppliers.notInformed")}
                  </dd>
                </div>
                <div>
                  <dt>{t("inventory.center.suppliers.purchases")}</dt>
                  <dd>{supplier._count?.purchaseOrders ?? 0}</dd>
                </div>
              </dl>
              <span
                className={
                  supplier.isActive
                    ? "supplier-state is-active"
                    : "supplier-state"
                }
              >
                {supplier.isActive
                  ? t("inventory.center.suppliers.active")
                  : t("inventory.center.suppliers.inactive")}
              </span>
              {canManage && (
                <button
                  type="button"
                  title={t("inventory.center.suppliers.edit")}
                  onClick={() => onEdit(supplier)}
                >
                  <Pencil size={15} />
                </button>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function PurchasesView({
  purchases,
  loading,
  canManage,
  saving,
  onCreate,
  onReceive,
}: {
  purchases: PurchaseOrder[];
  loading: boolean;
  canManage: boolean;
  saving: boolean;
  onCreate: () => void;
  onReceive: (purchase: PurchaseOrder) => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="inventory-section-view">
      <header>
        <div>
          <span>{t("inventory.center.purchases.kicker")}</span>
          <h3>{t("inventory.center.purchases.title")}</h3>
        </div>
        {canManage && (
          <button type="button" className="is-primary" onClick={onCreate}>
            <PackagePlus size={15} />
            {t("inventory.center.purchases.newOrder")}
          </button>
        )}
      </header>
      {loading ? (
        <InventoryLoading
          label={t("inventory.center.purchases.loading")}
          variant="cards"
        />
      ) : purchases.length === 0 ? (
        <InventoryEmpty
          icon={<Truck size={20} />}
          title={t("inventory.center.purchases.empty")}
        />
      ) : (
        <div className="purchase-list">
          {purchases.map((purchase) => (
            <article key={purchase.id}>
              <header>
                <div>
                  <span>
                    {purchase.supplier?.name ??
                      t("inventory.center.purchases.noSupplier")}
                  </span>
                  <strong>{formatInventoryMoney(purchase.totalCents)}</strong>
                </div>
                <PurchaseStatus status={purchase.status} />
              </header>
              <ul>
                {purchase.items.map((item) => (
                  <li key={item.id}>
                    <span>{item.ingredient.name}</span>
                    <strong>
                      {formatQuantity(item.quantity, item.ingredient.unit)} ·{" "}
                      {formatInventoryMoney(item.unitCostCents)}
                    </strong>
                  </li>
                ))}
              </ul>
              <footer>
                <span>
                  {t("inventory.center.purchases.createdAt", {
                    date: formatDate(purchase.createdAt),
                  })}
                </span>
                <div className="inv-po-actions">
                  <PrintButton
                    load={(token) =>
                      api.documents.purchaseOrder(token, purchase.id)
                    }
                    escposPath={`purchase-orders/${purchase.id}`}
                    reference={{ type: "purchase_order", id: purchase.id }}
                    permission="document.print_purchase_order"
                    label={t("inventory.center.purchases.print")}
                  />
                  {canManage &&
                    purchase.status !== "RECEIVED" &&
                    purchase.status !== "CANCELLED" && (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => onReceive(purchase)}
                      >
                        <PackageCheck size={15} />
                        {t("inventory.center.purchases.receive")}
                      </button>
                    )}
                </div>
              </footer>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function InventoryTabButton({
  active,
  onClick,
  icon,
  label,
  badge,
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
  badge?: number;
}) {
  return (
    <button
      type="button"
      className={active ? "is-active" : ""}
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
      {typeof badge === "number" && <small>{badge}</small>}
    </button>
  );
}

function Metric({
  icon,
  value,
  label,
  tone = "",
}: {
  icon: ReactNode;
  value: string | number;
  label: string;
  tone?: string;
}) {
  return (
    <div className={tone ? `inventory-metric is-${tone}` : "inventory-metric"}>
      <span>{icon}</span>
      <div>
        <strong>{value}</strong>
        <small>{label}</small>
      </div>
    </div>
  );
}

function StockStatus({ status }: { status: Ingredient["stockStatus"] }) {
  const { t } = useTranslation();
  return (
    <span className={`stock-status is-${status.toLocaleLowerCase()}`}>
      {
        {
          OK: t("inventory.center.stockStatus.ok"),
          LOW: t("inventory.center.stockStatus.low"),
          OUT: t("inventory.center.stockStatus.out"),
        }[status]
      }
    </span>
  );
}

function PurchaseStatus({ status }: { status: PurchaseOrder["status"] }) {
  const { t } = useTranslation();
  const label = {
    DRAFT: t("inventory.center.purchaseStatus.draft"),
    ORDERED: t("inventory.center.purchaseStatus.ordered"),
    PARTIALLY_RECEIVED: t("inventory.center.purchaseStatus.partial"),
    RECEIVED: t("inventory.center.purchaseStatus.received"),
    CANCELLED: t("inventory.center.purchaseStatus.cancelled"),
  }[status];
  return (
    <span className={`purchase-status is-${status.toLocaleLowerCase()}`}>
      {label}
    </span>
  );
}

function InventoryEmpty({
  icon,
  title,
  detail,
  action,
}: {
  icon: ReactNode;
  title: string;
  detail?: string;
  action?: ReactNode;
}) {
  return (
    <div className="inventory-empty">
      {icon}
      <strong>{title}</strong>
      {detail ? <span>{detail}</span> : null}
      {action}
    </div>
  );
}

function InventoryLoading({
  label,
  variant,
}: {
  label: string;
  variant: "table" | "cards";
}) {
  return (
    <div role="status" style={{ padding: 12 }}>
      <span className="ros-sr-only">{label}</span>
      {variant === "cards" ? (
        <div
          aria-hidden="true"
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
            gap: 10,
          }}
        >
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} height={94} radius={10} />
          ))}
        </div>
      ) : (
        <div aria-hidden="true" style={{ display: "grid", gap: 10 }}>
          <Skeleton width="38%" height={12} radius={6} />
          {[0, 1, 2, 3, 4].map((index) => (
            <Skeleton key={index} height={18} radius={6} />
          ))}
        </div>
      )}
    </div>
  );
}
