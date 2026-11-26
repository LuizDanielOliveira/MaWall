import type { ModifierGroup, Product } from "../../../lib/api";
import { compareShowcase } from "./agrupar";

/*
 * COMPLEMENTOS (onda 8): quais grupos a loja mostra, quem usa cada grupo e
 * as regras travadas de cada papel.
 * - Na lente de uma loja, so os grupos ligados a produto dela; em "todas",
 *   todos os grupos da filial.
 * - "Produtos que usam": invertendo os grupos ligados da lista de produtos.
 * - Metades: obrigatorio, de 1 a 2, cobrando o mais caro. Tamanho:
 *   obrigatorio, exatamente 1, somando (a regra de explicitBuilderGroupsReady).
 * Comentario sem acento (catraca de i18n).
 */

export function groupsInScope(
  groupsById: ReadonlyMap<string, ModifierGroup>,
  products: readonly Product[],
  inStore: boolean,
): ModifierGroup[] {
  const all = [...groupsById.values()];
  if (!inStore) return all.sort(compareShowcase);
  const linked = new Set<string>();
  for (const product of products)
    for (const link of product.modifierGroups ?? []) linked.add(link.modifierGroup?.id ?? link.modifierGroupId);
  return all.filter((group) => linked.has(group.id)).sort(compareShowcase);
}

export function usedBy(groupId: string, products: readonly Product[]): Product[] {
  return products
    .filter((product) => (product.modifierGroups ?? []).some((link) => (link.modifierGroup?.id ?? link.modifierGroupId) === groupId))
    .sort(compareShowcase);
}

export const ROLE_RULES = {
  HALVES: { minSelected: 1, maxSelected: 2, isRequired: true, pricingMode: "MAX_OF_SELECTED" },
  SIZE: { minSelected: 1, maxSelected: 1, isRequired: true, pricingMode: "ADDITIVE" },
  STANDARD: {},
} as const;
