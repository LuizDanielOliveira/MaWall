import { apiFetch } from "./api";
import type { RuntimeSchema } from "./http-contract";

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;
export type OutboxDispositionScope = {
  tenantId: string;
  branchId: string;
  eventIds: string[];
};
type NoEffects = {
  classification: "SUPERSEDED_NOTIFICATION";
  providerMoneyMovement: false;
  brokerPublishes: 0;
  financialRecordsChanged: false;
};
export type OutboxDispositionEvent = {
  id: string;
  eventType: "payment.refund.requested" | "payment.refund.dead_lettered";
  status: "DEAD_LETTER" | "PENDING";
  attempts: number;
  createdAt: string;
  updatedAt: string;
  availableAt: string;
  lastError: string | null;
  envelopeSha256: string;
};
export type OutboxDispositionProof = {
  refundIntentId: string;
  requestedEventId: string;
  deadLetterEventId: string;
  closureEventId: string;
  closureAuditId: string;
  inboxReceiptId: string;
  evidenceKind: "OPERATOR_NO_CAPTURE" | "OWNER_ATTESTATION";
  refund: {
    status: "SUCCEEDED";
    outcome: "NOT_CAPTURED";
    completedAt: string;
    providerRefundedCents: 0;
    updatedAt: string;
  };
  charge: {
    id: string;
    status: string;
    paidAt: null;
    settledAt: null;
    updatedAt: string;
  };
  audit: { action: string; actor: string; createdAt: string; sha256: string };
  closure: { publishedAt: string; sha256: string };
  inbox: {
    consumer: string;
    eventId: string;
    envelopeHash: string;
    processedAt: string;
  };
  ownerStatementSha256?: string;
  providerRead?: false;
};
export type OutboxDispositionPreview = OutboxDispositionScope &
  NoEffects & {
    schema: "mawall-outbox-notification-disposition/1";
    batchDigest: string;
    confirmation: string;
    events: OutboxDispositionEvent[];
    pairs: OutboxDispositionProof[];
  };
export type OutboxDispositionCommand = OutboxDispositionScope & {
  batchDigest: string;
  confirmation: string;
  changeRecordId: string;
  changeRecordSha256: string;
  reason: string;
};
export type OutboxDispositionReceipt = NoEffects & {
  commandId: string;
  batchDigest: string;
  eventIds: string[];
  disposed: number;
};

function requireValue(condition: unknown): asserts condition {
  if (!condition) throw new Error("Invalid outbox disposition contract");
}
function record(value: unknown): Record<string, unknown> {
  requireValue(
    value !== null && typeof value === "object" && !Array.isArray(value),
  );
  return value as Record<string, unknown>;
}
function text(value: unknown, max = 400): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= max;
}
function uuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}
function hash(value: unknown): value is string {
  return typeof value === "string" && SHA256.test(value);
}
function instant(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^\d{4}-\d\d-\d\dT.*Z$/.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}
function sameIds(value: unknown, expected: string[]) {
  return (
    Array.isArray(value) &&
    value.length === expected.length &&
    value.every(uuid) &&
    new Set(value).size === value.length &&
    [...value].sort().every((id, index) => id === [...expected].sort()[index])
  );
}
export function validOutboxDispositionScope(
  scope: OutboxDispositionScope,
): boolean {
  return (
    uuid(scope.tenantId) &&
    uuid(scope.branchId) &&
    Array.isArray(scope.eventIds) &&
    scope.eventIds.length >= 2 &&
    scope.eventIds.length <= 16 &&
    scope.eventIds.length % 2 === 0 &&
    scope.eventIds.every(uuid) &&
    new Set(scope.eventIds.map((id) => id.toLowerCase())).size ===
      scope.eventIds.length
  );
}
/** Exact IDs only: no listing, wildcard expansion, age filters or discovery. */
export function parseOutboxDispositionScope(
  tenantId: string,
  branchId: string,
  ids: string,
): OutboxDispositionScope | null {
  const scope = {
    tenantId: tenantId.trim().toLowerCase(),
    branchId: branchId.trim().toLowerCase(),
    eventIds: ids
      .trim()
      .split(/[\s,;]+/)
      .map((id) => id.toLowerCase())
      .sort(),
  };
  return validOutboxDispositionScope(scope) ? scope : null;
}
export function validOutboxDispositionApproval(
  value: Pick<
    OutboxDispositionCommand,
    "changeRecordId" | "changeRecordSha256" | "reason"
  >,
): boolean {
  return (
    text(value.changeRecordId, 120) &&
    value.changeRecordId.trim().length >= 8 &&
    hash(value.changeRecordSha256) &&
    text(value.reason, 400) &&
    value.reason.trim().length >= 8
  );
}
function noEffects(value: Record<string, unknown>) {
  requireValue(
    value.classification === "SUPERSEDED_NOTIFICATION" &&
      value.providerMoneyMovement === false &&
      value.brokerPublishes === 0 &&
      value.financialRecordsChanged === false,
  );
}
function expectedConfirmation(scope: OutboxDispositionScope, digest: string) {
  return `SUPERSEDE:OUTBOX:${scope.tenantId}:${scope.branchId}:${digest}`;
}

