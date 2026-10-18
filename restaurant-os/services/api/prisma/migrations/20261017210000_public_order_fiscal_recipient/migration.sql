ALTER TABLE "PublicOrderTicket"
ADD COLUMN "fiscalRecipientTaxId" VARCHAR(14);

ALTER TABLE "PublicOrderTicket"
ADD CONSTRAINT "PublicOrderTicket_fiscalRecipientTaxId_shape"
CHECK ("fiscalRecipientTaxId" IS NULL OR "fiscalRecipientTaxId" ~ '^([0-9]{11}|[0-9A-Z]{12}[0-9]{2})$');
