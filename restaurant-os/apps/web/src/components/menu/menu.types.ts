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

/**
 * Os VALORES que o formulario de produto exibe — sem identidade.
 *
 * `Omit<Product, 'id'>` nao e detalhe de tipagem: e o que impede o formulario de
 * voltar a decidir criar/atualizar por um campo que ele nao deveria nem
 * enxergar. Duplicar produz exatamente isto: valores da origem, identidade
 * nenhuma.
 */
export type ProductFormValues = Omit<Product, 'id'>;

export type MenuPanelState =
  | { mode: 'detail'; productId: string | null }
  | {
      mode: 'product-form';
      /** O que preenche os campos. `null` abre em branco. */
      values: ProductFormValues | null;
      /**
       * A identidade no servidor, e a UNICA coisa que decide entre POST e
       * PATCH. Duplicar abre com `values` preenchido e `productId: null`.
       *
       * O modelo anterior guardava um `Product` com `id: ""` para dizer "novo":
       * o render descartava o stub (id vazio e falsy) e abria o formulario em
       * branco, e o save via o objeto truthy e chamava `PATCH /products/` —
       * 404 garantido depois do formulario todo preenchido.
       */
      productId: string | null;
    }
  | { mode: 'category-form'; category: Category | null };
