import type { AuthUser } from "./api";

/** Permissao de piso do app de salao. */
export const WAITER_VIEW_PERMISSION: "table.view";

/** Basta UMA destas para o app de salao ter proposito. */
export const WAITER_OPERATION_PERMISSIONS: readonly [
  "table.session.open",
  "order.item.add",
];

export type WaiterDenialReason = "no-permission" | "street-view";

export const WAITER_DENIAL_REASONS: readonly WaiterDenialReason[];

export type WaiterAppAccess = {
  allowed: boolean;
  reason: WaiterDenialReason | null;
};

export function resolveWaiterAppAccess(
  user: Pick<AuthUser, "permissions" | "operationalView"> | null | undefined,
): WaiterAppAccess;

export function canOperateFloorApp(
  user: Pick<AuthUser, "permissions" | "operationalView"> | null | undefined,
): boolean;
