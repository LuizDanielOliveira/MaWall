-- DropIndex
DROP INDEX "CashMethodReconciliation_cashRegisterId_method_key";

-- AlterTable
ALTER TABLE "BranchSettings" ADD COLUMN     "accentColor" TEXT;

-- AlterTable
ALTER TABLE "OperationalAlert" ADD COLUMN     "assignedAt" TIMESTAMP(3),
ADD COLUMN     "assignedTo" TEXT,
ADD COLUMN     "autoResolved" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "note" TEXT,
ADD COLUMN     "resolvedReason" TEXT,
ADD COLUMN     "snoozedBy" TEXT,
ADD COLUMN     "snoozedUntil" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "OperationalAlert_assignedTo_idx" ON "OperationalAlert"("assignedTo");

-- CreateIndex
CREATE INDEX "OperationalAlert_snoozedUntil_idx" ON "OperationalAlert"("snoozedUntil");

-- RenameIndex
ALTER INDEX "CashMethodReconciliation_cashRegisterId_closureSequence_method_" RENAME TO "CashMethodReconciliation_cashRegisterId_closureSequence_met_key";
