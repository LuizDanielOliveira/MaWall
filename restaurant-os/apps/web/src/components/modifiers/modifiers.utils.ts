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

export function getSelectedModifiersTotal(
  groups: ModifierGroup[],
  selections: ModifierSelection[],
) {
  const prices = new Map(
    groups.flatMap((group) =>
      group.modifiers.map((modifier) => [modifier.id, modifier.priceCents]),
    ),
  );

  return selections.reduce(
    (total, selection) =>
      total + (prices.get(selection.modifierId) ?? 0) * selection.quantity,
    0,
  );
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
