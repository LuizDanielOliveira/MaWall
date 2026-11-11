import {
  adjustmentReasonText,
  normalizeAdjustmentReason,
  percentOfCents,
  planPanelDiscount,
  planPanelSurcharge,
  withoutApprovalTokens,
} from './order-adjustments';
import { approvalCovers } from '../auth/approval-grant.service';
import {
  discountNeedsApproval,
  panelAdjustmentsFrom,
} from './panel-adjustments-input';

function codeOf(fn: () => unknown) {
  try {
    fn();
  } catch (error) {
    const body = (error as { getResponse?: () => unknown }).getResponse?.();
    return (body as { code?: string } | undefined)?.code ?? 'SEM_CODIGO';
  }
  return null;
}

describe('ajustes do pedido: as contas de dinheiro (10/11/2026)', () => {
  describe('desconto sobre os itens', () => {
    it('vale ate o total dos itens e nunca passa dele', () => {
      expect(
        planPanelDiscount(4_990, { discountCents: 4_990, reason: 'CORTESIA' }),
      ).toEqual({ cents: 4_990, reason: 'CORTESIA', note: null });
      expect(
        codeOf(() =>
          planPanelDiscount(4_990, {
            discountCents: 4_991,
            reason: 'CORTESIA',
          }),
        ),
      ).toBe('DISCOUNT_OVER_ITEMS');
    });

    it('zero e "sem desconto": nao pede motivo', () => {
      expect(planPanelDiscount(1_000, { discountCents: 0 })).toBeNull();
    });

    it('percentual em decimos: o servidor refaz e recusa o que nao bate', () => {
      // 10% de R$ 129,90 = 12,99 exatos.
      expect(
        planPanelDiscount(12_990, {
          discountCents: 1_299,
          discountPercentTenths: 100,
          reason: 'CLIENTE_FREQUENTE',
        })?.cents,
      ).toBe(1_299);
      expect(
        codeOf(() =>
          planPanelDiscount(12_990, {
            discountCents: 1_300,
            discountPercentTenths: 100,
            reason: 'CLIENTE_FREQUENTE',
          }),
        ),
      ).toBe('DISCOUNT_PERCENT_MISMATCH');
    });

    it('meio centavo sobe; abaixo do meio desce', () => {
      // 15% de R$ 0,30 = 4,5 -> 5; 15% de R$ 0,29 = 4,35 -> 4.
      expect(percentOfCents(30, 150)).toBe(5);
      expect(percentOfCents(29, 150)).toBe(4);
      // 33,3% de R$ 10,00 = 333 centavos exatos.
      expect(percentOfCents(1_000, 333)).toBe(333);
      // 100% e o total.
      expect(percentOfCents(4_990, 1_000)).toBe(4_990);
    });

    it('percentual fora de 0,1%..100% e recusado', () => {
      expect(
        codeOf(() =>
          planPanelDiscount(1_000, {
            discountCents: 0,
            discountPercentTenths: 0,
            reason: 'CORTESIA',
          }),
        ),
      ).toBe('DISCOUNT_PERCENT_INVALID');
      expect(
        codeOf(() =>
          planPanelDiscount(1_000, {
            discountCents: 1_100,
            discountPercentTenths: 1_100,
            reason: 'CORTESIA',
          }),
        ),
      ).toBe('DISCOUNT_PERCENT_INVALID');
    });

    it('desconto negativo ou fracionado e recusado', () => {
      expect(
        codeOf(() => planPanelDiscount(1_000, { discountCents: -1 })),
      ).toBe('DISCOUNT_INVALID');
      expect(
        codeOf(() => planPanelDiscount(1_000, { discountCents: 1.5 })),
      ).toBe('DISCOUNT_INVALID');
    });
  });

  describe('motivo', () => {
    it('obrigatorio, da lista curta', () => {
      expect(
        codeOf(() => planPanelDiscount(1_000, { discountCents: 100 })),
      ).toBe('ADJUSTMENT_REASON_REQUIRED');
      expect(codeOf(() => normalizeAdjustmentReason('BRINDE', null))).toBe(
        'ADJUSTMENT_REASON_REQUIRED',
      );
    });

    it('OUTRO pede nota de 3 a 60 caracteres, aparada', () => {
      expect(codeOf(() => normalizeAdjustmentReason('OUTRO', '  ab  '))).toBe(
        'ADJUSTMENT_NOTE_REQUIRED',
      );
      expect(normalizeAdjustmentReason('OUTRO', '  abc  ')).toEqual({
        reason: 'OUTRO',
        note: 'abc',
      });
      expect(
        normalizeAdjustmentReason('OUTRO', 'x'.repeat(60)).note,
      ).toHaveLength(60);
      expect(
        codeOf(() => normalizeAdjustmentReason('OUTRO', 'x'.repeat(61))),
      ).toBe('ADJUSTMENT_NOTE_TOO_LONG');
    });

    it('no papel sai em ASCII maiusculo', () => {
      expect(adjustmentReasonText('ERRO_DA_CASA', null)).toBe('ERRO DA CASA');
      expect(adjustmentReasonText('OUTRO', 'Aniversário do João')).toBe(
        'ANIVERSARIO DO JOAO',
      );
      expect(adjustmentReasonText(null, 'x')).toBeNull();
    });
  });

  describe('acrescimo', () => {
    it('um so, nome de 1 a 24, de R$ 0,01 a R$ 50,00', () => {
      expect(
        planPanelSurcharge([{ name: ' Embalagem ', amountCents: 300 }]),
      ).toEqual({ name: 'Embalagem', cents: 300 });
      expect(
        planPanelSurcharge([{ name: 'x', amountCents: 5_000 }])?.cents,
      ).toBe(5_000);
      expect(
        codeOf(() => planPanelSurcharge([{ name: 'x', amountCents: 5_001 }])),
      ).toBe('SURCHARGE_AMOUNT_INVALID');
      expect(
        codeOf(() => planPanelSurcharge([{ name: 'x', amountCents: 0 }])),
      ).toBe('SURCHARGE_AMOUNT_INVALID');
      expect(
        codeOf(() => planPanelSurcharge([{ name: '  ', amountCents: 1 }])),
      ).toBe('SURCHARGE_NAME_INVALID');
      expect(
        codeOf(() =>
          planPanelSurcharge([{ name: 'x'.repeat(25), amountCents: 1 }]),
        ),
      ).toBe('SURCHARGE_NAME_INVALID');
      expect(
        codeOf(() =>
          planPanelSurcharge([
            { name: 'a', amountCents: 1 },
            { name: 'b', amountCents: 1 },
          ]),
        ),
      ).toBe('SURCHARGE_LIMIT');
      expect(planPanelSurcharge([])).toBeNull();
    });

    it('nao usa o nome da taxa de entrega nem o da linha do canal', () => {
      for (const name of [' Taxa de entrega ', 'TAXA DE ENTREGA']) {
        expect(
          codeOf(() => planPanelSurcharge([{ name, amountCents: 300 }])),
        ).toBe('SURCHARGE_NAME_INVALID');
      }
      expect(
        codeOf(() =>
          planPanelSurcharge([
            { name: 'Outros valores do canal', amountCents: 300 },
          ]),
        ),
      ).toBe('SURCHARGE_NAME_INVALID');
    });
  });

  describe('quem precisa do gerente', () => {
    const high = (cents: number) => cents >= 5_000;
    it('R$ 49,99 o caixa da sozinho; R$ 50,00 ja pede o gerente', () => {
      expect(discountNeedsApproval(4_999, ['bill.discount.apply'], high)).toBe(
        false,
      );
      expect(discountNeedsApproval(5_000, ['bill.discount.apply'], high)).toBe(
        true,
      );
    });

    it('sem `bill.discount.apply`, qualquer desconto pede o gerente', () => {
      expect(discountNeedsApproval(1, ['order.create'], high)).toBe(true);
    });

    it('o comprovante do desconto e teto; o da taxa e do servico, valor exato', () => {
      expect(approvalCovers('bill.discount.high', 6_000, 5_500)).toBe(true);
      expect(approvalCovers('bill.discount.high', 6_000, 6_001)).toBe(false);
      expect(approvalCovers('order.delivery_fee.override', 500, 400)).toBe(
        false,
      );
      expect(approvalCovers('order.delivery_fee.override', 500, 500)).toBe(
        true,
      );
      expect(approvalCovers('bill.service.adjust', 5, 5)).toBe(true);
      expect(approvalCovers('bill.service.adjust', 5, 4)).toBe(false);
    });

    it('sem desconto nem acrescimo no corpo, nada muda no pedido', () => {
      expect(
        panelAdjustmentsFrom({}, {} as never, [], undefined, high),
      ).toBeUndefined();
    });

    it('desconto abaixo do limite com a permissao nao gasta comprovante', async () => {
      const adjustments = panelAdjustmentsFrom(
        {
          discountCents: 1_000,
          discountReason: 'CORTESIA',
          approvalToken: 't',
        },
        {} as never,
        ['bill.discount.apply'],
        {
          authorizeWithin: jest.fn(() => {
            throw new Error('nao deveria chamar');
          }),
        } as never,
        high,
      );
      await expect(
        adjustments!.authorizeDiscount!({} as never, 1_000, 'o-1'),
      ).resolves.toBeNull();
    });

    it('desconto alto leva o comprovante para a acao bill.discount.high', async () => {
      const authorizeWithin = jest
        .fn()
        .mockResolvedValue({ id: 'g-1', name: 'Marcos' });
      const adjustments = panelAdjustmentsFrom(
        {
          discountCents: 6_000,
          discountReason: 'CORTESIA',
          approvalToken: 'tok',
        },
        { sub: 'caixa' } as never,
        ['bill.discount.apply'],
        { authorizeWithin } as never,
        high,
      );
      await expect(
        adjustments!.authorizeDiscount!({} as never, 6_000, 'o-1'),
      ).resolves.toEqual({ id: 'g-1', name: 'Marcos' });
      expect(authorizeWithin).toHaveBeenCalledWith(
        {},
        { sub: 'caixa' },
        ['bill.discount.apply'],
        {
          action: 'bill.discount.high',
          amountCents: 6_000,
          token: 'tok',
          ref: 'order:o-1',
        },
      );
    });
  });

  describe('impressao digital do comando', () => {
    it('os comprovantes saem; o resto do pedido fica', () => {
      const body = {
        discountCents: 6_000,
        approvalToken: 'a',
        deliveryFeeApprovalToken: 'b',
        items: [{ productId: 'p', quantity: 1 }],
      };
      expect(withoutApprovalTokens(body)).toEqual({
        discountCents: 6_000,
        items: [{ productId: 'p', quantity: 1 }],
      });
      // Sem comprovante, o mesmo objeto (nada copiado).
      const plain = { items: [] };
      expect(withoutApprovalTokens(plain)).toBe(plain);
      expect(withoutApprovalTokens(null)).toBeNull();
    });
  });
});
