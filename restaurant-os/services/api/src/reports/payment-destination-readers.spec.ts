import type { JwtPayload } from '../auth/auth.types';
import {
  PAYMENT_IN_WALLET,
  PAYMENT_WITHOUT_DESTINATION,
} from '../cash-registers/payment-destination';
import { OperationalConsistencyService } from './operational-consistency.service';
import { ReportsService } from './reports.service';

/**
 * A DEFINIÇÃO, ESCRITA À MÃO. De propósito: comparar cada leitor contra a
 * constante importada só provaria que os dois leem a mesma variável — inclusive
 * no dia em que a variável perder a carteira. Este literal é o contrato.
 */
const WITHOUT_DESTINATION = {
  method: { not: 'PENDING' },
  cashRegisterId: null,
  reviewedOutsideCashAt: null,
  ignoredAt: null,
  walletEntry: { is: null },
};

const IN_WALLET = {
  method: { not: 'PENDING' },
  cashRegisterId: null,
  reviewedOutsideCashAt: null,
  ignoredAt: null,
  walletEntry: { isNot: null },
};

type Where = Record<string, unknown>;
type AggregateArgs = { where: Where };

const USER = {
  sub: 'user-1',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as unknown as JwtPayload;

function branchRegionalization() {
  return {
    branch: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'branch-1',
        tenantId: 'tenant-1',
        locale: 'pt-BR',
        currency: 'BRL',
        timezone: 'America/Sao_Paulo',
      }),
    },
  };
}

/** Qual lado da carteira este filtro pediu — ou nenhum, que é o defeito. */
function walletSide(where: Where): 'is' | 'isNot' | 'ignorou a carteira' {
  const relation = where.walletEntry;
  if (typeof relation !== 'object' || relation === null) {
    return 'ignorou a carteira';
  }
  if ('isNot' in relation) return 'isNot';
  if ('is' in relation) return 'is';
  return 'ignorou a carteira';
}

function whereOf(call: unknown): Where {
  const [args] = call as [AggregateArgs];
  return args.where;
}

/**
 * DINHEIRO COM DESTINO NÃO É PENDÊNCIA — em NENHUMA das quatro telas.
 *
 * `ExternalPaymentRecord` tem quatro destinos mutuamente exclusivos, e o quarto
 * (a carteira da filial) mora em outra tabela. A escrita já é centralizada em
 * `claimPaymentDestination`; a LEITURA estava pela metade: a lista de pendências
 * da tela de Caixa enxergava a carteira, e outros três leitores não.
 *
 * O sintoma não era estético. O dinheiro guardado na carteira contava como
 * "pagamento sem caixa pendente de revisão" no laudo de consistência, como
 * pendente na reconciliação e como não resolvido no painel do dono — e a única
 * ação oferecida por esses avisos abre justamente a lista que mostra zero. Um
 * alerta que o operador não consegue apagar por gesto nenhum, exceto dando ao
 * mesmo dinheiro um SEGUNDO destino, que é o que esta camada passou a impedir.
 * Alarme que não apaga deixa de ser lido: no dia da pendência de verdade, ela
 * chega na mesma cor do ruído.
 */
