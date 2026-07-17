import { PackageSearch } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Product } from '../../lib/api';
import { Skeleton } from '../../ui/components';
import { ProductCard } from './ProductCard';

export function ProductsList({
  products,
  selectedId,
  loading,
  filtered,
  canManage,
  availabilityBusyId,
  onSelect,
  onEdit,
  onAvailabilityChange,
}: {
  products: Product[];
  selectedId: string | null;
  loading: boolean;
  filtered: boolean;
  canManage: boolean;
  availabilityBusyId: string | null;
  onSelect: (product: Product) => void;
  onEdit: (product: Product) => void;
  onAvailabilityChange: (product: Product, available: boolean) => void;
}) {
  const { t } = useTranslation();

  if (loading) {
    return (
      <div className="menu-products-list" role="status">
        <span className="ros-sr-only">{t('menu.list.loading')}</span>
        {[0, 1, 2, 3, 4].map((index) => (
          <Skeleton key={index} height={92} radius={12} />
        ))}
      </div>
    );
  }

  if (products.length === 0) {
    return (
      <div className="menu-products-state">
        <PackageSearch size={25} />
        <strong>
          {filtered
            ? t('menu.list.emptyFilteredTitle')
            : t('menu.list.emptyTitle')}
        </strong>
        <span>
          {filtered
            ? t('menu.list.emptyFilteredHint')
            : t('menu.list.emptyHint')}
        </span>
      </div>
    );
  }

  return (
    <div className="menu-products-list">
      {products.map((product) => (
        <ProductCard
          key={product.id}
          product={product}
          selected={selectedId === product.id}
          canManage={canManage}
          availabilityBusy={availabilityBusyId === product.id}
          onSelect={() => onSelect(product)}
          onEdit={() => onEdit(product)}
          onAvailabilityChange={(available) =>
            onAvailabilityChange(product, available)
          }
        />
      ))}
    </div>
  );
}
