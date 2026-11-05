import "./substrate.css";
import { Save, X } from "lucide-react";
import { useEffect, useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";
import { authenticationTransitionPending } from "../../lib/authorization-session";
import type { Category } from "../../lib/api";
import { MAIN_STORE_ID, realBrandId, useBrandLens } from "../../lib/brand-lens";
import type { CategoryInput } from "./catalog-form-request";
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
  activeBrandId = null,
  canChooseStores = true,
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
  /** Categoria nova nasce na marca ativa; sem marca ativa, em todas as lojas. */
  activeBrandId?: string | null;
  /** `branch.manage`: sem ela os chips ficam travados e as lojas nem vao no pedido. */
  canChooseStores?: boolean;
  saving: boolean;
  /** `{ error }` e a recusa do servidor, mostrada no proprio formulario. */
  onSave: (input: CategoryInput) => Promise<boolean | { error: string }>;
  onCancel: () => void;
  responsiveDialog?: boolean;
  draft?: CategoryDraftFields;
  onDraftChange?: (fields: CategoryDraftFields) => void;
  saveBlockedReason?: string;
}) {
  const { t } = useTranslation();
  const lens = useBrandLens();
  const navigate = useMenuNavigation();
  const close = () => navigate(onCancel);
  const dialog = useMenuPanelDialog(close, responsiveDialog, true, menuFormShellRef);
  const lensBrand = realBrandId(activeBrandId);
  const { fields, setter, dirty } = useMenuDraftFields<CategoryDraftFields>(category, () => ({
    name: category?.name ?? "",
    sortOrder: String(category?.sortOrder ?? 0),
    isActive: category?.isActive ?? true,
    publicNote: category?.publicNote ?? "",
    isFeatured: category?.isFeatured ?? false,
    ...storeDefaults(),
  }), draft, onDraftChange);
  function storeDefaults(): Pick<CategoryDraftFields, "brandIds" | "mainStoreHidden"> {
    if (category) {
      return {
        brandIds: (category.brands ?? []).map((link) => link.brandId),
        mainStoreHidden: category.mainStoreHidden === true,
      };
    }
    // Quem nao escolhe loja ve o que o servidor vai fazer: so a principal.
    if (!canChooseStores) return { brandIds: [], mainStoreHidden: false };
    // Dentro de uma marca tudo e dela; em "Todas as marcas" nasce em todas as lojas.
    if (activeBrandId) {
      return { brandIds: lensBrand ? [lensBrand] : [], mainStoreHidden: lensBrand !== null };
    }
    return { brandIds: brands.map((brand) => brand.id), mainStoreHidden: false };
  }
  useMenuEditorGuard(dirty, saving);
  const { name, sortOrder, isActive, publicNote, isFeatured } = fields;
  const brandIds = fields.brandIds ?? [];
  const mainStoreHidden = fields.mainStoreHidden ?? false;
  const setBrandIds = setter("brandIds");
  const setMainStoreHidden = setter("mainStoreHidden");
  const setName = setter("name");
  const setSortOrder = setter("sortOrder");
  const setIsActive = setter("isActive");
  const setPublicNote = setter("publicNote");
  const setIsFeatured = setter("isFeatured");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { setError(null); }, [category]);

  // A loja principal e o primeiro chip: ela nao tem linha em Brand, so o nome da filial.
  const mainStoreName =
    lens.brands.find((brand) => brand.id === MAIN_STORE_ID)?.name ??
    t("menu.categoryForm.mainStore");
  const stores = [{ id: MAIN_STORE_ID, name: mainStoreName }, ...brands];
  const storesOn = brandIds.length + (mainStoreHidden ? 0 : 1);
  function toggleStore(id: string, on: boolean) {
    // A ultima loja ligada nao desliga: para sumir de todas, desativa-se a categoria.
    if (on && storesOn <= 1) return;
    if (id === MAIN_STORE_ID) setMainStoreHidden(on);
    else setBrandIds(on ? brandIds.filter((brandId) => brandId !== id) : [...brandIds, id]);
  }
  const storesHint = !canChooseStores
    ? t("menu.categoryForm.storesLocked")
    : storesOn <= 1
      ? t("menu.categoryForm.lastStore")
      : null;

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
      // Mudar de loja e so de quem gere a filial: os outros nem mandam o campo.
      ...(brands.length > 0 && canChooseStores ? { brandIds, mainStoreHidden } : {}),
    });

    if (saved !== true) {
      setError(
        typeof saved === "object"
          ? saved.error
          : t("menu.categoryForm.errors.saveFailed"),
      );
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
          <fieldset className="menu-category-brands">
            <legend>{t("menu.categoryForm.brand")}</legend>
            <div>
              {stores.map((store) => {
                const on =
                  store.id === MAIN_STORE_ID
                    ? !mainStoreHidden
                    : brandIds.includes(store.id);
                return (
                  <button
                    key={store.id}
                    type="button"
                    className={on ? "is-on" : ""}
                    aria-pressed={on}
                    aria-disabled={on && storesOn <= 1 ? true : undefined}
                    disabled={!canChooseStores}
                    onClick={() => toggleStore(store.id, on)}
                  >
                    {store.name}
                  </button>
                );
              })}
            </div>
            {storesHint ? <small>{storesHint}</small> : null}
          </fieldset>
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
