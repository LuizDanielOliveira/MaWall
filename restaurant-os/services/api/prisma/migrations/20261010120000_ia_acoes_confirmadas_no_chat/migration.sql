-- Aditiva: acoes que a Sinapse prepara no chat e que so acontecem quando quem
-- pediu confirma (AI_MODE=confirm). Tabela nova, sem backfill.
CREATE TYPE "AiChatActionStatus" AS ENUM ('PROPOSED', 'EXECUTING', 'EXECUTED', 'CANCELLED', 'FAILED');

CREATE TABLE "AiChatAction" (
 "id" TEXT NOT NULL,
 "tenantId" TEXT NOT NULL,
 "branchId" TEXT NOT NULL,
 "conversationId" TEXT NOT NULL,
 "createdByUserId" TEXT NOT NULL,
 "actionKey" VARCHAR(64) NOT NULL,
 "payload" JSONB NOT NULL,
 "preview" JSONB NOT NULL,
 "status" "AiChatActionStatus" NOT NULL DEFAULT 'PROPOSED',
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "confirmedAt" TIMESTAMP(3),
 "result" JSONB,
 "errorMessage" VARCHAR(500),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "AiChatAction_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "AiChatAction_tenantId_branchId_id_key" ON "AiChatAction"("tenantId", "branchId", "id");
CREATE INDEX "AiChatAction_conversation_created_idx" ON "AiChatAction"("tenantId", "branchId", "conversationId", "createdAt");

ALTER TABLE "AiChatAction" ADD CONSTRAINT "AiChatAction_branch_scope_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "AiChatAction" VALIDATE CONSTRAINT "AiChatAction_branch_scope_fkey";
ALTER TABLE "AiChatAction" ADD CONSTRAINT "AiChatAction_conversation_scope_fkey" FOREIGN KEY ("tenantId", "branchId", "conversationId") REFERENCES "AiChatConversation"("tenantId", "branchId", "id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "AiChatAction" VALIDATE CONSTRAINT "AiChatAction_conversation_scope_fkey";
ALTER TABLE "AiChatAction" ADD CONSTRAINT "AiChatAction_created_by_scope_fkey" FOREIGN KEY ("tenantId", "createdByUserId") REFERENCES "User"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "AiChatAction" VALIDATE CONSTRAINT "AiChatAction_created_by_scope_fkey";
