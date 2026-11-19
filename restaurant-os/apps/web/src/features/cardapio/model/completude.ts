import type { Product } from "../../../lib/api";

/*
 * O QUE FALTA PARA O PRODUTO ESTAR COMPLETO: preco (ou o preco que vem do
 * sabor), descricao e foto. A ordem e a da frase "Falta preco e foto".
 * Comentario sem acento (catraca de i18n).
 */

export type Missing = "price" | "description" | "photo";

export function missingOf(
  product: Pick<Product, "priceCents" | "description" | "imageUrl">,
  fromPrice: number | null,
): Missing[] {
  const missing: Missing[] = [];
  if (!(product.priceCents > 0) && !(fromPrice !== null && fromPrice > 0)) missing.push("price");
  if (!product.description?.trim()) missing.push("description");
  if (!product.imageUrl?.trim()) missing.push("photo");
  return missing;
}
