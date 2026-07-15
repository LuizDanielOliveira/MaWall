-- Onda 3: commercial control plane, integration gateway, onboarding/impact
-- evidence, and the persistence contract consumed by Partner API/webhooks.
-- This is an additive migration. Existing tenants are assigned LEGACY_FULL so
-- rollout cannot silently remove a capability that was already in use.

BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';
SET LOCAL idle_in_transaction_session_timeout = '2min';

CREATE TYPE "SubscriptionStatus" AS ENUM
  ('TRIAL', 'ACTIVE', 'PAST_DUE', 'SUSPENDED', 'CANCELLED');
CREATE TYPE "UsageReservationStatus" AS ENUM
  ('ACTIVE', 'FINALIZED', 'RELEASED', 'EXPIRED');
CREATE TYPE "IntegrationConnectionStatus" AS ENUM
  ('DRAFT', 'ACTIVE', 'DEGRADED', 'PAUSED', 'DISCONNECTED');
CREATE TYPE "IntegrationMode" AS ENUM
  ('SHADOW_READ_ONLY', 'READ_ONLY');
CREATE TYPE "IntegrationSyncRunStatus" AS ENUM
  ('PENDING', 'RUNNING', 'SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED');
CREATE TYPE "IntegrationEntityType" AS ENUM
  ('PRODUCT', 'ORDER', 'ORDER_ITEM', 'PAYMENT', 'FISCAL_DOCUMENT');
CREATE TYPE "IntegrationRecordOperation" AS ENUM ('UPSERT', 'DELETE');
CREATE TYPE "IntegrationReconciliationStatus" AS ENUM
  ('OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'IGNORED');
CREATE TYPE "FiscalDocumentType" AS ENUM ('NFCE', 'NFE');
CREATE TYPE "FiscalDocumentStatus" AS ENUM
  ('PROCESSING', 'AUTHORIZED', 'CANCELLED', 'DENIED', 'REJECTED', 'UNKNOWN');
CREATE TYPE "OnboardingRunStatus" AS ENUM
  ('NOT_STARTED', 'IN_PROGRESS', 'BLOCKED', 'READY', 'COMPLETED', 'CANCELLED');
CREATE TYPE "OnboardingStepStatus" AS ENUM
  ('PENDING', 'IN_PROGRESS', 'BLOCKED', 'COMPLETED', 'SKIPPED');
CREATE TYPE "PartnerApplicationStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'REVOKED');
CREATE TYPE "WebhookEndpointStatus" AS ENUM ('ACTIVE', 'PAUSED', 'DISABLED');
CREATE TYPE "WebhookDeliveryStatus" AS ENUM
  ('PENDING', 'PROCESSING', 'DELIVERED', 'FAILED', 'DEAD_LETTER');
CREATE TYPE "BillingInvoiceStatus" AS ENUM
  ('DRAFT', 'OPEN', 'PAID', 'VOID', 'UNCOLLECTIBLE');
CREATE TYPE "BillingPaymentStatus" AS ENUM
  ('PENDING', 'SUCCEEDED', 'FAILED', 'REFUNDED');
CREATE TYPE "BillingEventStatus" AS ENUM
  ('RECEIVED', 'PROCESSED', 'FAILED');

CREATE TABLE "Plan" (
  "id" TEXT NOT NULL,
  "code" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Plan_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "Plan_code_key" ON "Plan"("code");

CREATE TABLE "PlanVersion" (
  "id" TEXT NOT NULL,
  "planId" TEXT NOT NULL,
  "version" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'BRL',
  "monthlyPriceCents" INTEGER NOT NULL DEFAULT 0,
  "effectiveAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "retiredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PlanVersion_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlanVersion_price_nonnegative_check" CHECK ("monthlyPriceCents" >= 0),
  CONSTRAINT "PlanVersion_retirement_order_check" CHECK ("retiredAt" IS NULL OR "retiredAt" > "effectiveAt")
);
CREATE UNIQUE INDEX "PlanVersion_planId_version_key" ON "PlanVersion"("planId", "version");
CREATE INDEX "PlanVersion_effectiveAt_retiredAt_idx" ON "PlanVersion"("effectiveAt", "retiredAt");

CREATE TABLE "PlanEntitlement" (
  "id" TEXT NOT NULL,
  "planVersionId" TEXT NOT NULL,
  "capability" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "limit" INTEGER,
  "config" JSONB,
  CONSTRAINT "PlanEntitlement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PlanEntitlement_limit_nonnegative_check" CHECK ("limit" IS NULL OR "limit" >= 0)
);
CREATE UNIQUE INDEX "PlanEntitlement_planVersionId_capability_key"
  ON "PlanEntitlement"("planVersionId", "capability");
CREATE INDEX "PlanEntitlement_capability_idx" ON "PlanEntitlement"("capability");

CREATE TABLE "TenantSubscription" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "planVersionId" TEXT NOT NULL,
  "status" "SubscriptionStatus" NOT NULL DEFAULT 'TRIAL',
  "startsAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "trialEndsAt" TIMESTAMP(3),
  "currentPeriodStart" TIMESTAMP(3) NOT NULL,
  "currentPeriodEnd" TIMESTAMP(3) NOT NULL,
  "graceEndsAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "externalProvider" TEXT,
  "externalReference" TEXT,
  "operationFingerprint" TEXT,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "TenantSubscription_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "TenantSubscription_period_check" CHECK ("currentPeriodEnd" > "currentPeriodStart"),
  CONSTRAINT "TenantSubscription_fingerprint_check" CHECK ("operationFingerprint" IS NULL OR length("operationFingerprint") = 64),
  CONSTRAINT "TenantSubscription_state_check" CHECK (
    ("status" <> 'TRIAL' OR (
      "trialEndsAt" IS NOT NULL
      AND "trialEndsAt" > "startsAt"
      AND "trialEndsAt" <= "currentPeriodEnd"
    ))
    AND ("status" <> 'PAST_DUE' OR "graceEndsAt" IS NOT NULL)
    AND (("status" = 'CANCELLED' AND "cancelledAt" IS NOT NULL) OR ("status" <> 'CANCELLED' AND "cancelledAt" IS NULL))
  )
);
CREATE UNIQUE INDEX "TenantSubscription_tenantId_id_key"
  ON "TenantSubscription"("tenantId", "id");
CREATE INDEX "TenantSubscription_tenantId_status_currentPeriodEnd_idx"
  ON "TenantSubscription"("tenantId", "status", "currentPeriodEnd");
CREATE INDEX "TenantSubscription_externalProvider_externalReference_idx"
  ON "TenantSubscription"("externalProvider", "externalReference");
CREATE UNIQUE INDEX "TenantSubscription_externalProvider_externalReference_key"
  ON "TenantSubscription"("externalProvider", "externalReference");
CREATE UNIQUE INDEX "TenantSubscription_one_current_per_tenant_key"
  ON "TenantSubscription"("tenantId")
  WHERE "status" IN ('TRIAL'::"SubscriptionStatus", 'ACTIVE'::"SubscriptionStatus", 'PAST_DUE'::"SubscriptionStatus", 'SUSPENDED'::"SubscriptionStatus");

CREATE TABLE "SubscriptionOverride" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "capability" TEXT NOT NULL,
  "enabled" BOOLEAN,
  "limit" INTEGER,
  "config" JSONB,
  "reason" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "operationKey" TEXT NOT NULL,
  "operationFingerprint" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "revokedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SubscriptionOverride_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SubscriptionOverride_value_check" CHECK ("enabled" IS NOT NULL OR "limit" IS NOT NULL OR "config" IS NOT NULL),
  CONSTRAINT "SubscriptionOverride_limit_nonnegative_check" CHECK ("limit" IS NULL OR "limit" >= 0),
  CONSTRAINT "SubscriptionOverride_reason_check" CHECK (length(btrim("reason")) >= 3),
  CONSTRAINT "SubscriptionOverride_fingerprint_check" CHECK (length("operationFingerprint") = 64)
);
CREATE INDEX "SubscriptionOverride_tenantId_capability_createdAt_idx"
  ON "SubscriptionOverride"("tenantId", "capability", "createdAt");
