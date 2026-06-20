import {
  Archive,
  CheckCircle2,
  Clock3,
  ImageOff,
  Pencil,
  ShoppingCart,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { Product } from '../../lib/api';
import { formatDate, formatDateTime } from '../../ui/formatters';
import { ProductModifierGroupsPanel } from '../modifiers/ProductModifierGroupsPanel';
import { ProductRecipePanel } from './ProductRecipePanel';
import { ProductStatusPill } from './ProductStatusPill';
import {
  formatMenuMoney,
  getProductMargin,
  getProductSaleChecks,
  productCanBeSold,
  productTypeLabel,
  type ProductSaleCheck,
} from './menu.utils';

function actionLabelForCheck(check: ProductSaleCheck, product: Product) {
  if (check.id === 'active') return product.isActive ? 'Revisar' : 'Reativar';
  if (check.id === 'availability') return 'Disponibilizar';
  if (check.id === 'station-active') return 'Abrir estacoes';
  if (check.id === 'routing') return 'Editar rota';
  return 'Editar';
}

export function ProductDetailPanel({
  token,
  product,
  canManage,
  canViewInventory,
  canManageInventory,
  busy,
  onEdit,
  onToggleAvailability,
  onToggleActive,
  onOpenStations,
  onClose,
}: {
  token: string;
  product: Product | null;
  canManage: boolean;
  canViewInventory: boolean;
  canManageInventory: boolean;
  busy: boolean;
  onEdit: () => void;
  onToggleAvailability: () => void;
  onToggleActive: () => void;
  onOpenStations: () => void;
  onClose: () => void;
}) {
  if (!product) {
    return (
      <aside className="menu-detail is-empty">
        <ShoppingCart size={25} />
        <strong>Selecione um produto</strong>
        <span>Preco, margem e configuracao de producao aparecerao aqui.</span>
      </aside>
    );
  }

  const currentProduct = product;
  const margin = getProductMargin(currentProduct);
  const canSell = productCanBeSold(currentProduct);
  const saleChecks = getProductSaleChecks(currentProduct);

  function runCheckAction(check: ProductSaleCheck) {
    if (check.id === 'active') {
      onToggleActive();
      return;
    }

    if (check.id === 'availability' && currentProduct.isActive) {
      onToggleAvailability();
      return;
    }

    if (check.id === 'station-active') {
      onOpenStations();
      return;
    }

    onEdit();
  }

  return (
    <aside className="menu-detail">
      <header className="menu-detail-header">
        <div>
          <span>Produto selecionado</span>
          <h3>{product.name}</h3>
        </div>
        <button type="button" onClick={onClose} aria-label="Fechar detalhe">
          <X size={17} />
        </button>
      </header>

      <div className="menu-detail-image">
        {product.imageUrl ? (
          <img src={product.imageUrl} alt={product.name} />
        ) : (
          <>
            <ImageOff size={22} />
            <span>Sem imagem</span>
          </>
        )}
      </div>

      <div className="menu-detail-pills">
        <ProductStatusPill product={product} kind="status" />
        <ProductStatusPill product={product} kind="availability" />
      </div>

      <p className="menu-detail-description">
        {product.description || 'Nenhuma descricao informada.'}
      </p>

      <div className={canSell ? 'menu-sale-state is-ready' : 'menu-sale-state'}>
        {canSell ? <CheckCircle2 size={16} /> : <TriangleAlert size={16} />}
        <div>
          <strong>{canSell ? 'Visivel no pedido' : 'Nao aparece no pedido'}</strong>
          <span>
            {canSell
              ? 'Ativo, disponivel e com rota valida para a operacao.'
              : 'Use o diagnostico abaixo para liberar a venda sem adivinhacao.'}
          </span>
        </div>
      </div>

      <section className="menu-readiness-list">
        <header>
          <span>Diagnostico de venda</span>
          <strong>{canSell ? 'Pronto' : 'Revisar'}</strong>
        </header>
        {saleChecks.map((check) => (
          <article
            key={check.id}
            className={[
              'menu-readiness-item',
              check.ok ? 'is-ok' : `is-${check.severity}`,
            ].join(' ')}
          >
            {check.ok ? <CheckCircle2 size={14} /> : <TriangleAlert size={14} />}
            <div>
              <strong>{check.label}</strong>
              <span>{check.detail}</span>
            </div>
            {!check.ok && canManage && (
              <button
                type="button"
                disabled={busy}
                onClick={() => runCheckAction(check)}
              >
                {actionLabelForCheck(check, product)}
              </button>
            )}
          </article>
        ))}
      </section>

      <dl className="menu-detail-grid">
        <div>
          <dt>Categoria</dt>
          <dd>{product.category?.name ?? 'Sem categoria'}</dd>
        </div>
        <div>
          <dt>Estacao</dt>
          <dd>{product.kitchenStation?.name ?? 'Sem estacao'}</dd>
        </div>
        <div>
          <dt>Tipo</dt>
          <dd>{productTypeLabel[product.type]}</dd>
        </div>
        <div>
          <dt>SKU</dt>
          <dd>{product.sku || 'Nao informado'}</dd>
        </div>
        <div>
          <dt>Preco</dt>
          <dd>{formatMenuMoney(product.priceCents)}</dd>
        </div>
        <div>
          <dt>Custo</dt>
          <dd>{formatMenuMoney(product.costCents)}</dd>
        </div>
        <div>
          <dt>Margem</dt>
          <dd>
            {formatMenuMoney(margin.valueCents)}
            {margin.percentage === null ? '' : ` - ${margin.percentage}%`}
          </dd>
        </div>
        <div>
          <dt>Preparo</dt>
          <dd>
            <Clock3 size={13} />
            {product.preparationTimeMinutes === null
              ? 'Nao informado'
              : `${product.preparationTimeMinutes} min`}
          </dd>
        </div>
      </dl>

      <div className="menu-detail-dates">
        <span>Criado em {formatDate(product.createdAt)}</span>
        <span>Atualizado em {formatDateTime(product.updatedAt)}</span>
      </div>

      <ProductModifierGroupsPanel
        token={token}
        product={product}
        canManage={canManage}
      />

      <ProductRecipePanel
        token={token}
        product={product}
        canView={canViewInventory}
        canManage={canManageInventory}
      />

      {canManage && (
        <footer className="menu-detail-actions">
          <button type="button" className="is-primary" onClick={onEdit}>
            <Pencil size={16} />
            Editar
          </button>
          <button
            type="button"
            disabled={busy || !product.isActive}
            onClick={onToggleAvailability}
          >
            {product.isAvailable ? 'Marcar indisponivel' : 'Marcar disponivel'}
          </button>
          <button
            type="button"
            className={product.isActive ? 'is-danger' : ''}
            disabled={busy}
            onClick={onToggleActive}
          >
            <Archive size={15} />
            {product.isActive ? 'Inativar' : 'Reativar'}
          </button>
        </footer>
      )}
    </aside>
  );
}
