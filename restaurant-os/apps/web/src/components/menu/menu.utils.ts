import { ApiError, type Product, type ProductType } from '../../lib/api';
import { formatCurrency } from '../../ui/formatters';
import i18n from '../../i18n';

// Labels resolvidos no momento do acesso (getters) para acompanhar o idioma
// ativo sem quebrar a interface Record usada pelos consumidores.
export const productTypeLabel: Record<ProductType, string> = {
  get SIMPLE() {
    return i18n.t('menu.productType.simple');
  },
  get COMBO() {
    return i18n.t('menu.productType.combo');
  },
  get SERVICE() {
    return i18n.t('menu.productType.service');
  },
};

export function formatMenuMoney(value: number) {
  return formatCurrency(value);
}

export function moneyInputValue(value: number) {
  return (value / 100).toFixed(2).replace('.', ',');
}

export function parseMenuMoney(value: string) {
  const normalized = value
    .trim()
    .replace(/\s/g, '')
    .replace(/^R\$/i, '')
    .replace(/\./g, '')
    .replace(',', '.');
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) : -1;
}

// REMOVIDO: `getProductMargin`.
//
// Ela derivava margem de `product.costCents` cru — o degrau MANUAL sozinho —
// enquanto o resto do modulo ja usa a autoridade unica do servidor
// (`effectiveCostCents`, resolvido em `services/api/src/costing/cogs.ts`).
// Estava sem nenhum call site, ou seja, era uma armadilha esperando o proximo
// que precisasse de margem no cardapio e reintroduzisse a divergencia.
//
// Precisa de margem aqui? Use `marginPercentOf` de `lib/menu-product-state.js`,
// que passa por `effectiveCostOf` — a mesma resolucao que decide o aviso "sem
// custo cadastrado", para os dois nao poderem discordar no mesmo card.

export function getMenuErrorMessage(error: unknown) {
  if (error instanceof ApiError) {
    return error.message;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return i18n.t('menu.errors.generic');
}

export function productCanBeSold(product: Product) {
  const categoryActive = product.category?.isActive ?? true;
  const stationActive = product.kitchenStation?.isActive ?? true;
  const routingReady =
    product.type === 'SERVICE' || Boolean(product.kitchenStationId);

  return (
    product.isActive &&
    product.isAvailable &&
    categoryActive &&
    stationActive &&
    routingReady
  );
}

export type ProductSaleCheck = {
  id:
    | 'active'
    | 'availability'
    | 'routing'
    | 'station-active'
    | 'category'
    | 'price'
    | 'prep-time';
  label: string;
  detail: string;
  ok: boolean;
  severity: 'high' | 'medium' | 'low';
};

export function getProductSaleChecks(product: Product): ProductSaleCheck[] {
  const isService = product.type === 'SERVICE';
  const hasStation = isService || Boolean(product.kitchenStationId);
  const stationActive = product.kitchenStation?.isActive ?? true;
  const categoryActive = product.category?.isActive ?? true;
  const t = (key: string, options?: Record<string, unknown>) =>
    i18n.t(key, options);

  return [
    {
      id: 'active',
      label: t('menu.saleChecks.active.label'),
      detail: product.isActive
        ? t('menu.saleChecks.active.okDetail')
        : t('menu.saleChecks.active.badDetail'),
      ok: product.isActive,
      severity: 'high',
    },
    {
      id: 'availability',
      label: t('menu.saleChecks.availability.label'),
      detail: product.isAvailable
        ? t('menu.saleChecks.availability.okDetail')
        : t('menu.saleChecks.availability.badDetail'),
      ok: product.isActive && product.isAvailable,
      severity: 'high',
    },
    {
      id: 'routing',
      label: isService
        ? t('menu.saleChecks.routing.serviceLabel')
        : t('menu.saleChecks.routing.label'),
      detail: hasStation
        ? isService
          ? t('menu.saleChecks.routing.serviceDetail')
          : t('menu.saleChecks.routing.sendsTo', {
              station:
                product.kitchenStation?.name ??
                t('menu.saleChecks.routing.stationFallback'),
            })
        : t('menu.saleChecks.routing.missing'),
      ok: hasStation,
      severity: 'high',
    },
    {
      id: 'station-active',
      label: t('menu.saleChecks.stationActive.label'),
      detail:
        isService || stationActive
          ? t('menu.saleChecks.stationActive.okDetail')
          : t('menu.saleChecks.stationActive.badDetail'),
      ok: isService || stationActive,
      severity: 'high',
    },
    {
      id: 'category',
      label: t('menu.saleChecks.category.label'),
      detail: product.categoryId
        ? categoryActive
          ? t('menu.saleChecks.category.organizedIn', {
              category:
                product.category?.name ??
                t('menu.saleChecks.category.categoryFallback'),
            })
          : t('menu.saleChecks.category.inactive')
        : t('menu.saleChecks.category.missing'),
      ok: categoryActive,
      severity: product.categoryId ? 'medium' : 'low',
    },
    {
      id: 'price',
      label: t('menu.saleChecks.price.label'),
      detail:
        product.priceCents > 0
          ? t('menu.saleChecks.price.configured', {
              price: formatMenuMoney(product.priceCents),
            })
          : t('menu.saleChecks.price.zero'),
      ok: product.priceCents > 0,
      severity: 'medium',
    },
    {
      id: 'prep-time',
      label: t('menu.saleChecks.prepTime.label'),
      detail:
        product.preparationTimeMinutes && product.preparationTimeMinutes > 0
          ? t('menu.saleChecks.prepTime.configured', {
              minutes: product.preparationTimeMinutes,
            })
          : t('menu.saleChecks.prepTime.missing'),
      ok:
        product.type === 'SERVICE' ||
        Boolean(product.preparationTimeMinutes && product.preparationTimeMinutes > 0),
      severity: 'low',
    },
  ];
}

export function getProductSaleBlockLabel(product: Product) {
  if (productCanBeSold(product)) return i18n.t('menu.saleChecks.inOrder');
  const firstHighBlock = getProductSaleChecks(product).find(
    (check) => !check.ok && check.severity === 'high',
  );
  return firstHighBlock?.label ?? i18n.t('menu.saleChecks.review');
}
