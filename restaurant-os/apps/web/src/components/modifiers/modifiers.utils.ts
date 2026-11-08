import { checkedScaleCentsByBps } from "@restaurant-os/money-core";
import type { ModifierGroup, ProductModifierGroup } from "../../lib/api";
import type { ModifierSelection } from "./modifiers.types";
import i18n from "../../i18n";

export function getActiveProductModifierGroups(
  groups: ProductModifierGroup[] = [],
) {
  return groups
    .filter((association) => association.modifierGroup.isActive)
    .map((association) => association.modifierGroup);
}

export function getModifierSelectionError(
  group: ModifierGroup,
  selections: ModifierSelection[],
) {
  const selectedCount = selections
    .filter((selection) =>
      group.modifiers.some(
        (modifier) => modifier.isActive && modifier.id === selection.modifierId,
      ),
    )
    .reduce((total, selection) => total + selection.quantity, 0);
  const minimum = group.isRequired
    ? Math.max(1, group.minSelected)
    : group.minSelected;

  if (selectedCount < minimum) {
    return minimum === 1
      ? i18n.t("modifiers.selection.chooseOne")
      : i18n.t("modifiers.selection.chooseAtLeast", { count: minimum });
  }

  if (selectedCount > group.maxSelected) {
    return i18n.t("modifiers.selection.chooseAtMost", {
      count: group.maxSelected,
    });
  }

  return null;
}

/**
 * Quanto as escolhas somam ao preco do item — a MESMA regra do servidor
 * (`resolveModifiers` em `services/api/src/orders/modifier-selection.ts`).
 *
 * 07/11/2026: esta funcao somava toda opcao marcada e ignorava o
 * `pricingMode` do grupo. Na pizza "1 ou 2 sabores" (`MAX_OF_SELECTED`) o
 * pedido manual mostrava e punha na sacola Alho e Oleo R$ 49 + Calabresa 2
 * R$ 59 = R$ 108, quando a casa cobra so o sabor mais caro (R$ 59), como a
 * loja online. O servidor ja gravava R$ 59; a tela e que cobrava errado.
 *
 * - `ADDITIVE` (o padrao): cada opcao soma o proprio preco vezes a quantidade.
 * - `MAX_OF_SELECTED`: o grupo cobra SO a opcao mais cara, uma vez.
 * - Montador explicito (grupo `HALVES` + grupo `SIZE`): o sabor mais caro e
 *   escalado pelo multiplicador do tamanho escolhido, como no servidor.
 */
export function getSelectedModifiersTotal(
  groups: ModifierGroup[],
  selections: ModifierSelection[],
) {
  const groupOf = new Map<string, ModifierGroup>();
  const priceOf = new Map<string, number>();
  const multiplierOf = new Map<string, number>();
  for (const group of groups) {
    for (const modifier of group.modifiers) {
      groupOf.set(modifier.id, group);
      priceOf.set(modifier.id, modifier.priceCents);
      multiplierOf.set(modifier.id, modifier.priceMultiplierBps ?? 10000);
    }
  }

  const activeGroups = groups.filter((group) => group.isActive !== false);
  const halves = activeGroups.filter((group) => group.builderRole === "HALVES");
  const sizes = activeGroups.filter((group) => group.builderRole === "SIZE");
  const sizeGroup = halves.length === 1 && sizes.length === 1 ? sizes[0] : null;
  const sizeChoice = sizeGroup
    ? selections.find(
        (selection) => groupOf.get(selection.modifierId)?.id === sizeGroup.id,
      )
    : undefined;
  const sizeMultiplier = sizeChoice
    ? (multiplierOf.get(sizeChoice.modifierId) ?? 10000)
    : 10000;

  let total = 0;
  const maxByGroup = new Map<string, number>();
  for (const selection of selections) {
    const group = groupOf.get(selection.modifierId);
    const price = priceOf.get(selection.modifierId) ?? 0;
    if (group?.pricingMode === "MAX_OF_SELECTED") {
      maxByGroup.set(group.id, Math.max(maxByGroup.get(group.id) ?? 0, price));
    } else {
      total += price * selection.quantity;
    }
  }
  for (const [groupId, priciest] of maxByGroup) {
    const scaled =
      sizeGroup && halves[0]?.id === groupId && sizeMultiplier !== 10000
        ? scaleByBasisPoints(priciest, sizeMultiplier)
        : priciest;
    total += scaled;
  }
  return total;
}

/** O preco escalado como o servidor faz; fora da faixa, fica o preco cru. */
function scaleByBasisPoints(cents: number, basisPoints: number) {
  try {
    return checkedScaleCentsByBps(cents, basisPoints);
  } catch {
    return cents;
  }
}

export function groupModifierSnapshots(
  modifiers: Array<{
    id: string;
    groupNameSnapshot: string;
    nameSnapshot: string;
    priceCents: number;
    quantity: number;
  }> = [],
) {
  const grouped = new Map<
    string,
    Array<{
      id: string;
      name: string;
      priceCents: number;
      quantity: number;
    }>
  >();

  for (const modifier of modifiers) {
    const current = grouped.get(modifier.groupNameSnapshot) ?? [];
    current.push({
      id: modifier.id,
      name: modifier.nameSnapshot,
      priceCents: modifier.priceCents,
      quantity: modifier.quantity,
    });
    grouped.set(modifier.groupNameSnapshot, current);
  }

  return [...grouped.entries()].map(([groupName, items]) => ({
    groupName,
    items,
  }));
}
