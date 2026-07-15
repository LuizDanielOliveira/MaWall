-- Onda 3: bind every connection, run and ingested record to the adapter
-- contract that produced it. Version 1 is the compatibility value for the
-- read-only adapters introduced in this wave.
ALTER TABLE "IntegrationConnection"
  ADD COLUMN "adapterVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "executionRevision" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "reconciliationRevision" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "webhookSecretRef" TEXT,
  ADD COLUMN "webhookSignatureVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "webhookSecretRevision" INTEGER NOT NULL DEFAULT 0;

UPDATE "IntegrationConnection"
SET "webhookSecretRef" = NULLIF("config"->>'webhookSecretRef', ''),
    "webhookSignatureVersion" = CASE
      WHEN "config"->>'webhookSignatureVersion' ~ '^[1-9][0-9]{0,8}$'
        THEN ("config"->>'webhookSignatureVersion')::INTEGER
      ELSE 1
    END,
    "webhookSecretRevision" = CASE
      WHEN NULLIF("config"->>'webhookSecretRef', '') IS NULL THEN 0
      ELSE 1
    END,
    "config" = CASE
      WHEN "config" IS NULL THEN NULL
      ELSE "config" - 'webhookSecretRef' - 'webhookSignatureVersion' - 'webhookSecretScopeVersion'
    END;

ALTER TABLE "IntegrationConnection"
  ADD COLUMN "reconciliationInvalidatedAt" TIMESTAMP(3);

ALTER TABLE "IntegrationSyncRun"
  ADD COLUMN "adapterVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "executionRevision" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "IntegrationWebhookReceipt"
  ADD COLUMN "adapterVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "executionRevision" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "webhookSecretRevision" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "IntegrationWebhookReceipt_adapterVersion_check"
    CHECK ("adapterVersion" > 0),
  ADD CONSTRAINT "IntegrationWebhookReceipt_executionRevision_check"
    CHECK ("executionRevision" > 0),
  ADD CONSTRAINT "IntegrationWebhookReceipt_secretRevision_check"
    CHECK ("webhookSecretRevision" >= 0);

UPDATE "IntegrationWebhookReceipt" AS receipt
SET "adapterVersion" = connection."adapterVersion",
    "executionRevision" = connection."executionRevision",
    "webhookSecretRevision" = connection."webhookSecretRevision"
FROM "IntegrationConnection" AS connection
WHERE connection."id" = receipt."connectionId";

DROP INDEX "IntegrationWebhookReceipt_connectionId_providerEventId_key";

CREATE UNIQUE INDEX "IntegrationWebhookReceipt_revision_event_key"
  ON "IntegrationWebhookReceipt"(
    "connectionId",
    "adapterVersion",
    "executionRevision",
    "webhookSecretRevision",
    "providerEventId"
  );

CREATE INDEX "IntegrationWebhookReceipt_connection_contract_secret_idx"
  ON "IntegrationWebhookReceipt"(
    "connectionId",
    "adapterVersion",
    "executionRevision",
    "webhookSecretRevision"
  );

ALTER TABLE "IntegrationSyncRun"
  ADD COLUMN "replayFromStart" BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE "IntegrationSyncRun"
  ADD COLUMN "pagesProcessed" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "sourceExhausted" BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN "discarded" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "tombstoned" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "watermarkAfter" TIMESTAMP(3),
  ADD COLUMN "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD CONSTRAINT "IntegrationSyncRun_pagesProcessed_check"
    CHECK ("pagesProcessed" >= 0),
  ADD CONSTRAINT "IntegrationSyncRun_tombstoned_check"
    CHECK ("tombstoned" >= 0),
  ADD CONSTRAINT "IntegrationSyncRun_discarded_check"
    CHECK ("discarded" >= 0);

ALTER TABLE "IntegrationExternalRecord"
  ADD COLUMN "adapterVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "executionRevision" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "sourceStream" TEXT NOT NULL DEFAULT 'legacy',
  ADD COLUMN "committedAt" TIMESTAMP(3);

-- Historical rows predate staging and are already authoritative.
UPDATE "IntegrationExternalRecord"
SET "committedAt" = "ingestedAt"
WHERE "committedAt" IS NULL;

ALTER TABLE "FiscalDocumentMirror"
  ADD COLUMN "adapterVersion" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "executionRevision" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "FiscalDocumentMirror_adapterVersion_check"
    CHECK ("adapterVersion" > 0),
  ADD CONSTRAINT "FiscalDocumentMirror_executionRevision_check"
    CHECK ("executionRevision" > 0);

