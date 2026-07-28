import { BadRequestException, NotFoundException } from '@nestjs/common';
import { CashRegisterStatus, PaymentMethod } from '@prisma/client';
import { CashWalletService } from './cash-wallet.service';

/**
 * A carteira guarda dinheiro de verdade. Os testes abaixo fixam as regras que
 * impedem que ela vire um lugar onde valor some ou apareça:
 *
 *  - nada entra ou sai sem MOTIVO escrito (a diferença entre "aconteceu por um
 *    bom motivo" e "alguém contornou a regra", seis meses depois);
 *  - só entra pagamento que de fato não tem destino;
 *  - varrer para um caixa move TAMBÉM o vínculo do pagamento, senão o caixa
 *    fecha sem esse dinheiro e a conferência acusa falta;
 *  - varrer só para caixa ABERTO.
 */
describe('CashWalletService', () => {
  const user = { sub: 'user-1', tenantId: 'tenant-1', branchId: 'branch-1' };

  function createService(overrides: Record<string, unknown> = {}) {
    const prisma = {
      externalPaymentRecord: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'pay-1', method: PaymentMethod.CASH, amountCents: 1_000 },
        ]),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      cashWalletEntry: {
        findMany: jest.fn().mockResolvedValue([]),
        createMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        groupBy: jest.fn().mockResolvedValue([]),
      },
      cashRegister: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'reg-1',
          name: 'Caixa Principal',
          status: CashRegisterStatus.OPEN,
        }),
      },
      user: { findMany: jest.fn().mockResolvedValue([]) },
      $transaction: jest.fn(),
      ...overrides,
    };
    (prisma.$transaction as jest.Mock).mockImplementation(
      (callback: (tx: unknown) => unknown) => callback(prisma),
    );

    const audit = { create: jest.fn().mockResolvedValue(undefined) };
    const realtime = { emitToBranch: jest.fn() };

    return {
      prisma,
      audit,
      realtime,
      service: new CashWalletService(
        prisma as never,
        audit as never,
        realtime as never,
      ),
    };
  }

  describe('hold', () => {
    it('exige motivo', async () => {
      const { service } = createService();
      await expect(
        service.hold(user as never, ['pay-1'], '  '),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('so aceita pagamento que ainda nao tem destino', async () => {
      const { prisma, service } = createService();
      await service.hold(user as never, ['pay-1'], 'Fora do horario');

      const where = (prisma.externalPaymentRecord.findMany as jest.Mock).mock
        .calls[0][0].where;
      // Cada uma destas condições exclui um destino já decidido. Sem elas, um
      // pagamento já conferido entraria de novo e o saldo contaria em dobro.
      expect(where.cashRegisterId).toBeNull();
      expect(where.reviewedOutsideCashAt).toBeNull();
      expect(where.ignoredAt).toBeNull();
      expect(where.walletEntry).toEqual({ is: null });
    });

    it('avisa quando nenhum dos pagamentos esta sem destino', async () => {
      const { service } = createService({
        externalPaymentRecord: {
          findMany: jest.fn().mockResolvedValue([]),
          updateMany: jest.fn(),
        },
      });
      await expect(
        service.hold(user as never, ['pay-1'], 'Fora do horario'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('registra o motivo na auditoria', async () => {
      const { audit, service } = createService();
      await service.hold(user as never, ['pay-1'], 'Entrega apos o fechamento');

      expect(audit.create).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'cash_wallet.held',
          metadata: expect.objectContaining({
            reason: 'Entrega apos o fechamento',
            amountCents: 1_000,
          }),
        }),
      );
    });
  });

  describe('settle', () => {
    it('recusa caixa fechado', async () => {
      const { service } = createService({
        cashRegister: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'reg-1',
            name: 'Caixa Principal',
            status: CashRegisterStatus.CLOSED,
          }),
        },
      });
      await expect(
        service.settle(user as never, 'reg-1', []),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('recusa caixa inexistente', async () => {
      const { service } = createService({
        cashRegister: { findFirst: jest.fn().mockResolvedValue(null) },
      });
      await expect(
        service.settle(user as never, 'reg-1', []),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('move o VINCULO do pagamento junto com a entrada', async () => {
      const { prisma, service } = createService({
        cashWalletEntry: {
          findMany: jest
            .fn()
            .mockResolvedValue([
              { id: 'entry-1', paymentId: 'pay-1', amountCents: 1_000 },
            ]),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          createMany: jest.fn(),
          groupBy: jest.fn().mockResolvedValue([]),
        },
      });

      const result = await service.settle(user as never, 'reg-1', ['entry-1']);

      expect(result).toEqual({ count: 1, amountCents: 1_000 });
      // Sem esta segunda escrita o caixa fecharia SEM este dinheiro na
      // conferência de gaveta, e a diferença apareceria como falta.
      expect(prisma.externalPaymentRecord.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: { in: ['pay-1'] },
            cashRegisterId: null,
          }),
          data: { cashRegisterId: 'reg-1' },
        }),
      );
    });

    it('lista vazia significa "leve tudo que esta na carteira"', async () => {
      const { prisma, service } = createService({
        cashWalletEntry: {
          findMany: jest.fn().mockResolvedValue([]),
          updateMany: jest.fn(),
          createMany: jest.fn(),
          groupBy: jest.fn().mockResolvedValue([]),
        },
      });
      await service.settle(user as never, 'reg-1', []);

      const where = (prisma.cashWalletEntry.findMany as jest.Mock).mock
        .calls[0][0].where;
      expect(where.id).toBeUndefined();
      expect(where.status).toBe('HELD');
    });
  });

  describe('withdraw', () => {
    it('exige motivo', async () => {
      const { service } = createService();
      await expect(
        service.withdraw(user as never, ['entry-1'], 'ok'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('so retira o que esta na carteira', async () => {
      const { prisma, service } = createService({
        cashWalletEntry: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ id: 'entry-1', amountCents: 2_500 }]),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          createMany: jest.fn(),
          groupBy: jest.fn().mockResolvedValue([]),
        },
      });

      const result = await service.withdraw(
        user as never,
        ['entry-1'],
        'Deposito no banco',
      );

      expect(result).toEqual({ withdrawn: 1, amountCents: 2_500 });
      expect(
        (prisma.cashWalletEntry.updateMany as jest.Mock).mock.calls[0][0].where
          .status,
      ).toBe('HELD');
    });
  });
});
