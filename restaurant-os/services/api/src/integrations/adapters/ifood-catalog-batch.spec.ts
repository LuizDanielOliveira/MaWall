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
    /** The partner applies the PATCH to what later reads return. */
    applyPatches?: boolean;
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
      if (input.applyPatches) {
        const body = JSON.parse(req.body ?? '{}') as {
          itemId: string;
          status?: string;
          price?: { value: number };
        };
        for (const item of items)
          if (item.id === body.itemId) {
            if (body.status) item.status = body.status;
            if (body.price) item.price = body.price;
          }
      }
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
  it('refreshes mappings for children of a PUT confirmed by another worker', async () => {
    const h = harness();
    await h.adapter.sendCatalogBatch(context, commands());
    h.items[0].externalCode = 'imported-local-code';
    h.items[0].id = 'new-item-id';
    await h.adapter.sendCatalogBatch(context, [
      {
        ...commands()[0],
        externalId: 'imported-local-code',
        payload: {
          ...commands()[0].payload,
          priceCents: 2650,
          publicationCommandId: 'parent-put',
        },
      },
    ]);
    const patches = h.calls.filter((call) => call.method === 'PATCH');
    expect(patches).toHaveLength(3);
    expect(JSON.parse(patches[2].body!)).toEqual({
      itemId: 'new-item-id',
      price: { value: 26.5 },
    });
    expect(
      h.calls.filter((call) => call.url.endsWith('/catalogs')),
    ).toHaveLength(2);
  });
  it('refreshes option identities created by a parent on another worker', async () => {
    const h = harness();
    await h.adapter.sendCatalogBatch(context, commands());
    h.items[0].optionGroups = [
      {
        id: 'group',
        name: 'Extras',
        options: [
          {
            id: 'new-option',
            productId: 'new-option-product',
            name: 'Extra',
            price: { value: 10 },
            status: 'AVAILABLE',
          },
        ],
      },
    ];
    await h.adapter.sendCommand(context, {
      type: 'UPDATE_CATALOG_OPTION_PRICE',
      externalId: 'new-option',
      idempotencyKey: 'option-child',
      payload: { priceCents: 1500, publicationCommandId: 'parent-put' },
    });
    const patches = h.calls.filter((call) => call.method === 'PATCH');
    expect(patches).toHaveLength(3);
    expect(JSON.parse(patches[2].body!)).toEqual({
      optionId: 'new-option',
      price: { value: 15 },
    });
    expect(
      h.calls.filter((call) => call.url.endsWith('/catalogs')),
    ).toHaveLength(2);
  });
  it.each(['merchant', 'revision'] as const)(
    'never reuses cached partner identities across a %s change',
    async (change) => {
      const h = harness();
      await h.adapter.sendCatalogBatch(context, commands());
      h.items.forEach((item, i) => {
        item.id = `new-item-${i}`;
      });
      const changedContext =
        change === 'merchant'
          ? { ...context, config: { merchantId: 'new-merchant' } }
          : { ...context, executionRevision: 2 };
      await h.adapter.sendCatalogBatch(changedContext, commands());
      const patches = h.calls.filter((call) => call.method === 'PATCH');
      expect(
        patches.slice(2).map((call) => JSON.parse(call.body!) as unknown),
      ).toEqual([
        { itemId: 'new-item-0', price: { value: 26.5 } },
        { itemId: 'new-item-1', price: { value: 26.5 } },
      ]);
      if (change === 'merchant')
        expect(patches[2].url).toContain('/merchants/new-merchant/');
      expect(
        h.calls.filter((call) => call.url.endsWith('/catalogs')),
      ).toHaveLength(2);
    },
  );
  it('sends a successor equal to the old cached price after another worker confirms the first change', async () => {
    const h = harness({ pollError: new Error('first confirmation lost') });
    await h.adapter.sendCatalogBatch(context, commands());
    // Remote reconciliation/manual resolution happens on another process.
    // This instance still has the original cached price of 10.
    const successor = commands().map((command) => ({
      ...command,
      idempotencyKey: `next-${command.idempotencyKey}`,
      payload: { ...command.payload, priceCents: 1000 },
    }));
    await h.adapter.sendCatalogBatch(context, successor);
    const patches = h.calls.filter((call) => call.method === 'PATCH');
    expect(patches).toHaveLength(4);
    expect(
      patches.slice(2).map((call) => JSON.parse(call.body!) as unknown),
    ).toEqual([
      { itemId: 'item-a', price: { value: 10 } },
      { itemId: 'item-b', price: { value: 10 } },
    ]);
  });

  it('sends resume after an externally resolved pause despite the old option cache', async () => {
    const h = harness({ pollError: new Error('first confirmation lost') });
    for (const item of h.items)
      item.optionGroups = [
        {
          id: 'group',
          name: 'Extras',
          options: [
            {
              id: 'option-a',
              name: 'Extra',
              price: { value: 10 },
              status: 'AVAILABLE',
            },
          ],
        },
      ];
    await h.adapter.sendCommand(context, {
      type: 'PAUSE_CATALOG_OPTION',
      externalId: 'option-a',
      idempotencyKey: 'pause',
    });
    await h.adapter.sendCommand(context, {
      type: 'RESUME_CATALOG_OPTION',
      externalId: 'option-a',
      idempotencyKey: 'resume',
    });
    const patches = h.calls.filter((call) => call.method === 'PATCH');
    expect(patches).toHaveLength(2);
    expect(JSON.parse(patches[1].body!)).toEqual({
      optionId: 'option-a',
      status: 'AVAILABLE',
    });
  });
  it.each([
    'PAUSE_CATALOG_OPTION',
    'RESUME_CATALOG_OPTION',
    'UPDATE_CATALOG_OPTION_PRICE',
  ] as const)(
    'keeps %s individual and persists its receipt before a failed GET',
    async (type) => {
      const h = harness({ pollError: new Error('confirmation unavailable') });
      for (const item of h.items)
        item.optionGroups = [
          {
            id: 'group',
            name: 'Extras',
            options: [
              {
                id: 'option-a',
                name: 'Extra',
                price: { value: 10 },
                status:
                  type === 'RESUME_CATALOG_OPTION'
                    ? 'UNAVAILABLE'
                    : 'AVAILABLE',
              },
            ],
          },
        ];
      const onAccepted = jest.fn(() => {
        expect(h.calls.some((call) => call.url.includes('/batch/'))).toBe(
          false,
        );
        return Promise.resolve();
      });
      const result = await h.adapter.sendCommand(
        context,
        {
          type,
          externalId: 'option-a',
          idempotencyKey: 'option-command',
          payload: { priceCents: 2650 },
        },
        { onAccepted },
      );
      expect(result.kind).toBe('UNKNOWN');
      expect(onAccepted).toHaveBeenCalledWith([
        {
          idempotencyKey: 'option-command',
          receipt: {
            batchId: 'partner-batch',
            resourceId: 'option-a',
            expectedValue:
              type === 'UPDATE_CATALOG_OPTION_PRICE'
                ? { target: 'OPTION', priceCents: 2650 }
                : {
                    target: 'OPTION',
                    status:
                      type === 'PAUSE_CATALOG_OPTION'
                        ? 'UNAVAILABLE'
                        : 'AVAILABLE',
                  },
          },
        },
      ]);
      const patches = h.calls.filter((call) => call.method === 'PATCH');
      expect(patches).toHaveLength(1);
      expect(JSON.parse(patches[0].body!)).toEqual(
        type === 'UPDATE_CATALOG_OPTION_PRICE'
          ? { optionId: 'option-a', price: { value: 26.5 } }
          : {
              optionId: 'option-a',
              status:
                type === 'PAUSE_CATALOG_OPTION' ? 'UNAVAILABLE' : 'AVAILABLE',
            },
      );
    },
  );

  it('rechecks the current production grant before confirming an old batch', async () => {
    const h = harness({
      authorization: {
        assertRequest: (_ctx, _credentials, request) =>
          request.url.includes('/batch/')
            ? Promise.reject(
                new IfoodProductionDenied('IFOOD_PRODUCTION_GRANT_REQUIRED'),
              )
            : Promise.resolve(),
      },
    });
    const result = await h.adapter.reconcileCatalogBatch(context, [
      {
        idempotencyKey: 'old',
        receipt: {
          batchId: 'old-batch',
          resourceId: 'product-a',
        },
      },
    ]);
    expect(result[0].outcome.kind).toBe('UNKNOWN');
    expect(
      h.calls.some(
        (call) => call.url.includes('/batch/') || call.method === 'PATCH',
      ),
    ).toBe(false);
  });

  it('keeps a failure before the mutation retryable', async () => {
    const h = harness();
    h.request.mockRejectedValueOnce(new Error('catalog read unavailable'));
    const result = await h.adapter.sendCatalogBatch(context, commands());
    expect(result.every((entry) => entry.outcome.kind === 'TRANSIENT')).toBe(
      true,
    );
    expect(h.calls.some((call) => call.method === 'PATCH')).toBe(false);
  });
  it('persists accepted handles before GET, including a lost confirmation response', async () => {
    const h = harness({ pollError: new Error('lost response') });
    const polls = () =>
      h.calls.filter((call) => call.url.includes('/batch/')).length;
    const seen: unknown[] = [];
    const onAccepted = jest.fn((receipts: unknown[]) => {
      // Each receipt is durable before ITS confirmation read.
      expect(polls()).toBe(seen.length);
      seen.push(...receipts);
      return Promise.resolve();
    });
    const results = await h.adapter.sendCatalogBatch(context, commands(), {
      onAccepted,
    });
    expect(onAccepted).toHaveBeenCalledTimes(2);
    expect(seen).toEqual(
      ['a', 'b'].map((id) => ({
        idempotencyKey: `command-${id}`,
        receipt: {
          batchId: 'partner-batch',
          resourceId: `item-${id}`,
          expectedValue: { target: 'ITEM', priceCents: 2650 },
        },
      })),
    );
    expect(
      results.every(
        (entry) =>
          entry.outcome.kind === 'UNKNOWN' &&
          entry.receipt?.batchId === 'partner-batch',
      ),
    ).toBe(true);
  });

  it.each([
    {
      status: 'FAILED',
      results: [{ resourceId: 'product-a', result: 'SUCCESS' }],
    },
    {
      status: 'COMPLETED',
      batchStatus: 'PROCESSING',
      results: [{ resourceId: 'product-a', result: 'SUCCESS' }],
    },
    {
      status: 'COMPLETED',
      results: [
        { resourceId: 'product-a', result: 'SUCCESS', status: 'ERROR' },
      ],
    },
    {
      status: 'COMPLETED',
      results: [{ resourceId: 'product-a', id: 'other', result: 'SUCCESS' }],
    },
    {
      status: 'COMPLETED',
      results: [{ resourceId: 'product-a', result: 'PROCESSING' }],
    },
  ])(
    'never releases a contradictory or nonterminal resource: %j',
    async (body) => {
      const h = harness({ settled: { status: 200, body } });
      const results = await h.adapter.reconcileCatalogBatch(context, [
        {
          idempotencyKey: 'a',
          receipt: { batchId: 'batch', resourceId: 'product-a' },
        },
      ]);
      expect(results[0].outcome.kind).toBe('UNKNOWN');
      expect(
        h.calls
          .filter((call) => call.url.includes('/catalog/'))
          .map((call) => call.method),
      ).toEqual(['GET']);
    },
  );

  it('reconciles a stored receipt with one GET and independent per-resource outcomes', async () => {
    const h = harness({
      settled: {
        status: 200,
        body: {
          batchStatus: 'COMPLETED',
          results: [
            { resourceId: 'product-a', result: 'SUCCESS' },
            { resourceId: 'product-b', result: 'ERROR' },
          ],
        },
      },
    });
    const results = await h.adapter.reconcileCatalogBatch(
      context,
      ['a', 'b', 'missing'].map((id) => ({
        idempotencyKey: id,
        receipt: { batchId: 'accepted-earlier', resourceId: `product-${id}` },
      })),
    );
    expect(results.map((entry) => entry.outcome.kind)).toEqual([
      'SUCCESS',
      'PERMANENT',
      'UNKNOWN',
    ]);
    expect(h.calls.some((call) => call.method === 'PATCH')).toBe(false);
    expect(h.calls.filter((call) => call.url.includes('/batch/'))).toHaveLength(
      1,
    );
  });
  it('sends one price PATCH per item with the partner itemId (measured 12/11/2026) and polls each accepted batch', async () => {
    // The list body of the public guide answers 400 "PatchItemPriceDto.itemId
    // itemId must be a UUID" on the real API.
    const h = harness();
    const result = await h.adapter.sendCatalogBatch(context, commands());
    const patches = h.calls.filter((call) => call.method === 'PATCH');
    expect(patches).toHaveLength(2);
    expect(
      patches.every((call) =>
        call.url.endsWith('/merchants/merchant/items/price'),
      ),
    ).toBe(true);
    expect(patches.map((call) => JSON.parse(call.body!) as unknown)).toEqual([
      { itemId: 'item-a', price: { value: 26.5 } },
      { itemId: 'item-b', price: { value: 26.5 } },
    ]);
    expect(h.calls.filter((call) => call.url.includes('/batch/'))).toHaveLength(
      2,
    );
    expect(result.map((entry) => entry.outcome.kind)).toEqual([
      'SUCCESS',
      'SUCCESS',
    ]);
    await h.adapter.sendCatalogBatch(context, commands());
    expect(h.calls.filter((call) => call.method === 'PATCH')).toHaveLength(4);
  });

  it.each(['PAUSE_CATALOG_ITEM', 'RESUME_CATALOG_ITEM'] as const)(
    'uses the partner itemId in each %s PATCH',
    async (type) => {
      const h = harness();
      if (type === 'RESUME_CATALOG_ITEM')
        h.items.forEach((item) => {
          item.status = 'UNAVAILABLE';
        });
      await h.adapter.sendCatalogBatch(context, commands(type));
      const patches = h.calls.filter((call) => call.method === 'PATCH');
      expect(patches).toHaveLength(2);
      expect(patches.every((call) => call.url.endsWith('/items/status'))).toBe(
        true,
      );
      expect(patches.map((call) => JSON.parse(call.body!) as unknown)).toEqual(
        ['a', 'b'].map((id) => ({
          itemId: `item-${id}`,
          status: type === 'PAUSE_CATALOG_ITEM' ? 'UNAVAILABLE' : 'AVAILABLE',
        })),
      );
    },
  );

  it('settles partial failures per resource and never caches a rejected price', async () => {
    const h = harness({
      settled: {
        status: 200,
        body: {
          batchStatus: 'COMPLETED',
          results: [
            { resourceId: 'item-a', result: 'SUCCESS' },
            {
              resourceId: 'item-b',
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
    expect(
      patches.slice(2).map((call) => JSON.parse(call.body!) as unknown),
    ).toEqual([
      { itemId: 'item-a', price: { value: 26.5 } },
      { itemId: 'item-b', price: { value: 26.5 } },
    ]);
  });

  it.each(
    [
      [],
      [{ resourceId: 'item-a', result: 'SUCCESS' }],
      [
        { resourceId: 'item-a', result: 'SUCCESS' },
        { resourceId: 'item-a', result: 'SUCCESS' },
      ],
      [
        { resourceId: 'product-a', result: 'SUCCESS' },
        { resourceId: 'product-b', result: 'SUCCESS' },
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

  it('never invents the partner itemId from productId or local externalCode', async () => {
    const h = harness();
    h.items.forEach((item) => {
      delete item.id;
    });
    const result = await h.adapter.sendCatalogBatch(context, commands());
    expect(result.every((entry) => entry.outcome.kind === 'PERMANENT')).toBe(
      true,
    );
    expect(h.calls.some((call) => call.method === 'PATCH')).toBe(false);
  });

  it('rejects ambiguous partner identities before writing them', async () => {
    const h = harness();
    h.items[1].id = h.items[0].id;
    const result = await h.adapter.sendCatalogBatch(context, commands());
    expect(result.every((entry) => entry.outcome.kind === 'PERMANENT')).toBe(
      true,
    );
    expect(h.calls.some((call) => call.method === 'PATCH')).toBe(false);
  });

  it.each([204, 200])(
    'HTTP %s without batch identity stays unknown while a fresh read does not show the value, without endpoint fallback',
    async (status) => {
      const h = harness({ accepted: { status, body: null } });
      const result = await h.adapter.sendCatalogBatch(context, commands());
      expect(result.every((entry) => entry.outcome.kind === 'UNKNOWN')).toBe(
        true,
      );
      const patches = h.calls.filter((call) => call.method === 'PATCH');
      expect(patches).toHaveLength(2);
      expect(patches.every((call) => call.url.endsWith('/items/price'))).toBe(
        true,
      );
      expect(h.calls.some((call) => call.url.includes('/batch/'))).toBe(false);
    },
  );

  it.each(['UPDATE_CATALOG_ITEM_PRICE', 'PAUSE_CATALOG_ITEM'] as const)(
    'a %s answered without batch is confirmed only by a fresh catalog read (measured 12/11/2026)',
    async (type) => {
      const h = harness({
        accepted: { status: 200, body: null },
        applyPatches: true,
      });
      // The real listing always carries optionGroups; without it the read
      // is incomplete evidence and proves nothing.
      for (const item of h.items) item.optionGroups = [];
      const accepted: unknown[] = [];
      const result = await h.adapter.sendCatalogBatch(context, commands(type), {
        onAccepted: (receipts) => {
          accepted.push(...receipts);
          return Promise.resolve();
        },
      });
      expect(result.map((entry) => entry.outcome)).toEqual(
        ['a', 'b'].map((id) => ({
          kind: 'SUCCESS',
          providerRef: `IFOOD_PATCH_ITEM_SYNC:item-${id}`,
        })),
      );
      expect(accepted).toHaveLength(2);
      // The stored receipt alone lets recovery prove it later, GET-only.
      const before = h.calls.length;
      const again = await h.adapter.reconcileCatalogBatch(context, [
        accepted[0] as Parameters<
          IfoodAdapter['reconcileCatalogBatch']
        >[1][number],
      ]);
      expect(again[0].outcome.kind).toBe('SUCCESS');
      expect(
        h.calls.slice(before).every((call) => call.method !== 'PATCH'),
      ).toBe(true);
    },
  );

  it.each([
    [429, 'TRANSIENT', 'TRANSIENT', 1],
    // The first item reached the partner and is uncertain; the second was
    // never sent, so it can simply be retried.
    [503, 'UNKNOWN', 'TRANSIENT', 1],
    [400, 'PERMANENT', 'PERMANENT', 2],
  ] as const)(
    'preserves retry classification of HTTP %s per resource',
    async (status, first, second, sent) => {
      const h = harness({ accepted: { status, body: {} } });
      const result = await h.adapter.sendCatalogBatch(context, commands());
      expect(result.map((entry) => entry.outcome.kind)).toEqual([
        first,
        second,
      ]);
      expect(h.calls.filter((call) => call.method === 'PATCH')).toHaveLength(
        sent,
      );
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
    expect(h.calls.filter((call) => call.method === 'PATCH')).toHaveLength(2);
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
