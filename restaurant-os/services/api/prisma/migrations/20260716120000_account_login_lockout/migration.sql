-- S2 (plano-apex-total): lockout por conta no login por senha.
-- Complementa o rate-limit por IP contra credential-stuffing distribuído.
ALTER TABLE "User"
  ADD COLUMN "failedLoginAttempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "loginLockedUntil" TIMESTAMP(3);