CREATE INDEX "SubscriptionOverride_tenantId_expiresAt_revokedAt_idx"
  ON "SubscriptionOverride"("tenantId", "expiresAt", "revokedAt");
CREATE UNIQUE INDEX "SubscriptionOverride_tenantId_operationKey_key"
  ON "SubscriptionOverride"("tenantId", "operationKey");

CREATE TABLE "BillingInvoice" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "subscriptionId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "externalInvoiceId" TEXT NOT NULL,
  "status" "BillingInvoiceStatus" NOT NULL DEFAULT 'OPEN',
  "currency" TEXT NOT NULL DEFAULT 'BRL',
  "amountCents" INTEGER NOT NULL,
  "periodStart" TIMESTAMP(3),
  "periodEnd" TIMESTAMP(3),
  "dueAt" TIMESTAMP(3),
  "paidAt" TIMESTAMP(3),
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BillingInvoice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BillingInvoice_amount_check" CHECK ("amountCents" >= 0),
  CONSTRAINT "BillingInvoice_period_check" CHECK ("periodEnd" IS NULL OR "periodStart" IS NULL OR "periodEnd" > "periodStart"),
  CONSTRAINT "BillingInvoice_paid_check" CHECK (("status" = 'PAID' AND "paidAt" IS NOT NULL) OR ("status" <> 'PAID'))
);
CREATE UNIQUE INDEX "BillingInvoice_tenantId_id_key"
  ON "BillingInvoice"("tenantId", "id");
CREATE UNIQUE INDEX "BillingInvoice_provider_externalInvoiceId_key"
  ON "BillingInvoice"("provider", "externalInvoiceId");
CREATE INDEX "BillingInvoice_tenantId_status_dueAt_idx"
  ON "BillingInvoice"("tenantId", "status", "dueAt");
CREATE INDEX "BillingInvoice_subscriptionId_createdAt_idx"
  ON "BillingInvoice"("subscriptionId", "createdAt");

CREATE TABLE "BillingPayment" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "invoiceId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "externalPaymentId" TEXT NOT NULL,
  "status" "BillingPaymentStatus" NOT NULL,
  "amountCents" INTEGER NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL,
  "failureCode" TEXT,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BillingPayment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BillingPayment_amount_check" CHECK ("amountCents" >= 0),
  CONSTRAINT "BillingPayment_failure_check" CHECK ("status" <> 'FAILED' OR NULLIF(BTRIM("failureCode"), '') IS NOT NULL)
);
CREATE UNIQUE INDEX "BillingPayment_provider_externalPaymentId_key"
  ON "BillingPayment"("provider", "externalPaymentId");
CREATE INDEX "BillingPayment_tenantId_invoiceId_status_occurredAt_idx"
  ON "BillingPayment"("tenantId", "invoiceId", "status", "occurredAt");

CREATE TABLE "BillingEventReceipt" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "eventId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "bodyHash" TEXT NOT NULL,
  "status" "BillingEventStatus" NOT NULL DEFAULT 'RECEIVED',
  "attempts" INTEGER NOT NULL DEFAULT 1,
  "processedAt" TIMESTAMP(3),
  "errorCode" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BillingEventReceipt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BillingEventReceipt_attempts_check" CHECK ("attempts" > 0),
  CONSTRAINT "BillingEventReceipt_state_check" CHECK (
    ("status" = 'RECEIVED' AND "processedAt" IS NULL)
    OR ("status" = 'PROCESSED' AND "processedAt" IS NOT NULL AND "errorCode" IS NULL)
    OR ("status" = 'FAILED' AND "processedAt" IS NULL AND NULLIF(BTRIM("errorCode"), '') IS NOT NULL)
  )
);
CREATE UNIQUE INDEX "BillingEventReceipt_provider_eventId_key"
  ON "BillingEventReceipt"("provider", "eventId");
CREATE INDEX "BillingEventReceipt_tenantId_status_createdAt_idx"
  ON "BillingEventReceipt"("tenantId", "status", "createdAt");

CREATE TABLE "UsageEvent" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "subscriptionId" TEXT NOT NULL,
  "metric" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "sourceType" TEXT NOT NULL,
  "sourceId" TEXT NOT NULL,
  "periodStart" TIMESTAMP(3) NOT NULL,
  "periodEnd" TIMESTAMP(3) NOT NULL,
  "occurredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "metadata" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "UsageEvent_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "UsageEvent_quantity_nonnegative_check" CHECK ("quantity" >= 0),
  CONSTRAINT "UsageEvent_period_check" CHECK ("periodEnd" > "periodStart")
);
CREATE UNIQUE INDEX "UsageEvent_tenantId_metric_sourceType_sourceId_key"
  ON "UsageEvent"("tenantId", "metric", "sourceType", "sourceId");
CREATE INDEX "UsageEvent_tenantId_branchId_metric_occurredAt_idx"
  ON "UsageEvent"("tenantId", "branchId", "metric", "occurredAt");
CREATE INDEX "UsageEvent_tenantId_subscriptionId_metric_period_idx"
  ON "UsageEvent"("tenantId", "subscriptionId", "metric", "periodStart", "periodEnd");

CREATE TABLE "UsageBucket" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "metric" TEXT NOT NULL,
  "periodStart" TIMESTAMP(3) NOT NULL,
  "periodEnd" TIMESTAMP(3) NOT NULL,
  "quantity" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "UsageBucket_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "UsageBucket_period_check" CHECK ("periodEnd" > "periodStart"),
  CONSTRAINT "UsageBucket_quantity_nonnegative_check" CHECK ("quantity" >= 0)
);
CREATE UNIQUE INDEX "UsageBucket_tenantId_branchId_metric_periodStart_periodEnd_key"
  ON "UsageBucket"("tenantId", "branchId", "metric", "periodStart", "periodEnd");
CREATE UNIQUE INDEX "UsageBucket_tenant_metric_period_when_global_key"
  ON "UsageBucket"("tenantId", "metric", "periodStart", "periodEnd")
  WHERE "branchId" IS NULL;
CREATE INDEX "UsageBucket_tenantId_metric_periodEnd_idx"
  ON "UsageBucket"("tenantId", "metric", "periodEnd");

