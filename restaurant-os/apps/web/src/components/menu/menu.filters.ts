import type { Product } from '../../lib/api';
import type { ProductState, SaleState } from '../../lib/menu-product-state';
import type { WorkspaceFilters } from './menu.types';

export const emptyFilters: WorkspaceFilters = {
  search: '',
  categoryId: 'ALL',
  stationId: 'ALL',
  status: 'ALL',
  availability: 'ALL',
  type: 'ALL',
  pending: 'ALL',
  image: 'ALL',
  route: 'ALL',
  // Ordenação padrão por pendência, não por nome: quem abre o Cardápio no meio
  // do serviço quer ver primeiro o que NÃO está vendendo. Ordem alfabética é a
  // resposta certa para um cadastro e a errada para uma central de controle.
  sort: 'state',
};

const STATE_WEIGHT: Record<SaleState, number> = {
  BLOCKED: 0,
  PAUSED: 1,
  SELLING: 2,
};

export function filterProducts(
  products: Product[],
  states: Map<string, ProductState>,
  filters: WorkspaceFilters,
): Product[] {
  const term = filters.search.trim().toLowerCase();

  return products.filter((product) => {
    if (term) {
      const haystack = `${product.name} ${product.sku ?? ''}`.toLowerCase();
      if (!haystack.includes(term)) return false;
    }

    if (filters.categoryId === 'none') {
      if (product.categoryId) return false;
    } else if (filters.categoryId !== 'ALL') {
      if (product.categoryId !== filters.categoryId) return false;
    }

    if (filters.stationId === 'none') {
      if (product.kitchenStationId) return false;
    } else if (filters.stationId !== 'ALL') {
      if (product.kitchenStationId !== filters.stationId) return false;
    }

    if (filters.status !== 'ALL') {
      if (product.isActive !== (filters.status === 'ACTIVE')) return false;
    }

    if (filters.availability !== 'ALL') {
      if (product.isAvailable !== (filters.availability === 'AVAILABLE')) {
        return false;
      }
    }

    if (filters.type !== 'ALL' && product.type !== filters.type) return false;

    if (filters.image !== 'ALL') {
      const has = Boolean(product.imageUrl);
      if (has !== (filters.image === 'WITH')) return false;
    }

    if (filters.route !== 'ALL') {
      const has = Boolean(product.kitchenStationId);
      if (has !== (filters.route === 'WITH')) return false;
    }

    if (filters.pending !== 'ALL') {
      const state = states.get(product.id);
      if (!state) return false;
      if (!state.issues.some((issue) => issue.kind === filters.pending)) {
        return false;
      }
    }

    return true;
  });
}

export function sortProducts(
  products: Product[],
  states: Map<string, ProductState>,
  sort: WorkspaceFilters['sort'],
): Product[] {
  const copy = [...products];
  const byName = (a: Product, b: Product) =>
    a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });

  switch (sort) {
    case 'name':
      return copy.sort(byName);
    case 'priceDesc':
      return copy.sort((a, b) => b.priceCents - a.priceCents || byName(a, b));
    case 'priceAsc':
      return copy.sort((a, b) => a.priceCents - b.priceCents || byName(a, b));
    case 'marginDesc':
      return copy.sort((a, b) => {
        // Sem custo não há margem, e um produto sem custo NÃO é um produto de
        // margem zero: ele vai para o fim da lista em vez de sujar o topo ou o
        // fundo com um número que ninguém apurou.
        const left = states.get(a.id)?.marginPercent;
        const right = states.get(b.id)?.marginPercent;
        if (left === null || left === undefined) return 1;
        if (right === null || right === undefined) return -1;
        return right - left || byName(a, b);
      });
    case 'state':
    default:
      return copy.sort((a, b) => {
        const left = states.get(a.id);
        const right = states.get(b.id);
        const weight =
          STATE_WEIGHT[left?.state ?? 'SELLING'] -
          STATE_WEIGHT[right?.state ?? 'SELLING'];
        if (weight !== 0) return weight;
        // Empate dentro do mesmo estado: quem tem mais pendência primeiro.
        const issues = (right?.issues.length ?? 0) - (left?.issues.length ?? 0);
        return issues !== 0 ? issues : byName(a, b);
      });
  }
}
