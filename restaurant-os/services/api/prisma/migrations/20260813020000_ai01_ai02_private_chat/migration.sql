BEGIN;

CREATE TYPE "AiChatRole" AS ENUM ('USER', 'ASSISTANT');
CREATE TYPE "AiChatRequestStatus" AS ENUM (
  'CLAIMED',
  'CANCEL_REQUESTED',
  'ABORTED',
  'COMPLETED'
);

CREATE TABLE "AiChatConversation" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "createdByUserId" TEXT NOT NULL,
  "initialRequestId" UUID NOT NULL,
  "title" VARCHAR(160) NOT NULL,
  "requiredPermissions" TEXT[] NOT NULL DEFAULT ARRAY['report.view']::TEXT[],
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AiChatConversation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AiChatMessage" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "createdByUserId" TEXT NOT NULL,
  "role" "AiChatRole" NOT NULL,
  "content" TEXT NOT NULL,
  "source" VARCHAR(32),
  "metadata" JSONB,
  "clientRequestId" UUID,
  "replyToMessageId" TEXT,
  "requestStatus" "AiChatRequestStatus",
  "requestLeaseToken" UUID,
  "requestLeaseExpiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AiChatMessage_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AiChatConversationShare" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "sharedWithUserId" TEXT NOT NULL,
  "sharedByUserId" TEXT NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AiChatConversationShare_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "AiChatTenantSlot" (
  "tenantId" TEXT NOT NULL,
  "slot" INTEGER NOT NULL,
  "requestId" UUID,
  "leaseToken" UUID,
  "leaseExpiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AiChatTenantSlot_pkey" PRIMARY KEY ("tenantId", "slot")
);

CREATE TABLE "AiChatUserRateLimit" (
  "tenantId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "windowStartedAt" TIMESTAMP(3) NOT NULL,
  "count" INTEGER NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AiChatUserRateLimit_pkey" PRIMARY KEY ("tenantId", "userId")
);

ALTER TABLE "AiChatMessage"
  ADD CONSTRAINT "AiChatMessage_role_shape_check" CHECK (
    ("role" = 'USER'
      AND "clientRequestId" IS NOT NULL
      AND "requestStatus" IS NOT NULL
      AND "replyToMessageId" IS NULL
      AND "source" IS NULL)
    OR
    ("role" = 'ASSISTANT'
      AND "clientRequestId" IS NULL
      AND "requestStatus" IS NULL
      AND "requestLeaseToken" IS NULL
      AND "requestLeaseExpiresAt" IS NULL
      AND "replyToMessageId" IS NOT NULL
      AND "source" IN ('llm', 'deterministic'))
  ) NOT VALID;
ALTER TABLE "AiChatMessage"
  ADD CONSTRAINT "AiChatMessage_request_lease_shape_check" CHECK (
    ("requestStatus" = 'CLAIMED'
      AND "requestLeaseToken" IS NOT NULL
      AND "requestLeaseExpiresAt" IS NOT NULL)
    OR
    ("requestStatus" IN ('CANCEL_REQUESTED', 'ABORTED', 'COMPLETED')
      AND "requestLeaseToken" IS NULL
      AND "requestLeaseExpiresAt" IS NULL)
    OR "requestStatus" IS NULL
  ) NOT VALID;
ALTER TABLE "AiChatConversationShare"
  ADD CONSTRAINT "AiChatConversationShare_distinct_users_check"
  CHECK ("sharedWithUserId" <> "sharedByUserId") NOT VALID;
ALTER TABLE "AiChatConversation"
  ADD CONSTRAINT "AiChatConversation_permission_footprint_check" CHECK (
    cardinality("requiredPermissions") >= 1
    AND array_position("requiredPermissions", NULL) IS NULL
    AND "requiredPermissions" @> ARRAY['report.view']::TEXT[]
  ) NOT VALID;
