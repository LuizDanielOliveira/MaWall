import type {
  IntegrationAuthorityPolicy,
  IntegrationConnection,
  IntegrationProductLinks,
} from "./api";

export type IfoodPilotStepKey =
  "store" | "authorization" | "authority" | "menu" | "release" | "orders";

export type IfoodPilotStepState =
  "done" | "current" | "blocked" | "waiting" | "todo" | "unknown";

export type IfoodPilotStepOwner = "you" | "store" | "mawall" | "auto";

export type IfoodPilotStep = {
  key: IfoodPilotStepKey;
  owner: IfoodPilotStepOwner;
  /** Chaves relativas a `integrations.center.onboarding`. */
  title: string;
  hint: string;
  state: IfoodPilotStepState;
  values: {
    at?: string;
    code?: string;
    count?: number;
    linked?: number;
    total?: number;
  };
};

export const PILOT_SYNC_FRESH_MS: number;

export function ifoodPilotJourney(input: {
  connection: IntegrationConnection;
  check?: { ok: boolean; revision: number; code?: string | null } | null;
  authority?: IntegrationAuthorityPolicy;
  links?: IntegrationProductLinks;
  ordersPilot?: boolean;
  now?: number;
}): {
  steps: IfoodPilotStep[];
  done: number;
  total: number;
  next: IfoodPilotStepKey | null;
};
