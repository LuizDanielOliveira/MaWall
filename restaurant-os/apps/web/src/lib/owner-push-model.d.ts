export type OwnerPushState =
  | "checking"
  | "ios-install"
  | "unsupported"
  | "check-failed"
  | "unconfigured"
  | "no-role"
  | "denied"
  | "off"
  | "on"
  | "asking"
  | "busy"
  | "disabling"
  | "dismissed"
  | "error"
  | "off-error";

export type OwnerPushPermission = "default" | "granted" | "denied";

export function isAppleMobile(device?: { userAgent?: string; maxTouchPoints?: number }): boolean;
export function needsIosInstall(device?: {
  userAgent?: string;
  maxTouchPoints?: number;
  standalone?: boolean;
}): boolean;

export function pushStateFromCheck(check: {
  iosNeedsInstall: boolean;
  supported: boolean;
  keyFailed?: boolean;
  configured?: boolean;
  canReceive: boolean;
  permission?: OwnerPushPermission;
  subscribed?: boolean;
  /** `null` = a lista de aparelhos do servidor nao respondeu. */
  registered?: boolean | null;
}): OwnerPushState;

export function pushCheckStillValid(input: { startedAt: number; actions: number; busy: boolean }): boolean;
export function pushNeedsOwnerDestination(state: OwnerPushState): boolean;

export function pushStateAfterEnable(result: {
  permission?: OwnerPushPermission;
  failed?: boolean;
  configured?: boolean;
}): OwnerPushState;

export function pushStateAfterDisable(result: { failed?: boolean }): OwnerPushState;

export type OwnerPushView = {
  toggle: boolean;
  checked: boolean;
  busy: boolean;
  messageKey: string;
  howKey: string | null;
  retry: boolean;
  critical: boolean;
};
export function pushView(state: OwnerPushState): OwnerPushView;

export type OwnerPushSeverity = "CRITICAL" | "WARNING" | "INFO";
export const PUSH_SEVERITIES: readonly OwnerPushSeverity[];
export const DEFAULT_QUIET: { readonly start: number; readonly end: number };

export type OwnerPushPolicy = {
  available: boolean;
  minSeverity: OwnerPushSeverity;
  quietStart: number | null;
  quietEnd: number | null;
};
export function pushPolicyFrom(raw: Record<string, unknown> | null | undefined): OwnerPushPolicy;
export function minutesToClock(minutes: number | null | undefined): string;
export function clockToMinutes(text: string | null | undefined): number | null;

export type OwnerQuietBody = { alertQuietHoursStart: number | null; alertQuietHoursEnd: number | null };
export function quietDraftCheck(draft: { on: boolean; start: string; end: string }):
  | { ok: true; body: OwnerQuietBody }
  | { ok: false; error: "incomplete" | "same" };
export function quietCrossesMidnight(start: number | null | undefined, end: number | null | undefined): boolean;
export function quietHoldsSomething(minSeverity: OwnerPushSeverity): boolean;

export type OwnerPushSettingsFailure = "network" | "forbidden" | "unavailable" | "conflict" | "generic";
export function pushSettingsFailure(status: number): OwnerPushSettingsFailure;

export type OwnerSettingsIntent = { body: string; key: string };
export function settingsIntent(
  memo: OwnerSettingsIntent | null,
  body: Record<string, unknown>,
  makeKey: () => string,
): OwnerSettingsIntent;

export type OwnerPushIntent = { endpoint: string; key: string };
export function pushIntent(
  memo: OwnerPushIntent | null,
  endpoint: string,
  makeKey: () => string,
): OwnerPushIntent;
