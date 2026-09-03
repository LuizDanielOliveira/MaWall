import type { EffectiveFeatureFlagsResponse } from "./effective-feature-flags.js";
import type {
  PaymentMethod,
  PaymentTerminalsView,
  TerminalCancelVerdict,
  TerminalChargeView,
} from "./api";

export type PointUnavailableReason =
  | "NO_ACCOUNT_LINKED"
  | "ACCOUNT_REVOKED"
  | "CREDENTIAL_UNREADABLE"
  | "NO_TERMINAL_PAIRED"
  | "TERMINAL_NOT_ACCEPTING"
  | "DISABLED_FOR_BRANCH"
  | "PROVIDER_UNREACHABLE";

export type PointUnavailableAction =
  | "LINK_ACCOUNT"
  | "RETRY"
  | "PAIR_TERMINAL"
  | "ENABLE_REMOTE"
  | "CALL_MANAGER";

export type TerminalPanelSituation =
  | "SEM_CONTA"
  | "SEM_MAQUININHA"
  | "INATIVA"
  | "MODO_AUTONOMO"
  | "PRONTA";

export type TerminalCancelPlan = {
  verdict: TerminalCancelVerdict;
  keepCharge: boolean;
  tone: "success" | "neutral" | "warning";
  messageKey: string;
};

export const POINT_UNAVAILABLE_REASONS: readonly PointUnavailableReason[];
export const POINT_UNAVAILABLE_ACTION: Readonly<
  Record<PointUnavailableReason, PointUnavailableAction>
>;
export const TERMINAL_PANEL_SITUATIONS: readonly TerminalPanelSituation[];

export function canOfferTerminalCharge(
  state: Pick<
    EffectiveFeatureFlagsResponse,
    "releaseCapabilitiesKnown" | "releaseCapabilities"
  >,
): boolean;

export function isTerminalDisabledError(error: unknown): boolean;

export function pointUnavailableReason(
  error: unknown,
): PointUnavailableReason | null;

export function pointUnavailableTextKey(
  surface: "waiter" | "settings",
  reason: PointUnavailableReason | null,
): string | null;

export function terminalChargeIsDead(
  charge: TerminalChargeView | null | undefined,
): boolean;

export function terminalChargeIsLive(
  charge: TerminalChargeView | null | undefined,
): boolean;

export function terminalChargeNeedsPoll(
  charge: TerminalChargeView | null | undefined,
): boolean;

export function terminalCancelPlan(
  verdict: TerminalCancelVerdict | string,
): TerminalCancelPlan;

export function terminalPanelSituation(
  view: PaymentTerminalsView | null | undefined,
): TerminalPanelSituation;

export function terminalChargeMethod(kind: "credit" | "debit"): PaymentMethod;
