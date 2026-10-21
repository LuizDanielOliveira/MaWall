ALTER TABLE "PaymentCharge" ADD COLUMN "terminalOrderPayload" JSONB;

ALTER TABLE "PaymentCharge" ADD CONSTRAINT "PaymentCharge_terminalOrderPayload_object"
CHECK ("terminalOrderPayload" IS NULL OR jsonb_typeof("terminalOrderPayload") = 'object') NOT VALID;

ALTER TABLE "PaymentCharge" VALIDATE CONSTRAINT "PaymentCharge_terminalOrderPayload_object";
