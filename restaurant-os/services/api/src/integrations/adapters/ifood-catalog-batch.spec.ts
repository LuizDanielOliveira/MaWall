import { IfoodAdapter } from './ifood.adapter';
import { ConfigService } from '@nestjs/config';
import { IntegrationAdapterError } from '../contracts/integration-adapter';
import {
  IfoodProductionDenied,
  type IfoodProductionAuthorization,
} from '../ifood-production-policy';
import type {
  AdapterCommand,
  AdapterContext,
  HttpRequest,
  HttpResponse,
} from '../contracts/integration-adapter';

const context: AdapterContext = {
  tenantId: 'tenant',
  branchId: 'branch',
  connectionId: 'connection',
  secretRef: 'secret',
  config: { merchantId: 'merchant' },
};
const batchId = 'dfe4e0a0-7c1f-4e07-82b4-1c762b34d973';
function commands(type: AdapterCommand['type'] = 'UPDATE_CATALOG_ITEM_PRICE') {
  return ['a', 'b'].map((id): AdapterCommand => ({
    type,
    externalId: id,
    idempotencyKey: `command-${id}`,
    payload: { catalogBatchId: batchId, priceCents: 2650 },
  }));
}
function harness(
  input: {
    items?: Array<Record<string, unknown>>;
    accepted?: HttpResponse;
    settled?: HttpResponse;
    patchError?: Error;
    pollError?: Error;
    authorization?: IfoodProductionAuthorization;
  } = {},
) {
  const calls: HttpRequest[] = [];
  const items =
    input.items ??
    ['a', 'b'].map((id) => ({
      id: `item-${id}`,
      productId: `product-${id}`,
      externalCode: id,
      name: id,
      price: { value: 10 },
      status: 'AVAILABLE',
    }));
  const respond = (req: HttpRequest): HttpResponse => {
    calls.push(req);
    if (req.url.includes('/authentication/'))
      return { status: 200, body: { accessToken: 'token', expiresIn: 3600 } };
    if (req.method === 'PATCH') {
      if (input.patchError) throw input.patchError;
      return (
        input.accepted ?? { status: 202, body: { batchId: 'partner-batch' } }
      );
    }
    if (req.url.includes('/batch/') && input.pollError) throw input.pollError;
    if (req.url.includes('/batch/'))
      return (
        input.settled ?? {
          status: 200,
          body: {
            status: 'COMPLETED',
            results: ['a', 'b'].flatMap((id) => [
              { resourceId: `product-${id}`, result: 'SUCCESS' },
              { resourceId: `item-${id}`, result: 'SUCCESS' },
            ]),
          },
        }
      );
    if (req.url.includes('/categories'))
      return {
        status: 200,
        body: [{ id: 'category', name: 'Category', items }],
      };
    if (req.url.endsWith('/catalogs'))
      return {
        status: 200,
        body: [{ catalogId: 'catalog', context: ['DEFAULT'] }],
      };
    throw new Error(`Unexpected test URL: ${req.url}`);
  };
  const request = jest.fn((req: HttpRequest) =>
    Promise.resolve().then(() => respond(req)),
  );
  const adapter = new IfoodAdapter(
    {
      resolve: () =>
        Promise.resolve('{"clientId":"test","clientSecret":"test"}'),
    },
    { request },
    undefined,
    new ConfigService({
      NODE_ENV: input.authorization ? 'production' : 'test',
    }),
    undefined,
    input.authorization,
  );
  return { adapter, calls, items, request };
}

