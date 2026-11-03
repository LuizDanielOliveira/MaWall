import type { Prisma } from '@prisma/client';

/**
 * O recorte do cardapio de uma conexao. Com marca, so as categorias dela e os
 * produtos delas; sem marca, a filial inteira, como sempre foi.
 */
export function connectionProductScope(
  brandId: string | null | undefined,
): Prisma.ProductWhereInput {
  return brandId ? { category: { brands: { some: { brandId } } } } : {};
}

export function connectionCategoryScope(
  brandId: string | null | undefined,
): Prisma.CategoryWhereInput {
  return brandId ? { brands: { some: { brandId } } } : {};
}
