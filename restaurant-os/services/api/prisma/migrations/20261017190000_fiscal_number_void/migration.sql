BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';
CREATE TABLE "FiscalNumberVoid" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "issuerCompanyRef" VARCHAR(18) NOT NULL,
  "cnpj" VARCHAR(14) NOT NULL,
  "sefazEnvironment" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "series" INTEGER NOT NULL,
  "firstNumber" INTEGER NOT NULL,
  "lastNumber" INTEGER NOT NULL,
  "reason" VARCHAR(255) NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PROCESSING',
  "statusCode" VARCHAR(64),
  "statusMessage" VARCHAR(500),
  "protocol" VARCHAR(20),
  "xmlStorageKey" VARCHAR(255),
  "xmlSha256" CHAR(64),
  "requestedBy" VARCHAR(64) NOT NULL,
  "attempts" INTEGER NOT NULL DEFAULT 1,
  "leaseToken" VARCHAR(36),
  "leaseExpiresAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FiscalNumberVoid_pkey" PRIMARY KEY ("id")
);
ALTER TABLE "FiscalNumberVoid" ADD CONSTRAINT "FiscalNumberVoid_shape_check" CHECK (
    "issuerCompanyRef" ~ '^[0-9]{1,18}$' AND "cnpj" ~ '^[0-9A-Z]{12}[0-9]{2}$'
    AND "sefazEnvironment" IN ('HOMOLOGACAO', 'PRODUCAO')
    AND "year" BETWEEN 2000 AND 2099 AND "series" BETWEEN 1 AND 999
    AND "firstNumber" BETWEEN 1 AND 999999999
    AND "lastNumber" BETWEEN "firstNumber" AND 999999999
    AND length(btrim("reason")) BETWEEN 15 AND 255
    AND "attempts" BETWEEN 1 AND 100
    AND "status" IN ('PROCESSING', 'UNKNOWN', 'AUTHORIZED', 'REJECTED')
    AND ("status" <> 'AUTHORIZED' OR ("protocol" IS NOT NULL AND "xmlStorageKey" IS NOT NULL AND "xmlSha256" IS NOT NULL))
  ) NOT VALID;
ALTER TABLE "FiscalNumberVoid" VALIDATE CONSTRAINT "FiscalNumberVoid_shape_check";
CREATE UNIQUE INDEX "FiscalNumberVoid_tenantId_branchId_id_key" ON "FiscalNumberVoid" ("tenantId", "branchId", "id");
CREATE UNIQUE INDEX "FiscalNumberVoid_range_key" ON "FiscalNumberVoid" ("tenantId", "branchId", "cnpj", "sefazEnvironment", "year", "series", "firstNumber", "lastNumber");
CREATE INDEX "FiscalNumberVoid_tenantId_branchId_createdAt_idx" ON "FiscalNumberVoid" ("tenantId", "branchId", "createdAt");
ALTER TABLE "FiscalNumberVoid" ADD CONSTRAINT "FiscalNumberVoid_branch_scope_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch" ("tenantId", "id") ON DELETE RESTRICT ON UPDATE CASCADE NOT VALID;
ALTER TABLE "FiscalNumberVoid" VALIDATE CONSTRAINT "FiscalNumberVoid_branch_scope_fkey";
COMMIT;