ALTER TABLE "IntegrationMapping"
  ADD COLUMN "executionRevision" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "archivedAt" TIMESTAMP(3),
  ADD COLUMN "archivedBy" TEXT,
  ADD COLUMN "archiveReason" TEXT,
  ADD CONSTRAINT "IntegrationMapping_executionRevision_check"
    CHECK ("executionRevision" > 0),
  ADD CONSTRAINT "IntegrationMapping_archive_state_check"
    CHECK (
      ("archivedAt" IS NULL AND "archivedBy" IS NULL AND "archiveReason" IS NULL)
      OR (
        "archivedAt" IS NOT NULL
        AND "archiveReason" IS NOT NULL
        AND char_length(BTRIM("archiveReason")) BETWEEN 3 AND 191
      )
    ),
  ADD CONSTRAINT "IntegrationMapping_local_target_type_check"
    CHECK (
      ("externalEntityType" = 'PRODUCT'::"IntegrationEntityType" AND "localEntityType" = 'Product')
      OR ("externalEntityType" = 'ORDER'::"IntegrationEntityType" AND "localEntityType" = 'Order')
      OR ("externalEntityType" = 'ORDER_ITEM'::"IntegrationEntityType" AND "localEntityType" = 'OrderItem')
      OR ("externalEntityType" = 'PAYMENT'::"IntegrationEntityType" AND "localEntityType" = 'ExternalPaymentRecord')
    );

ALTER TABLE "IntegrationReconciliationIssue"
  ADD COLUMN "executionRevision" INTEGER NOT NULL DEFAULT 1,
  ADD CONSTRAINT "IntegrationReconciliationIssue_executionRevision_check"
    CHECK ("executionRevision" > 0);

DROP INDEX "IntegrationMapping_external_key";
DROP INDEX "IntegrationMapping_local_key";
DROP INDEX "IntegrationMapping_tenantId_branchId_localEntityType_idx";
DROP INDEX "IntegrationReconciliationIssue_connectionId_issueKey_key";
DROP INDEX "IntegrationReconciliationIssue_tenant_branch_status_severity_idx";

CREATE UNIQUE INDEX "IntegrationMapping_external_revision_key"
  ON "IntegrationMapping"("connectionId", "executionRevision", "externalEntityType", "externalId")
  WHERE "archivedAt" IS NULL;
CREATE UNIQUE INDEX "IntegrationMapping_local_revision_key"
  ON "IntegrationMapping"("connectionId", "executionRevision", "localEntityType", "localEntityId")
  WHERE "archivedAt" IS NULL;
CREATE INDEX "IntegrationMapping_external_revision_lookup_idx"
  ON "IntegrationMapping"("connectionId", "executionRevision", "externalEntityType", "externalId");
CREATE INDEX "IntegrationMapping_local_revision_lookup_idx"
  ON "IntegrationMapping"("connectionId", "executionRevision", "localEntityType", "localEntityId");
CREATE INDEX "IntegrationMapping_tenant_branch_revision_local_idx"
  ON "IntegrationMapping"("tenantId", "branchId", "executionRevision", "localEntityType");
CREATE INDEX "IntegrationMapping_connection_revision_archived_idx"
  ON "IntegrationMapping"("connectionId", "executionRevision", "archivedAt");
CREATE UNIQUE INDEX "IntegrationReconciliationIssue_revision_key"
  ON "IntegrationReconciliationIssue"("connectionId", "executionRevision", "issueKey");
CREATE INDEX "IntegrationReconciliationIssue_tenant_branch_revision_status_idx"
  ON "IntegrationReconciliationIssue"("tenantId", "branchId", "executionRevision", "status", "severity");

ALTER TABLE "IntegrationConnection"
  ADD CONSTRAINT "IntegrationConnection_adapterVersion_check"
  CHECK ("adapterVersion" > 0),
  ADD CONSTRAINT "IntegrationConnection_executionRevision_check"
  CHECK ("executionRevision" > 0),
  ADD CONSTRAINT "IntegrationConnection_reconciliationRevision_check"
  CHECK ("reconciliationRevision" > 0),
  ADD CONSTRAINT "IntegrationConnection_webhookSignatureVersion_check"
  CHECK ("webhookSignatureVersion" > 0),
  ADD CONSTRAINT "IntegrationConnection_webhookSecretRevision_check"
  CHECK ("webhookSecretRevision" >= 0);

ALTER TABLE "IntegrationSyncRun"
  ADD CONSTRAINT "IntegrationSyncRun_adapterVersion_check"
  CHECK ("adapterVersion" > 0),
  ADD CONSTRAINT "IntegrationSyncRun_executionRevision_check"
  CHECK ("executionRevision" > 0);

ALTER TABLE "IntegrationExternalRecord"
  ADD CONSTRAINT "IntegrationExternalRecord_adapterVersion_check"
  CHECK ("adapterVersion" > 0),
  ADD CONSTRAINT "IntegrationExternalRecord_executionRevision_check"
  CHECK ("executionRevision" > 0),
  ADD CONSTRAINT "IntegrationExternalRecord_sourceStream_check"
  CHECK ("sourceStream" ~ '^[a-z][a-z0-9-]{0,63}$');

ALTER TABLE "IntegrationExternalRecord"
  ADD CONSTRAINT "IntegrationExternalRecord_delete_timestamp_check"
  CHECK ("operation" <> 'DELETE'::"IntegrationRecordOperation" OR "sourceUpdatedAt" IS NOT NULL);

CREATE INDEX "IntegrationExternalRecord_connection_adapterVersion_idx"
  ON "IntegrationExternalRecord"("connectionId", "adapterVersion", "executionRevision", "ingestedAt");