CREATE TABLE "UsageReservation" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "subscriptionId" TEXT NOT NULL,
  "metric" TEXT NOT NULL,
  "reservationKey" TEXT NOT NULL,
  "reserved" INTEGER NOT NULL,
  "actual" INTEGER,
  "status" "UsageReservationStatus" NOT NULL DEFAULT 'ACTIVE',
  "periodStart" TIMESTAMP(3) NOT NULL,
  "periodEnd" TIMESTAMP(3) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "finalizedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "UsageReservation_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "UsageReservation_reserved_positive_check" CHECK ("reserved" > 0),
  CONSTRAINT "UsageReservation_actual_nonnegative_check" CHECK ("actual" IS NULL OR "actual" >= 0),
  CONSTRAINT "UsageReservation_actual_within_reservation_check" CHECK ("actual" IS NULL OR "actual" <= "reserved"),
  CONSTRAINT "UsageReservation_period_check" CHECK ("periodEnd" > "periodStart"),
  CONSTRAINT "UsageReservation_expiration_check" CHECK ("expiresAt" > "createdAt"),
  CONSTRAINT "UsageReservation_finalization_state_check" CHECK (
    ("status" = 'FINALIZED'::"UsageReservationStatus" AND "actual" IS NOT NULL AND "finalizedAt" IS NOT NULL)
    OR
    ("status" <> 'FINALIZED'::"UsageReservationStatus" AND "actual" IS NULL AND "finalizedAt" IS NULL)
  )
);
CREATE UNIQUE INDEX "UsageReservation_tenantId_metric_reservationKey_key"
  ON "UsageReservation"("tenantId", "metric", "reservationKey");
CREATE INDEX "UsageReservation_tenant_branch_metric_period_idx"
  ON "UsageReservation"("tenantId", "branchId", "metric", "periodStart", "periodEnd", "status");
CREATE INDEX "UsageReservation_tenantId_metric_periodStart_periodEnd_status_idx"
  ON "UsageReservation"("tenantId", "metric", "periodStart", "periodEnd", "status");
CREATE INDEX "UsageReservation_status_expiresAt_idx"
  ON "UsageReservation"("status", "expiresAt");

-- Integration connection is the ownership root. Every child FK includes its
-- tenant and branch, so a guessed connection id cannot cross either boundary.
CREATE TABLE "IntegrationConnection" (
  "id" TEXT NOT NULL,
  "publicId" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "provider" TEXT NOT NULL,
  "displayName" TEXT NOT NULL,
  "mode" "IntegrationMode" NOT NULL DEFAULT 'SHADOW_READ_ONLY',
  "status" "IntegrationConnectionStatus" NOT NULL DEFAULT 'DRAFT',
  "externalAccountRef" TEXT,
  "secretRef" TEXT,
  "config" JSONB,
  "lastHealthAt" TIMESTAMP(3),
  "lastSuccessfulSyncAt" TIMESTAMP(3),
  "lastErrorCode" TEXT,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "IntegrationConnection_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "IntegrationConnection_external_ref_check" CHECK (
    "externalAccountRef" IS NULL OR char_length(BTRIM("externalAccountRef")) BETWEEN 1 AND 191
  ),
  CONSTRAINT "IntegrationConnection_provider_policy_check" CHECK (
    "provider" <> 'nuvem-fiscal'
    OR (
      "mode" = 'SHADOW_READ_ONLY'::"IntegrationMode"
      AND "config" IS NOT NULL
      AND jsonb_typeof("config") = 'object'
      AND COALESCE("config" ->> 'environment', 'sandbox') = 'sandbox'
      AND (
        NOT ("config" ? 'clientId')
        OR COALESCE(
          char_length(BTRIM("config" ->> 'clientId')) BETWEEN 3 AND 191,
          false
        )
      )
      AND NOT ("config" ? 'references')
      AND (
        NOT ("config" ? 'documentIds')
        OR CASE
          WHEN jsonb_typeof("config" -> 'documentIds') = 'array'
            THEN jsonb_array_length("config" -> 'documentIds') <= 1000
          ELSE false
        END
      )
    )
  )
);
CREATE UNIQUE INDEX "IntegrationConnection_publicId_key" ON "IntegrationConnection"("publicId");
CREATE UNIQUE INDEX "IntegrationConnection_tenantId_branchId_id_key"
  ON "IntegrationConnection"("tenantId", "branchId", "id");
CREATE INDEX "IntegrationConnection_tenantId_branchId_provider_status_idx"
  ON "IntegrationConnection"("tenantId", "branchId", "provider", "status");

CREATE TABLE "IntegrationSyncCursor" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "stream" TEXT NOT NULL,
  "cursor" TEXT,
  "watermark" TIMESTAMP(3),
  "version" INTEGER NOT NULL DEFAULT 0,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "IntegrationSyncCursor_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "IntegrationSyncCursor_version_nonnegative_check" CHECK ("version" >= 0)
);
CREATE UNIQUE INDEX "IntegrationSyncCursor_connectionId_stream_key"
  ON "IntegrationSyncCursor"("connectionId", "stream");
CREATE INDEX "IntegrationSyncCursor_tenantId_branchId_updatedAt_idx"
  ON "IntegrationSyncCursor"("tenantId", "branchId", "updatedAt");

CREATE TABLE "IntegrationSyncRun" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "stream" TEXT NOT NULL,
  "trigger" TEXT NOT NULL,
  "status" "IntegrationSyncRunStatus" NOT NULL DEFAULT 'PENDING',
  "cursorBefore" TEXT,
  "cursorAfter" TEXT,
  "received" INTEGER NOT NULL DEFAULT 0,
  "persisted" INTEGER NOT NULL DEFAULT 0,
  "deduplicated" INTEGER NOT NULL DEFAULT 0,
  "rejected" INTEGER NOT NULL DEFAULT 0,
  "errorCode" TEXT,
  "errorMessage" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "leaseToken" TEXT,
  "leaseUntil" TIMESTAMP(3),
  "startedAt" TIMESTAMP(3),
  "finishedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "IntegrationSyncRun_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "IntegrationSyncRun_counts_nonnegative_check" CHECK ("received" >= 0 AND "persisted" >= 0 AND "deduplicated" >= 0 AND "rejected" >= 0),
  CONSTRAINT "IntegrationSyncRun_accounting_check" CHECK ("persisted" + "deduplicated" + "rejected" <= "received"),
  CONSTRAINT "IntegrationSyncRun_attempts_check" CHECK ("attempts" >= 0),
  CONSTRAINT "IntegrationSyncRun_state_check" CHECK (
    ("status" = 'PENDING' AND "leaseToken" IS NULL AND "leaseUntil" IS NULL AND "finishedAt" IS NULL)
    OR ("status" = 'RUNNING' AND "leaseToken" IS NOT NULL AND "leaseUntil" IS NOT NULL AND "finishedAt" IS NULL)
    OR ("status" IN ('SUCCEEDED', 'PARTIAL', 'FAILED', 'CANCELLED') AND "finishedAt" IS NOT NULL AND "leaseToken" IS NULL AND "leaseUntil" IS NULL)
  )
);
CREATE UNIQUE INDEX "IntegrationSyncRun_tenantId_branchId_connectionId_id_key"
  ON "IntegrationSyncRun"("tenantId", "branchId", "connectionId", "id");
