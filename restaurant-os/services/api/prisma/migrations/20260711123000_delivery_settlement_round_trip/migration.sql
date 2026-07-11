ALTER TABLE "DeliveryOrder"
  ADD COLUMN "returnDistanceMeters" INTEGER,
  ADD COLUMN "totalTravelMeters" INTEGER,
  ADD COLUMN "returnRouteDurationSec" INTEGER,
  ADD COLUMN "arrivedAt" TIMESTAMP(3),
  ADD COLUMN "settledAt" TIMESTAMP(3),
  ADD COLUMN "returnedAt" TIMESTAMP(3),
  ADD COLUMN "paymentStatus" TEXT NOT NULL DEFAULT 'PENDING',
  ADD COLUMN "paymentMethod" "PaymentMethod",
  ADD COLUMN "amountReceivedCents" INTEGER,
  ADD COLUMN "changeCents" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "settlementPaymentId" TEXT,
  ADD COLUMN "deliveryProofNote" TEXT;

ALTER TABLE "DeliveryOrder"
  ADD CONSTRAINT "DeliveryOrder_round_trip_distance_check"
  CHECK (
    ("returnDistanceMeters" IS NULL OR "returnDistanceMeters" >= 0)
    AND ("totalTravelMeters" IS NULL OR "totalTravelMeters" >= 0)
    AND ("amountReceivedCents" IS NULL OR "amountReceivedCents" >= 0)
    AND "changeCents" >= 0
  );
