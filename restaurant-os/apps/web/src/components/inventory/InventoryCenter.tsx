import "./substrate.css";
import "./inventory-workbench.css";
import {
  InventoryLayer,
  InventoryPagination,
} from "./inventory-workspace";
import { loadInventoryCatalog } from "./inventory-catalog";
import { DialogPresence } from "../../ui/dialog-presence";
import {
  keepPreviousData,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { formatDate, formatDateTime } from "../../ui/formatters";
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  Boxes,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  HelpCircle,
  Minus,
  PackageCheck,
  PackagePlus,
  Pencil,
  Plus,
  RefreshCcw,
  Save,
  Search,
  Scale,
  ShoppingCart,
  Trash2,
  Truck,
  Users,
  UtensilsCrossed,
  X,
} from "lucide-react";
import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import { MenuStockDiagnosis } from "./MenuStockDiagnosis";
import {
  api,
  type Ingredient,
  type IngredientDetail,
  type IngredientInput,
  type PurchaseOrder,
  type Supplier,
  type StockMovementType,
  type UnitOfMeasure,
  type WasteReason,
} from "../../lib/api";
import { useBrandLens } from "../../lib/brand-lens";
import { PrintButton } from "../documents/PrintButton";
import { Skeleton } from "../../ui/components";
import {
  IngredientDialog,
  PurchaseOrderDialog,
  RegisterDialog,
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
  wasteReasonLabel,
} from "./inventory.utils";
import {
  MIN_QUANTITY,
  alternateDisplay,
  balanceScale,
  lineTotalCents,
  portionDisplay,
  quantityFromInput,
  roundQuantity,
  salesPossible,
  smallUnitOf,
  upsertRecipeItem,
  wasteInsights,
  weightedAverageCents,
} from "./inventory-quantity";
import {
  deriveRemoteDataState,
  oldestRemoteUpdate,
} from "../../lib/remote-data-state";
import { RemoteDataBoundary } from "../remote-data/RemoteDataBoundary";
import { useOnlineStatus } from "../remote-data/use-online-status";
import { RemoteDataGroup } from "../remote-data/RemoteDataGroup";

type InventoryTab = "ingredients" | "menu" | "movements" | "purchases";
type StockFilter = "ALL" | "OK" | "LOW" | "OUT" | "INACTIVE";
// Janela baixa mostra menos linhas por pagina: pagina em vez de rolar.
const shortWindow = () =>
  Boolean(window.matchMedia?.("(max-height: 740px)").matches);
