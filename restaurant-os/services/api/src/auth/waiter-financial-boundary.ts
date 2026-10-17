/**
 * O garçom encaminha a conta; o caixa registra o recebimento e a encerra.
 * Este teto também cobre permissões antigas e grants em cargos adicionais.
 * Para quem também opera o Caixa, cada chave financeira precisa vir do cargo
 * financeiro. Um cargo Caixa vazio não pode reativar grants de outro cargo.
 */
export const WAITER_FINANCIAL_PERMISSIONS = [
  'bill.close',
  'bill.payment.register',
  'bill.payment.reverse',
  'bill.discount.apply',
  'bill.courtesy.apply',
  'cash_register.manage',
  'cash_register.withdraw',
  'cash_register.adjust',
  'delivery.deliver',
  'delivery.return',
] as const;

export const FINANCIAL_ROLE_KEYS: readonly string[] = [
  'owner',
  'admin',
  'manager',
  'cashier',
];
const FINANCIAL_PERMISSIONS = new Set<string>(WAITER_FINANCIAL_PERMISSIONS);

export function applyWaiterFinancialBoundary(
  roles: readonly string[],
  permissions: readonly string[],
  financialRolePermissions: readonly string[] = [],
): string[] {
  if (!roles.includes('waiter')) {
    return [...permissions];
  }
  const allowedFinancial = new Set(
    roles.some((role) => FINANCIAL_ROLE_KEYS.includes(role))
      ? financialRolePermissions
      : [],
  );
  return permissions.filter(
    (permission) =>
      !FINANCIAL_PERMISSIONS.has(permission) ||
      allowedFinancial.has(permission),
  );
}
