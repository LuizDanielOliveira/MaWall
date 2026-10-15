import { ChatClaimStream } from './chat-claim-stream';
import {
  validateStructuredChatAnswer,
  type StructuredChatClaim,
} from './chat-claims';

const evidence = new Map<string, unknown>([
  ['live:kitchen', { preparing: 20, late: 12 }],
  ['live:floor', { active: 24, total: 80 }],
  ['table:waiting', { label: 'Mesa 01', waitingMinutes: 16 }],
  ['table:closing', { label: 'Mesa 06', pendingCents: 9867 }],
]);

const prose = (text: string): StructuredChatClaim => ({
  kind: 'fact',
  text,
  refs: [],
  figures: [],
  entities: [],
  proposedFigures: [],
});

const kitchen: StructuredChatClaim = {
  ...prose(
    '## Atenção à cozinha\n\nHá **12 itens atrasados** e 20 em preparo.\n\n' +
      'Vale conferir os atrasos antes de redistribuir a equipe.',
  ),
  kind: 'suggestion',
  refs: ['live:kitchen'],
  figures: [
    {
      ref: 'live:kitchen',
      path: '/late',
      value: 12,
      display: '12',
      kind: 'count',
      unit: null,
    },
    {
      ref: 'live:kitchen',
      path: '/preparing',
      value: 20,
      display: '20',
      kind: 'count',
      unit: null,
    },
  ],
};

const attendance: StructuredChatClaim = {
  ...prose(
    '## Atendimento\n\n' +
      '- **Mesa 01:** aguarda pedido há 16 minutos.\n' +
      '- **Mesa 06:** tem R$ 98,67 em aberto.',
  ),
  refs: ['table:waiting', 'table:closing'],
  figures: [
    {
      ref: 'table:waiting',
      path: '/label',
      value: 1,
      display: '01',
      kind: 'number',
      unit: null,
    },
    {
      ref: 'table:waiting',
      path: '/waitingMinutes',
      value: 16,
      display: '16',
      kind: 'duration',
      unit: 'minutos',
    },
    {
      ref: 'table:closing',
      path: '/label',
      value: 6,
      display: '06',
      kind: 'number',
      unit: null,
    },
    {
      ref: 'table:closing',
      path: '/pendingCents',
      value: 9867,
      display: 'R$ 98,67',
      kind: 'currency_minor',
      unit: 'BRL',
    },
  ],
  entities: [
    { ref: 'table:waiting', path: '/label', label: 'Mesa 01' },
    { ref: 'table:closing', path: '/label', label: 'Mesa 06' },
  ],
};

const payload = (claims: readonly StructuredChatClaim[]) =>
  JSON.stringify({ claims, uncertaintyReasons: [], followUps: [], charts: [] });

describe('organized ALI answers through the production evidence contract', () => {
  it('keeps a simple greeting as prose without invented headings or sources', () => {
    const greeting = prose('Tudo bem por aqui! Como posso ajudar?');
    const result = validateStructuredChatAnswer(payload([greeting]), evidence);
    expect(result.claims).toEqual([greeting]);
    expect(result.answer).toBe(greeting.text);
    expect(result.refused).toBe(0);
  });

  it('preserves paragraphs, bullets, emphasis and both source bindings in a detailed answer', () => {
    const result = validateStructuredChatAnswer(
      payload([attendance, kitchen]),
      evidence,
    );
    expect(result.refused).toBe(0);
    expect(result.claims).toEqual([attendance, kitchen]);
    expect(result.answer).toContain(
      `${attendance.text} (table:waiting) (table:closing)`,
    );
    expect(result.answer).toContain(`Sugestão: ${kitchen.text}`);
  });

  it('streams a whole organized claim only after validation, preserving final content', () => {
    const emitted: StructuredChatClaim[] = [];
    const parser = new ChatClaimStream({
      evidence,
      restoreRefs: (raw) => raw,
      guard: () => true,
      emit: (claim) => emitted.push(claim),
    });
    const raw = payload([attendance, kitchen]);
    for (let offset = 0; offset < raw.length; offset += 17) {
      parser.push(raw.slice(offset, offset + 17));
    }
    expect(emitted).toEqual(validateStructuredChatAnswer(raw, evidence).claims);
    expect(emitted).toHaveLength(2);
  });

  it('preserves factual cells and bindings when a comparison uses a Markdown table', () => {
    const comparison = {
      ...attendance,
      text:
        '## Atendimento\n\n' +
        '| Mesa | Situação |\n| --- | --- |\n' +
        '| Mesa 01 | Aguarda há 16 minutos |\n' +
        '| Mesa 06 | R$ 98,67 em aberto |',
    };
    const result = validateStructuredChatAnswer(
      payload([comparison]),
      evidence,
    );
    expect(result.refused).toBe(0);
    expect(result.claims).toEqual([comparison]);
  });

  it('accepts ordered steps without fabricating figures for their sequence', () => {
    const steps = {
      ...attendance,
      kind: 'suggestion' as const,
      text:
        '## O que eu faria agora\n\n' +
        '1. Atender a Mesa 01, que aguarda há 16 minutos.\n' +
        '2. Conferir com a Mesa 06 o fechamento de R$ 98,67.',
    };
    const result = validateStructuredChatAnswer(payload([steps]), evidence);
    expect(result.refused).toBe(0);
    expect(result.claims).toEqual([steps]);
    expect(result.claims[0].figures).toEqual(attendance.figures);
  });

  it('does not treat list markers as a source for numbers in the contents', () => {
    const steps = prose('1. Confira 1 item.\n2. Confira o atendimento.');
    const result = validateStructuredChatAnswer(payload([steps]), evidence);
    expect(result.claims).toEqual([]);
    expect(result.refused).toBe(1);
  });

  it.each([
    '1 item está atrasado.',
    '1. Item atrasado.',
    '2. Primeiro passo.\n3. Próximo passo.',
    '1. Primeiro passo.\n3. Próximo passo.',
    '    1. Código.\n    2. Código.',
    '```text\n1. Código.\n2. Código.\n```',
    '1. O caixa recebeu R$ 123,00.\n2. Confira o atendimento.',
    '1. Confira o atendimento.\n2. A margem é 34%.',
  ])('still rejects unsupported content: %s', (text) => {
    const result = validateStructuredChatAnswer(
      payload([prose(text)]),
      evidence,
    );
    expect(result.claims).toEqual([]);
    expect(result.refused).toBe(1);
  });

  it('keeps source text literal when a factual identifier resembles a list marker', () => {
    const source = new Map<string, unknown>([
      [
        'source:numbered',
        { description: '1. Opção inicial\n2. Opção seguinte' },
      ],
    ]);
    const claim: StructuredChatClaim = {
      ...prose('A opção indicada tem identificador 2.'),
      refs: ['source:numbered'],
      figures: [
        {
          ref: 'source:numbered',
          path: '/description',
          value: 2,
          display: '2',
          kind: 'number',
          unit: null,
        },
      ],
    };
    expect(
      validateStructuredChatAnswer(payload([claim]), source).claims,
    ).toEqual([claim]);
  });

  it.each([
    { text: attendance.text.replace('98,67', '198,67') },
    { refs: ['table:waiting'] },
    { entities: attendance.entities.slice(0, 1) },
    { figures: attendance.figures.filter((figure) => figure.display !== '01') },
  ])('formatting never relaxes factual grounding: %j', (changes) => {
    const result = validateStructuredChatAnswer(
      payload([{ ...attendance, ...changes }]),
      evidence,
    );
    expect(result.claims).toEqual([]);
    expect(result.refused).toBe(1);
  });
});
