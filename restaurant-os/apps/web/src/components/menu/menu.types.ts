import type { Category, Product, ProductType } from '../../lib/api';

export type MenuFilters = {
  search: string;
  categoryId: 'ALL' | 'none' | string;
  stationId: 'ALL' | 'none' | string;
  status: 'ALL' | 'ACTIVE' | 'INACTIVE';
  availability: 'ALL' | 'AVAILABLE' | 'UNAVAILABLE';
  type: 'ALL' | ProductType;
};

export type MenuPanelState =
  | { mode: 'detail'; productId: string | null }
  | { mode: 'product-form'; product: Product | null }
  | { mode: 'category-form'; category: Category | null };
