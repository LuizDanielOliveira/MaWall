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
  X,
} from "lucide-react";
import {
  useDeferredValue,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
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

type InventoryTab = "ingredients" | "movements" | "suppliers" | "purchases";
type StockFilter = "ALL" | "OK" | "LOW" | "OUT";
type DialogState =
  | { type: "ingredient"; ingredient: Ingredient | null }
  | {
      type: "stock";
      mode: StockActionMode;
      ingredientId?: string | null;
    }
  | { type: "supplier"; supplier: Supplier | null }
  | { type: "purchase" }
  | null;

export function InventoryCenter({
  token,
  canView,
  canManage,
  canManageSuppliers,
  realtimeActive,
  focusedIngredientId,
}: {
  token: string | null;
  canView: boolean;
  canManage: boolean;
  canManageSuppliers: boolean;
  realtimeActive: boolean;
  focusedIngredientId?: string | null;
}) {
  const queryClient = useQueryClient();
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

  const ingredientsQuery = useQuery({
    queryKey: ["ingredients", "inventory"],
    queryFn: () =>
      api.ingredients(token as string, { limit: 200, sort: "low-stock" }),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? false : 30_000,
  });
  const detailQuery = useQuery({
    queryKey: ["ingredient-detail", selectedIngredientId],
    queryFn: () =>
      api.ingredient(token as string, selectedIngredientId as string),
    enabled: Boolean(token && canView && selectedIngredientId),
  });
  const movementsQuery = useQuery({
    queryKey: ["stock-movements"],
    queryFn: () => api.stockMovements(token as string, { limit: 200 }),
    enabled: Boolean(token && canView),
    refetchInterval: realtimeActive ? false : 30_000,
  });
  const suppliersQuery = useQuery({
    queryKey: ["suppliers"],
    queryFn: () => api.suppliers(token as string),
    enabled: Boolean(token && canView),
  });
  const purchasesQuery = useQuery({
    queryKey: ["purchase-orders"],
    queryFn: () => api.purchaseOrders(token as string),
    enabled: Boolean(token && canView),
  });

  const ingredients = ingredientsQuery.data?.data ?? [];
  const movements = movementsQuery.data?.data ?? [];
  const suppliers = suppliersQuery.data ?? [];
  const purchases = purchasesQuery.data ?? [];
  const selectedIngredient =
    detailQuery.data ??
    ingredients.find((ingredient) => ingredient.id === selectedIngredientId) ??
    null;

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
    ]);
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
        dialog.ingredient ? "Ingrediente atualizado." : "Ingrediente criado.",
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
      setMessage("Movimentação registrada.");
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
        dialog.supplier ? "Fornecedor atualizado." : "Fornecedor criado.",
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
      setMessage("Pedido de compra criado.");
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
      setMessage("Compra recebida e estoque atualizado.");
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
        <strong>Acesso restrito</strong>
        <span>Seu perfil não pode visualizar o estoque.</span>
      </section>
    );
  }

  return (
    <section className="inventory-center">
      <header className="inventory-header">
        <div>
          <span>Controle operacional</span>
          <h2>Estoque e insumos</h2>
        </div>
        <div className="inventory-header-actions">
          <span
            className={
              realtimeActive ? "inventory-live is-active" : "inventory-live"
            }
          >
            <i />
            {realtimeActive ? "Atualização ao vivo" : "Atualização periódica"}
          </span>
          <button
            type="button"
            title="Atualizar"
            onClick={() => void refresh()}
          >
            <RefreshCcw size={15} />
          </button>
        </div>
      </header>

      <nav className="inventory-tabs" aria-label="Áreas do estoque">
        <InventoryTabButton
          active={tab === "ingredients"}
          onClick={() => setTab("ingredients")}
          icon={<Boxes size={16} />}
          label="Ingredientes"
        />
        <InventoryTabButton
          active={tab === "movements"}
          onClick={() => setTab("movements")}
          icon={<ClipboardList size={16} />}
          label="Movimentações"
        />
        <InventoryTabButton
          active={tab === "suppliers"}
          onClick={() => setTab("suppliers")}
          icon={<Users size={16} />}
          label="Fornecedores"
        />
        <InventoryTabButton
          active={tab === "purchases"}
          onClick={() => setTab("purchases")}
          icon={<Truck size={16} />}
          label="Compras"
        />
      </nav>

      <div className="inventory-metrics">
        <Metric
          icon={<Boxes size={17} />}
          value={metrics.total}
          label="Ingredientes ativos"
        />
        <Metric
          icon={<TriangleAlert size={17} />}
          value={metrics.low}
          label="Abaixo do mínimo"
          tone="warning"
        />
        <Metric
          icon={<PackageCheck size={17} />}
          value={metrics.out}
          label="Sem estoque"
          tone="danger"
        />
        <Metric
          icon={<ShoppingCart size={17} />}
          value={formatInventoryMoney(metrics.value)}
          label="Valor em estoque"
          tone="info"
        />
      </div>

      {tab === "ingredients" && (
        <>
          <div className="inventory-toolbar">
            <label className="inventory-search">
              <Search size={15} />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Buscar ingrediente"
              />
            </label>
            <div className="inventory-segmented" aria-label="Filtrar por saldo">
              {(["ALL", "OK", "LOW", "OUT"] as StockFilter[]).map((value) => (
                <button
                  type="button"
                  className={stockFilter === value ? "is-active" : ""}
                  onClick={() => setStockFilter(value)}
                  key={value}
                >
                  {
                    {
                      ALL: "Todos",
                      OK: "Regular",
                      LOW: "Baixo",
                      OUT: "Zerado",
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
              aria-label="Filtrar unidade"
            >
              <option value="ALL">Todas as unidades</option>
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
                Novo ingrediente
              </button>
            )}
          </div>

          <div className="inventory-workspace">
            <div className="inventory-list-panel">
              <header>
                <div>
                  <strong>{filteredIngredients.length} ingrediente(s)</strong>
                  <span>Ordenados pela necessidade de reposição</span>
                </div>
              </header>
              {ingredientsQuery.isLoading ? (
                <InventoryEmpty
                  icon={<RefreshCcw size={20} />}
                  title="Carregando estoque..."
                />
              ) : filteredIngredients.length === 0 ? (
                <InventoryEmpty
                  icon={<Search size={20} />}
                  title="Nenhum ingrediente encontrado"
                />
              ) : (
                <div className="inventory-table-wrap">
                  <table className="inventory-table">
                    <thead>
                      <tr>
                        <th>Ingrediente</th>
                        <th>Saldo</th>
                        <th>Mínimo</th>
                        <th>Custo médio</th>
                        <th>Status</th>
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
                              {ingredient._count?.recipeItems ?? 0} receita(s)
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
            />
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

      {dialog?.type === "ingredient" && (
        <IngredientDialog
          ingredient={dialog.ingredient}
          saving={saving}
          onSave={saveIngredient}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === "stock" && (
        <StockActionDialog
          mode={dialog.mode}
          ingredients={ingredients}
          initialIngredientId={dialog.ingredientId}
          saving={saving}
          onSave={saveStockAction}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === "supplier" && (
        <SupplierDialog
          supplier={dialog.supplier}
          saving={saving}
          onSave={saveSupplier}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.type === "purchase" && (
        <PurchaseOrderDialog
          ingredients={ingredients}
          suppliers={suppliers}
          saving={saving}
          onSave={savePurchase}
          onClose={() => setDialog(null)}
        />
      )}

      {message && (
        <div className="inventory-message" role="status">
          <span>{message}</span>
          <button
            type="button"
            onClick={() => setMessage(null)}
            aria-label="Fechar mensagem"
          >
            <X size={14} />
          </button>
        </div>
      )}
    </section>
  );
}

function IngredientDetailPanel({
  ingredient,
  loading,
  canManage,
  onEdit,
  onAction,
}: {
  ingredient: Awaited<ReturnType<typeof api.ingredient>> | Ingredient | null;
  loading: boolean;
  canManage: boolean;
  onEdit: () => void;
  onAction: (mode: StockActionMode) => void;
}) {
  if (!ingredient) {
    return (
      <aside className="inventory-detail is-empty">
        <Boxes size={24} />
        <strong>Selecione um ingrediente</strong>
        <span>Saldo, custo, receitas e histórico aparecerão aqui.</span>
      </aside>
    );
  }
  const detail = "stockMovements" in ingredient ? ingredient : null;
  return (
    <aside className="inventory-detail">
      <header>
        <div>
          <span>Ingrediente selecionado</span>
          <h3>{ingredient.name}</h3>
        </div>
        {canManage && (
          <button type="button" title="Editar ingrediente" onClick={onEdit}>
            <Pencil size={15} />
          </button>
        )}
      </header>
      <div className="inventory-detail-status">
        <StockStatus status={ingredient.stockStatus} />
        {!ingredient.isActive && (
          <span className="inventory-inactive">Inativo</span>
        )}
      </div>
      <dl className="inventory-detail-grid">
        <div>
          <dt>Saldo atual</dt>
          <dd>{formatQuantity(ingredient.currentStock, ingredient.unit)}</dd>
        </div>
        <div>
          <dt>Estoque mínimo</dt>
          <dd>{formatQuantity(ingredient.minimumStock, ingredient.unit)}</dd>
        </div>
        <div>
          <dt>Custo médio</dt>
          <dd>{formatInventoryMoney(ingredient.averageCostCents)}</dd>
        </div>
        <div>
          <dt>Valor em estoque</dt>
          <dd>{formatInventoryMoney(ingredient.stockValueCents)}</dd>
        </div>
      </dl>
      {canManage && (
        <div className="inventory-quick-actions">
          <button type="button" onClick={() => onAction("in")}>
            <ArrowDownToLine size={15} />
            Entrada
          </button>
          <button type="button" onClick={() => onAction("out")}>
            <ArrowUpFromLine size={15} />
            Saída
          </button>
          <button type="button" onClick={() => onAction("adjust")}>
            <Scale size={15} />
            Ajustar
          </button>
          <button
            type="button"
            className="is-danger"
            onClick={() => onAction("waste")}
          >
            <Trash2 size={15} />
            Perda
          </button>
        </div>
      )}
      <section className="inventory-detail-section">
        <header>
          <strong>Usado em produtos</strong>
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
          <p>Nenhuma ficha técnica usa este ingrediente.</p>
        )}
      </section>
      <section className="inventory-detail-section">
        <header>
          <strong>Últimas movimentações</strong>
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
          <p>Sem movimentações registradas.</p>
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
  return (
    <section className="inventory-section-view">
      <header>
        <div>
          <span>Histórico auditável</span>
          <h3>Movimentações de estoque</h3>
        </div>
        {canManage && (
          <div className="inventory-section-actions">
            <button type="button" onClick={() => onAction("in")}>
              <ArrowDownToLine size={15} />
              Entrada
            </button>
            <button type="button" onClick={() => onAction("out")}>
              <ArrowUpFromLine size={15} />
              Saída
            </button>
            <button type="button" onClick={() => onAction("adjust")}>
              <Scale size={15} />
              Ajuste
            </button>
            <button type="button" onClick={() => onAction("waste")}>
              <Trash2 size={15} />
              Perda
            </button>
          </div>
        )}
      </header>
      {loading ? (
        <InventoryEmpty
          icon={<RefreshCcw size={20} />}
          title="Carregando movimentações..."
        />
      ) : (
        <div className="inventory-table-wrap">
          <table className="inventory-table">
            <thead>
              <tr>
                <th>Data</th>
                <th>Ingrediente</th>
                <th>Movimento</th>
                <th>Quantidade</th>
                <th>Motivo</th>
                <th>Custo</th>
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
                  <td>{movement.reason || "Sem observação"}</td>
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
  return (
    <section className="inventory-section-view">
      <header>
        <div>
          <span>Base de compras</span>
          <h3>Fornecedores</h3>
        </div>
        {canManage && (
          <button type="button" className="is-primary" onClick={onCreate}>
            <PackagePlus size={15} />
            Novo fornecedor
          </button>
        )}
      </header>
      {loading ? (
        <InventoryEmpty
          icon={<RefreshCcw size={20} />}
          title="Carregando fornecedores..."
        />
      ) : suppliers.length === 0 ? (
        <InventoryEmpty
          icon={<Users size={20} />}
          title="Nenhum fornecedor cadastrado"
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
                    "Sem documento ou e-mail"}
                </span>
              </div>
              <dl>
                <div>
                  <dt>Telefone</dt>
                  <dd>{supplier.phone || "Não informado"}</dd>
                </div>
                <div>
                  <dt>Compras</dt>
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
                {supplier.isActive ? "Ativo" : "Inativo"}
              </span>
              {canManage && (
                <button
                  type="button"
                  title="Editar fornecedor"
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
  return (
    <section className="inventory-section-view">
      <header>
        <div>
          <span>Reposição de estoque</span>
          <h3>Pedidos de compra</h3>
        </div>
        {canManage && (
          <button type="button" className="is-primary" onClick={onCreate}>
            <PackagePlus size={15} />
            Novo pedido
          </button>
        )}
      </header>
      {loading ? (
        <InventoryEmpty
          icon={<RefreshCcw size={20} />}
          title="Carregando compras..."
        />
      ) : purchases.length === 0 ? (
        <InventoryEmpty
          icon={<Truck size={20} />}
          title="Nenhum pedido de compra"
        />
      ) : (
        <div className="purchase-list">
          {purchases.map((purchase) => (
            <article key={purchase.id}>
              <header>
                <div>
                  <span>{purchase.supplier?.name ?? "Sem fornecedor"}</span>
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
                  Criado em{" "}
                  {formatDate(purchase.createdAt)}
                </span>
                <div className="inv-po-actions">
                  <PrintButton
                    load={(token) =>
                      api.documents.purchaseOrder(token, purchase.id)
                    }
                    reference={{ type: "purchase_order", id: purchase.id }}
                    permission="document.print_purchase_order"
                    label="Imprimir"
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
                        Receber compra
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
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
}) {
  return (
    <button
      type="button"
      className={active ? "is-active" : ""}
      onClick={onClick}
    >
      {icon}
      {label}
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
  return (
    <span className={`stock-status is-${status.toLocaleLowerCase()}`}>
      {{ OK: "Regular", LOW: "Baixo", OUT: "Zerado" }[status]}
    </span>
  );
}

function PurchaseStatus({ status }: { status: PurchaseOrder["status"] }) {
  const label = {
    DRAFT: "Rascunho",
    ORDERED: "Pedido",
    PARTIALLY_RECEIVED: "Parcial",
    RECEIVED: "Recebido",
    CANCELLED: "Cancelado",
  }[status];
  return (
    <span className={`purchase-status is-${status.toLocaleLowerCase()}`}>
      {label}
    </span>
  );
}

function InventoryEmpty({ icon, title }: { icon: ReactNode; title: string }) {
  return (
    <div className="inventory-empty">
      {icon}
      <strong>{title}</strong>
    </div>
  );
}
