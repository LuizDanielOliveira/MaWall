import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../database/prisma.service';
import type { FiscalScope } from './fiscal-sale';
import { fiscalIfoodBillQueries } from './fiscal-ifood-queries';

/** Estados disjuntos usados pela passada fiscal e pelo aviso de CPF pendente. */
export function fiscalDeliveryDueStates(): Prisma.Sql[] {
  return [
    Prisma.sql`b."status" = 'CLOSED'`,
    Prisma.sql`b."status" = 'PAID' AND d."dispatchedAt" IS NOT NULL AND d."status" <> 'CANCELLED'`,
    Prisma.sql`b."status" IN ('OPEN', 'PAYMENT_REQUESTED', 'PARTIALLY_PAID')
      AND d."dispatchedAt" IS NOT NULL AND d."status" <> 'CANCELLED'
      AND d."paymentMethod" IN ('CASH', 'PIX_EXTERNAL', 'VOUCHER')`,
  ];
}

/**
 * A entrega sem CPF nao cria nota. Conta diretamente as vendas elegiveis,
 * inclusive as anteriores a 24 h, para que a pendencia nao fique invisivel.
 * O total vem do banco e a amostra e limitada; nunca le dados do cliente.
 */
export async function deliveriesAwaitingRecipient(
  prisma: PrismaService,
  scope: FiscalScope,
  enabledAt: Date,
  now: Date,
  limit: number,
): Promise<{ count: number; billIds: string[] }> {
  const queues = await Promise.all(
    fiscalDeliveryDueStates().map(
      (predicate) =>
        prisma.$queryRaw<Array<{ id: string; saleAt: Date; count: number }>>`
        SELECT b."id", COALESCE(d."dispatchedAt", b."closedAt") AS "saleAt",
          COUNT(*) OVER()::int AS "count"
        FROM "Bill" b
        JOIN "Order" o ON o."id" = b."orderId"
          AND o."tenantId" = b."tenantId" AND o."branchId" = b."branchId"
        LEFT JOIN "DeliveryOrder" d ON d."orderId" = o."id"
          AND d."tenantId" = b."tenantId" AND d."branchId" = b."branchId"
        WHERE b."tenantId" = ${scope.tenantId} AND b."branchId" = ${scope.branchId}
          AND b."channel" = 'DELIVERY' AND o."origin" <> 'IFOOD' AND b."totalCents" > 0
          AND ${predicate} AND COALESCE(d."status"::text, '') <> 'CANCELLED'
          AND COALESCE(d."dispatchedAt", b."closedAt") >= ${enabledAt}
          AND COALESCE(d."dispatchedAt", b."closedAt") <= ${now}
          AND NOT EXISTS (SELECT 1 FROM "PublicOrderTicket" t
            WHERE t."orderId" = o."id" AND t."tenantId" = b."tenantId"
              AND t."branchId" = b."branchId" AND t."fiscalRecipientTaxId" IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM "FiscalDocument" f
            WHERE f."billId" = b."id" AND f."tenantId" = b."tenantId" AND f."branchId" = b."branchId"
              AND f."status" NOT IN ('PENDING', 'DISCARDED'))
          AND NOT EXISTS (SELECT 1 FROM "FiscalDocument" f
            WHERE f."billId" = b."id" AND f."tenantId" = b."tenantId" AND f."branchId" = b."branchId"
              AND f."status" <> 'DISCARDED' AND f."recipientTaxId" IS NOT NULL)
          AND NOT EXISTS (SELECT 1 FROM "ExternalPaymentRecord" p
            WHERE p."billId" = b."id" AND p."tenantId" = b."tenantId"
              AND p."branchId" = b."branchId" AND p."method" = 'CHANNEL_PREPAID')
        ORDER BY COALESCE(d."dispatchedAt", b."closedAt"), b."id" LIMIT ${limit}
      `,
    ),
  );
  queues.push(
    ...(await Promise.all(
      fiscalIfoodBillQueries(scope, enabledAt, now, {
        limit,
        missingRecipient: true,
      }).map((query) =>
        prisma.$queryRaw<Array<{ id: string; saleAt: Date; count: number }>>(
          query,
        ),
      ),
    )),
  );
  return {
    count: queues.reduce((total, rows) => total + (rows[0]?.count ?? 0), 0),
    billIds: queues
      .flat()
      .sort(
        (a, b) =>
          a.saleAt.getTime() - b.saleAt.getTime() || a.id.localeCompare(b.id),
      )
      .slice(0, limit)
      .map((row) => row.id),
  };
}
