import type { PlatformIfoodProductionOverview } from "./api";

export const GRANT_MAX_DAYS: number;
export const GRANT_EVIDENCE_MIN: number;
export const GRANT_EVIDENCE_MAX: number;
export const GRANT_WARNING_DAYS: number;

export type GrantRowState =
  "blocked" | "none" | "valid" | "expiring" | "expired" | "stale";

export function grantDefaultExpiryDate(now: Date, days?: number): string;
export function grantExpiryIso(date: string): string;
export function grantDaysLeft(expiresAt: string, now: Date): number;
export function grantRowState(
  connection: Pick<
    PlatformIfoodProductionOverview["connections"][number],
    "identityError" | "grant"
  >,
  now: Date,
): GrantRowState;
