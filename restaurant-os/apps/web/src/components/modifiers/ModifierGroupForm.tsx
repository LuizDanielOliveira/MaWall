import "./substrate.css";
import { Check, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { authenticationTransitionPending } from "../../lib/authorization-session";
import type { ModifierGroup, ModifierGroupInput } from "../../lib/api";
import { menuFormShellRef } from "../menu/menu-form-shell";

export function ModifierGroupForm({
  group,
  saving,
  onSave,
  onCancel,
}: {
  group: ModifierGroup | null;
  saving: boolean;
  onSave: (input: ModifierGroupInput) => Promise<boolean>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [minSelected, setMinSelected] = useState(0);
  const [maxSelected, setMaxSelected] = useState(1);
  const [isRequired, setIsRequired] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [sortOrder, setSortOrder] = useState(0);
  const [builderRole, setBuilderRole] = useState<
    "STANDARD" | "SIZE" | "HALVES"
  >("STANDARD");
  const [pricingMode, setPricingMode] = useState<
    "ADDITIVE" | "MAX_OF_SELECTED"
  >("ADDITIVE");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setName(group?.name ?? "");
    setDescription(group?.description ?? "");
    setMinSelected(group?.minSelected ?? 0);
    setMaxSelected(group?.maxSelected ?? 1);
    setIsRequired(group?.isRequired ?? false);
    setIsActive(group?.isActive ?? true);
    setSortOrder(group?.sortOrder ?? 0);
    setBuilderRole(group?.builderRole ?? "STANDARD");
    setPricingMode(group?.pricingMode ?? "ADDITIVE");
    setError(null);
  }, [group]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (authenticationTransitionPending()) return;
    const normalizedName = name.trim();
    const minimum = isRequired ? Math.max(1, minSelected) : minSelected;

    if (!normalizedName) {
      setError(t("modifiers.groupForm.errors.nameRequired"));
      return;
    }

    if (
      minimum < 0 ||
      maxSelected < minimum ||
      !Number.isInteger(minimum) ||
      !Number.isInteger(maxSelected) ||
      (pricingMode === "MAX_OF_SELECTED" && maxSelected < 2)
    ) {
      setError(t("modifiers.groupForm.errors.rangeInvalid"));
      return;
    }

    const saved = await onSave({
      name: normalizedName,
      description: description.trim() || null,
      minSelected: minimum,
      maxSelected,
      isRequired,
      isActive,
      sortOrder,
      pricingMode,
      builderRole,
    });

    if (saved) onCancel();
  }

  return (
    <form
      className="modifier-form-panel"
      ref={menuFormShellRef}
      onSubmit={(event) => void submit(event)}
    >
      <header>
        <div>
          <span>{t("modifiers.groupForm.kicker")}</span>
          <h3>
            {group
              ? t("modifiers.groupForm.editTitle")
              : t("modifiers.groupForm.newTitle")}
          </h3>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label={t("modifiers.common.closeForm")}
        >
          <X size={17} />
        </button>
      </header>

      <label className="is-wide">
        {t("modifiers.groupForm.name")}
        <input value={name} onChange={(event) => setName(event.target.value)} />
      </label>

      <label className="is-wide">
        {t("modifiers.groupForm.description")}
        <textarea
          rows={3}
          value={description}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>

      <div className="modifier-form-grid">
        <label className="is-wide">
          {t("menu.storefrontFields.builderRole")}
          <select
            value={builderRole}
            disabled={saving}
            onChange={(event) => {
              const role = event.target.value as typeof builderRole;
              setBuilderRole(role);
              if (role !== "STANDARD") {
                setIsRequired(true);
                setMinSelected(1);
                setMaxSelected(role === "SIZE" ? 1 : 2);
                setPricingMode(
                  role === "SIZE" ? "ADDITIVE" : "MAX_OF_SELECTED",
                );
              }
            }}
          >
            <option value="STANDARD">
              {t("menu.storefrontFields.roleStandard")}
            </option>
            <option value="SIZE">{t("menu.storefrontFields.roleSize")}</option>
            <option value="HALVES">
              {t("menu.storefrontFields.roleHalves")}
            </option>
          </select>
          <small>{t("menu.storefrontFields.roleHint")}</small>
        </label>
        <label className="is-wide">
          {t("menu.storefrontFields.pricingMode")}
          <select
            value={pricingMode}
            disabled={saving || builderRole !== "STANDARD"}
            onChange={(event) =>
              setPricingMode(
                event.target.value as "ADDITIVE" | "MAX_OF_SELECTED",
              )
            }
          >
            <option value="ADDITIVE">
              {t("menu.storefrontFields.additive")}
            </option>
            <option value="MAX_OF_SELECTED">
              {t("menu.storefrontFields.maxOfSelected")}
            </option>
          </select>
          <small>{t("menu.storefrontFields.pricingHint")}</small>
        </label>
        <label>
          {t("modifiers.groupForm.min")}
          <input
            type="number"
            min={0}
            value={minSelected}
            disabled={saving || builderRole !== "STANDARD"}
            onChange={(event) => setMinSelected(Number(event.target.value))}
          />
        </label>
        <label>
          {t("modifiers.groupForm.max")}
          <input
            type="number"
            min={1}
            value={maxSelected}
            disabled={saving || builderRole !== "STANDARD"}
            onChange={(event) => setMaxSelected(Number(event.target.value))}
          />
        </label>
        <label>
          {t("modifiers.groupForm.order")}
          <input
            type="number"
            min={0}
            value={sortOrder}
            onChange={(event) => setSortOrder(Number(event.target.value))}
          />
        </label>
      </div>

      <div className="modifier-form-switches">
        <label>
          <input
            type="checkbox"
            checked={isRequired}
            disabled={saving || builderRole !== "STANDARD"}
            onChange={(event) => {
              setIsRequired(event.target.checked);
              if (event.target.checked && minSelected < 1) setMinSelected(1);
            }}
          />
          <span>
            <strong>{t("modifiers.groupForm.requiredLabel")}</strong>
            <small>{t("modifiers.groupForm.requiredHint")}</small>
          </span>
        </label>
        <label>
          <input
            type="checkbox"
            checked={isActive}
            onChange={(event) => setIsActive(event.target.checked)}
          />
          <span>
            <strong>{t("modifiers.groupForm.activeLabel")}</strong>
            <small>{t("modifiers.groupForm.activeHint")}</small>
          </span>
        </label>
      </div>

      {error && <div className="modifier-form-error">{error}</div>}

      <footer>
        <button type="button" onClick={onCancel}>
          {t("modifiers.common.cancel")}
        </button>
        <button type="submit" className="is-primary" disabled={saving}>
          <Check size={16} />
          {saving
            ? t("modifiers.common.saving")
            : t("modifiers.groupForm.save")}
        </button>
      </footer>
    </form>
  );
}
