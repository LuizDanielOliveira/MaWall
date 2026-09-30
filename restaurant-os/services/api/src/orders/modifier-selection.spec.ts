import { describeRule, resolveModifiers } from './modifier-selection';

/**
 * Estas regras decidem se um produto pode ser vendido pelo link.
 *
 * Antes delas o sistema recusava em bloco todo produto com complemento
 * obrigatorio, e o cardapio publico simplesmente escondia esses produtos. Cada
 * teste abaixo fixa uma porta que precisa continuar aberta — e uma que precisa
 * continuar fechada.
 */

const PONTO = {
  id: 'g-ponto',
  name: 'Ponto da carne',
  minSelected: 1,
  maxSelected: 1,
  isRequired: true,
  isActive: true,
};

const ADICIONAIS = {
  id: 'g-add',
  name: 'Adicionais',
  minSelected: 0,
  maxSelected: 3,
  isRequired: false,
  isActive: true,
};

const OPTIONS = [
  {
    id: 'o-mal',
    modifierGroupId: 'g-ponto',
    name: 'Mal passado',
    priceCents: 0,
    isActive: true,
  },
  {
    id: 'o-bem',
    modifierGroupId: 'g-ponto',
    name: 'Bem passado',
    priceCents: 0,
    isActive: true,
  },
  {
    id: 'o-bacon',
    modifierGroupId: 'g-add',
    name: 'Bacon',
    priceCents: 400,
    isActive: true,
  },
  {
    id: 'o-cheddar',
    modifierGroupId: 'g-add',
    name: 'Cheddar',
    priceCents: 300,
    isActive: false,
  },
];

function resolve(selections: Array<{ modifierId: string; quantity: number }>) {
  return resolveModifiers({
    productName: 'Burger',
    groups: [PONTO, ADICIONAIS],
    options: OPTIONS,
    selections,
  });
}

describe('resolveModifiers', () => {
  it('aceita a escolha completa e soma o preco das opcoes', () => {
    const result = resolve([
      { modifierId: 'o-mal', quantity: 1 },
      { modifierId: 'o-bacon', quantity: 2 },
    ]);

    expect(result).toEqual({
      ok: true,
      extraCents: 800,
      modifiers: [
        expect.objectContaining({ name: 'Mal passado', priceCents: 0 }),
        expect.objectContaining({
          name: 'Bacon',
          priceCents: 400,
          quantity: 2,
        }),
      ],
    });
  });

  it('recusa quando o grupo obrigatorio ficou vazio', () => {
    const result = resolve([{ modifierId: 'o-bacon', quantity: 1 }]);
    expect(result).toEqual({
      ok: false,
      error: 'Ponto da carne: escolha 1 opção.',
    });
  });

  it('recusa quando passa do maximo do grupo', () => {
    const result = resolve([
      { modifierId: 'o-mal', quantity: 1 },
      { modifierId: 'o-bacon', quantity: 4 },
    ]);
    expect(result).toEqual({
      ok: false,
      error: 'Adicionais: escolha no máximo 3.',
    });
  });

  it('recusa opcao desativada no cadastro', () => {
    const result = resolve([
      { modifierId: 'o-mal', quantity: 1 },
      { modifierId: 'o-cheddar', quantity: 1 },
    ]);
    expect(result).toEqual({
      ok: false,
      error: 'Cheddar não está disponível agora.',
    });
  });

  it('recusa opcao que nao pertence a este produto sem revelar o cardapio alheio', () => {
    const result = resolve([
      { modifierId: 'o-mal', quantity: 1 },
      { modifierId: 'o-de-outra-loja', quantity: 1 },
    ]);
    // A MESMA frase de "nao existe": quem monta requisicao a mao nao descobre
    // se o id existe em outro restaurante.
    expect(result).toEqual({
      ok: false,
      error: 'Complemento indisponível. Revise o item.',
    });
  });

  it('recusa quantidade absurda por opcao', () => {
    const result = resolve([
      { modifierId: 'o-mal', quantity: 1 },
      { modifierId: 'o-bacon', quantity: 99 },
    ]);
    expect(result).toEqual({
      ok: false,
      error: 'Máximo de 10 unidades por complemento.',
    });
  });

  it('soma dois toques na mesma opcao antes de comparar com o maximo', () => {
    // Duas linhas para o mesmo id sao um duplo-toque, nao duas escolhas: somar
    // e o que impede burlar o teto mandando 3 linhas de 1.
    const result = resolve([
      { modifierId: 'o-mal', quantity: 1 },
      { modifierId: 'o-bacon', quantity: 2 },
      { modifierId: 'o-bacon', quantity: 2 },
    ]);
    expect(result).toEqual({
      ok: false,
      error: 'Adicionais: escolha no máximo 3.',
    });
  });

  it('grupo inativo nao exige nada e nao aceita nada', () => {
    const result = resolveModifiers({
      productName: 'Burger',
      groups: [{ ...PONTO, isActive: false }],
      options: OPTIONS,
      selections: [],
    });
    expect(result).toEqual({ ok: true, modifiers: [], extraCents: 0 });
  });

  it('trata isRequired sem minSelected como minimo 1', () => {
    // O cadastro permite marcar "obrigatorio" e deixar minSelected em 0. Ler so
    // um dos dois campos deixava passar produto que o admin achava obrigatorio.
    const result = resolveModifiers({
      productName: 'Burger',
      groups: [{ ...PONTO, minSelected: 0 }],
      options: OPTIONS,
      selections: [],
    });
    expect(result).toEqual({
      ok: false,
      error: 'Ponto da carne: escolha 1 opção.',
    });
  });
});

