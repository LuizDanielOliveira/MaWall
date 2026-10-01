-- Existing promotions keep their rules. New reward coupons freeze the product
-- at redemption so later reward edits cannot change what a customer owns.
ALTER TABLE "Coupon" ADD COLUMN "rewardProductId" TEXT;
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_reward_product_scope_fkey"
  FOREIGN KEY ("tenantId", "branchId", "rewardProductId")
  REFERENCES "Product" ("tenantId", "branchId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Coupon" ADD CONSTRAINT "Coupon_reward_product_shape_check"
  CHECK ("rewardProductId" IS NULL OR (
    "storeCustomerAccountId" IS NOT NULL AND "type" = 'FIXED'
    AND "amountOffCents" IS NOT NULL AND "amountOffCents" > 0 AND "maxRedemptions" = 1
    AND NOT "isPublic" AND NOT "isWelcome"
  ));
ALTER TABLE "Coupon" VALIDATE CONSTRAINT "Coupon_reward_product_scope_fkey";
ALTER TABLE "Coupon" VALIDATE CONSTRAINT "Coupon_reward_product_shape_check";
