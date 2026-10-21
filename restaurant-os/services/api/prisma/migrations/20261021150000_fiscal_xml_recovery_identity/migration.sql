-- Expand-only: immutable, hash-bound replacements of invalid legacy authorization XML.
-- Existing objects and the append-only reconciliation journal are preserved.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE "FiscalDocument"
  DROP CONSTRAINT "FiscalDocument_shape_check",
  ADD CONSTRAINT "FiscalDocument_shape_check" CHECK (
    "issuerProvider" ~ '^[A-Z][A-Z0-9_]{2,31}$'
    AND "providerRef" ~ '^[A-Za-z0-9_-]{8,64}$'
    AND "sefazEnvironment" IN ('HOMOLOGACAO', 'PRODUCAO')
    AND ("series" IS NULL OR "series" BETWEEN 0 AND 999)
    AND ("number" IS NULL OR "number" BETWEEN 1 AND 999999999)
    AND ("accessKey" IS NULL OR "accessKey" ~ '^[0-9]{6}[0-9A-Z]{12}[0-9]{2}65[0-9]{22}$')
    AND ("authorizationProtocol" IS NULL OR "authorizationProtocol" ~ '^([0-9]{15}|[0-9]{17})$')
    AND "totalCents" >= 0
    AND ("recipientTaxId" IS NULL OR "recipientTaxId" ~ '^([0-9]{11}|[0-9A-Z]{12}[0-9]{2})$')
    AND "presenceIndicator" IN (1, 4, 5)
    AND ("statusCode" IS NULL OR "statusCode" ~ '^[A-Za-z0-9_.-]{1,64}$')
    AND ("statusMessage" IS NULL OR char_length(btrim("statusMessage")) >= 1)
    AND ("xmlStorageKey" IS NULL OR (
      "accessKey" IS NOT NULL
      AND "xmlStorageKey" IN ( 'fiscal-xml/' || "tenantId" || '/' || "branchId"
        || '/20' || substr("accessKey", 3, 2) || '/' || substr("accessKey", 5, 2)
        || '/' || "accessKey" || '-nfce.xml',
        'fiscal-xml/' || "tenantId" || '/' || "branchId"
        || '/20' || substr("accessKey", 3, 2) || '/' || substr("accessKey", 5, 2)
        || '/' || "accessKey" || '-nfce-' || "xmlSha256" || '.xml'
      )
    ))
    AND ("xmlSha256" IS NULL OR "xmlSha256" ~ '^[0-9a-f]{64}$')
    AND (("xmlStorageKey" IS NULL) = ("xmlSha256" IS NULL))
    AND ("cancellationXmlStorageKey" IS NULL OR (
      "accessKey" IS NOT NULL
      AND "cancellationXmlStorageKey" = 'fiscal-xml/' || "tenantId" || '/' || "branchId"
        || '/20' || substr("accessKey", 3, 2) || '/' || substr("accessKey", 5, 2)
        || '/' || "accessKey" || '-cancelamento.xml'
    ))
    AND ("cancellationXmlSha256" IS NULL OR "cancellationXmlSha256" ~ '^[0-9a-f]{64}$')
    AND (("cancellationXmlStorageKey" IS NULL) = ("cancellationXmlSha256" IS NULL))
    AND ("danfeUrl" IS NULL OR "danfeUrl" ~ '^https://[^[:space:]]+$')
    AND ("qrCodeUrl" IS NULL OR "qrCodeUrl" ~ '^https?://[^[:space:]]+$')
  ) NOT VALID;
ALTER TABLE "FiscalDocument"
  VALIDATE CONSTRAINT "FiscalDocument_shape_check";
COMMIT;
