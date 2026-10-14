import {
  analyzeFinancial,
  financialMeasure,
  type FinancialAnalysis,
} from './financial-analysis';
import {
  validateStructuredChatAnswer,
  type StructuredChatClaim,
} from './chat-claims';
import { calculateChat } from './chat-calculate';

const source = 'finance:case';
const input = {
  operacao: 'comparar',
  operandos: [
    { papel: 'esquerda', ref: source, path: '/comissaoCents' },
    { papel: 'direita', ref: source, path: '/ingredientesCents' },
  ],
};
function run(left: number, right: number) {
  const evidence = new Map<string, unknown>([
    [source, { comissaoCents: left, ingredientesCents: right }],
  ]);
  const result = analyzeFinancial(input, evidence, { next: 0 });
  if ('erro' in result) throw new Error(result.erro);
  evidence.set(result.ref, result);
  return { result, evidence };
}
function validate(
  claim: StructuredChatClaim,
  evidence: ReadonlyMap<string, unknown>,
) {
  return validateStructuredChatAnswer(
    JSON.stringify({ claims: [claim], uncertaintyReasons: [] }),
    evidence,
  );
}
function statement(
  text: string,
  figures: StructuredChatClaim['figures'],
): StructuredChatClaim {
  return {
    kind: 'fact',
    text,
    refs: [source],
    figures,
    entities: [],
    proposedFigures: [],
  };
}
const money = (value: number, field: string, display: string) => ({
  ref: source,
  path: `/${field}`,
  value,
  display,
  kind: 'currency_minor' as const,
  unit: 'BRL',
});

