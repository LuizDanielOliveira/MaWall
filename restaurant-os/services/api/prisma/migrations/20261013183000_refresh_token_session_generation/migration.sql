-- Unversioned tokens cannot prove which session generation issued them.
-- Fail closed: existing tokens and writes from an old application get sentinel
-- zero. Do not backfill from User.authVersion: that would promote stale tokens.
-- User.authVersion starts at 1; all new application issuances persist it.
ALTER TABLE "RefreshToken"
  ADD COLUMN "authVersion" INTEGER NOT NULL DEFAULT 0;
