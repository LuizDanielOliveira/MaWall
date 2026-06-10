import { PackageSearch } from 'lucide-react';
import type { Product } from '../../lib/api';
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
  if (loading) {
    return <div className="menu-products-state">Carregando produtos...</div>;
  }

  if (products.length === 0) {
    return (
      <div className="menu-products-state">
        <PackageSearch size={25} />
        <strong>
          {filtered ? 'Nenhum produto encontrado' : 'Nenhum produto cadastrado'}
        </strong>
        <span>
          {filtered
            ? 'Revise os filtros para ampliar a busca.'
            : 'Crie o primeiro produto para começar a vender no salão.'}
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
