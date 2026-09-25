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
  state: IfoodPilotStepState;
  detail: {
    via?: "session" | "stored" | "live";
    at?: string | null;
    code?: string;
    kitchen?: boolean;
    linked?: number;
    held?: number;
    total?: number | null;
  };
};

export const IFOOD_PILOT_STEPS: readonly IfoodPilotStepKey[];
export const PILOT_SYNC_FRESH_MS: number;

export function ifoodPilotJourney(input: {
  connection: IntegrationConnection;
  check?: { ok: boolean; revision: number; code?: string | null } | null;
  authority?: IntegrationAuthorityPolicy;
  links?: IntegrationProductLinks;
  now?: number;
}): {
  steps: IfoodPilotStep[];
  done: number;
  total: number;
  next: IfoodPilotStepKey | null;
};
