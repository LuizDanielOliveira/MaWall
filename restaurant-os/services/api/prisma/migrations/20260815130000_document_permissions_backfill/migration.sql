-- ============================================================================
-- Documentos/impressão deixam de depender de um script manual.
--
-- As 9 chaves `document.*` nasceram em prisma/seed-documents-permissions.ts e
-- NUNCA entraram em migração. Consequência provada: uma conta cujo cargo `owner`
-- foi clonado da conta-modelo antes de alguém rodar o script fica sem elas, o
-- dono leva 403 ao imprimir a conta, e o cargo `owner` é protegido — nem ele nem
-- ninguém consegue devolver a chave pela tela (RolesService.setPermissions
-- recusa cargo protegido). Sem esta migração, a tela honesta (que agora lê o
-- dado em vez de desenhar tudo marcado) mostraria corretamente um buraco que o
-- produto se recusa a fechar.
--
-- Escopo deliberado: `owner` e `admin`. São os cargos definidos como acesso
-- administrativo e são exatamente os que a UI não deixa corrigir. Cargos
-- operacionais (waiter/kitchen/bar/cashier/stock) NÃO entram aqui — quem tirou
-- `document.print_cash` do caixa de propósito não pode recebê-la de volta sem
-- pedir; para esses, o script continua sendo a ferramenta, com alvo e dry-run.
-- ============================================================================

-- `Permission` é catálogo GLOBAL (não tem tenantId no schema): a chave é a mesma
-- para todo mundo. Ids determinísticos para a migração ser reexecutável e para
-- casar com o que o script já grava por upsert de `key`.
INSERT INTO "Permission" ("id", "key", "name", "module", "createdAt", "updatedAt")
VALUES
  ('permission-document-view', 'document.view', 'Visualizar documentos', 'document', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('permission-document-print', 'document.print', 'Imprimir documentos', 'document', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('permission-document-reprint', 'document.reprint', 'Reimprimir documentos', 'document', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('permission-document-print-kitchen', 'document.print_kitchen', 'Imprimir comanda da cozinha', 'document', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('permission-document-print-bar', 'document.print_bar', 'Imprimir comanda do bar', 'document', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('permission-document-print-bill', 'document.print_bill', 'Imprimir conta / recibo', 'document', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('permission-document-print-cash', 'document.print_cash', 'Imprimir resumo de caixa', 'document', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('permission-document-print-report', 'document.print_report', 'Imprimir relatório', 'document', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('permission-document-print-purchase-order', 'document.print_purchase_order', 'Imprimir pedido de compra', 'document', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("key") DO UPDATE SET
  "name" = EXCLUDED."name",
  "module" = EXCLUDED."module",
  "updatedAt" = CURRENT_TIMESTAMP;

-- O vínculo é por tenant (RolePermission deriva o tenant do Role). Alcança as
-- contas existentes E a conta-modelo — o que conserta os clones futuros de
-- graça, porque `provision` copia os cargos dela.
INSERT INTO "RolePermission" ("id", "roleId", "permissionId", "createdAt")
SELECT
  md5(r."id" || ':' || p."id"),
  r."id",
  p."id",
  CURRENT_TIMESTAMP
FROM "Role" r
JOIN "Permission" p ON p."module" = 'document'
WHERE r."key" IN ('owner', 'admin')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
