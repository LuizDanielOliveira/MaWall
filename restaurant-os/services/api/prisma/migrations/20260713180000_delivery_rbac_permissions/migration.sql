-- Delivery deixa de reutilizar order.create/report.view. As permissões de
-- comando são intencionalmente granulares para limitar impacto operacional e
-- financeiro de cada cargo.
INSERT INTO "Permission" ("id", "key", "name", "module", "createdAt", "updatedAt")
VALUES
  ('permission-delivery-view', 'delivery.view', 'Visualizar delivery', 'delivery', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('permission-delivery-create', 'delivery.create', 'Criar entrega', 'delivery', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('permission-delivery-assign', 'delivery.assign', 'Atribuir entrega', 'delivery', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('permission-delivery-dispatch', 'delivery.dispatch', 'Despachar e otimizar entregas', 'delivery', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('permission-delivery-deliver', 'delivery.deliver', 'Confirmar entrega e recebimento', 'delivery', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('permission-delivery-return', 'delivery.return', 'Confirmar retorno do entregador', 'delivery', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('permission-delivery-config-manage', 'delivery.config.manage', 'Gerenciar configuração do delivery', 'delivery', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('permission-delivery-courier-manage', 'delivery.courier.manage', 'Gerenciar entregadores', 'delivery', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO UPDATE SET
  "name" = EXCLUDED."name",
  "module" = EXCLUDED."module",
  "updatedAt" = CURRENT_TIMESTAMP;

-- Owners e managers preservam a operação completa. Demais cargos recebem
-- somente o mínimo explicitamente necessário; permissões administrativas não
-- são inferidas de order.create.
INSERT INTO "RolePermission" ("id", "roleId", "permissionId", "createdAt")
SELECT
  md5(r."id" || ':' || p."id"),
  r."id",
  p."id",
  CURRENT_TIMESTAMP
FROM "Role" r
JOIN "Permission" p ON p."module" = 'delivery'
WHERE r."key" IN ('owner', 'admin', 'manager')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

-- O garçom mantém somente visualização/criação, sem configurar delivery,
-- gerir entregador, atribuir, despachar, baixar recebimento ou confirmar retorno.
INSERT INTO "RolePermission" ("id", "roleId", "permissionId", "createdAt")
SELECT
  md5(r."id" || ':' || p."id"),
  r."id",
  p."id",
  CURRENT_TIMESTAMP
FROM "Role" r
JOIN "Permission" p
  ON p."key" IN ('delivery.view', 'delivery.create')
WHERE r."key" = 'waiter'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