CREATE INDEX "IntegrationExternalRecord_connection_contract_stream_idx"
  ON "IntegrationExternalRecord"("connectionId", "adapterVersion", "executionRevision", "sourceStream");

CREATE INDEX "IntegrationExternalRecord_connection_contract_committed_idx"
  ON "IntegrationExternalRecord"("connectionId", "adapterVersion", "executionRevision", "committedAt");

-- A connection can be upgraded while immutable historical runs keep the old
-- contract. Enforce the version when a run is created, without making history
-- depend on the connection's mutable current version.
ALTER TABLE "IntegrationExternalRecord"
  DROP CONSTRAINT "IntegrationExternalRecord_syncRun_scope_fkey";

CREATE UNIQUE INDEX "IntegrationSyncRun_scope_contract_revision_key"
  ON "IntegrationSyncRun"("tenantId", "branchId", "connectionId", "id", "adapterVersion", "executionRevision");

CREATE INDEX "IntegrationSyncRun_status_availableAt_idx"
  ON "IntegrationSyncRun"("status", "availableAt");

DROP INDEX "IntegrationExternalRecord_identity_key";

CREATE UNIQUE INDEX "IntegrationExternalRecord_identity_key"
  ON "IntegrationExternalRecord"("connectionId", "entityType", "externalId", "adapterVersion", "executionRevision", "syncRunId", "checksum");

-- PostgreSQL treats NULL values as distinct in ordinary unique indexes. The
-- partial key closes that gap for webhook observations, whose syncRunId is
-- deliberately NULL, while snapshots remain versioned per immutable run.
CREATE UNIQUE INDEX "IntegrationExternalRecord_webhook_identity_key"
  ON "IntegrationExternalRecord"(
    "connectionId",
    "entityType",
    "externalId",
    "adapterVersion",
    "executionRevision",
    "checksum"
  )
  WHERE "syncRunId" IS NULL;

ALTER TABLE "IntegrationExternalRecord"
  ADD CONSTRAINT "IntegrationExternalRecord_syncRun_scope_contract_revision_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId", "syncRunId", "adapterVersion", "executionRevision")
  REFERENCES "IntegrationSyncRun"("tenantId", "branchId", "connectionId", "id", "adapterVersion", "executionRevision")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION enforce_integration_run_adapter_version()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "IntegrationConnection" AS connection
    WHERE connection."tenantId" = NEW."tenantId"
      AND connection."branchId" = NEW."branchId"
      AND connection."id" = NEW."connectionId"
      AND connection."adapterVersion" = NEW."adapterVersion"
      AND connection."executionRevision" = NEW."executionRevision"
  ) THEN
    RAISE EXCEPTION 'integration run adapter version does not match connection'
      USING ERRCODE = '23514',
            CONSTRAINT = 'IntegrationSyncRun_adapter_version_matches_connection_check';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "IntegrationSyncRun_adapter_version_matches_connection_trigger"
BEFORE INSERT OR UPDATE OF "tenantId", "branchId", "connectionId", "adapterVersion", "executionRevision"
ON "IntegrationSyncRun"
FOR EACH ROW
EXECUTE FUNCTION enforce_integration_run_adapter_version();

CREATE OR REPLACE FUNCTION enforce_integration_child_execution_revision()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "IntegrationConnection" AS connection
    WHERE connection."tenantId" = NEW."tenantId"
      AND connection."branchId" = NEW."branchId"
      AND connection."id" = NEW."connectionId"
      AND connection."executionRevision" = NEW."executionRevision"
  ) THEN
    RAISE EXCEPTION 'integration child execution revision does not match connection'
      USING ERRCODE = '23514',
            CONSTRAINT = 'IntegrationChild_execution_revision_matches_connection_check';
  END IF;
  RETURN NEW;
END;
$$;

