import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { authenticationTransitionPending } from "../../lib/authorization-session";
import type { Modifier, ModifierInput } from "../../lib/api";
import { moneyInputValue, parseMenuMoney } from "../menu/menu.utils";
import { ProductMediaUpload } from "../menu/ProductMediaUpload";

type ModifierFormError = "MEDIA_WAIT" | "NAME_REQUIRED" | "PRICE_INVALID";
const errorMessageKeys: Record<ModifierFormError, string> = {
  MEDIA_WAIT: "menu.productForm.upload.wait",
  NAME_REQUIRED: "modifiers.optionForm.errors.nameRequired",
  PRICE_INVALID: "modifiers.optionForm.errors.priceInvalid",
};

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
  const [imageUrl, setImageUrl] = useState("");
  const [mediaBusy, setMediaBusy] = useState(false);
  const [error, setError] = useState<ModifierFormError | null>(null);

  useEffect(() => {
    if (!mediaBusy) {
      setError((current) => (current === "MEDIA_WAIT" ? null : current));
    }
  }, [mediaBusy]);

  useEffect(() => {
    setName(modifier?.name ?? "");
    setDescription(modifier?.description ?? "");
    setPrice(moneyInputValue(modifier?.priceCents ?? 0));
    setSortOrder(modifier?.sortOrder ?? 0);
    setIsActive(modifier?.isActive ?? true);
    setImageUrl(modifier?.imageUrl ?? "");
    setMediaBusy(false);
    setError(null);
  }, [modifier]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (authenticationTransitionPending()) return;
    if (mediaBusy) {
      setError("MEDIA_WAIT");
      return;
    }
    const priceResult = parseMenuMoney(price);

    if (!name.trim()) {
      setError("NAME_REQUIRED");
      return;
    }

    if (!priceResult.ok) {
      setError("PRICE_INVALID");
      return;
    }

    const saved = await onSave({
      name: name.trim(),
      description: description.trim() || null,
      priceCents: priceResult.cents,
      sortOrder,
      isActive,
      imageUrl: imageUrl.trim() || null,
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
          {t("menu.storefrontFields.modifierImage")}
          <input
            type="url"
            value={imageUrl}
            maxLength={500}
            disabled={saving || mediaBusy}
            onChange={(event) => setImageUrl(event.target.value)}
          />
          <small>{t("menu.storefrontFields.imageHint")}</small>
        </label>
        <ProductMediaUpload
          kind="PRODUCT_PHOTO"
          disabled={saving}
          scope={modifier}
          onUploaded={setImageUrl}
          onBusyChange={setMediaBusy}
        />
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

      {error && (
        <div className="modifier-form-error">{t(errorMessageKeys[error])}</div>
      )}

      {!chromeless && (
        <footer>
          <button type="button" onClick={onCancel}>
            {t("modifiers.common.cancel")}
          </button>
          <button
            type="submit"
            className="is-primary"
            disabled={saving || mediaBusy}
          >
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
