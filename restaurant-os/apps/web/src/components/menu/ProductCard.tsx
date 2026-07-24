import { Clock3, ImageOff, Pencil } from 'lucide-react';
import type { Product } from '../../lib/api';
import { ProductAvailabilityToggle } from './ProductAvailabilityToggle';
import { ProductStatusPill } from './ProductStatusPill';
import {
  formatMenuMoney,
  getProductMargin,
  getProductSaleBlockLabel,
  productCanBeSold,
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
  const canSell = productCanBeSold(product);
  const routeLabel =
    product.kitchenStation?.name ??
    (product.type === 'SERVICE' ? 'Sem producao' : 'Sem estacao');
  const cardClassName = [
    'menu-product-card',
    selected ? 'is-selected' : '',
    !product.isActive ? 'is-inactive' : '',
    product.isActive && !canSell ? 'is-blocked' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <article className={cardClassName} onClick={onSelect}>
      <div className="menu-product-image">
        {product.imageUrl ? (
          <img
            src={product.imageUrl}
            alt=""
            loading="lazy"
            decoding="async"
          />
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
              {routeLabel}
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
            Margem {margin.percentage === null ? '-' : `${margin.percentage}%`}
          </span>
        </div>

        <div className="menu-product-meta">
          <span
            className={
              canSell
                ? 'menu-product-sale-chip is-ready'
                : 'menu-product-sale-chip'
            }
          >
            {getProductSaleBlockLabel(product)}
          </span>
          <span>
            <Clock3 size={13} />
            {product.preparationTimeMinutes === null
              ? 'Tempo nao informado'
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
