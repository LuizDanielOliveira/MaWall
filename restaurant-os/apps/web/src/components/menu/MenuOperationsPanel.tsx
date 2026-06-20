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

function priorityLabel(priority: SignalPriority) {
  if (priority === 'high') return 'Alta';
  if (priority === 'medium') return 'Media';
  return 'Baixa';
}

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
      title: 'Cardapio sem produtos',
      description: 'Crie o primeiro produto para liberar pedidos no salao.',
      count: 0,
      actionLabel: 'Criar produto',
      onAction: onNewProduct,
    });
  }

  if (missingStationProducts.length > 0) {
    signals.push({
      id: 'missing-station',
      priority: 'high',
      title: 'Produtos sem estacao',
      description:
        'Eles nao aparecem em novos pedidos ate receberem destino de cozinha ou bar.',
      count: missingStationProducts.length,
      actionLabel: 'Ver produtos',
      onAction: () =>
        onFilter({ stationId: 'none', status: 'ACTIVE', availability: 'ALL' }),
      secondaryLabel: 'Abrir estacoes',
      onSecondary: onOpenStations,
    });
  }

  if (inactiveStationProducts.length > 0) {
    signals.push({
      id: 'inactive-station',
      priority: 'high',
      title: 'Estacao inativa bloqueando venda',
      description:
        'Produtos ativos apontam para uma rota de producao desligada.',
      count: inactiveStationProducts.length,
      actionLabel: 'Abrir estacoes',
      onAction: onOpenStations,
      secondaryLabel: 'Ver exemplo',
      onSecondary: () => onSelectProduct(inactiveStationProducts[0]),
    });
  }

  if (unavailableProducts.length > 0) {
    signals.push({
      id: 'unavailable',
      priority: 'medium',
      title: 'Produtos ativos indisponiveis',
      description:
        'A equipe nao consegue vender esses itens enquanto estiverem desligados.',
      count: unavailableProducts.length,
      actionLabel: 'Filtrar',
      onAction: () =>
        onFilter({ status: 'ACTIVE', availability: 'UNAVAILABLE' }),
    });
  }

  if (inactiveCategoryProducts.length > 0) {
    signals.push({
      id: 'inactive-category',
      priority: 'medium',
      title: 'Categoria inativa em uso',
      description:
        'Produtos ativos continuam cadastrados em uma categoria desativada.',
      count: inactiveCategoryProducts.length,
      actionLabel: 'Ver exemplo',
      onAction: () => onSelectProduct(inactiveCategoryProducts[0]),
    });
  }

  if (negativeMarginProducts.length > 0) {
    signals.push({
      id: 'negative-margin',
      priority: 'medium',
      title: 'Margem negativa',
      description:
        'O custo estimado esta maior que o preco de venda em alguns produtos.',
      count: negativeMarginProducts.length,
      actionLabel: 'Revisar produto',
      onAction: () => onSelectProduct(negativeMarginProducts[0]),
    });
  }

  if (zeroPriceProducts.length > 0) {
    signals.push({
      id: 'zero-price',
      priority: 'medium',
      title: 'Preco zerado',
      description:
        'Produtos com preco zero prejudicam venda, relatórios e fechamento.',
      count: zeroPriceProducts.length,
      actionLabel: 'Ver exemplo',
      onAction: () => onSelectProduct(zeroPriceProducts[0]),
    });
  }

  if (noCategoryProducts.length > 0) {
    signals.push({
      id: 'no-category',
      priority: 'low',
      title: 'Produtos sem categoria',
      description:
        'Eles podem vender, mas ficam mais dificeis de encontrar no pedido.',
      count: noCategoryProducts.length,
      actionLabel: 'Filtrar',
      onAction: () => onFilter({ categoryId: 'none', status: 'ACTIVE' }),
      secondaryLabel: canManage ? 'Nova categoria' : undefined,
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
    <section className="menu-ops-panel" aria-label="Operacao do cardapio">
      <div className="menu-ops-readiness">
        <div className="menu-ops-headline">
          <span>
            <Eye size={15} />
            Visibilidade no pedido
          </span>
          <strong>{readiness}%</strong>
        </div>
        <div className="menu-ops-progress" aria-hidden="true">
          <span style={{ width: `${readiness}%` }} />
        </div>
        <p>
          {visibleProducts.length} de {activeProducts.length} produto(s) ativo(s)
          aparecem para venda agora.
        </p>
      </div>

      <div className="menu-ops-actions">
        <header>
          <span>Acoes prioritarias</span>
          <strong>{orderedSignals.length}</strong>
        </header>

        {orderedSignals.length === 0 ? (
          <div className="menu-ops-empty">
            <CheckCircle2 size={16} />
            <span>Cardapio pronto para venda.</span>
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
          Vender agora
          <strong>{visibleProducts.length}</strong>
        </button>
        <button
          type="button"
          onClick={() => onFilter({ status: 'ACTIVE', availability: 'ALL' })}
        >
          <AlertTriangle size={14} />
          Bloqueados
          <strong>{blockedProducts.length}</strong>
        </button>
        <button type="button" onClick={onOpenStations}>
          <ChefHat size={14} />
          Estacoes
          <strong>{stations.filter((station) => station.isActive).length}</strong>
        </button>
        <button type="button" onClick={onNewCategory} disabled={!canManage}>
          <Tags size={14} />
          Categorias
          <strong>{categories.filter((category) => category.isActive).length}</strong>
        </button>
        <button
          type="button"
          onClick={() => onSelectProduct(negativeMarginProducts[0] ?? products[0])}
          disabled={!products.length}
        >
          <CircleDollarSign size={14} />
          Margem
          <strong>{negativeMarginProducts.length}</strong>
        </button>
        <button
          type="button"
          onClick={() =>
            onFilter({ stationId: 'none', status: 'ACTIVE', availability: 'ALL' })
          }
        >
          <Route size={14} />
          Sem rota
          <strong>{missingStationProducts.length}</strong>
        </button>
        {canManage && (
          <button type="button" onClick={onNewProduct}>
            <PackagePlus size={14} />
            Novo produto
          </button>
        )}
      </div>
    </section>
  );
}
