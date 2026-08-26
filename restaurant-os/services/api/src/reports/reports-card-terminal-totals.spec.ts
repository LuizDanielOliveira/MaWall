import { PaymentMethod } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import { ReportsService } from './reports.service';

/*
 * A LINHA DO RELATORIO RESPONDE "QUEM AINDA ME DEVE, E QUANDO" — e por isso o
 * cartao da maquininha cobrada pelo sistema nao cabe em nenhuma das linhas que
 * ja existiam.
 *
 * `creditMachineCents` e `debitMachineCents` sao o que o dono confere no
 * extrato da adquirente DELE, e essa venda nao esta la: quem cobrou foi o
 * sistema, e o dinheiro caiu na conta Mercado Pago da filial. `cardOnlineCents`
 * e o cartao do LINK, que nunca encostou em aparelho nenhum. Somar em qualquer
 * uma das tres faz o dono conferir contra um extrato o total de outro — e
 * quando a conta nao bater, nenhuma linha aponta onde.
 *
 * E sao DUAS linhas entre si porque debito liquida em D+1 e credito em D+30 (ou
 * por parcela). Uma linha unica somaria dinheiro que ja esta na conta com
 * dinheiro que o provedor ainda deve, que e justamente a pergunta que ela
 * existe para responder.
 *
 * Nada disto quebra a compilacao: `paymentTotals` le o agrupamento com um
 * `find` por metodo, entao um valor novo simplesmente nao apareceria em lugar
 * nenhum enquanto `totalCents` continuaria somando-o. O relatorio fecharia com
 * a soma das partes menor que o total, sem nenhum vermelho.
 */

const USER: JwtPayload = {
  sub: 'u1',
  tenantId: 't1',
  branchId: 'b1',
  email: 'owner@example.test',
};

type Agrupamento = Array<{
  method: PaymentMethod;
  _sum: { amountCents: number };
  _count: { _all: number };
}>;

function subject(grouped: Agrupamento) {
  const prisma = {
    branch: {
      findUnique: jest.fn().mockResolvedValue({
        id: USER.branchId,
        tenantId: USER.tenantId,
        locale: 'pt-BR',
        currency: 'BRL',
        timezone: 'America/Sao_Paulo',
      }),
    },
    bill: {
      aggregate: jest.fn().mockResolvedValue({
        _sum: {
          totalCents: 0,
          subtotalCents: 0,
          serviceFeeCents: 0,
          discountCents: 0,
        },
        _count: { _all: 0 },
      }),
    },
    externalPaymentRecord: {
      groupBy: jest.fn().mockResolvedValue(grouped),
    },
    tableSession: { findMany: jest.fn().mockResolvedValue([]) },
    reservation: { groupBy: jest.fn().mockResolvedValue([]) },
    stockMovement: { groupBy: jest.fn().mockResolvedValue([]) },
    ingredient: { findMany: jest.fn().mockResolvedValue([]) },
    orderItem: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { quantity: 0 } }),
    },
    kitchenTicket: {
      aggregate: jest.fn().mockResolvedValue({ _count: { _all: 0 } }),
    },
  } as unknown as PrismaService;
  return new ReportsService(prisma);
}

describe('relatorio de pagamentos — cartao cobrado pela maquininha do sistema', () => {
  it('debito e credito da maquininha tem linha PROPRIA, cada um a sua', async () => {
    const service = subject([
      {
        method: PaymentMethod.CARD_TERMINAL_DEBIT,
        _sum: { amountCents: 30_000 },
        _count: { _all: 3 },
      },
      {
        method: PaymentMethod.CARD_TERMINAL_CREDIT,
        _sum: { amountCents: 12_000 },
        _count: { _all: 1 },
      },
    ]);

    const { payments } = await service.overview(USER, {});

    expect(payments.cardTerminalDebitCents).toBe(30_000);
    expect(payments.cardTerminalCreditCents).toBe(12_000);
    // D+1 e D+30 nao se somam: a linha que responde "quanto ainda me devem"
    // deixaria de responder no instante em que os dois virassem um numero so.
    expect(payments.cardTerminalDebitCents).not.toBe(
      payments.cardTerminalCreditCents,
    );
  });

  it('nao contamina as linhas da adquirente da casa nem a do cartao do link', async () => {
    const service = subject([
      {
        method: PaymentMethod.CARD_TERMINAL_DEBIT,
        _sum: { amountCents: 30_000 },
        _count: { _all: 3 },
      },
      {
        method: PaymentMethod.CARD_TERMINAL_CREDIT,
        _sum: { amountCents: 12_000 },
        _count: { _all: 1 },
      },
    ]);

    const { payments } = await service.overview(USER, {});

    // Os R$ 420,00 existem e estao num lugar so. As duas metades da assercao
    // sao a mesma decisao vista dos dois lados: sem a de baixo, o dinheiro
    // podia ter sumido do relatorio; sem as de cima, podia ter sido somado a
    // uma conferencia que nao o inclui.
    expect(
      payments.cardTerminalCreditCents + payments.cardTerminalDebitCents,
    ).toBe(42_000);
    // Zeros com significado: o extrato da adquirente da casa nao tem essa
    // venda, e o cartao do link tambem nao. Cada um destes zeros e uma
    // conferencia que continua fechando.
    expect(payments.creditMachineCents).toBe(0);
    expect(payments.debitMachineCents).toBe(0);
    expect(payments.cardOnlineCents).toBe(0);
    expect(payments.pixOnlineCents).toBe(0);
  });

  it('o total continua somando o que as linhas mostram — soma das partes fecha', async () => {
    const service = subject([
      {
        method: PaymentMethod.CASH,
        _sum: { amountCents: 50_000 },
        _count: { _all: 5 },
      },
      {
        method: PaymentMethod.CARD_TERMINAL_DEBIT,
        _sum: { amountCents: 30_000 },
        _count: { _all: 3 },
      },
      {
        method: PaymentMethod.CARD_TERMINAL_CREDIT,
        _sum: { amountCents: 12_000 },
        _count: { _all: 1 },
      },
      {
        method: PaymentMethod.PENDING,
        _sum: { amountCents: 9_900 },
        _count: { _all: 1 },
      },
    ]);

    const { payments } = await service.overview(USER, {});

    // `totalCents` sempre somou tudo que nao e `PENDING`, entao ele ja incluia
    // os dois valores novos no dia em que eles entraram no enum. Sem as duas
    // linhas, o relatorio impresso mostrava 50.000 em partes e 92.000 no total,
    // e a diferenca nao tinha nome nenhum na folha.
    expect(payments.totalCents).toBe(92_000);
    expect(
      payments.cashCents +
        payments.creditMachineCents +
        payments.debitMachineCents +
        payments.pixExternalCents +
        payments.pixOnlineCents +
        payments.cardOnlineCents +
        payments.cardTerminalCreditCents +
        payments.cardTerminalDebitCents +
        payments.voucherCents,
    ).toBe(payments.totalCents);
    expect(payments.pendingCents).toBe(9_900);
  });
});
