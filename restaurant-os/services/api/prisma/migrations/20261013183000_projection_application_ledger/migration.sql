BEGIN;

-- Additive rollout: never discard views or infer receipts from the old cursor.
ALTER TABLE "ProjectionCheckpoint"
  ADD COLUMN "aggregateTypes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "subscriptionActive" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "generation" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "backfillCursor" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "backfillUntil" BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN "repairRequired" BOOLEAN NOT NULL DEFAULT false;
UPDATE "ProjectionCheckpoint" SET "repairRequired" = true;

CREATE TABLE "ProjectionEventApplication" (
  "projectionName" TEXT NOT NULL,
  "generation" INTEGER NOT NULL,
  "eventId" TEXT NOT NULL,
  "globalSequence" BIGINT NOT NULL,
  "appliedAt" TIMESTAMP(3),
  CONSTRAINT "ProjectionEventApplication_pkey" PRIMARY KEY ("projectionName", "generation", "eventId"),
  CONSTRAINT "ProjectionEventApplication_projectionName_fkey" FOREIGN KEY ("projectionName") REFERENCES "ProjectionCheckpoint"("name") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProjectionEventApplication_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "EventStoreEntry"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ProjectionEventApplication_generation_check" CHECK ("generation" >= 0)
);
CREATE INDEX "ProjectionEventApplication_eventId_idx" ON "ProjectionEventApplication"("eventId");
CREATE INDEX "ProjectionEventApplication_pending_idx" ON "ProjectionEventApplication"("projectionName", "generation", "appliedAt", "globalSequence");

-- Executed in the writer transaction, including legacy/direct SQL inserts.
-- A transaction rollback removes its queue entries as well as the event.
CREATE FUNCTION enqueue_projection_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "ProjectionEventApplication" ("projectionName", "generation", "eventId", "globalSequence")
  SELECT "name", "generation", NEW."id", NEW."globalSequence"
  FROM "ProjectionCheckpoint"
  WHERE "subscriptionActive"
    AND (cardinality("aggregateTypes") = 0 OR NEW."aggregateType" = ANY("aggregateTypes"))
  ON CONFLICT DO NOTHING;
  RETURN NEW;
END;
$$;
CREATE TRIGGER event_store_projection_enqueue AFTER INSERT ON "EventStoreEntry"
FOR EACH ROW EXECUTE FUNCTION enqueue_projection_event();

COMMIT;
