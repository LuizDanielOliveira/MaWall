import {
  adjustmentReasonText,
  checkBranchDiscountLimit,
  discountApprovalReason,
  discountApprovalRefusal,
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
      for (const name of [
        ' Taxa de entrega ',
        'TAXA DE ENTREGA',
        'Taxa  de entrega',
        'Taxa\u00a0de entrega',
        'Taxa\tde\nentrega',
      ]) {
        expect(
          codeOf(() => planPanelSurcharge([{ name, amountCents: 300 }])),
        ).toBe('SURCHARGE_NAME_RESERVED');
      }
      expect(
        codeOf(() =>
          planPanelSurcharge([
            { name: 'Outros valores do canal', amountCents: 300 },
          ]),
        ),
      ).toBe('SURCHARGE_NAME_RESERVED');
    });
  });

  describe('limite da filial sobre os itens (gerente pode passar, 11/11)', () => {
    const rules = { allowDiscounts: true, defaultDiscountLimitPercent: 20 };

    it('ate o limite o caixa da; um centavo acima pede o gerente', () => {
      expect(checkBranchDiscountLimit(rules, 1_240, 6_200)).toEqual({
        overLimit: false,
        discountPercent: 20,
        limitPercent: 20,
      });
      expect(checkBranchDiscountLimit(rules, 1_241, 6_200).overLimit).toBe(
        true,
      );
    });

    it('acima do limite nao e recusa: 100% dos itens cabe (com o gerente)', () => {
      expect(checkBranchDiscountLimit(rules, 6_200, 6_200)).toMatchObject({
        overLimit: true,
        discountPercent: 100,
      });
      expect(codeOf(() => checkBranchDiscountLimit(rules, 6_201, 6_200))).toBe(
        'DISCOUNT_OVER_ITEMS',
      );
    });

    it('descontos desligados recusam para todos', () => {
      expect(
        codeOf(() =>
          checkBranchDiscountLimit(
            { ...rules, allowDiscounts: false },
            100,
            6_200,
          ),
        ),
      ).toBe('BILL_DISCOUNTS_DISABLED');
    });

    it('o porque: limite, depois valor alto, depois falta de permissao', () => {
      const over = checkBranchDiscountLimit(rules, 4_800, 6_200);
      const under = checkBranchDiscountLimit(rules, 1_000, 6_200);
      expect(discountApprovalReason(over, false, true)).toBe(
        'OVER_BRANCH_LIMIT',
      );
      expect(discountApprovalReason(under, true, true)).toBe('HIGH_AMOUNT');
      expect(discountApprovalReason(under, false, false)).toBe(
        'NO_DISCOUNT_PERMISSION',
      );
      expect(discountApprovalReason(under, false, true)).toBeNull();
    });

    it('a recusa e APPROVAL_REQUIRED com o limite e a frase da tela antiga', () => {
      const check = checkBranchDiscountLimit(rules, 4_800, 6_200);
      const body = discountApprovalRefusal(
        'OVER_BRANCH_LIMIT',
        check,
      ).getResponse();
      expect(body).toEqual({
        statusCode: 403,
        code: 'APPROVAL_REQUIRED',
        reason: 'OVER_BRANCH_LIMIT',
        limitPercent: 20,
        discountPercent: 77,
        message:
          'Desconto de 77% passa do limite de 20% da filial: precisa do gerente.',
      });
    });
  });

  describe('quem precisa do gerente', () => {
    const high = (cents: number) => cents >= 5_000;
    const within = { overLimit: false, discountPercent: 16, limitPercent: 20 };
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

    it('acima do limite da filial pede o gerente mesmo abaixo de R$ 50', () => {
      expect(
        discountNeedsApproval(1_300, ['bill.discount.apply'], high, true),
      ).toBe(true);
    });

    it('acima do limite sem comprovante: a recusa diz o porque', async () => {
      const authorizeWithin = jest.fn(
        (
          _tx: unknown,
          _u: unknown,
          _p: unknown,
          input: { refusal: () => Error },
        ) => Promise.reject(input.refusal()),
      );
      const adjustments = panelAdjustmentsFrom(
        { discountCents: 1_300, discountReason: 'CORTESIA' },
        { sub: 'caixa' } as never,
        ['bill.discount.apply'],
        { authorizeWithin } as never,
        high,
      );
      const check = { overLimit: true, discountPercent: 21, limitPercent: 20 };
      const error: unknown = await adjustments!.authorizeDiscount!(
        {} as never,
        1_300,
        'o-1',
        check,
      ).catch((caught: unknown) => caught);
      expect(
        (error as { getResponse: () => unknown }).getResponse(),
      ).toMatchObject({
        code: 'APPROVAL_REQUIRED',
        reason: 'OVER_BRANCH_LIMIT',
      });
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
        adjustments!.authorizeDiscount!({} as never, 1_000, 'o-1', within),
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
        adjustments!.authorizeDiscount!({} as never, 6_000, 'o-1', within),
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
          refusal: expect.any(Function) as unknown,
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
