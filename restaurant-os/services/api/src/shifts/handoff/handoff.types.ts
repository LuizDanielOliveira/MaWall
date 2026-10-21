/** Transport contract for an operational receipt; never an execution queue. */
export const HANDOFF_PERMISSIONS = [
  'shift.view',
  'shift.manage',
  'bill.view',
  'cash_register.view',
  'bill.payment.register',
  'delivery.view',
  'kitchen.queue.view',
] as const;
export const HANDOFF_DOMAINS = ['money', 'delivery', 'production'] as const;
export type HandoffDomainKey = (typeof HANDOFF_DOMAINS)[number];
export const HANDOFF_FRESH_MS = 5 * 60_000;
export const HANDOFF_RECEIVE_TTL_MS = 24 * 60 * 60_000;
export const HANDOFF_RETENTION_DAYS = 30;
export type HandoffDestination = {
  section: 'billing' | 'cash' | 'delivery' | 'kitchen' | 'reports';
  /** Only delivery's general incident panel may omit an entity. */
  entityId?: string;
  /** Delivery panel must distinguish a delivery from an incident. */
  entity?: 'delivery' | 'incident';
  report?: 'gateway';
  attention?:
    | 'SETTLE_BLOCKED'
    | 'AMOUNT_UNVERIFIED'
    | 'REFUND_IN_FLIGHT'
    | 'REFUND_DEAD_LETTER'
    | 'TERMINAL_REVIEW'
    | 'TERMINAL_LATE_PAYMENT'
    | 'DISPUTE';
};
export type HandoffItem = {
  id: string;
  label: string;
  status: string;
  sourceRef: string;
  destination: HandoffDestination;
  responsible: { kind: 'role' | 'user' | 'courier' | 'station'; ref: string };
};
export type HandoffDomain = {
  key: HandoffDomainKey;
  status: 'known' | 'unknown';
  reason: null | 'limit' | 'unavailable';
  sources: string[];
  items: HandoffItem[];
};
export type HandoffSnapshot = {
  schemaVersion: 1;
  observedAt: string;
  freshUntil: string;
  version: string;
  domains: HandoffDomain[];
};
export type HandoffNote = {
  domain: HandoffDomainKey;
  text: string;
  sourceRef?: string;
};
export type HandoffReceiptSummary = {
  id: string;
  createdAt: string;
  expiresAt: string;
  createdBy: string;
  receivedAt: string | null;
  receivedBy: string | null;
  status: 'pending' | 'received' | 'expired';
};
export type HandoffReceipt = HandoffReceiptSummary & {
  schemaVersion: 1;
  snapshot: HandoffSnapshot;
  notes: HandoffNote[];
  currentVersion: string;
  changedSinceSnapshot: boolean;
  snapshotFresh: boolean;
  retentionUntil: string;
};
export type HandoffContext = {
  schemaVersion: 1;
  snapshot: HandoffSnapshot;
  recentReceipts: HandoffReceiptSummary[];
};
