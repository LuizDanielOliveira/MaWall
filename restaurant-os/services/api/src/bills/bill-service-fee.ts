import { BillStatus } from '@prisma/client';

/**
 * O SERVICO DA CONTA, NUM LUGAR SO (11/11/2026).
 *
 * Havia duas copias desta regra: `BillsService.recalculateBill` e
 * `OrdersService.recalculateBill`. Quando o servico por conta chegou
 * (`PATCH /bills/:id/service`, `serviceFeeOverridePercent`), so a primeira
 * aprendeu a respeita-lo; o proximo item lancado na mesa passava pela segunda,
 * recalculava com o percentual da casa e DESFAZIA em silencio o "sem servico"
 * que o caixa tinha dado com motivo. As duas agora chamam esta funcao.
 *
 * A regra:
 * 1. o servico DESTA conta (0 a 20 %), quando existe, vence o da filial e vale
 *    tambem com a conta pedida: foi um ato explicito sobre ela;
 * 2. senao, com a conta OPEN, acompanha o subtotal pelo percentual da casa;
 * 3. senao (conta pedida, paga...), fica o que ja estava (trava no pedido).
 */
export type BillServiceFeeState = {
  status: BillStatus;
  serviceFeeCents: number;
  /** Nulo (ou ausente, em leitura antiga) = o da casa. */
  serviceFeeOverridePercent?: number | null;
};

/** So a conta OPEN sem servico proprio precisa ler o percentual da filial. */
export function billNeedsHouseServicePercent(bill: BillServiceFeeState) {
  return (
    (bill.serviceFeeOverridePercent ?? null) === null &&
    bill.status === BillStatus.OPEN
  );
}

export function billServiceFeeCents(
  bill: BillServiceFeeState,
  subtotalCents: number,
  housePercent: number | null | undefined,
): number {
  const override = bill.serviceFeeOverridePercent ?? null;
  if (override !== null) {
    return Math.round(subtotalCents * (override / 100));
  }
  if (bill.status === BillStatus.OPEN && typeof housePercent === 'number') {
    return Math.round(subtotalCents * (housePercent / 100));
  }
  return bill.serviceFeeCents;
}
