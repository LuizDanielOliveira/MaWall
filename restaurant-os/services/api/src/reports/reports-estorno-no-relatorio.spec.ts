import { PaymentMethod } from '@prisma/client';
import type { JwtPayload } from '../auth/auth.types';
import type { PrismaService } from '../database/prisma.service';
import { ReportsService } from './reports.service';

/*
 * O ESTORNO NO MEIO DO RELATÓRIO.
 *
 * `PaymentReversal` é lançamento compensatório: o pagamento original fica
 * imutável — é o que permite reconstruir o que aconteceu — e quem desconta é
 * `Bill.paidCents`. Todo agregado de pagamento do relatório, porém, somava
 * `ExternalPaymentRecord.amountCents` BRUTO, sem nenhum join com estornos. O
 * dono devolvia o dinheiro ao cliente e o relatório continuava dizendo que ele
 * o tinha, com a cobertura de pagamento cravada em 100%.
 *
 * E o mesmo furo tinha uma segunda cara, mais barulhenta: a reconciliação
 * comparava `bill.paidCents` (líquido de estorno) contra a soma BRUTA de
 * `bill.payments`. Qualquer devolução legítima acendia `sales_vs_payments` e
 * incrementava `paidVsTotalBad` em `bills_integrity` — dois vermelhos, nenhum
 * defeito. Um alarme que acende sem motivo deixa de ser lido, e no dia da
 * divergência de verdade ele chega na mesma cor do ruído.
 *
 * Os dois lados deste arquivo são a mesma raiz vista de dois ângulos: quem soma
 * dinheiro tem de somar o que voltou.
 */

const USER: JwtPayload = {
  sub: 'u1',
  tenantId: 't1',
  branchId: 'b1',
  email: 'dono@example.test',
};

type MetodoAgrupado = {
  method: PaymentMethod;
  _sum: { amountCents: number };
  _count: { _all: number };
};

type Destino = {
  cashRegisterId?: string | null;
  reviewedOutsideCashAt?: Date | null;
  ignoredAt?: Date | null;
  walletEntry?: { id: string } | null;
};

/** Uma linha de `PaymentReversal` como `reversalsInRange` a lê. */
function estorno(
  amountCents: number,
  method: PaymentMethod,
  destino: Destino = {},
) {
  return {
    amountCents,
    payment: {
      method,
      cashRegisterId: destino.cashRegisterId ?? null,
      reviewedOutsideCashAt: destino.reviewedOutsideCashAt ?? null,
      ignoredAt: destino.ignoredAt ?? null,
      walletEntry: destino.walletEntry ?? null,
    },
  };
}

function regionalizacao() {
  return {
    branch: {
      findUnique: jest.fn().mockResolvedValue({
        id: USER.branchId,
        tenantId: USER.tenantId,
        locale: 'pt-BR',
        currency: 'BRL',
        timezone: 'America/Sao_Paulo',
      }),
    },
  };
}

