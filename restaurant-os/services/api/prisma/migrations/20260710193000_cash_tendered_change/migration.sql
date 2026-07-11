ALTER TABLE "ExternalPaymentRecord"
  ADD COLUMN "tenderedCents" INTEGER,
  ADD COLUMN "changeCents" INTEGER NOT NULL DEFAULT 0;

UPDATE "ExternalPaymentRecord"
SET "tenderedCents" = "amountCents"
WHERE "tenderedCents" IS NULL;

ALTER TABLE "ExternalPaymentRecord"
  ALTER COLUMN "tenderedCents" SET NOT NULL;

ALTER TABLE "ExternalPaymentRecord"
  ADD CONSTRAINT "ExternalPaymentRecord_change_check"
  CHECK (
    "amountCents" > 0
    AND "tenderedCents" >= "amountCents"
    AND "changeCents" = "tenderedCents" - "amountCents"
  );
