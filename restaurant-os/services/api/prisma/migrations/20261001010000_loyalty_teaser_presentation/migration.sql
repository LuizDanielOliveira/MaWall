-- Additive branch presentation. Existing points, rewards and balances are untouched.
ALTER TABLE "BranchSettings" ADD COLUMN "publicLoyaltyTeaser" JSONB;
ALTER TABLE "BranchSettings" ADD CONSTRAINT "BranchSettings_loyalty_teaser_object_check"
CHECK ("publicLoyaltyTeaser" IS NULL OR jsonb_typeof("publicLoyaltyTeaser") = 'object') NOT VALID;
ALTER TABLE "BranchSettings" VALIDATE CONSTRAINT "BranchSettings_loyalty_teaser_object_check";
