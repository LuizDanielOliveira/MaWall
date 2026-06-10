import { ApiError, type Product, type ProductType } from '../../lib/api';

export const productTypeLabel: Record<ProductType, string> = {
  SIMPLE: 'Simples',
  COMBO: 'Combo',
  SERVICE: 'Serviço',
};

export function formatMenuMoney(value: number) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(value / 100);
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

export function getProductMargin(product: Pick<Product, 'priceCents' | 'costCents'>) {
  const valueCents = product.priceCents - product.costCents;
  const percentage =
    product.priceCents > 0
      ? Math.round((valueCents / product.priceCents) * 100)
      : null;

  return {
    valueCents,
    percentage,
  };
}

export function getMenuErrorMessage(error: unknown) {
  if (error instanceof ApiError) {
    return error.message;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return 'Não foi possível concluir a alteração.';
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