const INGREDIENTS_PER_PAGE = 20;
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
  | {
      type: "purchase";
      initialLine?: PurchaseSeedLine;
      initialSupplierId?: string;
    }
  | { type: "receive"; purchase: PurchaseOrder }
  | { type: "register" }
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
  // Marca separada ve o estoque dela. Marca que compartilha e a loja principal
  // veem o da operacao, de onde elas baixam. "Todas as marcas" ve todos.
  const lens = useBrandLens();
  const ownStockBrandId = lens.activeBrand?.ownStockAt
    ? lens.activeBrand.id
    : null;
  const stockScope = ownStockBrandId ?? (lens.activeBrand ? "none" : null);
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
  const [messageError, setMessageError] = useState(false);
  const mutationPending = useRef(false);
  const [ingredientPage, setIngredientPage] = useState(1);
  const [movementPage, setMovementPage] = useState(1);
  const [movementType, setMovementType] = useState<"ALL" | StockMovementType>(
    "ALL",
  );
  const [movementIngredient, setMovementIngredient] = useState("");
  const [movementFrom, setMovementFrom] = useState("");
  const [detailOpen, setDetailOpen] = useState(false);
  const [explainOpen, setExplainOpen] = useState(false);
  const [purchaseView, setPurchaseView] = useState<"orders" | "suppliers">(
    "orders",
  );
  const [compact, setCompact] = useState(
    () => window.matchMedia("(max-width: 1100px)").matches,
  );
  const listRef = useRef<HTMLDivElement>(null);
  const centerRef = useRef<HTMLElement>(null);
  const pageSize = INGREDIENTS_PER_PAGE;
  const [movementsPerPage] = useState(() => (shortWindow() ? 6 : 12));

  useEffect(() => {
    const media = window.matchMedia("(max-width: 1100px)");
    const update = () => {
      setCompact(media.matches);
      if (!media.matches) setDetailOpen(false);
    };
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);

  // Cadencia garantida < staleAfterMs: o agregado do estoque usa 2min, entao
  // TODA fonte dele (inclusive fornecedores, cuja propria janela e 5min)
  // precisa de retaguarda W/2 da janela mais apertada que alimenta.
  const ingredientsQuery = useQuery({
    queryKey: ["ingredients", "inventory", stockScope],
    queryFn: ({ signal }) =>
      loadInventoryCatalog(
        (page) =>
          api.ingredients(token as string, {
            ...(stockScope ? { brandId: stockScope } : {}),
            page,
            limit: 200,
            sort: "low-stock",
          }),
        signal,
      ),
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
    queryKey: [
      "stock-movements",
      "inventory",
      movementPage,
      movementType,
      movementIngredient,
      movementFrom,
    ],
    queryFn: () =>
      api.stockMovements(token as string, {
        page: movementPage,
        limit: movementsPerPage,
        ...(movementType !== "ALL" ? { type: movementType } : {}),
        ...(movementIngredient ? { ingredientId: movementIngredient } : {}),
        ...(movementFrom
          ? { from: new Date(`${movementFrom}T00:00:00`).toISOString() }
          : {}),
      }),
    placeholderData: keepPreviousData,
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

  const ingredients = useMemo(() => ingredientsQuery.data?.data ?? [], [ingredientsQuery.data]);
  const movements = movementsQuery.data?.data ?? [];
  const suppliers = suppliersQuery.data ?? [];
  const purchases = useMemo(() => purchasesQuery.data ?? [], [purchasesQuery.data]);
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
  const authorityReady = online && (inventoryState === "ready" || inventoryState === "ready-empty");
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
    return {
      critical,
      low,
      openPurchases,
      openPurchaseTotalCents: openPurchases.reduce(
        (total, purchase) => total + purchase.totalCents,
        0,
      ),
    };
  }, [ingredients, purchases]);

  useEffect(() => {
    if (!selectedIngredientId && ingredients[0]) {
      setSelectedIngredientId(ingredients[0].id);
      return;
    }
  }, [ingredients, selectedIngredientId]);

  useEffect(() => {
    if (!focusedIngredientId) return;
    setTab("ingredients");
    setSelectedIngredientId(focusedIngredientId);
    setDetailOpen(true);
    const timer = window.setTimeout(() => {
      document
        .querySelector<HTMLElement>(
          `[data-inventory-ingredient-id="${focusedIngredientId}"]`,
        )
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 100);
    return () => window.clearTimeout(timer);
  }, [focusedIngredientId]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), 5_000);
    return () => window.clearTimeout(timer);
  }, [message]);

  const filteredIngredients = useMemo(() => {
    const rank = { OUT: 0, LOW: 1, OK: 2 };
    return ingredients
      .filter((ingredient) => {
        if (
          deferredSearch &&
          !ingredient.name.toLocaleLowerCase().includes(deferredSearch)
        ) {
          return false;
        }
        if (stockFilter === "INACTIVE") {
          if (ingredient.isActive) return false;
        } else {
          if (!ingredient.isActive) return false;
          if (stockFilter !== "ALL" && ingredient.stockStatus !== stockFilter) {
            return false;
          }
        }
        return unitFilter === "ALL" || ingredient.unit === unitFilter;
      })
      .sort(
        (left, right) =>
          rank[left.stockStatus] - rank[right.stockStatus] ||
          (right._count?.recipeItems ?? 0) - (left._count?.recipeItems ?? 0),
      );
  }, [deferredSearch, ingredients, stockFilter, unitFilter]);
  useEffect(() => {
    setIngredientPage(1);
  }, [deferredSearch, stockFilter, unitFilter]);
  const safeIngredientPage = Math.min(
    ingredientPage,
    Math.max(1, Math.ceil(filteredIngredients.length / pageSize)),
  );
  const visibleIngredients = filteredIngredients.slice(
    (safeIngredientPage - 1) * pageSize,
    safeIngredientPage * pageSize,
  );
  const ingredientQueryActive =
    deferredSearch !== "" || stockFilter !== "ALL" || unitFilter !== "ALL";
  // Quem chega de um alerta precisa achar o ingrediente, mesmo fora da 1a pagina.
  // Uma vez por alerta: repetir apagaria o filtro que a pessoa escolher depois.
  const handledFocus = useRef<string | null>(null);
  useEffect(() => {
    if (!focusedIngredientId || handledFocus.current === focusedIngredientId)
      return;
    if (!ingredients.some((item) => item.id === focusedIngredientId)) return;
    handledFocus.current = focusedIngredientId;
    setStockFilter("ALL");
    setSearch("");
    setUnitFilter("ALL");
    const rank = { OUT: 0, LOW: 1, OK: 2 };
    const position = ingredients
      .filter((item) => item.isActive)
      .sort(
        (left, right) =>
          rank[left.stockStatus] - rank[right.stockStatus] ||
          (right._count?.recipeItems ?? 0) - (left._count?.recipeItems ?? 0),
      )
      .findIndex((item) => item.id === focusedIngredientId);
    if (position >= 0) {
      window.setTimeout(
        () => setIngredientPage(Math.floor(position / pageSize) + 1),
        0,
      );
    }
  }, [focusedIngredientId, ingredients, pageSize]);

  // Saldo negativo nao vale dinheiro: somar -R$ 135 escondia o valor do resto.
  const metrics = useMemo(() => {
    const active = ingredients.filter((ingredient) => ingredient.isActive);
    return {
      total: active.length,
      low: active.filter((ingredient) => ingredient.stockStatus === "LOW").length,
      out: active.filter((ingredient) => ingredient.stockStatus === "OUT").length,
      ok: active.filter((ingredient) => ingredient.stockStatus === "OK").length,
      value: ingredients.reduce(
        (total, ingredient) =>
          total + Math.max(ingredient.stockValueCents, 0),
        0,
      ),
    };
  }, [ingredients]);

  // O que ja foi pedido e nao chegou: evita comprar duas vezes o mesmo insumo.
  // Rascunho (a IA gera) ainda nao foi pedido a ninguem: nao esta a caminho.
  const onTheWay = useMemo(
    () =>
      inventorySignals.openPurchases.filter(
        (purchase) => purchase.status !== "DRAFT",
      ),
    [inventorySignals.openPurchases],
  );
  const inbound = useMemo(() => {
    const quantities = new Map<string, number>();
    for (const purchase of onTheWay) {
      for (const item of purchase.items) {
        const missing = item.quantity - (item.receivedQuantity ?? 0);
        if (missing > 0) {
          quantities.set(
            item.ingredientId,
            roundQuantity((quantities.get(item.ingredientId) ?? 0) + missing),
          );
        }
      }
    }
    return quantities;
  }, [onTheWay]);
  const openPurchaseValue = onTheWay.reduce(
    (total, purchase) =>
      total +
      purchase.items.reduce(
        (sum, item) =>
          sum +
          lineTotalCents(
            Math.max(item.quantity - (item.receivedQuantity ?? 0), 0),
            item.unitCostCents,
          ),
        0,
      ),
    0,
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
      queryClient.invalidateQueries({
        queryKey: ["operational-alerts-summary"],
      }),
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
    if (canManage && !mutationPending.current)
      setDialog({ type: "purchase", initialLine: purchaseSeedFor(ingredient) });
  }

  async function saveIngredient(input: IngredientInput) {
    if (
      !token ||
      !canManage ||
      !authorityReady ||
      mutationPending.current ||
      dialog?.type !== "ingredient"
    )
      return false;
    mutationPending.current = true;
    setMessageError(false);
    setSaving(true);
    try {
      const result = dialog.ingredient
        ? await api.updateIngredient(token, dialog.ingredient.id, input)
        : await api.createIngredient(
            token,
            ownStockBrandId ? { ...input, brandId: ownStockBrandId } : input,
          );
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
      setMessageError(true);
      setMessage(getInventoryErrorMessage(error));
      return false;
    } finally {
      mutationPending.current = false;
      setSaving(false);
    }
  }

  /*
   * A PUT da ficha troca a lista inteira. Le a ficha na hora de gravar e muda so
   * a linha deste insumo: os outros ingredientes e o modo de preparo do prato
   * nao podem sumir porque alguem acertou os gramas de presunto.
   */
  async function savePortion(
    productId: string,
    ingredientId: string,
    quantity: number,
  ) {
    if (!token || !canManage || !authorityReady || mutationPending.current)
      return false;
    mutationPending.current = true;
    setMessageError(false);
    setSaving(true);
    try {
      const current = await api.productRecipe(token, productId);
      await api.updateProductRecipe(token, productId, {
        instructions: current.recipe?.instructions ?? null,
        items: upsertRecipeItem(
          (current.recipe?.items ?? []).map((item) => ({
            ingredientId: item.ingredientId,
            quantity: item.quantity,
          })),
          ingredientId,
          quantity,
        ),
      });
      await refresh();
      setMessage(t("inventory.center.toasts.portionSaved"));
      return true;
    } catch (error) {
      setMessageError(true);
      setMessage(getInventoryErrorMessage(error));
      return false;
    } finally {
      mutationPending.current = false;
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
    if (!token || !canManage || !authorityReady || mutationPending.current) return false;
    mutationPending.current = true;
    setMessageError(false);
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
      setMessageError(true);
      setMessage(getInventoryErrorMessage(error));
      return false;
    } finally {
      mutationPending.current = false;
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
    if (
      !token ||
      !canManageSuppliers ||
      !authorityReady ||
      mutationPending.current ||
      dialog?.type !== "supplier"
    )
      return false;
    mutationPending.current = true;
    setMessageError(false);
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
      setMessageError(true);
      setMessage(getInventoryErrorMessage(error));
      return false;
    } finally {
      mutationPending.current = false;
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
    if (!token || !canManage || !authorityReady || mutationPending.current) return false;
    mutationPending.current = true;
    setMessageError(false);
    setSaving(true);
    try {
      await api.createPurchaseOrder(token, input);
      await refresh();
      setDialog(null);
      setTab("purchases");
      setMessage(t("inventory.center.toasts.purchaseCreated"));
      return true;
    } catch (error) {
      setMessageError(true);
      setMessage(getInventoryErrorMessage(error));
      return false;
    } finally {
      mutationPending.current = false;
      setSaving(false);
    }
  }

  async function receivePurchase(purchase: PurchaseOrder) {
    if (
      !token ||
      !canManage ||
      !authorityReady ||
      mutationPending.current ||
      purchase.status === "RECEIVED" ||
      purchase.status === "CANCELLED"
    )
      return;
    mutationPending.current = true;
    setMessageError(false);
    setSaving(true);
    try {
      await api.receivePurchaseOrder(token, purchase.id);
      await refresh();
      setDialog(null);
      setMessage(t("inventory.center.toasts.purchaseReceived"));
      window.requestAnimationFrame(() =>
        centerRef.current
          ?.querySelector<HTMLButtonElement>(
            ".inventory-tabs button[aria-pressed='true']",
          )
          ?.focus({ preventScroll: true }),
      );
    } catch (error) {
      setMessageError(true);
      setMessage(getInventoryErrorMessage(error));
    } finally {
      mutationPending.current = false;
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

  const detailPanel = (
    <IngredientDetailPanel
      key={selectedIngredient?.id ?? "none"}
      token={token}
      canViewProducts={canViewProducts}
      saving={saving}
      inboundQuantity={
        selectedIngredient ? inbound.get(selectedIngredient.id) : undefined
      }
      onSavePortion={savePortion}
      onSeeMovements={() => {
        if (!selectedIngredient) return;
        setMovementIngredient(selectedIngredient.id);
        setMovementType("ALL");
        setMovementFrom("");
        setMovementPage(1);
        setDetailOpen(false);
        setTab("movements");
      }}
      ingredient={selectedIngredient}
      loading={detailQuery.isFetching}
      canManage={canManage}
      onEdit={() =>
        selectedIngredient &&
        setDialog({ type: "ingredient", ingredient: selectedIngredient })
      }
      onAction={(mode) =>
        setDialog({ type: "stock", mode, ingredientId: selectedIngredient?.id })
      }
      onPurchase={() =>
        selectedIngredient && openPurchaseForIngredient(selectedIngredient)
      }
    />
  );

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
      <section ref={centerRef} className="inventory-center inventory-workbench inv2">
        <div className="inv2-rail">
          {canManage && (
            <button
              type="button"
              className="is-primary inv2-register"
              onClick={() => setDialog({ type: "register" })}
            >
              {t("inventory.center.register")}
            </button>
          )}
          <nav
            className="inventory-tabs"
            aria-label={t("inventory.center.tabsAria")}
          >
            <InventoryTabButton
              active={tab === "ingredients"}
              onClick={() => setTab("ingredients")}
              icon={<Boxes size={16} />}
              label={t("inventory.center.tabs.ingredients")}
              badge={metrics.out + metrics.low}
              tone="danger"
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
            />
            <InventoryTabButton
              active={tab === "purchases"}
              onClick={() => setTab("purchases")}
              icon={<Truck size={16} />}
              label={t("inventory.center.tabs.purchases")}
              badge={onTheWay.length}
              tone="info"
            />
          </nav>
          <div className="inv2-rail-spacer" />
          <div className="inv2-figure">
            <small>{t("inventory.center.metrics.stockValue")}</small>
            <strong>{formatInventoryMoney(metrics.value)}</strong>
          </div>
          <button
            type="button"
            className="inv2-figure"
            onClick={() => {
              setTab("purchases");
              setPurchaseView("orders");
            }}
          >
            <small>{t("inventory.center.pulse.onTheWay")}</small>
            <strong>{formatInventoryMoney(openPurchaseValue)}</strong>
          </button>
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
          <div className="inv2-rail-actions">
            <button type="button" onClick={() => setExplainOpen(true)}>
              <HelpCircle size={15} />
              {t("inventory.center.explain.open")}
            </button>
            <button
              type="button"
              title={t("inventory.center.refresh")}
              aria-label={t("inventory.center.refresh")}
              onClick={() => void refresh()}
            >
              <RefreshCcw size={15} />
            </button>
          </div>
        </div>

        {tab === "ingredients" && (
          <>
            <div className="inv2-main">
              <div
                className="inv2-stats"
                role="group"
                aria-label={t("inventory.center.balanceFilterAria")}
              >
                {(["OUT", "LOW", "OK"] as const).map((status) => {
                  const key = status.toLocaleLowerCase();
                  const count =
                    status === "OK"
                      ? metrics.ok
                      : status === "LOW"
                        ? metrics.low
                        : metrics.out;
                  return (
                    <button
                      type="button"
                      key={status}
                      className={`inv2-stat is-${key}${stockFilter === status ? " is-active" : ""}`}
                      aria-pressed={stockFilter === status}
                      onClick={() =>
                        setStockFilter(stockFilter === status ? "ALL" : status)
                      }
                    >
                      <strong>{count}</strong>
                      <span>
                        <b>{t(`inventory.center.stockStatus.${key}`)}</b>
                        <small>{t(`inventory.center.statHint.${key}`)}</small>
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="inventory-toolbar">
                <label className="inventory-search">
                  <Search size={15} />
                  <input
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder={t("inventory.center.searchPlaceholder")}
                    aria-label={t("inventory.center.searchPlaceholder")}
                  />
                </label>
                <div
                  className="inv2-chips"
                  role="group"
                  aria-label={t("inventory.center.activeFilterAria")}
                >
                  {(["ALL", "INACTIVE"] as const).map((value) => (
                    <button
                      type="button"
                      key={value}
                      className={stockFilter === value ? "is-active" : ""}
                      aria-pressed={stockFilter === value}
                      onClick={() => setStockFilter(value)}
                    >
                      {value === "ALL"
                        ? t("inventory.center.filterAll")
                        : t("inventory.center.filterInactive")}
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
              {ingredientsQuery.isLoading ? (
                <InventoryLoading
                  label={t("inventory.center.loadingStock")}
                  variant="table"
                />
              ) : filteredIngredients.length === 0 ? (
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
                          <ol className="inventory-first-steps">
                            <li>{t("inventory.center.firstSteps.register")}</li>
                            <li>{t("inventory.center.firstSteps.stock")}</li>
                            <li>{t("inventory.center.firstSteps.recipe")}</li>
                          </ol>
                          <button
                            type="button"
                            onClick={() =>
                              setDialog({
                                type: "ingredient",
                                ingredient: null,
                              })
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
                <div className="inventory-table-wrap inv2-tiles" ref={listRef}>
                  {visibleIngredients.map((ingredient, index) => {
                    const status = ingredient.isActive
                      ? ingredient.stockStatus.toLocaleLowerCase()
                      : "inactive";
                    const { fill, mark } = balanceScale(
                      ingredient.currentStock,
                      ingredient.minimumStock,
                    );
                    return (
                      <button
                        type="button"
                        key={ingredient.id}
                        data-inventory-ingredient-id={ingredient.id}
                        style={{ animationDelay: `${index * 14}ms` }}
                        className={[
                          "inventory-row-open",
                          "inv2-tile",
                          `is-${status}`,
                          selectedIngredientId === ingredient.id
                            ? "is-selected"
                            : "",
                          focusedIngredientId === ingredient.id
                            ? "is-operation-focus"
                            : "",
                        ]
                          .filter(Boolean)
                          .join(" ")}
                        aria-pressed={selectedIngredientId === ingredient.id}
                        onClick={() => {
                          setSelectedIngredientId(ingredient.id);
                          setDetailOpen(true);
                        }}
                      >
                        <strong>
                          {ingredient.name}
                          {!lens.activeBrand && ingredient.brand
                            ? ` · ${ingredient.brand.name}`
                            : ""}
                        </strong>
                        <b className={ingredient.currentStock < 0 ? "is-negative" : ""}>
                          {readableQuantity(
                            ingredient.currentStock,
                            ingredient.unit,
                          )}
                        </b>
                        <BalanceBar
                          fill={fill}
                          mark={mark}
                          status={ingredient.stockStatus}
                        />
                        <small>
                          {inbound.has(ingredient.id)
                            ? t("inventory.center.pulse.inboundShort", {
                                quantity: readableQuantity(
                                  inbound.get(ingredient.id) as number,
                                  ingredient.unit,
                                ),
                              })
                            : t("inventory.center.tileSub", {
                                minimum: readableQuantity(
                                  ingredient.minimumStock,
                                  ingredient.unit,
                                ),
                                cost: formatInventoryMoney(
                                  ingredient.averageCostCents,
                                ),
                                unit: unitLabel[ingredient.unit],
                              })}
                        </small>
                      </button>
                    );
                  })}
                </div>
              )}
              <InventoryPagination
                page={safeIngredientPage}
                total={filteredIngredients.length}
                pageSize={pageSize}
                onPage={(page) => setIngredientPage(page)}
              />
            </div>

            {!compact && (
              <RemoteDataBoundary
                state={detailState}
                updatedAt={detailQuery.dataUpdatedAt}
                surface="inventory-ingredient-detail"
                onRetry={
                  selectedIngredientId ? () => detailQuery.refetch() : undefined
                }
                blockInteractionWhenStale
              >
                {detailPanel}
              </RemoteDataBoundary>
            )}
          </>
        )}

        {tab === "movements" && (
          <MovementsView
            movements={movements}
            loading={
              movementsQuery.isLoading || movementsQuery.isPlaceholderData
            }
            ingredients={ingredients}
            page={movementPage}
            perPage={movementsPerPage}
            total={movementsQuery.data?.total ?? 0}
            type={movementType}
            ingredientId={movementIngredient}
            from={movementFrom}
            onPage={setMovementPage}
            onFilter={(filter) => {
              setMovementPage(1);
              if (filter.type !== undefined) setMovementType(filter.type);
              if (filter.ingredientId !== undefined)
                setMovementIngredient(filter.ingredientId);
              if (filter.from !== undefined) setMovementFrom(filter.from);
            }}
          />
        )}

        {tab === "menu" && (
          <MenuStockDiagnosis
            token={token}
            canView={canView && canViewProducts}
            onBuyIngredient={(ingredientId) => {
              const ingredient = ingredients.find(
                (item) => item.id === ingredientId,
              );
              if (ingredient) openPurchaseForIngredient(ingredient);
            }}
          />
        )}

        {tab === "purchases" &&
          (purchaseView === "orders" ? (
            <PurchasesView
              purchases={purchases}
              loading={purchasesQuery.isLoading}
              canManage={canManage}
              saving={saving}
              openValue={openPurchaseValue}
              onSwitch={() => setPurchaseView("suppliers")}
              onCreate={() => setDialog({ type: "purchase" })}
              onReceive={(purchase) => setDialog({ type: "receive", purchase })}
            />
          ) : (
            <SuppliersView
              suppliers={suppliers}
              loading={suppliersQuery.isLoading}
              canManage={canManageSuppliers}
              canBuy={canManage}
              purchases={purchases}
              onSwitch={() => setPurchaseView("orders")}
              onCreate={() => setDialog({ type: "supplier", supplier: null })}
              onEdit={(supplier) => setDialog({ type: "supplier", supplier })}
              onBuy={(supplier) =>
                setDialog({ type: "purchase", initialSupplierId: supplier.id })
              }
            />
          ))}

        {compact && detailOpen && selectedIngredient && (
          <InventoryLayer
            title={selectedIngredient.name}
            onClose={() => setDetailOpen(false)}
            className="inventory-detail-layer"
          >
            <RemoteDataBoundary
              state={detailState}
              updatedAt={detailQuery.dataUpdatedAt}
              surface="inventory-ingredient-detail"
              onRetry={() => detailQuery.refetch()}
              blockInteractionWhenStale
            >
              {detailPanel}
            </RemoteDataBoundary>
          </InventoryLayer>
        )}
        {dialog?.type === "receive" && (
          <InventoryLayer
            title={t("inventory.workspace.receiveTitle")}
            busy={saving}
            onClose={() => setDialog(null)}
          >
            <div className="inventory-receive-review">
              <p>{t("inventory.workspace.receiveHint")}</p>
              <strong>
                {dialog.purchase.supplier?.name ??
                  t("inventory.center.purchases.noSupplier")}
              </strong>
              <ul>
                {dialog.purchase.items
                  .filter(
                    (item) => item.quantity - (item.receivedQuantity ?? 0) > 0,
                  )
                  .map((item) => {
                    const missing = roundQuantity(
                      item.quantity - (item.receivedQuantity ?? 0),
                    );
                    const fresh =
                      ingredients.find(
                        (ingredient) => ingredient.id === item.ingredientId,
                      ) ?? item.ingredient;
                    return (
                      <li key={item.id}>
                        <span>
                          {item.ingredient.name}
                          <small>
                            {t("inventory.center.purchases.receiveEffect", {
                              from: readableQuantity(
                                fresh.currentStock,
                                fresh.unit,
                              ),
                              to: readableQuantity(
                                fresh.currentStock + missing,
                                fresh.unit,
                              ),
                              cost: formatInventoryMoney(
                                weightedAverageCents(
                                  fresh.currentStock,
                                  fresh.averageCostCents,
                                  missing,
                                  item.unitCostCents,
                                ),
                              ),
                            })}
                          </small>
                        </span>
                        <strong>
                          {readableQuantity(missing, item.ingredient.unit)}
                        </strong>
                      </li>
                    );
                  })}
              </ul>
              {messageError && (
                <p role="alert" className="inventory-form-error">
                  {message}
                </p>
              )}
              <footer>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setDialog(null)}
                >
                  {t("inventory.dialogs.common.cancel")}
                </button>
                <button
                  className="is-primary"
                  type="button"
                  disabled={saving}
                  onClick={() => void receivePurchase(dialog.purchase)}
                >
                  {saving
                    ? t("inventory.dialogs.common.saving")
                    : t("inventory.workspace.confirmReceive")}
                </button>
              </footer>
            </div>
          </InventoryLayer>
        )}
        {explainOpen && (
          <InventoryLayer
            title={t("inventory.center.explain.title")}
            onClose={() => setExplainOpen(false)}
          >
            <div className="inventory-explain">
              <section className="is-up">
                <h4>{t("inventory.center.explain.upTitle")}</h4>
                <ul>
                  <li>{t("inventory.center.explain.upPurchase")}</li>
                  <li>{t("inventory.center.explain.upManual")}</li>
                  <li>{t("inventory.center.explain.upCancel")}</li>
                </ul>
              </section>
              <section className="is-down">
                <h4>{t("inventory.center.explain.downTitle")}</h4>
                <ul>
                  <li>{t("inventory.center.explain.downSale")}</li>
                  <li>{t("inventory.center.explain.downManual")}</li>
                  <li>{t("inventory.center.explain.downAdjust")}</li>
                </ul>
              </section>
              <p>{t("inventory.center.explain.after")}</p>
            </div>
          </InventoryLayer>
        )}
        <DialogPresence>
          {dialog?.type === "register" && (
            <RegisterDialog
              onPick={(mode) => setDialog({ type: "stock", mode })}
              onPurchase={() => setDialog({ type: "purchase" })}
              onClose={() => setDialog(null)}
            />
          )}
        </DialogPresence>
        <DialogPresence>
          {dialog?.type === "ingredient" && (
            <IngredientDialog
              ingredient={dialog.ingredient}
              saving={saving}
              onSave={saveIngredient}
              onClose={() => setDialog(null)}
            />
          )}
        </DialogPresence>
        <DialogPresence>
          {dialog?.type === "stock" && (
            <StockActionDialog
              mode={dialog.mode}
              ingredients={ingredients}
              initialIngredientId={dialog.ingredientId}
              details={detailQuery.data ?? null}
              saving={saving}
              onSave={saveStockAction}
              onClose={() => setDialog(null)}
            />
          )}
        </DialogPresence>
        <DialogPresence>
          {dialog?.type === "supplier" && (
            <SupplierDialog
              supplier={dialog.supplier}
              saving={saving}
              onSave={saveSupplier}
              onClose={() => setDialog(null)}
            />
          )}
        </DialogPresence>
        <DialogPresence>
          {dialog?.type === "purchase" && (
            <PurchaseOrderDialog
              ingredients={ingredients}
              suppliers={suppliers}
              initialLine={dialog.initialLine}
              initialSupplierId={dialog.initialSupplierId}
              saving={saving}
              onSave={savePurchase}
              onClose={() => setDialog(null)}
            />
          )}
        </DialogPresence>

        {message && (
          <div
            className={`inventory-message${messageError ? " is-error" : ""}`}
            role={messageError ? "alert" : "status"}
          >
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

function readableQuantity(value: number, unit: UnitOfMeasure) {
  const shown = portionDisplay(value, unit);
  return formatQuantity(shown.value, shown.unit);
}

function PagerRow({
  page,
  pages,
  onPage,
}: {
  page: number;
  pages: number;
  onPage: (page: number) => void;
}) {
  const { t } = useTranslation();
  if (pages <= 1) return null;
  return (
    <div className="inv2-pager">
      <button
        type="button"
        aria-label={t("inventory.workspace.previous")}
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        <ChevronLeft size={16} />
      </button>
      <span>{t("inventory.workspace.page", { page, pages })}</span>
      <button
        type="button"
        aria-label={t("inventory.workspace.next")}
        disabled={page >= pages}
        onClick={() => onPage(page + 1)}
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
}

function BalanceBar({
  fill,
  mark,
  status,
}: {
  fill: number;
  mark: number | null;
  status: Ingredient["stockStatus"];
}) {
  return (
    <span
      className={`inventory-bar is-${status.toLocaleLowerCase()}`}
      aria-hidden="true"
    >
      <i style={{ transform: `scaleX(${fill})` }} />
      {mark !== null && <b style={{ left: `${mark * 100}%` }} />}
    </span>
  );
}

type DetailTab = "summary" | "uses" | "history";

function IngredientDetailPanel({
  token,
  ingredient,
  loading,
  canManage,
  canViewProducts,
  saving,
  inboundQuantity,
  onEdit,
  onAction,
  onPurchase,
  onSavePortion,
  onSeeMovements,
}: {
  token: string | null;
  ingredient: IngredientDetail | Ingredient | null;
  loading: boolean;
  canManage: boolean;
  canViewProducts: boolean;
  saving: boolean;
  inboundQuantity?: number;
  onEdit: () => void;
  onAction: (mode: StockActionMode) => void;
  onPurchase: () => void;
  onSavePortion: (
    productId: string,
    ingredientId: string,
    quantity: number,
  ) => Promise<boolean>;
  onSeeMovements: () => void;
}) {
  const { t } = useTranslation();
  const [view, setView] = useState<DetailTab>("summary");
  const [usesPage, setUsesPage] = useState(1);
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
  const small = smallUnitOf(ingredient.unit);
  const alternate = alternateDisplay(ingredient.currentStock, ingredient.unit);
  const { fill, mark } = balanceScale(
    ingredient.currentStock,
    ingredient.minimumStock,
  );
  const usesCount =
    detail?.recipeItems.length ?? ingredient._count?.recipeItems ?? 0;
  const negative = ingredient.currentStock < 0;
  const usesPerPage = 3;
  const usesPages = Math.max(
    1,
    Math.ceil((detail?.recipeItems.length ?? 0) / usesPerPage),
  );
  const usesCurrent = Math.min(usesPage, usesPages);
  const canAct = canManage && ingredient.isActive;
  // O proximo passo e o que torna a tela obvia: uma frase e um botao so.
  const next = !canAct
    ? null
    : negative
      ? {
          tone: "out",
          title: t("inventory.center.next.negativeTitle"),
          text: t("inventory.center.next.negativeText"),
          label: t("inventory.center.next.negativeAction"),
          run: () => onAction("adjust"),
        }
      : ingredient.stockStatus === "OK"
        ? null
        : {
            tone: ingredient.stockStatus.toLocaleLowerCase(),
            title: t("inventory.center.next.buyTitle"),
            text:
              inboundQuantity !== undefined
                ? t("inventory.center.pulse.inbound", {
                    quantity: readableQuantity(
                      inboundQuantity,
                      ingredient.unit,
                    ),
                  })
                : ingredient.stockStatus === "OUT"
                  ? t("inventory.center.next.outText")
                  : t("inventory.center.next.lowText", {
                      quantity: readableQuantity(
                        roundQuantity(
                          ingredient.minimumStock - ingredient.currentStock,
                        ),
                        ingredient.unit,
                      ),
                    }),
            label: t("inventory.center.ops.buy"),
            run: onPurchase,
          };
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
            aria-label={t("inventory.center.detail.edit")}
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
      <div
        className="inventory-detail-tabs"
        role="group"
        aria-label={t("inventory.center.detail.tabsAria")}
      >
        {(
          [
            ["summary", t("inventory.center.detail.tabSummary")],
            [
              "uses",
              t("inventory.center.detail.tabUses", { count: usesCount }),
            ],
            ["history", t("inventory.center.detail.tabHistory")],
          ] as const
        ).map(([value, label]) => (
          <button
            type="button"
            key={value}
            className={view === value ? "is-active" : ""}
            aria-pressed={view === value}
            onClick={() => setView(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {view === "summary" && (
        <div className="inventory-detail-pane" key="summary">
          <div className="inventory-balance-hero">
            <small>{t("inventory.center.detail.currentBalance")}</small>
            <strong className={negative ? "is-negative" : ""}>
              {readableQuantity(ingredient.currentStock, ingredient.unit)}
            </strong>
            {alternate && (
              <span>= {formatQuantity(alternate.value, alternate.unit)}</span>
            )}
            <BalanceBar
              fill={fill}
              mark={mark}
              status={ingredient.stockStatus}
            />
            <small>
              {t("inventory.center.detail.minStockLine", {
                quantity: readableQuantity(
                  ingredient.minimumStock,
                  ingredient.unit,
                ),
              })}
            </small>
          </div>
          {next && (
            <div className={`inv2-next is-${next.tone}`}>
              <strong>{next.title}</strong>
              <span>{next.text}</span>
              <button type="button" className="is-primary" onClick={next.run}>
                {next.label}
              </button>
            </div>
          )}
          <dl className="inventory-detail-grid">
            <div>
              <dt>
                {t("inventory.center.detail.costOf", {
                  unit: unitLabel[ingredient.unit],
                })}
              </dt>
              <dd>{formatInventoryMoney(ingredient.averageCostCents)}</dd>
              {small && (
                <small>
                  {t("inventory.center.detail.costPer100", {
                    amount: formatInventoryMoney(
                      Math.round(ingredient.averageCostCents / 10),
                    ),
                    portion: formatQuantity(100, small),
                  })}
                </small>
              )}
            </div>
            <div>
              <dt>{t("inventory.center.detail.stockValue")}</dt>
              <dd>
                {negative
                  ? t("inventory.center.detail.noValue")
                  : formatInventoryMoney(ingredient.stockValueCents)}
              </dd>
              <small>
                {negative
                  ? t("inventory.center.detail.negativeBalance")
                  : `${formatQuantity(ingredient.currentStock, ingredient.unit)} × ${formatInventoryMoney(ingredient.averageCostCents)}`}
              </small>
            </div>
          </dl>
          {inboundQuantity !== undefined && !next && (
            <p className="inventory-inbound">
              {t("inventory.center.pulse.inbound", {
                quantity: readableQuantity(inboundQuantity, ingredient.unit),
              })}
            </p>
          )}
          <div className="inv2-spacer" />
          {canAct && (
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
        </div>
      )}

      {view === "uses" && (
        <div className="inventory-detail-pane" key="uses">
          <p className="inventory-uses-hint">
            {t("inventory.center.detail.usesHint")}
          </p>
          {detail?.recipeItems.length ? (
            <ul className="inventory-uses">
              {detail.recipeItems
                .slice((usesCurrent - 1) * usesPerPage, usesCurrent * usesPerPage)
                .map((item) => (
                  <PortionRow
                    key={item.id}
                    productId={item.recipe.product.id}
                    productName={item.recipe.product.name}
                    quantity={item.quantity}
                    ingredient={ingredient}
                    canManage={canAct}
                    saving={saving}
                    onSave={onSavePortion}
                  />
                ))}
            </ul>
          ) : (
            <p>{t("inventory.center.detail.noRecipes")}</p>
          )}
          <PagerRow
            page={usesCurrent}
            pages={usesPages}
            onPage={setUsesPage}
          />
          <div className="inv2-spacer" />
          {canManage && canViewProducts && ingredient.isActive && detail && (
            <AddToProduct
              token={token}
              ingredient={ingredient}
              usedProductIds={detail.recipeItems.map(
                (item) => item.recipe.product.id,
              )}
              saving={saving}
              onSave={onSavePortion}
            />
          )}
        </div>
      )}

      {view === "history" && (
        <div className="inventory-detail-pane" key="history">
          <header className="inventory-history-head">
            <strong>{t("inventory.center.detail.lastMovements")}</strong>
            {loading && <RefreshCcw size={13} />}
          </header>
          {detail?.wasteRecords?.length ? (
            <WasteSection ingredient={detail} />
          ) : null}
          {detail?.stockMovements.length ? (
            <ul className="inventory-history">
              {detail.stockMovements.slice(0, 4).map((movement) => (
                <li key={movement.id}>
                  <span
                    className={`inventory-movement-chip is-${movementTone(movement.type)}`}
                  >
                    {movementLabel[movement.type]}
                  </span>
                  <strong
                    className={
                      movement.quantity < 0 ? "is-negative" : "is-positive"
                    }
                  >
                    {movement.quantity > 0 ? "+" : ""}
                    {readableQuantity(movement.quantity, ingredient.unit)}
                  </strong>
                  <small>
                    {formatDateTime(movement.createdAt)}
                    {movement.reason ? ` · ${movement.reason}` : ""}
                  </small>
                </li>
              ))}
            </ul>
          ) : (
            <p>{t("inventory.center.detail.noMovements")}</p>
          )}
          <div className="inv2-spacer" />
          <button
            type="button"
            className="inventory-detail-link"
            onClick={onSeeMovements}
          >
            {t("inventory.center.detail.seeAllMovements")}
          </button>
        </div>
      )}
    </aside>
  );
}

function WasteSection({ ingredient }: { ingredient: IngredientDetail }) {
  const { t } = useTranslation();
  const insights = wasteInsights(ingredient.wasteRecords);
  if (insights.count === 0) return null;
  return (
    <p className="inventory-waste-tip">
      <strong>
        {t("inventory.center.waste.total", {
          count: insights.count,
          amount: formatInventoryMoney(insights.totalCents),
        })}
      </strong>{" "}
      {insights.topReason && insights.topCount >= 2
        ? t("inventory.center.waste.tip", {
            reason: wasteReasonLabel[insights.topReason],
            count: insights.topCount,
          })
        : null}
    </p>
  );
}

function movementTone(type: StockMovementType) {
  if (type === "PURCHASE" || type === "MANUAL_IN" || type === "TRANSFER_IN")
    return "in";
  if (type === "SALE_CONSUMPTION") return "sale";
  if (type === "WASTE") return "waste";
  if (type === "ADJUSTMENT") return "adjust";
  return "out";
}

function portionText(value: number, factor: number) {
  return String(roundQuantity(value * factor)).replace(".", ",");
}

/*
 * A porcao em gramas de um prato. So grava no botao, nunca a cada tecla: cada
 * gravacao troca a ficha do produto e muda o custo e a baixa das proximas vendas.
 */
function PortionRow({
  productId,
  productName,
  quantity,
  ingredient,
  canManage,
  saving,
  onSave,
}: {
  productId: string;
  productName: string;
  quantity: number;
  ingredient: Ingredient;
  canManage: boolean;
  saving: boolean;
  onSave: (
    productId: string,
    ingredientId: string,
    quantity: number,
  ) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const small = smallUnitOf(ingredient.unit);
  const factor = small ? 1000 : 1;
  const showUnit = small ?? ingredient.unit;
  const asText = (value: number) => portionText(value, factor);
  const [draft, setDraft] = useState(() => asText(quantity));
  useEffect(() => setDraft(portionText(quantity, factor)), [quantity, factor]);
  const parsed = quantityFromInput(draft, ingredient.unit, Boolean(small));
  const valid = parsed.base >= MIN_QUANTITY;
  const effective = valid ? parsed.base : quantity;
  const step = ingredient.unit === "G" || ingredient.unit === "ML" || small ? 10 : 1;
  function bump(direction: 1 | -1) {
    const next = roundQuantity(effective * factor + direction * step);
    if (next / factor >= MIN_QUANTITY) setDraft(asText(next / factor));
  }
  return (
    <li className="inventory-use">
      <div className="inventory-use-head">
        <strong>{productName}</strong>
        <span>
          {t("inventory.center.detail.portionCost", {
            amount: formatInventoryMoney(
              lineTotalCents(effective, ingredient.averageCostCents),
            ),
          })}
        </span>
      </div>
      {canManage ? (
        <div className="inventory-use-editor">
          <button
            type="button"
            disabled={saving}
            aria-label={t("inventory.center.detail.portionLess", {
              product: productName,
            })}
            onClick={() => bump(-1)}
          >
            <Minus size={15} />
          </button>
          <input
            inputMode="decimal"
            autoComplete="off"
            disabled={saving}
            value={draft}
            aria-label={t("inventory.center.detail.portionAria", {
              product: productName,
            })}
            onChange={(event) => setDraft(event.target.value)}
          />
          <b>{unitLabel[showUnit]}</b>
          <button
            type="button"
            disabled={saving}
            aria-label={t("inventory.center.detail.portionMore", {
              product: productName,
            })}
            onClick={() => bump(1)}
          >
            <Plus size={15} />
          </button>
          {valid && parsed.base !== quantity && (
            <button
              type="button"
              className="is-primary inventory-use-save"
              disabled={saving}
              onClick={() =>
                void onSave(productId, ingredient.id, parsed.base)
              }
            >
              <Save size={14} />
              {t("inventory.center.detail.portionSave")}
            </button>
          )}
        </div>
      ) : (
        <strong className="inventory-use-readonly">
          {readableQuantity(quantity, ingredient.unit)}
        </strong>
      )}
      <small>
        {!valid
          ? t("inventory.center.detail.portionInvalid", {
              quantity: formatQuantity(MIN_QUANTITY * factor, showUnit),
            })
          : parsed.rounded
            ? t("inventory.center.detail.portionRounded", {
                quantity: formatQuantity(parsed.base * factor, showUnit),
              })
            : t("inventory.center.detail.portionStored", {
                quantity: formatQuantity(effective, ingredient.unit),
                sales: salesPossible(ingredient.currentStock, effective),
              })}
      </small>
    </li>
  );
}

function AddToProduct({
  token,
  ingredient,
  usedProductIds,
  saving,
  onSave,
}: {
  token: string | null;
  ingredient: Ingredient;
  usedProductIds: string[];
  saving: boolean;
  onSave: (
    productId: string,
    ingredientId: string,
    quantity: number,
  ) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const deferred = useDeferredValue(search.trim());
  const [picked, setPicked] = useState<{ id: string; name: string } | null>(
    null,
  );
  const [amount, setAmount] = useState("");
  const small = smallUnitOf(ingredient.unit);
  const showUnit = small ?? ingredient.unit;
  const productsQuery = useQuery({
    queryKey: ["products", "recipe-picker", deferred],
    queryFn: () =>
      api.products(token as string, { search: deferred, isActive: true }),
    enabled: Boolean(token) && deferred.length >= 2 && !picked,
  });
  const results = (productsQuery.data ?? []).filter(
    (product) => !usedProductIds.includes(product.id),
  );
  const parsed = quantityFromInput(amount, ingredient.unit, Boolean(small));
  return (
    <section className="inventory-add-use">
      <strong>{t("inventory.center.detail.addToProduct")}</strong>
      {picked ? (
        <>
          <button
            type="button"
            className="inventory-add-picked"
            disabled={saving}
            onClick={() => setPicked(null)}
          >
            {picked.name}
            <X size={14} />
          </button>
          <div className="inventory-use-editor">
            <input
              inputMode="decimal"
              autoComplete="off"
              autoFocus
              disabled={saving}
              value={amount}
              placeholder={small ? "30" : "1"}
              aria-label={t("inventory.center.detail.portionAria", {
                product: picked.name,
              })}
              onChange={(event) => setAmount(event.target.value)}
            />
            <b>{unitLabel[showUnit]}</b>
            <button
              type="button"
              className="is-primary inventory-use-save"
              disabled={saving || !(parsed.base >= MIN_QUANTITY)}
              onClick={async () => {
                const saved = await onSave(
                  picked.id,
                  ingredient.id,
                  parsed.base,
                );
                if (saved) {
                  setPicked(null);
                  setSearch("");
                  setAmount("");
                }
              }}
            >
              <Plus size={14} />
              {t("inventory.center.detail.addToProductConfirm")}
            </button>
          </div>
        </>
      ) : (
        <>
          <label className="inventory-search">
            <Search size={15} />
            <input
              value={search}
              aria-label={t("inventory.center.detail.addToProductSearch")}
              placeholder={t("inventory.center.detail.addToProductSearch")}
              onChange={(event) => setSearch(event.target.value)}
            />
          </label>
          {deferred.length >= 2 && !productsQuery.isLoading && (
            <ul className="inventory-add-results">
              {results.slice(0, 3).map((product) => (
                <li key={product.id}>
                  <button
                    type="button"
                    onClick={() =>
                      setPicked({ id: product.id, name: product.name })
                    }
                  >
                    {product.name}
                  </button>
                </li>
              ))}
              {results.length === 0 && (
                <li>
                  <small>{t("inventory.center.detail.addToProductNone")}</small>
                </li>
              )}
            </ul>
          )}
        </>
      )}
    </section>
  );
}

function MovementsView({
  movements,
  loading,
  ingredients,
  page,
  perPage,
  total,
  type,
  ingredientId,
  from,
  onPage,
  onFilter,
}: {
  movements: Awaited<ReturnType<typeof api.stockMovements>>["data"];
  loading: boolean;
  ingredients: Ingredient[];
  page: number;
  perPage: number;
  total: number;
  type: "ALL" | StockMovementType;
  ingredientId: string;
  from: string;
  onPage: (page: number) => void;
  onFilter: (filter: {
    type?: "ALL" | StockMovementType;
    ingredientId?: string;
    from?: string;
  }) => void;
}) {
  const { t } = useTranslation();
  return (
    <section className="inventory-section-view inv2-wide">
      <div className="inventory-record-filters">
        <label>
          <span>{t("inventory.center.table.ingredient")}</span>
          <select
            value={ingredientId}
            onChange={(event) => onFilter({ ingredientId: event.target.value })}
          >
            <option value="">{t("inventory.workspace.allIngredients")}</option>
            {ingredients.map((ingredient) => (
              <option key={ingredient.id} value={ingredient.id}>
                {ingredient.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{t("inventory.workspace.from")}</span>
          <input
            type="date"
            value={from}
            onChange={(event) => onFilter({ from: event.target.value })}
          />
        </label>
        <div
          className="inv2-chips inv2-type-chips"
          role="group"
          aria-label={t("inventory.workspace.movementType")}
        >
          {(["ALL", ...Object.keys(movementLabel)] as Array<
            "ALL" | StockMovementType
          >).map((value) => (
            <button
              type="button"
              key={value}
              className={type === value ? "is-active" : ""}
              aria-pressed={type === value}
              onClick={() => onFilter({ type: value })}
            >
              {value === "ALL"
                ? t("inventory.center.filterAll")
                : movementLabel[value]}
            </button>
          ))}
        </div>
      </div>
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
        <div
          className="inv2-moves"
          style={{ gridTemplateRows: `repeat(${perPage}, minmax(0, 1fr))` }}
        >
          {movements.map((movement) => (
            <div className="inv2-move" key={movement.id}>
              <strong>{movement.ingredient.name}</strong>
              <span
                className={`inventory-movement-chip is-${movementTone(movement.type)}`}
              >
                {movementLabel[movement.type]}
              </span>
              <small title={movement.reason ?? undefined}>
                {movement.reason || t("inventory.center.movements.noNote")}
              </small>
              <small>{formatDateTime(movement.createdAt)}</small>
              <b className={movement.quantity < 0 ? "is-negative" : "is-positive"}>
                {movement.quantity > 0 ? "+" : ""}
                {readableQuantity(movement.quantity, movement.ingredient.unit)}
              </b>
              <small>
                {movement.totalCostCents == null
                  ? "—"
                  : formatInventoryMoney(movement.totalCostCents)}
              </small>
            </div>
          ))}
        </div>
      )}
      <InventoryPagination
        page={page}
        total={total}
        pageSize={perPage}
        onPage={onPage}
        loading={loading}
      />
    </section>
  );
}

function PurchaseTabs({
  active,
  onSwitch,
}: {
  active: "orders" | "suppliers";
  onSwitch: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="inv2-chips" role="group" aria-label={t("inventory.center.tabs.purchases")}>
      {(["orders", "suppliers"] as const).map((value) => (
        <button
          type="button"
          key={value}
          className={active === value ? "is-active" : ""}
          aria-pressed={active === value}
          onClick={() => {
            if (active !== value) onSwitch();
          }}
        >
          {value === "orders"
            ? t("inventory.center.purchases.title")
            : t("inventory.center.suppliers.title")}
        </button>
      ))}
    </div>
  );
}

function SuppliersView({
  suppliers,
  loading,
  canManage,
  canBuy,
  purchases,
  onSwitch,
  onCreate,
  onEdit,
  onBuy,
}: {
  suppliers: Supplier[];
  loading: boolean;
  canManage: boolean;
  canBuy: boolean;
  purchases: PurchaseOrder[];
  onSwitch: () => void;
  onCreate: () => void;
  onEdit: (supplier: Supplier) => void;
  onBuy: (supplier: Supplier) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const term = search.trim().toLocaleLowerCase();
  const filtered = suppliers.filter(
    (supplier) =>
      !term ||
      [supplier.name, supplier.email, supplier.phone, supplier.document].some(
        (value) => value?.toLocaleLowerCase().includes(term),
      ),
  );
  const perPage = 8;
  const currentPage = Math.min(
    page,
    Math.max(1, Math.ceil(filtered.length / perPage)),
  );
  const selected =
    suppliers.find((supplier) => supplier.id === selectedId) ??
    filtered[0] ??
    null;
  return (
    <>
      <section className="inventory-section-view inv2-main">
        <div className="inventory-record-filters">
          <PurchaseTabs active="suppliers" onSwitch={onSwitch} />
          <label className="inventory-search inventory-record-search">
            <Search size={16} />
            <input
              value={search}
              aria-label={t("inventory.workspace.searchSuppliers")}
              placeholder={t("inventory.workspace.searchSuppliers")}
              onChange={(event) => {
                setSearch(event.target.value);
                setPage(1);
              }}
            />
          </label>
          {canManage && (
            <button type="button" className="is-primary" onClick={onCreate}>
              <PackagePlus size={15} />
              {t("inventory.center.suppliers.newSupplier")}
            </button>
          )}
        </div>
        {loading ? (
          <InventoryLoading
            label={t("inventory.center.suppliers.loading")}
            variant="cards"
          />
        ) : filtered.length === 0 ? (
          <InventoryEmpty
            icon={<Users size={20} />}
            title={t(term ? "inventory.center.emptySearch" : "inventory.center.suppliers.empty")}
          />
        ) : (
          <div className="supplier-list inv2-supplier-rows">
            {filtered
              .slice((currentPage - 1) * perPage, currentPage * perPage)
              .map((supplier) => (
                <button
                  type="button"
                  key={supplier.id}
                  className={selected?.id === supplier.id ? "is-selected" : ""}
                  aria-pressed={selected?.id === supplier.id}
                  onClick={() => setSelectedId(supplier.id)}
                >
                  <span>
                    <strong>{supplier.name}</strong>
                    <small>
                      {supplier.phone ||
                        supplier.document ||
                        supplier.email ||
                        t("inventory.center.suppliers.noDocEmail")}
                    </small>
                  </span>
                  <small>
                    {t("inventory.center.suppliers.purchaseCount", {
                      count: supplier._count?.purchaseOrders ?? 0,
                    })}
                  </small>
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
                </button>
              ))}
          </div>
        )}
        <InventoryPagination
          page={currentPage}
          total={filtered.length}
          pageSize={perPage}
          onPage={setPage}
        />
      </section>
      {selected ? (
        <SupplierDetails
          supplier={selected}
          purchases={purchases}
          canManage={canManage}
          canBuy={canBuy}
          onEdit={() => onEdit(selected)}
          onBuy={() => onBuy(selected)}
        />
      ) : (
        <aside className="inventory-detail is-empty">
          <Users size={24} />
        </aside>
      )}
    </>
  );
}

/*
 * O sistema nao liga fornecedor a insumo por cadastro: o que ele vende se le das
 * compras feitas com ele, com o preco da compra mais recente de cada insumo.
 */
function SupplierDetails({
  supplier,
  purchases,
  canManage,
  canBuy,
  onEdit,
  onBuy,
}: {
  supplier: Supplier;
  purchases: PurchaseOrder[];
  canManage: boolean;
  canBuy: boolean;
  onEdit: () => void;
  onBuy: () => void;
}) {
  const { t } = useTranslation();
  const latest = new Map<
    string,
    { name: string; unit: UnitOfMeasure; cost: number; date: string }
  >();
  for (const purchase of purchases) {
    if (
      purchase.supplierId !== supplier.id ||
      purchase.status === "CANCELLED"
    )
      continue;
    for (const item of purchase.items) {
      const known = latest.get(item.ingredientId);
      if (!known || known.date < purchase.createdAt) {
        latest.set(item.ingredientId, {
          name: item.ingredient.name,
          unit: item.ingredient.unit,
          cost: item.unitCostCents,
          date: purchase.createdAt,
        });
      }
    }
  }
  return (
    <aside className="inventory-detail supplier-details">
      <header>
        <div>
          <span>{t("inventory.center.suppliers.kicker")}</span>
          <h3>{supplier.name}</h3>
        </div>
      </header>
      <dl>
        {(
          [
            [t("inventory.center.suppliers.phone"), supplier.phone],
            [t("inventory.dialogs.supplier.email"), supplier.email],
            [t("inventory.dialogs.supplier.document"), supplier.document],
            [t("inventory.dialogs.supplier.notes"), supplier.notes],
          ] as const
        ).map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value || t("inventory.center.suppliers.notInformed")}</dd>
          </div>
        ))}
      </dl>
      <strong>{t("inventory.center.suppliers.bought")}</strong>
      {latest.size ? (
        <ul>
          {[...latest.entries()].slice(0, 8).map(([id, item]) => (
            <li key={id}>
              <span>{item.name}</span>
              <small>
                {formatInventoryMoney(item.cost)} / {unitLabel[item.unit]} ·{" "}
                {formatDate(item.date)}
              </small>
            </li>
          ))}
        </ul>
      ) : (
        <p>{t("inventory.center.suppliers.noneBought")}</p>
      )}
      <div className="inv2-spacer" />
      {canManage && (
        <button type="button" onClick={onEdit}>
          <Pencil size={15} />
          {t("inventory.center.suppliers.edit")}
        </button>
      )}
      {canBuy && supplier.isActive && (
        <button type="button" className="is-primary" onClick={onBuy}>
          <ShoppingCart size={15} />
          {t("inventory.center.suppliers.buyFrom")}
        </button>
      )}
    </aside>
  );
}

function PurchasesView({
  purchases,
  loading,
  canManage,
  saving,
  openValue,
  onSwitch,
  onCreate,
  onReceive,
}: {
  purchases: PurchaseOrder[];
  loading: boolean;
  canManage: boolean;
  saving: boolean;
  openValue: number;
  onSwitch: () => void;
  onCreate: () => void;
  onReceive: (purchase: PurchaseOrder) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("OPEN");
  const [page, setPage] = useState(1);
  const perPage = 6;
  const filtered = purchases.filter(
    (purchase) =>
      (status === "ALL" ||
        (status === "OPEN"
          ? purchase.status !== "RECEIVED" && purchase.status !== "CANCELLED"
          : purchase.status === status)) &&
      [
        purchase.supplier?.name,
        ...purchase.items.map((item) => item.ingredient.name),
      ].some(
        (value) =>
          !search.trim() ||
          value
            ?.toLocaleLowerCase()
            .includes(search.trim().toLocaleLowerCase()),
      ),
  );
  const currentPage = Math.min(
    page,
    Math.max(1, Math.ceil(filtered.length / perPage)),
  );
  return (
    <section className="inventory-section-view inv2-wide">
      <div className="inventory-record-filters">
        <PurchaseTabs active="orders" onSwitch={onSwitch} />
        <label className="inventory-search">
          <Search size={16} />
          <input
            value={search}
            aria-label={t("inventory.workspace.searchPurchases")}
            placeholder={t("inventory.workspace.searchPurchases")}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
          />
        </label>
        <select
          aria-label={t("inventory.workspace.purchaseFilter")}
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
        >
          <option value="OPEN">
            {t("inventory.center.ops.openPurchases")}
          </option>
          <option value="ALL">{t("inventory.center.filterAll")}</option>
          {(
            [
              "DRAFT",
              "ORDERED",
              "PARTIALLY_RECEIVED",
              "RECEIVED",
              "CANCELLED",
            ] as const
          ).map((value) => (
            <option key={value} value={value}>
              {t(
                "inventory.center.purchaseStatus." +
                  {
                    DRAFT: "draft",
                    ORDERED: "ordered",
                    PARTIALLY_RECEIVED: "partial",
                    RECEIVED: "received",
                    CANCELLED: "cancelled",
                  }[value],
              )}
            </option>
          ))}
        </select>
        {canManage && (
          <button type="button" className="is-primary" onClick={onCreate}>
            <PackagePlus size={15} />
            {t("inventory.center.purchases.newOrder")}
          </button>
        )}
      </div>
      {loading ? (
        <InventoryLoading
          label={t("inventory.center.purchases.loading")}
          variant="cards"
        />
      ) : filtered.length === 0 ? (
        <InventoryEmpty
          icon={<Truck size={20} />}
          title={t(purchases.length ? "inventory.center.emptySearch" : "inventory.center.purchases.empty")}
        />
      ) : (
        <div className="purchase-list">
          {filtered
            .slice((currentPage - 1) * perPage, currentPage * perPage)
            .map((purchase) => (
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
                  {purchase.items.slice(0, 3).map((item) => (
                    <li key={item.id}>
                      <span>{item.ingredient.name}</span>
                      <strong>
                        {readableQuantity(item.quantity, item.ingredient.unit)} ×{" "}
                        {formatInventoryMoney(item.unitCostCents)} /{" "}
                        {unitLabel[item.ingredient.unit]}
                      </strong>
                      {(item.receivedQuantity ?? 0) > 0 && (
                        <small>
                          {t("inventory.center.purchases.receivedLine", {
                            quantity: readableQuantity(
                              item.receivedQuantity,
                              item.ingredient.unit,
                            ),
                          })}
                        </small>
                      )}
                    </li>
                  ))}
                  {purchase.items.length > 3 && (
                    <li>
                      <small>
                        {t("inventory.center.purchases.moreItems", {
                          count: purchase.items.length - 3,
                        })}
                      </small>
                    </li>
                  )}
                </ul>
                {purchase.notes && (
                  <p className="inventory-purchase-note">{purchase.notes}</p>
                )}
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
                      className="inv-po-print"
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
      <div className="inv2-foot-note">
        {t("inventory.center.purchases.onTheWayLine", {
          amount: formatInventoryMoney(openValue),
        })}
      </div>
      <InventoryPagination
        page={currentPage}
        total={filtered.length}
        pageSize={perPage}
        onPage={setPage}
      />
    </section>
  );
}

function InventoryTabButton({
  active,
  onClick,
  icon,
  label,
  badge,
  tone = "",
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
  badge?: number;
  tone?: string;
}) {
  return (
    <button
      type="button"
      className={active ? "is-active" : ""}
      aria-pressed={active}
      onClick={onClick}
    >
      {icon}
      <span>{label}</span>
      {typeof badge === "number" && badge > 0 && (
        <small className={tone ? `is-${tone}` : ""}>{badge}</small>
      )}
    </button>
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
