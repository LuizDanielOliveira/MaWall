import { foldCommercialSearch } from '../common/commercial-search';

/**
 * O NOME COMPARAVEL de uma opcao: sem acento, sem caixa, espacos colapsados.
 * "Calabresa", " calabresa " e "CALABRESA" sao a mesma opcao; "Muçarela" e
 * "Mucarela" tambem. Nada alem disso: "Calabresa acebolada" e outra opcao.
 */
export function foldOptionName(name: string): string {
  return foldCommercialSearch(name.normalize('NFC').replace(/\s+/g, ' ').trim());
}

/** Lado "compartilhado": tudo o que nao e de uma marca com cardapio proprio. */
export const SHARED_MENU = '__compartilhado';

/**
 * QUAIS GRUPOS FALAM DO MESMO CARDAPIO que o grupo de onde o gesto partiu.
 *
 * Sem marca separada (o caso de quase toda filial), todos os grupos da filial.
 * Com marca separada, cada grupo pertence ao "lado" dos produtos que o usam: o
 * da marca (produto numa categoria dela) ou o compartilhado (o resto). Grupo
 * sem produto nenhum e do compartilhado. Volta todo grupo que tem ao menos um
 * lado em comum com o de origem — um grupo usado pelos dois lados (raro, mas
 * possivel) pertence aos dois, e o gesto de qualquer lado o alcanca.
 *
 * `separatedBrandsOfProduct`: para cada produto numa categoria de marca
 * separada, as marcas separadas dessa categoria. Produto fora do mapa e do
 * lado compartilhado.
 */
export function groupsInSameMenu(input: {
  originGroupId: string;
  groupIds: readonly string[];
  links: ReadonlyArray<{ productId: string; modifierGroupId: string }>;
  separatedBrandsOfProduct: ReadonlyMap<string, readonly string[]>;
}): string[] {
  if (input.separatedBrandsOfProduct.size === 0) return [...input.groupIds];

  const sides = new Map<string, Set<string>>();
  for (const link of input.links) {
    const bucket = sides.get(link.modifierGroupId) ?? new Set<string>();
    const brands = input.separatedBrandsOfProduct.get(link.productId);
    if (brands && brands.length > 0) {
      for (const brand of brands) bucket.add(brand);
    } else {
      bucket.add(SHARED_MENU);
    }
    sides.set(link.modifierGroupId, bucket);
  }
  const sideOf = (groupId: string) =>
    sides.get(groupId) ?? new Set<string>([SHARED_MENU]);

  const origin = sideOf(input.originGroupId);
  return input.groupIds.filter((groupId) =>
    [...sideOf(groupId)].some((side) => origin.has(side)),
  );
}
