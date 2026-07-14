import { BANDIT_VERSION, type BanditState } from './bandit';
import { BANDIT_STATE_KEY, BanditService } from './bandit.service';

describe('BanditService persistence', () => {
  const tenantId = 'tenant-a';
  const branchId = 'branch-a';
  type UpsertInput = {
    where: {
      tenantId_branchId_stateKey: {
        tenantId: string;
        branchId: string;
        stateKey: string;
      };
    };
    create: { stateKey: string };
  };
  type LegacyLookup = { where: { stateKey: null } };

  function persisted(computedAt: string, state: BanditState = {}) {
    return { version: BANDIT_VERSION, computedAt, state };
  }

  function build(current: ReturnType<typeof persisted> | null = null) {
    type BanditRow = { data: ReturnType<typeof persisted> } | null;
    let upsertInput: UpsertInput | null = null;
    const upsert = jest.fn((input: UpsertInput) => {
      upsertInput = input;
      return Promise.resolve({ id: 'bandit' });
    });
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ locked: true }]),
      aiInsight: {
        findUnique: jest
          .fn()
          .mockResolvedValue(current ? { data: current } : null),
        findFirst: jest.fn().mockResolvedValue(null),
        upsert,
      },
    };
    let legacyLookup: LegacyLookup | null = null;
    let legacyRow: BanditRow = null;
    const findFirst = jest.fn((input: LegacyLookup) => {
      legacyLookup = input;
      return Promise.resolve(legacyRow);
    });
    const prisma = {
      aiDecisionLog: { findMany: jest.fn().mockResolvedValue([]) },
      aiInsight: {
        findUnique: jest.fn().mockResolvedValue(null),
        findFirst,
      },
      $transaction: jest.fn(
        (callback: (client: typeof tx) => Promise<unknown>) => callback(tx),
      ),
    };
    return {
      service: new BanditService(prisma as never, {} as never),
      prisma,
      tx,
      upsert,
      getUpsertInput: () => upsertInput,
      getLegacyLookup: () => legacyLookup,
      setLegacyRow: (row: BanditRow) => {
        legacyRow = row;
      },
    };
  }

  it('faz upsert keyed dentro de advisory xact lock', async () => {
    const { service, tx, getUpsertInput } = build();
    const now = new Date('2026-07-14T12:00:00.000Z');

    await expect(service.ingest(tenantId, branchId, now)).resolves.toEqual({});

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(getUpsertInput()?.where.tenantId_branchId_stateKey).toEqual({
      tenantId,
      branchId,
      stateKey: BANDIT_STATE_KEY,
    });
    expect(getUpsertInput()?.create.stateKey).toBe(BANDIT_STATE_KEY);
  });

  it('devolve o estado mais novo sem sobrescrevê-lo', async () => {
    const newerState = { 'table::almoco': { successes: 3, failures: 1 } };
    const { service, upsert } = build(
      persisted('2026-07-14T13:00:00.000Z', newerState),
    );

    await expect(
      service.ingest(tenantId, branchId, new Date('2026-07-14T12:00:00.000Z')),
    ).resolves.toEqual(newerState);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('usa a linha legada enquanto o singleton keyed ainda não existe', async () => {
    const legacyState = { 'stock::jantar': { successes: 2, failures: 0 } };
    const legacy = persisted('2026-07-14T12:00:00.000Z', legacyState);
    const { service, getLegacyLookup, setLegacyRow } = build();
    setLegacyRow({ data: legacy });

    await expect(service.latest(tenantId, branchId)).resolves.toEqual(
      legacyState,
    );
    expect(getLegacyLookup()?.where.stateKey).toBeNull();
  });
});