CREATE INDEX "IntegrationSyncRun_connectionId_createdAt_idx"
  ON "IntegrationSyncRun"("connectionId", "createdAt");
CREATE INDEX "IntegrationSyncRun_status_startedAt_idx"
  ON "IntegrationSyncRun"("status", "startedAt");
CREATE INDEX "IntegrationSyncRun_status_leaseUntil_idx"
  ON "IntegrationSyncRun"("status", "leaseUntil");
CREATE UNIQUE INDEX "IntegrationSyncRun_one_active_per_connection_key"
  ON "IntegrationSyncRun"("connectionId")
  WHERE "status" IN ('PENDING'::"IntegrationSyncRunStatus", 'RUNNING'::"IntegrationSyncRunStatus");

CREATE TABLE "IntegrationExternalRecord" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "syncRunId" TEXT,
  "entityType" "IntegrationEntityType" NOT NULL,
  "externalId" TEXT NOT NULL,
  "reference" TEXT,
  "operation" "IntegrationRecordOperation" NOT NULL DEFAULT 'UPSERT',
  "schemaVersion" INTEGER NOT NULL DEFAULT 1,
  "payload" JSONB NOT NULL,
  "checksum" TEXT NOT NULL,
  "sourceUpdatedAt" TIMESTAMP(3),
  "ingestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "IntegrationExternalRecord_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "IntegrationExternalRecord_schema_version_check" CHECK ("schemaVersion" > 0)
);
CREATE UNIQUE INDEX "IntegrationExternalRecord_identity_key"
  ON "IntegrationExternalRecord"("connectionId", "entityType", "externalId", "checksum");
CREATE INDEX "IntegrationExternalRecord_tenant_branch_entity_source_idx"
  ON "IntegrationExternalRecord"("tenantId", "branchId", "entityType", "sourceUpdatedAt");
CREATE INDEX "IntegrationExternalRecord_connectionId_syncRunId_idx"
  ON "IntegrationExternalRecord"("connectionId", "syncRunId");

CREATE TABLE "IntegrationMapping" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "externalEntityType" "IntegrationEntityType" NOT NULL,
  "externalId" TEXT NOT NULL,
  "localEntityType" TEXT NOT NULL,
  "localEntityId" TEXT NOT NULL,
  "confidence" DECIMAL(5,4),
  "metadata" JSONB,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "IntegrationMapping_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "IntegrationMapping_confidence_check" CHECK ("confidence" IS NULL OR ("confidence" >= 0 AND "confidence" <= 1))
);
CREATE UNIQUE INDEX "IntegrationMapping_external_key"
  ON "IntegrationMapping"("connectionId", "externalEntityType", "externalId");
CREATE UNIQUE INDEX "IntegrationMapping_local_key"
  ON "IntegrationMapping"("connectionId", "localEntityType", "localEntityId");
CREATE INDEX "IntegrationMapping_tenantId_branchId_localEntityType_idx"
  ON "IntegrationMapping"("tenantId", "branchId", "localEntityType");

CREATE TABLE "IntegrationReconciliationIssue" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "issueKey" TEXT NOT NULL,
  "issueType" TEXT NOT NULL,
  "severity" TEXT NOT NULL,
  "entityType" "IntegrationEntityType",
  "externalId" TEXT,
  "localEntityType" TEXT,
  "localEntityId" TEXT,
  "expected" JSONB,
  "actual" JSONB,
  "status" "IntegrationReconciliationStatus" NOT NULL DEFAULT 'OPEN',
  "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3),
  "resolutionNote" TEXT,
  "resolvedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "IntegrationReconciliationIssue_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "IntegrationReconciliationIssue_severity_check" CHECK ("severity" IN ('INFO', 'WARNING', 'CRITICAL'))
);
CREATE UNIQUE INDEX "IntegrationReconciliationIssue_connectionId_issueKey_key"
  ON "IntegrationReconciliationIssue"("connectionId", "issueKey");
CREATE INDEX "IntegrationReconciliationIssue_tenant_branch_status_severity_idx"
  ON "IntegrationReconciliationIssue"("tenantId", "branchId", "status", "severity");

CREATE TABLE "IntegrationWebhookReceipt" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "providerEventId" TEXT NOT NULL,
  "bodyHash" TEXT NOT NULL,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMP(3),
  "status" TEXT NOT NULL,
  "errorCode" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "leaseToken" TEXT,
  "leaseUntil" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "IntegrationWebhookReceipt_attempts_check" CHECK ("attempts" >= 0),
  CONSTRAINT "IntegrationWebhookReceipt_status_check" CHECK ("status" IN ('PROCESSING', 'PROCESSED', 'FAILED')),
  CONSTRAINT "IntegrationWebhookReceipt_state_check" CHECK (
    ("status" = 'PROCESSING' AND "attempts" > 0 AND "leaseToken" IS NOT NULL AND "leaseUntil" IS NOT NULL AND "processedAt" IS NULL)
    OR ("status" = 'PROCESSED' AND "attempts" > 0 AND "leaseToken" IS NULL AND "leaseUntil" IS NULL AND "processedAt" IS NOT NULL)
    OR ("status" = 'FAILED' AND "attempts" > 0 AND "leaseToken" IS NULL AND "leaseUntil" IS NULL AND "processedAt" IS NULL)
  ),
  CONSTRAINT "IntegrationWebhookReceipt_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "IntegrationWebhookReceipt_connectionId_providerEventId_key"
  ON "IntegrationWebhookReceipt"("connectionId", "providerEventId");
CREATE INDEX "IntegrationWebhookReceipt_tenantId_branchId_receivedAt_idx"
  ON "IntegrationWebhookReceipt"("tenantId", "branchId", "receivedAt");
CREATE INDEX "IntegrationWebhookReceipt_status_leaseUntil_idx"
  ON "IntegrationWebhookReceipt"("status", "leaseUntil");

CREATE TABLE "FiscalDocumentMirror" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "connectionId" TEXT NOT NULL,
  "externalId" TEXT NOT NULL,
  "reference" TEXT,
  "type" "FiscalDocumentType" NOT NULL,
  "status" "FiscalDocumentStatus" NOT NULL DEFAULT 'UNKNOWN',
  "environment" TEXT NOT NULL,
  "accessKeyHash" TEXT,
  "accessKeyMasked" TEXT,
  "series" TEXT,
  "number" TEXT,
  "totalCents" INTEGER,
  "issuedAt" TIMESTAMP(3),
  "cancelledAt" TIMESTAMP(3),
  "sourceUpdatedAt" TIMESTAMP(3),
  "payloadVersion" INTEGER NOT NULL DEFAULT 1,
  "sourceChecksum" TEXT NOT NULL,
  "lastSyncedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FiscalDocumentMirror_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "FiscalDocumentMirror_total_nonnegative_check" CHECK ("totalCents" IS NULL OR "totalCents" >= 0),
  CONSTRAINT "FiscalDocumentMirror_payload_version_check" CHECK ("payloadVersion" > 0),
  CONSTRAINT "FiscalDocumentMirror_environment_check" CHECK ("environment" IN ('sandbox', 'production', 'fixture', 'csv'))
);
CREATE UNIQUE INDEX "FiscalDocumentMirror_connectionId_externalId_key"
  ON "FiscalDocumentMirror"("connectionId", "externalId");
