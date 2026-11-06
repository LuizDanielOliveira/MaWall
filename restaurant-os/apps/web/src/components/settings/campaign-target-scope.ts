import {
  categoryInBrand,
  productInBrand,
  storeOfSaved,
} from "../../lib/brand-lens-scope";

type StoreLinks = {
  brands?: Array<{ brandId: string }>;
  mainStoreHidden?: boolean;
  isActive?: boolean;
};

type CatalogProduct = {
  id: string;
  name: string;
  isActive?: boolean;
  categoryId?: string | null;
  category?: StoreLinks | null;
};

type CatalogCategory = { id: string; name: string } & StoreLinks;

type Saved = {
  brandId?: string | null;
  targetKind?: string | null;
  targetRef?: string | null;
};

/**
 * O PRODUTO QUE A VITRINE DESTA LOJA MOSTRA: ativo, e em categoria ATIVA da
 * loja (ou sem categoria, na principal). A mesma regra do servidor
 * (`resolveVitrineTarget`) e do cardapio publico, que nao lista categoria
 * desligada e leva junto os produtos dela. `store` e a loja ja resolvida
 * (`storeOfSaved` para o que esta gravado).
 */
export function productShownInStore(
  product: CatalogProduct,
  store: string,
): boolean {
  return (
    product.isActive !== false &&
    product.category?.isActive !== false &&
    productInBrand(product, store)
  );
}

/**
 * A CATEGORIA QUE A VITRINE DESTA LOJA MOSTRA: ativa, da loja e com ao menos
 * um produto ativo (o cardapio publico esconde secao vazia). Sem o catalogo de
 * produtos nao da para saber se esta vazia: ela fica.
 */
export function categoryShownInStore(
  category: CatalogCategory,
  store: string,
  products: ReadonlyArray<CatalogProduct> | undefined,
): boolean {
  if (category.isActive === false || !categoryInBrand(category, store))
    return false;
  return (
    !products ||
    products.some(
      (product) =>
        product.categoryId === category.id && product.isActive !== false,
    )
  );
}

/**
 * O NOME DO DESTINO GRAVADO QUE EXISTE, MAS NAO APARECE NESTA LOJA (06/11/2026).
 *
 * Banner ou historia que aponta para um produto ou categoria que a vitrine da
 * loja dele nao mostra (outra marca, categoria escondida da principal,
 * categoria desligada ou vazia) aparece no celular sem acao ao toque
 * (`resolveHomeTarget` nao acha o alvo), e o painel dizia "abre Pizza
 * Tradicional" como se estivesse tudo certo. Com este nome a lista e o editor
 * dizem o que aconteceu. Destino que nem existe mais, ou o proprio produto ou
 * categoria desligado, nao e este caso: devolve `null` e continua o aviso de
 * sempre ("destino salvo indisponivel").
 */
export function campaignTargetOutside(
  item: Saved,
  products: ReadonlyArray<CatalogProduct> | undefined,
  categories: ReadonlyArray<CatalogCategory> | undefined,
): string | null {
  const ref = item.targetRef ?? "";
  if (!ref) return null;
  const store = storeOfSaved(item.brandId);
  if (item.targetKind === "PRODUCT") {
    const product = products?.find((candidate) => candidate.id === ref);
    if (!product || product.isActive === false) return null;
    return productShownInStore(product, store) ? null : product.name;
  }
  if (item.targetKind === "CATEGORY") {
    const category = categories?.find((candidate) => candidate.id === ref);
    if (!category || category.isActive === false) return null;
    return categoryShownInStore(category, store, products)
      ? null
      : category.name;
  }
  return null;
}