-- Mapping writes are an operator-controlled boundary. Lock the connection
-- before accepting the revision so a concurrent source change cannot make the
-- validation stale while the row is being inserted. The same boundary also
-- closes the polymorphic local-target edge that Prisma cannot express as one
-- composite foreign key.
CREATE OR REPLACE FUNCTION enforce_integration_mapping_invariants()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM 1
  FROM "IntegrationConnection" AS connection
  WHERE connection."tenantId" = NEW."tenantId"
    AND connection."branchId" = NEW."branchId"
    AND connection."id" = NEW."connectionId"
    AND connection."executionRevision" = NEW."executionRevision"
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'integration mapping execution revision does not match connection'
      USING ERRCODE = '23514',
            CONSTRAINT = 'IntegrationChild_execution_revision_matches_connection_check';
  END IF;

  IF NEW."externalEntityType" = 'PRODUCT'::"IntegrationEntityType" THEN
    IF NEW."localEntityType" <> 'Product' THEN
      RAISE EXCEPTION 'integration mapping target type does not match external entity'
        USING ERRCODE = '23514',
              CONSTRAINT = 'IntegrationMapping_local_target_type_check';
    END IF;
    PERFORM 1 FROM "Product" AS target
    WHERE target."tenantId" = NEW."tenantId"
      AND target."branchId" = NEW."branchId"
      AND target."id" = NEW."localEntityId";
  ELSIF NEW."externalEntityType" = 'ORDER'::"IntegrationEntityType" THEN
    IF NEW."localEntityType" <> 'Order' THEN
      RAISE EXCEPTION 'integration mapping target type does not match external entity'
        USING ERRCODE = '23514',
              CONSTRAINT = 'IntegrationMapping_local_target_type_check';
    END IF;
    PERFORM 1 FROM "Order" AS target
    WHERE target."tenantId" = NEW."tenantId"
      AND target."branchId" = NEW."branchId"
      AND target."id" = NEW."localEntityId";
  ELSIF NEW."externalEntityType" = 'ORDER_ITEM'::"IntegrationEntityType" THEN
    IF NEW."localEntityType" <> 'OrderItem' THEN
      RAISE EXCEPTION 'integration mapping target type does not match external entity'
        USING ERRCODE = '23514',
              CONSTRAINT = 'IntegrationMapping_local_target_type_check';
    END IF;
    PERFORM 1 FROM "OrderItem" AS target
    WHERE target."tenantId" = NEW."tenantId"
      AND target."branchId" = NEW."branchId"
      AND target."id" = NEW."localEntityId";
  ELSIF NEW."externalEntityType" = 'PAYMENT'::"IntegrationEntityType" THEN
    IF NEW."localEntityType" <> 'ExternalPaymentRecord' THEN
      RAISE EXCEPTION 'integration mapping target type does not match external entity'
        USING ERRCODE = '23514',
              CONSTRAINT = 'IntegrationMapping_local_target_type_check';
    END IF;
    PERFORM 1 FROM "ExternalPaymentRecord" AS target
    WHERE target."tenantId" = NEW."tenantId"
      AND target."branchId" = NEW."branchId"
      AND target."id" = NEW."localEntityId";
  ELSE
    RAISE EXCEPTION 'integration mapping external entity has no local target contract'
      USING ERRCODE = '23514',
            CONSTRAINT = 'IntegrationMapping_local_target_type_check';
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'integration mapping local target does not exist in tenant and branch scope'
      USING ERRCODE = '23503',
            CONSTRAINT = 'IntegrationMapping_local_target_scope_check';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "IntegrationMapping_revision_matches_connection_trigger"
BEFORE INSERT OR UPDATE OF
  "tenantId", "branchId", "connectionId", "executionRevision",
  "externalEntityType", "localEntityType", "localEntityId"
ON "IntegrationMapping"
FOR EACH ROW
EXECUTE FUNCTION enforce_integration_mapping_invariants();

CREATE TRIGGER "IntegrationReconciliationIssue_execution_revision_matches_connection_trigger"
BEFORE INSERT OR UPDATE OF "tenantId", "branchId", "connectionId", "executionRevision"
ON "IntegrationReconciliationIssue"
FOR EACH ROW
EXECUTE FUNCTION enforce_integration_child_execution_revision();

-- Validate rows created between the first Onda 3 migration and this hardening
-- migration without firing the reconciliation invalidation triggers, which are
-- installed below.
UPDATE "IntegrationMapping"
SET "localEntityId" = "localEntityId";

CREATE OR REPLACE FUNCTION enforce_integration_webhook_receipt_revision()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "IntegrationConnection" AS connection
    WHERE connection."tenantId" = NEW."tenantId"
      AND connection."branchId" = NEW."branchId"
      AND connection."id" = NEW."connectionId"
      AND connection."adapterVersion" = NEW."adapterVersion"
      AND connection."executionRevision" = NEW."executionRevision"
      AND connection."webhookSecretRevision" = NEW."webhookSecretRevision"
  ) THEN
    RAISE EXCEPTION 'webhook receipt revision does not match connection'
      USING ERRCODE = '23514',
            CONSTRAINT = 'IntegrationWebhookReceipt_revision_matches_connection_check';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "IntegrationWebhookReceipt_revision_matches_connection_trigger"
BEFORE INSERT OR UPDATE ON "IntegrationWebhookReceipt"
FOR EACH ROW
EXECUTE FUNCTION enforce_integration_webhook_receipt_revision();

CREATE OR REPLACE FUNCTION enforce_integration_webhook_record_adapter_version()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."syncRunId" IS NULL AND NOT EXISTS (
    SELECT 1
    FROM "IntegrationConnection" AS connection
    WHERE connection."tenantId" = NEW."tenantId"
      AND connection."branchId" = NEW."branchId"
      AND connection."id" = NEW."connectionId"
      AND connection."adapterVersion" = NEW."adapterVersion"
      AND connection."executionRevision" = NEW."executionRevision"
  ) THEN
    RAISE EXCEPTION 'webhook record adapter version does not match connection'
      USING ERRCODE = '23514',
            CONSTRAINT = 'IntegrationExternalRecord_adapter_version_matches_connection_check';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "IntegrationExternalRecord_contract_matches_connection_trigger"
BEFORE INSERT OR UPDATE OF "tenantId", "branchId", "connectionId", "syncRunId", "adapterVersion", "executionRevision"
ON "IntegrationExternalRecord"
FOR EACH ROW
EXECUTE FUNCTION enforce_integration_webhook_record_adapter_version();

