import "./substrate.css";
import { Save, X } from "lucide-react";
import { useEffect, useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { authenticationTransitionPending } from "../../lib/authorization-session";
import type { Category } from "../../lib/api";
import { useMenuDraftFields, type CategoryDraftFields } from "./menu-draft-fields";
import { menuFormShellRef } from "./menu-form-shell";
import { useMenuPanelDialog } from "./use-menu-panel-dialog";

import { MenuNavigationGuard } from "./MenuNavigationGuard";
import { useMenuEditorGuard, useMenuNavigation } from "./menu-navigation";

export function CategoryForm(props: ComponentProps<typeof CategoryFormEditor>) {
  return <MenuNavigationGuard><CategoryFormEditor {...props} /></MenuNavigationGuard>;
}

function CategoryFormEditor({
  category,
  brands = [],
  saving,
  onSave,
  onCancel,
  responsiveDialog = false,
  draft,
  onDraftChange,
  saveBlockedReason,
}: {
  category: Category | null;
  /** As marcas da filial; sem nenhuma, o campo nem aparece. */
  brands?: Array<{ id: string; name: string }>;
  saving: boolean;
  onSave: (input: {
    name: string;
    sortOrder: number;
    isActive: boolean;
    publicNote: string | null;
    isFeatured: boolean;
    brandId?: string | null;
  }) => Promise<boolean>;
  onCancel: () => void;
  responsiveDialog?: boolean;
  draft?: CategoryDraftFields;
  onDraftChange?: (fields: CategoryDraftFields) => void;
  saveBlockedReason?: string;
}) {
  const { t } = useTranslation();
  const navigate = useMenuNavigation();
  const close = () => navigate(onCancel);
  const dialog = useMenuPanelDialog(close, responsiveDialog, true, menuFormShellRef);
  const { fields, setter, dirty } = useMenuDraftFields<CategoryDraftFields>(category, () => ({
    name: category?.name ?? "",
    sortOrder: String(category?.sortOrder ?? 0),
    isActive: category?.isActive ?? true,
    publicNote: category?.publicNote ?? "",
    isFeatured: category?.isFeatured ?? false,
    brandId: category?.brandId ?? "",
  }), draft, onDraftChange);
  useMenuEditorGuard(dirty, saving);
  const { name, sortOrder, isActive, publicNote, isFeatured, brandId } = fields;
  const setBrandId = setter("brandId");
  const setName = setter("name");
  const setSortOrder = setter("sortOrder");
  const setIsActive = setter("isActive");
  const setPublicNote = setter("publicNote");
  const setIsFeatured = setter("isFeatured");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setError(null); }, [category]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving || authenticationTransitionPending() || saveBlockedReason) return;
    setError(null);
    const order = Number(sortOrder);

    if (name.trim().length < 2) {
      setError(t("menu.categoryForm.errors.nameRequired"));
      return;
    }

    if (!Number.isInteger(order) || order < 0) {
      setError(t("menu.categoryForm.errors.sortInvalid"));
      return;
    }

    const saved = await onSave({
      name: name.trim(),
      sortOrder: order,
      isActive,
      publicNote: publicNote.trim() || null,
      isFeatured,
      ...(brands.length > 0 ? { brandId: brandId || null } : {}),
    });

    if (!saved) {
      setError(t("menu.categoryForm.errors.saveFailed"));
    }
  }

  return (
    <aside
      className="menu-form-panel menu-category-form-panel"
      {...dialog}
      aria-label={t("menu.categoryForm.fallbackTitle")}
    >
      <header>
        <div>
          <span>
            {category
              ? t("menu.categoryForm.editTitle")
              : t("menu.categoryForm.newTitle")}
          </span>
          <h3>{category?.name ?? t("menu.categoryForm.fallbackTitle")}</h3>
        </div>
        <button
          type="button"
          onClick={close}
          disabled={saving}
          aria-label={t("menu.common.closeForm")}
        >
          <X size={17} />
        </button>
      </header>

      <form onSubmit={submit} className="menu-category-form">
        <fieldset className="mw-category-fields" disabled={saving}>
        <label>
          {t("menu.categoryForm.name")}
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t("menu.categoryForm.namePlaceholder")}
            autoFocus
          />
        </label>

        {brands.length > 0 ? (
          <label>
            {t("menu.categoryForm.brand")}
            <select
              value={brandId ?? ""}
              onChange={(event) => setBrandId(event.target.value)}
            >
              <option value="">{t("menu.categoryForm.brandNone")}</option>
              {brands.map((brand) => (
                <option key={brand.id} value={brand.id}>
                  {brand.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <label>
          {t("menu.categoryForm.sortOrder")}
          <input
            value={sortOrder}
            onChange={(event) => setSortOrder(event.target.value)}
            type="number"
            min="0"
            step="1"
          />
        </label>

        <label className="menu-category-active">
          <input
            type="checkbox"
            name="isActive"
            checked={isActive}
            onChange={(event) => setIsActive(event.target.checked)}
          />
          <span>
            <strong>{t("menu.categoryForm.activeLabel")}</strong>
            <small>{t("menu.categoryForm.activeHint")}</small>
          </span>
        </label>

        <label>
          {t("menu.storefrontFields.publicNote")}
          <textarea
            rows={3}
            maxLength={160}
            value={publicNote}
            disabled={saving}
            onChange={(event) => setPublicNote(event.target.value)}
          />
        </label>
        <label className="menu-category-active">
          <input
            type="checkbox"
            name="isFeatured"
            checked={isFeatured}
            disabled={saving}
            onChange={(event) => setIsFeatured(event.target.checked)}
          />
          <span>
            <strong>{t("menu.storefrontFields.isFeatured")}</strong>
            <small>{t("menu.storefrontFields.featuredHint")}</small>
          </span>
        </label>
        {!isActive && (
          <div className="menu-form-warning">
            {t("menu.categoryForm.inactiveWarning")}
          </div>
        )}

        </fieldset>
        {error && <div role="alert" className="menu-form-error">{error}</div>}
        {saveBlockedReason && <p role="status" className="menu-form-warning">{saveBlockedReason}</p>}

        <footer>
          <button type="button" onClick={close}>
            {t("menu.common.cancel")}
          </button>
          <button type="submit" className="is-primary" disabled={saving || Boolean(saveBlockedReason)}>
            <Save size={16} />
            {saving ? t("menu.common.saving") : t("menu.categoryForm.save")}
          </button>
        </footer>
      </form>
    </aside>
  );
}
