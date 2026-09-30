-- Additive and rollback-readable by the previous application. No financial tables.
ALTER TABLE "StoreCustomerOtp"
  ADD COLUMN "verificationProvider" VARCHAR(24) NOT NULL DEFAULT 'LOCAL',
  ADD COLUMN "providerServiceSid" VARCHAR(34),
  ADD COLUMN "providerVerificationSid" VARCHAR(34),
  ADD COLUMN "providerApprovedAt" TIMESTAMP(3);

ALTER TABLE "StoreCustomerOtp" ADD CONSTRAINT "StoreCustomerOtp_verify_provider_check" CHECK (
  ("verificationProvider" = 'LOCAL' AND "providerServiceSid" IS NULL AND "providerVerificationSid" IS NULL AND "providerApprovedAt" IS NULL)
  OR
  ("verificationProvider" = 'TWILIO_VERIFY' AND "channel" = 'SMS'
    AND "providerServiceSid" IS NOT NULL
    AND "providerServiceSid" ~ '^VA[0-9a-fA-F]{32}$'
    AND ("providerVerificationSid" IS NULL OR "providerVerificationSid" ~ '^VE[0-9a-fA-F]{32}$')
    AND ("providerApprovedAt" IS NULL OR "providerVerificationSid" IS NOT NULL))
);