function subject(input: {
  grouped?: MetodoAgrupado[];
  reversals?: ReturnType<typeof estorno>[];
  netSalesCents?: number;
  /** Resposta dos `aggregate` de `ExternalPaymentRecord`, por filtro. */
  aggregateByFilter?: (where: Record<string, unknown>) => number;
}) {
  const grouped = input.grouped ?? [];
  const bruto = grouped.reduce((t, g) => t + g._sum.amountCents, 0);
  const prisma = {
    ...regionalizacao(),
    bill: {
      aggregate: jest.fn().mockResolvedValue({
        _sum: {
          totalCents: input.netSalesCents ?? 0,
          subtotalCents: input.netSalesCents ?? 0,
          serviceFeeCents: 0,
          discountCents: 0,
        },
        _count: { _all: 1 },
      }),
    },
    externalPaymentRecord: {
      groupBy: jest.fn().mockResolvedValue(grouped),
      aggregate: jest.fn((args: { where: Record<string, unknown> }) =>
        Promise.resolve({
          _sum: {
            amountCents: input.aggregateByFilter
              ? input.aggregateByFilter(args.where)
              : bruto,
          },
        }),
      ),
    },
    paymentReversal: {
      findMany: jest.fn().mockResolvedValue(input.reversals ?? []),
    },
    paymentCharge: { findMany: jest.fn().mockResolvedValue([]) },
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

describe('faturamento — o estorno desconta em todos os agregados', () => {
  it('a linha do método fica líquida, e o total com ela', async () => {
    const service = subject({
      grouped: [
        {
          method: PaymentMethod.CASH,
          _sum: { amountCents: 50_000 },
          _count: { _all: 5 },
        },
        {
          method: PaymentMethod.CARD_ONLINE,
          _sum: { amountCents: 20_000 },
          _count: { _all: 1 },
        },
      ],
      reversals: [estorno(20_000, PaymentMethod.CARD_ONLINE)],
    });

    const { payments, indicators } = await service.overview(USER, {});

    // A venda estornada não é UMA linha a menos: ela é a MESMA linha, zerada.
    // Some-la da listagem esconderia que houve movimento.
    expect(payments.cardOnlineCents).toBe(0);
    expect(payments.cashCents).toBe(50_000);
    expect(payments.totalCents).toBe(50_000);
    // O estorno tem nome na folha. Um total que encolhe sem explicação é a
    // segunda pior forma de errar, depois de mostrar o bruto.
    expect(indicators.reversedPaymentsCents).toBe(20_000);
    expect(indicators.reversedPaymentsCount).toBe(1);
  });

  it('a cobertura de pagamento deixa de mentir 100%', async () => {
    const service = subject({
      grouped: [
        {
          method: PaymentMethod.CARD_ONLINE,
          _sum: { amountCents: 70_000 },
          _count: { _all: 2 },
        },
      ],
      reversals: [estorno(20_000, PaymentMethod.CARD_ONLINE)],
      netSalesCents: 70_000,
    });

    const { indicators } = await service.overview(USER, {});

    // 50.000 recebidos de fato sobre 70.000 vendidos. Com o bruto isto dava
    // 100% — o indicador que existe para apontar dinheiro faltando apontava
    // "nada faltando" justamente quando faltava.
    expect(indicators.paymentCoveragePercent).toBe(71.4);
    expect(indicators.receiptsVsClosedBillsDeltaCents).toBe(-20_000);
  });

  it('a soma das linhas continua fechando com o total depois do estorno', async () => {
    const service = subject({
      grouped: [
        {
          method: PaymentMethod.CASH,
          _sum: { amountCents: 30_000 },
          _count: { _all: 3 },
        },
        {
          method: PaymentMethod.PIX_ONLINE,
          _sum: { amountCents: 25_000 },
          _count: { _all: 2 },
        },
      ],
      reversals: [
        estorno(5_000, PaymentMethod.CASH),
        estorno(25_000, PaymentMethod.PIX_ONLINE),
      ],
    });

    const { payments } = await service.overview(USER, {});
    const { totalCents, pendingCents, ...nomeadas } = payments;
    const somaDasLinhas = Object.values(nomeadas).reduce(
      (t, v) => t + (typeof v === 'number' ? v : 0),
      0,
    );

    expect(pendingCents).toBe(0);
    expect(totalCents).toBe(25_000);
    expect(somaDasLinhas).toBe(totalCents);
  });

  it('estorno de venda de OUTRO período deixa a linha negativa, e não sumida', async () => {
    /*
     * A leitura escolhida é "abate no período do ESTORNO" — é a que bate com o
     * extrato, onde a devolução é um lançamento próprio, com a data dele. O
     * preço declarado dessa escolha é este caso: estornar hoje uma venda do mês
     * passado deixa a linha do método negativa hoje. Achatar em zero esconderia
     * a saída e faria a soma das partes discordar do total — o defeito volta
     * pela porta dos fundos.
     */
    const service = subject({
      grouped: [
        {
          method: PaymentMethod.CASH,
          _sum: { amountCents: 10_000 },
          _count: { _all: 1 },
        },
      ],
      reversals: [estorno(4_000, PaymentMethod.PIX_EXTERNAL)],
    });

    const { payments } = await service.overview(USER, {});

    expect(payments.pixExternalCents).toBe(-4_000);
    expect(payments.totalCents).toBe(6_000);
  });
});

describe('relatório de pagamentos — a partição continua fechando', () => {
  function comDestinos() {
    return subject({
      grouped: [
        {
          method: PaymentMethod.CASH,
          _sum: { amountCents: 60_000 },
          _count: { _all: 6 },
        },
      ],
      reversals: [
        estorno(10_000, PaymentMethod.CASH, { cashRegisterId: 'caixa-1' }),
        estorno(5_000, PaymentMethod.CASH, {
          walletEntry: { id: 'carteira-1' },
        }),
      ],
      // 40.000 em gaveta, 10.000 na carteira, 10.000 sem destino.
      aggregateByFilter: (where) => {
        if (where.cashRegisterId !== null) return 40_000;
        if (where.OR !== undefined) return 0;
        const wallet = where.walletEntry as Record<string, unknown> | undefined;
        if (wallet && 'isNot' in wallet) return 10_000;
        return 10_000;
      },
    });
  }

  it('cada estorno abate no MESMO balde do pagamento dele', async () => {
    const { reconciliation: rec, reversedCents } = await comDestinos().payments(
      USER,
      {},
    );

    expect(reversedCents).toBe(15_000);
    expect(rec.receivedCents).toBe(45_000);
    expect(rec.inCashRegisterCents).toBe(30_000);
    expect(rec.inWalletCents).toBe(5_000);
    expect(rec.pendingOutsideCents).toBe(10_000);
    // A identidade que o relatório promete ao leitor. Abater tudo no total e
    // nada nos destinos a quebraria no dia do primeiro estorno.
    expect(rec.inCashRegisterCents + rec.outsideCashCents).toBe(
      rec.receivedCents,
    );
    expect(
      rec.reviewedOutsideCents + rec.inWalletCents + rec.pendingOutsideCents,
    ).toBe(rec.outsideCashCents);
  });

  it('o método estornado mantém linha própria, com o que voltou ao lado', async () => {
    const { methods } = await comDestinos().payments(USER, {});
    const dinheiro = methods.find((m) => m.method === PaymentMethod.CASH);

    expect(dinheiro).toMatchObject({
      amountCents: 45_000,
      reversedCents: 15_000,
      count: 6,
    });
  });

  it('método cujo único movimento do período é um estorno não some da folha', async () => {
    const service = subject({
      grouped: [
        {
          method: PaymentMethod.CASH,
          _sum: { amountCents: 10_000 },
          _count: { _all: 1 },
        },
      ],
      reversals: [estorno(3_000, PaymentMethod.VOUCHER)],
      aggregateByFilter: () => 0,
    });

    const { methods, totalCents } = await service.payments(USER, {});
    const voucher = methods.find((m) => m.method === PaymentMethod.VOUCHER);

    // Com o filtro antigo (`amountCents > 0 || count > 0`) esta linha era
    // descartada justamente por ser negativa, enquanto o total subtraía o
    // valor: a soma das partes discordava do total sem nada apontar onde.
    expect(voucher).toMatchObject({
      amountCents: -3_000,
      reversedCents: 3_000,
      count: 0,
    });
    expect(totalCents).toBe(7_000);
    expect(methods.reduce((t, m) => t + m.amountCents, 0)).toBe(totalCents);
  });
});

/*
 * A RECONCILIAÇÃO — o alarme que NÃO deve mais acender.
 *
 * `sales_vs_payments` compara `bill.paidCents` (que `recalculateBill` escreve
 * pulando `PENDING` e descontando estornos) contra a soma dos pagamentos da
 * mesma conta. Enquanto o lado direito era bruto, os dois lados falavam línguas
 * diferentes e todo estorno legítimo virava divergência.
 */
type PagamentoDaConta = {
  method: PaymentMethod;
  amountCents: number;
  reversals: Array<{ amountCents: number }>;
};

type ContaFechada = {
  totalCents: number;
  subtotalCents: number;
  serviceFeeCents: number;
  discountCents: number;
  paidCents: number;
  items: Array<{ totalCents: number }>;
  payments: PagamentoDaConta[];
};

function reconciliationSubject(bills: ContaFechada[]) {
  const prisma = {
    ...regionalizacao(),
    bill: { findMany: jest.fn().mockResolvedValue(bills) },
    externalPaymentRecord: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { amountCents: 0 } }),
    },
    paymentReversal: { findMany: jest.fn().mockResolvedValue([]) },
    cashRegister: { findMany: jest.fn().mockResolvedValue([]) },
    stockMovement: {
      aggregate: jest.fn().mockResolvedValue({ _sum: { totalCostCents: 0 } }),
    },
  } as unknown as PrismaService;
  return new ReportsService(prisma);
}

