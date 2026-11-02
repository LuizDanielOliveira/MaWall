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
  IngredientDetail,
  IngredientInput,
  Supplier,
  UnitOfMeasure,
  WasteReason,
} from "../../lib/api";
import {
  formatQuantity,
  inventoryMoneyInput,
  parseInventoryMoney,
  unitLabel,
  wasteReasonLabel,
} from "./inventory.utils";
import {
  MIN_QUANTITY,
  lineTotalCents,
  portionDisplay,
  purchaseCalc,
  quantityFromInput,
  roundQuantity,
  salesPossible,
  smallUnitOf,
  wasteInsights,
  weightedAverageCents,
  type PriceMode,
} from "./inventory-quantity";
import { useDialogLifecycle } from "../../ui/dialog-lifecycle";
import { useWorkspaceNavigationGuard } from "../../ui/use-workspace-navigation-guard";

const units = Object.keys(unitLabel) as UnitOfMeasure[];
const wasteReasons = Object.keys(wasteReasonLabel) as WasteReason[];
const wasteNoteKeys: Partial<Record<WasteReason, string[]>> = {
  EXPIRED: ["expiredDate", "expiredFridge"],
  DAMAGED: ["damagedArrived", "damagedPackage"],
  PRODUCTION_ERROR: ["productionBurned", "productionWrong"],
  CUSTOMER_RETURN: ["returnDish"],
  SPILLAGE: ["spillFloor", "spillDropped"],
};

function readable(value: number, unit: UnitOfMeasure) {
  const shown = portionDisplay(value, unit);
  return formatQuantity(shown.value, shown.unit);
}

/** "7.50" e "7,5" valem os dois: quem digita preco nao pensa em localidade. */
function parsePriceInput(value: string) {
  const parsed = parseInventoryMoney(value);
  if (parsed >= 0) return parsed;
  return parseInventoryMoney(value.replace(/\.(\d{1,2})$/, ",$1"));
}

/*
 * Campo de quantidade: inteiro ou quebrado, em kg ou em g, e sempre repetindo o
 * que entendeu. O eco e o que evita gravar 1250 kg quando alguem quis 1,250 kg.
 */
function QuantityField({
  label,
  value,
  unit,
  small,
  placeholder,
  onChange,
  onSmall,
}: {
  label: string;
  value: string;
  unit: UnitOfMeasure | null;
  small: boolean;
  placeholder?: string;
  onChange: (value: string) => void;
  onSmall: (small: boolean) => void;
}) {
  const { t } = useTranslation();
  const smallUnit = unit ? smallUnitOf(unit) : null;
  const parsed = unit ? quantityFromInput(value, unit, small) : null;
  const typedUnit = unit ? (small && smallUnit ? smallUnit : unit) : null;
  return (
    <div className="inv-qty">
      <label>
        {label}
        <input
          data-inventory-qty
          inputMode="decimal"
          autoComplete="off"
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
      {unit && smallUnit && (
        <div
          className="inv-unit-toggle"
          role="group"
          aria-label={t("inventory.dialogs.quantity.unitAria")}
        >
          {[false, true].map((isSmall) => (
            <button
              type="button"
              key={String(isSmall)}
              data-inventory-dirty
              className={small === isSmall ? "is-active" : ""}
              aria-pressed={small === isSmall}
              onClick={() => onSmall(isSmall)}
            >
              {unitLabel[isSmall ? smallUnit : unit]}
            </button>
          ))}
        </div>
      )}
      {unit && !smallUnit && <span className="inv-unit-fixed">{unitLabel[unit]}</span>}
      <small className="inv-qty-echo">
        {parsed && typedUnit && Number.isFinite(parsed.typed)
          ? parsed.rounded
            ? t("inventory.dialogs.quantity.rounded", {
                value: formatQuantity(parsed.base, unit as UnitOfMeasure),
              })
            : t("inventory.dialogs.quantity.understood", {
                value: formatQuantity(parsed.typed, typedUnit),
              })
          : value.trim()
            ? t("inventory.dialogs.quantity.invalid")
            : t("inventory.dialogs.quantity.hint")}
      </small>
    </div>
  );
}

