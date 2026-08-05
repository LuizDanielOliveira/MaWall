import { BadRequestException } from '@nestjs/common';
import {
  assertBillTotalCoversPaid,
  BILL_TOTAL_BELOW_PAID_MESSAGE,
} from './bill-financial-floor';

describe('assertBillTotalCoversPaid', () => {
  it.each([
    { totalCents: 4_000, paidCents: 2_500 },
    { totalCents: 2_500, paidCents: 2_500 },
  ])('aceita total $totalCents para pago $paidCents', (input) => {
    expect(() => assertBillTotalCoversPaid(input)).not.toThrow();
  });

  it('recusa reduzir o total abaixo do valor recebido', () => {
    expect(() =>
      assertBillTotalCoversPaid({ totalCents: 0, paidCents: 2_500 }),
    ).toThrow(new BadRequestException(BILL_TOTAL_BELOW_PAID_MESSAGE));
  });
});
