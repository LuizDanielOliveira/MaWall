import type { Product } from '../../lib/api';

export function ProductStatusPill({
  product,
  kind,
}: {
  product: Product;
  kind: 'status' | 'availability';
}) {
  if (kind === 'status') {
    return (
      <span className={product.isActive ? 'menu-pill is-active' : 'menu-pill'}>
        {product.isActive ? 'Ativo' : 'Inativo'}
      </span>
    );
  }

  return (
    <span
      className={
        product.isAvailable && product.isActive
          ? 'menu-pill is-available'
          : 'menu-pill is-unavailable'
      }
    >
      {product.isAvailable && product.isActive
        ? 'Disponível'
        : 'Indisponível'}
    </span>
  );
}
