import { aiPseudonym, redactAiText, sanitizeAiPayload } from './ai-privacy';

describe('AI privacy boundary', () => {
  it('creates a stable pseudonym without exposing the source identifier', () => {
    const first = aiPseudonym('Cliente', 'customer-123');
    expect(first).toBe(aiPseudonym('Cliente', 'customer-123'));
    expect(first).not.toContain('customer-123');
    expect(first).not.toBe(aiPseudonym('Cliente', 'customer-456'));
  });

  it('redacts common PII in free text before provider and logs', () => {
    const value =
      'Cliente Marina Alves, marina@example.com, 11 99876-5432, ' +
      'CPF 123.456.789-01, Rua Augusta, 2100, -23.5567, -46.6601';
    const redacted = redactAiText(value);

    expect(redacted).not.toContain('Marina Alves');
    expect(redacted).not.toContain('marina@example.com');
    expect(redacted).not.toContain('99876-5432');
    expect(redacted).not.toContain('123.456.789-01');
    expect(redacted).not.toContain('Rua Augusta');
    expect(redacted).not.toContain('-23.5567');
    expect(redacted).toContain('[pessoa removida]');
  });

  it('removes structured PII while preserving operational values', () => {
    const safe = sanitizeAiPayload({
      customerName: 'Marina Alves',
      neighborhood: 'Pinheiros',
      delivery: {
        code: '#D-42',
        totalCents: 7800,
        atrasoMin: 12,
      },
    }) as Record<string, unknown>;

    expect(safe.customerName).toBe('[dado pessoal removido]');
    expect(safe.neighborhood).toBe('[dado pessoal removido]');
    expect(safe.delivery).toEqual({
      code: '#D-42',
      totalCents: 7800,
      atrasoMin: 12,
    });
  });
});
