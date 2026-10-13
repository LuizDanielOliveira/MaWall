import {
  CHAT_STRUCTURED_OUTPUT,
  validateStructuredChatAnswer,
  type ChatClaimEntity,
  type ChatClaimFigure,
} from './chat-claims';
import { calculateChat } from './chat-calculate';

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
  // Claim sem `kind` e um fato sem proposta: o teste escreve so o que importa.
  const answer = (claims: object[], uncertaintyReasons: unknown[] = []) =>
    JSON.stringify({
      claims: claims.map((item) => ({
        kind: 'fact',
        proposedFigures: [],
        ...item,
      })),
      uncertaintyReasons,
    });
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
    // Texto novo (11/10/2026): portugues de gente, com acento.
    expect(result.answer).toContain(
      'Incerteza: Considerei só o período consultado.',
    );
    expect(result.uncertainty).not.toContain('WINDOW_LIMITED');
    expect(result.refused).toBe(0);
  });

  it('requires digit displays for factual counts instead of spelled-out numbers', () => {
    const spelled = validateStructuredChatAnswer(
      answer([
        claim({
          text: 'Picanha vendeu quatro unidades.',
          figures: [qtyFigure('quatro')],
        }),
      ]),
      evidence,
    );
    expect(spelled.claims).toEqual([]);
    expect(spelled.refused).toBe(1);
    expect(
      validateStructuredChatAnswer(answer([claim()]), evidence).claims,
    ).toHaveLength(1);
  });

  it('requires both the numeric source and the named product source in a mixed-source claim', () => {
    const sources = new Map<string, unknown>([
      ['analysis:contribution', { contributionCents: 1200 }],
      ['menu:soup', { name: 'Sopa' }],
      ['inventory:other', { quantity: 8 }],
    ]);
    const statement = {
      text: 'Sopa deixa R$ 12,00 de contribuição.',
      refs: ['analysis:contribution', 'menu:soup'],
      figures: [
        {
          ref: 'analysis:contribution',
          path: '/contributionCents',
          value: 1200,
          display: 'R$ 12,00',
          kind: 'currency_minor',
          unit: 'BRL',
        },
      ],
      entities: [{ ref: 'menu:soup', path: '/name', label: 'Sopa' }],
    };
    expect(
      validateStructuredChatAnswer(answer([statement]), sources).claims,
    ).toHaveLength(1);
    for (const refs of [
      ['analysis:contribution'],
      [...statement.refs, 'inventory:other'],
    ]) {
      expect(
        validateStructuredChatAnswer(answer([{ ...statement, refs }]), sources)
          .refused,
      ).toBe(1);
    }
  });

  it('requires a product entity for each cited source that names that product', () => {
    const sources = new Map<string, unknown>([
      ['inventory:soup', { name: 'Sopa', portions: 8 }],
      ['menu:soup', { name: 'Sopa' }],
    ]);
    const menuEntity = { ref: 'menu:soup', path: '/name', label: 'Sopa' };
    const statement = {
      text: 'Sopa tem 8 porções no estoque.',
      refs: ['inventory:soup', 'menu:soup'],
      figures: [
        {
          ref: 'inventory:soup',
          path: '/portions',
          value: 8,
          display: '8',
          kind: 'count',
          unit: null,
        },
      ],
      entities: [menuEntity],
    };
    expect(
      validateStructuredChatAnswer(answer([statement]), sources).refused,
    ).toBe(1);
    expect(
      validateStructuredChatAnswer(
        answer([
          {
            ...statement,
            entities: [
              menuEntity,
              { ref: 'inventory:soup', path: '/name', label: 'Sopa' },
            ],
          },
        ]),
        sources,
      ).claims,
    ).toHaveLength(1);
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

  describe('negative currency displays', () => {
    const validate = (display: string, unit: string, value = -123456) =>
      validateStructuredChatAnswer(
        answer([
          {
            text: `O saldo disponível é ${display}.`,
            refs: ['finance:balance'],
            figures: [
              {
                ref: 'finance:balance',
                path: '/balanceCents',
                value,
                display,
                kind: 'currency_minor',
                unit,
              },
            ],
            entities: [],
          },
        ]),
        new Map([['finance:balance', { balanceCents: value }]]),
      );

    it.each([
      ['-R$ 1.234,56', 'BRL'],
      ['R$ -1.234,56', 'BRL'],
      ['-US$ 1,234.56', 'USD'],
      ['US$ -1,234.56', 'USD'],
      ['-$1,234.56', 'USD'],
      ['$-1,234.56', 'USD'],
      ['-€ 1.234,56', 'EUR'],
      ['€ -1.234,56', 'EUR'],
    ])(
      'accepts one minus before or after the currency symbol: %s',
      (display, unit) => {
        expect(validate(display, unit).claims).toHaveLength(1);
      },
    );

    it.each([
      ['-R$ -1.234,56', 'BRL', -123456],
      ['--R$ 1.234,56', 'BRL', -123456],
      ['R$ --1.234,56', 'BRL', -123456],
      ['-R$ 1.234,56', 'BRL', 123456],
      ['R$ -1.234,56', 'BRL', 123456],
      ['R$ 1.234,56', 'BRL', -123456],
      ['-R$ 1.234,56', 'USD', -123456],
    ])(
      'rejects invalid signs, value or unit: %s / %s / %s',
      (display, unit, value) => {
        expect(validate(display, unit, value).refused).toBe(1);
      },
    );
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

  it.each([
    { legivel: false, naoLidos: [] },
    { legivel: true, naoLidos: ['/'] },
    { legivel: true, naoLidos: ['/itens'] },
    { legivel: true, naoLidos: ['/itens/0'] },
    { legivel: true, naoLidos: ['/itens/0/descricao'] },
  ])('rejects document entities from unread content: %j', (availability) => {
    const result = validateStructuredChatAnswer(
      answer([
        claim({
          text: 'O documento contém Farinha.',
          refs: ['doc:receipt'],
          figures: [],
          entities: [
            {
              ref: 'doc:receipt',
              path: '/itens/0/descricao',
              label: 'Farinha',
            },
          ],
        }),
      ]),
      new Map([
        ['doc:receipt', { ...availability, itens: [{ descricao: 'Farinha' }] }],
      ]),
    );
    expect(result.claims).toEqual([]);
    expect(result.refused).toBe(1);
  });

  it('allows a readable document entity when only a sibling value is unread', () => {
    const result = validateStructuredChatAnswer(
      answer([
        claim({
          text: 'O documento contém Farinha.',
          refs: ['doc:receipt'],
          figures: [],
          entities: [
            {
              ref: 'doc:receipt',
              path: '/itens/0/descricao',
              label: 'Farinha',
            },
          ],
        }),
      ]),
      new Map([
        [
          'doc:receipt',
          {
            legivel: true,
            naoLidos: ['/itens/0/totalCents'],
            itens: [{ descricao: 'Farinha', totalCents: 0 }],
          },
        ],
      ]),
    );
    expect(result.claims).toHaveLength(1);
    expect(result.refused).toBe(0);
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

  describe('evidencia em texto corrido e frase de conversa', () => {
    // O formato real de `get_current_situation`: o numero so existe dentro do
    // summary. Antes, toda claim sobre a situacao do salao era recusada.
    const situation = new Map<string, unknown>([
      [
        'load:branch-1',
        {
          ref: 'load:branch-1',
          kind: 'kitchen_load',
          summary:
            'Risco NORMAL: 0 em preparo, 2 atrasados, 0 prazos estourados',
        },
      ],
      [
        'table:t12',
        {
          ref: 'table:t12',
          kind: 'table_waiting',
          summary: 'Mesa 12 chamando atendimento há 9 min',
        },
      ],
      ...evidence,
    ]);
    const fromSummary = (
      ref: string,
      value: number,
      display = String(value),
    ): ChatClaimFigure => ({
      ref,
      path: '/summary',
      value,
      display,
      kind: 'count',
      unit: null,
    });

    it('aceita numero declarado dentro do texto da evidencia citada', () => {
      const result = validateStructuredChatAnswer(
        answer([
          {
            text: 'A cozinha tem 0 itens em preparo e 2 atrasados.',
            refs: ['load:branch-1'],
            figures: [
              fromSummary('load:branch-1', 0),
              fromSummary('load:branch-1', 2),
            ],
            entities: [],
          },
        ]),
        situation,
      );
      expect(result.claims).toHaveLength(1);
      expect(result.answer).toContain('(load:branch-1)');
    });

    it('recusa numero que nao aparece no texto citado', () => {
      const result = validateStructuredChatAnswer(
        answer([
          {
            text: 'A cozinha tem 5 atrasados.',
            refs: ['load:branch-1'],
            figures: [fromSummary('load:branch-1', 5)],
            entities: [],
          },
        ]),
        situation,
      );
      expect(result.claims).toEqual([]);
    });

    it('aceita um nome que e trecho do texto citado, e so se estiver la', () => {
      const mesa = {
        text: 'A Mesa 12 chama atendimento há 9 min.',
        refs: ['table:t12'],
        figures: [
          { ...fromSummary('table:t12', 12), kind: 'number' as const },
          {
            ...fromSummary('table:t12', 9),
            kind: 'duration' as const,
            unit: 'min',
          },
        ],
        entities: [{ ref: 'table:t12', path: '/summary', label: 'Mesa 12' }],
      };
      expect(
        validateStructuredChatAnswer(answer([mesa]), situation).claims,
      ).toHaveLength(1);
      expect(
        validateStructuredChatAnswer(
          answer([
            {
              ...mesa,
              text: 'A Mesa 13 chama atendimento há 9 min.',
              entities: [
                { ref: 'table:t12', path: '/summary', label: 'Mesa 13' },
              ],
            },
          ]),
          situation,
        ).claims,
      ).toEqual([]);
    });

    it('requires a separate figure for the numeric identifier inside an entity label', () => {
      const mesa = {
        text: 'A Mesa 12 chama atendimento há 9 min.',
        refs: ['table:t12'],
        figures: [
          {
            ...fromSummary('table:t12', 9),
            kind: 'duration' as const,
            unit: 'min',
          },
        ],
        entities: [{ ref: 'table:t12', path: '/summary', label: 'Mesa 12' }],
      };
      const missingIdentifier = validateStructuredChatAnswer(
        answer([mesa]),
        situation,
      );
      expect(missingIdentifier.claims).toEqual([]);
      expect(missingIdentifier.refused).toBe(1);

      const withIdentifier = validateStructuredChatAnswer(
        answer([
          {
            ...mesa,
            figures: [
              ...mesa.figures,
              { ...fromSummary('table:t12', 12), kind: 'number' as const },
            ],
          },
        ]),
        situation,
      );
      expect(withIdentifier.claims).toHaveLength(1);
      expect(withIdentifier.refused).toBe(0);
    });

    it('accepts a repeated summary with an entity bound to that exact narrative field', () => {
      const mesa = {
        text: 'Confirme: Mesa 12 chamando atendimento há 9 min.',
        refs: ['table:t12'],
        figures: [fromSummary('table:t12', 12), fromSummary('table:t12', 9)],
        entities: [{ ref: 'table:t12', path: '/summary', label: 'Mesa 12' }],
      };
      const sources = new Map(situation);
      sources.set('table:t12', {
        name: 'Mesa 12',
        summary: 'Mesa 12 chamando atendimento há 9 min',
      });
      expect(
        validateStructuredChatAnswer(answer([mesa]), sources).claims,
      ).toHaveLength(1);
      for (const overrides of [
        { entities: [] },
        { entities: [{ ref: 'table:t12', path: '/name', label: 'Mesa 12' }] },
        {
          entities: [
            { ref: 'load:branch-1', path: '/summary', label: 'Mesa 12' },
          ],
        },
        {
          entities: [{ ref: 'table:t12', path: '/summary', label: 'Lasanha' }],
        },
        { text: mesa.text.replace('9 min', '10 min') },
      ]) {
        expect(
          validateStructuredChatAnswer(
            answer([{ ...mesa, ...overrides }]),
            sources,
          ).refused,
        ).toBe(1);
      }
    });

    it('still refuses an unreferenced nonnumeric summary as free conversation', () => {
      const summary = 'A equipe concluiu a limpeza da cozinha.';
      expect(
        validateStructuredChatAnswer(
          answer([{ text: summary, refs: [], figures: [], entities: [] }]),
          new Map([['operation:cleaning', { summary }]]),
        ).refused,
      ).toBe(1);
    });

    it('aceita frase de conversa sem refs, sem numero e sem nome dos dados', () => {
      const result = validateStructuredChatAnswer(
        answer([
          {
            text: 'Olá! Posso analisar o salão, o cardápio, as vendas e o estoque.',
            refs: [],
            figures: [],
            entities: [],
          },
        ]),
        situation,
      );
      expect(result.claims).toHaveLength(1);
      expect(result.answer).toBe(
        'Olá! Posso analisar o salão, o cardápio, as vendas e o estoque.',
      );
    });

    it('recusa frase sem refs que traz numero ou nome vindo dos dados', () => {
      for (const text of [
        'Hoje saíram 40 pratos.',
        'A Picanha está indo muito bem.',
      ]) {
        const result = validateStructuredChatAnswer(
          answer([{ text, refs: [], figures: [], entities: [] }]),
          situation,
        );
        expect(result.claims).toEqual([]);
        expect(result.refused).toBe(1);
      }
    });
  });

  describe('nomes repetidos e palavras do servidor', () => {
    const guide = new Map<string, unknown>([
      [
        'help:screen:dashboard.cash',
        {
          ref: 'help:screen:dashboard.cash',
          tela: 'Caixa',
          areas: ['Caixa', 'Turnos'],
          acoes: [{ acao: 'Encerrar turno' }],
        },
      ],
      [
        'finance:branch-1',
        {
          ref: 'finance:branch-1',
          faturamento: { variacaoAbsPct: 12.5, direcao: 'subiu' },
        },
      ],
    ]);
    const cash = (entities: object[]) =>
      validateStructuredChatAnswer(
        answer([
          {
            text: 'No Caixa, use Encerrar turno para fechar o dia.',
            refs: ['help:screen:dashboard.cash'],
            figures: [],
            entities,
          },
        ]),
        guide,
      ).claims;

    it('tela e botao do mapa do sistema sao vocabulario da tela; declarados, sao conferidos', () => {
      const tela = {
        ref: 'help:screen:dashboard.cash',
        path: '/tela',
        label: 'Caixa',
      };
      const acao = {
        ref: 'help:screen:dashboard.cash',
        path: '/acoes/0/acao',
        label: 'Encerrar turno',
      };
      expect(cash([tela, acao])).toHaveLength(1);
      // Mudou em 11/10/2026 (de proposito): o botao que existe no guia nao
      // precisa mais de entity para aparecer no texto. Exigir derrubava o
      // passo a passo verdadeiro; botao inventado nao estaria nos dados de
      // qualquer jeito.
      expect(cash([tela])).toHaveLength(1);
      // Declarado, o nome continua conferido contra o dado: botao que nao
      // existe naquele caminho e recusado.
      expect(
        cash([
          tela,
          {
            ref: 'help:screen:dashboard.cash',
            path: '/acoes/0/acao',
            label: 'Fechar caixa agora',
          },
        ]),
      ).toEqual([]);
    });

    it('a direcao escrita pelo servidor nao exige entity', () => {
      const result = validateStructuredChatAnswer(
        answer([
          {
            text: 'O faturamento subiu 12,5%.',
            refs: ['finance:branch-1'],
            figures: [
              {
                ref: 'finance:branch-1',
                path: '/faturamento/variacaoAbsPct',
                value: 12.5,
                display: '12,5%',
                kind: 'percent',
                unit: '%',
              },
            ],
            entities: [],
          },
        ]),
        guide,
      );
      expect(result.claims).toHaveLength(1);
    });
  });

  describe('frase natural com palavra da tela (producao, 11/10/2026)', () => {
    // O que estava na evidencia quando as duas frases cairam: o mapa do
    // sistema (com a area "Agora" da tela da Sinapse e a tela "Caixa"), a
    // conta (cargo "Caixa") e o cardapio.
    const evidence = new Map<string, unknown>([
      [
        'help:system-map',
        {
          ref: 'help:system-map',
          telas: [
            {
              ref: 'help:screen:dashboard.ai',
              tela: 'Sinapse',
              areas: ['Agora', 'Previsão'],
            },
            {
              ref: 'help:screen:dashboard.cash',
              tela: 'Caixa',
              areas: ['Turnos'],
            },
          ],
        },
      ],
      [
        'help:screen:dashboard.ai',
        {
          ref: 'help:screen:dashboard.ai',
          tela: 'Sinapse',
          areas: ['Agora', 'Previsão'],
        },
      ],
      [
        'account:branch-1:voce',
        { ref: 'account:branch-1:voce', cargos: ['Caixa', 'Gerente'] },
      ],
      [
        'menu:prod-1',
        {
          ref: 'menu:prod-1',
          name: 'Lasanha Bolonhesa',
          category: 'Massas',
          priceCents: 5_490,
        },
      ],
      [
        'finance:branch-1',
        {
          ref: 'finance:branch-1',
          recebimentos: {
            porForma: [{ forma: 'Dinheiro', valorCents: 1_000 }],
          },
        },
      ],
    ]);
    const prose = (text: string) =>
      validateStructuredChatAnswer(
        answer([{ text, refs: [], figures: [], entities: [] }]),
        evidence,
      );

    it.each([
      'Posso te ajudar a montar a lasanha agora mesmo.',
      'Antes de fechar o dia, confira o caixa com calma.',
      'Se quiser, eu cruzo isso com o dinheiro que entrou e com a conta de cada mesa.',
    ])('aceita: %s', (text) => {
      const result = prose(text);
      expect(result.claims).toHaveLength(1);
      expect(result.refused).toBe(0);
      expect(result.answer).toBe(text);
    });

    it('nome de prato dos dados e numero continuam exigindo lastro', () => {
      for (const text of [
        // Prato que existe no cardapio, afirmado sem citar.
        'A Lasanha Bolonhesa é a que mais sai.',
        // Categoria que existe nos dados.
        'Coloque o prato em Massas.',
        // Numero sem figure.
        'Hoje saíram 40 lasanhas.',
      ]) {
        const result = prose(text);
        expect(result.claims).toEqual([]);
        expect(result.refused).toBe(1);
      }
    });

    it('prato inventado declarado como entity e recusado', () => {
      const result = validateStructuredChatAnswer(
        answer([
          {
            text: 'A Lasanha Especial custa R$ 54,90.',
            refs: ['menu:prod-1'],
            figures: [
              {
                ref: 'menu:prod-1',
                path: '/priceCents',
                value: 5_490,
                display: 'R$ 54,90',
                kind: 'currency_minor',
                unit: 'BRL',
              },
            ],
            entities: [
              { ref: 'menu:prod-1', path: '/name', label: 'Lasanha Especial' },
            ],
          },
        ]),
        evidence,
      );
      expect(result.claims).toEqual([]);
      expect(result.refused).toBe(1);
    });

    it('o mesmo fato com o prato real declarado passa', () => {
      const result = validateStructuredChatAnswer(
        answer([
          {
            text: 'A Lasanha Bolonhesa custa R$ 54,90.',
            refs: ['menu:prod-1'],
            figures: [
              {
                ref: 'menu:prod-1',
                path: '/priceCents',
                value: 5_490,
                display: 'R$ 54,90',
                kind: 'currency_minor',
                unit: 'BRL',
              },
            ],
            entities: [
              { ref: 'menu:prod-1', path: '/name', label: 'Lasanha Bolonhesa' },
            ],
          },
        ]),
        evidence,
      );
      expect(result.claims).toHaveLength(1);
    });
  });

  describe('sugestao de gestor', () => {
    const suggestion = (overrides: Record<string, unknown> = {}) => ({
      ...claim({
        text: 'A Picanha vendeu 4 unidades; teste o preço R$ 89,90 no jantar.',
      }),
      kind: 'suggestion',
      proposedFigures: ['R$ 89,90'],
      ...overrides,
    });

    it('aceita numero proposto declarado e rotula a frase como sugestao', () => {
      const result = validateStructuredChatAnswer(
        answer([suggestion()]),
        evidence,
      );
      expect(result.claims).toHaveLength(1);
      expect(result.answer).toBe(
        'Sugestão: A Picanha vendeu 4 unidades; teste o preço R$ 89,90 no jantar.',
      );
      // O preco proposto nao esta na evidencia: a linha sai sem citacao para
      // nao parecer apurada, e a ref continua na claim para virar fonte.
      expect(result.answer).not.toContain('(sales:branch-1)');
      expect(result.claims[0].refs).toEqual(['sales:branch-1']);
    });

    it('nao duplica o rotulo que o modelo ja escreveu', () => {
      const result = validateStructuredChatAnswer(
        answer([
          {
            kind: 'suggestion',
            text: 'Sugestão: crie um combo executivo a R$ 39,90.',
            refs: [],
            figures: [],
            entities: [],
            proposedFigures: ['R$ 39,90'],
          },
        ]),
        evidence,
      );
      expect(result.answer).toBe(
        'Sugestão: crie um combo executivo a R$ 39,90.',
      );
    });

    it.each([
      [
        'fato nao propoe numero',
        { kind: 'fact', proposedFigures: ['R$ 89,90'] },
      ],
      [
        'numero fora do dado e fora das propostas',
        {
          text: 'A Picanha vendeu 4 unidades; teste R$ 89,90 e mais 30 porções.',
        },
      ],
      [
        'proposta que nao aparece no texto',
        { proposedFigures: ['R$ 89,90', 'R$ 99,90'] },
      ],
      [
        'dado declarado nao pode posar de proposta',
        { proposedFigures: ['R$ 89,90', '4'] },
      ],
      [
        'nome dos dados sem ref continua exigindo entity',
        {
          text: 'Teste a Picanha a R$ 89,90.',
          refs: [],
          figures: [],
          entities: [],
        },
      ],
    ])('recusa: %s', (_label, overrides) => {
      const result = validateStructuredChatAnswer(
        answer([suggestion(overrides)]),
        evidence,
      );
      expect(result.claims).toEqual([]);
      expect(result.refused).toBe(1);
    });
  });

  describe('incerteza so quando se aplica', () => {
    const guide = new Map<string, unknown>([
      [
        'help:screen:dashboard.menu',
        {
          ref: 'help:screen:dashboard.menu',
          tela: 'Cardápio',
          acoes: [{ acao: 'Novo produto' }],
        },
      ],
      ...evidence,
    ]);
    const guideClaim = {
      text: 'No Cardápio, clique em Novo produto.',
      refs: ['help:screen:dashboard.menu'],
      figures: [],
      entities: [
        { ref: 'help:screen:dashboard.menu', path: '/tela', label: 'Cardápio' },
      ],
    };

    it('resposta tirada so do guia das telas nao ganha linha de incerteza', () => {
      const result = validateStructuredChatAnswer(
        answer([guideClaim], ['DATA_INCOMPLETE', 'WINDOW_LIMITED']),
        guide,
        { dataIncomplete: true },
      );
      expect(result.claims).toHaveLength(1);
      expect(result.uncertainty).toBe('');
      expect(result.answer).not.toContain('Incerteza');
    });

    it('keeps the server provider limitation when an interrupted answer only cites help', () => {
      const result = validateStructuredChatAnswer(
        answer([guideClaim], ['PROVIDER_LIMITATION', 'DATA_INCOMPLETE']),
        guide,
        { dataIncomplete: true },
      );
      expect(result.claims).toHaveLength(1);
      expect(result.uncertainty).toBe(
        'O provedor de IA não concluiu toda a análise desta vez.',
      );
      expect(result.answer).toContain(
        'Incerteza: O provedor de IA não concluiu toda a análise desta vez.',
      );
      expect(result.uncertainty).not.toContain('dados consultados');
    });

    it('"dados incompletos" exige que uma fonte desta pergunta tenha avisado', () => {
      const palpite = validateStructuredChatAnswer(
        answer([claim()], ['DATA_INCOMPLETE']),
        evidence,
      );
      expect(palpite.uncertainty).toBe('');

      const avisado = validateStructuredChatAnswer(
        answer([claim()], ['DATA_INCOMPLETE']),
        evidence,
        { dataIncomplete: true },
      );
      expect(avisado.uncertainty).toBe(
        'Parte dos dados consultados veio incompleta.',
      );
      expect(avisado.answer).toContain(
        'Incerteza: Parte dos dados consultados veio incompleta.',
      );
    });

    it('codigo de fonte de dados sem dado citado sai; o de falta de dado fica', () => {
      const conversa = {
        text: 'Ainda não tenho movimento de hoje para comparar.',
        refs: [],
        figures: [],
        entities: [],
      };
      const result = validateStructuredChatAnswer(
        answer([conversa], ['COST_UNKNOWN', 'NO_CURRENT_EVIDENCE']),
        evidence,
      );
      expect(result.uncertainty).toBe(
        'Não há dado atual suficiente para afirmar mais que isso.',
      );
    });

    it('todo texto de incerteza e portugues com acento, sem frase de relatorio', () => {
      const result = validateStructuredChatAnswer(
        answer(
          [claim()],
          ['WINDOW_LIMITED', 'COST_UNKNOWN', 'FORECAST_UNCERTAIN'],
        ),
        evidence,
      );
      expect(result.uncertainty).toBe(
        'Considerei só o período consultado. Alguns itens ainda não têm custo cadastrado; custo e margem podem estar incompletos. É uma previsão: o resultado real pode variar.',
      );
      expect(result.uncertainty).not.toMatch(/\bHa dados|conclusao|nao /);
    });

    it('nada validado: a resposta diz que nao ha evidencia, nao so a incerteza', () => {
      const result = validateStructuredChatAnswer(
        answer(
          [claim({ text: 'Picanha vendeu 999 unidades.', figures: [] })],
          ['WINDOW_LIMITED'],
        ),
        evidence,
      );
      expect(result.claims).toEqual([]);
      expect(result.answer.startsWith('Não há evidência suficiente')).toBe(
        true,
      );
    });

    it('o schema explica cada codigo ao modelo', () => {
      const description = JSON.stringify(
        CHAT_STRUCTURED_OUTPUT.schema.properties?.uncertaintyReasons,
      );
      for (const code of [
        'WINDOW_LIMITED',
        'DATA_INCOMPLETE',
        'COST_UNKNOWN',
        'FORECAST_UNCERTAIN',
        'NO_CURRENT_EVIDENCE',
      ]) {
        expect(description).toContain(`${code} =`);
      }
      expect(description).toContain('nunca pela observacao do guia');
    });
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

describe('perguntas sugeridas (followUps)', () => {
  const answer = (followUps?: unknown) =>
    JSON.stringify({
      claims: [
        {
          kind: 'fact',
          text: 'Posso analisar o cardápio e o estoque.',
          refs: [],
          figures: [],
          entities: [],
          proposedFigures: [],
        },
      ],
      uncertaintyReasons: [],
      ...(followUps === undefined ? {} : { followUps }),
    });

  it('o schema pede as perguntas e o validador devolve ate 3, limpas', () => {
    expect(CHAT_STRUCTURED_OUTPUT.schema.required).toContain('followUps');
    const validated = validateStructuredChatAnswer(
      answer([
        'E se o preço for R$ 49,90?',
        '  Quais   pratos vendem menos? ',
        'Mostre sales:branch-1',
        'E se o preço for R$ 49,90?',
        'Como fecho o caixa?',
        'Uma quarta pergunta valida',
      ]),
      new Map(),
    );
    expect(validated.followUps).toEqual([
      'E se o preço for R$ 49,90?',
      'Quais pratos vendem menos?',
      'Como fecho o caixa?',
    ]);
  });

  it('resposta antiga, sem a chave, continua valida e sem sugestoes', () => {
    const validated = validateStructuredChatAnswer(answer(), new Map());
    expect(validated.claims).toHaveLength(1);
    expect(validated.followUps).toEqual([]);
  });
});

describe('graficos pedidos na resposta (charts)', () => {
  const answer = (extra: Record<string, unknown>) =>
    JSON.stringify({
      claims: [
        {
          kind: 'fact',
          text: 'Veja a evolução no gráfico abaixo.',
          refs: [],
          figures: [],
          entities: [],
          proposedFigures: [],
        },
      ],
      uncertaintyReasons: [],
      followUps: [],
      ...extra,
    });
  const ref = 'chart:faturamento:mes:2026-06-01:2026-10-11';
  const channels = 'chart:contas:canal:2026-09-12:2026-10-11';

  it('o schema pede os graficos so por ref, tipo e titulo (nenhum numero)', () => {
    expect(CHAT_STRUCTURED_OUTPUT.schema.required).toContain('charts');
    const charts = CHAT_STRUCTURED_OUTPUT.schema.properties?.charts;
    const properties = charts?.items?.properties ?? {};
    expect(Object.keys(properties).sort()).toEqual(['kind', 'ref', 'title']);
    // Sem uniao com null: cada uma pesa no teto do modo estrito do pedido.
    expect(properties.kind).toMatchObject({
      type: 'string',
      enum: ['auto', 'bar', 'line'],
    });
    expect(properties.title?.type).toBe('string');
  });

  it('devolve ate 2 pedidos; "auto" e titulo vazio ficam com o servidor', () => {
    const validated = validateStructuredChatAnswer(
      answer({
        charts: [
          { ref, kind: 'line', title: '' },
          { ref: channels, kind: 'auto', title: 'Canais' },
          { ref, kind: 'bar', title: '' },
        ],
      }),
      new Map(),
    );
    expect(validated.claims).toHaveLength(1);
    expect(validated.charts).toEqual([
      { ref, kind: 'line', title: null },
      { ref: channels, kind: null, title: 'Canais' },
    ]);
  });

  it('o formato anterior, com null, continua valido', () => {
    const validated = validateStructuredChatAnswer(
      answer({ charts: [{ ref: channels, kind: null, title: null }] }),
      new Map(),
    );
    expect(validated.charts).toEqual([
      { ref: channels, kind: null, title: null },
    ]);
  });

  it('pedido com numero ou tipo fora do contrato invalida a resposta', () => {
    for (const chart of [
      { ref, kind: 'pie', title: null },
      { ref, kind: 'line', title: null, points: [{ label: 'out', value: 1 }] },
      { ref: '', kind: 'line', title: null },
    ]) {
      const validated = validateStructuredChatAnswer(
        answer({ charts: [chart] }),
        new Map(),
      );
      expect(validated.claims).toHaveLength(0);
      expect(validated.charts).toEqual([]);
    }
  });

  it('resposta gravada antes dos graficos continua valida, sem grafico', () => {
    const validated = validateStructuredChatAnswer(answer({}), new Map());
    expect(validated.claims).toHaveLength(1);
    expect(validated.charts).toEqual([]);
  });

  it('ref de grafico escrita no texto e recusada como qualquer ref', () => {
    const validated = validateStructuredChatAnswer(
      answer({
        claims: [
          {
            kind: 'fact',
            text: `Veja ${ref}.`,
            refs: [],
            figures: [],
            entities: [],
            proposedFigures: [],
          },
        ],
        charts: [],
      }),
      new Map(),
    );
    expect(validated.claims).toHaveLength(0);
  });
});

describe('calculation evidence truth boundary', () => {
  const claim = (kind: 'fact' | 'suggestion') => ({
    kind,
    text: 'O resultado é R$ 3,05.',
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
  });
  const verify = (kind: 'fact' | 'suggestion', simulacao: boolean) =>
    validateStructuredChatAnswer(
      JSON.stringify({ claims: [claim(kind)], uncertaintyReasons: [] }),
      new Map([['calc:1', { ref: 'calc:1', resultado: 305, simulacao }]]),
    );
  it('accepts a calculated fact only when all operands are current evidence', () => {
    expect(verify('fact', false).claims).toHaveLength(1);
    expect(verify('fact', true).claims).toHaveLength(0);
    expect(verify('fact', true).refused).toBe(1);
  });
  it('labels a calculation using hypothetical literals as suggestion', () => {
    const result = verify('suggestion', true);
    expect(result.refused).toBe(0);
    expect(result.answer).toBe('Sugestão: O resultado é R$ 3,05.');
  });
  it('does not admit literal reference syntax as ordinary prose', () => {
    const result = validateStructuredChatAnswer(
      JSON.stringify({
        claims: [
          {
            kind: 'suggestion',
            text: 'Considere calc:1 para decidir.',
            refs: [],
            figures: [],
            entities: [],
            proposedFigures: [],
          },
        ],
        uncertaintyReasons: [],
      }),
      new Map(),
    );
    expect(result.claims).toHaveLength(0);
  });

  describe('variable aliases are calculation syntax, not restaurant identities', () => {
    const sources = new Map<string, unknown>([
      [
        'menu:comparison',
        {
          products: [
            { name: 'Lasanha', marginPct: 65 },
            { name: 'Sopa', marginPct: 45 },
          ],
        },
      ],
    ]);
    const calculation = calculateChat(
      {
        expressao: 'lasanha - sopa',
        operandos: [
          {
            nome: 'lasanha',
            ref: 'menu:comparison',
            path: '/products/0/marginPct',
          },
          {
            nome: 'sopa',
            ref: 'menu:comparison',
            path: '/products/1/marginPct',
          },
        ],
        literais: [],
      },
      sources,
      { next: 0 },
    );
    const evidence = new Map([...sources, ['calc:1', calculation]]);
    const comparison = {
      kind: 'fact',
      text: 'A margem da Lasanha supera a da Sopa em 20 pontos percentuais.',
      refs: ['menu:comparison', 'calc:1'],
      figures: [
        {
          ref: 'calc:1',
          path: '/resultado',
          value: 20,
          display: '20',
          kind: 'number',
          unit: null,
        },
      ],
      entities: [
        {
          ref: 'menu:comparison',
          path: '/products/0/name',
          label: 'Lasanha',
        },
        {
          ref: 'menu:comparison',
          path: '/products/1/name',
          label: 'Sopa',
        },
      ],
      proposedFigures: [],
    };
    const validate = (statement: object) =>
      validateStructuredChatAnswer(
        JSON.stringify({ claims: [statement], uncertaintyReasons: [] }),
        evidence,
      );

    it('accepts the verified result with identities grounded in the menu', () => {
      expect(calculation).toMatchObject({ resultado: 20, simulacao: false });
      expect(validate(comparison).claims).toHaveLength(1);
    });

    it('still requires the actual menu identities even when aliases match them', () => {
      expect(
        validate({ ...comparison, entities: comparison.entities.slice(0, 1) })
          .refused,
      ).toBe(1);
    });

    it('still rejects a figure that disagrees with the calculated result', () => {
      expect(
        validate({
          ...comparison,
          text: comparison.text.replace('20', '21'),
          figures: [{ ...comparison.figures[0], value: 21, display: '21' }],
        }).refused,
      ).toBe(1);
    });

    it.each(['/formula', '/operandos/0/nome', '/literais/0/nome'])(
      'does not let a model-chosen %s ground a restaurant identity',
      (path) => {
        const result = validateStructuredChatAnswer(
          JSON.stringify({
            claims: [
              {
                kind: 'suggestion',
                text: 'Coloque Inventado em destaque no cardápio.',
                refs: ['calc:1'],
                figures: [],
                entities: [{ ref: 'calc:1', path, label: 'Inventado' }],
                proposedFigures: [],
              },
            ],
            uncertaintyReasons: [],
          }),
          new Map([
            [
              'calc:1',
              {
                ref: 'calc:1',
                resultado: 1,
                formula: 'Inventado',
                operandos: [{ nome: 'Inventado', valor: 1 }],
                literais: [{ nome: 'Inventado', valor: 1 }],
                simulacao: true,
              },
            ],
          ]),
        );
        expect(result.claims).toEqual([]);
        expect(result.refused).toBe(1);
      },
    );
  });
});

describe('exact fractions are not integer facts', () => {
  it('cannot quote the numerator of a rational result as the entire result', () => {
    const result = validateStructuredChatAnswer(
      JSON.stringify({
        claims: [
          {
            kind: 'fact',
            text: 'O resultado é 100.',
            refs: ['calc:1'],
            figures: [
              {
                ref: 'calc:1',
                path: '/resultado',
                value: 100,
                display: '100',
                kind: 'number',
                unit: null,
              },
            ],
            entities: [],
            proposedFigures: [],
          },
        ],
        uncertaintyReasons: [],
      }),
      new Map([
        ['calc:1', { ref: 'calc:1', resultado: '100/3', simulacao: false }],
      ]),
    );
    expect(result.claims).toHaveLength(0);
  });
});
