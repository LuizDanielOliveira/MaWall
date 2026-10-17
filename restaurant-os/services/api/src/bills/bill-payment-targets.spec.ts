import { PaymentChargeStatus } from '@prisma/client';
import {
  billPaymentTargetsOf,
  livreDoAlvo,
  type BillTargetCharge,
  type BillTargetsInput,
} from './bill-payment-targets';

const BILL = 'bill-1';
const T0 = new Date('2026-10-16T20:00:00.000Z');

function parte(
  id: string,
  totalCents: number,
  minutos: number,
  pagos: number[] = [],
) {
  return {
    id,
    totalCents,
    createdAt: new Date(T0.getTime() + minutos * 60_000),
    payments: pagos.map((amountCents) => ({ method: 'CASH', amountCents })),
  };
}

function cobranca(
  overrides: Partial<BillTargetCharge> & { amountCents: number },
): BillTargetCharge {
  return {
    id: `charge-${overrides.amountCents}-${overrides.billSplitId ?? 'conta'}`,
    billSplitId: null,
    status: PaymentChargeStatus.PENDING,
    settledAt: null,
    ...overrides,
  };
}

function conta(overrides: Partial<BillTargetsInput> = {}): BillTargetsInput {
  return {
    billId: BILL,
    totalCents: 18_490,
    paidCents: 0,
    splits: [],
    unallocatedPayments: [],
    charges: [],
    ...overrides,
  };
}

/** So o que decide: alvo -> [restante, reservado, livre]. */
function resumo(input: BillTargetsInput) {
  return billPaymentTargetsOf(input).map((target) => [
    target.kind,
    target.billSplitId,
    target.remainingCents,
    target.reservedCents,
    target.freeCents,
  ]);
}

