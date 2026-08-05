import { BadRequestException } from '@nestjs/common';

export const BILL_TOTAL_BELOW_PAID_MESSAGE =
  'A alteracao deixaria a conta abaixo do que ja foi recebido. Estorne o pagamento antes de reduzir o total.';

export function assertBillTotalCoversPaid(input: {
  totalCents: number;
  paidCents: number;
}) {
  if (input.totalCents < input.paidCents) {
    throw new BadRequestException(BILL_TOTAL_BELOW_PAID_MESSAGE);
  }
}
