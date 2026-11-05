import type { Prisma } from '@prisma/client';

/**
 * O recorte do cardapio de uma conexao. Com marca, so as categorias dela e os
 * produtos delas; sem marca e a loja principal: tudo, menos o que o dono tirou
 * dela em "Em quais lojas". Produto sem categoria continua na principal.
 */
export function connectionProductScope(
  brandId: string | null | undefined,
): Prisma.ProductWhereInput {
  return brandId
    ? { category: { brands: { some: { brandId } } } }
    : { OR: [{ categoryId: null }, { category: { mainStoreHidden: false } }] };
}

export function connectionCategoryScope(
  brandId: string | null | undefined,
): Prisma.CategoryWhereInput {
  return brandId
    ? { brands: { some: { brandId } } }
    : { mainStoreHidden: false };
}
