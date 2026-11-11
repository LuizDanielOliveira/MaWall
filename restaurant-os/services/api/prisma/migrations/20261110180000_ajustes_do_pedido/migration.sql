-- AJUSTES DO PEDIDO DO PAINEL (10/11/2026): desconto com motivo e aprovacao,
-- taxa de entrega trocada, servico por conta e acrescimo. Tudo aditivo: as
-- colunas novas nascem nulas (ou zero) e nenhuma linha antiga muda de valor.

ALTER TABLE "Order" ADD COLUMN "discountCents" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Order" ADD COLUMN "discountReason" TEXT;
ALTER TABLE "Order" ADD COLUMN "discountNote" TEXT;
ALTER TABLE "Order" ADD COLUMN "discountApprovedById" TEXT;
ALTER TABLE "Order" ADD COLUMN "discountApprovedByName" TEXT;
ALTER TABLE "Order" ADD COLUMN "surchargeName" TEXT;
ALTER TABLE "Order" ADD COLUMN "surchargeCents" INTEGER NOT NULL DEFAULT 0;

-- NOT VALID aqui; o VALIDATE vem na migracao SEGUINTE
-- (20261110180100_ajustes_do_pedido_validar). O Prisma roda cada arquivo como
-- uma transacao so: com o VALIDATE no mesmo arquivo, o ACCESS EXCLUSIVE do
-- ALTER ficaria de pe durante a varredura. Separado, o VALIDATE so pede
-- SHARE UPDATE EXCLUSIVE (leitura e escrita seguem).
ALTER TABLE "Order" ADD CONSTRAINT "Order_adjustments_check"
  CHECK (
    "discountCents" >= 0
    AND "surchargeCents" >= 0 AND "surchargeCents" <= 5000
    AND ("discountReason" IS NULL OR "discountReason" IN ('CORTESIA', 'ERRO_DA_CASA', 'CLIENTE_FREQUENTE', 'OUTRO'))
  )
  NOT VALID;

ALTER TABLE "Bill" ADD COLUMN "discountReason" TEXT;
ALTER TABLE "Bill" ADD COLUMN "discountNote" TEXT;
ALTER TABLE "Bill" ADD COLUMN "discountApprovedById" TEXT;
ALTER TABLE "Bill" ADD COLUMN "discountApprovedByName" TEXT;
-- O desconto passou do limite % da filial com a autoridade do gerente.
ALTER TABLE "Bill" ADD COLUMN "discountOverLimit" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Bill" ADD COLUMN "serviceFeeOverridePercent" INTEGER;
ALTER TABLE "Bill" ADD COLUMN "serviceReason" TEXT;
ALTER TABLE "Bill" ADD COLUMN "serviceNote" TEXT;
ALTER TABLE "Bill" ADD COLUMN "serviceApprovedById" TEXT;
ALTER TABLE "Bill" ADD COLUMN "serviceApprovedByName" TEXT;

ALTER TABLE "Bill" ADD CONSTRAINT "Bill_adjustments_check"
  CHECK (
    ("serviceFeeOverridePercent" IS NULL OR ("serviceFeeOverridePercent" >= 0 AND "serviceFeeOverridePercent" <= 20))
    AND ("discountReason" IS NULL OR "discountReason" IN ('CORTESIA', 'ERRO_DA_CASA', 'CLIENTE_FREQUENTE', 'OUTRO'))
    AND ("serviceReason" IS NULL OR "serviceReason" IN ('CORTESIA', 'ERRO_DA_CASA', 'CLIENTE_FREQUENTE', 'OUTRO'))
  )
  NOT VALID;

ALTER TABLE "DeliveryOrder" ADD COLUMN "quotedFeeCents" INTEGER;
ALTER TABLE "DeliveryOrder" ADD COLUMN "feeOverrideReason" TEXT;
ALTER TABLE "DeliveryOrder" ADD COLUMN "feeOverrideNote" TEXT;
ALTER TABLE "DeliveryOrder" ADD COLUMN "feeApprovedById" TEXT;
ALTER TABLE "DeliveryOrder" ADD COLUMN "feeApprovedByName" TEXT;

ALTER TABLE "DeliveryOrder" ADD CONSTRAINT "DeliveryOrder_fee_override_check"
  CHECK ("feeOverrideReason" IS NULL OR "feeOverrideReason" IN ('CORTESIA', 'ERRO_DA_CASA', 'CLIENTE_FREQUENTE', 'OUTRO'))
  NOT VALID;

-- O comprovante de uso unico da aprovacao do gerente. So o hash.
CREATE TABLE "ApprovalGrant" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL,
  "branchId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "maxAmountCents" INTEGER NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "approverUserId" TEXT NOT NULL,
  "approverName" TEXT NOT NULL,
  "requestedByUserId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "consumedAt" TIMESTAMP(3),
  "consumedRef" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ApprovalGrant_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ApprovalGrant_action_check" CHECK ("action" IN ('bill.discount.high', 'order.delivery_fee.override', 'bill.service.adjust')),
  CONSTRAINT "ApprovalGrant_amount_check" CHECK ("maxAmountCents" >= 0),
  -- FKs compostas da conta: filial e pessoas do MESMO tenant (tabela nova e
  -- vazia: nada a varrer, a trava e instantanea).
  CONSTRAINT "ApprovalGrant_tenantId_branchId_fkey" FOREIGN KEY ("tenantId", "branchId") REFERENCES "Branch"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ApprovalGrant_tenantId_approverUserId_fkey" FOREIGN KEY ("tenantId", "approverUserId") REFERENCES "User"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ApprovalGrant_tenantId_requestedByUserId_fkey" FOREIGN KEY ("tenantId", "requestedByUserId") REFERENCES "User"("tenantId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ApprovalGrant_tokenHash_key" ON "ApprovalGrant"("tokenHash");
CREATE INDEX "ApprovalGrant_tenantId_branchId_createdAt_idx" ON "ApprovalGrant"("tenantId", "branchId", "createdAt");

-- AS TRES CHAVES NOVAS, para tenant que ja existe (conta nova nasce certa
-- pelo catalogo: `owner` e `manager` sao montados dele inteiro). Os mesmos
-- cargos de `delivery.code.waive` (20260919160000): owner, admin, manager.
INSERT INTO "Permission" ("id", "key", "name", "module", "createdAt", "updatedAt")
VALUES
  ('permission-bill-discount-high', 'bill.discount.high', 'Aprovar desconto alto', 'bill', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('permission-bill-service-adjust', 'bill.service.adjust', 'Mudar o serviço da conta', 'bill', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('permission-order-delivery-fee-override', 'order.delivery_fee.override', 'Mudar a taxa de entrega', 'order', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO UPDATE SET
  "name" = EXCLUDED."name",
  "module" = EXCLUDED."module",
  "updatedAt" = CURRENT_TIMESTAMP;

INSERT INTO "RolePermission" ("id", "roleId", "permissionId", "createdAt")
SELECT
  md5(r."id" || ':' || p."id"),
  r."id",
  p."id",
  CURRENT_TIMESTAMP
FROM "Role" r
JOIN "Permission" p ON p."key" IN ('bill.discount.high', 'bill.service.adjust', 'order.delivery_fee.override')
WHERE r."key" IN ('owner', 'admin', 'manager')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
