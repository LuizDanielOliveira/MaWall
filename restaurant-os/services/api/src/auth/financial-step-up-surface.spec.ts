import { CashMovementType } from '@prisma/client';
import { BillsController } from '../bills/bills.controller';
import { CashRegistersController } from '../cash-registers/cash-registers.controller';
import { REQUIRE_IDEMPOTENCY } from '../domain-events/require-idempotency.decorator';
import { PaymentsController } from '../payments/payments.controller';

const user = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  email: 'owner@example.test',
  authVersion: 1,
};

function idempotencyKernel() {
  return {
    runTransactional: jest.fn(
      ({ handler }: { handler: (command: { id: string }) => unknown }) =>
        handler({ id: 'command-1' }),
    ),
  };
}

describe('financial step-up surfaces', () => {
  it('blocks a high discount before the bill service runs', async () => {
    const bills = { applyDiscount: jest.fn() };
    const policy = {
      isHighDiscount: jest.fn().mockReturnValue(true),
      require: jest.fn().mockRejectedValue(new Error('step-up required')),
    };
    const controller = new BillsController(
      bills as never,
      idempotencyKernel() as never,
      policy as never,
    );

    // Quem tem `bill.discount.high` (dono/gerente) prova o segundo fator.
    await expect(
      controller.applyDiscount(
        user as never,
        'bill-1',
        {
          discountCents: 5_000,
          note: 'Cortesia autorizada',
        },
        ['bill.discount.apply', 'bill.discount.high'],
      ),
    ).rejects.toThrow('step-up required');
    expect(policy.require).toHaveBeenCalledWith(user, 'bill.discount.high');
    expect(bills.applyDiscount).not.toHaveBeenCalled();
  });

  it('desconto alto do caixa sem o comprovante do gerente: APPROVAL_REQUIRED (10/11/2026)', async () => {
    const bills = { applyDiscount: jest.fn() };
    const policy = {
      isHighDiscount: jest.fn().mockReturnValue(true),
      require: jest.fn(),
    };
    const controller = new BillsController(
      bills as never,
      idempotencyKernel() as never,
      policy as never,
    );

    const refused = await controller
      .applyDiscount(
        user as never,
        'bill-1',
        { discountCents: 5_000, note: 'Cortesia' },
        ['bill.discount.apply'],
      )
      .catch((error: { getResponse: () => { code: string } }) => error);
    expect(
      (refused as { getResponse: () => { code: string } }).getResponse().code,
    ).toBe('APPROVAL_REQUIRED');
    // Nem o segundo fator do caixa basta mais: o desconto alto e do gerente.
    expect(policy.require).not.toHaveBeenCalled();
    expect(bills.applyDiscount).not.toHaveBeenCalled();
  });

  it('blocks payment reversal inside the idempotent command handler', async () => {
    const bills = { reversePayment: jest.fn() };
    const idempotency = idempotencyKernel();
    const policy = {
      require: jest.fn().mockRejectedValue(new Error('step-up required')),
    };
    const controller = new BillsController(
      bills as never,
      idempotency as never,
      policy as never,
    );

    await expect(
      controller.reversePayment(
        user as never,
        'bill-1',
        'payment-1',
        {
          kind: 'VOID',
          amountCents: 1_000,
          reason: 'Pagamento duplicado',
        } as never,
        'reversal-key-001',
      ),
    ).rejects.toThrow('step-up required');
    expect(idempotency.runTransactional).toHaveBeenCalledTimes(1);
    expect(policy.require).toHaveBeenCalledWith(user, 'bill.payment.reverse');
    expect(bills.reversePayment).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: 'wallet withdrawal',
      invoke: (controller: CashRegistersController) =>
        controller.withdrawWallet(user as never, {
          entryIds: ['entry-1'],
          note: 'Deposito no banco',
        }),
      action: 'cash.wallet.withdraw',
      serviceMethod: 'withdraw',
    },
    {
      name: 'cash withdrawal movement',
      invoke: (controller: CashRegistersController) =>
        controller.createMovement(
          user as never,
          'cash-1',
          {
            type: CashMovementType.WITHDRAWAL,
            amountCents: 1_000,
            reason: 'Sangria',
          },
          'movement-key-001',
        ),
      action: 'cash.movement.withdraw',
      serviceMethod: 'createMovement',
    },
    {
      name: 'cash register reopen',
      invoke: (controller: CashRegistersController) =>
        controller.reopen(user as never, 'cash-1', 'reopen-key-001'),
      action: 'cash-register.reopen',
      serviceMethod: 'reopen',
    },
  ])('blocks $name before its service mutation', async (entry) => {
    const registers = {
      createMovement: jest.fn(),
      reopen: jest.fn(),
    };
    const wallet = { withdraw: jest.fn() };
    const policy = {
      requiresCashMovement: jest.fn().mockReturnValue(true),
      require: jest.fn().mockRejectedValue(new Error('step-up required')),
    };
    const controller = new CashRegistersController(
      registers as never,
      wallet as never,
      idempotencyKernel() as never,
      policy as never,
    );

    await expect(entry.invoke(controller)).rejects.toThrow('step-up required');
    expect(policy.require).toHaveBeenCalledWith(user, entry.action);
    const target =
      entry.serviceMethod === 'withdraw'
        ? wallet.withdraw
        : registers[entry.serviceMethod as 'createMovement' | 'reopen'];
    expect(target).not.toHaveBeenCalled();
  });

  it('blocks a provider refund before the external adapter runs', async () => {
    const charges = { refundSettledCharge: jest.fn() };
    const policy = {
      require: jest.fn().mockRejectedValue(new Error('step-up required')),
    };
    // O kernel entra na MESMA posicao do BillsController (2o parametro), e o
    // step-up passa a ser o 3o. Esta rota nao o exercita — o interceptor e quem
    // abre o comando de estorno (`execution: 'http'`) —, mas o duble precisa
    // existir para que o step-up nao caia no lugar errado do construtor.
    const controller = new PaymentsController(
      charges as never,
      idempotencyKernel() as never,
      policy as never,
    );

    await expect(
      controller.refund(user as never, 'charge-1', {
        amountCents: 1_000,
        reason: 'Pedido cancelado',
      }),
    ).rejects.toThrow('step-up required');
    expect(policy.require).toHaveBeenCalledWith(user, 'payment.charge.refund');
    expect(charges.refundSettledCharge).not.toHaveBeenCalled();
  });

  it.each([
    [BillsController, 'applyDiscount', 'bill.apply-discount'],
    [
      CashRegistersController,
      'withdrawWallet',
      'cash-register.withdraw-wallet',
    ],
    // O estorno integrado deixou de ser `CANONICAL_DEFAULT_OFF` — que nunca foi
    // dispensa e sim parede — e virou comando com recibo. Ele pode ficar com o
    // interceptor porque o request nao fala com o PSP: grava RefundIntent +
    // outbox e termina; o cancelamento no PagBank e do worker do PX-02.
    [PaymentsController, 'refund', 'payment.charge.refund'],
  ] as const)(
    'keeps %s.%s replay-safe through the HTTP idempotency kernel',
    (controller, handler, scope) => {
      const prototype = controller.prototype as unknown as Record<
        string,
        object
      >;
      expect(
        Reflect.getMetadata(REQUIRE_IDEMPOTENCY, prototype[handler]),
      ).toMatchObject({ scope, execution: 'http' });
    },
  );
});
