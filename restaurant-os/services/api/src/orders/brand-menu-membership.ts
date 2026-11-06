/**
 * O PRODUTO ENTRA NA MARCA PELA CATEGORIA — a regra do servidor, igual a do
 * painel (`productInBrand`, apps/web/src/lib/brand-lens-scope.ts) e a da
 * vitrine da marca (`category.brands: { some: { brandId } }`).
 *
 * Ate 06/11/2026 so o painel recortava a grade de produtos pela marca ativa;
 * `DirectOrderService.create` conferia que a MARCA era da filial e aceitava
 * qualquer produto da filial em pedido de marca. Um corpo montado a mao vendia
 * numa marca de cardapio proprio o original da operacao (ou a copia dela em
 * outra marca), e o dia da marca, o relatorio por marca e o estoque por marca
 * ficavam errados sem ninguem avisar. Achado da revisao independente do PR
 * #499. O sentido inverso — a copia da marca vendida SEM marca — continua
 * possivel pela lente "Todas as marcas" do painel, que oferece tudo e manda o
 * pedido sem marca: escolha da tela, fora desta regra.
 *
 * Produto sem categoria so a loja principal vende: numa marca ele fica de fora,
 * como no painel.
 */
export type BrandMenuProduct = {
  id: string;
  name: string;
  categoryId: string | null;
};

export function productsOutsideBrandMenu<T extends BrandMenuProduct>(
  products: readonly T[],
  linkedCategoryIds: ReadonlySet<string>,
): T[] {
  return products.filter(
    (product) =>
      product.categoryId === null || !linkedCategoryIds.has(product.categoryId),
  );
}

/**
 * O nome como cabe numa frase de celular: ate 24 caracteres, sem os sinais
 * que o painel le como diagnostico tecnico (`operator-error.ts` descarta
 * frases com colchetes, chaves, sinais de menor/maior e "/x/y").
 */
const NAME_MAX = 24;
function shortName(name: string): string {
  const clean = name
    .replace(/[{}[\]<>]/g, '')
    .replace(/\//g, ' / ')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > NAME_MAX
    ? `${clean.slice(0, NAME_MAX - 1).trimEnd()}…`
    : clean;
}

/**
 * A frase para o operador: diz QUAL produto e o que fazer, em ate duas
 * linhas de celular (360-390 px, ~45 caracteres por linha). Com mais de um
 * produto fora, nomeia o primeiro na ordem da sacola e conta o resto.
 */
export function brandMenuRefusal(outside: readonly BrandMenuProduct[]): string {
  const first = `“${shortName(outside[0]?.name ?? '')}”`;
  if (outside.length <= 1) {
    return `${first} não é desta marca: troque de loja ou ligue a categoria.`;
  }
  return `${first} e mais ${outside.length - 1} não são desta marca: troque de loja.`;
}