describe('financial relations and visible final answer corpus', () => {
  it.each([
    [1950, 2000, 'menor', -50],
    [2000, 1950, 'maior', 50],
    [2000, 2000, 'igual', 0],
    [-1950, -2000, 'maior', 50],
    [-2000, -1950, 'menor', -50],
    [-2000, -2000, 'igual', 0],
    [0, 0, 'igual', 0],
    [0, 2000, 'menor', -2000],
    [2000, 0, 'maior', 2000],
    [0, -2000, 'maior', 2000],
    [-2000, 0, 'menor', -2000],
    [-1, 1, 'menor', -2],
    [1, -1, 'maior', 2],
    [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER - 1, 'maior', 1],
  ])(
    'renders and preserves %s versus %s as %s with exact difference %s',
    (left, right, relation, difference) => {
      const { result, evidence } = run(left, right);
      expect(result.relacao).toBe(relation);
      expect(result.resultado).toBe(difference);
      const final = validate(result.claim, evidence);
      expect(final.refused).toBe(0);
      expect(final.claims).toHaveLength(1);
      expect(final.answer).toContain(result.claim.text);
      expect(final.answer).toContain(`é ${relation}`);
    },
  );

  it('rejects the audited false comparison, but accepts its true correction', () => {
    const { evidence } = run(1950, 2000);
    const figures = [
      money(1950, 'comissaoCents', 'R$ 19,50'),
      money(2000, 'ingredientesCents', 'R$ 20,00'),
    ];
    expect(
      validate(
        statement(
          'A comissão de R$ 19,50 é maior que os ingredientes de R$ 20,00.',
          figures,
        ),
        evidence,
      ).refused,
    ).toBe(1);
    expect(
      validate(
        statement(
          'A comissão de R$ 19,50 é menor que os ingredientes de R$ 20,00.',
          figures,
        ),
        evidence,
      ).refused,
    ).toBe(0);
  });

  it.each([
    ['não é maior que', 0],
    ['não é menor que', 1],
    ['é igual a', 1],
    ['não é igual a', 0],
    ['é pelo menos', 1],
    ['é no máximo', 0],
    ['é quase igual a', 1],
    ['excede', 1],
    ['não ultrapassa', 0],
  ])('checks negation/threshold/approximation: %s', (phrase, refused) => {
    const { evidence } = run(1950, 2000);
    const claim = statement(`R$ 19,50 ${phrase} R$ 20,00.`, [
      money(1950, 'comissaoCents', 'R$ 19,50'),
      money(2000, 'ingredientesCents', 'R$ 20,00'),
    ]);
    expect(validate(claim, evidence).refused).toBe(refused);
  });

  it('uses textual operand order, not the order of declared figures', () => {
    const { evidence } = run(-1950, -2000);
    const figures = [
      money(-2000, 'ingredientesCents', '-R$ 20,00'),
      money(-1950, 'comissaoCents', '-R$ 19,50'),
    ];
    expect(
      validate(statement('-R$ 19,50 é maior que -R$ 20,00.', figures), evidence)
        .refused,
    ).toBe(0);
    expect(
      validate(statement('-R$ 19,50 é menor que -R$ 20,00.', figures), evidence)
        .refused,
    ).toBe(1);
  });

  it('does not let a correct derived result license altered comparison prose', () => {
    const { result, evidence } = run(1950, 2000);
    expect(
      validate(
        { ...result.claim, text: result.claim.text.replace('menor', 'maior') },
        evidence,
      ).refused,
    ).toBe(1);
    expect(
      validate(
        { ...result.claim, text: `${result.claim.text} Isso comprova lucro.` },
        evidence,
      ).refused,
    ).toBe(1);
    const reordered = JSON.parse(
      JSON.stringify(result.claim),
    ) as StructuredChatClaim;
    expect(validate(reordered, evidence).refused).toBe(0);
  });

  it('does not launder a financial falsehood by labelling it as a suggestion', () => {
    const { evidence } = run(1950, 2000);
    const claim = statement('R$ 19,50 é maior que R$ 20,00.', [
      money(1950, 'comissaoCents', 'R$ 19,50'),
      money(2000, 'ingredientesCents', 'R$ 20,00'),
    ]);
    expect(validate({ ...claim, kind: 'suggestion' }, evidence).refused).toBe(
      1,
    );
  });

  it.each([
    [100000, 50000, 100, 'acima', 0],
    [50000, 100000, 50, 'acima', 1],
    [50000, 100000, 50, 'abaixo', 0],
    [100000, 50000, 50, 'acima', 1],
  ])(
    'binds a read-model percent change to current/prior amounts: %s %s %s %s',
    (current, prior, percent, direction, refused) => {
      const currentValue = current;
      const percentValue = percent;
      const evidence = new Map<string, unknown>([
        [
          source,
          {
            vendas: { faturamentoLiquidoCents: currentValue },
            comparacao: {
              faturamento: {
                atualCents: currentValue,
                anteriorCents: prior,
                variacaoAbsPct: percentValue,
              },
            },
          },
        ],
      ]);
      const amount = currentValue === 100000 ? 'R$ 1.000,00' : 'R$ 500,00';
      const claim = statement(
        `Hoje você faturou ${amount}, ${percentValue}% ${direction} do mesmo horário da semana passada.`,
        [
          {
            ...money(currentValue, 'unused', amount),
            path: '/vendas/faturamentoLiquidoCents',
          },
          {
            ref: source,
            path: '/comparacao/faturamento/variacaoAbsPct',
            value: percentValue,
            display: `${percentValue}%`,
            kind: 'percent',
            unit: '%',
          },
        ],
      );
      expect(validate(claim, evidence).refused).toBe(refused);
    },
  );

  it('rejects incompatible monetary currencies and cannot change percent into money', () => {
    const values = new Map<string, unknown>([
      [
        source,
        {
          a: { valueCents: 100, currency: 'USD' },
          b: { valueCents: 200, currency: 'BRL' },
          comissaoPct: 10,
        },
      ],
    ]);
    const compare = (left: string, right: string) =>
      analyzeFinancial(
        {
          ...input,
          operandos: [
            { papel: 'esquerda', ref: source, path: left },
            { papel: 'direita', ref: source, path: right },
          ],
        },
        values,
        { next: 0 },
      );
    expect(compare('/a/valueCents', '/b/valueCents')).toMatchObject({
      erro: 'INCOMPARABLE_FINANCIAL_UNITS',
    });
    expect(compare('/a/valueCents', '/comissaoPct')).toMatchObject({
      erro: 'INCOMPARABLE_FINANCIAL_UNITS',
    });
  });

  it('rejects different quantity bases and unknown units instead of normalizing by guess', () => {
    const values = new Map<string, unknown>([
      [
        source,
        {
          a: { valueCents: 100, basis: 'kg' },
          b: { valueCents: 200, basis: 'l' },
          quantity: 5,
          totalCents: 1000,
          unitPriceCents: 100,
        },
      ],
    ]);
    const compare = (left: string, right: string) =>
      analyzeFinancial(
        {
          ...input,
          operandos: [
            { papel: 'esquerda', ref: source, path: left },
            { papel: 'direita', ref: source, path: right },
          ],
        },
        values,
        { next: 0 },
      );
    expect(compare('/a/valueCents', '/b/valueCents')).toMatchObject({
      erro: 'INCOMPARABLE_FINANCIAL_BASIS',
    });
    expect(compare('/unitPriceCents', '/totalCents')).toMatchObject({
      erro: 'INCOMPARABLE_FINANCIAL_BASIS',
    });
    expect(compare('/quantity', '/totalCents')).toMatchObject({
      erro: 'FINANCIAL_UNIT_UNKNOWN',
    });
    expect(
      validate(
        statement('R$ 0,05 é menor que R$ 10,00.', [
          money(5, 'quantity', 'R$ 0,05'),
          money(1000, 'totalCents', 'R$ 10,00'),
        ]),
        values,
      ).refused,
    ).toBe(1);
  });

  it('distinguishes percent levels from percentage-point differences', () => {
    const evidence = new Map<string, unknown>([
      [source, { margemPct: 65, anteriorPct: 45 }],
    ]);
    const output = analyzeFinancial(
      {
        ...input,
        operandos: [
          { papel: 'esquerda', ref: source, path: '/margemPct' },
          { papel: 'direita', ref: source, path: '/anteriorPct' },
        ],
      },
      evidence,
      { next: 0 },
    );
    expect(output).toMatchObject({ resultado: 20 });
    if ('erro' in output) throw new Error(output.erro);
    evidence.set(output.ref, output);
    expect(validate(output.claim, evidence).answer).toContain(
      '20 pontos percentuais',
    );
    expect(validate(output.claim, evidence).refused).toBe(0);
    expect(
      financialMeasure({ ref: output.ref, path: '/resultado' }, evidence),
    ).toBeNull();
  });

  it.each([0, -100, 2300])(
    'renders partial contribution %s and states why profit remains unknown',
    (expected) => {
      const evidence = new Map<string, unknown>([
        [
          source,
          {
            receitaCents: 5000,
            ingredientesCents: 2000,
            comissaoCents: 3000 - expected,
          },
        ],
      ]);
      const output = analyzeFinancial(
        {
          operacao: 'contribuicao',
          operandos: [
            { papel: 'receita', ref: source, path: '/receitaCents' },
            {
              papel: 'custo_variavel',
              ref: source,
              path: '/ingredientesCents',
            },
            { papel: 'custo_variavel', ref: source, path: '/comissaoCents' },
          ],
        },
        evidence,
        { next: 0 },
      );
      expect(output).toMatchObject({ resultado: expected });
      if ('erro' in output) throw new Error(output.erro);
      evidence.set(output.ref, output);
      const final = validate(output.claim, evidence);
      expect(final.refused).toBe(0);
      expect(final.answer).toContain('contribuição parcial');
      expect(final.answer).toContain('não é lucro');
      expect(final.answer).toContain('faltam os demais custos');
      expect(
        validate(
          {
            ...output.claim,
            text: `O lucro é ${output.claim.figures[0].display}.`,
          },
          evidence,
        ).refused,
      ).toBe(1);
    },
  );

  it('does not treat gross margin as net profit while permitting a genuine profit source', () => {
    const evidence = new Map<string, unknown>([
      [source, { margemBrutaCents: 1000, lucroLiquidoCents: 1000 }],
    ]);
    expect(
      validate(
        statement('O lucro é R$ 10,00.', [
          money(1000, 'margemBrutaCents', 'R$ 10,00'),
        ]),
        evidence,
      ).refused,
    ).toBe(1);
    expect(
      validate(
        statement('O lucro é R$ 10,00.', [
          money(1000, 'lucroLiquidoCents', 'R$ 10,00'),
        ]),
        evidence,
      ).refused,
    ).toBe(0);
  });

  it('propagates hypothetical and attachment provenance and rejects unread fields', () => {
    const evidence = new Map<string, unknown>([
      ['plan:1', { receitaCents: 1000, ingredientesCents: 200 }],
      ['doc:1', { legivel: true, naoLidos: [], ingredientesCents: 200 }],
    ]);
    const create = () =>
      analyzeFinancial(
        {
          operacao: 'contribuicao',
          operandos: [
            { papel: 'receita', ref: 'plan:1', path: '/receitaCents' },
            {
              papel: 'custo_variavel',
              ref: 'doc:1',
              path: '/ingredientesCents',
            },
          ],
        },
        evidence,
        { next: 0 },
      );
    const output = create() as FinancialAnalysis;
    expect(output).toMatchObject({
      simulacao: true,
      anexo: true,
      claim: { kind: 'suggestion' },
    });
    evidence.set(output.ref, output);
    expect(validate(output.claim, evidence).answer).toContain('Sugestão:');
    expect(validate({ ...output.claim, kind: 'fact' }, evidence).refused).toBe(
      1,
    );
    evidence.set('doc:1', {
      legivel: true,
      naoLidos: ['/ingredientesCents'],
      ingredientesCents: 200,
    });
    expect(create()).toMatchObject({ erro: 'UNREAD_ATTACHMENT_FIELD' });
  });

  it('supports an exact same-unit difference from calculate and refuses untyped literals', () => {
    const { evidence } = run(1950, 2000);
    const calculation = calculateChat(
      {
        expressao: 'a - b',
        operandos: [
          { nome: 'a', ref: source, path: '/comissaoCents' },
          { nome: 'b', ref: source, path: '/ingredientesCents' },
        ],
        literais: [],
      },
      evidence,
      { next: 0 },
    );
    evidence.set('calc:1', calculation);
    expect(
      financialMeasure({ ref: 'calc:1', path: '/resultado' }, evidence),
    ).toEqual({ kind: 'currency_minor', unit: 'BRL' });
    evidence.set('calc:2', {
      formula: 'a + extra',
      operandos: [{ ref: source, path: '/comissaoCents' }],
      literais: [{ nome: 'extra', valor: 10 }],
    });
    expect(
      financialMeasure({ ref: 'calc:2', path: '/resultado' }, evidence),
    ).toBeNull();
  });

  it.each([
    {
      operacao: 'comparar',
      operandos: [
        { papel: 'esquerda', ref: source, path: '/constructor' },
        input.operandos[1],
      ],
    },
    {
      operacao: 'comparar',
      operandos: [input.operandos[0], input.operandos[0]],
    },
    {
      operacao: 'comparar',
      operandos: [
        { ...input.operandos[0], ref: 'missing' },
        input.operandos[1],
      ],
    },
  ])('invalid requests do not mint evidence refs: %j', (invalid) => {
    const { evidence } = run(1950, 2000);
    const counter = { next: 8 };
    expect(analyzeFinancial(invalid, evidence, counter)).toHaveProperty('erro');
    expect(counter.next).toBe(8);
  });
});
