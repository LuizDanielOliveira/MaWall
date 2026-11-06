import { flavorHeading, ticketItemLayout } from './ticket-item-layout';

/**
 * A PIZZA MEIO A MEIO E UMA PIZZA SO — a regra pura (06/11/2026).
 * A primeira meio a meio da Caserita saiu como dois "+ Sabores doces" e a
 * cozinha leu duas pizzas.
 */
describe('ticketItemLayout', () => {
  const sabor = (name: string, quantity = 1) => ({
    groupNameSnapshot: 'Sabores doces (grande)',
    nameSnapshot: name,
    quantity,
    builderRole: 'HALVES',
    pricingMode: 'MAX_OF_SELECTED',
  });
  const borda = {
    groupNameSnapshot: 'Massa e borda',
    nameSnapshot: 'Borda de catupiry',
    quantity: 1,
    builderRole: 'STANDARD',
    pricingMode: 'ADDITIVE',
  };
  const pizza = {
    name: 'Pizza Doce Grande (8 pedaços) - 1 ou 2 sabores',
    builderKind: 'HALF_AND_HALF',
  };

  it('dois sabores viram metades, fora dos complementos, e o nome perde a regra de venda', () => {
    expect(
      ticketItemLayout(pizza, [sabor('Abacaxi'), sabor('Banoffee'), borda]),
    ).toEqual({
      name: 'Pizza Doce Grande (8 pedaços)',
      modifiers: [{ group: 'Massa e borda', name: 'Borda de catupiry' }],
      flavors: [
        { portion: '1/2', name: 'Abacaxi' },
        { portion: '1/2', name: 'Banoffee' },
      ],
    });
  });

  it('um sabor, ou o mesmo sabor nas duas metades, e pizza INTEIRA', () => {
    expect(ticketItemLayout(pizza, [sabor('Calabresa')]).flavors).toEqual([
      { portion: 'INTEIRA', name: 'Calabresa' },
    ]);
    expect(ticketItemLayout(pizza, [sabor('Calabresa', 2)]).flavors).toEqual([
      { portion: 'INTEIRA', name: 'Calabresa' },
    ]);
  });

  it('composicao antiga, sem papel no grupo: os sabores sao o grupo que cobra a mais cara', () => {
    const antigo = (name: string) => ({
      groupNameSnapshot: 'Sabores',
      nameSnapshot: name,
      quantity: 1,
      builderRole: 'STANDARD',
      pricingMode: 'MAX_OF_SELECTED',
    });
    const layout = ticketItemLayout(pizza, [
      antigo('Mussarela'),
      antigo('Portuguesa'),
      { ...borda, builderRole: null },
    ]);
    expect(layout.flavors).toEqual([
      { portion: '1/2', name: 'Mussarela' },
      { portion: '1/2', name: 'Portuguesa' },
    ]);
    expect(layout.modifiers).toEqual([
      { group: 'Massa e borda', name: 'Borda de catupiry' },
    ]);
  });

  it('produto comum nao muda nada: complementos como sempre, nome inteiro', () => {
    expect(
      ticketItemLayout(
        { name: 'X-Salada - 1 ou 2 sabores', builderKind: 'NONE' },
        [{ ...borda, quantity: 2 }],
      ),
    ).toEqual({
      name: 'X-Salada - 1 ou 2 sabores',
      modifiers: [{ group: 'Massa e borda', name: '2x Borda de catupiry' }],
    });
  });

  it('o titulo diz que e UMA pizza (ou cada pizza, quando sao varias)', () => {
    const duas = [
      { portion: '1/2', name: 'A' },
      { portion: '1/2', name: 'B' },
    ];
    expect(flavorHeading(duas, 1)).toBe('MEIO A MEIO (1 pizza, 2 sabores)');
    expect(flavorHeading(duas, 2)).toBe(
      'MEIO A MEIO (cada pizza com 2 sabores)',
    );
    expect(flavorHeading([{ portion: 'INTEIRA', name: 'A' }], 1)).toBe(
      'INTEIRA',
    );
  });
});
