-- Additive only. No historical notification is changed by this migration.
-- The enum value cannot be removed online. Rollback before first use leaves
-- the unused value/table in place; after first use, keep readers that know it.
SET lock_timeout = '1s';
SET statement_timeout = '10s';
ALTER TYPE "OutboxEventStatus" ADD VALUE IF NOT EXISTS 'SUPERSEDED_NOTIFICATION';

BEGIN;
SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '10s';
-- Preserve every old state invariant; only add the truthful terminal state.
-- No scan under ACCESS EXCLUSIVE: validation is a separate migration/lock.
ALTER TABLE "OutboxEvent" DROP CONSTRAINT "OutboxEvent_state_invariants",
  ADD CONSTRAINT "OutboxEvent_state_invariants" CHECK (
    ("status"::text = 'PROCESSING' AND "lockedAt" IS NOT NULL AND "lockedBy" IS NOT NULL AND "publishedAt" IS NULL)
    OR ("status"::text = 'PUBLISHED' AND "publishedAt" IS NOT NULL AND "lockedAt" IS NULL AND "lockedBy" IS NULL)
    OR ("status"::text IN ('PENDING', 'FAILED', 'DEAD_LETTER', 'SUPERSEDED_NOTIFICATION') AND "publishedAt" IS NULL AND "lockedAt" IS NULL AND "lockedBy" IS NULL)
  ) NOT VALID;
CREATE TABLE "OutboxNotificationDisposition" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "eventId" TEXT NOT NULL UNIQUE,
  "closureEventId" TEXT NOT NULL,
  "commandId" TEXT NOT NULL,
  "batchDigest" TEXT NOT NULL CHECK ("batchDigest" ~ '^[a-f0-9]{64}$'),
  "changeRecordId" TEXT NOT NULL CHECK (char_length(btrim("changeRecordId")) BETWEEN 8 AND 120),
  "changeRecordSha256" TEXT NOT NULL CHECK ("changeRecordSha256" ~ '^[a-f0-9]{64}$'),
  "actorUserId" TEXT NOT NULL CHECK (char_length(btrim("actorUserId")) > 0),
  "reason" TEXT NOT NULL CHECK (char_length(btrim("reason")) BETWEEN 8 AND 400),
  "before" JSONB NOT NULL,
  "closureProof" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "OutboxNotificationDisposition_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "OutboxEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OutboxNotificationDisposition_closureEventId_fkey" FOREIGN KEY ("closureEventId") REFERENCES "OutboxEvent"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OutboxNotificationDisposition_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "OutboxNotificationDisposition_tenantId_branchId_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "OutboxNotificationDisposition_tenantId_branchId_createdAt_idx" ON "OutboxNotificationDisposition"("tenantId", "branchId", "createdAt");
CREATE INDEX "OutboxNotificationDisposition_tenantId_branchId_commandId_idx" ON "OutboxNotificationDisposition"("tenantId", "branchId", "commandId");
CREATE INDEX "OutboxNotificationDisposition_closureEventId_idx" ON "OutboxNotificationDisposition"("closureEventId");

CREATE FUNCTION "guard_outbox_notification_disposition"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'OutboxNotificationDisposition is append-only';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM "OutboxEvent" e WHERE e."id" = NEW."eventId"
      AND e."tenantId" = NEW."tenantId" AND e."branchId" = NEW."branchId"
      AND e."aggregateType" = 'RefundIntent' AND e."topic" = 'restaurant.payments.v1'
      AND (e."metadata"->>'eventStoreEntryId' IS NULL OR e."metadata"->>'eventStoreEntryId' = e."id")
      AND e."publishedAt" IS NULL AND e."lockedAt" IS NULL AND e."lockedBy" IS NULL
      AND ((e."eventType" = 'payment.refund.requested' AND e."status"::text = 'DEAD_LETTER' AND e."attempts" = 10)
        OR (e."eventType" = 'payment.refund.dead_lettered' AND e."status"::text = 'PENDING' AND e."attempts" = 0))
  ) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Outbox disposition scope/state mismatch';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "OutboxNotificationDisposition_insert_guard" BEFORE INSERT ON "OutboxNotificationDisposition" FOR EACH ROW EXECUTE FUNCTION "guard_outbox_notification_disposition"();
CREATE TRIGGER "OutboxNotificationDisposition_append_only" BEFORE UPDATE OR DELETE OR TRUNCATE ON "OutboxNotificationDisposition" FOR EACH STATEMENT EXECUTE FUNCTION "guard_outbox_notification_disposition"();

CREATE FUNCTION "guard_superseded_outbox_envelope"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND OLD."status"::text = 'SUPERSEDED_NOTIFICATION' THEN
    RAISE EXCEPTION USING ERRCODE = '55000', MESSAGE = 'Superseded outbox envelope is immutable';
  END IF;
  IF TG_OP <> 'DELETE' AND NEW."status"::text = 'SUPERSEDED_NOTIFICATION' AND
    (NEW."publishedAt" IS NOT NULL OR NOT EXISTS (
      SELECT 1 FROM "OutboxNotificationDisposition" d WHERE d."eventId" = NEW."id"
        AND d."tenantId" = NEW."tenantId" AND d."branchId" = NEW."branchId"
    )) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Superseded notification requires its durable receipt';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."status"::text = 'SUPERSEDED_NOTIFICATION' AND
    ((to_jsonb(NEW) - 'status' - 'updatedAt') IS DISTINCT FROM (to_jsonb(OLD) - 'status' - 'updatedAt')) THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Disposition must preserve original outbox envelope';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "OutboxEvent_superseded_guard" BEFORE INSERT OR UPDATE OR DELETE ON "OutboxEvent" FOR EACH ROW EXECUTE FUNCTION "guard_superseded_outbox_envelope"();

-- A committed receipt can never describe an event that remained publishable.
CREATE FUNCTION "check_outbox_disposition_commit"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "OutboxEvent" WHERE "id" = NEW."eventId" AND "status"::text = 'SUPERSEDED_NOTIFICATION') THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Disposition receipt and terminal event must commit together';
  END IF;
  RETURN NULL;
END;
$$;
CREATE CONSTRAINT TRIGGER "OutboxNotificationDisposition_terminal_commit" AFTER INSERT ON "OutboxNotificationDisposition"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION "check_outbox_disposition_commit"();

-- Serialize late broker delivery with administrative disposal. The legacy
-- allowlist uses delivery IDs, so this lookup is by the OutboxEvent PK, never
-- a scan over JSON metadata. A late delivery fails closed, it is NOT consumed.
CREATE FUNCTION "guard_disposed_legacy_inbox"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_status TEXT;
BEGIN
  SELECT "status"::text INTO event_status FROM "OutboxEvent"
    WHERE "id" = NEW."eventId" AND "tenantId" = NEW."tenantId"
      AND "branchId" = NEW."branchId" AND "aggregateType" = 'RefundIntent'
      AND "topic" = 'restaurant.payments.v1'
      AND "eventType" IN ('payment.refund.requested', 'payment.refund.dead_lettered')
    FOR KEY SHARE;
  IF event_status = 'SUPERSEDED_NOTIFICATION' THEN
    RAISE EXCEPTION USING ERRCODE = '23514', MESSAGE = 'Late delivery of a superseded notification requires investigation';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "InboxMessage_superseded_legacy_guard" BEFORE INSERT ON "InboxMessage" FOR EACH ROW EXECUTE FUNCTION "guard_disposed_legacy_inbox"();
COMMIT;
RESET lock_timeout;
RESET statement_timeout;
