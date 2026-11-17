import type { MenuCategory, MenuItem } from "../api.ts";
import { normalize, pizzaRailsOf, type PizzaFlavor } from "./menu-view.ts";

/*
 * A BUSCA DA LOJA 2.0 mora fora de `menu-view` de proposito: `menu-view` vai no
 * pedaco de entrada, e a busca so carrega quando a pessoa digita (SearchScreen
 * e sob demanda). Ver performance-budget.test.mjs.
 */

/**
 * ONDE O TERMO APARECE NO TEXTO ORIGINAL — sem acento e sem caixa.
 *
 * "catupiry" acha "Catupiry" e "acai" acha "Açaí". Devolve o intervalo no
 * texto ORIGINAL (para o destaque cair nas letras certas), ou `null`.
 */
export function matchRange(text: string, term: string): [number, number] | null {
  const query = normalize(term);
  if (!query) return null;
  let folded = '';
  const origin: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const piece = text[index].normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    for (let k = 0; k < piece.length; k += 1) origin.push(index);
    folded += piece;
  }
  const at = folded.indexOf(query);
  if (at < 0) return null;
  return [origin[at], origin[at + query.length - 1] + 1];
}

/** Um grupo de sabores achados pela busca: a categoria (ou a pizza, quando ha duas na mesma). */
export type FlavorHits = { id: string; label: string; builder: MenuItem; flavors: PizzaFlavor[] };

/**
 * A BUSCA NOS SABORES: nome E ingredientes de cada sabor das pizzas
 * montaveis. Quem procura "catupiry" acha o sabor que leva catupiry, mesmo
 * sem "catupiry" no nome. Os que batem pelo NOME vem primeiro; esgotado, no fim.
 */
export function searchFlavors(categories: readonly MenuCategory[], term: string): FlavorHits[] {
  if (!normalize(term)) return [];
  const hits: FlavorHits[] = [];
  for (const category of categories) {
    const rails = pizzaRailsOf(category);
    for (const rail of rails) {
      const byName = (flavor: PizzaFlavor) => (matchRange(flavor.name, term) ? 1 : 0);
      const found = rail.flavors
        .filter((flavor) => byName(flavor) || (flavor.description && matchRange(flavor.description, term)))
        .sort((a, b) => Number(b.available) - Number(a.available) || byName(b) - byName(a));
      if (found.length) hits.push({ id: rail.builder.id, label: rails.length > 1 ? rail.builder.name : category.name, builder: rail.builder, flavors: found });
    }
  }
  return hits;
}
