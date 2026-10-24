import { Prisma } from '@prisma/client';
import type { FiscalScope } from './fiscal-sale';

/** Same eligibility for reconciliation and the missing-recipient alert.
 * The sale builder rechecks scope, fiscal authority, original amounts and
 * payment evidence before a provider call. A successful dispatch journal is
 * needed when iFood delivers and no local DeliveryOrder exists.
 */
export function fiscalIfoodBillQueries(
  scope: FiscalScope,
  since: Date,
  until: Date,
  options: { limit: number | null; missingRecipient?: boolean },
): Prisma.Sql[] {
  const missing = options.missingRecipient === true;
  const saleAt = Prisma.sql`COALESCE(d."dispatchedAt", dispatched."respondedAt", b."closedAt")`;
  const recipient = Prisma.sql`COALESCE(NULLIF(f."recipientTaxId", ''), NULLIF(l."customerDocument", ''))`;
  const projection =
    options.limit === null
      ? Prisma.sql`COUNT(*)::int AS "count"`
      : missing
        ? Prisma.sql`b."id", ${saleAt} AS "saleAt", COUNT(*) OVER()::int AS "count"`
        : Prisma.sql`b."id", ${saleAt} AS "saleAt"`;
  const recipientFilter = missing
    ? Prisma.sql`${recipient} IS NULL`
    : Prisma.sql`${recipient} IS NOT NULL`;
  // Disjoint statements keep the tenant guard's explicit AND-only proof.
  const states = [
    Prisma.sql`b."channel" = 'DELIVERY' AND b."status" = 'CLOSED' AND ${recipientFilter}`,
    Prisma.sql`b."channel" = 'DELIVERY' AND b."status" NOT IN ('CLOSED', 'CANCELLED')
      AND COALESCE(d."dispatchedAt", dispatched."respondedAt") IS NOT NULL AND ${recipientFilter}`,
    ...(!missing
      ? [Prisma.sql`b."channel" = 'TAKEAWAY' AND b."status" = 'CLOSED'`]
      : []),
  ];
  const end =
    options.limit === null ? Prisma.sql`< ${until}` : Prisma.sql`<= ${until}`;
  const ordering =
    options.limit === null
      ? Prisma.empty
      : Prisma.sql`ORDER BY ${saleAt}, b."id" LIMIT ${options.limit}`;
  return states.map(
    (state) => Prisma.sql`
    SELECT ${projection} FROM "Bill" b
    JOIN "Order" o ON o."id" = b."orderId"
      AND o."tenantId" = b."tenantId" AND o."branchId" = b."branchId"
    JOIN "ChannelOrderLink" l ON l."orderId" = o."id"
      AND l."tenantId" = b."tenantId" AND l."branchId" = b."branchId"
    JOIN "IntegrationConnection" c ON c."id" = l."connectionId"
      AND c."tenantId" = b."tenantId" AND c."branchId" = b."branchId"
    LEFT JOIN "DeliveryOrder" d ON d."orderId" = o."id"
      AND d."tenantId" = b."tenantId" AND d."branchId" = b."branchId"
    LEFT JOIN "FiscalDocument" f ON f."billId" = b."id"
      AND f."tenantId" = b."tenantId" AND f."branchId" = b."branchId"
      AND f."status" = 'PENDING'
    LEFT JOIN LATERAL (
      SELECT MIN(j."respondedAt") AS "respondedAt" FROM "ProviderCommandJournal" j
      WHERE j."tenantId" = b."tenantId" AND j."branchId" = b."branchId"
        AND d."dispatchedAt" IS NULL
        AND j."connectionId" = l."connectionId" AND j."merchantRef" = l."merchantRef"
        AND j."externalId" = l."externalId" AND j."type" = 'DISPATCH_ORDER'
        AND j."status" = 'SUCCEEDED'
    ) dispatched ON true
    WHERE b."tenantId" = ${scope.tenantId} AND b."branchId" = ${scope.branchId}
      AND o."origin" = 'IFOOD' AND o."originRef" = l."externalId"
      AND c."provider" = 'ifood' AND c."status" IN ('ACTIVE', 'DEGRADED')
      AND b."status" <> 'CANCELLED' AND COALESCE(d."status"::text, '') <> 'CANCELLED'
      AND ${state}
      AND ${saleAt} >= ${since} AND ${saleAt} ${end}
      AND EXISTS (SELECT 1 FROM "IntegrationAuthorityPolicy" p
        WHERE p."tenantId" = b."tenantId" AND p."branchId" = b."branchId"
          AND p."connectionId" = l."connectionId" AND p."entityType" = 'ORDER'
          AND p."authorityMode" = 'RESTAURANT_OS_SOR' AND p."ownsFiscal" = true
          AND p."ownsOrderLifecycle" = true
          AND p."decidedAt" <= l."materializedAt" AND p."decidedAt" <= ${saleAt})
      AND NOT EXISTS (SELECT 1 FROM "FiscalDocument" done
        WHERE done."tenantId" = b."tenantId" AND done."branchId" = b."branchId"
          AND done."billId" = b."id" AND done."status" <> 'PENDING')
    ${ordering}
  `,
  );
}
