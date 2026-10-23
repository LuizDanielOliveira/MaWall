import "./substrate.css";
import "./inventory-workbench.css";
import { InventoryLayer } from "./inventory-workspace";
import { Minus, PackagePlus, Save, Scale, Trash2, X } from "lucide-react";
import { formatCurrency } from "../../ui/formatters";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import type {
  Ingredient,
  IngredientInput,
  Supplier,
  UnitOfMeasure,
  WasteReason,
} from "../../lib/api";
import {
  inventoryMoneyInput,
  parseInventoryMoney,
  unitLabel,
  wasteReasonLabel,
} from "./inventory.utils";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { useWorkspaceNavigationGuard } from "../../ui/use-workspace-navigation-guard";

const units = Object.keys(unitLabel) as UnitOfMeasure[];
const wasteReasons = Object.keys(wasteReasonLabel) as WasteReason[];

export function IngredientDialog({
  ingredient,
  saving,
  onSave,
  onClose,
}: {
  ingredient: Ingredient | null;
  saving: boolean;
  onSave: (input: IngredientInput) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [unit, setUnit] = useState<UnitOfMeasure>("UNIT");
  const [currentStock, setCurrentStock] = useState("0");
  const [minimumStock, setMinimumStock] = useState("0");
  const [averageCost, setAverageCost] = useState("0,00");
  const [isActive, setIsActive] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(ingredient?.name ?? "");
    setUnit(ingredient?.unit ?? "UNIT");
    setCurrentStock(String(ingredient?.currentStock ?? 0));
    setMinimumStock(String(ingredient?.minimumStock ?? 0));
    setAverageCost(inventoryMoneyInput(ingredient?.averageCostCents ?? 0));
    setIsActive(ingredient?.isActive ?? true);
    setError(null);
  }, [ingredient]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    const stock = Number(currentStock.replace(",", "."));
    const minimum = Number(minimumStock.replace(",", "."));
    const cost = parseInventoryMoney(averageCost);

    if (name.trim().length < 2) {
      setError(t("inventory.dialogs.ingredient.errors.nameRequired"));
      return;
    }
    if (
      ![stock, minimum, cost].every(Number.isFinite) ||
      stock < 0 ||
      minimum < 0 ||
      cost < 0
    ) {
      setError(t("inventory.dialogs.ingredient.errors.valuesPositive"));
      return;
    }

    const saved = await onSave({
      name: name.trim(),
      unit,
      ...(ingredient ? {} : { currentStock: stock }),
      minimumStock: minimum,
      averageCostCents: cost,
      isActive,
    });
    if (!saved) setError(t("inventory.dialogs.ingredient.errors.saveFailed"));
  }

  return (
    <DialogShell
      title={
        ingredient
          ? t("inventory.dialogs.ingredient.editTitle")
          : t("inventory.dialogs.ingredient.newTitle")
      }
      icon={<PackagePlus size={18} />}
      onClose={onClose}
      saving={saving}
    >
      <form className="inventory-form" onSubmit={submit} aria-busy={saving}>
        <fieldset className="inventory-form-fields" disabled={saving}>
          <label className="is-wide">
            {t("inventory.dialogs.ingredient.name")}
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("inventory.dialogs.ingredient.namePlaceholder")}
              autoFocus
            />
          </label>
          <label>
            {t("inventory.dialogs.ingredient.unit")}
            <select
              value={unit}
              disabled={Boolean(
                ingredient &&
                ingredient._count &&
                (ingredient._count.recipeItems > 0 ||
                  ingredient._count.stockMovements > 0),
              )}
              onChange={(event) => setUnit(event.target.value as UnitOfMeasure)}
            >
              {units.map((value) => (
                <option key={value} value={value}>
                  {unitLabel[value]}
                </option>
              ))}
            </select>
          </label>
          {!ingredient && (
            <label>
              {t("inventory.dialogs.ingredient.initialStock")}
              <input
                type="number"
                min="0"
                step="0.001"
                value={currentStock}
                onChange={(event) => setCurrentStock(event.target.value)}
              />
            </label>
          )}
          <label>
            {t("inventory.dialogs.ingredient.minStock")}
            <input
              type="number"
              min="0"
              step="0.001"
              value={minimumStock}
              onChange={(event) => setMinimumStock(event.target.value)}
            />
          </label>
          <label>
            {t("inventory.dialogs.ingredient.avgCost")}
            <input
              value={averageCost}
              inputMode="decimal"
              onChange={(event) => setAverageCost(event.target.value)}
            />
          </label>
          <label className="inventory-check is-wide">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(event) => setIsActive(event.target.checked)}
            />
            <span>
              <strong>{t("inventory.dialogs.ingredient.activeLabel")}</strong>
              <small>{t("inventory.dialogs.ingredient.activeHint")}</small>
            </span>
          </label>
          {error && (
            <div role="alert" className="inventory-form-error is-wide">
              {error}
            </div>
          )}
          <footer className="is-wide">
            <button type="button" data-inventory-close onClick={onClose}>
              {t("inventory.dialogs.common.cancel")}
            </button>
            <button type="submit" className="is-primary" disabled={saving}>
              <Save size={15} />
              {saving
                ? t("inventory.dialogs.common.saving")
                : t("inventory.dialogs.common.save")}
            </button>
          </footer>
        </fieldset>
      </form>
    </DialogShell>
  );
}

