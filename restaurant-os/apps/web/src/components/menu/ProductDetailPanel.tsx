import {
  Archive,
  CheckCircle2,
  Clock3,
  ImageOff,
  Pencil,
  ShoppingCart,
  TriangleAlert,
  X,
} from "lucide-react";
import type { Product } from "../../lib/api";
import { ProductModifierGroupsPanel } from "../modifiers/ProductModifierGroupsPanel";
import { ProductRecipePanel } from "./ProductRecipePanel";
import { ProductStatusPill } from "./ProductStatusPill";
import {
  formatMenuMoney,
  getProductMargin,
  productCanBeSold,
  productTypeLabel,
} from "./menu.utils";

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
  onClose: () => void;
}) {
  if (!product) {
    return (
      <aside className="menu-detail is-empty">
        <ShoppingCart size={25} />
        <strong>Selecione um produto</strong>
        <span>Preço, margem e configuração de produção aparecerão aqui.</span>
      </aside>
    );
  }

  const margin = getProductMargin(product);
  const canSell = productCanBeSold(product);
  const needsStation = product.type !== "SERVICE" && !product.kitchenStationId;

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
        {product.description || "Nenhuma descrição informada."}
      </p>

      {needsStation && (
        <div className="menu-routing-warning">
          <TriangleAlert size={16} />
          <span>
            Produto sem estação não pode ser incluído em novos pedidos.
          </span>
        </div>
      )}

      <div className={canSell ? "menu-sale-state is-ready" : "menu-sale-state"}>
        {canSell ? <CheckCircle2 size={16} /> : <TriangleAlert size={16} />}
        <div>
          <strong>
            {canSell ? "Visível no pedido" : "Não aparece no pedido"}
          </strong>
          <span>
            {canSell
              ? "Ativo, disponível e com roteamento válido."
              : "Revise status, categoria, disponibilidade ou estação."}
          </span>
        </div>
      </div>

      <dl className="menu-detail-grid">
        <div>
          <dt>Categoria</dt>
          <dd>{product.category?.name ?? "Sem categoria"}</dd>
        </div>
        <div>
          <dt>Estação</dt>
          <dd>{product.kitchenStation?.name ?? "Sem estação"}</dd>
        </div>
        <div>
          <dt>Tipo</dt>
          <dd>{productTypeLabel[product.type]}</dd>
        </div>
        <div>
          <dt>SKU</dt>
          <dd>{product.sku || "Não informado"}</dd>
        </div>
        <div>
          <dt>Preço</dt>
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
            {margin.percentage === null ? "" : ` · ${margin.percentage}%`}
          </dd>
        </div>
        <div>
          <dt>Preparo</dt>
          <dd>
            <Clock3 size={13} />
            {product.preparationTimeMinutes === null
              ? "Não informado"
              : `${product.preparationTimeMinutes} min`}
          </dd>
        </div>
      </dl>

      <div className="menu-detail-dates">
        <span>
          Criado em {new Date(product.createdAt).toLocaleDateString("pt-BR")}
        </span>
        <span>
          Atualizado em {new Date(product.updatedAt).toLocaleString("pt-BR")}
        </span>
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
            {product.isAvailable ? "Marcar indisponível" : "Marcar disponível"}
          </button>
          <button
            type="button"
            className={product.isActive ? "is-danger" : ""}
            disabled={busy}
            onClick={onToggleActive}
          >
            <Archive size={15} />
            {product.isActive ? "Inativar" : "Reativar"}
          </button>
        </footer>
      )}
    </aside>
  );
}
