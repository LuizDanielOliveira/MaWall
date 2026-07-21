-- Onda 3: activation and password recovery without shared plaintext passwords.
CREATE TYPE "AccountActionTokenType" AS ENUM ('OWNER_INVITE', 'PASSWORD_RESET');

ALTER TABLE "User" ADD COLUMN "passwordConfiguredAt" TIMESTAMP(3);

-- Every pre-existing user was created with a password. New invited owners are
-- deliberately inserted with NULL until they consume their one-time link.
UPDATE "User"
SET "passwordConfiguredAt" = COALESCE("updatedAt", "createdAt", CURRENT_TIMESTAMP)
WHERE "passwordConfiguredAt" IS NULL;

CREATE TABLE "AccountActionToken" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "type" "AccountActionTokenType" NOT NULL,
  "tokenHash" CHAR(64) NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "consumedAt" TIMESTAMP(3),
  "revokedAt" TIMESTAMP(3),
  "requestedIp" VARCHAR(128),
  "createdBy" VARCHAR(254),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "AccountActionToken_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AccountActionToken_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "AccountActionToken_tokenHash_key"
  ON "AccountActionToken"("tokenHash");
-- Defesa no banco alem do advisory lock da aplicacao: no maximo um token
-- ainda consumivel por usuario/tipo pode existir em qualquer instante.
CREATE UNIQUE INDEX "AccountActionToken_one_live_per_user_type_key"
  ON "AccountActionToken"("userId", "type")
  WHERE "consumedAt" IS NULL AND "revokedAt" IS NULL;
CREATE INDEX "AccountActionToken_userId_type_expiresAt_idx"
  ON "AccountActionToken"("userId", "type", "expiresAt");
CREATE INDEX "AccountActionToken_type_expiresAt_consumedAt_idx"
  ON "AccountActionToken"("type", "expiresAt", "consumedAt");
