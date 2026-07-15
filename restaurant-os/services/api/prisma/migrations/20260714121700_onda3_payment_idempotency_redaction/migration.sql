-- Reduz receipts financeiros legados ao identificador mínimo necessário para
-- replay. O payload anterior podia conter a conta completa e dados do cliente.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

UPDATE "IdempotencyKey"
SET
  "resourceType" = 'Bill',
  "resourceId" = COALESCE(
    NULLIF("resourceId", ''),
    NULLIF("response"->>'id', ''),
    NULLIF("response"->>'billId', '')
  ),
  "response" = jsonb_strip_nulls(
    jsonb_build_object(
      'billId',
      COALESCE(
        NULLIF("resourceId", ''),
        NULLIF("response"->>'id', ''),
        NULLIF("response"->>'billId', '')
      )
    )
  ),
  "expiresAt" = TIMESTAMP '9999-12-31 23:59:59.999',
  "updatedAt" = CURRENT_TIMESTAMP
WHERE "scope" LIKE 'bill.register-payment%'
  AND "status" = 'COMPLETED'::"IdempotencyKeyStatus";

COMMIT;
