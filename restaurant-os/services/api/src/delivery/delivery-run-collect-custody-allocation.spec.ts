import { allocateDoorParts } from './delivery-run-collect';

/**
 * A PARTILHA DO QUE A PORTA RECEBEU A MAIS (Entregas V3 4.4, D3) — a
 * propriedade que o plano `DOUBLE_PAID` usa: o que se baixa nunca passa do que
 * a conta deve, e baixado + custodia + excesso eletronico e exatamente o que a
 * porta recebeu. Os casos do plano estao em `delivery-run-collect-custody.spec.ts`.
 */
describe('allocateDoorParts (Entregas V3 4.4)', () => {
  it('allocateDoorParts: o que se baixa nunca passa do saldo, e baixado + custodia + excesso eletronico = o que a porta recebeu', () => {
    const casos: Array<{
      parts: Parameters<typeof allocateDoorParts>[0];
      remaining: number;
    }> = [
      {
        parts: [{ method: 'CASH', amountCents: 7_000, tenderedCents: 10_000 }],
        remaining: 0,
      },
      {
        parts: [{ method: 'CASH', amountCents: 7_000, tenderedCents: null }],
        remaining: 6_999,
      },
      {
        parts: [
          { method: 'PIX_EXTERNAL', amountCents: 5_000, tenderedCents: null },
          { method: 'CASH', amountCents: 2_000, tenderedCents: 5_000 },
        ],
        remaining: 3_000,
      },
      {
        parts: [
          { method: 'CREDIT_MACHINE', amountCents: 1_000, tenderedCents: null },
          { method: 'DEBIT_MACHINE', amountCents: 1_000, tenderedCents: null },
          { method: 'CASH', amountCents: 5_000, tenderedCents: 5_000 },
        ],
        remaining: 6_500,
      },
    ];
    for (const { parts, remaining } of casos) {
      const recebido = parts.reduce((sum, part) => sum + part.amountCents, 0);
      const alocado = allocateDoorParts(parts, remaining);
      const baixado = alocado.settle.reduce((sum, p) => sum + p.amountCents, 0);
      expect(baixado).toBe(Math.min(remaining, recebido));
      expect(
        baixado + alocado.custodyCents + alocado.electronicExcessCents,
      ).toBe(recebido);
      for (const part of alocado.settle) {
        expect(part.tenderedCents - part.amountCents).toBe(part.changeCents);
        expect(part.changeCents).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
