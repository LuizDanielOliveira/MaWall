import {
  FolderPlus,
  PackagePlus,
  RefreshCcw,
  Search,
} from 'lucide-react';
import type { Category, KitchenStation } from '../../lib/api';
import type { MenuFilters } from './menu.types';

export function MenuToolbar({
  filters,
  categories,
  stations,
  refreshing,
  canManage,
  onChange,
  onRefresh,
  onNewProduct,
  onNewCategory,
}: {
  filters: MenuFilters;
  categories: Category[];
  stations: KitchenStation[];
  refreshing: boolean;
  canManage: boolean;
  onChange: (next: Partial<MenuFilters>) => void;
  onRefresh: () => void;
  onNewProduct: () => void;
  onNewCategory: () => void;
}) {
  return (
    <div className="menu-toolbar">
      <label className="menu-search">
        <Search size={16} />
        <input
          value={filters.search}
          onChange={(event) => onChange({ search: event.target.value })}
          placeholder="Buscar nome, SKU, categoria ou estação"
        />
      </label>

      <select
        className="menu-category-filter"
        value={filters.categoryId}
        onChange={(event) => onChange({ categoryId: event.target.value })}
        aria-label="Filtrar por categoria"
      >
        <option value="ALL">Todas as categorias</option>
        <option value="none">Sem categoria</option>
        {categories.map((category) => (
          <option key={category.id} value={category.id}>
            {category.name}
          </option>
        ))}
      </select>

      <select
        value={filters.stationId}
        onChange={(event) => onChange({ stationId: event.target.value })}
        aria-label="Filtrar por estação"
      >
        <option value="ALL">Todas as estações</option>
        <option value="none">Sem estação</option>
        {stations.map((station) => (
          <option key={station.id} value={station.id}>
            {station.name}
          </option>
        ))}
      </select>

      <select
        value={filters.status}
        onChange={(event) =>
          onChange({ status: event.target.value as MenuFilters['status'] })
        }
        aria-label="Filtrar por status"
      >
        <option value="ALL">Ativos e inativos</option>
        <option value="ACTIVE">Somente ativos</option>
        <option value="INACTIVE">Somente inativos</option>
      </select>

      <select
        value={filters.availability}
        onChange={(event) =>
          onChange({
            availability: event.target.value as MenuFilters['availability'],
          })
        }
        aria-label="Filtrar por disponibilidade"
      >
        <option value="ALL">Qualquer disponibilidade</option>
        <option value="AVAILABLE">Disponíveis</option>
        <option value="UNAVAILABLE">Indisponíveis</option>
      </select>

      <select
        value={filters.type}
        onChange={(event) =>
          onChange({ type: event.target.value as MenuFilters['type'] })
        }
        aria-label="Filtrar por tipo"
      >
        <option value="ALL">Todos os tipos</option>
        <option value="SIMPLE">Simples</option>
        <option value="COMBO">Combo</option>
        <option value="SERVICE">Serviço</option>
      </select>

      <div className="menu-toolbar-actions">
        <button
          type="button"
          className="menu-icon-button"
          onClick={onRefresh}
          disabled={refreshing}
          title="Atualizar cardápio"
          aria-label="Atualizar cardápio"
        >
          <RefreshCcw size={16} className={refreshing ? 'is-spinning' : ''} />
        </button>
        {canManage && (
          <>
            <button type="button" onClick={onNewCategory}>
              <FolderPlus size={16} />
              Nova categoria
            </button>
            <button type="button" className="is-primary" onClick={onNewProduct}>
              <PackagePlus size={16} />
              Novo produto
            </button>
          </>
        )}
      </div>
    </div>
  );
}
