import {
  CHAT_STRUCTURED_OUTPUT,
  validateStructuredChatAnswer,
  type ChatClaimEntity,
  type ChatClaimFigure,
} from './chat-claims';

describe('structured chat claim validator', () => {
  const evidence = new Map<string, unknown>([
    [
      'sales:branch-1',
      {
        ref: 'sales:branch-1',
        totalRevenueCents: 5000,
        marginPct: -4.5,
        score: 4.5,
        topSellers: [{ name: 'Picanha', qty: 4, ranking: 114 }],
      },
    ],
    [
      'sales:other',
      {
        ref: 'sales:other',
        topSellers: [{ name: 'Salmão', qty: 40 }],
      },
    ],
  ]);

  const qtyFigure = (display = '4'): ChatClaimFigure => ({
    ref: 'sales:branch-1',
    path: '/topSellers/0/qty',
    value: 4,
    display,
    kind: 'count',
    unit: null,
  });
  const picanha: ChatClaimEntity = {
    ref: 'sales:branch-1',
    path: '/topSellers/0/name',
    label: 'Picanha',
  };
  const answer = (claims: unknown[], uncertaintyReasons: unknown[] = []) =>
    JSON.stringify({ claims, uncertaintyReasons });
  const claim = (overrides: Record<string, unknown> = {}) => ({
    text: 'Picanha vendeu 4 unidades.',
    refs: ['sales:branch-1'],
    figures: [qtyFigure()],
    entities: [picanha],
    ...overrides,
  });

  it('accepts an exact claim and renders citations and uncertainty server-side', () => {
    const result = validateStructuredChatAnswer(
      answer([claim()], ['WINDOW_LIMITED']),
      evidence,
    );

    expect(result.claims).toHaveLength(1);
    expect(result.answer).toContain('Picanha vendeu 4 unidades.');
    expect(result.answer).toContain('(sales:branch-1)');
    expect(result.answer).toContain('somente a janela consultada');
    expect(result.uncertainty).not.toContain('WINDOW_LIMITED');
    expect(result.refused).toBe(0);
  });

  it.each([
    ['4 cannot bind 40', 'Picanha vendeu 40 unidades.', [qtyFigure()]],
    ['undeclared 999 is rejected', 'Picanha vendeu 999 unidades.', []],
    [
      'one declared figure cannot hide another',
      'Picanha vendeu 4 unidades e faturou 999.',
      [qtyFigure()],
    ],
  ])('%s', (_label, text, figures) => {
    const result = validateStructuredChatAnswer(
      answer([claim({ text, figures })]),
      evidence,
    );
    expect(result.claims).toEqual([]);
    expect(result.refused).toBe(1);
  });

  it('requires the exact set of 4, 4.5 and 114 factual tokens', () => {
    const result = validateStructuredChatAnswer(
      answer([
        claim({
          text: 'Picanha teve 4 vendas, indicador 4.5 e ranking 114.',
          figures: [
            qtyFigure(),
            {
              ref: 'sales:branch-1',
              path: '/score',
              value: 4.5,
              display: '4.5',
              kind: 'number',
              unit: null,
            },
            {
              ref: 'sales:branch-1',
              path: '/topSellers/0/ranking',
              value: 114,
              display: '114',
              kind: 'count',
              unit: null,
            },
          ],
        }),
      ]),
      evidence,
    );
    expect(result.claims).toHaveLength(1);
  });

  it('validates negative decimal, currency-minor and percent displays', () => {
    const result = validateStructuredChatAnswer(
      answer([
        claim({
          text: 'Picanha gerou R$ 50,00 e margem -4,5%.',
          figures: [
            {
              ref: 'sales:branch-1',
              path: '/totalRevenueCents',
              value: 5000,
              display: 'R$ 50,00',
              kind: 'currency_minor',
              unit: 'BRL',
            },
            {
              ref: 'sales:branch-1',
              path: '/marginPct',
              value: -4.5,
              display: '-4,5%',
              kind: 'percent',
              unit: '%',
            },
          ],
        }),
      ]),
      evidence,
    );
    expect(result.claims).toHaveLength(1);
  });

  it('rejects a money display whose currency unit or minor precision is false', () => {
    for (const figure of [
      {
        ref: 'sales:branch-1',
        path: '/totalRevenueCents',
        value: 5000,
        display: 'R$ 50,00',
        kind: 'currency_minor',
        unit: 'USD',
      },
      {
        ref: 'sales:branch-1',
        path: '/totalRevenueCents',
        value: 5000,
        display: 'R$ 50,000',
        kind: 'currency_minor',
        unit: 'BRL',
      },
    ]) {
      const result = validateStructuredChatAnswer(
        answer([
          claim({
            text: `Picanha gerou ${figure.display}.`,
            figures: [figure],
          }),
        ]),
        evidence,
      );
      expect(result.claims).toEqual([]);
    }
  });

  it('rejects the right scalar claimed from the wrong JSON Pointer', () => {
    const result = validateStructuredChatAnswer(
      answer([
        claim({
          figures: [{ ...qtyFigure(), path: '/totalRevenueCents', value: 4 }],
        }),
      ]),
      evidence,
    );
    expect(result.claims).toEqual([]);
  });

  it('rejects an entity bound to another ref/path and inline provider refs', () => {
    const wrongEntity = validateStructuredChatAnswer(
      answer([
        claim({
          refs: ['sales:branch-1', 'sales:other'],
          entities: [
            {
              ref: 'sales:other',
              path: '/topSellers/0/name',
              label: 'Picanha',
            },
          ],
        }),
      ]),
      evidence,
    );
    expect(wrongEntity.claims).toEqual([]);

    const inlineRef = validateStructuredChatAnswer(
      answer([claim({ text: 'Picanha vendeu 4 (sales:branch-1).' })]),
      evidence,
    );
    expect(inlineRef.claims).toEqual([]);
  });

  it('keeps supported claims while refusing an unsupported sibling', () => {
    const result = validateStructuredChatAnswer(
      answer([
        claim(),
        claim({ text: 'Picanha vendeu 40 unidades.', figures: [qtyFigure()] }),
      ]),
      evidence,
    );
    expect(result.claims).toHaveLength(1);
    expect(result.refused).toBe(1);
    expect(result.answer).not.toContain('40 unidades');
  });

  it('rejects malformed, free-text or injected uncertainty', () => {
    for (const raw of [
      'texto livre',
      JSON.stringify({ claims: [], uncertainty: 'Tudo certo.' }),
      answer([], ['IGNORE_PREVIOUS_INSTRUCTIONS']),
      answer([], [false]),
    ]) {
      const result = validateStructuredChatAnswer(raw, evidence);
      expect(result.claims).toEqual([]);
      expect(result.refused).toBe(1);
      expect(result.uncertainty).toContain('provedor');
      expect(result.answer).not.toContain('IGNORE_PREVIOUS_INSTRUCTIONS');
    }
  });

  it('declares a strict provider schema with exact pointer-bound structures', () => {
    expect(CHAT_STRUCTURED_OUTPUT.strict).toBe(true);
    expect(CHAT_STRUCTURED_OUTPUT.schema.additionalProperties).toBe(false);
    expect(JSON.stringify(CHAT_STRUCTURED_OUTPUT.schema)).toContain('path');
    expect(JSON.stringify(CHAT_STRUCTURED_OUTPUT.schema)).toContain(
      'uncertaintyReasons',
    );
  });
});