describe('describeRule', () => {
  it('traduz min/max para a frase que o cliente le', () => {
    expect(
      describeRule({ minSelected: 1, maxSelected: 1, isRequired: true }),
    ).toBe('Escolha 1');
    expect(
      describeRule({ minSelected: 0, maxSelected: 3, isRequired: false }),
    ).toBe('Escolha até 3');
    expect(
      describeRule({ minSelected: 1, maxSelected: 2, isRequired: true }),
    ).toBe('Escolha de 1 a 2');
    expect(
      describeRule({ minSelected: 0, maxSelected: 0, isRequired: false }),
    ).toBe('Opcional');
    expect(
      describeRule({ minSelected: 2, maxSelected: 2, isRequired: true }),
    ).toBe('Escolha 2');
  });
});

/**
 * MAX_OF_SELECTED (Loja App v5, D6): a pizza meia a meia cobra so o sabor mais
 * caro, uma vez — e o retrato dos complementos continua somando exatamente o
 * `extraCents`, que e a invariante que o aceite confere (`basePriceOf`).
 */
describe('resolveModifiers em MAX_OF_SELECTED', () => {
  const SABORES = {
    id: 'g-sabor',
    name: 'Sabores',
    minSelected: 2,
    maxSelected: 2,
    isRequired: true,
    isActive: true,
    pricingMode: 'MAX_OF_SELECTED',
  };
  const SABOR_OPTIONS = [
    {
      id: 'o-marg',
      modifierGroupId: 'g-sabor',
      name: 'Marguerita',
      priceCents: 3_000,
      isActive: true,
    },
    {
      id: 'o-cala',
      modifierGroupId: 'g-sabor',
      name: 'Calabresa',
      priceCents: 3_500,
      isActive: true,
    },
    {
      id: 'o-camarao',
      modifierGroupId: 'g-sabor',
      name: 'Camarao',
      priceCents: 6_000,
      isActive: true,
    },
  ];
  const resolveMeia = (
    selections: Array<{ modifierId: string; quantity: number }>,
  ) =>
    resolveModifiers({
      productName: 'Pizza',
      groups: [SABORES],
      options: SABOR_OPTIONS,
      selections,
    });

  it('cobra o mais caro dos escolhidos, e zera os demais no retrato', () => {
    const result = resolveMeia([
      { modifierId: 'o-marg', quantity: 1 },
      { modifierId: 'o-camarao', quantity: 1 },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.extraCents).toBe(6_000);
    expect(result.modifiers.map((m) => [m.name, m.priceCents])).toEqual([
      ['Marguerita', 0],
      ['Camarao', 6_000],
    ]);
    // A invariante do aceite: soma(price × qty) === extraCents.
    expect(
      result.modifiers.reduce((t, m) => t + m.priceCents * m.quantity, 0),
    ).toBe(6_000);
  });

  it('o mesmo sabor duas vezes e uma pizza inteira: cobra o sabor uma vez', () => {
    const result = resolveMeia([
      { modifierId: 'o-cala', quantity: 1 },
      { modifierId: 'o-cala', quantity: 1 },
    ]);
    expect(result).toMatchObject({ ok: true, extraCents: 3_500 });
  });

  it('quantidade > 1 nao tem leitura no grupo de sabores', () => {
    expect(resolveMeia([{ modifierId: 'o-cala', quantity: 2 }])).toEqual({
      ok: false,
      error: 'Sabores: cada opção conta uma vez neste grupo.',
    });
  });

  it('o grupo ADDITIVE continua somando — linha antiga sem pricingMode inclusive', () => {
    const result = resolveModifiers({
      productName: 'Pizza',
      groups: [{ ...SABORES, pricingMode: undefined }],
      options: SABOR_OPTIONS,
      selections: [
        { modifierId: 'o-marg', quantity: 1 },
        { modifierId: 'o-camarao', quantity: 1 },
      ],
    });
    expect(result).toMatchObject({ ok: true, extraCents: 9_000 });
  });
});
