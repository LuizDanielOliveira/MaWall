ALTER TABLE "MultiFactorCredential"
    ADD CONSTRAINT "MultiFactorCredential_timestep_check" CHECK (
        "lastUsedTimeStep" IS NULL OR "lastUsedTimeStep" >= 0
    );

ALTER TABLE "MfaEnrollment"
    ADD CONSTRAINT "MfaEnrollment_lifecycle_check" CHECK (
        "expiresAt" > "createdAt"
    );

ALTER TABLE "MfaLoginChallenge"
    ADD CONSTRAINT "MfaLoginChallenge_lifecycle_check" CHECK (
        "authVersion" > 0
        AND "expiresAt" > "createdAt"
        AND ("consumedAt" IS NULL OR "consumedAt" >= "createdAt")
    );

-- The service locks User before replacing a challenge. This partial unique
-- index is the database-level backstop against two concurrent active tokens.
CREATE UNIQUE INDEX "MfaLoginChallenge_one_unconsumed_per_user_key"
    ON "MfaLoginChallenge"("userId") WHERE "consumedAt" IS NULL;
