-- Remove FKs single-column redundantes somente depois de comprovar que cada
-- aresta tenant-scoped equivalente existe e esta validada. Isso faz o banco
-- convergir com o schema Prisma sem reabrir referencias cross-tenant.
BEGIN;

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '5min';

DO $$
DECLARE
  missing_constraints TEXT[];
BEGIN
  SELECT array_agg(required.name ORDER BY required.name)
    INTO missing_constraints
  FROM (
    VALUES
      ('AiRecommendation_tenantId_branchId_fkey'),
      ('Bill_tenantId_branchId_orderId_fkey'),
      ('Bill_tenantId_branchId_tableSessionId_fkey'),
      ('BillItem_tenantId_branchId_billId_fkey'),
      ('BillSplit_tenantId_branchId_billId_fkey'),
      ('BranchSettings_tenantId_branchId_fkey'),
      ('CashMethodReconciliation_tenantId_branchId_cashRegisterId_fkey'),
      ('CashMovement_tenantId_branchId_cashRegisterId_fkey'),
      ('CashRegister_tenantId_branchId_fkey'),
      ('ExternalPaymentRecord_tenantId_branchId_billId_fkey'),
      ('ExternalPaymentRecord_tenantId_branchId_cashRegisterId_fkey'),
      ('KitchenStation_tenantId_branchId_fkey'),
      ('KitchenTicket_tenantId_branchId_fkey'),
      ('KitchenTicket_tenantId_branchId_kitchenStationId_fkey'),
      ('KitchenTicket_tenantId_branchId_orderId_fkey'),
      ('Order_tenantId_branchId_tableSessionId_fkey'),
      ('OrderItem_tenantId_branchId_orderId_fkey'),
      ('OrderItem_tenantId_branchId_productId_fkey'),
      ('Product_tenantId_branchId_fkey'),
      ('RestaurantTable_tenantId_branchId_fkey'),
      ('TableSession_tenantId_branchId_tableId_fkey'),
      ('UserRole_tenantId_roleId_fkey'),
      ('UserRole_tenantId_userId_fkey')
  ) AS required(name)
  WHERE NOT EXISTS (
    SELECT 1
    FROM pg_constraint AS constraint_state
    JOIN pg_class AS table_state
      ON table_state.oid = constraint_state.conrelid
    JOIN pg_namespace AS namespace_state
      ON namespace_state.oid = table_state.relnamespace
    WHERE namespace_state.nspname = current_schema()
      AND constraint_state.conname = required.name
      AND constraint_state.contype = 'f'
      AND constraint_state.convalidated
  );

  IF missing_constraints IS NOT NULL THEN
    RAISE EXCEPTION
      'Cannot remove legacy foreign keys before tenant-scoped replacements are validated'
      USING DETAIL = array_to_string(missing_constraints, ', ');
  END IF;
END $$;

ALTER TABLE "AiRecommendation"
  DROP CONSTRAINT IF EXISTS "AiRecommendation_branchId_fkey";
ALTER TABLE "Bill"
  DROP CONSTRAINT IF EXISTS "Bill_orderId_fkey",
  DROP CONSTRAINT IF EXISTS "Bill_tableSessionId_fkey";
ALTER TABLE "BillItem"
  DROP CONSTRAINT IF EXISTS "BillItem_billId_fkey";
ALTER TABLE "BillSplit"
  DROP CONSTRAINT IF EXISTS "BillSplit_billId_fkey";
ALTER TABLE "BranchSettings"
  DROP CONSTRAINT IF EXISTS "BranchSettings_branchId_fkey";
ALTER TABLE "CashMethodReconciliation"
  DROP CONSTRAINT IF EXISTS "CashMethodReconciliation_cashRegisterId_fkey";
ALTER TABLE "CashMovement"
  DROP CONSTRAINT IF EXISTS "CashMovement_cashRegisterId_fkey";
ALTER TABLE "CashRegister"
  DROP CONSTRAINT IF EXISTS "CashRegister_branchId_fkey";
ALTER TABLE "ExternalPaymentRecord"
  DROP CONSTRAINT IF EXISTS "ExternalPaymentRecord_billId_fkey",
  DROP CONSTRAINT IF EXISTS "ExternalPaymentRecord_cashRegisterId_fkey";
ALTER TABLE "KitchenStation"
  DROP CONSTRAINT IF EXISTS "KitchenStation_branchId_fkey";
ALTER TABLE "KitchenTicket"
  DROP CONSTRAINT IF EXISTS "KitchenTicket_branchId_fkey",
  DROP CONSTRAINT IF EXISTS "KitchenTicket_kitchenStationId_fkey",
  DROP CONSTRAINT IF EXISTS "KitchenTicket_orderId_fkey";
ALTER TABLE "Order"
  DROP CONSTRAINT IF EXISTS "Order_tableSessionId_fkey";
ALTER TABLE "OrderItem"
  DROP CONSTRAINT IF EXISTS "OrderItem_orderId_fkey",
  DROP CONSTRAINT IF EXISTS "OrderItem_productId_fkey";
ALTER TABLE "Product"
  DROP CONSTRAINT IF EXISTS "Product_branchId_fkey";
ALTER TABLE "RestaurantTable"
  DROP CONSTRAINT IF EXISTS "RestaurantTable_branchId_fkey";
ALTER TABLE "TableSession"
  DROP CONSTRAINT IF EXISTS "TableSession_tableId_fkey";
ALTER TABLE "UserRole"
  DROP CONSTRAINT IF EXISTS "UserRole_roleId_fkey",
  DROP CONSTRAINT IF EXISTS "UserRole_userId_fkey";

COMMIT;
