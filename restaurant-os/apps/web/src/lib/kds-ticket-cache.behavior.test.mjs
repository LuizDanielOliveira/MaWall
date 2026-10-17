import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient } from '@tanstack/react-query';
import { loadCompiledFixture } from './testing/compiled-fixture.mjs';

const { applyKdsTicketReceipt } = await loadCompiledFixture(new URL('../kds/kds-ticket-cache.ts', import.meta.url));
const key = ['kitchen', 'tickets'];
const ticket = (id, status = 'IN_PREPARATION') => ({ id, status, tenantId: 'tenant-a', branchId: 'branch-a' });
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });

test('a confirmed receipt cancels an older snapshot, preserves other tickets and does not refresh their timestamp', async () => {
  const queryClient = client();
  const other = ticket('other');
  queryClient.setQueryData(key, [ticket('a'), other], { updatedAt: 1_000 });
  let finishSnapshot;
  const read = queryClient.fetchQuery({ queryKey: key, queryFn: () => new Promise(resolve => { finishSnapshot = resolve; }) }).catch(() => undefined);
  await applyKdsTicketReceipt(queryClient, 'kitchen', ticket('a', 'READY'));
  finishSnapshot([ticket('a'), other]);
  await read;
  await Promise.resolve();
  assert.equal(queryClient.getQueryData(key)[0].status, 'READY');
  assert.equal(queryClient.getQueryData(key)[1], other);
  assert.equal(queryClient.getQueryState(key).dataUpdatedAt, 1_000);
  queryClient.clear();
});

test('a late receipt does not clear revoked access or regress a newer ticket', async () => {
  const queryClient = client();
  queryClient.setQueryData(key, [ticket('a')]);
  const forbidden = Object.assign(new Error('Forbidden'), { status: 403 });
  await assert.rejects(queryClient.fetchQuery({ queryKey: key, queryFn: async () => { throw forbidden; } }));
  await applyKdsTicketReceipt(queryClient, 'kitchen', ticket('a', 'READY'));
  assert.equal(queryClient.getQueryState(key).error, forbidden);
  assert.equal(queryClient.getQueryState(key).status, 'error');
  queryClient.setQueryData(key, [ticket('a', 'DELIVERED')]);
  await applyKdsTicketReceipt(queryClient, 'kitchen', ticket('a', 'READY'));
  assert.equal(queryClient.getQueryData(key)[0].status, 'DELIVERED');
  queryClient.clear();
});

test('a receipt cannot create an unloaded queue, append an absent ticket, or cross a branch change', async () => {
  const queryClient = client();
  await applyKdsTicketReceipt(queryClient, 'kitchen', ticket('a', 'READY'));
  assert.equal(queryClient.getQueryData(key), undefined);
  const other = [ticket('other')];
  queryClient.setQueryData(key, other);
  await applyKdsTicketReceipt(queryClient, 'kitchen', ticket('a', 'READY'));
  assert.equal(queryClient.getQueryData(key), other);
  const newBranch = [{ ...ticket('a'), branchId: 'branch-b' }];
  const cancel = queryClient.cancelQueries.bind(queryClient);
  queryClient.cancelQueries = async filters => {
    await cancel(filters);
    queryClient.clear();
    queryClient.setQueryData(key, newBranch);
  };
  await applyKdsTicketReceipt(queryClient, 'kitchen', ticket('a', 'READY'));
  assert.equal(queryClient.getQueryData(key), newBranch);
  queryClient.clear();
});

test('a late item receipt preserves another cook\'s completed item even when the parent timestamp did not change', async () => {
  const queryClient = client();
  const item = (id, status) => ({ id, orderItemId: id, orderItem: { id, status } });
  const parent = { ...ticket('a'), updatedAt: '2026-10-16T12:00:00Z' };
  queryClient.setQueryData(key, [{ ...parent, items: [item('ours', 'IN_PREPARATION'), item('theirs', 'READY'), item('cancelled', 'CANCELLED')] }]);
  await applyKdsTicketReceipt(queryClient, 'kitchen', { ...parent, items: [item('ours', 'READY'), item('theirs', 'IN_PREPARATION'), item('cancelled', 'IN_PREPARATION')] });
  assert.deepEqual(queryClient.getQueryData(key)[0].items.map(entry => entry.orderItem.status), ['READY', 'READY', 'CANCELLED']);
  queryClient.clear();
});
