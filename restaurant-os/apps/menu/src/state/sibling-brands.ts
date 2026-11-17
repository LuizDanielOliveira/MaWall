import type { Store } from "../api";

/** Uma marca irma da MESMA filial (o servidor entrega em `store.siblingBrands`). */
export type SiblingBrand = {
  name: string;
  slug: string;
  logoUrl: string | null;
  tagline: string | null;
  open: boolean;
};

/**
 * AS OUTRAS MARCAS DA MESMA COZINHA, lidas com cuidado.
 *
 * A loja sobe antes do servidor: o campo chega ausente por um tempo, e entao
 * nada aparece (nem o "3 cardapios" da capa). Entrada torta (sem slug, a
 * propria loja repetida) sai daqui, para a capa nunca contar uma marca que a
 * folha nao consegue abrir.
 *
 * Mora fora do `BrandSheet` para a capa poder contar as marcas sem levar a
 * folha inteira no pedaco de entrada: a folha carrega so quando abre.
 */
export function siblingBrandsOf(store: Store): SiblingBrand[] {
  const list = (store as Store & { siblingBrands?: SiblingBrand[] | null }).siblingBrands;
  if (!Array.isArray(list)) return [];
  return list.filter((brand) => brand && typeof brand.slug === "string" && brand.slug && brand.slug !== store.slug && typeof brand.name === "string");
}
