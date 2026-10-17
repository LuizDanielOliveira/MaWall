/**
 * OS ALVOS DE PAGAMENTO DE UMA CONTA E O LIVRE DE CADA UM (especificacao-v2,
 * secao 3.4: `livreDoAlvo`).
 *
 * Um ALVO e o que um pagamento quita: a conta inteira (sem divisao), uma parte
 * da divisao (`BillSplit`) ou, numa conta dividida que cresceu depois, o saldo
 * fora das partes. O LIVRE do alvo e o que ainda cabe nele agora:
 *
 *   A(t) = min(R(t) - Res(t), R - Res)
 *
 *   R      restante da conta (total - pago);
 *   R(t)   restante do alvo, nunca maior que R;
 *   Res    o que as cobrancas vivas da conta reservam (todas);
 *   Res(t) o que as cobrancas vivas do MESMO alvo reservam.
 *
 * As duas metades importam. So a da conta inteira deixava o caixa receber na
 * parte 1 o que um Pix vivo da parte 1 ja reserva (a conta ainda comportava, e
 * o cliente pagava duas vezes); so a do alvo deixava duas partes somarem mais
 * do que a conta deve. Exemplo da especificacao: 3 partes (R$ 61,64, 61,63,
 * 61,63) e Pix vivo de R$ 61,64 na parte 1: A(parte 1) = 0 e A(parte 2) =
 * 61,63.
 *
 * Uma funcao so para quatro leitores (registro manual, despachante da fila,
 * reserva do QR e casamento da Mini). Hoje so o casamento da Mini a usa (PK-30);
 * os outros tres passam a usa-la nos pacotes deles. "Restante da parte" e o da
 * guarda do registro (`bills.service.ts`, `registerPaymentInternal`): o saldo
 * fora das partes mede o total da conta contra a soma das partes (e nao contra
 * o restante delas), descontado do que ja foi pago sem parte. O espelho da
 * tela (`web/components/billing/payment-balances.ts`) aproxima esse saldo pelo
 * restante das partes; quem decide e o servidor.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */

import { PaymentChargeStatus, PaymentMethod, Prisma } from '@prisma/client';
import { LIVE_PAYMENT_CHARGE_STATUSES } from '../payments/payment-target-reservations';
import { receivedCents, type ReceivedPayment } from './received-payment';

export type BillPaymentTargetKind = 'BILL' | 'SPLIT' | 'UNALLOCATED';

export type BillPaymentTarget = {
  billId: string;
  /** Nulo para a conta inteira e para o saldo fora das partes. */
  billSplitId: string | null;
  kind: BillPaymentTargetKind;
  /** Posicao da parte (1 = a primeira criada) e quantas partes ha. */
  splitIndex: number | null;
  splitCount: number | null;
  /** R(t): o restante do alvo, ja limitado ao restante da conta. */
  remainingCents: number;
  /** Res(t): o que as cobrancas vivas deste alvo reservam. */
  reservedCents: number;
  /** A(t): o livre do alvo. Nunca negativo. */
  freeCents: number;
};

/** Uma cobranca do jeito que a reserva a enxerga. */
export type BillTargetCharge = {
  id: string;
  billSplitId: string | null;
  amountCents: number;
  status: string;
  settledAt: Date | null;
};

export type BillTargetsInput = {
  billId: string;
  totalCents: number;
  paidCents: number;
  /** As partes, em qualquer ordem: a ordem e (criacao, id). */
  splits: ReadonlyArray<{
    id: string;
    totalCents: number;
    createdAt: Date;
    payments: ReadonlyArray<ReceivedPayment>;
  }>;
  /** Os pagamentos sem parte (so contam numa conta dividida). */
  unallocatedPayments: ReadonlyArray<ReceivedPayment>;
  charges: ReadonlyArray<BillTargetCharge>;
  /** Na liquidacao de uma cobranca, a propria sai da reserva. */
  excludeChargeId?: string;
};

const VIVOS = new Set<string>(LIVE_PAYMENT_CHARGE_STATUSES);

/**
 * A cobranca reserva saldo? A mesma regra de `reservedPaymentCentsWithin`:
 * viva (PENDING, PAID, DISPUTED), menos a disputa que ja tem lancamento (o
 * razao ja descontou aquele dinheiro) e menos a que se esta liquidando.
 */
function reserva(
  charge: BillTargetCharge,
  excludeChargeId: string | undefined,
): number {
  if (!VIVOS.has(charge.status)) return 0;
  if (charge.status === PaymentChargeStatus.DISPUTED && charge.settledAt) {
    return 0;
  }
  if (charge.id === excludeChargeId) return 0;
  return Math.max(0, charge.amountCents);
}

