import { FixtureBrPosAdapter } from './fixture-br-pos.adapter';

describe('FixtureBrPosAdapter', () => {
  it('advances a deterministic cursor without side effects', async () => {
    const adapter = new FixtureBrPosAdapter();
    const context = {
      tenantId: 't',
      branchId: 'b',
      connectionId: 'c',
      secretRef: null,
      config: {},
    };
    const page = await adapter.pull(context, {
      stream: 'products',
      cursor: null,
      limit: 1,
    });
    expect(page.records).toHaveLength(1);
    expect(page.nextCursor).toBeNull();
  });
});
