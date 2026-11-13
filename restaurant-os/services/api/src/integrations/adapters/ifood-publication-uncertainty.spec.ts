import { ConfigService } from '@nestjs/config';
import { IfoodAdapter } from './ifood.adapter';
import {
  IntegrationAdapterError,
  type AdapterContext,
  type CatalogCommandReceipt,
  type HttpRequest,
} from '../contracts/integration-adapter';

const context: AdapterContext = {
  tenantId: 'tenant',
  branchId: 'branch',
  connectionId: 'connection',
  executionRevision: 1,
  secretRef: 'secret',
  config: { merchantId: 'merchant' },
};
const payload = {
  item: {
    id: 'item',
    productId: 'product',
    externalCode: 'local',
    categoryId: 'category',
    price: { value: 15 },
    status: 'UNAVAILABLE',
  },
  products: [
    {
      id: 'product',
      name: 'Renamed',
      description: 'Description',
      imagePath: 'merchant/photo.png',
    },
  ],
  optionGroups: [],
  options: [],
};

function harness(
  input: {
    putStatus?: number;
    putBody?: unknown;
    batch?: unknown;
    item?: Record<string, unknown>;
    error?: Error;
  } = {},
) {
  const calls: HttpRequest[] = [];
  const item = {
    id: 'item',
    productId: 'product',
    externalCode: 'local',
    categoryId: 'category',
    name: 'Renamed',
    description: 'Description',
    imagePath: 'https://cdn/merchant/photo.png',
    price: { value: 15 },
    status: 'UNAVAILABLE',
    optionGroups: [],
    ...input.item,
  };
  const request = jest.fn((request: HttpRequest) =>
    Promise.resolve().then(() => {
      calls.push(request);
      if (request.url.includes('/authentication/'))
        return { status: 200, body: { accessToken: 'token', expiresIn: 3600 } };
      if (request.method === 'PUT') {
        if (input.error) throw input.error;
        return {
          status: input.putStatus ?? 202,
          body: input.putBody ?? { batchId: 'batch' },
        };
      }
      if (request.url.includes('/batch/'))
        return {
          status: 200,
          body: input.batch ?? {
            batchStatus: 'COMPLETED',
            results: [{ resourceId: 'item', result: 'SUCCESS' }],
          },
        };
      if (request.url.endsWith('/catalogs'))
        return {
          status: 200,
          body: [{ catalogId: 'catalog', context: ['DEFAULT'] }],
        };
      if (request.url.includes('/categories'))
        return {
          status: 200,
          body: [{ id: 'category', name: 'Food', items: [item] }],
        };
      throw new Error(`Unexpected ${request.url}`);
    }),
  );
  return {
    calls,
    adapter: new IfoodAdapter(
      {
        resolve: () =>
          Promise.resolve('{"clientId":"test","clientSecret":"test"}'),
      },
      { request },
      undefined,
      new ConfigService({ NODE_ENV: 'test' }),
    ),
  };
}

