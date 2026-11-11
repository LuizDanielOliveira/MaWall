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
  /*
   * DESCONTO DA CONTA (revisao do #527, 11/11/2026): o controller nao recusa
   * mais antes do servico. A decisao inteira (descontos desligados, desconto
   * maior que os itens, limite da filial, valor alto) mora em
   * `BillsService.applyDiscount`, na mesma ordem da criacao do pedido; o
   * controller so diz se o valor e alto e entrega QUEM AUTORIZA.
   */
  function discountHarness(isHigh: boolean) {
    const bills = { applyDiscount: jest.fn().mockResolvedValue({ id: 'b' }) };
    const policy = {
      isHighDiscount: jest.fn().mockReturnValue(isHigh),
      require: jest.fn(),
    };
    const approvals = {
      authorizeWithin: jest.fn(
        (
          _tx: unknown,
          _user: unknown,
          _permissions: unknown,
          input: { refusal: () => Error },
        ) => Promise.reject(input.refusal()),
      ),
    };
    const controller = new BillsController(
      bills as never,
      idempotencyKernel() as never,
      policy as never,
      undefined,
      approvals as never,
    );
    return { bills, policy, approvals, controller };
  }

  it('desconto alto do caixa vai ao servico com high, sem recusa antecipada nem step-up no controller', async () => {
    const { bills, policy, controller } = discountHarness(true);
    await controller.applyDiscount(
      user,
      'bill-1',
      { discountCents: 5_000, note: 'Cortesia' },
      ['bill.discount.apply'],
    );
    expect(policy.require).not.toHaveBeenCalled();
    expect(bills.applyDiscount).toHaveBeenCalledWith(
      user,
      'bill-1',
      { discountCents: 5_000, note: 'Cortesia' },
      expect.any(Function),
      { high: true },
    );
  });

  it('quem autoriza recusa com o porque certo: o limite da filial vence o valor alto', async () => {
    const { bills, approvals, controller } = discountHarness(true);
    await controller.applyDiscount(
      user,
      'bill-1',
      { discountCents: 6_000, reason: 'CORTESIA' },
      ['bill.discount.apply'],
    );
    const authorize = (bills.applyDiscount.mock.calls[0] as unknown[])[3] as (
      tx: unknown,
      check: unknown,
    ) => Promise<unknown>;
    const over = await authorize(
      {},
      { overLimit: true, discountPercent: 60, limitPercent: 20 },
    ).catch((error: { getResponse: () => unknown }) => error.getResponse());
    expect(over).toMatchObject({
      code: 'APPROVAL_REQUIRED',
      reason: 'OVER_BRANCH_LIMIT',
      limitPercent: 20,
      discountPercent: 60,
    });
    const high = await authorize(
      {},
      { overLimit: false, discountPercent: 10, limitPercent: 20 },
    ).catch((error: { getResponse: () => unknown }) => error.getResponse());
    expect(high).toMatchObject({
      code: 'APPROVAL_REQUIRED',
      reason: 'HIGH_AMOUNT',
    });
    expect(approvals.authorizeWithin).toHaveBeenCalledWith(
      {},
      user,
      ['bill.discount.apply'],
      expect.objectContaining({
        action: 'bill.discount.high',
        amountCents: 6_000,
        token: null,
        ref: 'bill:bill-1',
      }),
    );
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