CREATE INDEX "FiscalDocumentMirror_tenant_branch_type_status_issued_idx"
  ON "FiscalDocumentMirror"("tenantId", "branchId", "type", "status", "issuedAt");
CREATE INDEX "FiscalDocumentMirror_connectionId_reference_idx"
  ON "FiscalDocumentMirror"("connectionId", "reference");

CREATE TABLE "OnboardingRun" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "status" "OnboardingRunStatus" NOT NULL DEFAULT 'NOT_STARTED',
  "ownerId" TEXT,
  "startedAt" TIMESTAMP(3),
  "targetAt" TIMESTAMP(3),
  "completedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OnboardingRun_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OnboardingRun_state_check" CHECK (
    ("status" = 'COMPLETED' AND "completedAt" IS NOT NULL)
    OR ("status" <> 'COMPLETED' AND "completedAt" IS NULL)
  )
);
CREATE UNIQUE INDEX "OnboardingRun_tenantId_id_key" ON "OnboardingRun"("tenantId", "id");
CREATE INDEX "OnboardingRun_tenantId_branchId_status_idx"
  ON "OnboardingRun"("tenantId", "branchId", "status");
CREATE UNIQUE INDEX "OnboardingRun_one_active_tenant_scope_key"
  ON "OnboardingRun"("tenantId")
  WHERE "branchId" IS NULL
    AND "status" IN ('NOT_STARTED'::"OnboardingRunStatus", 'IN_PROGRESS'::"OnboardingRunStatus", 'BLOCKED'::"OnboardingRunStatus", 'READY'::"OnboardingRunStatus");
CREATE UNIQUE INDEX "OnboardingRun_one_active_branch_scope_key"
  ON "OnboardingRun"("tenantId", "branchId")
  WHERE "branchId" IS NOT NULL
    AND "status" IN ('NOT_STARTED'::"OnboardingRunStatus", 'IN_PROGRESS'::"OnboardingRunStatus", 'BLOCKED'::"OnboardingRunStatus", 'READY'::"OnboardingRunStatus");

CREATE TABLE "OnboardingStep" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "runId" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "status" "OnboardingStepStatus" NOT NULL DEFAULT 'PENDING',
  "required" BOOLEAN NOT NULL DEFAULT true,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "evidence" JSONB,
  "blockedReason" TEXT,
  "completedAt" TIMESTAMP(3),
  "completedBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OnboardingStep_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "OnboardingStep_state_check" CHECK (
    ("status" = 'BLOCKED' AND NULLIF(BTRIM("blockedReason"), '') IS NOT NULL AND char_length("blockedReason") <= 500 AND "completedAt" IS NULL AND "completedBy" IS NULL)
    OR ("status" = 'COMPLETED'
      AND "completedAt" IS NOT NULL
      AND NULLIF(BTRIM("completedBy"), '') IS NOT NULL
      AND "evidence" IS NOT NULL
      AND (
        (jsonb_typeof("evidence") = 'string' AND char_length(BTRIM("evidence" #>> '{}')) BETWEEN 1 AND 2000)
        OR (jsonb_typeof("evidence") = 'object' AND "evidence" <> '{}'::jsonb)
      )
      AND octet_length("evidence"::text) <= 32768
    )
    OR ("status" IN ('PENDING', 'IN_PROGRESS', 'SKIPPED') AND "blockedReason" IS NULL AND "completedAt" IS NULL AND "completedBy" IS NULL)
  )
);
CREATE UNIQUE INDEX "OnboardingStep_runId_key_key" ON "OnboardingStep"("runId", "key");
CREATE INDEX "OnboardingStep_tenantId_status_idx" ON "OnboardingStep"("tenantId", "status");

CREATE TABLE "ImpactMetricRollup" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "metricKey" TEXT NOT NULL,
  "bucketStart" TIMESTAMP(3) NOT NULL,
  "bucketEnd" TIMESTAMP(3) NOT NULL,
  "cohort" TEXT NOT NULL DEFAULT 'all',
  "formulaVersion" VARCHAR(80) NOT NULL,
  "numerator" DECIMAL(24,6),
  "denominator" DECIMAL(24,6),
  "value" DECIMAL(24,6) NOT NULL,
  "unit" TEXT NOT NULL,
  "sampleSize" INTEGER NOT NULL DEFAULT 0,
  "baselineValue" DECIMAL(24,6),
  "deltaValue" DECIMAL(24,6),
  "targetValue" DECIMAL(24,6),
  "coverage" DECIMAL(5,4),
  "qualityGrade" TEXT NOT NULL,
  "timezone" TEXT NOT NULL,
  "sourceFrom" TIMESTAMP(3) NOT NULL,
  "sourceTo" TIMESTAMP(3) NOT NULL,
  "sourceWatermark" TEXT,
  "attributionMethod" TEXT NOT NULL DEFAULT 'OBSERVATIONAL',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ImpactMetricRollup_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ImpactMetricRollup_ranges_check" CHECK ("bucketEnd" > "bucketStart" AND "sourceTo" >= "sourceFrom"),
  CONSTRAINT "ImpactMetricRollup_quality_check" CHECK ("qualityGrade" IN ('EXCELLENT', 'GOOD', 'LIMITED', 'INSUFFICIENT')),
  CONSTRAINT "ImpactMetricRollup_coverage_check" CHECK ("coverage" IS NULL OR ("coverage" >= 0 AND "coverage" <= 1)),
  CONSTRAINT "ImpactMetricRollup_sample_check" CHECK ("sampleSize" >= 0 AND char_length("formulaVersion") BETWEEN 1 AND 80)
);
CREATE UNIQUE INDEX "ImpactMetricRollup_identity_key"
  ON "ImpactMetricRollup"("tenantId", "branchId", "metricKey", "bucketStart", "cohort", "formulaVersion");
CREATE INDEX "ImpactMetricRollup_tenant_branch_metric_bucket_idx"
  ON "ImpactMetricRollup"("tenantId", "branchId", "metricKey", "bucketStart");
CREATE INDEX "ImpactMetricRollup_qualityGrade_bucketStart_idx"
  ON "ImpactMetricRollup"("qualityGrade", "bucketStart");

CREATE TABLE "AiInterventionExposure" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "recommendationId" TEXT,
  "decisionLogId" TEXT,
  "executionId" TEXT,
  "metricKey" TEXT,
  "cohort" TEXT NOT NULL DEFAULT 'all',
  "eligible" BOOLEAN NOT NULL DEFAULT true,
  "exposed" BOOLEAN NOT NULL DEFAULT false,
  "accepted" BOOLEAN,
  "executed" BOOLEAN NOT NULL DEFAULT false,
  "outcomeObserved" BOOLEAN NOT NULL DEFAULT false,
  "eligibleAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "exposedAt" TIMESTAMP(3),
  "acceptedAt" TIMESTAMP(3),
  "executedAt" TIMESTAMP(3),
  "outcomeWindowStart" TIMESTAMP(3),
  "outcomeWindowEnd" TIMESTAMP(3),
  "outcomeObservedAt" TIMESTAMP(3),
  "outcome" JSONB,
  "attributionMethod" TEXT NOT NULL DEFAULT 'OBSERVATIONAL',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AiInterventionExposure_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AiInterventionExposure_window_check" CHECK ("outcomeWindowEnd" IS NULL OR "outcomeWindowStart" IS NULL OR "outcomeWindowEnd" > "outcomeWindowStart")
);
CREATE INDEX "AiInterventionExposure_tenant_branch_metric_eligible_idx"
  ON "AiInterventionExposure"("tenantId", "branchId", "metricKey", "eligibleAt");
