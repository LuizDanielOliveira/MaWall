import { FolderPlus, Pencil, Tags } from 'lucide-react';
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
  const countFor = (categoryId: string | null) =>
    products.filter((product) => product.categoryId === categoryId).length;

  return (
    <aside className="menu-categories">
      <header>
        <div>
          <span>Categorias</span>
          <strong>Organização do cardápio</strong>
        </div>
        {canManage && (
          <button
            type="button"
            onClick={onCreate}
            title="Criar categoria"
            aria-label="Criar categoria"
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
          <span>Todas</span>
          <small>{products.length}</small>
        </button>
        <button
          type="button"
          className={selectedId === 'none' ? 'is-selected' : ''}
          onClick={() => onSelect('none')}
        >
          <span className="menu-category-dot" />
          <span>Sem categoria</span>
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
                {!category.isActive && <i>Inativa</i>}
              </span>
              <small>{countFor(category.id)}</small>
            </button>
            {canManage && (
              <button
                type="button"
                className="menu-category-edit"
                onClick={() => onEdit(category)}
                title={`Editar ${category.name}`}
                aria-label={`Editar ${category.name}`}
              >
                <Pencil size={14} />
              </button>
            )}
          </div>
        ))}
      </div>

      {categories.length === 0 && (
        <div className="menu-category-empty">
          <strong>Nenhuma categoria</strong>
          <span>Crie Pratos, Bebidas ou Serviços para organizar os produtos.</span>
        </div>
      )}
    </aside>
  );
}
