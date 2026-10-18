import type { AuthUser, BranchSettings } from "./api";
export type SettingsDraft = {
  [K in keyof BranchSettings]?: BranchSettings[K] | null;
};
export type SettingsEditSession = {
  baseline: BranchSettings;
  draft: SettingsDraft;
};
export type ScopedSettingsDraft = {
  scope: string | null;
  session: SettingsEditSession | null;
};
export function settingsDraftScope(
  user: AuthUser | null,
  sessionEpoch?: number,
): string | null;
export function readScopedSettingsDraft(
  state: ScopedSettingsDraft,
  scope: string | null,
): SettingsEditSession | null;
export function updateScopedSettingsDraft(
  state: ScopedSettingsDraft,
  scope: string | null,
  update:
    | SettingsEditSession
    | null
    | ((current: SettingsEditSession | null) => SettingsEditSession | null),
): ScopedSettingsDraft;
export function acknowledgeSettingsDraftSave(
  current: SettingsEditSession | null,
  submitted: Partial<BranchSettings>,
  updated: BranchSettings,
): SettingsEditSession | null;

/** O rascunho fora da arvore do React: sobrevive a remontagem do app. */
export const settingsDraftStore: {
  read: () => ScopedSettingsDraft;
  subscribe: (listener: () => void) => () => void;
  adopt: (scope: string | null) => void;
  update: (
    scope: string | null,
    update:
      | SettingsEditSession
      | null
      | ((current: SettingsEditSession | null) => SettingsEditSession | null),
  ) => void;
  clear: () => void;
};
export function useSettingsDraftSession(
  scope: string | null,
): [
  SettingsEditSession | null,
  (
    update:
      | SettingsEditSession
      | null
      | ((current: SettingsEditSession | null) => SettingsEditSession | null),
  ) => void,
];
