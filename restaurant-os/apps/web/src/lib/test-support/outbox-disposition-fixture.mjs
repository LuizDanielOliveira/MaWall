// Synthetic IDs only; no operational batch or production evidence belongs here.
export const id = (n) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const hash = (letter = "a") => letter.repeat(64);
export const scope = {
  tenantId: id(1),
  branchId: id(2),
  eventIds: [id(3), id(4)],
};
export function previewFixture() {
  const time = "2026-10-20T10:00:00.000Z";
  return {
    ...structuredClone(scope),
    schema: "mawall-outbox-notification-disposition/1",
    classification: "SUPERSEDED_NOTIFICATION",
    batchDigest: hash(),
    confirmation: `SUPERSEDE:OUTBOX:${scope.tenantId}:${scope.branchId}:${hash()}`,
    events: scope.eventIds.map((eventId, index) => ({
      id: eventId,
      eventType:
        index === 0
          ? "payment.refund.requested"
          : "payment.refund.dead_lettered",
      status: index === 0 ? "DEAD_LETTER" : "PENDING",
      attempts: index === 0 ? 10 : 0,
      createdAt: time,
      updatedAt: time,
      availableAt: time,
      lastError: null,
      envelopeSha256: hash("b"),
    })),
    pairs: [
      {
        refundIntentId: id(5),
        requestedEventId: id(3),
        deadLetterEventId: id(4),
        closureEventId: id(6),
        closureAuditId: id(7),
        inboxReceiptId: id(8),
        evidenceKind: "OWNER_ATTESTATION",
        ownerStatementSha256: hash("c"),
        providerRead: false,
        refund: {
          status: "SUCCEEDED",
          outcome: "NOT_CAPTURED",
          completedAt: time,
          providerRefundedCents: 0,
          updatedAt: time,
        },
        charge: {
          id: id(9),
          status: "EXPIRED",
          paidAt: null,
          settledAt: null,
          updatedAt: time,
        },
        audit: {
          action: "refund_intent.owner_attested",
          actor: "refund-dead-letter-disposition",
          createdAt: time,
          sha256: hash("d"),
        },
        closure: { publishedAt: time, sha256: hash("e") },
        // EventStore event identity intentionally differs from delivery/closure ID.
        inbox: {
          consumer: "fixture.realtime-v1",
          eventId: "fixture.event-store:11",
          envelopeHash: hash("f"),
          processedAt: time,
        },
      },
    ],
    providerMoneyMovement: false,
    brokerPublishes: 0,
    financialRecordsChanged: false,
  };
}
export function commandFixture() {
  const preview = previewFixture();
  return {
    ...structuredClone(scope),
    batchDigest: preview.batchDigest,
    confirmation: preview.confirmation,
    changeRecordId: "CHG-FIXTURE-001",
    changeRecordSha256: hash("b"),
    reason: "Approved fixture notifications only",
  };
}
export function receiptFixture() {
  return {
    classification: "SUPERSEDED_NOTIFICATION",
    commandId: id(12),
    batchDigest: hash(),
    eventIds: [...scope.eventIds],
    disposed: 2,
    providerMoneyMovement: false,
    brokerPublishes: 0,
    financialRecordsChanged: false,
  };
}