CREATE INDEX "AiInterventionExposure_tenant_branch_recommendation_idx"
  ON "AiInterventionExposure"("tenantId", "branchId", "recommendationId");
CREATE INDEX "AiInterventionExposure_tenant_branch_execution_idx"
  ON "AiInterventionExposure"("tenantId", "branchId", "executionId");
CREATE INDEX "AiInterventionExposure_tenantId_branchId_eligibleAt_idx"
  ON "AiInterventionExposure"("tenantId", "branchId", "eligibleAt");

CREATE TABLE "PartnerApplication" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "name" TEXT NOT NULL,
  "description" TEXT,
  "status" "PartnerApplicationStatus" NOT NULL DEFAULT 'ACTIVE',
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PartnerApplication_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PartnerApplication_tenantId_id_key"
  ON "PartnerApplication"("tenantId", "id");
CREATE INDEX "PartnerApplication_tenantId_branchId_status_idx"
  ON "PartnerApplication"("tenantId", "branchId", "status");

CREATE TABLE "ApiCredential" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "applicationId" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "prefix" TEXT NOT NULL,
  "secretHash" TEXT NOT NULL,
  "scopes" TEXT[],
  "expiresAt" TIMESTAMP(3),
  "lastUsedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ApiCredential_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ApiCredential_scopes_check" CHECK (cardinality("scopes") > 0)
);
CREATE UNIQUE INDEX "ApiCredential_prefix_key" ON "ApiCredential"("prefix");
CREATE INDEX "ApiCredential_tenant_branch_application_idx"
  ON "ApiCredential"("tenantId", "branchId", "applicationId", "revokedAt");
CREATE INDEX "ApiCredential_tenantId_applicationId_revokedAt_idx"
  ON "ApiCredential"("tenantId", "applicationId", "revokedAt");
CREATE INDEX "ApiCredential_expiresAt_idx" ON "ApiCredential"("expiresAt");

CREATE TABLE "WebhookEndpoint" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "applicationId" TEXT NOT NULL,
  "url" TEXT NOT NULL,
  "description" TEXT,
  "status" "WebhookEndpointStatus" NOT NULL DEFAULT 'ACTIVE',
  "secretRef" TEXT NOT NULL,
  "signingKeyId" TEXT NOT NULL,
  "consecutiveFailures" INTEGER NOT NULL DEFAULT 0,
  "disabledAt" TIMESTAMP(3),
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WebhookEndpoint_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WebhookEndpoint_failures_check" CHECK ("consecutiveFailures" >= 0),
  CONSTRAINT "WebhookEndpoint_https_check" CHECK ("url" ~ '^https://'),
  CONSTRAINT "WebhookEndpoint_state_check" CHECK (
    ("status" = 'ACTIVE' AND "disabledAt" IS NULL)
    OR ("status" IN ('PAUSED', 'DISABLED') AND "disabledAt" IS NOT NULL)
  )
);
CREATE UNIQUE INDEX "WebhookEndpoint_tenantId_id_key"
  ON "WebhookEndpoint"("tenantId", "id");
CREATE INDEX "WebhookEndpoint_tenant_branch_application_idx"
  ON "WebhookEndpoint"("tenantId", "branchId", "applicationId", "status");
CREATE INDEX "WebhookEndpoint_tenantId_applicationId_status_idx"
  ON "WebhookEndpoint"("tenantId", "applicationId", "status");
CREATE INDEX "WebhookEndpoint_active_tenant_idx"
  ON "WebhookEndpoint"("status", "tenantId");

CREATE TABLE "WebhookSubscription" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "endpointId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "eventVersion" INTEGER NOT NULL DEFAULT 1,
  "isActive" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WebhookSubscription_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WebhookSubscription_version_check" CHECK ("eventVersion" > 0)
);
CREATE UNIQUE INDEX "WebhookSubscription_tenantId_id_key"
  ON "WebhookSubscription"("tenantId", "id");
CREATE UNIQUE INDEX "WebhookSubscription_tenantId_endpointId_id_key"
  ON "WebhookSubscription"("tenantId", "endpointId", "id");
CREATE UNIQUE INDEX "WebhookSubscription_endpoint_event_version_key"
  ON "WebhookSubscription"("endpointId", "eventType", "eventVersion");
CREATE INDEX "WebhookSubscription_tenant_event_active_idx"
  ON "WebhookSubscription"("tenantId", "eventType", "isActive");

CREATE TABLE "WebhookDelivery" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT,
  "endpointId" TEXT NOT NULL,
  "subscriptionId" TEXT,
  "eventId" TEXT NOT NULL,
  "eventType" TEXT NOT NULL,
  "eventVersion" INTEGER NOT NULL DEFAULT 1,
  "payload" JSONB NOT NULL,
  "status" "WebhookDeliveryStatus" NOT NULL DEFAULT 'PENDING',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lockedAt" TIMESTAMP(3),
  "lockedBy" TEXT,
  "responseStatus" INTEGER,
  "lastErrorCode" TEXT,
  "deliveredAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "WebhookDelivery_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "WebhookDelivery_attempts_check" CHECK ("attempts" >= 0 AND "eventVersion" > 0),
  CONSTRAINT "WebhookDelivery_state_check" CHECK (
    ("status" = 'PROCESSING' AND "lockedAt" IS NOT NULL AND NULLIF(BTRIM("lockedBy"), '') IS NOT NULL AND "deliveredAt" IS NULL)
    OR ("status" = 'DELIVERED' AND "deliveredAt" IS NOT NULL AND "lockedAt" IS NULL AND "lockedBy" IS NULL)
    OR ("status" IN ('PENDING', 'FAILED', 'DEAD_LETTER') AND "deliveredAt" IS NULL AND "lockedAt" IS NULL AND "lockedBy" IS NULL)
  )
);
CREATE UNIQUE INDEX "WebhookDelivery_endpointId_eventId_key"
  ON "WebhookDelivery"("endpointId", "eventId");
CREATE INDEX "WebhookDelivery_status_availableAt_idx"
  ON "WebhookDelivery"("status", "availableAt");
CREATE INDEX "WebhookDelivery_tenant_fair_due_idx"
  ON "WebhookDelivery"("tenantId", "status", "availableAt", "createdAt", "id");
CREATE INDEX "WebhookDelivery_tenant_stale_lock_idx"
  ON "WebhookDelivery"("tenantId", "status", "lockedAt", "id");
CREATE INDEX "WebhookDelivery_tenantId_eventId_idx"
  ON "WebhookDelivery"("tenantId", "eventId");
CREATE INDEX "WebhookDelivery_tenant_branch_event_created_idx"
  ON "WebhookDelivery"("tenantId", "branchId", "eventType", "createdAt");