describe('catalog publication durable receipt and complete proof', () => {
  it('persists the complete PUT projection before GET; root-only result uses fresh full snapshot proof', async () => {
    const h = harness();
    let receipts: readonly CatalogCommandReceipt[] = [];
    const outcome = await h.adapter.publishPartnerItem(context, payload, {
      idempotencyKey: 'publication',
      onAccepted: (entries) => {
        expect(h.calls.some((call) => call.url.includes('/batch/'))).toBe(
          false,
        );
        receipts = entries;
        return Promise.resolve();
      },
    });
    expect(outcome).toEqual({ kind: 'SUCCESS', providerRef: 'batch' });
    expect(receipts[0]).toMatchObject({
      idempotencyKey: 'publication',
      receipt: {
        batchId: 'batch',
        wholeBatch: true,
        resourceId: null,
        expectedResourceIds: ['item', 'product'],
        expectedPublication: {
          itemId: 'item',
          productId: 'product',
          priceCents: 1500,
          status: 'UNAVAILABLE',
        },
      },
    });
    expect(h.calls.filter((call) => call.method === 'PUT')).toHaveLength(1);
  });
  it.each([
    { name: 'Old name' },
    { price: { value: 14 } },
    { description: 'Other description' },
    { description: 7 },
    { imagePath: undefined },
    { productId: 'other' },
    { optionGroups: undefined },
  ])(
    'an incomplete or divergent observed projection cannot confirm the publication (%p)',
    async (item) => {
      const h = harness({ item });
      expect((await h.adapter.publishPartnerItem(context, payload)).kind).toBe(
        'UNKNOWN',
      );
    },
  );
  it('a matching snapshot never confirms a still-processing batch', async () => {
    const h = harness({
      batch: {
        status: 'PROCESSING',
        results: [{ resourceId: 'item', result: 'SUCCESS' }],
      },
    });
    expect((await h.adapter.publishPartnerItem(context, payload)).kind).toBe(
      'UNKNOWN',
    );
    expect(h.calls.some((call) => call.url.endsWith('/catalogs'))).toBe(false);
  });
  it.each([undefined, null, 'INVALID'])(
    'does not turn a missing/invalid item status into AVAILABLE proof (%p)',
    async (status) => {
      const h = harness({ item: { status } });
      expect(
        (
          await h.adapter.publishPartnerItem(context, {
            ...payload,
            item: { ...payload.item, status: 'AVAILABLE' },
          })
        ).kind,
      ).toBe('UNKNOWN');
    },
  );
  it.each(['group', 'option', 'min', 'sequence'] as const)(
    'checks raw %s evidence without confusing a listing sequence with identity',
    async (missing) => {
      const option = {
        id: 'option',
        productId: 'option-product',
        name: 'Extra',
        price: { value: 0 },
        status: 'AVAILABLE',
        imagePath: null,
        sequence: 0,
      };
      const group = {
        id: 'group',
        name: 'Extras',
        min: missing === 'min' ? null : 0,
        max: 1,
        sequence: missing === 'sequence' ? 99 : 0,
        status: missing === 'group' ? undefined : 'AVAILABLE',
        options: [
          {
            ...option,
            sequence: missing === 'sequence' ? 88 : 0,
            status: missing === 'option' ? undefined : option.status,
          },
        ],
      };
      const h = harness({ item: { optionGroups: [group] } });
      const full = {
        ...payload,
        products: [
          {
            ...payload.products[0],
            optionGroups: [{ id: 'group', min: 0, max: 1, sequence: 0 }],
          },
          { id: 'option-product', name: 'Extra' },
        ],
        optionGroups: [
          {
            id: 'group',
            name: 'Extras',
            status: 'AVAILABLE',
            optionIds: ['option'],
          },
        ],
        options: [{ ...option, groupId: 'group' }],
      };
      expect((await h.adapter.publishPartnerItem(context, full)).kind).toBe(
        missing === 'sequence' ? 'SUCCESS' : 'UNKNOWN',
      );
    },
  );
  it('an explicit resource refusal remains a refusal even if the snapshot looks right', async () => {
    const h = harness({
      batch: {
        status: 'COMPLETED',
        results: [
          { resourceId: 'item', result: 'SUCCESS' },
          {
            resourceId: 'product',
            result: 'FAILURE',
            message: 'invalid photo',
          },
        ],
      },
    });
    expect(await h.adapter.publishPartnerItem(context, payload)).toMatchObject({
      kind: 'PERMANENT',
      error: expect.stringContaining('product') as unknown,
    });
    expect(h.calls.some((call) => call.url.endsWith('/catalogs'))).toBe(false);
  });
  it.each([
    {
      status: 'COMPLETED',
      results: [
        { resourceId: 'item', result: 'SUCCESS' },
        { resourceId: 'item', result: 'SUCCESS' },
      ],
    },
    {
      status: 'COMPLETED',
      batchStatus: 'PROCESSING',
      results: [{ resourceId: 'item', result: 'SUCCESS' }],
    },
    {
      status: 'COMPLETED',
      results: [{ resourceId: 'item', result: 'SUCCESS', status: 'FAILURE' }],
    },
  ])(
    'contradictory or duplicated batch evidence remains unknown',
    async (batch) => {
      const h = harness({ batch });
      expect((await h.adapter.publishPartnerItem(context, payload)).kind).toBe(
        'UNKNOWN',
      );
    },
  );
  it('a PUT 5xx is uncertain; proven preflight failure can be retried as a new intention', async () => {
    expect(
      (
        await harness({ putStatus: 503 }).adapter.publishPartnerItem(
          context,
          payload,
        )
      ).kind,
    ).toBe('UNKNOWN');
    const error = new IntegrationAdapterError(
      'preflight',
      'not sent',
      true,
      true,
    );
    expect(
      (await harness({ error }).adapter.publishPartnerItem(context, payload))
        .kind,
    ).toBe('TRANSIENT');
  });
  it('a synchronous 200 without batch is confirmed only by a fresh matching snapshot (measured 12/11/2026)', async () => {
    const h = harness({ putStatus: 200, putBody: {} });
    const accepted = jest.fn(() => Promise.resolve());
    expect(
      await h.adapter.publishPartnerItem(context, payload, {
        idempotencyKey: 'p',
        onAccepted: accepted,
      }),
    ).toEqual({ kind: 'SUCCESS', providerRef: 'IFOOD_PUT_ITEMS_SYNC:item' });
    expect(accepted).toHaveBeenCalledWith([
      expect.objectContaining({
        receipt: expect.objectContaining({
          batchId: null,
          wholeBatch: true,
        }) as unknown,
      }),
    ]);
    expect(h.calls.some((call) => call.url.includes('/batch/'))).toBe(false);
    expect(h.calls.some((call) => call.url.endsWith('/catalogs'))).toBe(true);
    expect(h.calls.filter((call) => call.method === 'PUT')).toHaveLength(1);
  });
  it('the measured iFood read (no description field, CDN photo, 200 without batch) confirms the publication', async () => {
    // Forma real de 12/11/2026: listagem e GET /items/{id} nao trazem
    // `description`; a foto volta como URL de CDN terminando no caminho do upload.
    const h = harness({
      putStatus: 200,
      putBody: {},
      item: {
        description: undefined,
        imagePath:
          'https://static-images.ifood.com.br/pratos/merchant/photo.png',
        sequence: 0,
        index: 0,
        shifts: [],
        serving: 'NOT_APPLICABLE',
        hasOptionGroups: false,
      },
    });
    expect(await h.adapter.publishPartnerItem(context, payload)).toEqual({
      kind: 'SUCCESS',
      providerRef: 'IFOOD_PUT_ITEMS_SYNC:item',
    });
  });
  it.each([{ name: 'Old name' }, { price: { value: 14 } }, { id: 'other' }])(
    'acceptance without a batch handle stays unknown when the fresh snapshot diverges (%p)',
    async (item) => {
      const h = harness({ putBody: {}, item });
      expect((await h.adapter.publishPartnerItem(context, payload)).kind).toBe(
        'UNKNOWN',
      );
      expect(h.calls.filter((call) => call.method === 'PUT')).toHaveLength(1);
    },
  );
  it.each([
    [null, 'SUCCESS'],
    ['merchant/option.png', 'UNKNOWN'],
  ] as const)(
    'the iFood listing omits imagePath on options: absent proves only "no photo" (sent %p)',
    async (sentPhoto, kind) => {
      // Forma real de 12/11/2026: opcao sem foto volta SEM o campo imagePath.
      const listed = {
        id: 'option',
        productId: 'option-product',
        name: 'Extra',
        price: { value: 3 },
        status: 'AVAILABLE',
        sequence: 0,
        index: 0,
      };
      const h = harness({
        putStatus: 200,
        putBody: {},
        item: {
          description: undefined,
          optionGroups: [
            {
              id: 'group',
              name: 'Extras',
              min: 0,
              max: 2,
              sequence: 0,
              status: 'AVAILABLE',
              options: [listed],
            },
          ],
        },
      });
      const full = {
        ...payload,
        products: [
          {
            ...payload.products[0],
            optionGroups: [{ id: 'group', min: 0, max: 2, sequence: 0 }],
          },
          { id: 'option-product', name: 'Extra', imagePath: sentPhoto },
        ],
        optionGroups: [
          {
            id: 'group',
            name: 'Extras',
            status: 'AVAILABLE',
            optionIds: ['option'],
          },
        ],
        options: [
          {
            ...listed,
            imagePath: sentPhoto,
            groupId: 'group',
          },
        ],
      };
      expect((await h.adapter.publishPartnerItem(context, full)).kind).toBe(
        kind,
      );
    },
  );
  it('recovery confirms a stored no-batch publication receipt by fresh snapshot', async () => {
    const h = harness({ putStatus: 200, putBody: {} });
    let stored: readonly CatalogCommandReceipt[] = [];
    await h.adapter.publishPartnerItem(context, payload, {
      idempotencyKey: 'p',
      onAccepted: (entries) => {
        stored = entries;
        return Promise.resolve();
      },
    });
    const [result] = await h.adapter.reconcileCatalogBatch(context, stored);
    expect(result.outcome).toEqual({
      kind: 'SUCCESS',
      providerRef: 'IFOOD_PUT_ITEMS_SYNC:item',
    });
  });
  it('a no-batch receipt without the expected projection is still invalid', async () => {
    const h = harness();
    const [result] = await h.adapter.reconcileCatalogBatch(context, [
      {
        idempotencyKey: 'p',
        receipt: { batchId: null, resourceId: null, wholeBatch: true },
      },
    ]);
    expect(result.outcome).toEqual({
      kind: 'UNKNOWN',
      error: 'IFOOD_CATALOG_BATCH_RECEIPT_INVALID',
    });
    expect(h.calls).toHaveLength(0);
  });
});
