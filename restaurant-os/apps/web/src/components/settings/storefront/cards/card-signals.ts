import type { Product } from "../../../../lib/api";

/*
 * PEQUENAS LEITURAS compartilhadas pelos blocos e pelos quadros (Aparencia e
 * Cardapio na loja). Moram fora dos arquivos de componente porque arquivo de
 * componente que exporta funcao quebra o recarregamento a quente
 * (`react-refresh/only-export-components`, regra bloqueante do lint).
 */

/** O telefone da loja aparece? (o mesmo corte de 8 digitos da loja) */
export function contactPhoneShown(phone: string | null | undefined): boolean {
  return String(phone ?? "").replace(/\D/g, "").length >= 8;
}

/**
 * A primeira foto de produto do cardapio (de uma categoria, quando pedida):
 * as miniaturas mostram uma foto REAL da loja, nunca uma ilustracao inventada.
 */
export function firstCatalogPhoto(
  products: Product[] | undefined,
  categoryId?: string,
) {
  return (
    products?.find(
      (product) =>
        product.imageUrl && (!categoryId || product.categoryId === categoryId),
    )?.imageUrl ?? null
  );
}