export type StockActionMode = "in" | "out" | "adjust" | "waste";

export function StockActionDialog({
  mode,
  ingredients,
  initialIngredientId,
  saving,
  onSave,
  onClose,
}: {
  mode: StockActionMode;
  ingredients: Ingredient[];
  initialIngredientId?: string | null;
  saving: boolean;
  onSave: (input: {
    mode: StockActionMode;
    ingredientId: string;
    quantity: number;
    unitCostCents?: number;
    reason?: string;
    wasteReason?: WasteReason;
  }) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [ingredientId, setIngredientId] = useState(initialIngredientId ?? "");
  const [quantity, setQuantity] = useState("");
  const [unitCost, setUnitCost] = useState("0,00");
  const [reason, setReason] = useState("");
  const [wasteReason, setWasteReason] = useState<WasteReason>("OTHER");
  const [error, setError] = useState<string | null>(null);
  const selected = ingredients.find((item) => item.id === ingredientId) ?? null;
  const title = {
    in: t("inventory.dialogs.stock.titleIn"),
    out: t("inventory.dialogs.stock.titleOut"),
    adjust: t("inventory.dialogs.stock.titleAdjust"),
    waste: t("inventory.dialogs.stock.titleWaste"),
  }[mode];
  const icon =
    mode === "in" ? (
      <PackagePlus size={18} />
    ) : mode === "out" ? (
      <Minus size={18} />
    ) : mode === "adjust" ? (
      <Scale size={18} />
    ) : (
      <Trash2 size={18} />
    );

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    const amount = Number(quantity.replace(",", "."));
    const cost = parseInventoryMoney(unitCost);
    if (!ingredientId || !selected?.isActive) {
      setError(t("inventory.dialogs.stock.errors.selectIngredient"));
      return;
    }
    if (
      !quantity.trim() ||
      !Number.isFinite(amount) ||
      amount < (mode === "adjust" ? 0 : 0.001)
    ) {
      setError(t("inventory.dialogs.stock.errors.quantityInvalid"));
      return;
    }
    // Perda tambem exige motivo: e o modo pelo qual mercadoria some sem rastro,
    // e "deu perda" sem por que e dinheiro saindo sem assinatura.
    if (mode !== "in" && reason.trim().length < 3) {
      setError(t("inventory.dialogs.stock.errors.reasonRequired"));
      return;
    }
    if (mode === "in" && (!Number.isFinite(cost) || cost < 0)) {
      setError(t("inventory.dialogs.stock.errors.costInvalid"));
      return;
    }

    const saved = await onSave({
      mode,
      ingredientId,
      quantity: amount,
      ...(mode === "in" ? { unitCostCents: cost } : {}),
      ...(reason.trim() ? { reason: reason.trim() } : {}),
      ...(mode === "waste" ? { wasteReason } : {}),
    });
    if (!saved) setError(t("inventory.dialogs.stock.errors.saveFailed"));
  }

  return (
    <DialogShell title={title} icon={icon} onClose={onClose} saving={saving}>
      <form className="inventory-form" onSubmit={submit} aria-busy={saving}>
        <fieldset className="inventory-form-fields" disabled={saving}>
          <label className="is-wide">
            {t("inventory.dialogs.stock.ingredient")}
            <select
              value={ingredientId}
              onChange={(event) => setIngredientId(event.target.value)}
              autoFocus
            >
              <option value="">{t("inventory.dialogs.stock.select")}</option>
              {ingredients
                .filter((item) => item.isActive)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {item.currentStock} {unitLabel[item.unit]}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {mode === "adjust"
              ? t("inventory.dialogs.stock.newBalance")
              : t("inventory.dialogs.stock.quantity")}
            <input
              type="number"
              min={mode === "adjust" ? "0" : "0.001"}
              step="0.001"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
              placeholder={
                selected
                  ? t("inventory.dialogs.stock.quantityPlaceholder", {
                      unit: unitLabel[selected.unit],
                    })
                  : "0"
              }
            />
          </label>
          {mode === "in" && (
            <label>
              {t("inventory.dialogs.stock.unitCost")}
              <input
                value={unitCost}
                inputMode="decimal"
                onChange={(event) => setUnitCost(event.target.value)}
              />
            </label>
          )}
          {mode === "waste" && (
            <label>
              {t("inventory.dialogs.stock.wasteType")}
              <select
                value={wasteReason}
                onChange={(event) =>
                  setWasteReason(event.target.value as WasteReason)
                }
              >
                {wasteReasons.map((value) => (
                  <option key={value} value={value}>
                    {wasteReasonLabel[value]}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="is-wide">
            {t("inventory.dialogs.stock.reason")}
            <textarea
              rows={3}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={
                mode === "in"
                  ? t("inventory.dialogs.stock.reasonPlaceholderIn")
                  : t("inventory.dialogs.stock.reasonPlaceholderOther")
              }
            />
          </label>
          {selected && (
            <div className="inventory-current-balance is-wide">
              <span>{t("inventory.dialogs.stock.currentBalance")}</span>
              <strong>
                {selected.currentStock} {unitLabel[selected.unit]}
              </strong>
            </div>
          )}
          {error && (
            <div role="alert" className="inventory-form-error is-wide">
              {error}
            </div>
          )}
          <footer className="is-wide">
            <button type="button" data-inventory-close onClick={onClose}>
              {t("inventory.dialogs.common.cancel")}
            </button>
            <button type="submit" className="is-primary" disabled={saving}>
              <Save size={15} />
              {saving
                ? t("inventory.dialogs.stock.registering")
                : t("inventory.dialogs.stock.confirm")}
            </button>
          </footer>
        </fieldset>
      </form>
    </DialogShell>
  );
}

export function SupplierDialog({
  supplier,
  saving,
  onSave,
  onClose,
}: {
  supplier: Supplier | null;
  saving: boolean;
  onSave: (input: {
    name: string;
    phone?: string | null;
    email?: string | null;
    document?: string | null;
    notes?: string | null;
    isActive?: boolean;
  }) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(supplier?.name ?? "");
  const [phone, setPhone] = useState(supplier?.phone ?? "");
  const [email, setEmail] = useState(supplier?.email ?? "");
  const [document, setDocument] = useState(supplier?.document ?? "");
  const [notes, setNotes] = useState(supplier?.notes ?? "");
  const [isActive, setIsActive] = useState(supplier?.isActive ?? true);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    if (name.trim().length < 2) {
      setError(t("inventory.dialogs.supplier.errors.nameRequired"));
      return;
    }
    const saved = await onSave({
      name: name.trim(),
      phone: phone.trim() || null,
      email: email.trim() || null,
      document: document.trim() || null,
      notes: notes.trim() || null,
      isActive,
    });
    if (!saved) setError(t("inventory.dialogs.supplier.errors.saveFailed"));
  }

  return (
    <DialogShell
      title={
        supplier
          ? t("inventory.dialogs.supplier.editTitle")
          : t("inventory.dialogs.supplier.newTitle")
      }
      icon={<PackagePlus size={18} />}
      onClose={onClose}
      saving={saving}
    >
      <form className="inventory-form" onSubmit={submit} aria-busy={saving}>
        <fieldset className="inventory-form-fields" disabled={saving}>
          <label className="is-wide">
            {t("inventory.dialogs.supplier.name")}
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              autoFocus
            />
          </label>
          <label>
            {t("inventory.dialogs.supplier.phone")}
            <input
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
            />
          </label>
          <label>
            {t("inventory.dialogs.supplier.email")}
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label className="is-wide">
            {t("inventory.dialogs.supplier.document")}
            <input
              value={document}
              onChange={(event) => setDocument(event.target.value)}
            />
          </label>
          <label className="is-wide">
            {t("inventory.dialogs.supplier.notes")}
            <textarea
              rows={3}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </label>
          <label className="inventory-check is-wide">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(event) => setIsActive(event.target.checked)}
            />
            <span>
              <strong>{t("inventory.dialogs.supplier.activeLabel")}</strong>
              <small>{t("inventory.dialogs.supplier.activeHint")}</small>
            </span>
          </label>
          {error && (
            <div role="alert" className="inventory-form-error is-wide">
              {error}
            </div>
          )}
          <footer className="is-wide">
            <button type="button" data-inventory-close onClick={onClose}>
              {t("inventory.dialogs.common.cancel")}
            </button>
            <button type="submit" className="is-primary" disabled={saving}>
              <Save size={15} />
              {saving
                ? t("inventory.dialogs.common.saving")
                : t("inventory.dialogs.common.save")}
            </button>
          </footer>
        </fieldset>
      </form>
    </DialogShell>
  );
}

type PurchaseLine = {
  ingredientId: string;
  quantity: string;
  unitCost: string;
};

export function PurchaseOrderDialog({
  ingredients,
  suppliers,
  initialLine,
  saving,
  onSave,
  onClose,
}: {
  ingredients: Ingredient[];
  suppliers: Supplier[];
  initialLine?: {
    ingredientId: string;
    quantity: number;
    unitCostCents: number;
  };
  saving: boolean;
  onSave: (input: {
    supplierId?: string | null;
    notes?: string | null;
    items: Array<{
      ingredientId: string;
      quantity: number;
      unitCostCents: number;
    }>;
  }) => Promise<boolean>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [supplierId, setSupplierId] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<PurchaseLine[]>(() => [
    initialLine
      ? {
          ingredientId: initialLine.ingredientId,
          quantity: String(initialLine.quantity),
          unitCost: inventoryMoneyInput(initialLine.unitCostCents),
        }
      : { ingredientId: "", quantity: "1", unitCost: "0,00" },
  ]);
  const [error, setError] = useState<string | null>(null);
  const total = useMemo(
    () =>
      lines.reduce((sum, line) => {
        const quantity = Number(line.quantity.replace(",", "."));
        const cost = parseInventoryMoney(line.unitCost);
        return (
          sum + (Number.isFinite(quantity) && cost >= 0 ? quantity * cost : 0)
        );
      }, 0),
    [lines],
  );

  function updateLine(index: number, patch: Partial<PurchaseLine>) {
    setLines((current) =>
      current.map((line, lineIndex) =>
        lineIndex === index ? { ...line, ...patch } : line,
      ),
    );
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    const items = lines.map((line) => ({
      ingredientId: line.ingredientId,
      quantity: Number(line.quantity.replace(",", ".")),
      unitCostCents: parseInventoryMoney(line.unitCost),
    }));
    if (
      items.some(
        (item) =>
          !item.ingredientId ||
          !Number.isFinite(item.quantity) ||
          item.quantity <= 0 ||
          !Number.isFinite(item.unitCostCents) ||
          item.unitCostCents < 0 ||
          !ingredients.some(
            (ingredient) =>
              ingredient.id === item.ingredientId && ingredient.isActive,
          ),
      )
    ) {
      setError(t("inventory.dialogs.purchase.errors.reviewItems"));
      return;
    }
    if (new Set(items.map((item) => item.ingredientId)).size !== items.length) {
      setError(t("inventory.dialogs.purchase.errors.duplicateIngredient"));
      return;
    }
    const saved = await onSave({
      supplierId: supplierId || null,
      notes: notes.trim() || null,
      items,
    });
    if (!saved) setError(t("inventory.dialogs.purchase.errors.saveFailed"));
  }

  return (
    <DialogShell
      title={t("inventory.dialogs.purchase.title")}
      icon={<PackagePlus size={18} />}
      onClose={onClose}
      saving={saving}
      wide
    >
      <form className="inventory-form" onSubmit={submit} aria-busy={saving}>
        <fieldset className="inventory-form-fields" disabled={saving}>
          <label>
            {t("inventory.dialogs.purchase.supplier")}
            <select
              value={supplierId}
              onChange={(event) => setSupplierId(event.target.value)}
            >
              <option value="">
                {t("inventory.dialogs.purchase.noSupplier")}
              </option>
              {suppliers
                .filter((item) => item.isActive)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {t("inventory.dialogs.purchase.note")}
            <input
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </label>
          <div className="purchase-lines is-wide">
            <header>
              <strong>{t("inventory.dialogs.purchase.items")}</strong>
              <button
                type="button"
                data-inventory-dirty
                onClick={() =>
                  setLines((current) => [
                    ...current,
                    { ingredientId: "", quantity: "1", unitCost: "0,00" },
                  ])
                }
              >
                <PackagePlus size={14} />
                {t("inventory.dialogs.purchase.add")}
              </button>
            </header>
            {lines.map((line, index) => (
              <div className="purchase-line" key={index}>
                <select
                  aria-label={t("inventory.dialogs.purchase.ingredientOption")}
                  value={line.ingredientId}
                  onChange={(event) =>
                    updateLine(index, { ingredientId: event.target.value })
                  }
                >
                  <option value="">
                    {t("inventory.dialogs.purchase.ingredientOption")}
                  </option>
                  {ingredients
                    .filter((item) => item.isActive)
                    .map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} · {unitLabel[item.unit]}
                      </option>
                    ))}
                </select>
                <input
                  type="number"
                  min="0.001"
                  step="0.001"
                  value={line.quantity}
                  onChange={(event) =>
                    updateLine(index, { quantity: event.target.value })
                  }
                  aria-label={t("inventory.dialogs.purchase.quantityAria")}
                />
                <input
                  value={line.unitCost}
                  onChange={(event) =>
                    updateLine(index, { unitCost: event.target.value })
                  }
                  aria-label={t("inventory.dialogs.purchase.unitCostAria")}
                />
                <button
                  type="button"
                  data-inventory-dirty
                  title={t("inventory.dialogs.purchase.removeItem")}
                  aria-label={t("inventory.dialogs.purchase.removeItem")}
                  disabled={lines.length === 1}
                  onClick={() =>
                    setLines((current) =>
                      current.filter((_, lineIndex) => lineIndex !== index),
                    )
                  }
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
          <div className="purchase-total is-wide">
            <span>{t("inventory.dialogs.purchase.totalEstimate")}</span>
            <strong>{formatCurrency(total)}</strong>
          </div>
          {error && (
            <div role="alert" className="inventory-form-error is-wide">
              {error}
            </div>
          )}
          <footer className="is-wide">
            <button type="button" data-inventory-close onClick={onClose}>
              {t("inventory.dialogs.common.cancel")}
            </button>
            <button type="submit" className="is-primary" disabled={saving}>
              <Save size={15} />
              {saving
                ? t("inventory.dialogs.purchase.creating")
                : t("inventory.dialogs.purchase.create")}
            </button>
          </footer>
        </fieldset>
      </form>
    </DialogShell>
  );
}

function DialogShell({
  title,
  icon,
  onClose,
  wide = false,
  saving = false,
  description,
  children,
}: {
  title: string;
  icon: ReactNode;
  onClose: () => void;
  wide?: boolean;
  saving?: boolean;
  description?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const dialogRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  const [dirty, setDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const pendingExit = useRef<() => void>(onClose);
  const requestExit = (proceed: () => void) => {
    if (saving) return;
    if (dirty) { pendingExit.current = proceed; setConfirmDiscard(true); }
    else proceed();
  };
  const requestClose = () => requestExit(onClose);
  useWorkspaceNavigationGuard(() => dirty || saving, requestExit);
  useDialogLifecycle(dialogRef, requestClose);
  const resolvedDescription =
    description ?? t("inventory.dialogs.shell.description");

  return createPortal(
    <div data-ui-version="2" data-ui-scope="portal">
      <div
        className="inventory-dialog-backdrop"
        data-ui-version="2"
        data-ui-scope="portal"
        role="presentation"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) requestClose();
        }}
      >
        <section
          ref={dialogRef}
          inert={confirmDiscard || undefined}
          aria-busy={saving || undefined}
          className={wide ? "inventory-dialog is-wide" : "inventory-dialog"}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          aria-describedby={descriptionId}
          tabIndex={-1}
        >
          <header>
            <div className="inventory-dialog-title">
              <span>{icon}</span>
              <div>
                <h3 id={titleId}>{title}</h3>
                <p id={descriptionId} className="sr-only">
                  {resolvedDescription}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={requestClose}
              disabled={saving}
              aria-label={t("inventory.dialogs.shell.close")}
            >
              <X size={17} />
            </button>
          </header>
          <div
            className="inventory-dialog-body"
            onChangeCapture={() => setDirty(true)}
            onClickCapture={(event) => {
              const target = event.target as HTMLElement;
              if (target.closest("[data-inventory-dirty]")) setDirty(true);
              if (target.closest("[data-inventory-close]")) {
                event.preventDefault();
                event.stopPropagation();
                requestClose();
              }
            }}
          >
            {children}
          </div>
        </section>
      </div>
      {confirmDiscard && (
        <InventoryLayer
          title={t("inventory.workspace.discardTitle")}
          onClose={() => setConfirmDiscard(false)}
          className="inventory-discard-layer"
        >
          <div className="inventory-discard-content">
            <p>{t("inventory.workspace.discardHint")}</p>
            <footer>
              <button type="button" onClick={() => setConfirmDiscard(false)}>
                {t("inventory.workspace.keepEditing")}
              </button>
              <button type="button" className="is-danger" onClick={() => { if (!saving) { setConfirmDiscard(false); pendingExit.current(); } }}>
                {t("inventory.workspace.discard")}
              </button>
            </footer>
          </div>
        </InventoryLayer>
      )}
    </div>,
    document.body,
  );
}
