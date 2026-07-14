-- One-purpose online migration. Its duplicate preflight is in the immediately
-- preceding migration; this file contains no DO/CALL block so Prisma can issue
-- CREATE INDEX CONCURRENTLY outside a PostgreSQL transaction block. The index
-- is migration-owned because Prisma cannot represent partial predicates.

SET lock_timeout = '5s';
SET statement_timeout = '15min';

CREATE UNIQUE INDEX CONCURRENTLY
  "OperationalAlert_active_entity_key"
  ON "OperationalAlert"(
    "tenantId",
    "branchId",
    "type",
    "entity",
    "entityId"
  )
  WHERE "status" IN ('OPEN', 'ACKNOWLEDGED')
    AND "entity" IS NOT NULL
    AND "entityId" IS NOT NULL;
