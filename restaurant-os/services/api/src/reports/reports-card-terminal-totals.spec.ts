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
    // Sem estorno no período: estes casos medem a REPARTIÇÃO das formas de
    // pagamento, e o desconto de estorno tem prova própria em
    // `reports-estorno-no-relatorio.spec.ts`. Zero aqui deixa cada arquivo
    // afirmando uma coisa só.
    paymentReversal: { findMany: jest.fn().mockResolvedValue([]) },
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

/**
 * A PROVA QUE FALTAVA — e ela e sobre o ENUM, nao sobre uma linha.
 *
 * As afirmacoes acima cobrem os dois valores que entraram nesta entrega. Elas
 * nao conseguem afirmar nada sobre o PROXIMO valor que alguem acrescentar, e foi
 * exatamente assim que `COURTESY` e `CHANNEL_PREPAID` ficaram fora das linhas
 * nomeadas por meses: `totalCents` soma todo metodo que nao e `PENDING`, e o
 * grafico monta as barras a partir das linhas que TEM nome. A diferenca aparece
 * como um relatorio que nao bate consigo mesmo, e nada fica vermelho.
 *
 * Este caso fecha a classe. Ele alimenta UM lancamento de cada forma de
 * pagamento que existe no enum, com valores distintos, e exige que a soma das
 * linhas nomeadas seja exatamente `totalCents`. Um valor novo sem linha propria
 * derruba isto no mesmo commit que o cria — e a mensagem diz qual e.
 */
describe('relatorio de pagamentos — nenhuma forma some do grafico', () => {
  it('a soma das linhas nomeadas fecha com o total, para TODO o enum', async () => {
    const metodos = Object.values(PaymentMethod);
    // Valores distintos e nao redondos: se duas linhas lessem o mesmo metodo
    // por engano, um valor repetido esconderia o defeito na soma.
    const grouped = metodos.map((method, indice) => ({
      method,
      _sum: { amountCents: (indice + 1) * 137 },
      _count: { _all: 1 },
    }));

    const { payments } = await subject(grouped).overview(USER, {});

    /*
     * `pendingCents` fica de fora dos dois lados: pendencia nao e dinheiro
     * recebido, e `totalCents` ja a exclui. Somar aqui faria o teste exigir que
     * o total incluisse o que ele deliberadamente nao inclui.
     */
    const { totalCents, pendingCents, ...nomeadas } = payments;
    const somaDasLinhas = Object.values(nomeadas).reduce(
      (total, valor) => total + (typeof valor === 'number' ? valor : 0),
      0,
    );

    expect(pendingCents).toBeGreaterThan(0);
    expect(somaDasLinhas).toBe(totalCents);
  });

  it('cada forma do enum tem uma linha nomeada que a carrega sozinha', async () => {
    /*
     * O caso acima pega o buraco na SOMA. Este pega o outro jeito de errar: uma
     * forma nova compartilhando linha com outra. A soma continuaria fechando, e
     * o dono conferiria contra o extrato errado sem nada indicar isso — que e a
     * classe de defeito que os comentarios deste arquivo inteiro descrevem.
     */
    const semLinhaPropria: string[] = [];
    for (const method of Object.values(PaymentMethod)) {
      if (method === PaymentMethod.PENDING) continue;
      const { payments } = await subject([
        { method, _sum: { amountCents: 7_777 }, _count: { _all: 1 } },
      ]).overview(USER, {});

      const { totalCents, ...resto } = payments;
      const carregam = Object.entries(resto).filter(
        ([, valor]) => valor === 7_777,
      );
      if (carregam.length !== 1) {
        semLinhaPropria.push(
          `${method}: ${carregam.length} linha(s) nomeada(s) carregam o valor`,
        );
      }
      /*
       * `totalCents` sai do `resto` porque ele TAMBEM carrega os 7.777 —
       * deixa-lo dentro faria toda forma parecer compartilhada. Mas ele deixou
       * de ser um descarte: a outra metade da promessa e que a forma chegue ao
       * TOTAL. Linha nomeada sem entrar no total e o mesmo relatorio que nao
       * bate consigo mesmo, so pelo outro lado.
       */
      if (totalCents !== 7_777) {
        semLinhaPropria.push(
          `${method}: fora do total (totalCents=${totalCents})`,
        );
      }
    }

    expect(semLinhaPropria).toEqual([]);
  });
});
