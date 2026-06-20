import { ApiError, type Product, type ProductType } from '../../lib/api';
import { formatCurrency } from '../../ui/formatters';

export const productTypeLabel: Record<ProductType, string> = {
  SIMPLE: 'Simples',
  COMBO: 'Combo',
  SERVICE: 'Serviço',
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

  return [
    {
      id: 'active',
      label: 'Produto ativo',
      detail: product.isActive
        ? 'Pode fazer parte do cardapio.'
        : 'Produto arquivado nao aparece para a equipe.',
      ok: product.isActive,
      severity: 'high',
    },
    {
      id: 'availability',
      label: 'Disponivel agora',
      detail: product.isAvailable
        ? 'Liberado para novos pedidos.'
        : 'Indisponivel para venda ate ser reativado.',
      ok: product.isActive && product.isAvailable,
      severity: 'high',
    },
    {
      id: 'routing',
      label: isService ? 'Sem producao' : 'Roteamento de preparo',
      detail: hasStation
        ? isService
          ? 'Servico nao precisa passar por cozinha ou bar.'
          : `Envia para ${product.kitchenStation?.name ?? 'a estacao configurada'}.`
        : 'Escolha uma estacao para aparecer no pedido.',
      ok: hasStation,
      severity: 'high',
    },
    {
      id: 'station-active',
      label: 'Estacao ativa',
      detail:
        isService || stationActive
          ? 'A rota de producao esta operacional.'
          : 'A estacao vinculada esta inativa.',
      ok: isService || stationActive,
      severity: 'high',
    },
    {
      id: 'category',
      label: 'Categoria',
      detail: product.categoryId
        ? categoryActive
          ? `Organizado em ${product.category?.name ?? 'categoria ativa'}.`
          : 'A categoria esta inativa.'
        : 'Sem categoria; ainda vende, mas fica ruim de encontrar.',
      ok: categoryActive,
      severity: product.categoryId ? 'medium' : 'low',
    },
    {
      id: 'price',
      label: 'Preco de venda',
      detail:
        product.priceCents > 0
          ? `${formatMenuMoney(product.priceCents)} configurado.`
          : 'Preco zerado deixa relatorios e venda inconsistentes.',
      ok: product.priceCents > 0,
      severity: 'medium',
    },
    {
      id: 'prep-time',
      label: 'Tempo de preparo',
      detail:
        product.preparationTimeMinutes && product.preparationTimeMinutes > 0
          ? `${product.preparationTimeMinutes} min usado no KDS.`
          : 'Defina o tempo para timers de cozinha/bar.',
      ok:
        product.type === 'SERVICE' ||
        Boolean(product.preparationTimeMinutes && product.preparationTimeMinutes > 0),
      severity: 'low',
    },
  ];
}

export function getProductSaleBlockLabel(product: Product) {
  if (productCanBeSold(product)) return 'No pedido';
  const firstHighBlock = getProductSaleChecks(product).find(
    (check) => !check.ok && check.severity === 'high',
  );
  return firstHighBlock?.label ?? 'Revisar';
}