CREATE OR REPLACE FUNCTION enforce_fiscal_mirror_adapter_version()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM "IntegrationConnection" AS connection
    WHERE connection."tenantId" = NEW."tenantId"
      AND connection."branchId" = NEW."branchId"
      AND connection."id" = NEW."connectionId"
      AND connection."adapterVersion" = NEW."adapterVersion"
      AND connection."executionRevision" = NEW."executionRevision"
  ) THEN
    RAISE EXCEPTION 'fiscal mirror adapter version does not match connection'
      USING ERRCODE = '23514',
            CONSTRAINT = 'FiscalDocumentMirror_adapter_version_matches_connection_check';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "FiscalDocumentMirror_adapter_version_matches_connection_trigger"
BEFORE INSERT OR UPDATE OF "tenantId", "branchId", "connectionId", "adapterVersion", "executionRevision"
ON "FiscalDocumentMirror"
FOR EACH ROW
EXECUTE FUNCTION enforce_fiscal_mirror_adapter_version();

CREATE OR REPLACE FUNCTION invalidate_integration_reconciliation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE "IntegrationConnection" AS connection
    SET "reconciliationInvalidatedAt" = CURRENT_TIMESTAMP,
        "reconciliationRevision" = connection."reconciliationRevision" + 1
    WHERE connection."id" = NEW."connectionId"
      AND connection."executionRevision" = NEW."executionRevision";
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE "IntegrationConnection" AS connection
    SET "reconciliationInvalidatedAt" = CURRENT_TIMESTAMP,
        "reconciliationRevision" = connection."reconciliationRevision" + 1
    WHERE connection."id" = OLD."connectionId"
      AND connection."executionRevision" = OLD."executionRevision";
  ELSE
    UPDATE "IntegrationConnection" AS connection
    SET "reconciliationInvalidatedAt" = CURRENT_TIMESTAMP,
        "reconciliationRevision" = connection."reconciliationRevision" + 1
    WHERE (
      connection."id" = NEW."connectionId"
      AND connection."executionRevision" = NEW."executionRevision"
    ) OR (
      connection."id" = OLD."connectionId"
      AND connection."executionRevision" = OLD."executionRevision"
    );
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION invalidate_reconciliation_for_inserted_mappings()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE "IntegrationConnection" AS connection
  SET "reconciliationInvalidatedAt" = CURRENT_TIMESTAMP,
      "reconciliationRevision" = connection."reconciliationRevision" + 1
  WHERE EXISTS (
    SELECT 1
    FROM inserted_mappings AS mapping
    WHERE mapping."connectionId" = connection."id"
      AND mapping."executionRevision" = connection."executionRevision"
  );
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION invalidate_reconciliation_for_updated_mappings()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE "IntegrationConnection" AS connection
  SET "reconciliationInvalidatedAt" = CURRENT_TIMESTAMP,
      "reconciliationRevision" = connection."reconciliationRevision" + 1
  WHERE EXISTS (
    SELECT 1
    FROM updated_mappings AS mapping
    WHERE mapping."connectionId" = connection."id"
      AND mapping."executionRevision" = connection."executionRevision"
  ) OR EXISTS (
    SELECT 1
    FROM previous_mappings AS mapping
    WHERE mapping."connectionId" = connection."id"
      AND mapping."executionRevision" = connection."executionRevision"
  );
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION invalidate_reconciliation_for_deleted_mappings()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE "IntegrationConnection" AS connection
  SET "reconciliationInvalidatedAt" = CURRENT_TIMESTAMP,
      "reconciliationRevision" = connection."reconciliationRevision" + 1
  WHERE EXISTS (
    SELECT 1
    FROM deleted_mappings AS mapping
    WHERE mapping."connectionId" = connection."id"
      AND mapping."executionRevision" = connection."executionRevision"
  );
  RETURN NULL;
END;
$$;

CREATE TRIGGER "IntegrationMapping_insert_invalidate_reconciliation_trigger"
AFTER INSERT ON "IntegrationMapping"
REFERENCING NEW TABLE AS inserted_mappings
FOR EACH STATEMENT
EXECUTE FUNCTION invalidate_reconciliation_for_inserted_mappings();

CREATE TRIGGER "IntegrationMapping_update_invalidate_reconciliation_trigger"
AFTER UPDATE ON "IntegrationMapping"
REFERENCING OLD TABLE AS previous_mappings NEW TABLE AS updated_mappings
FOR EACH STATEMENT
EXECUTE FUNCTION invalidate_reconciliation_for_updated_mappings();

CREATE TRIGGER "IntegrationMapping_delete_invalidate_reconciliation_trigger"
AFTER DELETE ON "IntegrationMapping"
REFERENCING OLD TABLE AS deleted_mappings
FOR EACH STATEMENT
EXECUTE FUNCTION invalidate_reconciliation_for_deleted_mappings();

CREATE TRIGGER "FiscalDocumentMirror_invalidate_reconciliation_trigger"
AFTER INSERT OR UPDATE OR DELETE ON "FiscalDocumentMirror"
FOR EACH ROW EXECUTE FUNCTION invalidate_integration_reconciliation();

