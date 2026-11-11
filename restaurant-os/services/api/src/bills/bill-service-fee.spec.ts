import { BillStatus } from '@prisma/client';
import {
  billNeedsHouseServicePercent,
  billServiceFeeCents,
} from './bill-service-fee';

describe('o servico da conta (bill-service-fee)', () => {
  const open = (serviceFeeOverridePercent: number | null) => ({
    status: BillStatus.OPEN,
    serviceFeeCents: 999,
    serviceFeeOverridePercent,
  });

  it('o servico da conta vence o da casa, inclusive zero', () => {
    expect(billServiceFeeCents(open(0), 12_990, 10)).toBe(0);
    // round(12990 * 15%) = 1948,5 -> 1949
    expect(billServiceFeeCents(open(15), 12_990, 10)).toBe(1_949);
    expect(billNeedsHouseServicePercent(open(0))).toBe(false);
  });

  it('vale tambem com a conta pedida: foi um ato explicito sobre ela', () => {
    expect(
      billServiceFeeCents(
        { ...open(5), status: BillStatus.PAYMENT_REQUESTED },
        10_000,
        10,
      ),
    ).toBe(500);
  });

  it('sem servico proprio: a casa na conta aberta; travado depois do pedido', () => {
    expect(billNeedsHouseServicePercent(open(null))).toBe(true);
    expect(billServiceFeeCents(open(null), 10_000, 10)).toBe(1_000);
    const requested = { ...open(null), status: BillStatus.PAYMENT_REQUESTED };
    expect(billNeedsHouseServicePercent(requested)).toBe(false);
    expect(billServiceFeeCents(requested, 10_000, 10)).toBe(999);
    // Filial sem percentual lido: fica o que estava.
    expect(billServiceFeeCents(open(null), 10_000, null)).toBe(999);
  });
});
