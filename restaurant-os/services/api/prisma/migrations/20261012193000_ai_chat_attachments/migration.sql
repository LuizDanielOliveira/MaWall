-- Keep document references stable even after extraction retention deletes rows.
ALTER TABLE "AiChatConversation" ADD COLUMN "attachmentSequence" INTEGER NOT NULL DEFAULT 0;
-- Raw uploads are ephemeral. Only redacted, validated extraction is retained.
CREATE TABLE "AiChatAttachment" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "conversationId" TEXT NOT NULL,
  "createdByUserId" TEXT NOT NULL,
  "requestId" UUID NOT NULL,
  "ordinal" INTEGER NOT NULL,
  "ref" VARCHAR(32) NOT NULL,
  "extraction" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AiChatAttachment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AiChatAttachment_conversation_ref_key" ON "AiChatAttachment"("tenantId", "branchId", "conversationId", "ref");
CREATE UNIQUE INDEX "AiChatAttachment_request_ordinal_key" ON "AiChatAttachment"("tenantId", "branchId", "createdByUserId", "requestId", "ordinal");
CREATE INDEX "AiChatAttachment_tenant_daily_idx" ON "AiChatAttachment"("tenantId", "createdAt");

ALTER TABLE "AiChatAttachment" ADD CONSTRAINT "AiChatAttachment_shape_check" CHECK ("ordinal" BETWEEN 0 AND 2 AND "ref" ~ '^doc:[1-9][0-9]*$');
ALTER TABLE "AiChatAttachment" ADD CONSTRAINT "AiChatAttachment_branch_scope_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiChatAttachment" ADD CONSTRAINT "AiChatAttachment_conversation_scope_fkey" FOREIGN KEY ("tenantId", "branchId", "conversationId") REFERENCES "AiChatConversation"("tenantId", "branchId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AiChatAttachment" ADD CONSTRAINT "AiChatAttachment_created_by_scope_fkey" FOREIGN KEY ("tenantId", "createdByUserId") REFERENCES "User"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DataRetentionRun" DROP CONSTRAINT "DataRetentionRun_dataClass_check";
ALTER TABLE "DataRetentionRun" ADD CONSTRAINT "DataRetentionRun_dataClass_check"
  CHECK ("dataClass" IS NULL OR "dataClass" IN (
    'AI_RAW', 'AI_ATTACHMENT', 'AI_DERIVED', 'AI_DECISION', 'AUDIT', 'DOMAIN_EVENT',
    'OPERATIONAL_SNAPSHOT', 'TECHNICAL_TRANSIENT', 'INTEGRATION_HISTORY',
    'COMMERCIAL_LEDGER', 'PERSONAL_INTAKE', 'PERSONAL_REGISTRY', 'PERSONAL_PROSPECT'
  )) NOT VALID;
ALTER TABLE "DataRetentionRun" VALIDATE CONSTRAINT "DataRetentionRun_dataClass_check";

ALTER TABLE "DataRetentionHold" DROP CONSTRAINT "DataRetentionHold_dataClass_check";
ALTER TABLE "DataRetentionHold" ADD CONSTRAINT "DataRetentionHold_dataClass_check"
  CHECK ("dataClass" IS NULL OR "dataClass" IN (
    'AI_RAW', 'AI_ATTACHMENT', 'AI_DERIVED', 'AI_DECISION', 'AUDIT', 'DOMAIN_EVENT',
    'OPERATIONAL_SNAPSHOT', 'TECHNICAL_TRANSIENT', 'INTEGRATION_HISTORY',
    'COMMERCIAL_LEDGER', 'PERSONAL_INTAKE', 'PERSONAL_REGISTRY', 'PERSONAL_PROSPECT'
  )) NOT VALID;
ALTER TABLE "DataRetentionHold" VALIDATE CONSTRAINT "DataRetentionHold_dataClass_check";

ALTER TABLE "AiChatAttachment" VALIDATE CONSTRAINT "AiChatAttachment_branch_scope_fkey";
ALTER TABLE "AiChatAttachment" VALIDATE CONSTRAINT "AiChatAttachment_conversation_scope_fkey";
ALTER TABLE "AiChatAttachment" VALIDATE CONSTRAINT "AiChatAttachment_created_by_scope_fkey";
ALTER TABLE "AiChatAttachment" VALIDATE CONSTRAINT "AiChatAttachment_shape_check";
