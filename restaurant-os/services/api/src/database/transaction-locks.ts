import { Prisma } from '@prisma/client';

type LockedRow = { id: string };

/**
 * Row locks for the small set of aggregates whose transitions must be
 * serialized. Keeping the SQL here makes the locking policy explicit and
 * prevents each service from inventing a subtly different query.
 */
export async function lockRestaurantTableForUpdate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  tableId: string,
) {
  const rows = await tx.$queryRaw<LockedRow[]>(Prisma.sql`
    SELECT "id"
    FROM "RestaurantTable"
    WHERE "id" = ${tableId}
      AND "tenantId" = ${tenantId}
      AND "branchId" = ${branchId}
    FOR UPDATE
  `);

  return rows[0] ?? null;
}

export async function lockBillForUpdate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  billId: string,
) {
  const rows = await tx.$queryRaw<LockedRow[]>(Prisma.sql`
    SELECT "id"
    FROM "Bill"
    WHERE "id" = ${billId}
      AND "tenantId" = ${tenantId}
      AND "branchId" = ${branchId}
    FOR UPDATE
  `);

  return rows[0] ?? null;
}

export async function lockCashRegisterForUpdate(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
  cashRegisterId: string,
) {
  const rows = await tx.$queryRaw<LockedRow[]>(Prisma.sql`
    SELECT "id"
    FROM "CashRegister"
    WHERE "id" = ${cashRegisterId}
      AND "tenantId" = ${tenantId}
      AND "branchId" = ${branchId}
    FOR UPDATE
  `);

  return rows[0] ?? null;
}

/**
 * A payment takes a share lock on the currently open register. Closing the
 * register requires an update lock, so it cannot race past a payment
 * that is about to link itself to that register.
 */
export async function lockOpenCashRegisterForPayment(
  tx: Prisma.TransactionClient,
  tenantId: string,
  branchId: string,
) {
  const rows = await tx.$queryRaw<LockedRow[]>(Prisma.sql`
    SELECT "id"
    FROM "CashRegister"
    WHERE "tenantId" = ${tenantId}
      AND "branchId" = ${branchId}
      AND "status" = 'OPEN'::"CashRegisterStatus"
    ORDER BY "openedAt" DESC NULLS LAST, "createdAt" DESC
    LIMIT 1
    FOR SHARE
  `);

  return rows[0] ?? null;
}
