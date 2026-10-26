-- New writes were already checked by NOT VALID; validate old nullable rows
-- without the stronger lock held by the initial column/constraint addition.
ALTER TABLE "PublicOrderTicket" VALIDATE CONSTRAINT "PublicOrderTicket_marketing_scope_fkey";
