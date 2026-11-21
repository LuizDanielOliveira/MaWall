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
  registered?: boolean;
}): OwnerPushState;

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

export type OwnerPushIntent = { endpoint: string; key: string };
export function pushIntent(
  memo: OwnerPushIntent | null,
  endpoint: string,
  makeKey: () => string,
): OwnerPushIntent;
