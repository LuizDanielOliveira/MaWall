import { Prisma } from '@prisma/client';

/**
 * Authoritative ordering for observations of one external identity.
 *
 * Every projection, reconciliation and tombstone decision must use this exact
 * order. Provider time wins first; database clocks then make equal or absent
 * provider timestamps deterministic without letting a checksum pretend to be
 * recency.
 *
 * The SQL fragment intentionally expects the table alias `record`.
 */
export const INTEGRATION_RECORD_WINNER_ORDER_SQL = Prisma.sql`
  COALESCE(record."sourceUpdatedAt", TIMESTAMP '1970-01-01 00:00:00') DESC,
  record."committedAt" DESC NULLS LAST,
  record."ingestedAt" DESC,
  record."checksum" DESC,
  record."id" DESC
`;
