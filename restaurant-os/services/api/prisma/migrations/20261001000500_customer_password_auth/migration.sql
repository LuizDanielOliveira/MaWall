-- Additive: existing OTP accounts cannot be claimed by registering a password.
ALTER TABLE "StoreCustomerAccount"
 ADD COLUMN "passwordHash" VARCHAR(256),
 ADD COLUMN "recoveryEmail" VARCHAR(254),
 ADD COLUMN "recoveryEmailVerifiedAt" TIMESTAMP(3),
 ADD COLUMN "passwordChangedAt" TIMESTAMP(3),
 ADD COLUMN "crmCustomerId" TEXT;
CREATE UNIQUE INDEX "Customer_tenantId_id_key" ON "Customer"("tenantId", "id");
ALTER TABLE "StoreCustomerAccount" ADD CONSTRAINT "StoreCustomerAccount_crm_scope_fkey"
 FOREIGN KEY ("tenantId", "crmCustomerId") REFERENCES "Customer"("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StoreCustomerAccount" ADD CONSTRAINT "StoreCustomerAccount_password_shape_check" CHECK (
 ("passwordHash" IS NULL OR "passwordHash" LIKE '$argon2id$%') AND
 ("recoveryEmailVerifiedAt" IS NULL OR "recoveryEmail" IS NOT NULL));
CREATE TABLE "StoreCustomerAuthToken" (
 "id" TEXT NOT NULL PRIMARY KEY,
 "tenantId" TEXT NOT NULL,
 "accountId" TEXT NOT NULL,
 "kind" VARCHAR(20) NOT NULL,
 "tokenHash" CHAR(64) NOT NULL,
 "expiresAt" TIMESTAMP(3) NOT NULL,
 "consumedAt" TIMESTAMP(3),
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE "StoreCustomerAuthToken" ADD CONSTRAINT "StoreCustomerAuthToken_kind_check" CHECK ("kind" IN ('VERIFY_EMAIL', 'PASSWORD_RESET'));
ALTER TABLE "StoreCustomerAuthToken" ADD CONSTRAINT "StoreCustomerAuthToken_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StoreCustomerAuthToken" ADD CONSTRAINT "StoreCustomerAuthToken_account_scope_fkey" FOREIGN KEY ("tenantId", "accountId") REFERENCES "StoreCustomerAccount"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE UNIQUE INDEX "StoreCustomerAuthToken_tenantId_tokenHash_key" ON "StoreCustomerAuthToken"("tenantId", "tokenHash");
CREATE INDEX "StoreCustomerAuthToken_tenantId_accountId_kind_idx" ON "StoreCustomerAuthToken"("tenantId", "accountId", "kind");
CREATE INDEX "StoreCustomerAuthToken_expiresAt_idx" ON "StoreCustomerAuthToken"("expiresAt");
ALTER TABLE "StoreCustomerAccount" VALIDATE CONSTRAINT "StoreCustomerAccount_crm_scope_fkey";
ALTER TABLE "StoreCustomerAccount" VALIDATE CONSTRAINT "StoreCustomerAccount_password_shape_check";
ALTER TABLE "StoreCustomerAuthToken" VALIDATE CONSTRAINT "StoreCustomerAuthToken_kind_check";
ALTER TABLE "StoreCustomerAuthToken" VALIDATE CONSTRAINT "StoreCustomerAuthToken_tenantId_fkey";
ALTER TABLE "StoreCustomerAuthToken" VALIDATE CONSTRAINT "StoreCustomerAuthToken_account_scope_fkey";
