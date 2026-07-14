-- One-purpose migration: PostgreSQL requires this command outside every
-- transaction block. The nullable stateKey keeps unkeyed history non-unique.
SET lock_timeout = '5s';
SET statement_timeout = '15min';

CREATE UNIQUE INDEX CONCURRENTLY
  "AiInsight_tenantId_branchId_stateKey_key"
  ON "AiInsight"("tenantId", "branchId", "stateKey");
