-- Additive, N/N-1-compatible feature-flag event ledger. Older application
-- versions ignore this table. Use rollback.sql only before the first event.
CREATE TYPE "TenantFeatureFlagKey" AS ENUM (
  'AI_OPENAI_ENABLED',
  'AI_CONVERSATIONS_V2_ENABLED',
  'AI_CONTEXTUAL_DRAWER_ENABLED',
  'INTEGRATION_HUB_V2_ENABLED',
  'HELP_CENTER_ENABLED'
);

CREATE TABLE "TenantFeatureFlagEvent" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "key" "TenantFeatureFlagKey" NOT NULL,
  "beforeEnabled" BOOLEAN NOT NULL,
  "afterEnabled" BOOLEAN NOT NULL,
  "revision" INTEGER NOT NULL,
  "actorId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "TenantFeatureFlagEvent_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "TenantFeatureFlagEvent"
  ADD CONSTRAINT "TenantFeatureFlagEvent_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "TenantFeatureFlagEvent"
  VALIDATE CONSTRAINT "TenantFeatureFlagEvent_tenantId_fkey";

ALTER TABLE "TenantFeatureFlagEvent"
  ADD CONSTRAINT "TenantFeatureFlagEvent_revision_check"
  CHECK ("revision" >= 1) NOT VALID;
ALTER TABLE "TenantFeatureFlagEvent"
  VALIDATE CONSTRAINT "TenantFeatureFlagEvent_revision_check";

ALTER TABLE "TenantFeatureFlagEvent"
  ADD CONSTRAINT "TenantFeatureFlagEvent_actorId_check"
  CHECK (char_length(btrim("actorId")) > 0) NOT VALID;
ALTER TABLE "TenantFeatureFlagEvent"
  VALIDATE CONSTRAINT "TenantFeatureFlagEvent_actorId_check";

ALTER TABLE "TenantFeatureFlagEvent"
  ADD CONSTRAINT "TenantFeatureFlagEvent_reason_check"
  CHECK (char_length(btrim("reason")) BETWEEN 3 AND 500) NOT VALID;
ALTER TABLE "TenantFeatureFlagEvent"
  VALIDATE CONSTRAINT "TenantFeatureFlagEvent_reason_check";

CREATE UNIQUE INDEX "TenantFeatureFlagEvent_scope_revision_key"
  ON "TenantFeatureFlagEvent"("tenantId", "key", "revision");

CREATE FUNCTION "deny_tenant_feature_flag_event_mutation"()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $feature_flag_append_only$
BEGIN
  RAISE EXCEPTION USING
    ERRCODE = '55000',
    MESSAGE = 'TenantFeatureFlagEvent is append-only';
END;
$feature_flag_append_only$;

CREATE TRIGGER "TenantFeatureFlagEvent_append_only"
BEFORE UPDATE OR DELETE OR TRUNCATE ON "TenantFeatureFlagEvent"
FOR EACH STATEMENT
EXECUTE FUNCTION "deny_tenant_feature_flag_event_mutation"();

COMMENT ON TABLE "TenantFeatureFlagEvent" IS
  'Append-only, tenant-scoped source of truth for server feature flags';
