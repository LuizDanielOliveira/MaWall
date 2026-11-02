import "./substrate.css";
import "./inventory-workbench.css";
import { InventoryLayer } from "./inventory-workspace";
import {
  ChevronLeft,
  ChevronRight,
  Minus,
  ArrowUpFromLine,
  PackagePlus,
  Save,
  Scale,
  Trash2,
  X,
} from "lucide-react";
import { formatCurrency } from "../../ui/formatters";
import {
  useEffect,
  useId,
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
  balanceScale,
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

/* Campo com a unidade ou o R$ dentro dele: o rotulo nao precisa repetir. */
function AffixField({
  label,
  value,
  prefix,
  suffix,
  qty,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  prefix?: string;
  suffix?: string;
  qty?: boolean;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="inv-field">
      <span>{label}</span>
      <span className="inv-affix">
        {prefix && <em>{prefix}</em>}
        <input
          {...(qty ? { "data-inventory-qty": true } : {})}
          inputMode="decimal"
          autoComplete="off"
          value={value}
          placeholder={placeholder}
          onChange={(event) => onChange(event.target.value)}
        />
        {suffix && <em>{suffix}</em>}
      </span>
    </label>
  );
}

function CalcRows({
  rows,
}: {
  rows: Array<{ label: string; value: string; strong?: boolean }>;
}) {
  if (rows.length === 0) return null;
  return (
    <dl className="inv-calc" aria-live="polite">
      {rows.map((row) => (
        <div key={row.label} className={row.strong ? "is-strong" : ""}>
          <dt>{row.label}</dt>
          <dd>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

const unitGroups: Array<{ key: string; units: UnitOfMeasure[] }> = [
  { key: "weight", units: ["KG", "G"] },
  { key: "volume", units: ["L", "ML"] },
  { key: "count", units: ["UNIT", "BOX", "PACKAGE"] },
];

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
  const [unit, setUnit] = useState<UnitOfMeasure>("KG");
  const [currentStock, setCurrentStock] = useState("");
  const [minimumStock, setMinimumStock] = useState("");
  const [averageCost, setAverageCost] = useState("");
  const [isActive, setIsActive] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(ingredient?.name ?? "");
    setUnit(ingredient?.unit ?? "KG");
    setCurrentStock(ingredient ? String(ingredient.currentStock) : "");
    setMinimumStock(ingredient ? String(ingredient.minimumStock) : "");
    setAverageCost(ingredient ? inventoryMoneyInput(ingredient.averageCostCents) : "");
    setIsActive(ingredient?.isActive ?? true);
    setError(null);
  }, [ingredient]);

  const locked = Boolean(
    ingredient &&
      ingredient._count &&
      (ingredient._count.recipeItems > 0 ||
        ingredient._count.stockMovements > 0),
  );
  const previewStock = ingredient
    ? ingredient.currentStock
    : quantityFromInput(currentStock || "0", unit, false).base;
  const previewMin = quantityFromInput(minimumStock || "0", unit, false).base;
  const previewCost = averageCost.trim() ? parsePriceInput(averageCost) : 0;
  const validPreview =
    Number.isFinite(previewStock) && Number.isFinite(previewMin);
  const previewStatus = !validPreview
    ? "ok"
    : previewStock <= 0
      ? "out"
      : previewStock < previewMin
        ? "low"
        : "ok";
  const scale = validPreview
    ? balanceScale(previewStock, previewMin)
    : { fill: 0, mark: null };
  const smallUnit = smallUnitOf(unit);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    // O saldo so e digitado ao criar. Ao editar ele nem vai para a API, e checar
    // aqui travava o salvamento de todo ingrediente com saldo negativo.
    const stock = ingredient
      ? 0
      : quantityFromInput(currentStock || "0", unit, false).base;
    const minimum = quantityFromInput(minimumStock || "0", unit, false).base;
    const cost = averageCost.trim() ? parsePriceInput(averageCost) : 0;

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
      wide
    >
      <form className="inventory-form inv2-form" onSubmit={submit} aria-busy={saving}>
        <fieldset className="inventory-form-fields" disabled={saving}>
          <div className="inv2-form-col">
            <label className="inv-field">
              <span>{t("inventory.dialogs.ingredient.name")}</span>
              <input
                className="inv-big-input"
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder={t("inventory.dialogs.ingredient.namePlaceholder")}
                autoFocus
              />
            </label>
            <div className="inv-field">
              <span>{t("inventory.dialogs.ingredient.unitTitle")}</span>
              {locked ? (
                <div className="inv-unit-locked">
                  <strong>{unitLabel[unit]}</strong>
                  <small>{t("inventory.dialogs.ingredient.unitLocked")}</small>
                </div>
              ) : (
                <div className="inv-unit-groups">
                  {unitGroups.map((group) => (
                    <div key={group.key}>
                      <small>
                        {t(`inventory.dialogs.ingredient.unitGroup.${group.key}`)}
                      </small>
                      <div
                        className="inv-unit-toggle"
                        role="group"
                        aria-label={t(
                          `inventory.dialogs.ingredient.unitGroup.${group.key}`,
                        )}
                      >
                        {group.units
                          .filter((value) => value in unitLabel)
                          .map((value) => (
                            <button
                              type="button"
                              key={value}
                              data-inventory-dirty
                              className={unit === value ? "is-active" : ""}
                              aria-pressed={unit === value}
                              onClick={() => setUnit(value)}
                            >
                              {unitLabel[value]}
                            </button>
                          ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="inv-field-row">
              {!ingredient && (
                <AffixField
                  qty
                  label={t("inventory.dialogs.ingredient.initialStock")}
                  value={currentStock}
                  suffix={unitLabel[unit]}
                  placeholder="0"
                  onChange={setCurrentStock}
                />
              )}
              <AffixField
                qty
                label={t("inventory.dialogs.ingredient.minStock")}
                value={minimumStock}
                suffix={unitLabel[unit]}
                placeholder="0"
                onChange={setMinimumStock}
              />
              <AffixField
                label={t("inventory.dialogs.ingredient.costOfUnit", {
                  unit: unitLabel[unit],
                })}
                value={averageCost}
                placeholder="0,00"
                onChange={setAverageCost}
              />
            </div>
            <CostHint unit={unit} costCents={previewCost} />
            <label className="inventory-check">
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
              <div role="alert" className="inventory-form-error">
                {error}
              </div>
            )}
          </div>
          <aside className="inv2-preview" aria-label={t("inventory.dialogs.ingredient.preview")}>
            <span className="inv2-kick">{t("inventory.dialogs.ingredient.preview")}</span>
            <div className={`inv2-tile is-${previewStatus}`}>
              <strong>{name.trim() || t("inventory.dialogs.ingredient.newTitle")}</strong>
              <b>{validPreview ? readable(previewStock, unit) : "—"}</b>
              <span className={`inventory-bar is-${previewStatus}`} aria-hidden="true">
                <i style={{ transform: `scaleX(${scale.fill})` }} />
                {scale.mark !== null && <b style={{ left: `${scale.mark * 100}%` }} />}
              </span>
              <small>
                {t("inventory.center.pulse.minimumShort", {
                  quantity: validPreview ? readable(previewMin, unit) : "—",
                })}
              </small>
            </div>
            <dl>
              <div>
                <dt>{t("inventory.dialogs.ingredient.previewStatus")}</dt>
                <dd>{t(`inventory.center.stockStatus.${previewStatus}`)}</dd>
              </div>
              {smallUnit && previewCost > 0 && (
                <div>
                  <dt>{formatQuantity(100, smallUnit)}</dt>
                  <dd>{formatCurrency(Math.round(previewCost / 10))}</dd>
                </div>
              )}
              <div>
                <dt>{t("inventory.center.detail.stockValue")}</dt>
                <dd>
                  {validPreview && previewStock >= 0 && previewCost >= 0
                    ? formatCurrency(lineTotalCents(previewStock, previewCost))
                    : t("inventory.center.detail.noValue")}
                </dd>
              </div>
            </dl>
          </aside>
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
  // Preco e inteiro em centavos: por grama, R$ 0,01 ja e o menor valor possivel.
  if ((unit === "G" || unit === "ML") && costCents > 0 && costCents < 5) {
    return (
      <p className="inv-hint is-warning">
        {t("inventory.dialogs.ingredient.centsWarning", {
          unit: unitLabel[unit === "G" ? "KG" : "L"],
        })}
      </p>
    );
  }
  return null;
}

export type StockActionMode = "in" | "out" | "adjust" | "waste";

/* Comeca pelo que aconteceu, nao pelo nome do lancamento contabil. */
export function RegisterDialog({
  onPick,
  onPurchase,
  onClose,
}: {
  onPick: (mode: StockActionMode) => void;
  onPurchase: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const options: Array<{
    mode: StockActionMode;
    key: string;
    icon: ReactNode;
  }> = [
    { mode: "in", key: "in", icon: <PackagePlus size={22} /> },
    { mode: "out", key: "out", icon: <ArrowUpFromLine size={22} /> },
    { mode: "waste", key: "waste", icon: <Trash2 size={22} /> },
    { mode: "adjust", key: "adjust", icon: <Scale size={22} /> },
  ];
  return (
    <DialogShell
      title={t("inventory.dialogs.register.title")}
      icon={<PackagePlus size={18} />}
      onClose={onClose}
      wide
    >
      <div className="inv2-register-options">
        {options.map((option) => (
          <button
            type="button"
            key={option.mode}
            className={`is-${option.key}`}
            onClick={() => onPick(option.mode)}
          >
            {option.icon}
            <strong>{t(`inventory.dialogs.register.${option.key}`)}</strong>
            <small>{t(`inventory.dialogs.register.${option.key}Hint`)}</small>
          </button>
        ))}
      </div>
      <div className="inv2-register-foot">
        <button type="button" onClick={onPurchase}>
          {t("inventory.dialogs.register.purchase")}
        </button>
      </div>
    </DialogShell>
  );
}

/* Em grade e paginado: com 263 ingredientes, uma lista suspensa nao se le. */
function IngredientPicker({
  ingredients,
  onPick,
}: {
  ingredients: Ingredient[];
  onPick: (id: string) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const term = search.trim().toLocaleLowerCase();
  const list = ingredients.filter(
    (item) =>
      item.isActive && (!term || item.name.toLocaleLowerCase().includes(term)),
  );
  const perPage = 12;
  const pages = Math.max(1, Math.ceil(list.length / perPage));
  const current = Math.min(page, pages);
  return (
    <div className="inv2-picker">
      <label className="inv-field">
        <span>{t("inventory.dialogs.stock.ingredient")}</span>
        <input
          autoFocus
          value={search}
          placeholder={t("inventory.center.searchPlaceholder")}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
      </label>
      <div className="inv2-picker-grid">
        {list.slice((current - 1) * perPage, current * perPage).map((item) => (
          <button type="button" key={item.id} onClick={() => onPick(item.id)}>
            <strong>{item.name}</strong>
            <small>{readable(item.currentStock, item.unit)}</small>
          </button>
        ))}
        {list.length === 0 && <p>{t("inventory.center.emptySearch")}</p>}
      </div>
      {pages > 1 && (
        <div className="inv2-pager">
          <button
            type="button"
            aria-label={t("inventory.workspace.previous")}
            disabled={current <= 1}
            onClick={() => setPage(current - 1)}
          >
            <ChevronLeft size={16} />
          </button>
          <span>{t("inventory.workspace.page", { page: current, pages })}</span>
          <button
            type="button"
            aria-label={t("inventory.workspace.next")}
            disabled={current >= pages}
            onClick={() => setPage(current + 1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      )}
    </div>
  );
}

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
    <DialogShell title={title} icon={icon} onClose={onClose} saving={saving} wide>
      <form className="inventory-form inv2-form" onSubmit={submit} aria-busy={saving}>
        <fieldset className="inventory-form-fields" disabled={saving}>
          {!selected ? (
            <IngredientPicker
              ingredients={ingredients}
              onPick={(id) => {
                setIngredientId(id);
                setSmall(false);
              }}
            />
          ) : (
            <>
              <div className="inv2-form-col">
                <div className="inventory-current-balance">
                  <button
                    type="button"
                    className="inv2-change"
                    data-inventory-dirty
                    aria-label={t("inventory.dialogs.stock.changeIngredient")}
                    onClick={() => setIngredientId("")}
                  >
                    {selected.name}
                  </button>
                  <span>
                    {t("inventory.dialogs.stock.currentBalance")}{" "}
                    <strong>{readable(selected.currentStock, selected.unit)}</strong>
                  </span>
                </div>
                <QuantityField
                  label={
                    mode === "adjust"
                      ? t("inventory.dialogs.stock.newBalance")
                      : t("inventory.dialogs.stock.quantity")
                  }
                  value={quantity}
                  unit={unit}
                  small={small}
                  placeholder={t("inventory.dialogs.stock.quantityPlaceholder", {
                    unit: unitLabel[
                      small && unit && smallUnitOf(unit)
                        ? (smallUnitOf(unit) as UnitOfMeasure)
                        : selected.unit
                    ],
                  })}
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
                {mode === "waste" && unit && (
                  <>
                    <div className="inv-waste-quick">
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
                        {(matching?.recipeItems ?? []).slice(0, 2).map((item) => {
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
                    <div className="inv-waste-types">
                      <span>{t("inventory.dialogs.stock.wasteType")}</span>
                      <div
                        role="group"
                        aria-label={t("inventory.dialogs.stock.wasteType")}
                      >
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
                  </>
                )}
              </div>
              <div className="inv2-form-col">
                {rows.length ? (
                  <CalcRows rows={rows} />
                ) : (
                  <p className="inv-hint">{t("inventory.dialogs.calc.empty")}</p>
                )}
                {mode !== "in" && mode !== "adjust" && remaining !== null && unit &&
                  (remaining < 0 ? (
                    <p className="inv-hint is-warning" role="status">
                      {t("inventory.dialogs.waste.aboveBalance")}
                    </p>
                  ) : remaining === 0 ? (
                    <p className="inv-hint is-warning" role="status">
                      {t("inventory.dialogs.waste.zeroes")}
                    </p>
                  ) : remaining < selected.minimumStock ? (
                    <p className="inv-hint is-warning" role="status">
                      {t("inventory.dialogs.waste.belowMinimum", {
                        quantity: readable(selected.minimumStock, unit),
                      })}
                    </p>
                  ) : null)}
                {mode === "waste" && insights && insights.count >= 2 && (
                  <p className="inv-hint">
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
                {mode === "waste" &&
                  (wasteNoteKeys[wasteReason] ?? []).length > 0 && (
                    <div className="inv-waste-notes">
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
                <label className="inv-field">
                  <span>
                    {mode === "waste"
                      ? t("inventory.dialogs.waste.noteLabel")
                      : t("inventory.dialogs.stock.reason")}
                  </span>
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
              </div>
            </>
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
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [lines, setLines] = useState<PurchaseLine[]>(() =>
    initialLine
      ? [
          {
            ingredientId: initialLine.ingredientId,
            quantity: String(initialLine.quantity),
            small: false,
            priceMode: "unit",
            price: inventoryMoneyInput(initialLine.unitCostCents),
          },
        ]
      : [],
  );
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
  const total = lines.reduce(
    (sum, line) => sum + (lineCalc(line).calc?.totalCents ?? 0),
    0,
  );
  const term = search.trim().toLocaleLowerCase();
  // Em janela baixa cabem menos itens e sugestoes: pagina em vez de rolar.
  const shortWindow = Boolean(
    window.matchMedia?.("(max-height: 820px)").matches,
  );
  const rank = { OUT: 0, LOW: 1, OK: 2 };
  // Quem esta faltando vem primeiro, com a quantidade e o ultimo preco prontos.
  const shelf = ingredients
    .filter(
      (item) =>
        item.isActive &&
        !lines.some((line) => line.ingredientId === item.id) &&
        (!term || item.name.toLocaleLowerCase().includes(term)),
    )
    .sort((left, right) => rank[left.stockStatus] - rank[right.stockStatus])
    .slice(0, shortWindow ? 3 : 6);
  const perPage = shortWindow ? 2 : 3;
  const pages = Math.max(1, Math.ceil(lines.length / perPage));
  const current = Math.min(page, pages);

  function updateLine(index: number, patch: Partial<PurchaseLine>) {
    setLines((previous) =>
      previous.map((line, lineIndex) =>
        lineIndex === index ? { ...line, ...patch } : line,
      ),
    );
  }

  function addIngredient(item: Ingredient) {
    const deficit = Math.max(item.minimumStock - item.currentStock, 0);
    setLines((previous) => {
      setPage(Math.ceil((previous.length + 1) / perPage));
      return [
        ...previous,
        {
          ingredientId: item.id,
          quantity: String(deficit > 0 ? roundQuantity(deficit) : 1).replace(
            ".",
            ",",
          ),
          small: false,
          priceMode: "unit",
          price: inventoryMoneyInput(item.averageCostCents),
        },
      ];
    });
    setSearch("");
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    const computed = lines.map(lineCalc);
    if (
      computed.length === 0 ||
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
      <form className="inventory-form inv2-form inv2-po" onSubmit={submit} aria-busy={saving}>
        <fieldset className="inventory-form-fields" disabled={saving}>
          <div className="inv2-form-col purchase-lines">
            {lines.length === 0 && (
              <div className="inv2-po-empty">
                <strong>{t("inventory.dialogs.purchase.emptyTitle")}</strong>
                <span>{t("inventory.dialogs.purchase.emptyHint")}</span>
              </div>
            )}
            {lines
              .map((line, index) => ({ line, index }))
              .slice((current - 1) * perPage, current * perPage)
              .map(({ line, index }) => {
                const { ingredient, quantity, calc } = lineCalc(line);
                if (!ingredient) return null;
                const smallUnit = smallUnitOf(ingredient.unit);
                return (
                  <div className="purchase-line" key={line.ingredientId}>
                    <div className="purchase-line-head">
                      <span>
                        <strong>{ingredient.name}</strong>
                        <small>
                          {t("inventory.dialogs.purchase.lineStock", {
                            balance: readable(
                              ingredient.currentStock,
                              ingredient.unit,
                            ),
                            minimum: readable(
                              ingredient.minimumStock,
                              ingredient.unit,
                            ),
                          })}
                        </small>
                      </span>
                      <b>{calc ? formatCurrency(calc.totalCents) : "—"}</b>
                      <button
                        type="button"
                        data-inventory-dirty
                        title={t("inventory.dialogs.purchase.removeItem")}
                        aria-label={t("inventory.dialogs.purchase.removeItem")}
                        onClick={() =>
                          setLines((previous) =>
                            previous.filter(
                              (_, lineIndex) => lineIndex !== index,
                            ),
                          )
                        }
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                    <div className="purchase-line-fields">
                      <div className="inv-field">
                        <span>{t("inventory.dialogs.purchase.quantityAria")}</span>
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
                          {smallUnit ? (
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
                          ) : (
                            <span className="inv-unit-fixed">
                              {unitLabel[ingredient.unit]}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="inv-field">
                        <span>{t("inventory.dialogs.purchase.youKnow")}</span>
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
                                    unit: unitLabel[ingredient.unit],
                                  })
                                : t("inventory.dialogs.calc.modeTotal")}
                            </button>
                          ))}
                        </div>
                      </div>
                      <label className="inv-field">
                        <span>
                          {line.priceMode === "unit"
                            ? t("inventory.dialogs.calc.priceOfUnit", {
                                unit: unitLabel[ingredient.unit],
                              })
                            : t("inventory.dialogs.calc.pricePaid")}
                        </span>
                        <input
                          value={line.price}
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder={t("inventory.dialogs.calc.pricePlaceholder")}
                          onChange={(event) =>
                            updateLine(index, { price: event.target.value })
                          }
                        />
                      </label>
                    </div>
                    <small className="purchase-line-calc">
                      {calc
                        ? t("inventory.dialogs.calc.lineSummary", {
                            quantity: formatQuantity(quantity, ingredient.unit),
                            price: formatCurrency(calc.unitCostCents),
                            total: formatCurrency(calc.totalCents),
                          })
                        : t("inventory.dialogs.purchase.lineHint")}
                    </small>
                  </div>
                );
              })}
            {pages > 1 && (
              <div className="inv2-pager">
                <button
                  type="button"
                  aria-label={t("inventory.workspace.previous")}
                  disabled={current <= 1}
                  onClick={() => setPage(current - 1)}
                >
                  <ChevronLeft size={16} />
                </button>
                <span>{t("inventory.workspace.page", { page: current, pages })}</span>
                <button
                  type="button"
                  aria-label={t("inventory.workspace.next")}
                  disabled={current >= pages}
                  onClick={() => setPage(current + 1)}
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            )}
          </div>
          <aside className="inv2-preview">
            <label className="inv-field">
              <span>{t("inventory.dialogs.purchase.supplier")}</span>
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
            <label className="inv-field">
              <span>{t("inventory.dialogs.purchase.addTitle")}</span>
              <input
                value={search}
                placeholder={t("inventory.center.searchPlaceholder")}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>
            <div className="inv2-shelf">
              {shelf.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  data-inventory-dirty
                  className={`is-${item.stockStatus.toLocaleLowerCase()}`}
                  onClick={() => addIngredient(item)}
                >
                  <i />
                  {item.name}
                </button>
              ))}
              {shelf.length === 0 && (
                <small>{t("inventory.center.emptySearch")}</small>
              )}
            </div>
            <label className="inv-field">
              <span>{t("inventory.dialogs.purchase.note")}</span>
              <input
                value={notes}
                placeholder={t("inventory.dialogs.purchase.notePlaceholder")}
                onChange={(event) => setNotes(event.target.value)}
              />
            </label>
            <div className="inv2-spacer" />
            <div className="purchase-total">
              <span>{t("inventory.dialogs.purchase.totalEstimate")}</span>
              <strong>{formatCurrency(total)}</strong>
            </div>
          </aside>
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
