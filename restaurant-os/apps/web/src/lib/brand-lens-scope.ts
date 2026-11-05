import { MAIN_STORE_ID } from "./brand-lens";

type StoreLinks = {
  brands?: Array<{ brandId: string }>;
  mainStoreHidden?: boolean;
};

export function categoryInBrand(category: StoreLinks, brandId: string | null) {
  // "Todas as marcas" mostra tudo: e dali que se liga a categoria escondida.
  if (!brandId) return true;
  // A loja principal vende o cardapio inteiro, menos o que foi tirado dela.
  if (brandId === MAIN_STORE_ID) return category.mainStoreHidden !== true;
  return Boolean(category.brands?.some((link) => link.brandId === brandId));
}

/** O produto entra na marca pela categoria; sem categoria, so na loja principal. */
export function productInBrand(
  product: { category?: StoreLinks | null },
  brandId: string | null,
) {
  if (!product.category) return !brandId || brandId === MAIN_STORE_ID;
  return categoryInBrand(product.category, brandId);
}

export type BrandSectionScope = "brand" | "mixed" | "shared";

/*
 * O que cada tela faz com a marca ativa. Cozinha, bar, caixa, estoque e entregas
 * nunca recortam: e uma operacao so, e esconder pedido da fila atrasa cliente.
 */
const BRAND_SECTIONS: Record<string, BrandSectionScope> = {
  orders: "brand",
  sell: "brand",
  menu: "brand",
  integrations: "brand",
  customers: "brand",
  overview: "mixed",
  reports: "mixed",
  settings: "mixed",
};

export function brandScopeOfSection(section: string): BrandSectionScope {
  return BRAND_SECTIONS[section] ?? "shared";
}
