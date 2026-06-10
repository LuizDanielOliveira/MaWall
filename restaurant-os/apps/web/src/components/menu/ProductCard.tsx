import { Clock3, ImageOff, Pencil } from 'lucide-react';
import type { Product } from '../../lib/api';
import { ProductAvailabilityToggle } from './ProductAvailabilityToggle';
import { ProductStatusPill } from './ProductStatusPill';
import {
  formatMenuMoney,
  getProductMargin,
  productTypeLabel,
} from './menu.utils';

export function ProductCard({
  product,
  selected,
  canManage,
  availabilityBusy,
  onSelect,
  onEdit,
  onAvailabilityChange,
}: {
  product: Product;
  selected: boolean;
  canManage: boolean;
  availabilityBusy: boolean;
  onSelect: () => void;
  onEdit: () => void;
  onAvailabilityChange: (available: boolean) => void;
}) {
  const margin = getProductMargin(product);

  return (
    <article
      className={selected ? 'menu-product-card is-selected' : 'menu-product-card'}
      onClick={onSelect}
    >
      <div className="menu-product-image">
        {product.imageUrl ? (
          <img src={product.imageUrl} alt="" />
        ) : (
          <ImageOff size={17} />
        )}
      </div>

      <div className="menu-product-main">
        <div className="menu-product-title">
          <div>
            <strong>{product.name}</strong>
            <span>
              {product.category?.name ?? 'Sem categoria'}
              {' · '}
              {product.kitchenStation?.name ??
                (product.type === 'SERVICE' ? 'Sem produção' : 'Sem estação')}
            </span>
          </div>
          <small>{productTypeLabel[product.type]}</small>
        </div>

        <div className="menu-product-finance">
          <span>
            Venda <strong>{formatMenuMoney(product.priceCents)}</strong>
          </span>
          <span>Custo {formatMenuMoney(product.costCents)}</span>
          <span
            className={margin.valueCents < 0 ? 'is-negative' : 'is-positive'}
          >
            Margem{' '}
            {margin.percentage === null ? '—' : `${margin.percentage}%`}
          </span>
        </div>

        <div className="menu-product-meta">
          <span>
            <Clock3 size={13} />
            {product.preparationTimeMinutes === null
              ? 'Tempo não informado'
              : `${product.preparationTimeMinutes} min`}
          </span>
          <ProductStatusPill product={product} kind="status" />
          <ProductStatusPill product={product} kind="availability" />
        </div>
      </div>

      <div className="menu-product-quick-actions">
        {canManage && (
          <>
            <ProductAvailabilityToggle
              checked={product.isActive && product.isAvailable}
              disabled={!product.isActive}
              busy={availabilityBusy}
              onChange={onAvailabilityChange}
            />
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onEdit();
              }}
              title="Editar produto"
              aria-label={`Editar ${product.name}`}
            >
              <Pencil size={15} />
            </button>
          </>
        )}
      </div>
    </article>
  );
}
