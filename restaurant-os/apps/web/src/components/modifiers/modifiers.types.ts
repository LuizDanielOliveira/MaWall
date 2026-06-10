import type { Modifier, ModifierGroup } from "../../lib/api";

export type ModifierSelection = {
  modifierId: string;
  quantity: number;
};

export type ModifierGroupDraft = Pick<
  ModifierGroup,
  | "name"
  | "description"
  | "minSelected"
  | "maxSelected"
  | "isRequired"
  | "isActive"
  | "sortOrder"
>;

export type ModifierDraft = Pick<
  Modifier,
  "name" | "description" | "priceCents" | "isActive" | "sortOrder"
>;
