import { validate } from 'class-validator';
import type { Prisma } from '@prisma/client';
import { MAX_MONEY_INPUT_CENTS } from '@restaurant-os/money-core';
import type { JwtPayload } from '../auth/auth.types';
import type { ChannelAvailabilityResult } from '../integrations/channel-availability.service';
import { BulkUpdateProductsDto } from './dto/bulk-update-products.dto';
import { ProductsService } from './products.service';

jest.mock('../fiscal/fiscal-configuration', () => ({
  beginFiscalConfigurationChange: jest.fn().mockResolvedValue(undefined),
  recordFiscalConfigurationChange: jest.fn().mockResolvedValue(undefined),
}));

const user = {
  sub: 'operator',
  tenantId: 'tenant-1',
  branchId: 'branch-1',
} as JwtPayload;
type Row = {
  id: string;
  tenantId: string;
  branchId: string;
  priceCents: number;
  isActive: boolean;
  isAvailable: boolean;
  updatedAt: Date;
};
type Selection = { tenantId: string; branchId: string; id: { in: string[] } };
type Patch = Partial<Pick<Row, 'priceCents' | 'isActive' | 'isAvailable'>>;
type Context = {
  catalogBatchId: string;
  actorId: string;
  requestedBy: string;
  reason: string;
};
const row = (id: string, patch: Partial<Row> = {}): Row => ({
  id,
  tenantId: user.tenantId,
  branchId: user.branchId!,
  priceCents: 1000,
  isActive: true,
  isAvailable: true,
  updatedAt: new Date('2026-10-21T12:00:00Z'),
  ...patch,
});

function setup(initial = [row('p2'), row('p1')], ambient = false) {
  let persisted = initial.map((product) => ({ ...product }));
  let working = persisted;
  let committed = false;
  const trace: string[] = [];
  const selected = (where: Selection) =>
    working
      .filter(
        (product) =>
          product.tenantId === where.tenantId &&
          product.branchId === where.branchId &&
          where.id.in.includes(product.id),
      )
      .sort((a, b) => a.id.localeCompare(b.id));
  const tx = {
    $queryRaw: jest.fn((sql: Prisma.Sql) => {
      trace.push('lock');
      const [tenantId, branchId, ...ids] = sql.values;
      return Promise.resolve(
        working
          .filter(
            (product) =>
              product.tenantId === tenantId &&
              product.branchId === branchId &&
              ids.includes(product.id),
          )
          .map(({ id }) => ({ id })),
      );
    }),
    product: {
      findMany: jest.fn(({ where }: { where: Selection }) =>
        Promise.resolve(selected(where).map((product) => ({ ...product }))),
      ),
      updateMany: jest.fn(({ where, data }: { where: Row; data: Patch }) => {
        trace.push(`write:${where.id}`);
        const product = working.find(
          (candidate) =>
            candidate.id === where.id &&
            candidate.tenantId === where.tenantId &&
            candidate.branchId === where.branchId &&
            candidate.updatedAt.getTime() === where.updatedAt.getTime() &&
            candidate.priceCents === where.priceCents &&
            candidate.isActive === where.isActive &&
            candidate.isAvailable === where.isAvailable,
        );
        if (!product) return Promise.resolve({ count: 0 });
        Object.assign(product, data, {
          updatedAt: new Date(product.updatedAt.getTime() + 1),
        });
        return Promise.resolve({ count: 1 });
      }),
    },
  };
  const afterCommit: Array<() => void> = [];
  const commit = () => {
    persisted = working;
    committed = true;
    trace.push('commit');
    afterCommit.splice(0).forEach((operation) => operation());
  };
  const prisma = {
    deferAfterCommit: jest.fn((operation: () => void) => {
      if (ambient) afterCommit.push(operation);
      else operation();
    }),
    $transaction: jest.fn(
      async <T>(
        run: (db: typeof tx) => Promise<T>,
        options: { maxWait: number; timeout: number },
      ) => {
        expect(options).toEqual({ maxWait: 5000, timeout: 30000 });
        working = persisted.map((product) => ({ ...product }));
        const result = await run(tx);
        if (!ambient) commit();
        return result;
      },
    ),
  };
  const channel = {
    propagate: jest.fn<
      Promise<ChannelAvailabilityResult>,
      [unknown, unknown, string[], boolean, Context]
    >((_tx: unknown, _scope: unknown, ids: string[], available: boolean) => {
      trace.push('enqueue:status');
      return Promise.resolve({
        enqueued: ids.length,
        outcomes: ids.map((id) => ({
          productId: id,
          connectionId: 'ifood',
          decision: 'ENQUEUED' as const,
          type: available
            ? ('RESUME_CATALOG_ITEM' as const)
            : ('PAUSE_CATALOG_ITEM' as const),
        })),
      });
    }),
    propagatePrice: jest.fn<
      Promise<ChannelAvailabilityResult>,
      [unknown, unknown, string, number, Context]
    >((_tx: unknown, _scope: unknown, id: string) => {
      trace.push(`enqueue:${id}`);
      return Promise.resolve({
        enqueued: 1,
        outcomes: [
          {
            productId: id,
            connectionId: 'ifood',
            decision: 'ENQUEUED' as const,
            type: 'UPDATE_CATALOG_ITEM_PRICE' as const,
          },
        ],
      });
    }),
    drainNow: jest.fn<void, [unknown, unknown]>(() => {
      expect(committed).toBe(true);
      trace.push('drain');
    }),
  };
  const realtime = {
    emitToBranch: jest.fn<void, [string, string, string, unknown]>(() => {
      expect(committed).toBe(true);
      trace.push('emit');
    }),
  };
  const service = new ProductsService(
    prisma as never,
    realtime as never,
    {} as never,
    channel as never,
  );
  return {
    service,
    prisma,
    tx,
    channel,
    realtime,
    trace,
    rows: () => persisted,
    commit,
    rollback: () => {
      afterCommit.splice(0);
      working = persisted;
    },
  };
}

