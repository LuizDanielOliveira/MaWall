import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { CashRegisterStatus, PaymentMethod, Prisma } from '@prisma/client';
import { CashWalletService } from './cash-wallet.service';

/** O SQL de uma reivindicação, com os valores substituídos por `?`. */
function statementOf(call: unknown) {
  const [statement] = call as [Prisma.Sql];
  return statement.strings.join(' ? ');
}

type QueryRawMock = { $queryRaw: jest.Mock };

function statements(prisma: QueryRawMock) {
  return prisma.$queryRaw.mock.calls.map(statementOf);
}

/**
 * A instrução procurada, achada pelo CONTEÚDO. Índice fixo amarraria o teste à
 * ordem interna da transação — e a trava do caixa, que hoje abre a varredura,
 * teria quebrado todos eles de uma vez sem que nenhuma garantia mudasse.
 */
function statementMatching(prisma: QueryRawMock, pattern: RegExp) {
  const found = statements(prisma).filter((statement) =>
    pattern.test(statement),
  );
  if (found.length !== 1) {
    throw new Error(
      `Esperava UMA instrução ${pattern}, achei ${found.length}: ${statements(
        prisma,
      ).join(' || ')}`,
    );
  }
  return found[0];
}

const OPEN_REGISTER = [{ id: 'reg-1' }];

/**
 * A varredura abre travando o caixa aberto (`FOR SHARE`) e só então reivindica.
 * O mock responde na ordem real: trava, entrada, pagamento.
 */
