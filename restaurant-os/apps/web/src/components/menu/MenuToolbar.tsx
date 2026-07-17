import {
  FolderPlus,
  PackagePlus,
  RefreshCcw,
  Search,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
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
  const { t } = useTranslation();

  return (
    <div className="menu-toolbar">
      <label className="menu-search">
        <Search size={16} />
        <input
          value={filters.search}
          onChange={(event) => onChange({ search: event.target.value })}
          placeholder={t('menu.toolbar.searchPlaceholder')}
        />
      </label>

      <select
        className="menu-category-filter"
        value={filters.categoryId}
        onChange={(event) => onChange({ categoryId: event.target.value })}
        aria-label={t('menu.toolbar.categoryAria')}
      >
        <option value="ALL">{t('menu.toolbar.allCategories')}</option>
        <option value="none">{t('menu.toolbar.noCategory')}</option>
        {categories.map((category) => (
          <option key={category.id} value={category.id}>
            {category.name}
          </option>
        ))}
      </select>

      <select
        value={filters.stationId}
        onChange={(event) => onChange({ stationId: event.target.value })}
        aria-label={t('menu.toolbar.stationAria')}
      >
        <option value="ALL">{t('menu.toolbar.allStations')}</option>
        <option value="none">{t('menu.toolbar.noStation')}</option>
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
        aria-label={t('menu.toolbar.statusAria')}
      >
        <option value="ALL">{t('menu.toolbar.statusAll')}</option>
        <option value="ACTIVE">{t('menu.toolbar.statusActive')}</option>
        <option value="INACTIVE">{t('menu.toolbar.statusInactive')}</option>
      </select>

      <select
        value={filters.availability}
        onChange={(event) =>
          onChange({
            availability: event.target.value as MenuFilters['availability'],
          })
        }
        aria-label={t('menu.toolbar.availabilityAria')}
      >
        <option value="ALL">{t('menu.toolbar.availabilityAll')}</option>
        <option value="AVAILABLE">{t('menu.toolbar.available')}</option>
        <option value="UNAVAILABLE">{t('menu.toolbar.unavailable')}</option>
      </select>

      <select
        value={filters.type}
        onChange={(event) =>
          onChange({ type: event.target.value as MenuFilters['type'] })
        }
        aria-label={t('menu.toolbar.typeAria')}
      >
        <option value="ALL">{t('menu.toolbar.typeAll')}</option>
        <option value="SIMPLE">{t('menu.productType.simple')}</option>
        <option value="COMBO">{t('menu.productType.combo')}</option>
        <option value="SERVICE">{t('menu.productType.service')}</option>
      </select>

      <div className="menu-toolbar-actions">
        <button
          type="button"
          className="menu-icon-button"
          onClick={onRefresh}
          disabled={refreshing}
          title={t('menu.toolbar.refresh')}
          aria-label={t('menu.toolbar.refresh')}
        >
          <RefreshCcw size={16} className={refreshing ? 'is-spinning' : ''} />
        </button>
        {canManage && (
          <>
            <button type="button" onClick={onNewCategory}>
              <FolderPlus size={16} />
              {t('menu.toolbar.newCategory')}
            </button>
            <button type="button" className="is-primary" onClick={onNewProduct}>
              <PackagePlus size={16} />
              {t('menu.toolbar.newProduct')}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
