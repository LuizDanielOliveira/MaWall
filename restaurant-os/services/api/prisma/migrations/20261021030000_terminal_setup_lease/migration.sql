ALTER TABLE "PaymentTerminal"
  ADD COLUMN "setupOperation" TEXT,
  ADD COLUMN "setupOperationUntil" TIMESTAMP(3),
  ADD CONSTRAINT "PaymentTerminal_setup_operation_pair"
    CHECK (("setupOperation" IS NULL) = ("setupOperationUntil" IS NULL));
