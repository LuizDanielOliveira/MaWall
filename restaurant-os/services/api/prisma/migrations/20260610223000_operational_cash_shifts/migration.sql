CREATE TYPE "ShiftStatus" AS ENUM ('OPEN', 'CLOSED');

ALTER TABLE "CashRegister"
ADD COLUMN "shiftId" TEXT,
ADD COLUMN "expectedCashCents" INTEGER,
ADD COLUMN "differenceCents" INTEGER,
ADD COLUMN "note" TEXT;

ALTER TABLE "CashMovement"
ADD COLUMN "reason" TEXT;

ALTER TABLE "Shift"
ADD COLUMN "status" "ShiftStatus" NOT NULL DEFAULT 'OPEN',
ADD COLUMN "note" TEXT;

UPDATE "Shift"
SET "status" = CASE
  WHEN "closedAt" IS NULL THEN 'OPEN'::"ShiftStatus"
  ELSE 'CLOSED'::"ShiftStatus"
END;

ALTER TABLE "CashRegister"
ADD CONSTRAINT "CashRegister_shiftId_fkey"
FOREIGN KEY ("shiftId") REFERENCES "Shift"("id")
ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "CashRegister_shiftId_idx" ON "CashRegister"("shiftId");
CREATE INDEX "Shift_status_idx" ON "Shift"("status");

CREATE UNIQUE INDEX "CashRegister_one_open_per_branch_key"
ON "CashRegister"("tenantId", "branchId")
WHERE "status" = 'OPEN';

CREATE UNIQUE INDEX "Shift_one_open_per_branch_key"
ON "Shift"("tenantId", "branchId")
WHERE "status" = 'OPEN';