describe('product bulk transaction', () => {
  it('writes all prices before enqueuing, shares one batch ID and drains once after commit', async () => {
    const s = setup();
    expect(
      await s.service.bulkUpdate(user, {
        productIds: ['p2', 'p1'],
        action: 'price',
        priceCents: 1500,
      }),
    ).toEqual({ updatedIds: ['p1', 'p2'], unchangedIds: [] });
    expect(s.rows().map((product) => product.priceCents)).toEqual([1500, 1500]);
    expect(s.trace.slice(0, 7)).toEqual([
      'lock',
      'write:p1',
      'write:p2',
      'enqueue:p1',
      'enqueue:p2',
      'commit',
      'drain',
    ]);
    expect(s.channel.propagatePrice).toHaveBeenCalledTimes(2);
    const contexts = s.channel.propagatePrice.mock.calls.map((call) => call[4]);
    expect(
      new Set(contexts.map((context) => context.catalogBatchId)).size,
    ).toBe(1);
    expect(contexts[0].catalogBatchId).toMatch(/^[0-9a-f-]{36}$/);
    expect(contexts[0]).toMatchObject({
      actorId: user.sub,
      requestedBy: 'cardapio',
    });
    expect(s.channel.propagatePrice.mock.calls[0][0]).toBe(s.tx);
    expect(s.channel.drainNow).toHaveBeenCalledTimes(1);
    expect(s.realtime.emitToBranch).toHaveBeenCalledTimes(4);
    expect(s.tx.$queryRaw.mock.calls[0][0].sql).toContain(
      'ORDER BY "id" FOR UPDATE',
    );
  });

  it.each(['commit', 'rollback'] as const)(
    'defers drain and notifications until the outer receipt %s',
    async (outcome) => {
      const s = setup(undefined, true);
      await s.service.bulkUpdate(user, {
        productIds: ['p1', 'p2'],
        action: 'price',
        priceCents: 1500,
      });
      expect(s.channel.drainNow).not.toHaveBeenCalled();
      expect(s.realtime.emitToBranch).not.toHaveBeenCalled();
      expect(s.rows().map((product) => product.priceCents)).toEqual([
        1000, 1000,
      ]);
      s[outcome]();
      expect(s.channel.drainNow).toHaveBeenCalledTimes(
        outcome === 'commit' ? 1 : 0,
      );
      expect(s.realtime.emitToBranch).toHaveBeenCalledTimes(
        outcome === 'commit' ? 4 : 0,
      );
      expect(s.rows().map((product) => product.priceCents)).toEqual(
        outcome === 'commit' ? [1500, 1500] : [1000, 1000],
      );
      expect(s.prisma.$transaction.mock.calls[0][1]).toEqual({
        maxWait: 5000,
        timeout: 30000,
      });
    },
  );

  it.each(['pause', 'deactivate'] as const)(
    '%s changes the whole local set and passes one status group',
    async (action) => {
      const s = setup();
      await s.service.bulkUpdate(user, { productIds: ['p2', 'p1'], action });
      expect(s.rows().every((product) => !product.isAvailable)).toBe(true);
      expect(s.rows().every((product) => product.isActive)).toBe(
        action === 'pause',
      );
      expect(s.channel.propagate).toHaveBeenCalledTimes(1);
      expect(s.channel.propagate.mock.calls[0][2]).toEqual(['p1', 'p2']);
      expect(s.channel.propagate.mock.calls[0][3]).toBe(false);
      expect(s.channel.drainNow).toHaveBeenCalledTimes(1);
    },
  );

  it('resume rejects an inactive product before touching any product or outbox', async () => {
    const s = setup([
      row('p1', { isAvailable: false }),
      row('p2', { isActive: false, isAvailable: false }),
    ]);
    await expect(
      s.service.bulkUpdate(user, {
        productIds: ['p1', 'p2'],
        action: 'resume',
      }),
    ).rejects.toThrow('Ative todos');
    expect(s.tx.product.updateMany).not.toHaveBeenCalled();
    expect(s.channel.propagate).not.toHaveBeenCalled();
    expect(s.channel.drainNow).not.toHaveBeenCalled();
  });

  it('unchanged IDs are accounted for without touching timestamps or sending commands', async () => {
    const s = setup();
    const before = s.rows().map((product) => product.updatedAt);
    expect(
      await s.service.bulkUpdate(user, {
        productIds: ['p2', 'p1'],
        action: 'resume',
      }),
    ).toEqual({ updatedIds: [], unchangedIds: ['p1', 'p2'] });
    expect(s.rows().map((product) => product.updatedAt)).toEqual(before);
    expect(s.tx.product.updateMany).not.toHaveBeenCalled();
    expect(s.channel.propagate).not.toHaveBeenCalled();
    expect(s.channel.drainNow).not.toHaveBeenCalled();
    expect(s.realtime.emitToBranch).not.toHaveBeenCalled();
  });

  it('an outbox error after the first enqueue rolls back both prices and publishes no success', async () => {
    const s = setup();
    const enqueue = s.channel.propagatePrice.getMockImplementation()!;
    s.channel.propagatePrice
      .mockImplementationOnce(enqueue)
      .mockRejectedValueOnce(new Error('outbox unavailable'));
    await expect(
      s.service.bulkUpdate(user, {
        productIds: ['p1', 'p2'],
        action: 'price',
        priceCents: 1500,
      }),
    ).rejects.toThrow('outbox unavailable');
    expect(s.rows().map((product) => product.priceCents)).toEqual([1000, 1000]);
    expect(s.channel.drainNow).not.toHaveBeenCalled();
    expect(s.realtime.emitToBranch).not.toHaveBeenCalled();
  });

  it('CAS failure on a later product rolls back the earlier write before any enqueue', async () => {
    const s = setup();
    const write = s.tx.product.updateMany.getMockImplementation()!;
    s.tx.product.updateMany.mockImplementation((input) =>
      input.where.id === 'p2' ? Promise.resolve({ count: 0 }) : write(input),
    );
    await expect(
      s.service.bulkUpdate(user, {
        productIds: ['p1', 'p2'],
        action: 'price',
        priceCents: 1500,
      }),
    ).rejects.toThrow('Nenhum produto');
    expect(s.rows().map((product) => product.priceCents)).toEqual([1000, 1000]);
    expect(s.channel.propagatePrice).not.toHaveBeenCalled();
    expect(s.realtime.emitToBranch).not.toHaveBeenCalled();
  });

  it.each([{ tenantId: 'other-tenant' }, { branchId: 'other-branch' }])(
    'a foreign product rejects the complete set without leaking or changing it: %j',
    async (foreign) => {
      const s = setup([row('p1'), row('p2', foreign)]);
      await expect(
        s.service.bulkUpdate(user, {
          productIds: ['p1', 'p2'],
          action: 'pause',
        }),
      ).rejects.toThrow('não foram encontrados');
      expect(s.tx.product.updateMany).not.toHaveBeenCalled();
      expect(s.channel.propagate).not.toHaveBeenCalled();
    },
  );

  it.each([
    { productIds: [], action: 'pause' },
    { productIds: ['p1', 'p1'], action: 'pause' },
    {
      productIds: Array.from({ length: 101 }, (_, i) => `p${i}`),
      action: 'pause',
    },
    { productIds: ['p1'], action: 'price' },
    { productIds: ['p1'], action: 'price', priceCents: -1 },
    { productIds: ['p1'], action: 'price', priceCents: 1.5 },
    {
      productIds: ['p1'],
      action: 'price',
      priceCents: MAX_MONEY_INPUT_CENTS + 1,
    },
    { productIds: ['p1'], action: 'pause', priceCents: 100 },
    { productIds: ['p1'], action: 'invented' },
  ])('invalid requests fail before opening a transaction: %j', async (dto) => {
    const s = setup();
    await expect(
      s.service.bulkUpdate(user, dto as BulkUpdateProductsDto),
    ).rejects.toThrow();
    expect(s.prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each([0, MAX_MONEY_INPUT_CENTS])(
    'preserves the existing money bounds: %i',
    async (priceCents) => {
      const s = setup([row('p1')]);
      expect(
        await s.service.bulkUpdate(user, {
          productIds: ['p1'],
          action: 'price',
          priceCents,
        }),
      ).toEqual({ updatedIds: ['p1'], unchangedIds: [] });
      expect(s.rows()[0].priceCents).toBe(priceCents);
    },
  );
});

describe('bulk products transport validation', () => {
  it.each([
    { productIds: ['p1'], action: 'price', priceCents: 0 },
    {
      productIds: Array.from({ length: 100 }, (_, i) => `p${i}`),
      action: 'pause',
    },
  ])('accepts bounded valid requests: %j', async (body) => {
    expect(
      await validate(Object.assign(new BulkUpdateProductsDto(), body)),
    ).toEqual([]);
  });
  it.each([
    { productIds: ['p1', 'p1'], action: 'pause' },
    { productIds: [], action: 'pause' },
    { productIds: [1], action: 'pause' },
    { productIds: [''], action: 'pause' },
    { productIds: ['p1'], action: 'price', priceCents: '100' },
    { productIds: ['p1'], action: 'price' },
    { productIds: ['p1'], action: 'unsupported' },
  ])('rejects malformed transport inputs: %j', async (body) => {
    expect(
      (await validate(Object.assign(new BulkUpdateProductsDto(), body))).length,
    ).toBeGreaterThan(0);
  });
});