function CalcRows({
  rows,
}: {
  rows: Array<{ label: string; value: string; strong?: boolean }>;
}) {
  if (rows.length === 0) return null;
  return (
    <dl className="inv-calc is-wide" aria-live="polite">
      {rows.map((row) => (
        <div key={row.label} className={row.strong ? "is-strong" : ""}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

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
  const [stockSmall, setStockSmall] = useState(false);
  const [minimumStock, setMinimumStock] = useState("0");
  const [minimumSmall, setMinimumSmall] = useState(false);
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
    setStockSmall(false);
    setMinimumSmall(false);
    setError(null);
  }, [ingredient]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    // O saldo so e digitado ao criar. Ao editar ele nem vai para a API, e checar
    // aqui travava o salvamento de todo ingrediente com saldo negativo.
    const stock = ingredient
      ? 0
      : quantityFromInput(currentStock, unit, stockSmall).base;
    const minimum = quantityFromInput(minimumStock, unit, minimumSmall).base;
    const cost = parsePriceInput(averageCost);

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
              onChange={(event) => {
                setUnit(event.target.value as UnitOfMeasure);
                setStockSmall(false);
                setMinimumSmall(false);
              }}
            >
              {units.map((value) => (
                <option key={value} value={value}>
                  {unitLabel[value]}
                </option>
              ))}
            </select>
          </label>
          {!ingredient && (
            <QuantityField
              label={t("inventory.dialogs.ingredient.initialStock")}
              value={currentStock}
              unit={unit}
              small={stockSmall}
              onChange={setCurrentStock}
              onSmall={setStockSmall}
            />
          )}
          <QuantityField
            label={t("inventory.dialogs.ingredient.minStock")}
            value={minimumStock}
            unit={unit}
            small={minimumSmall}
            onChange={setMinimumStock}
            onSmall={setMinimumSmall}
          />
          <label>
            {t("inventory.dialogs.ingredient.costOfUnit", {
              unit: unitLabel[unit],
            })}
            <input
              value={averageCost}
              inputMode="decimal"
              onChange={(event) => setAverageCost(event.target.value)}
            />
          </label>
          <CostHint unit={unit} costCents={parsePriceInput(averageCost)} />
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

/* Traduz o preco da unidade de compra para a porcao de quem monta o prato. */
function CostHint({
  unit,
  costCents,
}: {
  unit: UnitOfMeasure;
  costCents: number;
}) {
  const { t } = useTranslation();
  const small = smallUnitOf(unit);
  if (!(costCents > 0)) return null;
  if (small) {
    return (
      <p className="inv-hint is-wide">
        {t("inventory.dialogs.ingredient.costHint", {
          amount: formatCurrency(Math.round(costCents / 10)),
          portion: formatQuantity(100, small),
        })}
      </p>
    );
  }
  // Preco e inteiro em centavos: por grama, R$ 0,01 ja e o menor valor possivel.
  if ((unit === "G" || unit === "ML") && costCents < 5) {
    return (
      <p className="inv-hint is-warning is-wide">
        {t("inventory.dialogs.ingredient.centsWarning", {
          unit: unitLabel[unit === "G" ? "KG" : "L"],
        })}
      </p>
    );
  }
  return null;
}

export type StockActionMode = "in" | "out" | "adjust" | "waste";

export function StockActionDialog({
  mode,
  ingredients,
  initialIngredientId,
  details,
  saving,
  onSave,
  onClose,
}: {
  mode: StockActionMode;
  ingredients: Ingredient[];
  initialIngredientId?: string | null;
  /** Ficha e perdas do insumo aberto no painel, quando ja carregaram. */
  details?: IngredientDetail | null;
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
  const [small, setSmall] = useState(false);
  const [priceMode, setPriceMode] = useState<PriceMode>("unit");
  // Vazio de proposito: "0,00" entrava na media ponderada e derrubava o custo
  // do insumo em toda entrada feita sem preco. Sem preco, a API mantem a media.
  const [price, setPrice] = useState("");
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
  const matching = details?.id === ingredientId ? details : null;
  const unit = selected?.unit ?? null;
  const amount = unit
    ? quantityFromInput(quantity, unit, small).base
    : Number.NaN;
  const priceCents = price.trim() ? parsePriceInput(price) : null;
  const calc =
    mode === "in" && amount > 0 ? purchaseCalc(amount, priceCents, priceMode) : null;

  const rows: Array<{ label: string; value: string; strong?: boolean }> = [];
  if (selected && unit && Number.isFinite(amount)) {
    if (mode === "in" && amount > 0) {
      if (calc) {
        rows.push({
          label: t("inventory.dialogs.calc.unitPrice", { unit: unitLabel[unit] }),
          value: formatCurrency(calc.unitCostCents),
        });
        // 40,00 por 3 kg: o preco do kg e inteiro em centavos, entao registra 39,99.
        rows.push({
          label:
            priceMode === "total" && calc.totalCents !== priceCents
              ? t("inventory.dialogs.calc.totalRecorded")
              : t("inventory.dialogs.calc.total"),
          value: formatCurrency(calc.totalCents),
          strong: true,
        });
      }
      rows.push({
        label: t("inventory.dialogs.calc.balance"),
        value: `${readable(selected.currentStock, unit)} → ${readable(selected.currentStock + amount, unit)}`,
        strong: true,
      });
      rows.push({
        label: t("inventory.dialogs.calc.averageCost"),
        value: calc
          ? `${formatCurrency(selected.averageCostCents)} → ${formatCurrency(
              weightedAverageCents(
                selected.currentStock,
                selected.averageCostCents,
                amount,
                calc.unitCostCents,
              ),
            )}`
          : t("inventory.dialogs.calc.averageKept", {
              amount: formatCurrency(selected.averageCostCents),
            }),
      });
    } else if (mode === "adjust") {
      rows.push({
        label: t("inventory.dialogs.calc.newBalance"),
        value: readable(amount, unit),
        strong: true,
      });
      rows.push({
        label: t("inventory.dialogs.calc.stockValue"),
        value: `${formatCurrency(lineTotalCents(Math.max(selected.currentStock, 0), selected.averageCostCents))} → ${formatCurrency(lineTotalCents(amount, selected.averageCostCents))}`,
      });
    } else if (mode !== "in" && amount > 0) {
      rows.push({
        label: t("inventory.dialogs.calc.remaining"),
        value: readable(selected.currentStock - amount, unit),
        strong: true,
      });
      rows.push({
        label:
          mode === "waste"
            ? t("inventory.dialogs.waste.loss")
            : t("inventory.dialogs.calc.leaves"),
        value: formatCurrency(lineTotalCents(amount, selected.averageCostCents)),
        strong: mode === "waste",
      });
      if (mode === "waste" && matching?.recipeItems.length) {
        // O prato que mais vende nao e conhecido aqui: mostra o mais afetado.
        const impact = matching.recipeItems
          .map((item) => ({
            name: item.recipe.product.name,
            lost:
              salesPossible(selected.currentStock, item.quantity) -
              salesPossible(selected.currentStock - amount, item.quantity),
          }))
          .sort((left, right) => right.lost - left.lost)[0];
        if (impact.lost > 0) {
          rows.push({
            label: t("inventory.dialogs.waste.salesLost", {
              name: impact.name,
            }),
            value: t("inventory.dialogs.waste.salesLostValue", {
              count: impact.lost,
            }),
          });
        }
      }
    }
  }
  const remaining =
    selected && amount > 0 ? selected.currentStock - amount : null;
  const insights = matching ? wasteInsights(matching.wasteRecords ?? []) : null;

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    if (!ingredientId || !selected?.isActive) {
      setError(t("inventory.dialogs.stock.errors.selectIngredient"));
      return;
    }
    if (
      !quantity.trim() ||
      !Number.isFinite(amount) ||
      amount < (mode === "adjust" ? 0 : MIN_QUANTITY)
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
    if (mode === "in" && priceCents !== null && priceCents < 0) {
      setError(t("inventory.dialogs.stock.errors.costInvalid"));
      return;
    }

    const saved = await onSave({
      mode,
      ingredientId,
      quantity: amount,
      ...(calc ? { unitCostCents: calc.unitCostCents } : {}),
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
              onChange={(event) => {
                setIngredientId(event.target.value);
                setSmall(false);
              }}
              autoFocus
            >
              <option value="">{t("inventory.dialogs.stock.select")}</option>
              {ingredients
                .filter((item) => item.isActive)
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {readable(item.currentStock, item.unit)}
                  </option>
                ))}
            </select>
          </label>
          {selected && (
            <div className="inventory-current-balance is-wide">
              <span>{t("inventory.dialogs.stock.currentBalance")}</span>
              <strong>{readable(selected.currentStock, selected.unit)}</strong>
            </div>
          )}
          <QuantityField
            label={
              mode === "adjust"
                ? t("inventory.dialogs.stock.newBalance")
                : t("inventory.dialogs.stock.quantity")
            }
            value={quantity}
            unit={unit}
            small={small}
            placeholder={
              selected
                ? t("inventory.dialogs.stock.quantityPlaceholder", {
                    unit: unitLabel[small && unit && smallUnitOf(unit) ? (smallUnitOf(unit) as UnitOfMeasure) : selected.unit],
                  })
                : "0"
            }
            onChange={setQuantity}
            onSmall={setSmall}
          />
          {mode === "in" && (
            <div className="inv-price">
              <div
                className="inv-price-mode"
                role="group"
                aria-label={t("inventory.dialogs.calc.priceModeAria")}
              >
                {(["unit", "total"] as const).map((value) => (
                  <button
                    type="button"
                    key={value}
                    data-inventory-dirty
                    className={priceMode === value ? "is-active" : ""}
                    aria-pressed={priceMode === value}
                    onClick={() => {
                      setPriceMode(value);
                      setPrice("");
                    }}
                  >
                    {value === "unit"
                      ? t("inventory.dialogs.calc.modeUnit", {
                          unit: unit ? unitLabel[unit] : "",
                        })
                      : t("inventory.dialogs.calc.modeTotal")}
                  </button>
                ))}
              </div>
              <label>
                {priceMode === "unit"
                  ? t("inventory.dialogs.calc.priceOfUnit", {
                      unit: unit ? unitLabel[unit] : "",
                    })
                  : t("inventory.dialogs.calc.pricePaid")}
                <input
                  value={price}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder={t("inventory.dialogs.calc.pricePlaceholder")}
                  onChange={(event) => setPrice(event.target.value)}
                />
              </label>
            </div>
          )}
          {mode === "waste" && selected && unit && (
            <div className="inv-waste-quick is-wide">
              <span>{t("inventory.dialogs.waste.quick")}</span>
              <div>
                {selected.currentStock > 0 && (
                  <button
                    type="button"
                    data-inventory-dirty
                    onClick={() => {
                      setSmall(false);
                      setQuantity(String(selected.currentStock));
                    }}
                  >
                    {t("inventory.dialogs.waste.wholeBalance", {
                      quantity: readable(selected.currentStock, unit),
                    })}
                  </button>
                )}
                {(matching?.recipeItems ?? []).slice(0, 3).map((item) => {
                  const smallUnit = smallUnitOf(unit);
                  const useSmall = Boolean(smallUnit) && item.quantity < 1;
                  return (
                    <button
                      type="button"
                      key={item.id}
                      data-inventory-dirty
                      onClick={() => {
                        setSmall(useSmall);
                        setQuantity(
                          String(
                            useSmall
                              ? roundQuantity(item.quantity * 1000)
                              : item.quantity,
                          ),
                        );
                      }}
                    >
                      {t("inventory.dialogs.waste.onePortion", {
                        name: item.recipe.product.name,
                        quantity: readable(item.quantity, unit),
                      })}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {mode === "waste" && (
            <div className="inv-waste-types is-wide">
              <span>{t("inventory.dialogs.stock.wasteType")}</span>
              <div role="group" aria-label={t("inventory.dialogs.stock.wasteType")}>
                {wasteReasons.map((value) => (
                  <button
                    type="button"
                    key={value}
                    data-inventory-dirty
                    className={wasteReason === value ? "is-active" : ""}
                    aria-pressed={wasteReason === value}
                    onClick={() => setWasteReason(value)}
                  >
                    {wasteReasonLabel[value]}
                  </button>
                ))}
              </div>
            </div>
          )}
          <CalcRows rows={rows} />
          {mode !== "in" && mode !== "adjust" && remaining !== null && selected && unit && (
            remaining < 0 ? (
              <p className="inv-hint is-warning is-wide" role="status">
                {t("inventory.dialogs.waste.aboveBalance")}
              </p>
            ) : remaining === 0 ? (
              <p className="inv-hint is-warning is-wide" role="status">
                {t("inventory.dialogs.waste.zeroes")}
              </p>
            ) : remaining < selected.minimumStock ? (
              <p className="inv-hint is-warning is-wide" role="status">
                {t("inventory.dialogs.waste.belowMinimum", {
                  quantity: readable(selected.minimumStock, unit),
                })}
              </p>
            ) : null
          )}
          {mode === "waste" && insights && insights.count >= 2 && (
            <p className="inv-hint is-wide">
              {t("inventory.dialogs.waste.pattern", {
                count: insights.count,
                amount: formatCurrency(insights.totalCents),
              })}{" "}
              {insights.topReason && insights.topCount >= 2
                ? t("inventory.dialogs.waste.patternTop", {
                    reason: wasteReasonLabel[insights.topReason],
                    count: insights.topCount,
                  })
                : null}
            </p>
          )}
          {mode === "waste" && (wasteNoteKeys[wasteReason] ?? []).length > 0 && (
            <div className="inv-waste-notes is-wide">
              {(wasteNoteKeys[wasteReason] ?? []).map((key) => {
                const text = t(`inventory.dialogs.waste.notes.${key}`);
                return (
                  <button
                    type="button"
                    key={key}
                    data-inventory-dirty
                    onClick={() => setReason(text)}
                  >
                    {text}
                  </button>
                );
              })}
            </div>
          )}
          <label className="is-wide">
            {mode === "waste"
              ? t("inventory.dialogs.waste.noteLabel")
              : t("inventory.dialogs.stock.reason")}
            <textarea
              rows={2}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder={
                mode === "in"
                  ? t("inventory.dialogs.stock.reasonPlaceholderIn")
                  : t("inventory.dialogs.stock.reasonPlaceholderOther")
              }
            />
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
  small: boolean;
  priceMode: PriceMode;
  price: string;
};

export function PurchaseOrderDialog({
  ingredients,
  suppliers,
  initialLine,
  initialSupplierId,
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
  initialSupplierId?: string | null;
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
  const [supplierId, setSupplierId] = useState(initialSupplierId ?? "");
  const [notes, setNotes] = useState("");
  const blankLine: PurchaseLine = {
    ingredientId: "",
    quantity: "1",
    small: false,
    priceMode: "unit",
    price: "",
  };
  const [lines, setLines] = useState<PurchaseLine[]>(() => [
    initialLine
      ? {
          ...blankLine,
          ingredientId: initialLine.ingredientId,
          quantity: String(initialLine.quantity),
          price: inventoryMoneyInput(initialLine.unitCostCents),
        }
      : blankLine,
  ]);
  const [error, setError] = useState<string | null>(null);

  function lineCalc(line: PurchaseLine) {
    const ingredient = ingredients.find((item) => item.id === line.ingredientId);
    const quantity = ingredient
      ? quantityFromInput(line.quantity, ingredient.unit, line.small).base
      : Number.NaN;
    return {
      ingredient,
      quantity,
      calc: purchaseCalc(
        quantity,
        line.price.trim() ? parsePriceInput(line.price) : null,
        line.priceMode,
      ),
    };
  }
  const total = useMemo(
    () => lines.reduce((sum, line) => sum + (lineCalc(line).calc?.totalCents ?? 0), 0),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- lineCalc so le lines e ingredients
    [lines, ingredients],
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
    const computed = lines.map(lineCalc);
    if (
      computed.some(
        (line) =>
          !line.ingredient?.isActive ||
          !(line.quantity >= MIN_QUANTITY) ||
          !line.calc,
      )
    ) {
      setError(t("inventory.dialogs.purchase.errors.reviewItems"));
      return;
    }
    if (new Set(lines.map((line) => line.ingredientId)).size !== lines.length) {
      setError(t("inventory.dialogs.purchase.errors.duplicateIngredient"));
      return;
    }
    const saved = await onSave({
      supplierId: supplierId || null,
      notes: notes.trim() || null,
      items: computed.map((line) => ({
        ingredientId: line.ingredient?.id as string,
        quantity: line.quantity,
        unitCostCents: line.calc?.unitCostCents as number,
      })),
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
                onClick={() => setLines((current) => [...current, blankLine])}
              >
                <PackagePlus size={14} />
                {t("inventory.dialogs.purchase.add")}
              </button>
            </header>
            {lines.map((line, index) => {
              const { ingredient, quantity, calc } = lineCalc(line);
              const smallUnit = ingredient ? smallUnitOf(ingredient.unit) : null;
              return (
                <div className="purchase-line" key={index}>
                  <select
                    aria-label={t("inventory.dialogs.purchase.ingredientOption")}
                    value={line.ingredientId}
                    onChange={(event) => {
                      const next = ingredients.find(
                        (item) => item.id === event.target.value,
                      );
                      updateLine(index, {
                        ingredientId: event.target.value,
                        small: false,
                        // Traz o ultimo custo so se ninguem digitou preco ainda.
                        ...(!line.price.trim() && next
                          ? {
                              priceMode: "unit" as const,
                              price: inventoryMoneyInput(next.averageCostCents),
                            }
                          : {}),
                      });
                    }}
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
                  <div className="purchase-line-qty">
                    <input
                      data-inventory-qty
                      inputMode="decimal"
                      autoComplete="off"
                      value={line.quantity}
                      onChange={(event) =>
                        updateLine(index, { quantity: event.target.value })
                      }
                      aria-label={t("inventory.dialogs.purchase.quantityAria")}
                    />
                    {ingredient && smallUnit ? (
                      <div
                        className="inv-unit-toggle"
                        role="group"
                        aria-label={t("inventory.dialogs.quantity.unitAria")}
                      >
                        {[false, true].map((isSmall) => (
                          <button
                            type="button"
                            key={String(isSmall)}
                            data-inventory-dirty
                            className={line.small === isSmall ? "is-active" : ""}
                            aria-pressed={line.small === isSmall}
                            onClick={() => updateLine(index, { small: isSmall })}
                          >
                            {unitLabel[isSmall ? smallUnit : ingredient.unit]}
                          </button>
                        ))}
                      </div>
                    ) : ingredient ? (
                      <span className="inv-unit-fixed">
                        {unitLabel[ingredient.unit]}
                      </span>
                    ) : null}
                  </div>
                  <div className="purchase-line-price">
                    <input
                      value={line.price}
                      inputMode="decimal"
                      autoComplete="off"
                      placeholder={t("inventory.dialogs.calc.pricePlaceholder")}
                      onChange={(event) =>
                        updateLine(index, { price: event.target.value })
                      }
                      aria-label={
                        line.priceMode === "unit"
                          ? t("inventory.dialogs.purchase.unitCostAria")
                          : t("inventory.dialogs.calc.pricePaid")
                      }
                    />
                    <div
                      className="inv-price-mode"
                      role="group"
                      aria-label={t("inventory.dialogs.calc.priceModeAria")}
                    >
                      {(["unit", "total"] as const).map((value) => (
                        <button
                          type="button"
                          key={value}
                          data-inventory-dirty
                          className={line.priceMode === value ? "is-active" : ""}
                          aria-pressed={line.priceMode === value}
                          onClick={() =>
                            updateLine(index, { priceMode: value, price: "" })
                          }
                        >
                          {value === "unit"
                            ? t("inventory.dialogs.calc.modeUnit", {
                                unit: ingredient ? unitLabel[ingredient.unit] : "",
                              })
                            : t("inventory.dialogs.calc.modeTotal")}
                        </button>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    data-inventory-dirty
                    className="purchase-line-remove"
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
                  {ingredient && calc && (
                    <small className="purchase-line-calc">
                      {t("inventory.dialogs.calc.lineSummary", {
                        quantity: formatQuantity(quantity, ingredient.unit),
                        price: formatCurrency(calc.unitCostCents),
                        total: formatCurrency(calc.totalCents),
                      })}
                    </small>
                  )}
                </div>
              );
            })}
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
