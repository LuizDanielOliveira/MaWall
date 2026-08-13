import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Modifier, ModifierInput } from "../../lib/api";
import { moneyInputValue, parseMenuMoney } from "../menu/menu.utils";

export function ModifierForm({
  modifier,
  saving,
  onSave,
  onCancel,
  formId,
  chromeless = false,
}: {
  modifier: Modifier | null;
  saving: boolean;
  onSave: (input: ModifierInput) => Promise<boolean>;
  onCancel: () => void;
  formId?: string;
  chromeless?: boolean;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [price, setPrice] = useState(() => moneyInputValue(0));
  const [sortOrder, setSortOrder] = useState(0);
  const [isActive, setIsActive] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(modifier?.name ?? "");
    setDescription(modifier?.description ?? "");
    setPrice(moneyInputValue(modifier?.priceCents ?? 0));
    setSortOrder(modifier?.sortOrder ?? 0);
    setIsActive(modifier?.isActive ?? true);
    setError(null);
  }, [modifier]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const priceResult = parseMenuMoney(price);

    if (!name.trim()) {
      setError(t("modifiers.optionForm.errors.nameRequired"));
      return;
    }

    if (!priceResult.ok) {
      setError(t("modifiers.optionForm.errors.priceInvalid"));
      return;
    }

    const saved = await onSave({
      name: name.trim(),
      description: description.trim() || null,
      priceCents: priceResult.cents,
      sortOrder,
      isActive,
    });

    if (saved) onCancel();
  }

  return (
    <form
      id={formId}
      className="modifier-option-form"
      onSubmit={(event) => void submit(event)}
    >
      {!chromeless && (
        <header>
          <strong>
            {modifier
              ? t("modifiers.optionForm.editTitle")
              : t("modifiers.optionForm.newTitle")}
          </strong>
          <button
            type="button"
            onClick={onCancel}
            aria-label={t("modifiers.common.closeForm")}
          >
            <X size={15} />
          </button>
        </header>
      )}

      <div className="modifier-option-form-grid">
        <label>
          {t("modifiers.optionForm.name")}
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
        <label>
          {t("modifiers.optionForm.price")}
          <input
            inputMode="decimal"
            value={price}
            aria-invalid={!parseMenuMoney(price).ok}
            onChange={(event) => setPrice(event.target.value)}
          />
        </label>
        <label>
          {t("modifiers.optionForm.order")}
          <input
            type="number"
            min={0}
            value={sortOrder}
            onChange={(event) => setSortOrder(Number(event.target.value))}
          />
        </label>
      </div>

      <label>
        {t("modifiers.optionForm.description")}
        <input
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>

      <label className="modifier-inline-switch">
        <input
          type="checkbox"
          checked={isActive}
          onChange={(event) => setIsActive(event.target.checked)}
        />
        {t("modifiers.optionForm.activeLabel")}
      </label>

      {error && <div className="modifier-form-error">{error}</div>}

      {!chromeless && (
        <footer>
          <button type="button" onClick={onCancel}>
            {t("modifiers.common.cancel")}
          </button>
          <button type="submit" className="is-primary" disabled={saving}>
            <Check size={15} />
            {saving
              ? t("modifiers.common.saving")
              : t("modifiers.optionForm.save")}
          </button>
        </footer>
      )}
    </form>
  );
}
