-- Additive receipt type; no historical command or business row is rewritten.
-- Reading these new receipts with an older worker is not a rollback guarantee.
ALTER TYPE "ProviderCommandType" ADD VALUE IF NOT EXISTS 'PUBLISH_CATALOG_ITEM';