describe('Leitores de pagamento sem destino', () => {
  it('a definição compartilhada inclui a carteira nos dois sentidos', () => {
    expect(PAYMENT_WITHOUT_DESTINATION).toEqual(WITHOUT_DESTINATION);
    expect(PAYMENT_IN_WALLET).toEqual(IN_WALLET);
  });

  describe('laudo de consistência (payments_without_cash)', () => {
    function createService() {
      const aggregate = jest.fn().mockResolvedValue({
        _count: { _all: 0 },
        _sum: { amountCents: 0 },
      });
      const count = jest.fn().mockResolvedValue(0);
      const prisma = {
        ...branchRegionalization(),
        restaurantTable: { count },
        tableSession: { count },
        bill: { findMany: jest.fn().mockResolvedValue([]) },
        externalPaymentRecord: { aggregate },
        cashRegister: { findMany: jest.fn().mockResolvedValue([]) },
        stockMovement: { findMany: jest.fn().mockResolvedValue([]) },
        ingredient: { count },
        reservation: { count },
        waitlistEntry: { count },
        product: { count },
        user: { count },
        role: { count },
      };
      return {
        aggregate,
        service: new OperationalConsistencyService(prisma as never),
      };
    }

    it('pergunta pelos QUATRO destinos, não pelas três colunas', async () => {
      const { aggregate, service } = createService();

      await service.check(USER);

      const where = whereOf(aggregate.mock.calls[0]);
      // O laudo aponta para a ação `cash`, que abre a lista de
      // `findUnlinkedPayments`. Divergir dela é acender um aviso cuja única
      // ação oferecida mostra zero.
      expect(where).toEqual({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        ...WITHOUT_DESTINATION,
      });
      expect(walletSide(where)).toBe('is');
    });
  });

  describe('reconciliação do relatório de pagamentos', () => {
    function createService() {
      const groupBy = jest
        .fn()
        .mockResolvedValue([
          { method: 'CASH', _sum: { amountCents: 1_000 }, _count: { _all: 4 } },
        ]);
      // Responder pelo CONTEÚDO do filtro, e não pela ordem da chamada: assim o
      // teste continua medindo a partição mesmo se alguém reordenar o
      // `Promise.all`.
      const aggregate = jest.fn((args: AggregateArgs) => {
        const where = args.where;
        if (where.cashRegisterId !== null) {
          return Promise.resolve({ _sum: { amountCents: 700 } });
        }
        if (where.OR !== undefined) {
          return Promise.resolve({ _sum: { amountCents: 200 } });
        }
        if (walletSide(where) === 'isNot') {
          return Promise.resolve({ _sum: { amountCents: 50 } });
        }
        return Promise.resolve({ _sum: { amountCents: 50 } });
      });
      const prisma = {
        ...branchRegionalization(),
        externalPaymentRecord: { groupBy, aggregate },
        // Período sem estorno e sem cobrança de gateway: o que está sob teste
        // aqui é a PARTIÇÃO dos quatro destinos. O abate de estorno em cada
        // balde tem prova própria em `reports-estorno-no-relatorio.spec.ts`.
        paymentReversal: { findMany: jest.fn().mockResolvedValue([]) },
        paymentCharge: { findMany: jest.fn().mockResolvedValue([]) },
      };
      return { aggregate, service: new ReportsService(prisma as never) };
    }

    it('a carteira tem linha própria e sai do pendente', async () => {
      const { aggregate, service } = createService();

      const report = await service.payments(USER, {});

      const filters = aggregate.mock.calls.map((call) =>
        walletSide(whereOf(call)),
      );
      expect(filters.filter((side) => side === 'is')).toHaveLength(1);
      expect(filters.filter((side) => side === 'isNot')).toHaveLength(1);

      expect(report.reconciliation).toEqual({
        receivedCents: 1_000,
        inCashRegisterCents: 700,
        outsideCashCents: 300,
        reviewedOutsideCents: 200,
        inWalletCents: 50,
        pendingOutsideCents: 50,
      });
    });

    it('os quatro destinos particionam o recebido, sem centavo perdido', async () => {
      const { service } = createService();

      const { reconciliation: rec } = await service.payments(USER, {});

      // Tirar a carteira do pendente sem lhe dar linha própria faria o dinheiro
      // SUMIR da soma em vez de mudar de coluna — mentira pior que a original.
      expect(rec.inCashRegisterCents + rec.outsideCashCents).toBe(
        rec.receivedCents,
      );
      expect(
        rec.reviewedOutsideCents + rec.inWalletCents + rec.pendingOutsideCents,
      ).toBe(rec.outsideCashCents);
    });
  });

  describe('painel do dono (unresolvedPaymentsCount)', () => {
    /**
     * `liveSnapshot` é privado e só tem uma porta pública (`full`), que dispara
     * onze outros relatórios. A afirmação sob teste é o FILTRO; mockar os onze
     * para chegar nele acrescentaria ruído, não garantia.
     */
    type SnapshotHost = {
      liveSnapshot(tenantId: string, branchId: string): Promise<unknown>;
    };

    it('dinheiro na carteira não é pendência no painel', async () => {
      const aggregate = jest
        .fn()
        .mockResolvedValue({ _count: 0, _sum: { amountCents: 0 } });
      const count = jest.fn().mockResolvedValue(0);
      const prisma = {
        tableSession: { count },
        bill: { count },
        kitchenTicket: { count },
        deliveryOrder: { count },
        cashRegister: { findFirst: jest.fn().mockResolvedValue(null) },
        externalPaymentRecord: { aggregate },
        paymentReversal: {
          aggregate: jest.fn().mockResolvedValue({ _sum: { amountCents: 0 } }),
        },
      };
      const service = new ReportsService(prisma as never);

      await (service as unknown as SnapshotHost).liveSnapshot(
        'tenant-1',
        'branch-1',
      );

      const where = whereOf(aggregate.mock.calls[0]);
      expect(where).toEqual({
        tenantId: 'tenant-1',
        branchId: 'branch-1',
        ...WITHOUT_DESTINATION,
      });
    });
  });
});
