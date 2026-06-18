CREATE TYPE "OutboxEventStatus" AS ENUM (
  'PENDING',
  'PROCESSING',
  'PUBLISHED',
  'FAILED',
  'DEAD_LETTER'
);

CREATE TYPE "IdempotencyKeyStatus" AS ENUM (
  'IN_PROGRESS',
  'COMPLETED',
  'FAILED'
);

CREATE TABLE "EventStoreEntry" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "aggregateType" TEXT NOT NULL,
  "aggregateId" TEXT NOT NULL,
  "aggregateVersion" INTEGER NOT NULL,
  "eventType" TEXT NOT NULL,
  "eventVersion" INTEGER NOT NULL DEFAULT 1,
  "payload" JSONB NOT NULL,
  "metadata" JSONB,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdBy" TEXT,
  "causationId" TEXT,
  "correlationId" TEXT,

  CONSTRAINT "EventStoreEntry_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OutboxEvent" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "aggregateType" TEXT NOT NULL,
  "aggregateId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "eventVersion" INTEGER NOT NULL DEFAULT 1,
  "topic" TEXT NOT NULL,
  "partitionKey" TEXT NOT NULL,
  "payload" JSONB NOT NULL,
  "metadata" JSONB,
  "status" "OutboxEventStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "lastError" TEXT,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedAt" TIMESTAMP(3),
  "lockedBy" TEXT,
  "publishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "OutboxEvent_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "IdempotencyKey" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "scope" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "requestHash" TEXT,
  "status" "IdempotencyKeyStatus" NOT NULL DEFAULT 'IN_PROGRESS',
  "response" JSONB,
  "resourceType" TEXT,
  "resourceId" TEXT,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "lockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "IdempotencyKey_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "EventStoreEntry_aggregateType_aggregateId_aggregateVersion_key"
  ON "EventStoreEntry"("aggregateType", "aggregateId", "aggregateVersion");
CREATE INDEX "EventStoreEntry_tenantId_branchId_idx"
  ON "EventStoreEntry"("tenantId", "branchId");
CREATE INDEX "EventStoreEntry_aggregateType_aggregateId_idx"
  ON "EventStoreEntry"("aggregateType", "aggregateId");
CREATE INDEX "EventStoreEntry_eventType_idx"
  ON "EventStoreEntry"("eventType");
CREATE INDEX "EventStoreEntry_correlationId_idx"
  ON "EventStoreEntry"("correlationId");
CREATE INDEX "EventStoreEntry_occurredAt_idx"
  ON "EventStoreEntry"("occurredAt");

CREATE INDEX "OutboxEvent_status_availableAt_idx"
  ON "OutboxEvent"("status", "availableAt");
CREATE INDEX "OutboxEvent_tenantId_branchId_idx"
  ON "OutboxEvent"("tenantId", "branchId");
CREATE INDEX "OutboxEvent_aggregateType_aggregateId_idx"
  ON "OutboxEvent"("aggregateType", "aggregateId");
CREATE INDEX "OutboxEvent_eventType_idx"
  ON "OutboxEvent"("eventType");
CREATE INDEX "OutboxEvent_topic_idx"
  ON "OutboxEvent"("topic");
CREATE INDEX "OutboxEvent_createdAt_idx"
  ON "OutboxEvent"("createdAt");

CREATE UNIQUE INDEX "IdempotencyKey_tenantId_scope_key_key"
  ON "IdempotencyKey"("tenantId", "scope", "key");
CREATE INDEX "IdempotencyKey_tenantId_branchId_idx"
  ON "IdempotencyKey"("tenantId", "branchId");
CREATE INDEX "IdempotencyKey_status_expiresAt_idx"
  ON "IdempotencyKey"("status", "expiresAt");
CREATE INDEX "IdempotencyKey_resourceType_resourceId_idx"
  ON "IdempotencyKey"("resourceType", "resourceId");

ALTER TABLE "EventStoreEntry"
  ADD CONSTRAINT "EventStoreEntry_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "OutboxEvent"
  ADD CONSTRAINT "OutboxEvent_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "IdempotencyKey"
  ADD CONSTRAINT "IdempotencyKey_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "Branch"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