CREATE OR REPLACE FUNCTION invalidate_reconciliation_for_inserted_external_records()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE "IntegrationConnection" AS connection
  SET "reconciliationInvalidatedAt" = CURRENT_TIMESTAMP,
      "reconciliationRevision" = connection."reconciliationRevision" + 1
  WHERE EXISTS (
    SELECT 1
    FROM inserted_external_records AS changed
    WHERE changed."connectionId" = connection."id"
      AND changed."adapterVersion" = connection."adapterVersion"
      AND changed."executionRevision" = connection."executionRevision"
      AND changed."committedAt" IS NOT NULL
  );
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION invalidate_reconciliation_for_updated_external_records()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE "IntegrationConnection" AS connection
  SET "reconciliationInvalidatedAt" = CURRENT_TIMESTAMP,
      "reconciliationRevision" = connection."reconciliationRevision" + 1
  WHERE EXISTS (
    SELECT 1
    FROM updated_external_records AS changed
    WHERE changed."connectionId" = connection."id"
      AND changed."adapterVersion" = connection."adapterVersion"
      AND changed."executionRevision" = connection."executionRevision"
      AND changed."committedAt" IS NOT NULL
  ) OR EXISTS (
    SELECT 1
    FROM previous_external_records AS changed
    WHERE changed."connectionId" = connection."id"
      AND changed."adapterVersion" = connection."adapterVersion"
      AND changed."executionRevision" = connection."executionRevision"
      AND changed."committedAt" IS NOT NULL
  );
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION invalidate_reconciliation_for_deleted_external_records()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  UPDATE "IntegrationConnection" AS connection
  SET "reconciliationInvalidatedAt" = CURRENT_TIMESTAMP,
      "reconciliationRevision" = connection."reconciliationRevision" + 1
  WHERE EXISTS (
    SELECT 1
    FROM deleted_external_records AS changed
    WHERE changed."connectionId" = connection."id"
      AND changed."adapterVersion" = connection."adapterVersion"
      AND changed."executionRevision" = connection."executionRevision"
      AND changed."committedAt" IS NOT NULL
  );
  RETURN NULL;
END;
$$;

CREATE TRIGGER "IntegrationExternalRecord_insert_invalidate_reconciliation_trigger"
AFTER INSERT ON "IntegrationExternalRecord"
REFERENCING NEW TABLE AS inserted_external_records
FOR EACH STATEMENT
EXECUTE FUNCTION invalidate_reconciliation_for_inserted_external_records();

CREATE TRIGGER "IntegrationExternalRecord_update_invalidate_reconciliation_trigger"
AFTER UPDATE ON "IntegrationExternalRecord"
REFERENCING OLD TABLE AS previous_external_records NEW TABLE AS updated_external_records
FOR EACH STATEMENT
EXECUTE FUNCTION invalidate_reconciliation_for_updated_external_records();

CREATE TRIGGER "IntegrationExternalRecord_delete_invalidate_reconciliation_trigger"
AFTER DELETE ON "IntegrationExternalRecord"
REFERENCING OLD TABLE AS deleted_external_records
FOR EACH STATEMENT
EXECUTE FUNCTION invalidate_reconciliation_for_deleted_external_records();

CREATE OR REPLACE FUNCTION invalidate_reconciliation_for_changed_target()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  local_type TEXT;
BEGIN
  local_type := CASE TG_TABLE_NAME
    WHEN 'Product' THEN 'Product'
    WHEN 'Order' THEN 'Order'
    WHEN 'OrderItem' THEN 'OrderItem'
    WHEN 'ExternalPaymentRecord' THEN 'ExternalPaymentRecord'
  END;
  UPDATE "IntegrationConnection" AS connection
  SET "reconciliationInvalidatedAt" = CURRENT_TIMESTAMP,
      "reconciliationRevision" = connection."reconciliationRevision" + 1
  WHERE connection."tenantId" = OLD."tenantId"
    AND connection."branchId" = OLD."branchId"
    AND EXISTS (
    SELECT 1
    FROM "IntegrationMapping" AS mapping
    WHERE mapping."connectionId" = connection."id"
      AND mapping."tenantId" = OLD."tenantId"
      AND mapping."branchId" = OLD."branchId"
      AND mapping."executionRevision" = connection."executionRevision"
      AND mapping."archivedAt" IS NULL
      AND mapping."localEntityType" = local_type
      AND mapping."localEntityId" = OLD."id"
  );
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION integration_source_config(input JSONB)
RETURNS JSONB
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN input IS NULL THEN 'null'::JSONB
    WHEN jsonb_typeof(input) = 'object' THEN input - ARRAY[
      'syncPageSize',
      'syncMaxPages',
      'syncMaxItems',
      'syncMaxWallClockMs',
      'syncPullTimeoutMs',
      'syncLeaseMs',
      'webhookSecretRef',
      'webhookSignatureVersion',
      'webhookSecretScopeVersion'
    ]::TEXT[]
    ELSE input
  END
$$;

