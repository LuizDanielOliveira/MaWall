export type WaiterModifierOption = {
  id: string;
  isActive: boolean;
};

export type WaiterModifierGroupShape = {
  id: string;
  name: string;
  isActive: boolean;
  isRequired?: boolean;
  minSelected: number;
  modifiers?: WaiterModifierOption[];
};

export type WaiterProductModifierLink = {
  modifierGroup: WaiterModifierGroupShape;
};

export declare function requiredMinimumOf(
  group: WaiterModifierGroupShape | null | undefined,
): number;

export declare function activeOptionsOf(
  group: WaiterModifierGroupShape | null | undefined,
): WaiterModifierOption[];

export declare function demandsChoice(
  group: WaiterModifierGroupShape | null | undefined,
): boolean;

export declare function blockingModifierGroups(
  productGroups: readonly WaiterProductModifierLink[] | null | undefined,
): string[];

export declare function selectionSatisfiesGroups(
  productGroups: readonly WaiterProductModifierLink[] | null | undefined,
  selectedByGroup: Record<string, string[]> | null | undefined,
): boolean;
