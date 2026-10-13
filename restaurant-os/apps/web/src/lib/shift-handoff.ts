import type { ChargeAttentionKind } from "./api";

/** Mirrors the bounded transport in shifts/handoff/handoff.types.ts. */
export const HANDOFF_PERMISSIONS = ["shift.view", "shift.manage", "bill.view", "cash_register.view", "bill.payment.register", "delivery.view", "kitchen.queue.view"];
export const HANDOFF_DOMAINS = ["money", "delivery", "production"] as const;
export type HandoffDomainKey = typeof HANDOFF_DOMAINS[number];
export type HandoffDestination = { section: "billing" | "cash" | "delivery" | "kitchen" | "reports"; entityId?: string; entity?: "delivery" | "incident"; report?: "gateway"; attention?: ChargeAttentionKind };
export type HandoffItem = { id: string; label: string; status: string; sourceRef: string; destination: HandoffDestination; responsible: { kind: "role" | "user" | "station" | "courier"; ref: string } };
export type HandoffDomain = { key: HandoffDomainKey; status: "known" | "unknown"; reason: null | "limit" | "unavailable"; sources: string[]; items: HandoffItem[] };
export type HandoffSnapshot = { schemaVersion: 1; observedAt: string; freshUntil: string; version: string; domains: HandoffDomain[] };
export type HandoffNote = { domain: HandoffDomainKey; text: string; sourceRef?: string };
export type HandoffReceiptSummary = { id: string; createdAt: string; expiresAt: string; createdBy: string; receivedAt: string | null; receivedBy: string | null; status: "pending" | "received" | "expired" };
export type HandoffReceipt = HandoffReceiptSummary & { schemaVersion: 1; snapshot: HandoffSnapshot; notes: HandoffNote[]; currentVersion: string; changedSinceSnapshot: boolean; snapshotFresh: boolean; retentionUntil: string };
export type HandoffContext = { schemaVersion: 1; snapshot: HandoffSnapshot; recentReceipts: HandoffReceiptSummary[] };
export function handoffSnapshotReady(snapshot: HandoffSnapshot | null, now: number): boolean {
  return Boolean(snapshot && snapshot.schemaVersion === 1 && /^[a-f0-9]{64}$/.test(snapshot.version) &&
    Date.parse(snapshot.observedAt) <= now && Date.parse(snapshot.freshUntil) > now &&
    HANDOFF_DOMAINS.every(key => snapshot.domains.find(d => d.key === key)?.status === "known"));
}
export function handoffDestinationValid(target: HandoffDestination): boolean {
  return Boolean((target.entityId ? target.entityId.length <= 120 : target.section === "delivery") &&
    ["billing", "cash", "delivery", "kitchen", "reports"].includes(target.section) &&
    (target.section !== "delivery" || !target.entity || ["delivery", "incident"].includes(target.entity)) &&
    (target.section !== "reports" || target.report === "gateway"));
}
