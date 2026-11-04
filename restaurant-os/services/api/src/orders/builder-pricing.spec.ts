import { validateSync } from 'class-validator';
import { builderConfiguration, builderGroupProblem } from './builder-pricing';
import {
  resolveModifiers,
  type ModifierGroupRow,
  type ModifierOptionRow,
} from './modifier-selection';
import {
  PublicMenuService,
  priceFromCentsOf,
  type PublicModifierGroup,
} from '../public-store/public-menu.service';
import { UpdateModifierDto } from '../modifier-groups/dto/update-modifier.dto';
import { UpdateModifierGroupDto } from '../modifier-groups/dto/update-modifier-group.dto';
import { OrdersService } from './orders.service';

const size: ModifierGroupRow = {
  id: 'size',
  name: 'Tamanho',
  builderRole: 'SIZE',
  pricingMode: 'ADDITIVE',
  minSelected: 1,
  maxSelected: 1,
  isRequired: true,
  isActive: true,
};
const halves: ModifierGroupRow = {
  id: 'halves',
  name: 'Metades',
  builderRole: 'HALVES',
  pricingMode: 'MAX_OF_SELECTED',
  minSelected: 1,
  maxSelected: 2,
  isRequired: true,
  isActive: true,
};
const sides: ModifierGroupRow = {
  id: 'sides',
  name: 'Acompanhamento',
  builderRole: 'STANDARD',
  pricingMode: 'ADDITIVE',
  minSelected: 0,
  maxSelected: 3,
  isRequired: false,
  isActive: true,
};
const groups = [halves, sides, size]; // deliberately not UI order
const options: ModifierOptionRow[] = [
  {
    id: 'p',
    modifierGroupId: 'size',
    name: 'P',
    priceCents: 0,
    priceMultiplierBps: 10000,
    isActive: true,
  },
  {
    id: 'g',
    modifierGroupId: 'size',
    name: 'G',
    priceCents: 5000,
    priceMultiplierBps: 16000,
    isActive: true,
  },
  {
    id: 'fish',
    modifierGroupId: 'halves',
    name: 'Peixe',
    priceCents: 0,
    isActive: true,
  },
  {
    id: 'shrimp',
    modifierGroupId: 'halves',
    name: 'Camarão',
    priceCents: 1800,
    isActive: true,
  },
  {
    id: 'fries',
    modifierGroupId: 'sides',
    name: 'Fritas',
    priceCents: 600,
    isActive: true,
  },
];
const choices = (...ids: string[]) =>
  ids.map((modifierId) => ({ modifierId, quantity: 1 }));
const resolve = (ids: string[], override = {}) =>
  resolveModifiers({
    productName: 'Travessa',
    builderKind: 'HALF_AND_HALF',
    groups,
    options,
    selections: choices(...ids),
    ...override,
  });
const publicGroups = (source = options): PublicModifierGroup[] =>
  groups.map((group) => ({
    ...group,
    description: null,
    required: group.isRequired,
    rule: '',
    pricingMode: group.pricingMode as 'ADDITIVE' | 'MAX_OF_SELECTED',
    options: source
      .filter((option) => option.modifierGroupId === group.id)
      .map((option) => ({
        ...option,
        available: option.isActive,
        imageUrl: null,
      })),
  }));

