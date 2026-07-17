import { useTranslation } from 'react-i18next';
import type { Product } from '../../lib/api';

export function ProductStatusPill({
  product,
  kind,
}: {
  product: Product;
  kind: 'status' | 'availability';
}) {
  const { t } = useTranslation();

  if (kind === 'status') {
    return (
      <span className={product.isActive ? 'menu-pill is-active' : 'menu-pill'}>
        {product.isActive ? t('menu.status.active') : t('menu.status.inactive')}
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
        ? t('menu.status.available')
        : t('menu.status.unavailable')}
    </span>
  );
}
