-- TOTP secrets are stored only as AES-256-GCM envelopes. Enrollment material
-- is isolated from active credentials and expires before it can be promoted.
CREATE TABLE "MultiFactorCredential" (
    "userId" TEXT NOT NULL,
    "secretCiphertext" BYTEA NOT NULL,
    "secretIv" BYTEA NOT NULL,
    "secretAuthTag" BYTEA NOT NULL,
    "keyVersion" INTEGER NOT NULL DEFAULT 1,
    "lastUsedTimeStep" BIGINT,
    "enabledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MultiFactorCredential_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "MultiFactorCredential_envelope_check" CHECK (
        octet_length("secretIv") = 12
        AND octet_length("secretAuthTag") = 16
        AND octet_length("secretCiphertext") > 0
        AND "keyVersion" > 0
    )
);

CREATE TABLE "MfaEnrollment" (
    "userId" TEXT NOT NULL,
    "secretCiphertext" BYTEA NOT NULL,
    "secretIv" BYTEA NOT NULL,
    "secretAuthTag" BYTEA NOT NULL,
    "keyVersion" INTEGER NOT NULL DEFAULT 1,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MfaEnrollment_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "MfaEnrollment_envelope_check" CHECK (
        octet_length("secretIv") = 12
        AND octet_length("secretAuthTag") = 16
        AND octet_length("secretCiphertext") > 0
        AND "keyVersion" > 0
    )
);

CREATE TABLE "MfaRecoveryCode" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MfaRecoveryCode_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "MfaLoginChallenge" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "authVersion" INTEGER NOT NULL,
    "remember" BOOLEAN NOT NULL DEFAULT false,
    "ip" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MfaLoginChallenge_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "MfaLoginChallenge_tokenHash_key"
    ON "MfaLoginChallenge"("tokenHash");
CREATE INDEX "MfaEnrollment_expiresAt_idx" ON "MfaEnrollment"("expiresAt");
CREATE INDEX "MfaRecoveryCode_userId_usedAt_idx"
    ON "MfaRecoveryCode"("userId", "usedAt");
CREATE INDEX "MfaLoginChallenge_userId_consumedAt_idx"
    ON "MfaLoginChallenge"("userId", "consumedAt");
CREATE INDEX "MfaLoginChallenge_expiresAt_idx"
    ON "MfaLoginChallenge"("expiresAt");

ALTER TABLE "MultiFactorCredential"
    ADD CONSTRAINT "MultiFactorCredential_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MfaEnrollment"
    ADD CONSTRAINT "MfaEnrollment_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MfaRecoveryCode"
    ADD CONSTRAINT "MfaRecoveryCode_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MfaLoginChallenge"
    ADD CONSTRAINT "MfaLoginChallenge_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id")
    ON DELETE CASCADE ON UPDATE CASCADE;