describe('explicit builder pricing', () => {
  it('projects the pricing metadata and makes a paused explicit halves group unsellable', async () => {
    const scopedGroups = jest
      .fn()
      .mockImplementation(() => Promise.resolve(groups));
    const scopedOptions = jest.fn().mockResolvedValue(options);
    const prisma = {
      category: { findMany: jest.fn().mockResolvedValue([]) },
      product: {
        // A segunda consulta de produto pergunta quem esta em praca inativa.
        findMany: jest.fn((args: { where: Record<string, unknown> }) =>
          Promise.resolve(
            args.where.kitchenStation
              ? []
              : [
                  {
                    id: 'tray',
                    name: 'Travessa',
                    priceCents: 6990,
                    builderKind: 'HALF_AND_HALF',
                    isAvailable: true,
                  },
                ],
          ),
        ),
      },
      kitchenStation: {
        findMany: jest
          .fn()
          .mockResolvedValue([
            { id: 's1', name: 'Cozinha', type: 'KITCHEN', sortOrder: 0 },
          ]),
      },
      productModifierGroup: {
        findMany: jest.fn().mockResolvedValue(
          groups.map((group) => ({
            productId: 'tray',
            modifierGroupId: group.id,
          })),
        ),
      },
      modifierGroup: { findMany: scopedGroups },
      modifier: { findMany: scopedOptions },
      branchSettings: { findFirst: jest.fn().mockResolvedValue(null) },
      orderItem: { groupBy: jest.fn().mockResolvedValue([]) },
    };
    const service = new PublicMenuService(prisma as never);
    const store = { tenantId: 'tenant', branchId: 'branch' } as never;
    const item = (await service.build(store)).categories[0].items[0];
    expect(item.available).toBe(true);
    expect(
      item.modifierGroups
        .find((group) => group.builderRole === 'SIZE')
        ?.options.find((option) => option.id === 'g')?.priceMultiplierBps,
    ).toBe(16000);
    expect(scopedGroups).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenantId: 'tenant', branchId: 'branch' },
      }),
    );
    expect(scopedOptions).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenantId: 'tenant',
          branchId: 'branch',
        }) as unknown,
      }),
    );
    scopedGroups.mockResolvedValueOnce(
      groups.map((group) => ({ ...group, isActive: group.id !== 'halves' })),
    );
    expect((await service.build(store)).categories[0].items[0].available).toBe(
      false,
    );
  });
  it('matches the design G plus shrimp and preserves the snapshot sum', () => {
    const result = resolve(['g', 'fish', 'shrimp']);
    expect(result.ok).toBe(true);
    if (!result.ok) throw Error(result.error);
    expect(6990 + result.extraCents).toBe(14870);
    expect(
      result.modifiers.reduce(
        (sum, option) => sum + option.priceCents * option.quantity,
        0,
      ),
    ).toBe(result.extraCents);
    expect(
      result.modifiers.find((option) => option.modifierId === 'shrimp')
        ?.priceCents,
    ).toBe(2880);
  });
  it('does not multiply sides or the base and allows a single whole flavor', () => {
    expect(resolve(['g', 'shrimp', 'fries'])).toMatchObject({
      ok: true,
      extraCents: 8480,
    });
    expect(resolve(['p', 'shrimp'])).toMatchObject({
      ok: true,
      extraCents: 1800,
    });
  });
  it('preserves legacy and normal product pricing', () => {
    expect(
      resolve(['g', 'fish', 'shrimp'], {
        groups: groups.map((group) => ({ ...group, builderRole: 'STANDARD' })),
      }),
    ).toMatchObject({ ok: true, extraCents: 6800 });
    expect(
      resolve(['g', 'fish', 'shrimp'], { builderKind: 'NONE' }),
    ).toMatchObject({ ok: true, extraCents: 6800 });
  });
  it('rounds half a cent up using integer arithmetic', () => {
    expect(
      resolve(['g', 'shrimp'], {
        options: options.map((option) =>
          option.id === 'g'
            ? { ...option, priceCents: 0, priceMultiplierBps: 15000 }
            : option.id === 'shrimp'
              ? { ...option, priceCents: 1 }
              : option,
        ),
      }),
    ).toMatchObject({ ok: true, extraCents: 2 });
  });
  it.each([2499, 100001, 10000.5, NaN])(
    'rejects invalid multipliers %s',
    (multiplier) => {
      expect(
        resolve(['g', 'shrimp'], {
          options: options.map((option) =>
            option.id === 'g'
              ? { ...option, priceMultiplierBps: multiplier }
              : option,
          ),
        }).ok,
      ).toBe(false);
    },
  );
  it('rejects duplicate halves, invalid quantities, unavailable and foreign options', () => {
    expect(resolve(['g', 'shrimp', 'shrimp']).ok).toBe(false);
    expect(resolve(['g', 'foreign']).ok).toBe(false);
    expect(
      resolve(['g', 'shrimp'], {
        selections: [{ modifierId: 'g', quantity: 1.5 }, ...choices('shrimp')],
      }).ok,
    ).toBe(false);
    expect(
      resolve(['g', 'shrimp'], {
        options: options.map((option) =>
          option.id === 'shrimp' ? { ...option, isActive: false } : option,
        ),
      }).ok,
    ).toBe(false);
  });
  it('rejects a price above the public monetary ceiling', () => {
    expect(
      resolve(['g', 'shrimp'], {
        options: options.map((option) =>
          option.id === 'shrimp' ? { ...option, priceCents: 10000000 } : option,
        ),
      }).ok,
    ).toBe(false);
  });
  it('validates group shapes and explicit composition independently of ordering', () => {
    expect(builderConfiguration('HALF_AND_HALF', groups).kind).toBe('explicit');
    expect(builderGroupProblem({ ...halves, maxSelected: 3 })).not.toBeNull();
    expect(builderGroupProblem({ ...size, isRequired: false })).not.toBeNull();
    expect(builderConfiguration('HALF_AND_HALF', [size]).kind).toBe('invalid');
    expect(
      builderConfiguration('HALF_AND_HALF', [{ ...halves, isActive: false }])
        .kind,
    ).toBe('invalid');
    expect(
      builderConfiguration('HALF_AND_HALF', [
        halves,
        { ...halves, id: 'other' },
      ]).kind,
    ).toBe('invalid');
    expect(
      builderConfiguration('HALF_AND_HALF', [
        halves,
        size,
        { ...size, id: 'other' },
      ]).kind,
    ).toBe('invalid');
  });
  it('calculates the floor from available combinations, not separate minima', () => {
    const source = options
      .filter((option) => option.id !== 'fish')
      .map((option) =>
        option.id === 'p' ? { ...option, priceMultiplierBps: 100000 } : option,
      );
    expect(priceFromCentsOf(6990, publicGroups(source), 'HALF_AND_HALF')).toBe(
      14870,
    );
    expect(priceFromCentsOf(6990, publicGroups(source))).toBe(8790);
    expect(
      priceFromCentsOf(
        6990,
        publicGroups(
          source.map((option) =>
            option.modifierGroupId === 'size'
              ? { ...option, isActive: false }
              : option,
          ),
        ),
        'HALF_AND_HALF',
      ),
    ).toBeNaN();
  });
  it('rejects null, fractions and out-of-range configuration at DTO boundary', () => {
    for (const value of [null, 1000, 10000.5, 100001])
      expect(
        validateSync(
          Object.assign(new UpdateModifierDto(), { priceMultiplierBps: value }),
        ).length,
      ).toBeGreaterThan(0);
    for (const value of [null, 'UNKNOWN'])
      expect(
        validateSync(
          Object.assign(new UpdateModifierGroupDto(), { builderRole: value }),
        ).length,
      ).toBeGreaterThan(0);
    expect(
      validateSync(
        Object.assign(new UpdateModifierDto(), { priceMultiplierBps: 16000 }),
      ),
    ).toEqual([]);
  });
  it('uses the same calculated prices when the staff launches the product on a table', () => {
    const service = Object.create(OrdersService.prototype) as {
      validateModifierSelections: (
        groups: unknown,
        choices: unknown,
        kind: string,
      ) => Array<{ quantity: number; modifier: { priceCents: number } }>;
    };
    const result = service.validateModifierSelections(
      groups.map((group) => ({
        modifierGroup: {
          ...group,
          modifiers: options.filter(
            (option) => option.modifierGroupId === group.id,
          ),
        },
      })),
      choices('g', 'shrimp', 'fish', 'fries'),
      'HALF_AND_HALF',
    );
    expect(
      6990 +
        result.reduce(
          (sum, selection) =>
            sum + selection.modifier.priceCents * selection.quantity,
          0,
        ),
    ).toBe(15470);
  });
});