-- Foreign keys. Optional branch scopes still bind branch id to the same tenant.
ALTER TABLE "PlanVersion" ADD CONSTRAINT "PlanVersion_planId_fkey"
  FOREIGN KEY ("planId") REFERENCES "Plan"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PlanEntitlement" ADD CONSTRAINT "PlanEntitlement_planVersionId_fkey"
  FOREIGN KEY ("planVersionId") REFERENCES "PlanVersion"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "TenantSubscription" ADD CONSTRAINT "TenantSubscription_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "TenantSubscription" ADD CONSTRAINT "TenantSubscription_planVersionId_fkey"
  FOREIGN KEY ("planVersionId") REFERENCES "PlanVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SubscriptionOverride" ADD CONSTRAINT "SubscriptionOverride_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BillingInvoice" ADD CONSTRAINT "BillingInvoice_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BillingInvoice" ADD CONSTRAINT "BillingInvoice_subscription_scope_fkey"
  FOREIGN KEY ("tenantId", "subscriptionId") REFERENCES "TenantSubscription"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BillingPayment" ADD CONSTRAINT "BillingPayment_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BillingPayment" ADD CONSTRAINT "BillingPayment_invoice_scope_fkey"
  FOREIGN KEY ("tenantId", "invoiceId") REFERENCES "BillingInvoice"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BillingEventReceipt" ADD CONSTRAINT "BillingEventReceipt_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UsageEvent" ADD CONSTRAINT "UsageEvent_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UsageEvent" ADD CONSTRAINT "UsageEvent_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UsageEvent" ADD CONSTRAINT "UsageEvent_subscription_scope_fkey"
  FOREIGN KEY ("tenantId", "subscriptionId") REFERENCES "TenantSubscription"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UsageBucket" ADD CONSTRAINT "UsageBucket_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UsageBucket" ADD CONSTRAINT "UsageBucket_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UsageReservation" ADD CONSTRAINT "UsageReservation_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UsageReservation" ADD CONSTRAINT "UsageReservation_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "UsageReservation" ADD CONSTRAINT "UsageReservation_subscription_scope_fkey"
  FOREIGN KEY ("tenantId", "subscriptionId") REFERENCES "TenantSubscription"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "IntegrationConnection" ADD CONSTRAINT "IntegrationConnection_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "IntegrationConnection" ADD CONSTRAINT "IntegrationConnection_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "IntegrationSyncCursor" ADD CONSTRAINT "IntegrationSyncCursor_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId") REFERENCES "IntegrationConnection"("tenantId", "branchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "IntegrationSyncRun" ADD CONSTRAINT "IntegrationSyncRun_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId") REFERENCES "IntegrationConnection"("tenantId", "branchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "IntegrationExternalRecord" ADD CONSTRAINT "IntegrationExternalRecord_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId") REFERENCES "IntegrationConnection"("tenantId", "branchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "IntegrationExternalRecord" ADD CONSTRAINT "IntegrationExternalRecord_syncRun_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId", "syncRunId") REFERENCES "IntegrationSyncRun"("tenantId", "branchId", "connectionId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "IntegrationMapping" ADD CONSTRAINT "IntegrationMapping_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId") REFERENCES "IntegrationConnection"("tenantId", "branchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "IntegrationReconciliationIssue" ADD CONSTRAINT "IntegrationReconciliationIssue_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId") REFERENCES "IntegrationConnection"("tenantId", "branchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "IntegrationWebhookReceipt" ADD CONSTRAINT "IntegrationWebhookReceipt_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId") REFERENCES "IntegrationConnection"("tenantId", "branchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FiscalDocumentMirror" ADD CONSTRAINT "FiscalDocumentMirror_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "connectionId") REFERENCES "IntegrationConnection"("tenantId", "branchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "OnboardingRun" ADD CONSTRAINT "OnboardingRun_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OnboardingRun" ADD CONSTRAINT "OnboardingRun_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "OnboardingStep" ADD CONSTRAINT "OnboardingStep_tenantId_runId_fkey"
  FOREIGN KEY ("tenantId", "runId") REFERENCES "OnboardingRun"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ImpactMetricRollup" ADD CONSTRAINT "ImpactMetricRollup_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ImpactMetricRollup" ADD CONSTRAINT "ImpactMetricRollup_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AiInterventionExposure" ADD CONSTRAINT "AiInterventionExposure_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AiInterventionExposure" ADD CONSTRAINT "AiInterventionExposure_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PartnerApplication" ADD CONSTRAINT "PartnerApplication_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PartnerApplication" ADD CONSTRAINT "PartnerApplication_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ApiCredential" ADD CONSTRAINT "ApiCredential_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ApiCredential" ADD CONSTRAINT "ApiCredential_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ApiCredential" ADD CONSTRAINT "ApiCredential_tenantId_applicationId_fkey"
  FOREIGN KEY ("tenantId", "applicationId") REFERENCES "PartnerApplication"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WebhookEndpoint" ADD CONSTRAINT "WebhookEndpoint_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WebhookEndpoint" ADD CONSTRAINT "WebhookEndpoint_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WebhookEndpoint" ADD CONSTRAINT "WebhookEndpoint_tenantId_applicationId_fkey"
  FOREIGN KEY ("tenantId", "applicationId") REFERENCES "PartnerApplication"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WebhookSubscription" ADD CONSTRAINT "WebhookSubscription_tenantId_endpointId_fkey"
  FOREIGN KEY ("tenantId", "endpointId") REFERENCES "WebhookEndpoint"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_tenantId_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_tenantId_branchId_fkey"
  FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_tenantId_endpointId_fkey"
  FOREIGN KEY ("tenantId", "endpointId") REFERENCES "WebhookEndpoint"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "WebhookDelivery" ADD CONSTRAINT "WebhookDelivery_subscription_scope_fkey"
  FOREIGN KEY ("tenantId", "endpointId", "subscriptionId") REFERENCES "WebhookSubscription"("tenantId", "endpointId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION "protect_disconnected_integration_state"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'DISCONNECTED'::"IntegrationConnectionStatus"
     AND NEW."status" IS DISTINCT FROM OLD."status" THEN
    RAISE EXCEPTION 'disconnected integration connection is terminal'
      USING ERRCODE = '23514', CONSTRAINT = 'IntegrationConnection_terminal_state_check';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "IntegrationConnection_terminal_state_trigger"
BEFORE UPDATE OF "status" ON "IntegrationConnection"
FOR EACH ROW EXECUTE FUNCTION "protect_disconnected_integration_state"();

-- Prisma cannot express nullable branch equality across an application and its
-- credentials/endpoints. The trigger closes that tenant-wide NULL edge with
-- IS DISTINCT FROM semantics and also prevents a parent branch move from
-- silently invalidating already-issued credentials or registered endpoints.
CREATE FUNCTION "enforce_partner_child_branch_scope"() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  application_branch_id TEXT;
  application_status "PartnerApplicationStatus";
BEGIN
  SELECT "branchId", "status" INTO application_branch_id, application_status
  FROM "PartnerApplication"
  WHERE "tenantId" = NEW."tenantId" AND "id" = NEW."applicationId"
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'partner application does not exist in tenant scope'
      USING ERRCODE = '23503';
  END IF;
  IF NEW."branchId" IS DISTINCT FROM application_branch_id THEN
    RAISE EXCEPTION 'partner child branch scope differs from application'
      USING ERRCODE = '23514', CONSTRAINT = 'PartnerChild_application_branch_scope_check';
  END IF;
  IF application_status <> 'ACTIVE'::"PartnerApplicationStatus" THEN
    RAISE EXCEPTION 'partner application must be active when a child is issued'
      USING ERRCODE = '23514', CONSTRAINT = 'PartnerChild_application_active_check';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "ApiCredential_partner_branch_scope_trigger"
BEFORE INSERT OR UPDATE OF "tenantId", "applicationId", "branchId"
ON "ApiCredential"
FOR EACH ROW EXECUTE FUNCTION "enforce_partner_child_branch_scope"();

CREATE TRIGGER "WebhookEndpoint_partner_branch_scope_trigger"
BEFORE INSERT OR UPDATE OF "tenantId", "applicationId", "branchId"
ON "WebhookEndpoint"
FOR EACH ROW EXECUTE FUNCTION "enforce_partner_child_branch_scope"();

CREATE FUNCTION "protect_partner_application_branch_move"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."branchId" IS DISTINCT FROM OLD."branchId" AND (
    EXISTS (
      SELECT 1 FROM "ApiCredential"
      WHERE "tenantId" = OLD."tenantId" AND "applicationId" = OLD."id"
    ) OR EXISTS (
      SELECT 1 FROM "WebhookEndpoint"
      WHERE "tenantId" = OLD."tenantId" AND "applicationId" = OLD."id"
    )
  ) THEN
    RAISE EXCEPTION 'partner application branch cannot move while children exist'
      USING ERRCODE = '23514', CONSTRAINT = 'PartnerApplication_branch_move_check';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "PartnerApplication_branch_move_trigger"
BEFORE UPDATE OF "branchId" ON "PartnerApplication"
FOR EACH ROW EXECUTE FUNCTION "protect_partner_application_branch_move"();

-- Safe default for the installed base. New tenant provisioning may later choose
-- a trial plan explicitly; this backfill only protects accounts that predate
-- Commercial Control Plane enforcement.
INSERT INTO "Plan" ("id", "code", "name", "description", "isActive", "updatedAt")
VALUES ('plan_legacy_full', 'LEGACY_FULL', 'Legacy Full', 'Compatibilidade integral para tenants anteriores a Onda 3.', true, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "PlanVersion" ("id", "planId", "version", "currency", "monthlyPriceCents", "effectiveAt")
SELECT 'plan_version_legacy_full_v1', "id", 1, 'BRL', 0, CURRENT_TIMESTAMP
FROM "Plan" WHERE "code" = 'LEGACY_FULL'
ON CONFLICT ("planId", "version") DO NOTHING;

INSERT INTO "PlanEntitlement" ("id", "planVersionId", "capability", "enabled", "limit")
SELECT 'legacy_ent_' || row_number() OVER (ORDER BY capability), 'plan_version_legacy_full_v1', capability, true, NULL
FROM (VALUES
  ('branches.max'),
  ('users.max'),
  ('integrations.connections.max'),
  ('partner_api.applications.max'),
  ('partner_api.credentials.max'),
  ('ai.requests.month'),
  ('ai.recommendations.monthly'),
  ('ai.executions.monthly'),
  ('ai.cost.daily.cents'),
  ('partner_api.requests.monthly'),
  ('webhooks.endpoints.max'),
  ('webhooks.deliveries.monthly'),
  ('impact.analytics'),
  ('fiscal.mirror'),
  ('onboarding.guided'),
  ('feature.delivery'),
  ('feature.sinapse'),
  ('feature.autopilot'),
  ('feature.public_api'),
  ('feature.advanced_reports')
) AS capabilities(capability)
ON CONFLICT ("planVersionId", "capability") DO NOTHING;

-- New tenants start on a bounded 30-day product trial. The provisioning
-- service resolves this immutable catalog code inside the tenant transaction.
INSERT INTO "Plan" ("id", "code", "name", "description", "isActive", "updatedAt")
VALUES (
  'plan_foundation_trial',
  'FOUNDATION_TRIAL',
  'Foundation Trial',
  'Trial de 30 dias com limites seguros para validacao operacional.',
  true,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("code") DO NOTHING;

INSERT INTO "PlanVersion" ("id", "planId", "version", "currency", "monthlyPriceCents", "effectiveAt")
SELECT 'plan_version_foundation_trial_v1', "id", 1, 'BRL', 0, CURRENT_TIMESTAMP
FROM "Plan" WHERE "code" = 'FOUNDATION_TRIAL'
ON CONFLICT ("planId", "version") DO NOTHING;

INSERT INTO "PlanEntitlement" ("id", "planVersionId", "capability", "enabled", "limit")
SELECT 'trial_ent_' || row_number() OVER (ORDER BY capability),
       version."id", capability, enabled, quota
FROM (VALUES
  ('branches.max', true, 1),
  ('users.max', true, 10),
  ('integrations.connections.max', true, 1),
  ('partner_api.applications.max', true, 3),
  ('partner_api.credentials.max', true, 5),
  ('ai.requests.month', true, 1000),
  ('ai.recommendations.monthly', true, 300),
  ('ai.executions.monthly', true, 50),
  ('ai.cost.daily.cents', true, 5000),
  ('partner_api.requests.monthly', true, 10000),
  ('webhooks.endpoints.max', true, 3),
  ('webhooks.deliveries.monthly', true, 10000),
  ('impact.analytics', true, NULL),
  ('fiscal.mirror', true, NULL),
  ('onboarding.guided', true, NULL),
  ('feature.delivery', true, NULL),
  ('feature.sinapse', true, NULL),
  ('feature.autopilot', false, 0),
  ('feature.public_api', true, NULL),
  ('feature.advanced_reports', true, NULL)
) AS capabilities(capability, enabled, quota)
CROSS JOIN "Plan" AS plan
JOIN "PlanVersion" AS version
  ON version."planId" = plan."id" AND version."version" = 1
WHERE plan."code" = 'FOUNDATION_TRIAL'
ON CONFLICT ("planVersionId", "capability") DO NOTHING;

INSERT INTO "TenantSubscription" (
  "id", "tenantId", "planVersionId", "status", "startsAt",
  "currentPeriodStart", "currentPeriodEnd", "createdBy", "updatedAt"
)
SELECT
  'legacy_sub_' || md5(tenant."id"), tenant."id", 'plan_version_legacy_full_v1',
  'ACTIVE'::"SubscriptionStatus", CURRENT_TIMESTAMP, CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP + INTERVAL '100 years', 'migration:onda3', CURRENT_TIMESTAMP
FROM "Tenant" AS tenant
WHERE NOT EXISTS (
  SELECT 1 FROM "TenantSubscription" AS subscription
  WHERE subscription."tenantId" = tenant."id"
    AND subscription."status" IN ('TRIAL'::"SubscriptionStatus", 'ACTIVE'::"SubscriptionStatus", 'PAST_DUE'::"SubscriptionStatus", 'SUSPENDED'::"SubscriptionStatus")
);

COMMIT;
