-- Garçom solicita a conta. Recebimento e encerramento são atos do caixa.
-- Remove também grants legados de cortesia/baixa, sem tocar cargos próprios
-- ou os cargos Caixa/Gerente/Proprietário. O teto em UsersService protege
-- cada requisição contra drift e permissões herdadas de um segundo cargo.
SET lock_timeout = '5s';
SET statement_timeout = '5min';

DELETE FROM "RolePermission" AS rp
USING "Role" AS r, "Permission" AS p
WHERE rp."roleId" = r."id"
  AND rp."permissionId" = p."id"
  AND r."key" = 'waiter'
  AND p."key" IN (
    'bill.close',
    'bill.payment.register',
    'bill.payment.reverse',
    'bill.discount.apply',
    'bill.courtesy.apply',
    'cash_register.manage',
    'cash_register.withdraw',
    'cash_register.adjust',
    'delivery.deliver',
    'delivery.return'
  );
