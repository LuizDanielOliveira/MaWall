import { applyWaiterFinancialBoundary } from './waiter-financial-boundary';

describe('garçom encaminha; caixa recebe', () => {
  const grants = [
    'bill.view',
    'bill.request_payment',
    'table.session.close',
    'bill.payment.register',
    'bill.close',
    'bill.payment.reverse',
    'bill.discount.apply',
    'bill.courtesy.apply',
    'cash_register.manage',
    'cash_register.withdraw',
    'cash_register.adjust',
    'delivery.deliver',
    'delivery.return',
  ];

  it.each([['waiter'], ['waiter', 'cargo-customizado']])(
    'retira baixa financeira de grants legados/adicionais: %s',
    (...roles) => {
      expect(applyWaiterFinancialBoundary(roles, grants)).toEqual([
        'bill.view',
        'bill.request_payment',
        'table.session.close',
      ]);
    },
  );

  it.each(['owner', 'admin', 'manager', 'cashier'])(
    'preserva um segundo cargo financeiro explícito: %s',
    (role) => {
      expect(
        applyWaiterFinancialBoundary(['waiter', role], grants, grants),
      ).toEqual(grants);
      expect(
        applyWaiterFinancialBoundary(['waiter', role], ['bill.view']),
      ).toEqual(['bill.view']);
    },
  );

  it('cargo financeiro vazio não reativa grants de outro cargo', () => {
    expect(
      applyWaiterFinancialBoundary(['waiter', 'cashier', 'extra'], grants, []),
    ).toEqual(['bill.view', 'bill.request_payment', 'table.session.close']);
    expect(
      applyWaiterFinancialBoundary(['waiter', 'cashier', 'extra'], grants, [
        'bill.payment.register',
      ]),
    ).toEqual([
      'bill.view',
      'bill.request_payment',
      'table.session.close',
      'bill.payment.register',
    ]);
  });

  it('preserva cargos personalizados de caixa que não são garçom', () => {
    expect(applyWaiterFinancialBoundary(['caixa-noturno'], grants)).toEqual(
      grants,
    );
  });
});