/** Conta fechada de 100,00 paga em dinheiro, com `reversedCents` devolvidos. */
function contaComEstorno(reversedCents: number): ContaFechada {
  return {
    totalCents: 10_000,
    subtotalCents: 10_000,
    serviceFeeCents: 0,
    discountCents: 0,
    paidCents: 10_000 - reversedCents,
    items: [{ totalCents: 10_000 }],
    payments: [
      {
        method: PaymentMethod.CASH,
        amountCents: 10_000,
        reversals: reversedCents > 0 ? [{ amountCents: reversedCents }] : [],
      },
    ],
  };
}

type LaudoLido = {
  key: string;
  ok: boolean;
  deltaCents?: number;
  note?: string;
};

describe('reconciliação — estorno legítimo não é divergência', () => {
  function check(
    report: Awaited<ReturnType<ReportsService['reconciliation']>>,
    key: string,
  ): LaudoLido {
    return report.checks.find((c) => c.key === key) as unknown as LaudoLido;
  }

  it('conta com estorno parcial fecha nos dois laudos', async () => {
    const report = await reconciliationSubject([
      contaComEstorno(3_000),
    ]).reconciliation(USER, {});

    // Antes: `paidCents` (7.000) ≠ `Σ payments` (10.000) acendia
    // `sales_vs_payments`, e `paidCents` ≠ `totalCents` incrementava
    // `paidVsTotalBad`. Dois vermelhos para um estorno de 30,00 bem feito.
    expect(check(report, 'sales_vs_payments').ok).toBe(true);
    expect(check(report, 'bills_integrity').ok).toBe(true);
    expect(report.allOk).toBe(true);
    expect(report.summary.sales.reversedCents).toBe(3_000);
  });

  it('conta inteiramente estornada também fecha', async () => {
    const report = await reconciliationSubject([
      contaComEstorno(10_000),
    ]).reconciliation(USER, {});

    expect(check(report, 'sales_vs_payments').ok).toBe(true);
    expect(check(report, 'bills_integrity').ok).toBe(true);
    expect(report.summary.sales.paidCents).toBe(0);
  });

  it('registro PENDING não infla o lado dos pagamentos', async () => {
    /*
     * `recalculateBill` pula `PENDING` ao escrever `paidCents`. O lado de cá
     * somava tudo — então uma conta de canal com linha pendente acendia o mesmo
     * alarme, também sem defeito nenhum.
     */
    const conta = contaComEstorno(0);
    conta.payments.push({
      method: PaymentMethod.PENDING,
      amountCents: 4_200,
      reversals: [],
    });

    const report = await reconciliationSubject([conta]).reconciliation(
      USER,
      {},
    );

    expect(check(report, 'sales_vs_payments').ok).toBe(true);
    expect(check(report, 'sales_vs_payments').deltaCents).toBe(0);
  });

  it('a divergência DE VERDADE continua acendendo em sales_vs_payments', async () => {
    /*
     * O contrapeso, e ele é o que dá valor aos casos acima: relaxar um alarme é
     * fácil demais, e um alarme que nunca acende protege tanto quanto alarme
     * nenhum. Aqui o razão está genuinamente torto — a conta diz ter recebido
     * 10.000 e só há 6.000 de pagamento, sem estorno nenhum para explicar.
     */
    const report = await reconciliationSubject([
      {
        totalCents: 10_000,
        subtotalCents: 10_000,
        serviceFeeCents: 0,
        discountCents: 0,
        paidCents: 10_000,
        items: [{ totalCents: 10_000 }],
        payments: [
          { method: PaymentMethod.CASH, amountCents: 6_000, reversals: [] },
        ],
      },
    ]).reconciliation(USER, {});

    expect(check(report, 'sales_vs_payments').ok).toBe(false);
    expect(check(report, 'sales_vs_payments').deltaCents).toBe(4_000);
    expect(report.allOk).toBe(false);
  });

  it('conta fechada com saldo devedor sem estorno continua reprovando', async () => {
    /*
     * O outro contrapeso, sobre a invariante que MUDOU: `bills_integrity`
     * passou de "pago = total" para "pago + devolvido = total". Uma conta
     * fechada devendo 3.000 sem nenhum lançamento compensatório continua sendo
     * o que sempre foi — uma conta fechada sem estar paga.
     */
    const report = await reconciliationSubject([
      {
        totalCents: 10_000,
        subtotalCents: 10_000,
        serviceFeeCents: 0,
        discountCents: 0,
        paidCents: 7_000,
        items: [{ totalCents: 10_000 }],
        payments: [
          { method: PaymentMethod.CASH, amountCents: 7_000, reversals: [] },
        ],
      },
    ]).reconciliation(USER, {});

    expect(check(report, 'bills_integrity').ok).toBe(false);
    expect(check(report, 'bills_integrity').note).toContain(
      'pago+estornado≠total: 1',
    );
  });
});
