import {
  COMMAND_FINGERPRINT_VERSION,
  canonicalizeCommand,
  createCommandFingerprint,
} from './canonical-command-fingerprint';

const base = {
  tenantId: 'tenant-1',
  branchId: 'branch-1',
  scope: 'order.create',
  actorId: 'user-1',
};

describe('canonical command fingerprint', () => {
  it('is stable across irrelevant object-property order', () => {
    const left = createCommandFingerprint({
      ...base,
      payload: {
        note: 'sem cebola',
        customer: { phone: '11999999999', name: 'Ada' },
        items: [{ productId: 'burger', quantity: 1 }],
      },
    });
    const right = createCommandFingerprint({
      ...base,
      payload: {
        items: [{ quantity: 1, productId: 'burger' }],
        customer: { name: 'Ada', phone: '11999999999' },
        note: 'sem cebola',
      },
    });

    expect(left).toEqual(right);
    expect(left.version).toBe(COMMAND_FINGERPRINT_VERSION);
    expect(left.digest).toMatch(/^[a-f0-9]{64}$/);
  });

  it('keeps ordered arrays ordered unless the command declares set semantics', () => {
    const orderedA = canonicalizeCommand({ modifierIds: ['cheese', 'bacon'] });
    const orderedB = canonicalizeCommand({ modifierIds: ['bacon', 'cheese'] });
    expect(orderedA).not.toBe(orderedB);

    const policy = { unorderedArrayPaths: ['/modifierIds'] } as const;
    expect(
      canonicalizeCommand({ modifierIds: ['cheese', 'bacon'] }, policy),
    ).toBe(canonicalizeCommand({ modifierIds: ['bacon', 'cheese'] }, policy));
  });

  it('supports explicit unordered nested modifier arrays without ignoring item order', () => {
    const policy = {
      unorderedArrayPaths: ['/items/*/modifierIds'],
    } as const;
    const left = {
      items: [
        { productId: 'burger', modifierIds: ['cheese', 'bacon'] },
        { productId: 'soda', modifierIds: [] },
      ],
    };
    const modifierReordered = {
      items: [
        { productId: 'burger', modifierIds: ['bacon', 'cheese'] },
        { productId: 'soda', modifierIds: [] },
      ],
    };
    const itemReordered = { items: [...left.items].reverse() };

    expect(canonicalizeCommand(left, policy)).toBe(
      canonicalizeCommand(modifierReordered, policy),
    );
    expect(canonicalizeCommand(left, policy)).not.toBe(
      canonicalizeCommand(itemReordered, policy),
    );
  });

  it('distinguishes same totals with different items and all relevant notes/modifiers', () => {
    const first = createCommandFingerprint({
      ...base,
      payload: {
        totalCents: 3_000,
        note: 'bem passado',
        items: [{ productId: 'burger', quantity: 1, modifierIds: ['cheese'] }],
      },
    });
    const sameTotalDifferentItem = createCommandFingerprint({
      ...base,
      payload: {
        totalCents: 3_000,
        note: 'bem passado',
        items: [{ productId: 'pasta', quantity: 1, modifierIds: ['cheese'] }],
      },
    });
    const changedNote = createCommandFingerprint({
      ...base,
      payload: {
        totalCents: 3_000,
        note: 'mal passado',
        items: [{ productId: 'burger', quantity: 1, modifierIds: ['cheese'] }],
      },
    });
    const changedModifier = createCommandFingerprint({
      ...base,
      payload: {
        totalCents: 3_000,
        note: 'bem passado',
        items: [{ productId: 'burger', quantity: 1, modifierIds: ['bacon'] }],
      },
    });

    expect(
      new Set([
        first.digest,
        sameTotalDifferentItem.digest,
        changedNote.digest,
        changedModifier.digest,
      ]).size,
    ).toBe(4);
  });

  it('partitions the same command by tenant, branch, scope and actor', () => {
    const payload = { value: 1 };
    const digest = (overrides: Partial<typeof base>) =>
      createCommandFingerprint({ ...base, ...overrides, payload }).digest;

    expect(
      new Set([
        digest({}),
        digest({ tenantId: 'tenant-2' }),
        digest({ branchId: 'branch-2' }),
        digest({ scope: 'order.cancel' }),
        digest({ actorId: 'user-2' }),
      ]).size,
    ).toBe(5);
  });

  it('rejects values that JSON transport cannot represent safely', () => {
    expect(() => canonicalizeCommand({ amount: Number.NaN })).toThrow(
      'Valor numerico nao finito',
    );
    expect(() => canonicalizeCommand({ amount: BigInt(1) })).toThrow(
      'Tipo bigint',
    );
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => canonicalizeCommand(cyclic)).toThrow('Referencia circular');
    expect(() => canonicalizeCommand(new Map([['amount', 1]]))).toThrow(
      'Objeto nao JSON',
    );
  });

  it('accepts enumerable DTO instances produced by the global ValidationPipe', () => {
    class CreateOrderDto {
      note = 'sem cebola';
      items = [{ quantity: 1, productId: 'burger' }];
    }

    expect(canonicalizeCommand(new CreateOrderDto())).toBe(
      canonicalizeCommand({
        items: [{ productId: 'burger', quantity: 1 }],
        note: 'sem cebola',
      }),
    );
  });
});