ALTER TABLE "AiChatTenantSlot"
  ADD CONSTRAINT "AiChatTenantSlot_slot_check"
  CHECK ("slot" IN (0, 1)) NOT VALID;
ALTER TABLE "AiChatTenantSlot"
  ADD CONSTRAINT "AiChatTenantSlot_lease_shape_check" CHECK (
    ("requestId" IS NULL AND "leaseToken" IS NULL AND "leaseExpiresAt" IS NULL)
    OR
    ("requestId" IS NOT NULL AND "leaseToken" IS NOT NULL AND "leaseExpiresAt" IS NOT NULL)
  ) NOT VALID;
ALTER TABLE "AiChatUserRateLimit"
  ADD CONSTRAINT "AiChatUserRateLimit_count_check"
  CHECK ("count" >= 1 AND "count" <= 8) NOT VALID;

CREATE UNIQUE INDEX "AiChatConversation_tenantId_branchId_id_key"
  ON "AiChatConversation"("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "AiChatConversation_initial_request_key"
  ON "AiChatConversation"(
    "tenantId", "branchId", "createdByUserId", "initialRequestId"
  );
CREATE INDEX "AiChatConversation_owner_updated_idx"
  ON "AiChatConversation"(
    "tenantId", "branchId", "createdByUserId", "updatedAt", "id"
  );

CREATE UNIQUE INDEX "AiChatMessage_tenantId_branchId_conversationId_id_key"
  ON "AiChatMessage"("tenantId", "branchId", "conversationId", "id");
CREATE UNIQUE INDEX "AiChatMessage_user_request_key"
  ON "AiChatMessage"(
    "tenantId", "branchId", "createdByUserId", "clientRequestId", "role"
  );
CREATE UNIQUE INDEX "AiChatMessage_assistant_reply_key"
  ON "AiChatMessage"(
    "tenantId", "branchId", "conversationId", "replyToMessageId", "role"
  );
CREATE INDEX "AiChatMessage_conversation_created_idx"
  ON "AiChatMessage"(
    "tenantId", "branchId", "conversationId", "createdAt", "id"
  );
CREATE INDEX "AiChatMessage_request_owner_idx"
  ON "AiChatMessage"(
    "tenantId", "branchId", "createdByUserId", "clientRequestId"
  );

CREATE UNIQUE INDEX "AiChatConversationShare_recipient_key"
  ON "AiChatConversationShare"(
    "tenantId", "conversationId", "sharedWithUserId"
  );
CREATE INDEX "AiChatConversationShare_recipient_active_idx"
  ON "AiChatConversationShare"(
    "tenantId", "branchId", "sharedWithUserId", "revokedAt"
  );

CREATE INDEX "AiChatTenantSlot_lease_expiry_idx"
  ON "AiChatTenantSlot"("leaseExpiresAt");
CREATE INDEX "AiChatUserRateLimit_window_idx"
  ON "AiChatUserRateLimit"("windowStartedAt");

ALTER TABLE "AiChatConversation"
  ADD CONSTRAINT "AiChatConversation_branch_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiChatConversation"
  ADD CONSTRAINT "AiChatConversation_created_by_scope_fkey"
  FOREIGN KEY ("tenantId", "createdByUserId")
  REFERENCES "User"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AiChatMessage"
  ADD CONSTRAINT "AiChatMessage_branch_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiChatMessage"
  ADD CONSTRAINT "AiChatMessage_conversation_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "conversationId")
  REFERENCES "AiChatConversation"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiChatMessage"
  ADD CONSTRAINT "AiChatMessage_created_by_scope_fkey"
  FOREIGN KEY ("tenantId", "createdByUserId")
  REFERENCES "User"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiChatMessage"
  ADD CONSTRAINT "AiChatMessage_reply_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "conversationId", "replyToMessageId")
  REFERENCES "AiChatMessage"("tenantId", "branchId", "conversationId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AiChatConversationShare"
  ADD CONSTRAINT "AiChatConversationShare_branch_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId")
  REFERENCES "Branch"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiChatConversationShare"
  ADD CONSTRAINT "AiChatConversationShare_conversation_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "conversationId")
  REFERENCES "AiChatConversation"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiChatConversationShare"
  ADD CONSTRAINT "AiChatConversationShare_recipient_scope_fkey"
  FOREIGN KEY ("tenantId", "sharedWithUserId")
  REFERENCES "User"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiChatConversationShare"
  ADD CONSTRAINT "AiChatConversationShare_actor_scope_fkey"
  FOREIGN KEY ("tenantId", "sharedByUserId")
  REFERENCES "User"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AiChatTenantSlot"
  ADD CONSTRAINT "AiChatTenantSlot_tenant_scope_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiChatUserRateLimit"
  ADD CONSTRAINT "AiChatUserRateLimit_tenant_scope_fkey"
  FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiChatUserRateLimit"
  ADD CONSTRAINT "AiChatUserRateLimit_user_scope_fkey"
  FOREIGN KEY ("tenantId", "userId")
  REFERENCES "User"("tenantId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "AiChatConversation"
  VALIDATE CONSTRAINT "AiChatConversation_branch_scope_fkey";
ALTER TABLE "AiChatConversation"
  VALIDATE CONSTRAINT "AiChatConversation_created_by_scope_fkey";
ALTER TABLE "AiChatConversation"
  VALIDATE CONSTRAINT "AiChatConversation_permission_footprint_check";
ALTER TABLE "AiChatMessage"
  VALIDATE CONSTRAINT "AiChatMessage_branch_scope_fkey";
ALTER TABLE "AiChatMessage"
  VALIDATE CONSTRAINT "AiChatMessage_conversation_scope_fkey";
ALTER TABLE "AiChatMessage"
  VALIDATE CONSTRAINT "AiChatMessage_created_by_scope_fkey";
ALTER TABLE "AiChatMessage"
  VALIDATE CONSTRAINT "AiChatMessage_reply_scope_fkey";
ALTER TABLE "AiChatMessage"
  VALIDATE CONSTRAINT "AiChatMessage_role_shape_check";
ALTER TABLE "AiChatMessage"
  VALIDATE CONSTRAINT "AiChatMessage_request_lease_shape_check";
ALTER TABLE "AiChatConversationShare"
  VALIDATE CONSTRAINT "AiChatConversationShare_branch_scope_fkey";
ALTER TABLE "AiChatConversationShare"
  VALIDATE CONSTRAINT "AiChatConversationShare_conversation_scope_fkey";
ALTER TABLE "AiChatConversationShare"
  VALIDATE CONSTRAINT "AiChatConversationShare_recipient_scope_fkey";
ALTER TABLE "AiChatConversationShare"
  VALIDATE CONSTRAINT "AiChatConversationShare_actor_scope_fkey";
ALTER TABLE "AiChatConversationShare"
  VALIDATE CONSTRAINT "AiChatConversationShare_distinct_users_check";
ALTER TABLE "AiChatTenantSlot"
  VALIDATE CONSTRAINT "AiChatTenantSlot_tenant_scope_fkey";
ALTER TABLE "AiChatTenantSlot"
  VALIDATE CONSTRAINT "AiChatTenantSlot_slot_check";
ALTER TABLE "AiChatTenantSlot"
  VALIDATE CONSTRAINT "AiChatTenantSlot_lease_shape_check";
ALTER TABLE "AiChatUserRateLimit"
  VALIDATE CONSTRAINT "AiChatUserRateLimit_tenant_scope_fkey";
ALTER TABLE "AiChatUserRateLimit"
  VALIDATE CONSTRAINT "AiChatUserRateLimit_user_scope_fkey";
ALTER TABLE "AiChatUserRateLimit"
  VALIDATE CONSTRAINT "AiChatUserRateLimit_count_check";

COMMIT;