/** Os alvos de uma conta com o livre de cada um. Puro. */
export function billPaymentTargetsOf(
  input: BillTargetsInput,
): BillPaymentTarget[] {
  const remaining = Math.max(0, input.totalCents - input.paidCents);
  const reservedBy = new Map<string | null, number>();
  let reservedAll = 0;
  for (const charge of input.charges) {
    const cents = reserva(charge, input.excludeChargeId);
    if (cents === 0) continue;
    reservedAll += cents;
    reservedBy.set(
      charge.billSplitId,
      (reservedBy.get(charge.billSplitId) ?? 0) + cents,
    );
  }
  const livre = (remainingTarget: number, billSplitId: string | null) => {
    const reservedTarget = reservedBy.get(billSplitId) ?? 0;
    return {
      remainingCents: remainingTarget,
      reservedCents: reservedTarget,
      freeCents: Math.max(
        0,
        Math.min(remainingTarget - reservedTarget, remaining - reservedAll),
      ),
    };
  };

  if (input.splits.length === 0) {
    return [
      {
        billId: input.billId,
        billSplitId: null,
        kind: 'BILL',
        splitIndex: null,
        splitCount: null,
        ...livre(remaining, null),
      },
    ];
  }

  const ordered = [...input.splits].sort(
    (a, b) =>
      a.createdAt.getTime() - b.createdAt.getTime() ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  const targets: BillPaymentTarget[] = ordered.map((split, index) => ({
    billId: input.billId,
    billSplitId: split.id,
    kind: 'SPLIT',
    splitIndex: index + 1,
    splitCount: ordered.length,
    ...livre(
      Math.min(
        remaining,
        Math.max(0, split.totalCents - receivedCents(split.payments)),
      ),
      split.id,
    ),
  }));
  // O excedente que nenhuma parte cobre (a mesa voltou a consumir depois de
  // dividir), menos o que ja foi pago sem parte. So existe quando sobra.
  const allocated = input.splits.reduce(
    (total, split) => total + split.totalCents,
    0,
  );
  const unallocated = Math.min(
    remaining,
    Math.max(
      0,
      Math.max(0, input.totalCents - allocated) -
        receivedCents(input.unallocatedPayments),
    ),
  );
  if (unallocated > 0) {
    targets.push({
      billId: input.billId,
      billSplitId: null,
      kind: 'UNALLOCATED',
      splitIndex: null,
      splitCount: ordered.length,
      ...livre(unallocated, null),
    });
  }
  return targets;
}

type TargetsClient = Pick<
  Prisma.TransactionClient,
  'bill' | 'billSplit' | 'externalPaymentRecord' | 'paymentCharge'
>;

/**
 * Os alvos de varias contas da filial, lidos do banco numa passada (quatro
 * consultas, nenhuma por conta). Quem precisa de decisao firme chama com a
 * conta presa (`lockBillForUpdate`); a caixa de entrada da Mini chama sem
 * trava, porque a sugestao e so uma dica e o registro decide no toque.
 */
export async function billPaymentTargetsWithin(
  tx: TargetsClient,
  input: {
    tenantId: string;
    branchId: string;
    billIds: readonly string[];
    excludeChargeId?: string;
  },
): Promise<Map<string, BillPaymentTarget[]>> {
  const result = new Map<string, BillPaymentTarget[]>();
  if (input.billIds.length === 0) return result;
  const billIds = [...new Set(input.billIds)];
  const [bills, splits, unallocated, charges] = await Promise.all([
    tx.bill.findMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        id: { in: billIds },
      },
      select: { id: true, totalCents: true, paidCents: true },
    }),
    tx.billSplit.findMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        billId: { in: billIds },
      },
      select: {
        id: true,
        billId: true,
        totalCents: true,
        createdAt: true,
        payments: {
          select: {
            method: true,
            amountCents: true,
            reversals: { select: { amountCents: true } },
          },
        },
      },
    }),
    tx.externalPaymentRecord.findMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        billId: { in: billIds },
        billSplitId: null,
        method: { not: PaymentMethod.PENDING },
      },
      select: {
        billId: true,
        method: true,
        amountCents: true,
        reversals: { select: { amountCents: true } },
      },
    }),
    tx.paymentCharge.findMany({
      where: {
        tenantId: input.tenantId,
        branchId: input.branchId,
        billId: { in: billIds },
        status: { in: LIVE_PAYMENT_CHARGE_STATUSES },
      },
      select: {
        id: true,
        billId: true,
        billSplitId: true,
        amountCents: true,
        status: true,
        settledAt: true,
      },
    }),
  ]);
  for (const bill of bills) {
    result.set(
      bill.id,
      billPaymentTargetsOf({
        billId: bill.id,
        totalCents: bill.totalCents,
        paidCents: bill.paidCents,
        splits: splits.filter((split) => split.billId === bill.id),
        unallocatedPayments: unallocated.filter(
          (payment) => payment.billId === bill.id,
        ),
        charges: charges.filter((charge) => charge.billId === bill.id),
        excludeChargeId: input.excludeChargeId,
      }),
    );
  }
  return result;
}

/**
 * O livre de UM alvo (`livreDoAlvo` da especificacao). Zero quando a conta nao
 * existe na filial ou o alvo nao e dela: nada cabe num alvo desconhecido.
 */
export async function livreDoAlvo(
  tx: TargetsClient,
  input: {
    tenantId: string;
    branchId: string;
    billId: string;
    billSplitId: string | null;
    excludeChargeId?: string;
  },
): Promise<number> {
  const targets =
    (
      await billPaymentTargetsWithin(tx, {
        tenantId: input.tenantId,
        branchId: input.branchId,
        billIds: [input.billId],
        excludeChargeId: input.excludeChargeId,
      })
    ).get(input.billId) ?? [];
  return (
    targets.find((target) => target.billSplitId === input.billSplitId)
      ?.freeCents ?? 0
  );
}
