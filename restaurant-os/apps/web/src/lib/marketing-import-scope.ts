import type { AuthUser } from "./api";

export type MarketingImportIdentity = Pick<
  AuthUser,
  "id" | "tenantId" | "branchId" | "supportSession"
>;

/** Receipts survive refresh/reload, but never cross actors or support sessions. */
export function marketingImportScope(user: MarketingImportIdentity): string {
  return JSON.stringify([
    "actor-v2",
    user.id,
    user.tenantId,
    user.branchId,
    user.supportSession?.id ?? null,
    user.supportSession?.actorUserId ?? null,
    user.supportSession?.subjectUserId ?? null,
  ]);
}