function settleQueries(...results: unknown[][]) {
  const mock = jest.fn().mockResolvedValue([]);
  mock.mockResolvedValueOnce(OPEN_REGISTER);
  for (const result of results) mock.mockResolvedValueOnce(result);
  return mock;
}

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
        findMany: jest
          .fn()
          .mockResolvedValue([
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
      paymentReversal: { groupBy: jest.fn().mockResolvedValue([]) },
      // Sair da carteira é uma reivindicação (`UPDATE ... RETURNING`), não um
      // `updateMany` por id: o mock devolve as linhas conquistadas — depois de
      // responder à trava do caixa aberto, que é a primeira instrução.
      $queryRaw: settleQueries(),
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
    prisma.$transaction.mockImplementation(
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

      const where =
        prisma.externalPaymentRecord.findMany.mock.calls[0][0].where;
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

    it('trava o caixa aberto ANTES de escrever qualquer coisa', async () => {
      const { prisma, service } = createService({
        $queryRaw: settleQueries(
          [{ id: 'entry-1', paymentId: 'pay-1', amountCents: 1_000 }],
          [{ id: 'pay-1' }],
        ),
      });

      await service.settle(user as never, 'reg-1', ['entry-1']);

      // O fechamento do caixa calcula a conferência de gaveta sob trava de
      // UPDATE, acreditando que todo recebimento segura uma trava SHARE. A
      // varredura era o único recebimento que não segurava nenhuma: fechava o
      // caixa no meio do caminho e o dinheiro caía numa gaveta já assinada.
      const [lock] = statements(prisma);
      expect(lock).toContain('FROM "CashRegister"');
      expect(lock).toContain(`"status" = 'OPEN'::"CashRegisterStatus"`);
      expect(lock).toContain('FOR SHARE');
    });

    it('recusa quando o caixa fechou entre a checagem e a transacao', async () => {
      const { prisma, service } = createService({
        // A pré-checagem viu ABERTO; quando a transação começou, não havia mais
        // caixa aberto nenhum.
        $queryRaw: jest.fn().mockResolvedValue([]),
      });

      await expect(
        service.settle(user as never, 'reg-1', ['entry-1']),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(statements(prisma).some((sql) => sql.includes('UPDATE'))).toBe(
        false,
      );
    });

    it('recusa quando o caixa aberto ja e OUTRO', async () => {
      const { service } = createService({
        // A virada de turno: o caixa do dia fechou, o da noite abriu.
        $queryRaw: jest.fn().mockResolvedValue([{ id: 'reg-9' }]),
      });

      await expect(
        service.settle(user as never, 'reg-1', ['entry-1']),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('move o VINCULO do pagamento junto com a entrada', async () => {
      const { prisma, service } = createService({
        $queryRaw: settleQueries(
          [{ id: 'entry-1', paymentId: 'pay-1', amountCents: 1_000 }],
          [{ id: 'pay-1' }],
        ),
      });

      const result = await service.settle(user as never, 'reg-1', ['entry-1']);

      expect(result).toEqual({ count: 1, amountCents: 1_000 });
      // A entrada só sai da carteira se ainda estiver NELA: ler antes e
      // escrever por id repinta o destino que outra varredura já decidiu.
      const claim = statementMatching(prisma, /UPDATE "CashWalletEntry"/);
      expect(claim).toContain(`"status" = 'HELD'::"CashWalletEntryStatus"`);
      expect(claim).toContain('RETURNING');
      // Sem esta segunda escrita o caixa fecharia SEM este dinheiro na
      // conferência de gaveta, e a diferença apareceria como falta.
      const link = statementMatching(prisma, /UPDATE "ExternalPaymentRecord"/);
      // Os TRÊS destinos que não são esta gaveta. Os dois últimos deixam
      // `cashRegisterId` nulo: sem eles, dinheiro já conferido fora do caixa
      // (ou ignorado com justificativa) entrava na gaveta e era contado de novo.
      expect(link).toContain('"cashRegisterId" IS NULL');
      expect(link).toContain('"reviewedOutsideCashAt" IS NULL');
      expect(link).toContain('"ignoredAt" IS NULL');
    });

    it.each([
      ['outra gaveta', { cashRegisterId: 'reg-9' }],
      ['conferido fora do caixa', { reviewedOutsideCashAt: new Date() }],
      ['ignorado com justificativa', { ignoredAt: new Date() }],
    ])('aborta quando o pagamento ja foi para %s', async (_label, destino) => {
      const { service } = createService({
        $queryRaw: settleQueries(
          // A entrada foi conquistada, mas o dinheiro dela não: o pagamento já
          // tinha destino.
          [{ id: 'entry-1', paymentId: 'pay-1', amountCents: 1_000 }],
          [],
        ),
        externalPaymentRecord: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'pay-1',
              cashRegisterId: null,
              reviewedOutsideCashAt: null,
              ignoredAt: null,
              ...destino,
            },
          ]),
          updateMany: jest.fn(),
        },
      });

      await expect(
        service.settle(user as never, 'reg-1', ['entry-1']),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('leva para a gaveta o LIQUIDO de estornos, nao o valor bruto', async () => {
      const { service } = createService({
        $queryRaw: settleQueries(
          [{ id: 'entry-1', paymentId: 'pay-1', amountCents: 1_000 }],
          [{ id: 'pay-1' }],
        ),
        paymentReversal: {
          groupBy: jest
            .fn()
            .mockResolvedValue([
              { paymentId: 'pay-1', _sum: { amountCents: 400 } },
            ]),
        },
      });

      await expect(
        service.settle(user as never, 'reg-1', ['entry-1']),
      ).resolves.toEqual({ count: 1, amountCents: 600 });
    });

    it('lista vazia significa "leve tudo que esta na carteira"', async () => {
      const { prisma, service } = createService();
      await service.settle(user as never, 'reg-1', []);

      const claim = statementMatching(prisma, /UPDATE "CashWalletEntry"/);
      expect(claim).not.toContain('"id" IN');
      expect(claim).toContain(`"status" = 'HELD'::"CashWalletEntryStatus"`);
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
        $queryRaw: jest
          .fn()
          .mockResolvedValue([
            { id: 'entry-1', paymentId: 'pay-1', amountCents: 2_500 },
          ]),
      });

      const result = await service.withdraw(
        user as never,
        ['entry-1'],
        'Deposito no banco',
      );

      expect(result).toEqual({ withdrawn: 1, amountCents: 2_500 });
      const claim = statementOf(prisma.$queryRaw.mock.calls[0]);
      expect(claim).toContain(`"status" = 'HELD'::"CashWalletEntryStatus"`);
      expect(claim).toContain(`'WITHDRAWN'::"CashWalletEntryStatus"`);
    });

    it('avisa quando a entrada ja saiu por outra porta', async () => {
      const { service } = createService({
        $queryRaw: jest.fn().mockResolvedValue([]),
      });

      await expect(
        service.withdraw(user as never, ['entry-1'], 'Deposito no banco'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });
});
