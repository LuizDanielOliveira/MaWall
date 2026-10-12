import {
  CLARIFICATION_TOOL,
  parseChatClarification,
} from './chat-clarification';

const card = () => ({
  title: 'Vamos preparar o prato',
  description: 'Complete os dados que faltam de uma vez.',
  submitLabel: 'Preparar ação',
  fields: [
    {
      id: 'station',
      label: 'Praça de preparo',
      type: 'choice',
      required: true,
      options: [
        {
          value: 'KITCHEN',
          label: 'Cozinha',
          description: 'Pratos preparados na cozinha',
        },
        { value: 'BAR', label: 'Bar', description: 'Preparo no bar' },
      ],
      allowOther: false,
    },
    {
      id: 'stock',
      label: 'Saldo atual',
      type: 'number',
      required: true,
      unit: 'kg',
      value: '',
      placeholder: 'Informe o estoque real',
    },
  ],
});

describe('interactive clarification card contract', () => {
  it('groups pending choices and numeric fields with an explicit other answer', () => {
    const parsed = parseChatClarification(card());
    expect(parsed?.fields).toHaveLength(2);
    expect(parsed?.fields[0]).toMatchObject({
      type: 'choice',
      allowOther: true,
    });
    expect(parsed?.fields[1]).toMatchObject({ value: '', unit: 'kg' });
    expect(parsed?.submitLabel).toBe('Preparar ação');
    expect(CLARIFICATION_TOOL.strict).toBe(false);
  });
  it('fails closed for duplicate identifiers, unsupported fields and invalid options', () => {
    const duplicate = card();
    duplicate.fields[1].id = 'station';
    expect(parseChatClarification(duplicate)).toBeNull();
    expect(
      parseChatClarification({
        ...card(),
        fields: [{ ...card().fields[0], type: 'script' }],
      }),
    ).toBeNull();
    expect(
      parseChatClarification({
        ...card(),
        fields: [
          { ...card().fields[0], options: [{ value: 'a', label: 'A' }] },
        ],
      }),
    ).toBeNull();
    expect(
      parseChatClarification({
        ...card(),
        fields: [
          {
            ...card().fields[0],
            options: [
              { value: 'a', label: 'A' },
              { value: 'a', label: 'Duplicada' },
            ],
          },
        ],
      }),
    ).toBeNull();
    expect(parseChatClarification({ ...card(), fields: [] })).toBeNull();
    expect(
      parseChatClarification({
        ...card(),
        fields: Array(13).fill(card().fields[0]),
      }),
    ).toBeNull();
  });
  it('redacts personal data from every editable label, hint and option', () => {
    const data = card();
    data.description = 'Contato cliente@example.com';
    data.fields[0].label = 'cliente@example.com';
    data.fields[0].options![0].description = 'cliente@example.com';
    const parsed = parseChatClarification(data);
    expect(parsed).not.toBeNull();
    expect(JSON.stringify(parsed)).not.toContain('cliente@example.com');
  });
});
