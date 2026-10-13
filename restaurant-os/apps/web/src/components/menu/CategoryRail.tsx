import { useTranslation } from "react-i18next";
import { useId } from "react";
import { ChevronLeft, ChevronRight, Pencil, Plus } from "lucide-react";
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

  const countFor = (categoryId: string) =>
    products.filter((product) => product.categoryId === categoryId).length;
  const uncategorized = products.filter((product) => !product.categoryId).length;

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

      <ul id={listId} className="mw-rail__list">
        <li>
          <button
            type="button"
            className={selectedId === "ALL" ? "is-active" : ""}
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

        {categories.map((category) => (
          <li key={category.id}>
            <button
              type="button"
              className={selectedId === category.id ? "is-active" : ""}
              onClick={() => onSelect(category.id)}
            >
              <span>
                {category.name}
                {!category.isActive && (
                  <i className="mw-rail__off">
                    {t("menu.workspace.categories.inactive")}
                  </i>
                )}
              </span>
              <em>{countFor(category.id)}</em>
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
