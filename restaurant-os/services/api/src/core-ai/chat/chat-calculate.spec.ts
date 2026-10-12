import { calculateChat } from './chat-calculate';
import { validateStructuredChatAnswer } from './chat-claims';

const calculate = (expressao: string, values: Record<string, number>) =>
  calculateChat(
    {
      expressao,
      operandos: Object.keys(values).map((nome) => ({
        nome,
        ref: 'sales:today',
        path: `/${nome}`,
      })),
      literais: [],
    },
    new Map([['sales:today', values]]),
    { next: 0 },
  );

describe('request-local exact calculator', () => {
  it('uses only this question evidence and gives no number for an unknown ref', () => {
    const input = {
      expressao: 'total',
      operandos: [{ nome: 'total', ref: 'sales:yesterday', path: '/cents' }],
      literais: [],
    };
    const counter = { next: 0 };
    const result = calculateChat(
      input,
      new Map([['sales:today', { cents: 1200 }]]),
      counter,
    );
    expect(result).toMatchObject({ erro: 'UNKNOWN_EVIDENCE' });
    expect(result).not.toHaveProperty('resultado');
    expect(counter.next).toBe(0);
  });

  it('keeps cents exact, including sums beyond floating-point multiplication precision', () => {
    expect(
      calculate('price × quantity + fee', { price: 1999, quantity: 3, fee: 1 }),
    ).toMatchObject({ resultado: 5998, simulacao: false });
    expect(
      calculate('(a + b) * scale', { a: 0.1, b: 0.2, scale: 100 }),
    ).toMatchObject({ resultado: 30 });
    expect(calculate('a + b', { a: 9007199254740990, b: 1 })).toMatchObject({
      resultado: Number.MAX_SAFE_INTEGER,
    });
    expect(
      calculate('a + b', { a: Number.MAX_SAFE_INTEGER, b: 1 }),
    ).toHaveProperty('erro');
  });

  it('preserves operator precedence, unary signs and exact repeating fractions', () => {
    expect(calculate('-(a + b) ÷ c', { a: 200, b: 100, c: 4 })).toMatchObject({
      resultado: -75,
    });
    expect(calculate('a / b', { a: 100, b: 3 })).toMatchObject({
      resultado: '100/3',
    });
    expect(calculate('a / b', { a: 100, b: 0 })).toMatchObject({
      erro: 'DIVISION_BY_ZERO',
    });
  });

  it.each([
    'a; process.exit()',
    'a.constructor',
    'a ** a',
    'a + 100',
    'Math.sqrt(a)',
    '[a]',
    'a(a)',
  ])('does not evaluate code or undeclared literal in %s', (expression) => {
    expect(calculate(expression, { a: 10 })).toHaveProperty('erro');
  });

  it('rejects prototype paths, getters and non-numeric strings', () => {
    const source = Object.create({ inherited: 500 }) as Record<string, unknown>;
    Object.defineProperty(source, 'getter', {
      get: () => {
        throw new Error('must not invoke');
      },
    });
    source.text = '500';
    source.value = 500;
    for (const path of [
      '/__proto__/inherited',
      '/constructor',
      '/inherited',
      '/getter',
      '/text',
      '/bad~2escape',
    ]) {
      expect(
        calculateChat(
          {
            expressao: 'a',
            operandos: [{ nome: 'a', ref: 'sales:today', path }],
            literais: [],
          },
          new Map([['sales:today', source]]),
          { next: 0 },
        ),
      ).toHaveProperty('erro');
    }
    expect(
      calculateChat(
        {
          expressao: 'a',
          operandos: [{ nome: 'a', ref: 'sales:today', path: '/value' }],
          literais: [],
        },
        new Map([['sales:today', source]]),
        { next: 0 },
      ),
    ).toHaveProperty('resultado', 500);
  });

  it('propagates simulations through chained calculations', () => {
    const counter = { next: 0 };
    const first = calculateChat(
      {
        expressao: 'target',
        operandos: [],
        literais: [{ nome: 'target', valor: 30 }],
      },
      new Map(),
      counter,
    );
    expect(first).toMatchObject({
      ref: 'calc:1',
      simulacao: true,
      resultado: 30,
    });
    const next = calculateChat(
      {
        expressao: 'target',
        operandos: [{ nome: 'target', ref: 'calc:1', path: '/resultado' }],
        literais: [],
      },
      new Map([['calc:1', first]]),
      counter,
    );
    expect(next).toMatchObject({ ref: 'calc:2', simulacao: true });
  });

  it('lets an exact calc:N figure pass the claim validator', () => {
    const output = calculate('a + b', { a: 100, b: 205 });
    const answer = validateStructuredChatAnswer(
      JSON.stringify({
        claims: [
          {
            kind: 'fact',
            text: 'O total é R$ 3,05.',
            refs: ['calc:1'],
            figures: [
              {
                ref: 'calc:1',
                path: '/resultado',
                value: 305,
                display: 'R$ 3,05',
                kind: 'currency_minor',
                unit: 'BRL',
              },
            ],
            entities: [],
            proposedFigures: [],
          },
        ],
        uncertaintyReasons: [],
      }),
      new Map([['calc:1', output]]),
    );
    expect(answer.refused).toBe(0);
    expect(answer.claims).toHaveLength(1);
  });
});

describe('attachment operands retain extraction limits', () => {
  const input = {
    expressao: 'price',
    operandos: [{ nome: 'price', ref: 'doc:1', path: '/itens/0/totalCents' }],
    literais: [],
  };
  it.each([
    { legivel: false, naoLidos: [] },
    { legivel: true, naoLidos: ['/itens/0/totalCents'] },
    { legivel: true, naoLidos: ['/itens'] },
    { legivel: true, naoLidos: ['/'] },
  ])(
    'refuses unread attachment values instead of laundering a placeholder through calc',
    (limits) => {
      const output = calculateChat(
        input,
        new Map([
          ['doc:1', { ref: 'doc:1', itens: [{ totalCents: 0 }], ...limits }],
        ]),
        { next: 0 },
      );
      expect(output).toMatchObject({ erro: 'UNREAD_ATTACHMENT_FIELD' });
      expect(output).not.toHaveProperty('resultado');
    },
  );
  it('keeps attachment provenance through subsequent arithmetic', () => {
    const counter = { next: 0 };
    const first = calculateChat(
      input,
      new Map([
        [
          'doc:1',
          {
            ref: 'doc:1',
            legivel: true,
            naoLidos: [],
            itens: [{ totalCents: 305 }],
          },
        ],
      ]),
      counter,
    );
    expect(first).toMatchObject({ resultado: 305, anexo: true });
    const next = calculateChat(
      {
        expressao: 'price',
        operandos: [{ nome: 'price', ref: 'calc:1', path: '/resultado' }],
        literais: [],
      },
      new Map([['calc:1', first]]),
      counter,
    );
    expect(next).toMatchObject({ resultado: 305, anexo: true });
  });
});
