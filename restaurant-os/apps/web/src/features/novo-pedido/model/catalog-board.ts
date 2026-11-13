/*
 * O CARDAPIO EM CARTOES (Comanda viva, prototipo aprovado em 13/11/2026; so
 * de 1280 px para cima). Funcoes puras do que o cartao mostra:
 *
 * - O preco "a partir de" do produto que custa pelas opcoes (`needsFromPrice`,
 *   `fromPrice`), pelo mesmo calculo da montagem.
 * - As etiquetas do cartao pelo detalhe (`cardDetail`): quantas opcoes tem o
 *   grupo principal ("56 sabores", "3 opcoes") e se e meio a meio.
 * - O nome de vitrine sem o sufixo " - 1 ou 2 sabores" (`cardName`) e o
 *   preco curto quando inteiro ("R$ 47", `roundMoney`).
 * - O destacado da busca pula o pausado (`searchHighlight`, `stepHighlight`).
 *
 * Comentario sem acento (catraca de i18n).
 */
import type { ModifierGroup, Product } from "../../../lib/api";
import type { CatalogEntry } from "./catalog-model";
import { fold } from "./catalog-model";
import {
  activeOptions,
  builderGroups,
  groupMax,
  groupMin,
  groupStyle,
  minPizzaPrice,
  pizzaGroups,
  unitPrice,
} from "./builder-model";

/** A categoria do produto (a mesma chave do trilho). */
export const categoryId = (entry: CatalogEntry) =>
  entry.product.category?.id ?? entry.product.categoryId ?? "__none";

/* ------------------------------ o preco ------------------------------ */

const requiredOnList = (product: Product) =>
  (product.modifierGroups ?? []).some((link) => {
    const group = link.modifierGroup;
    return Boolean(group && group.isActive !== false && (group.isRequired || group.minSelected > 0));
  });

/**
 * O produto mostra "a partir de R$ X" (o menor preco possivel) em vez do
 * preco de base: a pizza meio a meio, e todo produto de base zero com grupo
 * obrigatorio (a lista do servidor ja traz o grupo; as opcoes vem no detalhe).
 */
export function needsFromPrice(product: Product) {
  if (product.builderKind === "HALF_AND_HALF") return true;
  return product.priceCents === 0 && requiredOnList(product);
}

/**
 * O menor preco possivel pelo detalhe, pelo mesmo calculo da montagem
 * (`unitPrice`): a pizza pelo `minPizzaPrice`; o resto escolhe, em cada grupo
 * obrigatorio, as opcoes mais baratas no minimo pedido. Grupo obrigatorio sem
 * opcao ativa: o preco de base (a montagem avisa que nao vende).
 */
export function fromPrice(detail: Product): number {
  const groups = builderGroups(detail);
  const pizza = pizzaGroups(detail);
  if (pizza) return minPizzaPrice(detail, groups, pizza);
  const choices: Array<{ modifierId: string; quantity: number }> = [];
  for (const group of groups) {
    const need = groupMin(group);
    if (need < 1) continue;
    const options = activeOptions(group)
      .slice()
      .sort((left, right) => left.priceCents - right.priceCents);
    if (!options.length) return detail.priceCents;
    if (groupStyle(group) === "stepper") {
      choices.push({ modifierId: options[0].id, quantity: Math.min(need, groupMax(group)) });
    } else {
      for (const option of options.slice(0, need)) choices.push({ modifierId: option.id, quantity: 1 });
    }
  }
  return unitPrice(detail, groups as ModifierGroup[], choices);
}

/* ------------------------------ o cartao ------------------------------ */

/** O que o cartao mostra pelo detalhe do produto. */
export type CardDetail = {
  /** O menor preco possivel (`fromPrice`). */
  from: number;
  /** Quantas opcoes a venda tem o grupo principal (0 = nenhum grupo a venda). */
  count: number;
  /** O grupo principal e de sabores ("56 sabores" em vez de "56 opcoes"). */
  flavors: boolean;
  /** Pizza que sai inteira ou meio a meio. */
  halves: boolean;
};

/**
 * As etiquetas do cartao: o grupo principal e o dos sabores da pizza; nos
 * outros, o 1o grupo (os obrigatorios vem primeiro, `builderGroups`).
 */
export function cardDetail(detail: Product): CardDetail {
  const pizza = pizzaGroups(detail);
  const main = pizza ? pizza.halves : builderGroups(detail)[0];
  return {
    from: fromPrice(detail),
    count: main ? activeOptions(main).length : 0,
    flavors: Boolean(pizza) || Boolean(main && /\bsabor/.test(fold(main.name))),
    halves: Boolean(pizza && groupMax(pizza.halves) >= 2),
  };
}

/** O nome de vitrine: sem o " - 1 ou 2 sabores" do cadastro (a etiqueta ja diz). */
export function cardName(name: string) {
  const short = String(name).replace(/\s*\p{Pd}\s*\d+\s+ou\s+\d+\s+sabor(es)?\s*$/iu, "").trim();
  return short || String(name);
}

/** O preco curto: sem os centavos quando inteiro ("R$ 47,00" vira "R$ 47"). */
export function roundMoney(text: string, cents: number) {
  return Math.round(cents) % 100 === 0 ? text.replace(/[.,]00(?=\D*$)/, "") : text;
}

/* ------------------------------ o destacado ------------------------------ */

const sellable = (entry: CatalogEntry | undefined) => Boolean(entry && !entry.unavailable);

/**
 * O destacado da busca pula o pausado: o 1o que vende a partir de `hl`; sem
 * nenhum depois, o 1o que vende; sem nenhum, o 1o da lista (o Enter avisa no
 * lugar que esta pausado).
 */
export function searchHighlight(list: readonly CatalogEntry[], hl: number) {
  if (!list.length) return -1;
  const start = Math.max(0, Math.min(hl, list.length - 1));
  for (let index = start; index < list.length; index += 1) if (sellable(list[index])) return index;
  for (let index = 0; index < start; index += 1) if (sellable(list[index])) return index;
  return 0;
}

/** Seta para baixo/cima na busca: o proximo que vende; no fim, fica. */
export function stepHighlight(list: readonly CatalogEntry[], hl: number, dir: 1 | -1) {
  const from = searchHighlight(list, hl);
  for (let index = from + dir; index >= 0 && index < list.length; index += dir) {
    if (sellable(list[index])) return index;
  }
  return from;
}
