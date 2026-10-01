CREATE TABLE "StoreCustomerPaymentProfile" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "tenantId" TEXT NOT NULL,
  "accountId" TEXT NOT NULL,
  "merchantAccountRef" VARCHAR(128) NOT NULL,
  "environment" VARCHAR(12) NOT NULL,
  "providerCustomerId" VARCHAR(128),
  "consentAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
ALTER TABLE "StoreCustomerPaymentProfile" ADD CONSTRAINT "StoreCustomerPaymentProfile_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "Tenant"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StoreCustomerPaymentProfile" ADD CONSTRAINT "StoreCustomerPaymentProfile_account_scope_fkey" FOREIGN KEY ("tenantId", "accountId") REFERENCES "StoreCustomerAccount"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "StoreCustomerPaymentProfile" ADD CONSTRAINT "StoreCustomerPaymentProfile_environment_check" CHECK ("environment" IN ('sandbox','production'));
ALTER TABLE "StoreCustomerPaymentProfile" VALIDATE CONSTRAINT "StoreCustomerPaymentProfile_tenantId_fkey";
ALTER TABLE "StoreCustomerPaymentProfile" VALIDATE CONSTRAINT "StoreCustomerPaymentProfile_account_scope_fkey";
ALTER TABLE "StoreCustomerPaymentProfile" VALIDATE CONSTRAINT "StoreCustomerPaymentProfile_environment_check";
CREATE UNIQUE INDEX "StoreCustomerPaymentProfile_owner_merchant_key" ON "StoreCustomerPaymentProfile"("tenantId","accountId","merchantAccountRef","environment");
CREATE INDEX "StoreCustomerPaymentProfile_tenantId_accountId_idx" ON "StoreCustomerPaymentProfile"("tenantId","accountId");
