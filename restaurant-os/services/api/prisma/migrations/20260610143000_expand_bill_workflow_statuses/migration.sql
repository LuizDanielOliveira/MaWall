ALTER TYPE "BillStatus" ADD VALUE IF NOT EXISTS 'PAYMENT_REQUESTED' AFTER 'OPEN';
ALTER TYPE "BillStatus" ADD VALUE IF NOT EXISTS 'CLOSED' AFTER 'PAID';

UPDATE "Bill"
SET "status" = 'CLOSED'
WHERE "closedAt" IS NOT NULL
  AND "status" = 'PAID';

UPDATE "Bill" AS bill
SET "status" = 'PAYMENT_REQUESTED'
FROM "TableSession" AS session
JOIN "RestaurantTable" AS restaurant_table
  ON restaurant_table."id" = session."tableId"
WHERE bill."tableSessionId" = session."id"
  AND bill."status" = 'OPEN'
  AND bill."closedAt" IS NULL
  AND restaurant_table."status" = 'WAITING_PAYMENT';

INSERT INTO "Permission" (
  "id",
  "key",
  "name",
  "module",
  "createdAt",
  "updatedAt"
)
VALUES (
  'permission_bill_request_payment',
  'bill.request_payment',
  'Solicitar conta',
  'bill',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
)
ON CONFLICT ("key") DO UPDATE
SET
  "name" = EXCLUDED."name",
  "module" = EXCLUDED."module",
  "updatedAt" = CURRENT_TIMESTAMP;

INSERT INTO "RolePermission" (
  "id",
  "roleId",
  "permissionId",
  "createdAt"
)
SELECT
  md5(role."id" || ':' || permission."id"),
  role."id",
  permission."id",
  CURRENT_TIMESTAMP
FROM "Role" AS role
CROSS JOIN "Permission" AS permission
WHERE role."key" IN ('owner', 'manager', 'waiter', 'cashier')
  AND permission."key" = 'bill.request_payment'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" (
  "id",
  "roleId",
  "permissionId",
  "createdAt"
)
SELECT
  md5(role."id" || ':' || permission."id"),
  role."id",
  permission."id",
  CURRENT_TIMESTAMP
FROM "Role" AS role
CROSS JOIN "Permission" AS permission
WHERE role."key" = 'cashier'
  AND permission."key" = 'table.session.close'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
