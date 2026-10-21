-- Structured certification references retain the existing grant record and
-- expiry invariants. Legacy free-text references remain stored but cannot
-- authorize production until reviewed through the structured grant API.
ALTER TABLE "TerminalOrdersGrant" DROP CONSTRAINT "TerminalOrdersGrant_shape_check";
ALTER TABLE "TerminalOrdersGrant" ADD CONSTRAINT "TerminalOrdersGrant_shape_check" CHECK (
  char_length("reason") BETWEEN 3 AND 500
  AND char_length("evidenceRef") BETWEEN 3 AND 8192
  AND "expiresAt" > "grantedAt"
) NOT VALID;
ALTER TABLE "TerminalOrdersGrant" VALIDATE CONSTRAINT "TerminalOrdersGrant_shape_check";