/** Bind successful JSON to this exact request; malformed/other-scope data cannot authorize apply. */
export function outboxPreviewSchema(
  scope: OutboxDispositionScope,
): RuntimeSchema<OutboxDispositionPreview> {
  return {
    id: "outbox-notification-disposition-preview/1",
    parse(value) {
      const data = record(value);
      noEffects(data);
      requireValue(
        data.schema === "mawall-outbox-notification-disposition/1" &&
          data.tenantId === scope.tenantId &&
          data.branchId === scope.branchId &&
          sameIds(data.eventIds, scope.eventIds) &&
          hash(data.batchDigest) &&
          data.confirmation === expectedConfirmation(scope, data.batchDigest),
      );
      requireValue(
        Array.isArray(data.events) &&
          data.events.length === scope.eventIds.length,
      );
      const events = data.events.map(record);
      requireValue(
        sameIds(
          events.map((event) => event.id),
          scope.eventIds,
        ),
      );
      for (const event of events) {
        requireValue(
          (event.eventType === "payment.refund.requested" &&
            event.status === "DEAD_LETTER" &&
            event.attempts === 10) ||
            (event.eventType === "payment.refund.dead_lettered" &&
              event.status === "PENDING" &&
              event.attempts === 0),
        );
        requireValue(
          instant(event.createdAt) &&
            instant(event.updatedAt) &&
            instant(event.availableAt) &&
            (event.lastError === null || typeof event.lastError === "string") &&
            hash(event.envelopeSha256),
        );
      }
      requireValue(
        Array.isArray(data.pairs) &&
          data.pairs.length === scope.eventIds.length / 2,
      );
      const paired: string[] = [];
      for (const entry of data.pairs) {
        const pair = record(entry);
        requireValue(
          [
            pair.refundIntentId,
            pair.requestedEventId,
            pair.deadLetterEventId,
            pair.closureEventId,
            pair.closureAuditId,
            pair.inboxReceiptId,
          ].every(uuid),
        );
        requireValue(
          events.some(
            (event) =>
              event.id === pair.requestedEventId &&
              event.eventType === "payment.refund.requested",
          ) &&
            events.some(
              (event) =>
                event.id === pair.deadLetterEventId &&
                event.eventType === "payment.refund.dead_lettered",
            ),
        );
        paired.push(
          pair.requestedEventId as string,
          pair.deadLetterEventId as string,
        );
        const refund = record(pair.refund),
          charge = record(pair.charge),
          audit = record(pair.audit);
        const closure = record(pair.closure),
          inbox = record(pair.inbox);
        requireValue(
          refund.status === "SUCCEEDED" &&
            refund.outcome === "NOT_CAPTURED" &&
            refund.providerRefundedCents === 0 &&
            instant(refund.completedAt) &&
            instant(refund.updatedAt),
        );
        requireValue(
          uuid(charge.id) &&
            text(charge.status) &&
            charge.paidAt === null &&
            charge.settledAt === null &&
            instant(charge.updatedAt),
        );
        requireValue(
          text(audit.action) &&
            text(audit.actor) &&
            audit.actor.trim().length > 0 &&
            instant(audit.createdAt) &&
            hash(audit.sha256),
        );
        requireValue(instant(closure.publishedAt) && hash(closure.sha256));
        // EventStore identity may differ from the Outbox delivery ID.
        requireValue(
          text(inbox.consumer) &&
            typeof inbox.eventId === "string" &&
            /^[A-Za-z0-9][A-Za-z0-9._:-]{0,191}$/.test(inbox.eventId) &&
            hash(inbox.envelopeHash) &&
            instant(inbox.processedAt),
        );
        requireValue(
          pair.evidenceKind === "OPERATOR_NO_CAPTURE" ||
            (pair.evidenceKind === "OWNER_ATTESTATION" &&
              hash(pair.ownerStatementSha256) &&
              pair.providerRead === false),
        );
      }
      requireValue(sameIds(paired, scope.eventIds));
      return data as OutboxDispositionPreview;
    },
  };
}

export function outboxReceiptSchema(
  command: OutboxDispositionCommand,
): RuntimeSchema<OutboxDispositionReceipt> {
  return {
    id: "outbox-notification-disposition-receipt/1",
    parse(value) {
      const data = record(value);
      noEffects(data);
      requireValue(
        uuid(data.commandId) &&
          data.batchDigest === command.batchDigest &&
          sameIds(data.eventIds, command.eventIds) &&
          data.disposed === command.eventIds.length,
      );
      return data as OutboxDispositionReceipt;
    },
  };
}
export const outboxNotificationDispositionApi = {
  preview(token: string, scope: OutboxDispositionScope, signal: AbortSignal) {
    requireValue(validOutboxDispositionScope(scope));
    return apiFetch<OutboxDispositionPreview>(
      "/platform/outbox/notifications/preview",
      {
        token,
        method: "POST",
        body: scope,
        signal,
        schema: outboxPreviewSchema(scope),
      },
    );
  },
  dispose(
    token: string,
    command: OutboxDispositionCommand,
    idempotencyKey: string,
    signal: AbortSignal,
  ) {
    requireValue(
      validOutboxDispositionScope(command) &&
        validOutboxDispositionApproval(command) &&
        hash(command.batchDigest) &&
        command.confirmation ===
          expectedConfirmation(command, command.batchDigest) &&
        /^[A-Za-z0-9._:-]{8,200}$/.test(idempotencyKey),
    );
    return apiFetch<OutboxDispositionReceipt>(
      "/platform/outbox/notifications/dispose",
      {
        token,
        method: "POST",
        body: command,
        idempotencyKey,
        signal,
        schema: outboxReceiptSchema(command),
      },
    );
  },
};
