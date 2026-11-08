import { OrdersService } from './orders.service';

/*
 * 07/11/2026: a mesa (PDV) so aplicava a regra do sabor mais caro quando o
 * produto era `HALF_AND_HALF` com papeis de montador. Um grupo
 * `MAX_OF_SELECTED` em qualquer outro produto somava os sabores. A regra e do
 * GRUPO, nos tres caminhos (`resolveModifiers`).
 */
type Validate = (
  groups: unknown[],
  requested: Array<{ modifierId: string; quantity?: number }>,
  builderKind?: string,
) => Array<{ modifier: { id: string; priceCents: number }; quantity: number }>;

const validate = (
  OrdersService.prototype as unknown as {
    validateModifierSelections: Validate;
  }
).validateModifierSelections.bind({});

const sabores = (pricingMode: string, builderRole = 'STANDARD') => ({
  modifierGroup: {
    id: 'g-sabores',
    name: 'Sabores',
    isActive: true,
    isRequired: true,
    minSelected: 1,
    maxSelected: 2,
    builderRole,
    pricingMode,
    modifiers: [
      { id: 'alho', name: 'Alho e oleo', priceCents: 4900, isActive: true },
      { id: 'cala', name: 'Calabresa 2', priceCents: 5900, isActive: true },
    ],
  },
});

const total = (rows: ReturnType<Validate>) =>
  rows.reduce((sum, row) => sum + row.modifier.priceCents * row.quantity, 0);

describe('PDV: grupo MAX_OF_SELECTED cobra so o sabor mais caro', () => {
  const pick = [{ modifierId: 'alho' }, { modifierId: 'cala' }];

  it('fora do montador explicito (produto NONE)', () => {
    expect(total(validate([sabores('MAX_OF_SELECTED')], pick, 'NONE'))).toBe(
      5900,
    );
  });

  it('no montador explicito HALF_AND_HALF, como antes', () => {
    expect(
      total(
        validate([sabores('MAX_OF_SELECTED', 'HALVES')], pick, 'HALF_AND_HALF'),
      ),
    ).toBe(5900);
  });

  it('grupo ADDITIVE continua somando', () => {
    expect(total(validate([sabores('ADDITIVE')], pick, 'NONE'))).toBe(10800);
  });
});