describe('iFood catalog real bulk contract', () => {
  it('sends two actual productIds in one price PATCH and polls the accepted batch once', async () => {
    const h = harness();
    const result = await h.adapter.sendCatalogBatch(context, commands());
    const patches = h.calls.filter((call) => call.method === 'PATCH');
    expect(patches).toHaveLength(1);
    expect(patches[0].url.endsWith('/merchants/merchant/items/price')).toBe(
      true,
    );
    expect(JSON.parse(patches[0].body!)).toEqual({
      prices: [
        { productId: 'product-a', price: 26.5 },
        { productId: 'product-b', price: 26.5 },
      ],
    });
    expect(h.calls.filter((call) => call.url.includes('/batch/'))).toHaveLength(
      1,
    );
    expect(result.map((entry) => entry.outcome.kind)).toEqual([
      'SUCCESS',
      'SUCCESS',
    ]);
    await h.adapter.sendCatalogBatch(context, commands());
    expect(h.calls.filter((call) => call.method === 'PATCH')).toHaveLength(1);
  });

  it.each(['PAUSE_CATALOG_ITEM', 'RESUME_CATALOG_ITEM'] as const)(
    'uses item IDs in one %s PATCH',
    async (type) => {
      const h = harness();
      if (type === 'RESUME_CATALOG_ITEM')
        h.items.forEach((item) => {
          item.status = 'UNAVAILABLE';
        });
      await h.adapter.sendCatalogBatch(context, commands(type));
      const patches = h.calls.filter((call) => call.method === 'PATCH');
      expect(patches).toHaveLength(1);
      expect(patches[0].url.endsWith('/items/status')).toBe(true);
      expect(JSON.parse(patches[0].body!)).toEqual({
        items: ['a', 'b'].map((id) => ({
          id: `item-${id}`,
          status: type === 'PAUSE_CATALOG_ITEM' ? 'UNAVAILABLE' : 'AVAILABLE',
        })),
      });
    },
  );

  it('settles partial failures per resource and never caches a rejected price', async () => {
    const h = harness({
      settled: {
        status: 200,
        body: {
          batchStatus: 'COMPLETED',
          results: [
            { resourceId: 'product-a', result: 'SUCCESS' },
            {
              resourceId: 'product-b',
              result: 'ERROR',
              message: 'invalid price',
            },
          ],
        },
      },
    });
    const result = await h.adapter.sendCatalogBatch(context, commands());
    expect(result.map((entry) => entry.outcome.kind)).toEqual([
      'SUCCESS',
      'PERMANENT',
    ]);
    await h.adapter.sendCatalogBatch(context, commands());
    const patches = h.calls.filter((call) => call.method === 'PATCH');
    expect(JSON.parse(patches[1].body!)).toEqual({
      prices: [{ productId: 'product-b', price: 26.5 }],
    });
  });

  it.each(
    [
      [],
      [{ resourceId: 'product-a', result: 'SUCCESS' }],
      [
        { resourceId: 'product-a', result: 'SUCCESS' },
        { resourceId: 'product-a', result: 'SUCCESS' },
      ],
      [
        { resourceId: 'item-a', result: 'SUCCESS' },
        { resourceId: 'item-b', result: 'SUCCESS' },
      ],
    ].map((results) => ({ results })),
  )(
    'requires one matching result per resource, regardless of successCount: %j',
    async ({ results }) => {
      const h = harness({
        settled: {
          status: 200,
          body: {
            status: 'COMPLETED',
            successCount: 2,
            failureCount: 0,
            results,
          },
        },
      });
      const result = await h.adapter.sendCatalogBatch(context, commands());
      expect(result[1].outcome.kind).toBe('UNKNOWN');
      expect(result[0].outcome.kind).toBe(
        results.length === 1 ? 'SUCCESS' : 'UNKNOWN',
      );
    },
  );

  it('never invents productId from itemId or local externalCode', async () => {
    const h = harness();
    h.items.forEach((item) => {
      delete item.productId;
    });
    const result = await h.adapter.sendCatalogBatch(context, commands());
    expect(result.every((entry) => entry.outcome.kind === 'PERMANENT')).toBe(
      true,
    );
    expect(h.calls.some((call) => call.method === 'PATCH')).toBe(false);
  });

  it('rejects ambiguous partner identities before writing them', async () => {
    const h = harness();
    h.items[1].productId = h.items[0].productId;
    const result = await h.adapter.sendCatalogBatch(context, commands());
    expect(result.every((entry) => entry.outcome.kind === 'PERMANENT')).toBe(
      true,
    );
    expect(h.calls.some((call) => call.method === 'PATCH')).toBe(false);
  });

  it.each([204, 200])(
    'treats HTTP %s without batch identity as unknown, without endpoint fallback',
    async (status) => {
      const h = harness({ accepted: { status, body: null } });
      const result = await h.adapter.sendCatalogBatch(context, commands());
      expect(result.every((entry) => entry.outcome.kind === 'UNKNOWN')).toBe(
        true,
      );
      expect(h.calls.filter((call) => call.method === 'PATCH')).toHaveLength(1);
    },
  );

  it.each([
    [429, 'TRANSIENT'],
    [503, 'TRANSIENT'],
    [400, 'PERMANENT'],
  ] as const)(
    'preserves retry classification of HTTP %s',
    async (status, expected) => {
      const h = harness({ accepted: { status, body: {} } });
      const result = await h.adapter.sendCatalogBatch(context, commands());
      expect(result.map((entry) => entry.outcome.kind)).toEqual([
        expected,
        expected,
      ]);
    },
  );

  it('records transport uncertainty without a second PATCH or changing cache', async () => {
    const h = harness({
      patchError: new Error('response lost after acceptance'),
    });
    const result = await h.adapter.sendCatalogBatch(context, commands());
    expect(result.map((entry) => entry.outcome.kind)).toEqual([
      'UNKNOWN',
      'UNKNOWN',
    ]);
    expect(h.calls.filter((call) => call.method === 'PATCH')).toHaveLength(1);
  });

  it('keeps accepted writes unknown when the confirmation GET is refused before dispatch', async () => {
    const h = harness({
      pollError: new IntegrationAdapterError('budget', 'RETRYABLE', true, true),
    });
    const result = await h.adapter.sendCatalogBatch(context, commands());
    expect(result.map((entry) => entry.outcome.kind)).toEqual([
      'UNKNOWN',
      'UNKNOWN',
    ]);
    expect(h.calls.filter((call) => call.method === 'PATCH')).toHaveLength(1);
  });

  it('rechecks production authorization on the PATCH even after catalog reads were permitted', async () => {
    const assertRequest: IfoodProductionAuthorization['assertRequest'] = (
      _context,
      _credentials,
      request,
    ) => {
      if (request.method === 'PATCH')
        return Promise.reject(
          new IfoodProductionDenied('IFOOD_PRODUCTION_GRANT_REQUIRED'),
        );
      return Promise.resolve();
    };
    const h = harness({ authorization: { assertRequest } });
    const result = await h.adapter.sendCatalogBatch(context, commands());
    expect(result.every((entry) => entry.outcome.kind !== 'SUCCESS')).toBe(
      true,
    );
    expect(h.calls.some((call) => call.method === 'PATCH')).toBe(false);
  });

  it('never converts an absent per-resource result into a confirmed global failure', async () => {
    const h = harness({
      settled: { status: 200, body: { status: 'FAILED', results: [] } },
    });
    const result = await h.adapter.sendCatalogBatch(context, commands());
    expect(result.map((entry) => entry.outcome.kind)).toEqual([
      'UNKNOWN',
      'UNKNOWN',
    ]);
  });

  it.each([
    'mixed-types',
    'different-batches',
    'duplicate-id',
    'over-limit',
  ] as const)('rejects malformed %s before any HTTP', async (scenario) => {
    const h = harness();
    const rows = commands();
    if (scenario === 'mixed-types') rows[1].type = 'PAUSE_CATALOG_ITEM';
    if (scenario === 'different-batches')
      rows[1].payload!.catalogBatchId = '56ce7c26-9b52-487c-a729-7ced2b48f855';
    if (scenario === 'duplicate-id') rows[1].externalId = rows[0].externalId;
    if (scenario === 'over-limit')
      for (let i = 2; i <= 100; i++)
        rows.push({
          ...rows[0],
          externalId: String(i),
          idempotencyKey: String(i),
        });
    const result = await h.adapter.sendCatalogBatch(context, rows);
    expect(result.every((entry) => entry.outcome.kind === 'PERMANENT')).toBe(
      true,
    );
    expect(h.calls).toHaveLength(0);
  });
});
