import { MAIN_STORE_ID } from "./brand-lens";

/** O produto entra na marca pela categoria. */
export function productInBrand(
  product: { category?: { brands?: Array<{ brandId: string }> } | null },
  brandId: string | null,
) {
  // A loja principal vende o cardapio inteiro.
  if (!brandId || brandId === MAIN_STORE_ID) return true;
  return Boolean(
    product.category?.brands?.some((link) => link.brandId === brandId),
  );
}

export function categoryInBrand(
  category: { brands?: Array<{ brandId: string }> },
  brandId: string | null,
) {
  if (!brandId || brandId === MAIN_STORE_ID) return true;
  return Boolean(category.brands?.some((link) => link.brandId === brandId));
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
  overview: "mixed",
  reports: "mixed",
  settings: "mixed",
};

export function brandScopeOfSection(section: string): BrandSectionScope {
  return BRAND_SECTIONS[section] ?? "shared";
}
