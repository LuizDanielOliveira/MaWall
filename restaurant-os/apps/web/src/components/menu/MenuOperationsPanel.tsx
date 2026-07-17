import {
  AlertTriangle,
  CheckCircle2,
  ChefHat,
  CircleDollarSign,
  Eye,
  Filter,
  PackagePlus,
  Route,
  Tags,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Category, KitchenStation, Product } from '../../lib/api';
import type { MenuFilters } from './menu.types';
import {
  getProductMargin,
  productCanBeSold,
} from './menu.utils';

type SignalPriority = 'high' | 'medium' | 'low';

type MenuSignal = {
  id: string;
  priority: SignalPriority;
  title: string;
  description: string;
  count: number;
  actionLabel: string;
  onAction: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
};

export function MenuOperationsPanel({
  products,
  categories,
  stations,
  canManage,
  onFilter,
  onSelectProduct,
  onNewProduct,
  onNewCategory,
  onOpenStations,
}: {
  products: Product[];
  categories: Category[];
  stations: KitchenStation[];
  canManage: boolean;
  onFilter: (next: Partial<MenuFilters>) => void;
  onSelectProduct: (product: Product) => void;
  onNewProduct: () => void;
  onNewCategory: () => void;
  onOpenStations: () => void;
}) {
  const { t } = useTranslation();

  function priorityLabel(priority: SignalPriority) {
    if (priority === 'high') return t('menu.ops.priority.high');
    if (priority === 'medium') return t('menu.ops.priority.medium');
    return t('menu.ops.priority.low');
  }

  const activeProducts = products.filter((product) => product.isActive);
  const visibleProducts = products.filter(productCanBeSold);
  const blockedProducts = activeProducts.filter(
    (product) => !productCanBeSold(product),
  );
  const unavailableProducts = activeProducts.filter(
    (product) => !product.isAvailable,
  );
  const missingStationProducts = activeProducts.filter(
    (product) => product.type !== 'SERVICE' && !product.kitchenStationId,
  );
  const inactiveStationProducts = activeProducts.filter(
    (product) =>
      product.type !== 'SERVICE' &&
      Boolean(product.kitchenStationId) &&
      product.kitchenStation?.isActive === false,
  );
  const noCategoryProducts = activeProducts.filter(
    (product) => !product.categoryId,
  );
  const inactiveCategoryProducts = activeProducts.filter(
    (product) => product.category?.isActive === false,
  );
  const negativeMarginProducts = activeProducts.filter(
    (product) => getProductMargin(product).valueCents < 0,
  );
  const zeroPriceProducts = activeProducts.filter(
    (product) => product.priceCents <= 0,
  );

  const readiness =
    activeProducts.length > 0
      ? Math.round((visibleProducts.length / activeProducts.length) * 100)
      : 0;

  const signals: MenuSignal[] = [];

  if (products.length === 0) {
    signals.push({
      id: 'empty-menu',
      priority: 'high',
      title: t('menu.ops.signals.emptyMenu.title'),
      description: t('menu.ops.signals.emptyMenu.desc'),
      count: 0,
      actionLabel: t('menu.ops.actions.createProduct'),
      onAction: onNewProduct,
    });
  }

  if (missingStationProducts.length > 0) {
    signals.push({
      id: 'missing-station',
      priority: 'high',
      title: t('menu.ops.signals.missingStation.title'),
      description: t('menu.ops.signals.missingStation.desc'),
      count: missingStationProducts.length,
      actionLabel: t('menu.ops.actions.viewProducts'),
      onAction: () =>
        onFilter({ stationId: 'none', status: 'ACTIVE', availability: 'ALL' }),
      secondaryLabel: t('menu.ops.actions.openStations'),
      onSecondary: onOpenStations,
    });
  }

  if (inactiveStationProducts.length > 0) {
    signals.push({
      id: 'inactive-station',
      priority: 'high',
      title: t('menu.ops.signals.inactiveStation.title'),
      description: t('menu.ops.signals.inactiveStation.desc'),
      count: inactiveStationProducts.length,
      actionLabel: t('menu.ops.actions.openStations'),
      onAction: onOpenStations,
      secondaryLabel: t('menu.ops.actions.viewExample'),
      onSecondary: () => onSelectProduct(inactiveStationProducts[0]),
    });
  }

  if (unavailableProducts.length > 0) {
    signals.push({
      id: 'unavailable',
      priority: 'medium',
      title: t('menu.ops.signals.unavailable.title'),
      description: t('menu.ops.signals.unavailable.desc'),
      count: unavailableProducts.length,
      actionLabel: t('menu.ops.actions.filter'),
      onAction: () =>
        onFilter({ status: 'ACTIVE', availability: 'UNAVAILABLE' }),
    });
  }

  if (inactiveCategoryProducts.length > 0) {
    signals.push({
      id: 'inactive-category',
      priority: 'medium',
      title: t('menu.ops.signals.inactiveCategory.title'),
      description: t('menu.ops.signals.inactiveCategory.desc'),
      count: inactiveCategoryProducts.length,
      actionLabel: t('menu.ops.actions.viewExample'),
      onAction: () => onSelectProduct(inactiveCategoryProducts[0]),
    });
  }

  if (negativeMarginProducts.length > 0) {
    signals.push({
      id: 'negative-margin',
      priority: 'medium',
      title: t('menu.ops.signals.negativeMargin.title'),
      description: t('menu.ops.signals.negativeMargin.desc'),
      count: negativeMarginProducts.length,
      actionLabel: t('menu.ops.actions.reviewProduct'),
      onAction: () => onSelectProduct(negativeMarginProducts[0]),
    });
  }

  if (zeroPriceProducts.length > 0) {
    signals.push({
      id: 'zero-price',
      priority: 'medium',
      title: t('menu.ops.signals.zeroPrice.title'),
      description: t('menu.ops.signals.zeroPrice.desc'),
      count: zeroPriceProducts.length,
      actionLabel: t('menu.ops.actions.viewExample'),
      onAction: () => onSelectProduct(zeroPriceProducts[0]),
    });
  }

  if (noCategoryProducts.length > 0) {
    signals.push({
      id: 'no-category',
      priority: 'low',
      title: t('menu.ops.signals.noCategory.title'),
      description: t('menu.ops.signals.noCategory.desc'),
      count: noCategoryProducts.length,
      actionLabel: t('menu.ops.actions.filter'),
      onAction: () => onFilter({ categoryId: 'none', status: 'ACTIVE' }),
      secondaryLabel: canManage
        ? t('menu.ops.actions.newCategory')
        : undefined,
      onSecondary: canManage ? onNewCategory : undefined,
    });
  }

  const orderedSignals = signals.sort((a, b) => {
    const order: Record<SignalPriority, number> = {
      high: 0,
      medium: 1,
      low: 2,
    };
    return order[a.priority] - order[b.priority];
  });

  return (
    <section className="menu-ops-panel" aria-label={t('menu.ops.panelAria')}>
      <div className="menu-ops-readiness">
        <div className="menu-ops-headline">
          <span>
            <Eye size={15} />
            {t('menu.ops.visibility')}
          </span>
          <strong>{readiness}%</strong>
        </div>
        <div className="menu-ops-progress" aria-hidden="true">
          <span style={{ width: `${readiness}%` }} />
        </div>
        <p>
          {t('menu.ops.visibleSummary', {
            visible: visibleProducts.length,
            total: activeProducts.length,
          })}
        </p>
      </div>

      <div className="menu-ops-actions">
        <header>
          <span>{t('menu.ops.priorityActions')}</span>
          <strong>{orderedSignals.length}</strong>
        </header>

        {orderedSignals.length === 0 ? (
          <div className="menu-ops-empty">
            <CheckCircle2 size={16} />
            <span>{t('menu.ops.ready')}</span>
          </div>
        ) : (
          orderedSignals.slice(0, 4).map((signal) => (
            <article
              key={signal.id}
              className={`menu-ops-signal is-${signal.priority}`}
            >
              <div>
                <small>{priorityLabel(signal.priority)}</small>
                <strong>{signal.title}</strong>
                <p>{signal.description}</p>
              </div>
              <span>{signal.count}</span>
              <footer>
                <button type="button" onClick={signal.onAction}>
                  <Filter size={13} />
                  {signal.actionLabel}
                </button>
                {signal.secondaryLabel && signal.onSecondary && (
                  <button type="button" onClick={signal.onSecondary}>
                    {signal.secondaryLabel}
                  </button>
                )}
              </footer>
            </article>
          ))
        )}
      </div>

      <div className="menu-ops-links">
        <button
          type="button"
          onClick={() => onFilter({ status: 'ACTIVE', availability: 'AVAILABLE' })}
        >
          <CheckCircle2 size={14} />
          {t('menu.ops.links.sellNow')}
          <strong>{visibleProducts.length}</strong>
        </button>
        <button
          type="button"
          onClick={() => onFilter({ status: 'ACTIVE', availability: 'ALL' })}
        >
          <AlertTriangle size={14} />
          {t('menu.ops.links.blocked')}
          <strong>{blockedProducts.length}</strong>
        </button>
        <button type="button" onClick={onOpenStations}>
          <ChefHat size={14} />
          {t('menu.ops.links.stations')}
          <strong>{stations.filter((station) => station.isActive).length}</strong>
        </button>
        <button type="button" onClick={onNewCategory} disabled={!canManage}>
          <Tags size={14} />
          {t('menu.ops.links.categories')}
          <strong>{categories.filter((category) => category.isActive).length}</strong>
        </button>
        <button
          type="button"
          onClick={() => onSelectProduct(negativeMarginProducts[0] ?? products[0])}
          disabled={!products.length}
        >
          <CircleDollarSign size={14} />
          {t('menu.ops.links.margin')}
          <strong>{negativeMarginProducts.length}</strong>
        </button>
        <button
          type="button"
          onClick={() =>
            onFilter({ stationId: 'none', status: 'ACTIVE', availability: 'ALL' })
          }
        >
          <Route size={14} />
          {t('menu.ops.links.noRoute')}
          <strong>{missingStationProducts.length}</strong>
        </button>
        {canManage && (
          <button type="button" onClick={onNewProduct}>
            <PackagePlus size={14} />
            {t('menu.ops.links.newProduct')}
          </button>
        )}
      </div>
    </section>
  );
}
