import { useTranslation } from "react-i18next";
import { useId, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Pencil, Plus, Search } from "lucide-react";
import type { Category, Product } from "../../lib/api";

/**
 * Coluna de categorias.
 *
 * Duas decisões que a versão anterior não tomava:
 *
 * 1. "Sem categoria" é uma entrada de primeira classe, em âmbar, e não um
 *    resultado escondido de filtro. Ela é a porta para a pendência de
 *    organização mais comum do catálogo — e âmbar porque o item CONTINUA
 *    vendendo: pintá-la de vermelho mandaria consertar o que não está quebrado,
 *    e de verde diria que está tudo certo quando não está.
 *
 * 2. A contagem é do catálogo inteiro, não do resultado filtrado. Uma coluna de
 *    navegação que muda de número conforme a busca deixa de servir para navegar.
 */
export function CategoryRail({
  markBrandless = false,
  ownStoreOf,
  categories,
  products,
  selectedId,
  collapsed,
  canManage,
  onSelect,
  onEdit,
  onCreate,
  onToggleCollapsed,
}: {
  /** Com marcas, categoria sem nenhuma nao aparece em loja de marca: a tela avisa. */
  markBrandless?: boolean;
  /** Em "Todas as marcas", a copia de uma marca separada tem o mesmo nome da original: diz de quem e. */
  ownStoreOf?: (category: Category) => string | null;
  categories: Category[];
  products: Product[];
  selectedId: string;
  collapsed: boolean;
  canManage: boolean;
  onSelect: (categoryId: string) => void;
  onEdit: (category: Category) => void;
  onCreate: () => void;
  onToggleCollapsed: () => void;
}) {
  const { t } = useTranslation();
  const listId = useId();

  const [search, setSearch] = useState("");
  const counts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const product of products) { const id = product.categoryId || "none"; counts.set(id, (counts.get(id) ?? 0) + 1); }
    return counts;
  }, [products]);
  const uncategorized = counts.get("none") ?? 0;
  const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase();
  const shown = categories.filter(category => normalize(category.name).includes(normalize(search.trim())));

  return (
    <nav
      className={`mw-rail ${collapsed ? "is-collapsed" : ""}`}
      aria-label={t("menu.workspace.categories.aria")}
    >
      <div className="mw-rail__head">
        <span className="mw-rail__title">{t("menu.workspace.categories.aria")}</span>
        <button
          type="button"
          className="mw-icon-btn"
          onClick={onToggleCollapsed}
          aria-label={
            collapsed
              ? t("menu.workspace.categories.expand")
              : t("menu.workspace.categories.collapse")
          }
          aria-expanded={!collapsed}
          aria-controls={listId}
        >
          {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
        </button>
      </div>

      {!collapsed && <label className="mw-search mw-rail__search"><Search size={14} aria-hidden="true" /><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder={t("menu.editor.searchCategories")} aria-label={t("menu.editor.searchCategories")} /></label>}

      <ul id={listId} className="mw-rail__list" hidden={collapsed}>
        <li>
          <button
            type="button"
            className={selectedId === "ALL" ? "is-active" : ""}
            aria-current={selectedId === "ALL" ? "true" : undefined}
            onClick={() => onSelect("ALL")}
          >
            <span>{t("menu.workspace.categories.all")}</span>
            <em>{products.length}</em>
          </button>
        </li>

        {uncategorized > 0 && (
          <li>
            <button
              type="button"
              className={`mw-rail__loose ${selectedId === "none" ? "is-active" : ""}`}
              onClick={() => onSelect("none")}
            >
              <span>{t("menu.workspace.categories.none")}</span>
              <em>{uncategorized}</em>
            </button>
          </li>
        )}

        {shown.map((category) => (
          <li key={category.id}>
            <button
              type="button"
              className={selectedId === category.id ? "is-active" : ""}
              aria-current={selectedId === category.id ? "true" : undefined}
              onClick={() => onSelect(category.id)}
            >
              <span>
                {category.name}
                {markBrandless && !category.brands?.length ? (
                  <small className="mw-category-nobrand">
                    {t("menu.categoryForm.brandNoneShort")}
                  </small>
                ) : null}
                {ownStoreOf?.(category) ? (
                  <small className="mw-category-ownstore">
                    {ownStoreOf(category)}
                  </small>
                ) : null}
                {!category.isActive && (
                  <i className="mw-rail__off">
                    {t("menu.workspace.categories.inactive")}
                  </i>
                )}
              </span>
              <em>{counts.get(category.id) ?? 0}</em>
            </button>
            {canManage && !collapsed && (
              <button
                type="button"
                className="mw-rail__edit mw-icon-btn"
                onClick={(event) => {
                  event.currentTarget.focus({ preventScroll: true });
                  onEdit(category);
                }}
                aria-label={`${t("menu.workspace.categories.rename")}: ${category.name}`}
              >
                <Pencil size={13} />
              </button>
            )}
          </li>
        ))}
        {shown.length === 0 && search.trim() && <li className="mw-rail__empty" role="status">{t("menu.editor.noCategories")}</li>}
      </ul>

      {canManage && (
        <button
          type="button"
          className="mw-rail__new"
          aria-label={t("menu.workspace.create.category")}
          onClick={(event) => {
            // Safari does not always focus buttons activated by touch/pointer.
            event.currentTarget.focus({ preventScroll: true });
            onCreate();
          }}
        >
          <Plus size={15} />
          {!collapsed && t("menu.workspace.create.category")}
        </button>
      )}
    </nav>
  );
}
