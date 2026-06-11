INSERT INTO "RolePermission" ("id", "roleId", "permissionId", "createdAt")
SELECT
  gen_random_uuid(),
  role."id",
  permission."id",
  CURRENT_TIMESTAMP
FROM "Role" AS role
INNER JOIN "Permission" AS permission
  ON permission."key" = 'product.view'
WHERE role."key" = 'waiter'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
