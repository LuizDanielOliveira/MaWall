import { estimateAiCostCents, maximumAiCostCents } from './ai-cost';

describe('AI cost accounting', () => {
  it('uses BRL cents consistently for actual provider tokens', () => {
    expect(estimateAiCostCents(1_000_000, 1_000_000)).toBe(9_000);
    expect(estimateAiCostCents(0, 0)).toBe(0);
    expect(estimateAiCostCents(1, 0)).toBe(1);
  });

  it('reserves from a UTF-8 byte upper bound plus maximum output', () => {
    const request = { messages: [{ role: 'user', content: 'ação 🍽️' }] };
    const reserved = maximumAiCostCents(request, 700);
    const serializedBytes = Buffer.byteLength(JSON.stringify(request), 'utf8');
    expect(reserved).toBe(estimateAiCostCents(serializedBytes, 700));
    expect(reserved).toBeGreaterThan(0);
  });
});
