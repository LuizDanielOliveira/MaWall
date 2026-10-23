-- One statement: CONCURRENTLY must run outside an implicit multi-command transaction.
-- Match the bounded scheduler's keyset order without indexing completed or unscheduled links.
CREATE INDEX CONCURRENTLY "ChannelOrderLink_pending_preparation_cursor_idx"
  ON "ChannelOrderLink" ("preparationStartAt", "id")
  WHERE "preparationHandledAt" IS NULL
    AND "orderId" IS NOT NULL
    AND "preparationStartAt" IS NOT NULL;