CREATE OR REPLACE FUNCTION advance_integration_connection_revisions()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."adapterVersion" IS DISTINCT FROM OLD."adapterVersion"
     OR integration_source_config(NEW."config") IS DISTINCT FROM integration_source_config(OLD."config")
     OR NEW."secretRef" IS DISTINCT FROM OLD."secretRef"
     OR NEW."externalAccountRef" IS DISTINCT FROM OLD."externalAccountRef" THEN
    NEW."executionRevision" := OLD."executionRevision" + 1;
    NEW."reconciliationInvalidatedAt" := CURRENT_TIMESTAMP;
    NEW."reconciliationRevision" := OLD."reconciliationRevision" + 1;
    IF NEW."status" NOT IN (
      'PAUSED'::"IntegrationConnectionStatus",
      'DISCONNECTED'::"IntegrationConnectionStatus"
    ) THEN
      NEW."status" := 'DRAFT'::"IntegrationConnectionStatus";
      NEW."lastErrorCode" := 'INTEGRATION_SOURCE_REVALIDATION_REQUIRED';
    END IF;

    UPDATE "IntegrationSyncRun"
    SET "status" = 'FAILED'::"IntegrationSyncRunStatus",
        "errorCode" = 'INTEGRATION_CONNECTION_REVISION_MISMATCH',
        "errorMessage" = 'A fonte mudou antes da conclusao da execucao.',
        "finishedAt" = CURRENT_TIMESTAMP,
        "leaseToken" = NULL,
        "leaseUntil" = NULL
    WHERE "connectionId" = OLD."id"
      AND "status" IN (
        'PENDING'::"IntegrationSyncRunStatus",
        'RUNNING'::"IntegrationSyncRunStatus"
      );

    UPDATE "IntegrationSyncCursor"
    SET "cursor" = NULL,
        "watermark" = NULL,
        "version" = "version" + 1,
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "connectionId" = OLD."id";

    UPDATE "IntegrationWebhookReceipt"
    SET "status" = 'FAILED',
        "errorCode" = 'INTEGRATION_CONNECTION_REVISION_MISMATCH',
        "leaseToken" = NULL,
        "leaseUntil" = NULL,
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "connectionId" = OLD."id"
      AND "status" = 'PROCESSING';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "IntegrationConnection_advance_revisions_trigger"
BEFORE UPDATE OF "adapterVersion", "config", "secretRef", "externalAccountRef"
ON "IntegrationConnection"
FOR EACH ROW EXECUTE FUNCTION advance_integration_connection_revisions();

CREATE OR REPLACE FUNCTION advance_integration_webhook_secret_revision()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."webhookSecretRef" IS DISTINCT FROM OLD."webhookSecretRef"
     OR NEW."webhookSignatureVersion" IS DISTINCT FROM OLD."webhookSignatureVersion" THEN
    UPDATE "IntegrationWebhookReceipt"
    SET "status" = 'FAILED',
        "errorCode" = 'INTEGRATION_WEBHOOK_SECRET_ROTATED',
        "leaseToken" = NULL,
        "leaseUntil" = NULL,
        "updatedAt" = CURRENT_TIMESTAMP
    WHERE "connectionId" = OLD."id"
      AND "status" = 'PROCESSING';
    NEW."webhookSecretRevision" := OLD."webhookSecretRevision" + 1;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "IntegrationConnection_advance_webhook_secret_revision_trigger"
BEFORE UPDATE OF "webhookSecretRef", "webhookSignatureVersion"
ON "IntegrationConnection"
FOR EACH ROW EXECUTE FUNCTION advance_integration_webhook_secret_revision();

CREATE OR REPLACE FUNCTION cleanup_staged_records_after_source_change()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW."executionRevision" IS DISTINCT FROM OLD."executionRevision" THEN
    DELETE FROM "IntegrationExternalRecord"
    WHERE "connectionId" = NEW."id"
      AND "committedAt" IS NULL
      AND "executionRevision" < NEW."executionRevision";
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "IntegrationConnection_cleanup_staged_records_trigger"
AFTER UPDATE OF "adapterVersion", "config", "secretRef", "externalAccountRef"
ON "IntegrationConnection"
FOR EACH ROW EXECUTE FUNCTION cleanup_staged_records_after_source_change();

