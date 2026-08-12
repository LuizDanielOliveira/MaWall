-- TEN-01: relações do funil público carregam o tenant e a filial até o banco.
--
-- As linhas existentes são validadas antes de trocar as FKs. Se houver dívida,
-- o deploy falha sem remover a proteção anterior; o operador corrige o dado e
-- repete. As novas constraints são adicionadas antes de derrubar as antigas.

CREATE UNIQUE INDEX "Coupon_tenantId_branchId_id_key"
  ON "Coupon"("tenantId", "branchId", "id");

ALTER TABLE "PublicOrderTicket"
  ADD CONSTRAINT "PublicOrderTicket_coupon_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "couponId")
  REFERENCES "Coupon"("tenantId", "branchId", "id")
  ON DELETE NO ACTION ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "CouponRedemption"
  ADD CONSTRAINT "CouponRedemption_coupon_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "couponId")
  REFERENCES "Coupon"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "CouponRedemption"
  ADD CONSTRAINT "CouponRedemption_ticket_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "ticketId")
  REFERENCES "PublicOrderTicket"("tenantId", "branchId", "id")
  ON DELETE CASCADE ON UPDATE CASCADE
  NOT VALID;

ALTER TABLE "CouponRedemption"
  VALIDATE CONSTRAINT "CouponRedemption_coupon_scope_fkey";
ALTER TABLE "CouponRedemption"
  VALIDATE CONSTRAINT "CouponRedemption_ticket_scope_fkey";
ALTER TABLE "PublicOrderTicket"
  VALIDATE CONSTRAINT "PublicOrderTicket_coupon_scope_fkey";

ALTER TABLE "CouponRedemption"
  DROP CONSTRAINT "CouponRedemption_couponId_fkey";
ALTER TABLE "PublicOrderTicket"
  DROP CONSTRAINT "PublicOrderTicket_couponId_fkey";
