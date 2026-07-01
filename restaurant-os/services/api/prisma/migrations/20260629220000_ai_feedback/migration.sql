-- Feedback humano sobre decisões da IA (Fase 7): dataset + observabilidade.
CREATE TYPE "AiFeedbackVerdict" AS ENUM ('ACCEPTED', 'REJECTED', 'IGNORED');

CREATE TABLE "AiFeedback" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "decisionLogId" TEXT NOT NULL,
  "verdict" "AiFeedbackVerdict" NOT NULL,
  "note" TEXT,
  "createdBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "AiFeedback_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AiFeedback_tenantId_branchId_createdAt_idx"
  ON "AiFeedback"("tenantId", "branchId", "createdAt");
CREATE INDEX "AiFeedback_decisionLogId_idx" ON "AiFeedback"("decisionLogId");

ALTER TABLE "AiFeedback"
  ADD CONSTRAINT "AiFeedback_decisionLogId_fkey"
  FOREIGN KEY ("decisionLogId") REFERENCES "AiDecisionLog"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
