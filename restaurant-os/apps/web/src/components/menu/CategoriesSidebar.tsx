import { FolderPlus, Pencil, Tags } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Category, Product } from '../../lib/api';

export function CategoriesSidebar({
  categories,
  products,
  selectedId,
  canManage,
  onSelect,
  onEdit,
  onCreate,
}: {
  categories: Category[];
  products: Product[];
  selectedId: string;
  canManage: boolean;
  onSelect: (categoryId: string) => void;
  onEdit: (category: Category) => void;
  onCreate: () => void;
}) {
  const { t } = useTranslation();
  const countFor = (categoryId: string | null) =>
    products.filter((product) => product.categoryId === categoryId).length;

  return (
    <aside className="menu-categories">
      <header>
        <div>
          <span>{t('menu.categories.kicker')}</span>
          <strong>{t('menu.categories.title')}</strong>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={onCreate}
            title={t('menu.categories.create')}
            aria-label={t('menu.categories.create')}
          >
            <FolderPlus size={16} />
          </button>
        )}
      </header>

      <div className="menu-category-list">
        <button
          type="button"
          className={selectedId === 'ALL' ? 'is-selected' : ''}
          onClick={() => onSelect('ALL')}
        >
          <Tags size={15} />
          <span>{t('menu.categories.all')}</span>
          <small>{products.length}</small>
        </button>
        <button
          type="button"
          className={selectedId === 'none' ? 'is-selected' : ''}
          onClick={() => onSelect('none')}
        >
          <span className="menu-category-dot" />
          <span>{t('menu.categories.none')}</span>
          <small>{countFor(null)}</small>
        </button>

        {categories.map((category) => (
          <div
            key={category.id}
            className={
              selectedId === category.id
                ? 'menu-category-row is-selected'
                : 'menu-category-row'
            }
          >
            <button type="button" onClick={() => onSelect(category.id)}>
              <span
                className={
                  category.isActive
                    ? 'menu-category-dot is-active'
                    : 'menu-category-dot'
                }
              />
              <span>
                {category.name}
                {!category.isActive && <i>{t('menu.categories.inactive')}</i>}
              </span>
              <small>{countFor(category.id)}</small>
            </button>
            {canManage && (
              <button
                type="button"
                className="menu-category-edit"
                onClick={() => onEdit(category)}
                title={t('menu.categories.edit', { name: category.name })}
                aria-label={t('menu.categories.edit', { name: category.name })}
              >
                <Pencil size={14} />
              </button>
            )}
          </div>
        ))}
      </div>

      {categories.length === 0 && (
        <div className="menu-category-empty">
          <strong>{t('menu.categories.emptyTitle')}</strong>
          <span>{t('menu.categories.emptyHint')}</span>
        </div>
      )}
    </aside>
  );
}
