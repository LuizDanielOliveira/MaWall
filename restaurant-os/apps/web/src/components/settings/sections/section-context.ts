import { createContext, useContext, type ReactNode } from "react";

export const SPECIAL_SETTINGS_SECTIONS = [
  "personal-security",
  "personalization",
  "alert-delivery",
  "payment-account",
  "fiscal",
  "sinapse-arrival",
  "users",
  "subscription",
] as const;

export type SpecialSettingsSection = (typeof SPECIAL_SETTINGS_SECTIONS)[number];

export type SpecialSettingsTabProps = {
  sectionId: SpecialSettingsSection;
  token: string | null;
  canManage: boolean;
  canManageTenant?: boolean;
  canViewUsers?: boolean;
  canManageUsers?: boolean;
  canViewRoles?: boolean;
  canManageRoles?: boolean;
  settingsNav?: ReactNode;
  sessionScope?: string | null;
  draftElsewhere?: boolean;
  onLocalDraftChange?: (dirty: boolean) => void;
};

export const SpecialSettingsContext =
  createContext<SpecialSettingsTabProps | null>(null);

export function useSpecialSettings(): SpecialSettingsTabProps {
  const value = useContext(SpecialSettingsContext);
  if (!value) throw new Error("SETTINGS_SECTION_CONTEXT_MISSING");
  return value;
}

export function isSpecialSettingsSection(
  value: string,
): value is SpecialSettingsSection {
  return SPECIAL_SETTINGS_SECTIONS.some((section) => section === value);
}

/** The callback is only a request to open the task. The existing panel rereads
 * the authenticated server status before claiming a successful link. */
export function specialInitialTask(
  section: SpecialSettingsSection,
  search: string,
): string | null {
  return section === "payment-account" &&
    new URLSearchParams(search).has("mercadopago")
    ? "account"
    : null;
}
