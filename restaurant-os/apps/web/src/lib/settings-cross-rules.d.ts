import type { BranchSettings } from "./api";
import type { SettingGroupId } from "../components/settings/settings.config";

export type SettingsCrossRuleId =
  | "criticalBelowLate"
  | "noShowBelowTolerance"
  | "negativeStockVsBlock"
  | "autoPrintKitchenWithoutPrint"
  | "autoPrintBarWithoutPrint";

export type SettingsCrossRule = {
  id: SettingsCrossRuleId;
  group: SettingGroupId;
  fields: readonly (keyof BranchSettings)[];
  violated: (values: Partial<BranchSettings>) => boolean;
};

export type SettingsRuleViolation = Pick<
  SettingsCrossRule,
  "id" | "group" | "fields"
>;

export const SETTINGS_CROSS_RULES: readonly SettingsCrossRule[];

/** Aceita o rascunho com `null` (campo apagado): numero ausente nao viola. */
export type SettingsValues = { [K in keyof BranchSettings]?: unknown };

export function settingsRuleViolations(
  values: SettingsValues,
): SettingsRuleViolation[];

export type NumberFieldProblem = "empty" | "belowMin" | "aboveMax" | null;

export function numberFieldProblem(
  value: unknown,
  bounds: { min?: number; max?: number },
): NumberFieldProblem;

export function changedSettingKeys<T extends object>(
  draft: { [K in keyof T]?: unknown },
  baseline: T,
): Array<keyof T & string>;

export function settingKeysChangedElsewhere<T extends object>(
  draft: { [K in keyof T]?: unknown },
  baseline: T,
  current: T,
): Array<keyof T & string>;
