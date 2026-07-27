import type { Category, Product, ProductType } from '../../lib/api';
import type { IssueKind } from '../../lib/menu-product-state';

/**
 * Filtros do workspace de produtos.
 *
 * `pending` filtra pelo estado CALCULADO, que não existe como coluna no banco —
 * é a razão de a lista inteira vir do servidor sem filtro e a seleção acontecer
 * no cliente. Sem isso, "mostre só o que está bloqueado" seria impossível.
 */
export type WorkspaceFilters = {
  search: string;
  categoryId: 'ALL' | 'none' | string;
  stationId: 'ALL' | 'none' | string;
  status: 'ALL' | 'ACTIVE' | 'INACTIVE';
  availability: 'ALL' | 'AVAILABLE' | 'UNAVAILABLE';
  type: 'ALL' | ProductType;
  pending: 'ALL' | IssueKind;
  image: 'ALL' | 'WITH' | 'WITHOUT';
  route: 'ALL' | 'WITH' | 'WITHOUT';
  sort: 'state' | 'name' | 'priceDesc' | 'priceAsc' | 'marginDesc';
};

export type MenuPanelState =
  | { mode: 'detail'; productId: string | null }
  | { mode: 'product-form'; product: Product | null }
  | { mode: 'category-form'; category: Category | null };
