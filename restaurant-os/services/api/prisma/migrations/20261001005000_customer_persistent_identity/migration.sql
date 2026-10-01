-- Additive: legacy bearers and explicitly accepted notices keep their meaning.
ALTER TABLE "BranchSettings" ADD COLUMN "publicRequireCustomerAccountBeforePayment" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BranchSettings" ADD COLUMN "publicCustomerSavedCardsEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "StoreCustomerAccount" ADD COLUMN "privacyNoticePresentedVersion" VARCHAR(40), ADD COLUMN "privacyNoticePresentedAt" TIMESTAMP(3);
ALTER TABLE "PublicOrderTicket" ADD COLUMN "privacyNoticePresentedVersion" VARCHAR(40), ADD COLUMN "privacyNoticePresentedAt" TIMESTAMP(3);
ALTER TABLE "StoreCustomerPaymentProfile" ADD COLUMN "providerRecoveryEmailRef" TEXT, ADD COLUMN "providerCreateAttemptedAt" TIMESTAMP(3);

CREATE TABLE "StoreCustomerDeviceSession" (
 "id" TEXT NOT NULL,
 "tenantId" TEXT NOT NULL,
 "accountId" TEXT NOT NULL,
 "refreshTokenHash" CHAR(64) NOT NULL,
 "previousRefreshTokenHash" CHAR(64),
 "csrfTokenHash" CHAR(64) NOT NULL,
 "rotationSecretRef" TEXT,
 "rotationValidUntil" TIMESTAMP(3),
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "revokedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "StoreCustomerDeviceSession_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "StoreCustomerDeviceSession" ADD CONSTRAINT "StoreCustomerDeviceSession_account_scope_fkey" FOREIGN KEY ("tenantId", "accountId") REFERENCES "StoreCustomerAccount"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "StoreCustomerDeviceSession" VALIDATE CONSTRAINT "StoreCustomerDeviceSession_account_scope_fkey";
ALTER TABLE "StoreCustomerDeviceSession" ADD CONSTRAINT "StoreCustomerDeviceSession_hash_shape_check" CHECK ("refreshTokenHash" ~ '^[a-f0-9]{64}$' AND "csrfTokenHash" ~ '^[a-f0-9]{64}$' AND ("previousRefreshTokenHash" IS NULL OR "previousRefreshTokenHash" ~ '^[a-f0-9]{64}$')) NOT VALID;
ALTER TABLE "StoreCustomerDeviceSession" VALIDATE CONSTRAINT "StoreCustomerDeviceSession_hash_shape_check";
ALTER TABLE "StoreCustomerDeviceSession" ADD CONSTRAINT "StoreCustomerDeviceSession_rotation_shape_check" CHECK (("rotationSecretRef" IS NULL AND "rotationValidUntil" IS NULL) OR ("rotationSecretRef" IS NOT NULL AND "rotationSecretRef" LIKE 'scoped:v%:%' AND "rotationValidUntil" IS NOT NULL)) NOT VALID;
ALTER TABLE "StoreCustomerDeviceSession" VALIDATE CONSTRAINT "StoreCustomerDeviceSession_rotation_shape_check";
CREATE UNIQUE INDEX "StoreCustomerDeviceSession_tenantId_refreshTokenHash_key" ON "StoreCustomerDeviceSession"("tenantId", "refreshTokenHash");
CREATE UNIQUE INDEX "StoreCustomerDeviceSession_tenantId_accountId_id_key" ON "StoreCustomerDeviceSession"("tenantId", "accountId", "id");
CREATE INDEX "StoreCustomerDeviceSession_tenantId_previousRefreshTokenHash_idx" ON "StoreCustomerDeviceSession"("tenantId", "previousRefreshTokenHash");
CREATE INDEX "StoreCustomerDeviceSession_tenantId_accountId_idx" ON "StoreCustomerDeviceSession"("tenantId", "accountId");
CREATE INDEX "StoreCustomerDeviceSession_expiresAt_idx" ON "StoreCustomerDeviceSession"("expiresAt");
ALTER TABLE "StoreCustomerSession" ADD COLUMN "deviceSessionId" TEXT;
ALTER TABLE "StoreCustomerSession" ADD CONSTRAINT "StoreCustomerSession_device_scope_fkey" FOREIGN KEY ("tenantId", "accountId", "deviceSessionId") REFERENCES "StoreCustomerDeviceSession"("tenantId", "accountId", "id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "StoreCustomerSession" VALIDATE CONSTRAINT "StoreCustomerSession_device_scope_fkey";

CREATE UNIQUE INDEX "Customer_tenantId_branchId_id_key" ON "Customer"("tenantId", "branchId", "id");
CREATE TABLE "StoreCustomerBranchContact" (
 "id" TEXT NOT NULL,
 "tenantId" TEXT NOT NULL,
 "accountId" TEXT NOT NULL,
 "branchId" TEXT NOT NULL,
 "customerId" TEXT NOT NULL,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "StoreCustomerBranchContact_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "StoreCustomerBranchContact" ADD CONSTRAINT "StoreCustomerBranchContact_account_scope_fkey" FOREIGN KEY ("tenantId", "accountId") REFERENCES "StoreCustomerAccount"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE NOT VALID;
ALTER TABLE "StoreCustomerBranchContact" VALIDATE CONSTRAINT "StoreCustomerBranchContact_account_scope_fkey";
ALTER TABLE "StoreCustomerBranchContact" ADD CONSTRAINT "StoreCustomerBranchContact_customer_scope_fkey" FOREIGN KEY ("tenantId", "branchId", "customerId") REFERENCES "Customer"("tenantId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "StoreCustomerBranchContact" VALIDATE CONSTRAINT "StoreCustomerBranchContact_customer_scope_fkey";
CREATE UNIQUE INDEX "StoreCustomerBranchContact_tenantId_accountId_branchId_key" ON "StoreCustomerBranchContact"("tenantId", "accountId", "branchId");
CREATE UNIQUE INDEX "StoreCustomerBranchContact_tenantId_branchId_customerId_key" ON "StoreCustomerBranchContact"("tenantId", "branchId", "customerId");
-- Only existing explicit one-account ownership may be carried forward. No phone-based adoption.
INSERT INTO "StoreCustomerBranchContact"("id", "tenantId", "accountId", "branchId", "customerId")
 SELECT gen_random_uuid()::text, a."tenantId", a."id", c."branchId", c."id"
 FROM "StoreCustomerAccount" a JOIN "Customer" c ON c."tenantId"=a."tenantId" AND c."id"=a."crmCustomerId"
 WHERE a."erasedAt" IS NULL AND NOT EXISTS (
   SELECT 1 FROM "StoreCustomerAccount" other WHERE other."tenantId"=a."tenantId" AND other."crmCustomerId"=a."crmCustomerId" AND other."id"<>a."id"
 );

ALTER TABLE "StoreCustomerAccount" ADD CONSTRAINT "StoreCustomerAccount_presented_notice_check" CHECK (("privacyNoticePresentedVersion" IS NULL AND "privacyNoticePresentedAt" IS NULL) OR ("privacyNoticePresentedVersion" IS NOT NULL AND "privacyNoticePresentedVersion" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}([.-][A-Za-z0-9]{1,12})?$' AND "privacyNoticePresentedAt" IS NOT NULL)) NOT VALID;
ALTER TABLE "StoreCustomerAccount" VALIDATE CONSTRAINT "StoreCustomerAccount_presented_notice_check";
ALTER TABLE "PublicOrderTicket" ADD CONSTRAINT "PublicOrderTicket_presented_notice_check" CHECK (("privacyNoticePresentedVersion" IS NULL AND "privacyNoticePresentedAt" IS NULL) OR ("privacyNoticePresentedVersion" IS NOT NULL AND "privacyNoticePresentedVersion" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}([.-][A-Za-z0-9]{1,12})?$' AND "privacyNoticePresentedAt" IS NOT NULL)) NOT VALID;
ALTER TABLE "PublicOrderTicket" VALIDATE CONSTRAINT "PublicOrderTicket_presented_notice_check";
