-- TEN-01: relações do funil público carregam o tenant e a filial até o banco.
--
-- As linhas existentes são validadas antes de trocar as FKs. Se houver dívida,
-- o deploy falha sem remover a proteção anterior; o operador corrige o dado e
-- repete. As novas constraints são validadas antes de remover as FKs simples;
-- a troca preserva o N-1 e elimina a semântica conflitante de ON DELETE SET NULL.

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

-- As FKs simples antigas precisam sair: PublicOrderTicket_couponId_fkey tinha
-- ON DELETE SET NULL e anularia a nova protecao composta NO ACTION. O N-1 nao
-- possui rota de delete de Coupon (desativacao e por `active=false`), portanto
-- esta troca de constraint nao quebra um writer antigo durante rollback.
ALTER TABLE "CouponRedemption"
  DROP CONSTRAINT "CouponRedemption_couponId_fkey";
ALTER TABLE "PublicOrderTicket"
  DROP CONSTRAINT "PublicOrderTicket_couponId_fkey";