describe('os alvos de pagamento de uma conta e o livre de cada um', () => {
  it('conta sem divisao: um alvo, o restante menos o que as cobrancas vivas reservam', () => {
    expect(resumo(conta({ paidCents: 4_000 }))).toEqual([
      ['BILL', null, 14_490, 0, 14_490],
    ]);
    expect(
      resumo(
        conta({
          paidCents: 4_000,
          charges: [cobranca({ amountCents: 4_490 })],
        }),
      ),
    ).toEqual([['BILL', null, 14_490, 4_490, 10_000]]);
  });

  it('o exemplo da especificacao: Pix vivo na parte 1 zera a parte 1 e nao prende a parte 2', () => {
    const entrada = conta({
      splits: [
        parte('p3', 6_163, 2),
        parte('p1', 6_164, 0),
        parte('p2', 6_163, 1),
      ],
      charges: [cobranca({ amountCents: 6_164, billSplitId: 'p1' })],
    });
    expect(resumo(entrada)).toEqual([
      ['SPLIT', 'p1', 6_164, 6_164, 0],
      ['SPLIT', 'p2', 6_163, 0, 6_163],
      ['SPLIT', 'p3', 6_163, 0, 6_163],
    ]);
    // A ordem e a da criacao: e o "parte 2 de 3" da tela.
    expect(
      billPaymentTargetsOf(entrada).map((target) => [
        target.billSplitId,
        target.splitIndex,
        target.splitCount,
      ]),
    ).toEqual([
      ['p1', 1, 3],
      ['p2', 2, 3],
      ['p3', 3, 3],
    ]);
  });

  it('a metade da conta inteira morde: duas partes nunca somam mais do que a conta deve', () => {
    // Desconto depois de dividir: as partes somam 18.490, a conta deve 10.000.
    // Uma cobranca viva de 6.000 na parte 2 deixa so 4.000 para todo o resto.
    const entrada = conta({
      totalCents: 10_000,
      splits: [parte('p1', 9_245, 0), parte('p2', 9_245, 1)],
      charges: [cobranca({ amountCents: 6_000, billSplitId: 'p2' })],
    });
    expect(resumo(entrada)).toEqual([
      ['SPLIT', 'p1', 9_245, 0, 4_000],
      ['SPLIT', 'p2', 9_245, 6_000, 3_245],
    ]);
  });

  it('parte paga some do livre; o saldo fora das partes aparece quando a mesa volta a consumir', () => {
    const entrada = conta({
      totalCents: 12_000,
      paidCents: 5_500,
      splits: [parte('p1', 5_000, 0, [5_000]), parte('p2', 5_000, 1)],
      unallocatedPayments: [{ method: 'PIX', amountCents: 500 }],
    });
    expect(resumo(entrada)).toEqual([
      ['SPLIT', 'p1', 0, 0, 0],
      ['SPLIT', 'p2', 5_000, 0, 5_000],
      // 12.000 - 10.000 das partes - 500 ja pagos sem parte.
      ['UNALLOCATED', null, 1_500, 0, 1_500],
    ]);
  });

  it('pendencia e estorno nao sao dinheiro recebido na parte', () => {
    const entrada = conta({
      totalCents: 6_000,
      splits: [
        {
          ...parte('p1', 3_000, 0),
          payments: [
            { method: 'PENDING', amountCents: 3_000 },
            {
              method: 'CASH',
              amountCents: 2_000,
              reversals: [{ amountCents: 2_000 }],
            },
          ],
        },
        parte('p2', 3_000, 1),
      ],
    });
    expect(resumo(entrada)[0]).toEqual(['SPLIT', 'p1', 3_000, 0, 3_000]);
  });

  it('so cobranca viva reserva; disputa com lancamento e a que se liquida ficam de fora', () => {
    const entrada = conta({
      charges: [
        cobranca({ id: 'viva', amountCents: 1_000 }),
        cobranca({
          id: 'paga-sem-lancamento',
          amountCents: 2_000,
          status: PaymentChargeStatus.PAID,
        }),
        cobranca({
          id: 'disputa-lancada',
          amountCents: 4_000,
          status: PaymentChargeStatus.DISPUTED,
          settledAt: T0,
        }),
        cobranca({
          id: 'vencida',
          amountCents: 8_000,
          status: PaymentChargeStatus.EXPIRED,
        }),
      ],
    });
    expect(resumo(entrada)).toEqual([['BILL', null, 18_490, 3_000, 15_490]]);
    expect(resumo({ ...entrada, excludeChargeId: 'viva' })).toEqual([
      ['BILL', null, 18_490, 2_000, 16_490],
    ]);
  });

  it('conta quitada: livre zero em todo alvo, nunca negativo', () => {
    expect(
      resumo(
        conta({
          paidCents: 18_490,
          charges: [cobranca({ amountCents: 500 })],
        }),
      ),
    ).toEqual([['BILL', null, 0, 500, 0]]);
  });

  it('livreDoAlvo le o banco com tenant e filial em toda consulta e responde o alvo pedido', async () => {
    const where: unknown[] = [];
    const leitor = (linhas: unknown[]) => ({
      findMany: (args: { where: unknown }) => {
        where.push(args.where);
        return Promise.resolve(linhas);
      },
    });
    const tx = {
      bill: leitor([{ id: BILL, totalCents: 18_490, paidCents: 0 }]),
      billSplit: leitor([
        { ...parte('p1', 6_164, 0), billId: BILL },
        { ...parte('p2', 6_163, 1), billId: BILL },
        { ...parte('p3', 6_163, 2), billId: BILL },
      ]),
      externalPaymentRecord: leitor([]),
      paymentCharge: leitor([
        {
          ...cobranca({ amountCents: 6_164, billSplitId: 'p1' }),
          billId: BILL,
        },
      ]),
    } as unknown as Parameters<typeof livreDoAlvo>[0];
    const escopo = { tenantId: 'tenant-1', branchId: 'branch-1' };
    await expect(
      livreDoAlvo(tx, { ...escopo, billId: BILL, billSplitId: 'p1' }),
    ).resolves.toBe(0);
    await expect(
      livreDoAlvo(tx, { ...escopo, billId: BILL, billSplitId: 'p2' }),
    ).resolves.toBe(6_163);
    // Alvo que nao e da conta: nada cabe.
    await expect(
      livreDoAlvo(tx, { ...escopo, billId: BILL, billSplitId: 'outra' }),
    ).resolves.toBe(0);
    expect(where.length).toBeGreaterThan(0);
    for (const filtro of where) {
      expect(filtro).toHaveProperty('tenantId', 'tenant-1');
      expect(filtro).toHaveProperty('branchId', 'branch-1');
    }
  });
});
