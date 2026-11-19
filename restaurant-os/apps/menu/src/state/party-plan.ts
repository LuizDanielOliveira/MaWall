import type { MenuCategory, MenuItem } from '../api';
import { normalize, offerOf, pizzaRailsOf, priceFloorOf, type PizzaRail } from './menu-view.ts';
import { productNameParts } from './product-name.ts';

/**
 * "PARA QUANTAS PESSOAS?" (prototipo v7, 19/11/2026).
 *
 * A casa sugere o pedido pelo tamanho do grupo — a pessoa so confirma. Tudo aqui
 * sai do CARDAPIO PUBLICADO: nenhuma loja, sabor ou preco esta escrito a mao.
 *
 *  - 1 pessoa ...... a broto (quando a categoria da pizza tem a broto par);
 *  - 2 pessoas ..... a grande meio a meio;
 *  - 3 ou 4 ........ o combo de 2 pizzas (o mais pedido, quando o servidor
 *                    manda o ranking; senao, o mais barato);
 *  - 5 ou mais ..... o mesmo combo e mais uma broto doce.
 *
 * Sem a peca que a sugestao precisa, ela nao existe — a tela esconde o botao
 * daquele tamanho. Com menos de duas sugestoes o bloco inteiro some (loja de
 * lanches, por exemplo): uma pergunta com uma resposta so nao e pergunta.
 */
export type PartyKey = '1' | '2' | '4' | '6';
export const PARTY_KEYS: readonly PartyKey[] = ['1', '2', '4', '6'];

export type PartyPlan = {
  key: PartyKey;
  kind: 'small' | 'half' | 'combo' | 'comboSweet';
  /** Nome do combo como a vitrine le (so nos planos de combo). */
  comboName: string | null;
  /** Total de fatias somado das descricoes ("... e 8 fatias"); `null` se o cadastro nao diz. */
  slices: number | null;
  /** O combo veio do ranking de mais pedidos (e nao do "mais barato")? */
  ranked: boolean;
  images: string[];
  priceCents: number;
  /** O preco e piso ("a partir de"), e nao o valor fechado. */
  from: boolean;
  wasCents: number | null;
  /** O produto que o toque abre. */
  target: MenuItem;
};

/** "Pizza com ate 2 sabores e 8 fatias" -> 8. */
export function slicesOf(item: MenuItem | null | undefined): number | null {
  const found = /(\d{1,2})\s*fatias/i.exec(item?.description ?? '');
  return found ? Number(found[1]) : null;
}

function sum(...parts: Array<number | null>): number | null {
  return parts.every((part): part is number => part !== null) ? parts.reduce<number>((total, part) => total + part, 0) : null;
}

function photos(rail: PizzaRail, count: number): string[] {
  // Fotos DIFERENTES: sabores vizinhos as vezes dividem a mesma foto de cadastro,
  // e duas pizzas iguais lado a lado parecem defeito.
  const unique = [...new Set(rail.flavors.filter((flavor) => flavor.available && flavor.imageUrl).map((flavor) => flavor.imageUrl!))];
  return unique.slice(0, count);
}

/** O combo de 2 pizzas da casa: "2 Pizzas ..." no nome, a venda, fora dos montadores. */
function comboOf(categories: readonly MenuCategory[], skip: ReadonlySet<string>): { item: MenuItem; ranked: boolean } | null {
  const combos = categories
    .flatMap((category) => category.items)
    .filter((item) => item.available && !skip.has(item.id) && /^2\s+(super\s+)?pizzas?\b/.test(normalize(item.name)));
  if (!combos.length) return null;
  const ranked = combos.filter((item) => typeof item.popularity === 'number').sort((a, b) => a.popularity! - b.popularity!);
  if (ranked.length) return { item: ranked[0], ranked: true };
  return { item: [...combos].sort((a, b) => priceFloorOf(a).cents - priceFloorOf(b).cents)[0], ranked: false };
}

export function partyPlans(categories: readonly MenuCategory[] | null | undefined): PartyPlan[] {
  if (!categories?.length) return [];
  const rails = categories.flatMap((category) => pizzaRailsOf(category)).filter((rail) => rail.builder.available && rail.flavors.some((flavor) => flavor.available));
  const main = rails.find((rail) => rail.halves) ?? rails[0];
  if (!main) return [];
  const sweet = rails.find((rail) => rail !== main && rail.broto?.available);
  const skip = new Set(rails.flatMap((rail) => [rail.builder.id, rail.broto?.id ?? '']));
  const combo = comboOf(categories, skip);
  const cheapest = (rail: PizzaRail) => Math.min(...rail.flavors.filter((flavor) => flavor.available).map((flavor) => flavor.fromCents));
  const plans: PartyPlan[] = [];

  if (main.broto?.available) {
    plans.push({ key: '1', kind: 'small', comboName: null, slices: slicesOf(main.broto), ranked: false, images: photos(main, 1), priceCents: cheapest(main), from: true, wasCents: null, target: main.broto });
  }
  if (main.halves) {
    plans.push({ key: '2', kind: 'half', comboName: null, slices: slicesOf(main.builder), ranked: false, images: photos(main, 2), priceCents: priceFloorOf(main.builder).cents, from: true, wasCents: null, target: main.builder });
  }
  if (combo) {
    const price = priceFloorOf(combo.item);
    const big = slicesOf(main.builder);
    const comboName = productNameParts(combo.item.name).main;
    plans.push({ key: '4', kind: 'combo', comboName, slices: sum(big, big), ranked: combo.ranked, images: photos(main, 2), priceCents: price.cents, from: price.approximate, wasCents: offerOf(combo.item, price.cents)?.wasCents ?? null, target: combo.item });
    if (sweet?.broto) {
      plans.push({ key: '6', kind: 'comboSweet', comboName, slices: sum(big, big, slicesOf(sweet.broto)), ranked: combo.ranked, images: [...photos(main, 2), ...photos(sweet, 1)], priceCents: price.cents + cheapest(sweet), from: true, wasCents: null, target: combo.item });
    }
  }
  return plans.length >= 2 ? plans : [];
}
