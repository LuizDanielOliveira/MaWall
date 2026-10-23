import {
  dispatchCatalogCommandBatch,
  dispatchProviderCommand,
  type CatalogProviderCommandRow,
  type ProviderCommandStore,
} from './provider-command-dispatch';
import type {
  AdapterContext,
  CatalogCommandOutcome,
  IntegrationAdapter,
} from './contracts/integration-adapter';
import {
  CATALOG_MUTATION_COMMAND_TYPES,
  validCatalogCommandBatch,
} from './catalog-command-batch';

const context: AdapterContext = {
  tenantId: 'tenant',
  branchId: 'branch',
  connectionId: 'connection',
  executionRevision: 1,
  config: { merchantId: 'merchant' },
};
function harness() {
  const commands: CatalogProviderCommandRow[] = ['a', 'b'].map((id) => ({
    id,
    tenantId: 'tenant',
    branchId: 'branch',
    connectionId: 'connection',
    merchantRef: 'merchant',
    executionRevision: 1,
    type: 'UPDATE_CATALOG_ITEM_PRICE',
    externalId: id,
    idempotencyKey: id,
    status: 'PENDING',
    attempts: 0,
    maxAttempts: 5,
    providerRef: null,
    payload: {
      catalogBatchId: '94230327-2cae-4c60-8152-2417922cfd73',
      priceCents: 1000,
    },
  }));
  const claimBatch = jest.fn<
    ReturnType<NonNullable<ProviderCommandStore['claimBatch']>>,
    Parameters<NonNullable<ProviderCommandStore['claimBatch']>>
  >(() => Promise.resolve(true));
  const writeOutcome = jest.fn<
    ReturnType<ProviderCommandStore['writeOutcome']>,
    Parameters<ProviderCommandStore['writeOutcome']>
  >(() => Promise.resolve(true));
  const store: ProviderCommandStore = {
    claim: () => Promise.resolve(false),
    claimBatch,
    writeOutcome,
  };
  const sendCatalogBatch = jest.fn<
    Promise<CatalogCommandOutcome[]>,
    Parameters<NonNullable<IntegrationAdapter['sendCatalogBatch']>>
  >(() =>
    Promise.resolve([
      {
        idempotencyKey: 'a',
        outcome: { kind: 'SUCCESS', providerRef: 'batch' },
      },
      {
        idempotencyKey: 'b',
        outcome: { kind: 'PERMANENT', error: 'rejected' },
      },
    ]),
  );
  const adapter = {
    provider: 'ifood',
    supportedCommands: ['UPDATE_CATALOG_ITEM_PRICE'],
    sendCatalogBatch,
  } as unknown as IntegrationAdapter;
  return {
    commands,
    claimBatch,
    writeOutcome,
    sendCatalogBatch,
    store,
    adapter,
    run: () =>
      dispatchCatalogCommandBatch({
        adapter,
        context,
        commands,
        store,
        now: new Date(),
      }),
  };
}

describe('catalog journal batch dispatch', () => {
  it.each(CATALOG_MUTATION_COMMAND_TYPES)(
    'stops %s at the first uncertain effect',
    async (type) => {
      const h = harness();
      h.commands[0].type = type;
      h.store.claim = () => Promise.resolve(true);
      const result = await dispatchProviderCommand({
        adapter: {
          provider: 'ifood',
          supportedCommands: [type],
          sendCommand: () =>
            Promise.resolve({ kind: 'UNKNOWN', error: 'accepted but pending' }),
        } as IntegrationAdapter,
        context,
        command: h.commands[0],
        store: h.store,
        now: new Date(),
      });
      expect(result).toMatchObject({
        kind: 'DISPATCHED',
        transition: {
          status: 'FAILED',
          attempts: 1,
          requiresReconciliation: true,
        },
      });
    },
  );
  it('claims before one send and settles each command independently', async () => {
    const h = harness();
    expect(await h.run()).toBe('DISPATCHED');
    expect(h.claimBatch).toHaveBeenCalledTimes(1);
    expect(h.sendCatalogBatch).toHaveBeenCalledTimes(1);
    expect(h.claimBatch.mock.invocationCallOrder[0]).toBeLessThan(
      h.sendCatalogBatch.mock.invocationCallOrder[0],
    );
    expect(h.writeOutcome.mock.calls.map((call) => call[1].status)).toEqual([
      'SUCCEEDED',
      'REJECTED',
    ]);
  });
  it('never sends or writes outcomes after a lost atomic claim', async () => {
    const h = harness();
    h.claimBatch.mockResolvedValue(false);
    expect(await h.run()).toBe('NOT_CLAIMED');
    expect(h.sendCatalogBatch).not.toHaveBeenCalled();
    expect(h.writeOutcome).not.toHaveBeenCalled();
  });
  it.each([
    'tenantId',
    'branchId',
    'connectionId',
    'merchantRef',
    'executionRevision',
    'status',
  ] as const)('rejects mixed %s before claiming', async (field) => {
    const h = harness();
    if (field === 'executionRevision') h.commands[1].executionRevision = 2;
    else if (field === 'status') h.commands[1].status = 'IN_FLIGHT';
    else h.commands[1][field] = 'foreign';
    expect(await h.run()).toBe('INVALID');
    expect(h.claimBatch).not.toHaveBeenCalled();
  });
  it('rejects an obsolete revision against the current production context', async () => {
    const h = harness();
    expect(
      await dispatchCatalogCommandBatch({
        ...h,
        context: {
          ...context,
          ifoodProductionExecution: true,
          executionRevision: 2,
        },
        now: new Date(),
      }),
    ).toBe('INVALID');
    expect(h.claimBatch).not.toHaveBeenCalled();
  });
  it.each(['missing', 'duplicated'] as const)(
    'does not infer success from a %s outcome',
    async (mode) => {
      const h = harness();
      const outcome: CatalogCommandOutcome = {
        idempotencyKey: 'a',
        outcome: { kind: 'SUCCESS' },
      };
      h.sendCatalogBatch.mockResolvedValue(
        mode === 'missing' ? [] : [outcome, outcome],
      );
      await h.run();
      expect(
        h.writeOutcome.mock.calls.every(
          (call) => call[1].lastError === 'CATALOG_BATCH_OUTCOME_UNCONFIRMED',
        ),
      ).toBe(true);
    },
  );
  it('does not dispatch a batch without its supported atomic adapter/store ports', async () => {
    const h = harness();
    delete h.store.claimBatch;
    expect(await h.run()).toBe('INVALID');
    expect(h.sendCatalogBatch).not.toHaveBeenCalled();
  });
  it('accepts the documented local bound and rejects an empty batch', () => {
    expect(validCatalogCommandBatch([])).toBe(false);
    const h = harness();
    const rows = Array.from({ length: 100 }, (_, i) => ({
      type: 'UPDATE_CATALOG_ITEM_PRICE' as const,
      externalId: String(i),
      idempotencyKey: String(i),
      payload: h.commands[0].payload as Record<string, unknown>,
    }));
    expect(validCatalogCommandBatch(rows)).toBe(true);
    expect(
      validCatalogCommandBatch([
        ...rows,
        { ...rows[0], externalId: '100', idempotencyKey: '100' },
      ]),
    ).toBe(false);
  });
});
