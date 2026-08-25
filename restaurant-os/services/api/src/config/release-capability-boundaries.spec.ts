import { ConflictException } from '@nestjs/common';
import { PaymentMethod } from '@prisma/client';
import { BillsController } from '../bills/bills.controller';
import { PaymentsController } from '../payments/payments.controller';

const user = {
  sub: 'operator-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
};

describe('release capabilities as execute-only idempotency policies', () => {
  it.each([PaymentMethod.PIX_ONLINE, PaymentMethod.CARD_ONLINE])(
    'manual %s is refused by the kernel precondition before domain execution',
    async (method) => {
      const idempotency = {
        runTransactional: jest.fn(
          async (options: {
            executePrecondition?: () => void | Promise<void>;
          }) => {
            await options.executePrecondition?.();
            throw new Error('handler should not execute');
          },
        ),
      };
      const bills = {
        assertManualOnlinePaymentEnabled: jest.fn(() => {
          throw new ConflictException('capability off');
        }),
        registerPaymentWithinCommand: jest.fn(),
      };
      const controller = new BillsController(
        bills as never,
        idempotency as never,
      );

      await expect(
        controller.registerPayment(
          user as never,
          'bill-1',
          { method, amountCents: 1_000 },
          'payment-key-12345678',
        ),
      ).rejects.toThrow('capability off');
      expect(idempotency.runTransactional).toHaveBeenCalledTimes(1);
      expect(bills.registerPaymentWithinCommand).not.toHaveBeenCalled();
    },
  );

  it('Pix issuance is refused before intent and provider call', async () => {
    const idempotency = {
      runTransactional: jest.fn(
        async (options: {
          executePrecondition?: () => void | Promise<void>;
        }) => {
          await options.executePrecondition?.();
          throw new Error('handler should not execute');
        },
      ),
    };
    const charges = {
      reservePixChargeWithin: jest.fn(),
      issuePixChargeQr: jest.fn(),
    };
    const controller = new PaymentsController(
      charges as never,
      idempotency as never,
      undefined,
      {
        /*
         * ATE 25/08/2026 este caso pedia `PUBLIC_PIX_ONLINE: 'true'` e contava
         * com a parede de catalogo para resolve-lo como false. A parede virou
         * canario, entao a recusa agora tem de vir da PROPRIA env — o que este
         * teste mede continua sendo o mesmo, e e o que importa: quando a
         * capacidade esta desligada, a recusa acontece ANTES do intent e antes
         * de qualquer chamada ao provedor.
         */
        get: (key: string) =>
          ({
            NODE_ENV: 'production',
            PUBLIC_STORE_ENABLED: 'true',
            PUBLIC_STOREFRONT: 'true',
            PUBLIC_PIX_ONLINE: 'false',
          })[key],
      } as never,
    );

    await expect(
      controller.create(
        user as never,
        'bill-1',
        { amountCents: 1_000 },
        'pix-key-12345678',
      ),
    ).rejects.toThrow('Pix online indisponivel');
    expect(idempotency.runTransactional).toHaveBeenCalledTimes(1);
    expect(charges.reservePixChargeWithin).not.toHaveBeenCalled();
    expect(charges.issuePixChargeQr).not.toHaveBeenCalled();
  });

  it('replay de Pix reservado atravessa stop-ship e conclui a fase do provedor', async () => {
    const idempotency = {
      runTransactional: jest.fn().mockResolvedValue({ chargeId: 'charge-1' }),
    };
    const charges = {
      reservePixChargeWithin: jest.fn(),
      issuePixChargeQr: jest.fn().mockResolvedValue({ id: 'charge-1' }),
    };
    const controller = new PaymentsController(
      charges as never,
      idempotency as never,
      undefined,
      {
        get: (key: string) =>
          ({ NODE_ENV: 'production', PUBLIC_PIX_ONLINE: 'true' })[key],
      } as never,
    );

    await expect(
      controller.create(
        user as never,
        'bill-1',
        { amountCents: 1_000 },
        'pix-key-12345678',
      ),
    ).resolves.toEqual({ id: 'charge-1' });
    const options = idempotency.runTransactional.mock.calls.at(0)?.at(0) as {
      executePrecondition?: () => unknown;
    };
    expect(options.executePrecondition).toEqual(expect.any(Function));
    expect(charges.reservePixChargeWithin).not.toHaveBeenCalled();
    expect(charges.issuePixChargeQr).toHaveBeenCalledWith(user, 'charge-1');
  });

  it.each([PaymentMethod.PIX_ONLINE, PaymentMethod.CARD_ONLINE])(
    'replay do recebimento manual %s devolve o recibo mesmo com stop-ship',
    async (method) => {
      const receipt = { billId: 'bill-1', replayed: true };
      const idempotency = {
        runTransactional: jest.fn().mockResolvedValue(receipt),
      };
      const bills = {
        assertManualOnlinePaymentEnabled: jest.fn(() => {
          throw new ConflictException('capability off');
        }),
        registerPaymentWithinCommand: jest.fn(),
      };
      const controller = new BillsController(
        bills as never,
        idempotency as never,
      );

      await expect(
        controller.registerPayment(
          user as never,
          'bill-1',
          { method, amountCents: 1_000 },
          'payment-key-12345678',
        ),
      ).resolves.toBe(receipt);
      expect(bills.assertManualOnlinePaymentEnabled).not.toHaveBeenCalled();
      expect(bills.registerPaymentWithinCommand).not.toHaveBeenCalled();
    },
  );
});
