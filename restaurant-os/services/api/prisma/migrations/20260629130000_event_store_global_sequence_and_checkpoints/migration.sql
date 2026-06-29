-- Ordem TOTAL do event store: backfill físico das linhas existentes e default
-- via sequence (BIGSERIAL). É o que o projection runner usa para reler o log.
ALTER TABLE "EventStoreEntry" ADD COLUMN "globalSequence" BIGSERIAL NOT NULL;

CREATE UNIQUE INDEX "EventStoreEntry_globalSequence_key"
  ON "EventStoreEntry"("globalSequence");

-- Checkpoint por projeção: até onde (globalSequence) cada read model já aplicou.
CREATE TABLE "ProjectionCheckpoint" (
  "name" TEXT NOT NULL,
  "lastGlobalSeq" BIGINT NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "ProjectionCheckpoint_pkey" PRIMARY KEY ("name")
);

CREATE INDEX "ProjectionCheckpoint_lastGlobalSeq_idx"
  ON "ProjectionCheckpoint"("lastGlobalSeq");
