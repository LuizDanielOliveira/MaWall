import type { ModifierGroup } from "../../lib/api";

/** Match the explicit public builder roles before exposing a new composition. */
export function explicitBuilderGroupsReady(groups: ModifierGroup[]) {
  const active = groups.filter((group) => group.isActive);
  const halves = active.filter((group) => group.builderRole === "HALVES");
  const sizes = active.filter((group) => group.builderRole === "SIZE");
  return (
    halves.length === 1 &&
    sizes.length <= 1 &&
    halves.every(
      (group) =>
        group.isRequired &&
        group.minSelected === 1 &&
        group.maxSelected === 2 &&
        group.pricingMode === "MAX_OF_SELECTED",
    ) &&
    sizes.every(
      (group) =>
        group.isRequired &&
        group.minSelected === 1 &&
        group.maxSelected === 1 &&
        (group.pricingMode ?? "ADDITIVE") === "ADDITIVE" &&
        group.modifiers
          .filter((option) => option.isActive)
          .every((option) => {
            const multiplier = option.priceMultiplierBps ?? 10000;
            return (
              Number.isInteger(multiplier) &&
              multiplier >= 2500 &&
              multiplier <= 100000
            );
          }),
    ) &&
    active.every(
      (group) =>
        !group.isRequired ||
        group.modifiers.filter((option) => option.isActive).length >=
          Math.max(1, group.minSelected),
    )
  );
}
