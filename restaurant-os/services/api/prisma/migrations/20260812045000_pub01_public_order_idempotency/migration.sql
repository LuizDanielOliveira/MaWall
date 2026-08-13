-- PUB-01: bind a public client request id to the complete canonical command,
-- without storing the anonymous request or its tracking bearer in plaintext.
ALTER TABLE "PublicOrderTicket"
  ADD COLUMN "requestFingerprint" TEXT;

ALTER TABLE "PublicOrderTicket"
  ADD CONSTRAINT "PublicOrderTicket_requestFingerprint_format_check"
  CHECK (
    "requestFingerprint" IS NULL
    OR "requestFingerprint" ~ '^[0-9a-f]{64}$'
  ) NOT VALID;

-- Instale a barreira antes de tocar linhas legadas. NOT VALID permite que o
-- scrub atravesse o estado historico, mas ja bloqueia qualquer write concorrente
-- de uma replica N-1 que tente reintroduzir o bearer durante a migration.
ALTER TABLE "IdempotencyKey"
  ADD CONSTRAINT "IdempotencyKey_public_order_receipt_no_bearer_check"
  CHECK (
    "scope" !~ '(^|:)public-order[.]create$'
    OR (
      POSITION('"trackingToken"' IN COALESCE("response"::text, '')) = 0
      AND POSITION('"qrCodeText"' IN COALESCE("response"::text, '')) = 0
    )
  ) NOT VALID;

-- Receipts written by the previous implementation contain the tracking bearer
-- (and possibly Pix copy/paste text) inside IdempotencyKey.response. There is no
-- safe way to derive the ticket id from that journal without handling the
-- bearer again, so legacy replays become an explicit OUTCOME_UNKNOWN: the
-- ticket/link still work, but this key is never re-executed or partially
-- replayed. Clearing fingerprintVersion is the fail-closed boundary: FAILED
-- with a version belongs to the transactional retry lane, while FAILED with
-- no version is the legacy/OUTCOME_UNKNOWN lane. This is a privacy scrub, not
-- a domain rollback.
UPDATE "IdempotencyKey"
SET
  "response" = NULL,
  "status" = 'FAILED',
  "fingerprintVersion" = NULL,
  "receiptVersion" = NULL,
  "completedAt" = NULL,
  "failedAt" = COALESCE("failedAt", CURRENT_TIMESTAMP),
  "lastFailureCode" = 'PUB01_LEGACY_BEARER_SCRUBBED',
  "leaseOwner" = NULL,
  "leaseExpiresAt" = NULL,
  "updatedAt" = CURRENT_TIMESTAMP
WHERE "scope" ~ '(^|:)public-order[.]create$'
  AND "response" IS NOT NULL;

ALTER TABLE "PublicOrderTicket"
  VALIDATE CONSTRAINT "PublicOrderTicket_requestFingerprint_format_check";

ALTER TABLE "IdempotencyKey"
  VALIDATE CONSTRAINT "IdempotencyKey_public_order_receipt_no_bearer_check";