CREATE TABLE "IntegrationReconciliationAssessment" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "adapterVersion" INTEGER NOT NULL,
  "executionRevision" INTEGER NOT NULL,
  "observedReconciliationRevision" INTEGER NOT NULL,
  "baselineRunId" TEXT,
  "baselineComplete" BOOLEAN NOT NULL,
  "baselineManifest" JSONB NOT NULL,
  "totalExternalIdentities" INTEGER NOT NULL,
  "reconciled" INTEGER NOT NULL,
  "missing" INTEGER NOT NULL,
  "drifted" INTEGER NOT NULL,
  "coverageBasisPoints" INTEGER NOT NULL,
  "fiscalTotal" INTEGER NOT NULL,
  "fiscalReconciled" INTEGER NOT NULL,
  "fiscalCoverageBasisPoints" INTEGER NOT NULL,
  "sampleSufficient" BOOLEAN NOT NULL,
  "fiscalSampleSufficient" BOOLEAN NOT NULL,
  "gatePassed" BOOLEAN NOT NULL,
  "sourceFingerprint" TEXT NOT NULL,
  "sourceMaxIngestedAt" TIMESTAMP(3),
  "evaluatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "IntegrationReconciliationAssessment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "IntegrationReconciliationAssessment_adapter_version_check" CHECK ("adapterVersion" > 0),
  CONSTRAINT "IntegrationReconciliationAssessment_counts_check" CHECK (
    "totalExternalIdentities" >= 0 AND "reconciled" >= 0 AND
    "missing" >= 0 AND "drifted" >= 0 AND
    "reconciled" <= "totalExternalIdentities" AND
    "fiscalTotal" >= 0 AND "fiscalReconciled" >= 0 AND
    "fiscalReconciled" <= "fiscalTotal"
  ),
  CONSTRAINT "IntegrationReconciliationAssessment_coverage_check" CHECK (
    "coverageBasisPoints" BETWEEN 0 AND 10000 AND
    "fiscalCoverageBasisPoints" BETWEEN 0 AND 10000
  ),
  CONSTRAINT "IntegrationReconciliationAssessment_fingerprint_check" CHECK (length("sourceFingerprint") = 64)
);

ALTER TABLE "IntegrationReconciliationAssessment"
  ADD CONSTRAINT "IntegrationReconciliationAssessment_execution_revision_check"
    CHECK ("executionRevision" > 0),
  ADD CONSTRAINT "IntegrationReconciliationAssessment_revision_check"
    CHECK ("observedReconciliationRevision" > 0);

CREATE INDEX "IntegrationReconciliationAssessment_tenant_branch_evaluated_idx"
  ON "IntegrationReconciliationAssessment"("tenantId", "branchId", "evaluatedAt");

CREATE INDEX "IntegrationReconciliationAssessment_connection_evaluated_idx"
  ON "IntegrationReconciliationAssessment"("connectionId", "evaluatedAt");

ALTER TABLE "IntegrationReconciliationAssessment"
  ADD CONSTRAINT "IntegrationReconciliationAssessment_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId")
  REFERENCES "IntegrationConnection"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION prevent_integration_reconciliation_assessment_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'integration reconciliation assessments are immutable'
    USING ERRCODE = '55000';
END;
$$;

CREATE TRIGGER "IntegrationReconciliationAssessment_immutable_trigger"
BEFORE UPDATE ON "IntegrationReconciliationAssessment"
FOR EACH ROW
EXECUTE FUNCTION prevent_integration_reconciliation_assessment_update();

-- Keep the executable tenant-isolation contract able to prove every critical
-- ownership and revision invariant from migration history.
ALTER TABLE "IntegrationReconciliationAssessment"
  VALIDATE CONSTRAINT "IntegrationReconciliationAssessment_scope_fkey";
ALTER TABLE "IntegrationConnection"
  VALIDATE CONSTRAINT "IntegrationConnection_executionRevision_check";
ALTER TABLE "IntegrationConnection"
  VALIDATE CONSTRAINT "IntegrationConnection_reconciliationRevision_check";
ALTER TABLE "IntegrationSyncRun"
  VALIDATE CONSTRAINT "IntegrationSyncRun_executionRevision_check";
ALTER TABLE "IntegrationSyncRun"
  VALIDATE CONSTRAINT "IntegrationSyncRun_discarded_check";
ALTER TABLE "IntegrationExternalRecord"
  VALIDATE CONSTRAINT "IntegrationExternalRecord_executionRevision_check";
ALTER TABLE "IntegrationExternalRecord"
  VALIDATE CONSTRAINT "IntegrationExternalRecord_sourceStream_check";
ALTER TABLE "IntegrationMapping"
  VALIDATE CONSTRAINT "IntegrationMapping_executionRevision_check";
ALTER TABLE "IntegrationMapping"
  VALIDATE CONSTRAINT "IntegrationMapping_archive_state_check";
ALTER TABLE "IntegrationMapping"
  VALIDATE CONSTRAINT "IntegrationMapping_local_target_type_check";
ALTER TABLE "IntegrationReconciliationIssue"
  VALIDATE CONSTRAINT "IntegrationReconciliationIssue_executionRevision_check";
ALTER TABLE "IntegrationReconciliationAssessment"
  VALIDATE CONSTRAINT "IntegrationReconciliationAssessment_execution_revision_check";
ALTER TABLE "IntegrationReconciliationAssessment"
  VALIDATE CONSTRAINT "IntegrationReconciliationAssessment_revision_check";
ALTER TABLE "IntegrationWebhookReceipt"
  VALIDATE CONSTRAINT "IntegrationWebhookReceipt_adapterVersion_check";
ALTER TABLE "IntegrationWebhookReceipt"
  VALIDATE CONSTRAINT "IntegrationWebhookReceipt_executionRevision_check";
ALTER TABLE "IntegrationWebhookReceipt"
  VALIDATE CONSTRAINT "IntegrationWebhookReceipt_secretRevision_check";
