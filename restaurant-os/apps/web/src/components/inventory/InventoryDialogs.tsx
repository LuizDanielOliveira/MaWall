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
    const stock = Number(currentStock.replace(",", "."));
    const minimum = Number(minimumStock.replace(",", "."));
    const cost = parseInventoryMoney(averageCost);

    if (name.trim().length < 2) {
      setError("Informe o nome do ingrediente.");
      return;
    }
    if (stock < 0 || minimum < 0 || cost < 0) {
      setError("Estoque, mínimo e custo precisam ser valores positivos.");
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
    if (!saved) setError("Revise os dados e tente novamente.");
  }

  return (
    <DialogShell
      title={ingredient ? "Editar ingrediente" : "Novo ingrediente"}
      icon={<PackagePlus size={18} />}
      onClose={onClose}
    >
      <form className="inventory-form" onSubmit={submit}>
        <label className="is-wide">
          Nome
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Ex.: Farinha de trigo"
            autoFocus
          />
        </label>
        <label>
          Unidade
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
            Estoque inicial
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
          Estoque mínimo
          <input
            type="number"
            min="0"
            step="0.001"
            value={minimumStock}
            onChange={(event) => setMinimumStock(event.target.value)}
          />
        </label>
        <label>
          Custo médio por unidade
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
            <strong>Ingrediente ativo</strong>
            <small>Disponível em receitas e movimentações</small>
          </span>
        </label>
        {error && <div className="inventory-form-error is-wide">{error}</div>}
        <footer className="is-wide">
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="is-primary" disabled={saving}>
            <Save size={15} />
            {saving ? "Salvando..." : "Salvar"}
          </button>
        </footer>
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
  const [ingredientId, setIngredientId] = useState(initialIngredientId ?? "");
  const [quantity, setQuantity] = useState("");
  const [unitCost, setUnitCost] = useState("0,00");
  const [reason, setReason] = useState("");
  const [wasteReason, setWasteReason] = useState<WasteReason>("OTHER");
  const [error, setError] = useState<string | null>(null);
  const selected = ingredients.find((item) => item.id === ingredientId) ?? null;
  const title = {
    in: "Registrar entrada",
    out: "Registrar saída",
    adjust: "Ajustar saldo",
    waste: "Registrar perda",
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
    const amount = Number(quantity.replace(",", "."));
    const cost = parseInventoryMoney(unitCost);
    if (!ingredientId) {
      setError("Selecione um ingrediente.");
      return;
    }
    if (!Number.isFinite(amount) || amount < (mode === "adjust" ? 0 : 0.001)) {
      setError("Informe uma quantidade válida.");
      return;
    }
    if (mode !== "in" && mode !== "waste" && reason.trim().length < 3) {
      setError("Informe o motivo da movimentação.");
      return;
    }
    if (mode === "in" && cost < 0) {
      setError("Informe um custo válido.");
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
    if (!saved) setError("Não foi possível registrar a movimentação.");
  }

  return (
    <DialogShell title={title} icon={icon} onClose={onClose}>
      <form className="inventory-form" onSubmit={submit}>
        <label className="is-wide">
          Ingrediente
          <select
            value={ingredientId}
            onChange={(event) => setIngredientId(event.target.value)}
            autoFocus
          >
            <option value="">Selecione</option>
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
          {mode === "adjust" ? "Novo saldo" : "Quantidade"}
          <input
            type="number"
            min={mode === "adjust" ? "0" : "0.001"}
            step="0.001"
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
            placeholder={selected ? `Em ${unitLabel[selected.unit]}` : "0"}
          />
        </label>
        {mode === "in" && (
          <label>
            Custo por unidade
            <input
              value={unitCost}
              inputMode="decimal"
              onChange={(event) => setUnitCost(event.target.value)}
            />
          </label>
        )}
        {mode === "waste" && (
          <label>
            Tipo de perda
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
          {mode === "waste" ? "Observação" : "Motivo"}
          <textarea
            rows={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={
              mode === "in"
                ? "Ex.: compra emergencial"
                : "Descreva por que o saldo foi alterado"
            }
          />
        </label>
        {selected && (
          <div className="inventory-current-balance is-wide">
            <span>Saldo atual</span>
            <strong>
              {selected.currentStock} {unitLabel[selected.unit]}
            </strong>
          </div>
        )}
        {error && <div className="inventory-form-error is-wide">{error}</div>}
        <footer className="is-wide">
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="is-primary" disabled={saving}>
            <Save size={15} />
            {saving ? "Registrando..." : "Confirmar"}
          </button>
        </footer>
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
  const [name, setName] = useState(supplier?.name ?? "");
  const [phone, setPhone] = useState(supplier?.phone ?? "");
  const [email, setEmail] = useState(supplier?.email ?? "");
  const [document, setDocument] = useState(supplier?.document ?? "");
  const [notes, setNotes] = useState(supplier?.notes ?? "");
  const [isActive, setIsActive] = useState(supplier?.isActive ?? true);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (name.trim().length < 2) {
      setError("Informe o nome do fornecedor.");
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
    if (!saved) setError("Não foi possível salvar o fornecedor.");
  }

  return (
    <DialogShell
      title={supplier ? "Editar fornecedor" : "Novo fornecedor"}
      icon={<PackagePlus size={18} />}
      onClose={onClose}
    >
      <form className="inventory-form" onSubmit={submit}>
        <label className="is-wide">
          Nome
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            autoFocus
          />
        </label>
        <label>
          Telefone
          <input
            value={phone}
            onChange={(event) => setPhone(event.target.value)}
          />
        </label>
        <label>
          E-mail
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
        </label>
        <label className="is-wide">
          Documento
          <input
            value={document}
            onChange={(event) => setDocument(event.target.value)}
          />
        </label>
        <label className="is-wide">
          Observações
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
            <strong>Fornecedor ativo</strong>
            <small>Pode ser usado em novos pedidos de compra</small>
          </span>
        </label>
        {error && <div className="inventory-form-error is-wide">{error}</div>}
        <footer className="is-wide">
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="is-primary" disabled={saving}>
            <Save size={15} />
            {saving ? "Salvando..." : "Salvar"}
          </button>
        </footer>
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
          item.unitCostCents < 0,
      )
    ) {
      setError("Revise os ingredientes, quantidades e custos.");
      return;
    }
    if (new Set(items.map((item) => item.ingredientId)).size !== items.length) {
      setError("Cada ingrediente deve aparecer apenas uma vez.");
      return;
    }
    const saved = await onSave({
      supplierId: supplierId || null,
      notes: notes.trim() || null,
      items,
    });
    if (!saved) setError("Não foi possível criar o pedido de compra.");
  }

  return (
    <DialogShell
      title="Novo pedido de compra"
      icon={<PackagePlus size={18} />}
      onClose={onClose}
      wide
    >
      <form className="inventory-form" onSubmit={submit}>
        <label>
          Fornecedor
          <select
            value={supplierId}
            onChange={(event) => setSupplierId(event.target.value)}
          >
            <option value="">Sem fornecedor</option>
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
          Observação
          <input
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </label>
        <div className="purchase-lines is-wide">
          <header>
            <strong>Itens</strong>
            <button
              type="button"
              onClick={() =>
                setLines((current) => [
                  ...current,
                  { ingredientId: "", quantity: "1", unitCost: "0,00" },
                ])
              }
            >
              <PackagePlus size={14} />
              Adicionar
            </button>
          </header>
          {lines.map((line, index) => (
            <div className="purchase-line" key={index}>
              <select
                value={line.ingredientId}
                onChange={(event) =>
                  updateLine(index, { ingredientId: event.target.value })
                }
              >
                <option value="">Ingrediente</option>
                {ingredients
                  .filter((item) => item.isActive)
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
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
                aria-label="Quantidade"
              />
              <input
                value={line.unitCost}
                onChange={(event) =>
                  updateLine(index, { unitCost: event.target.value })
                }
                aria-label="Custo unitário"
              />
              <button
                type="button"
                title="Remover item"
                aria-label="Remover item"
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
          <span>Total estimado</span>
          <strong>{formatCurrency(total)}</strong>
        </div>
        {error && <div className="inventory-form-error is-wide">{error}</div>}
        <footer className="is-wide">
          <button type="button" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="is-primary" disabled={saving}>
            <Save size={15} />
            {saving ? "Criando..." : "Criar pedido"}
          </button>
        </footer>
      </form>
    </DialogShell>
  );
}

function DialogShell({
  title,
  icon,
  onClose,
  wide = false,
  description = "Preencha os campos e confirme para salvar as alteracoes.",
  children,
}: {
  title: string;
  icon: ReactNode;
  onClose: () => void;
  wide?: boolean;
  description?: string;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const descriptionId = useId();
  useDialogLifecycle(dialogRef, onClose);

  return createPortal(
    <div
      className="inventory-dialog-backdrop"
      data-ui-version="2"
      data-ui-scope="portal"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        ref={dialogRef}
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
              <p id={descriptionId} className="sr-only">{description}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar">
            <X size={17} />
          </button>
        </header>
        <div className="inventory-dialog-body">{children}</div>
      </section>
    </div>,
    document.body,
  );
}
