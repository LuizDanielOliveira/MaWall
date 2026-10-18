import {
  BellRing,
  CreditCard,
  FileCheck2,
  FileText,
  Fingerprint,
  Gauge,
  Landmark,
  Palette,
  Route,
  ShieldCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { SpecialSettingsSection } from "./section-context";

export type SpecialTaskId =
  | "authentication"
  | "color"
  | "performance"
  | "notifications"
  | "account"
  | "terminal"
  | "reconciliation"
  | "invoices"
  | "arrival"
  | "team"
  | "plan";

export type SpecialTask = { id: SpecialTaskId; icon: LucideIcon };

/** The breadcrumb uses the same established labels as Settings navigation. */
export const SPECIAL_SECTION_TITLE_KEYS: Record<
  SpecialSettingsSection,
  string
> = {
  "personal-security": "settings.personalSecurityTab",
  personalization: "settings.tabs.personalization",
  "alert-delivery": "settings.tabs.alertDelivery",
  "payment-account": "settings.tabs.paymentAccount",
  fiscal: "settings.tabs.fiscal",
  "sinapse-arrival": "settings.tabs.sinapseArrival",
  users: "settings.usersTab",
  subscription: "settings.subscriptionTab",
};

/** Ordering is intentional: link the receiving account before pairing a
 * terminal, then compare actual settlements. No status is inferred here. */
export const SPECIAL_TASKS: Record<
  SpecialSettingsSection,
  readonly SpecialTask[]
> = {
  "personal-security": [{ id: "authentication", icon: Fingerprint }],
  personalization: [
    { id: "color", icon: Palette },
    { id: "performance", icon: Gauge },
  ],
  "alert-delivery": [{ id: "notifications", icon: BellRing }],
  "payment-account": [
    { id: "account", icon: Landmark },
    { id: "terminal", icon: CreditCard },
    { id: "reconciliation", icon: FileCheck2 },
  ],
  fiscal: [{ id: "invoices", icon: FileText }],
  "sinapse-arrival": [{ id: "arrival", icon: Route }],
  users: [{ id: "team", icon: Users }],
  subscription: [{ id: "plan", icon: ShieldCheck }],
};

export const SPECIAL_GUIDES: Partial<Record<SpecialTaskId, readonly string[]>> =
  {
    authentication: ["auth-recovery"],
    invoices: [
      "fiscal-company",
      "fiscal-certificate",
      "fiscal-csc",
      "fiscal-environment",
      "fiscal-codes",
      "fiscal-archive",
      "fiscal-void",
    ],
    arrival: ["arrival-mode", "arrival-routing"],
    team: ["team-users", "team-roles", "team-flags"],
  };
