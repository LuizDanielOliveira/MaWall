import assert from 'node:assert/strict';
import test from 'node:test';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { loadCompiledFixture } from './testing/compiled-fixture.mjs';

const { platformReadPresentation } = await loadCompiledFixture(new URL('./platform-read-presentation.ts', import.meta.url));
const { platformOverviewVerdict } = await loadCompiledFixture(new URL('./platform-overview-verdict.ts', import.meta.url));

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
function setup(t, key) {
  const calls = [];
  const queryFn = () => { const call = deferred(); calls.push(call); return call.promise; };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, networkMode: 'always' } } });
  const options = queryKey => ({ queryKey, queryFn });
  const observer = new QueryObserver(client, options(key));
  const observations = [];
  const unsubscribe = observer.subscribe(value => observations.push({ status: value.status, fetchStatus: value.fetchStatus, presentation: platformReadPresentation(value) }));
  t.after(async () => { unsubscribe(); observer.destroy(); await client.cancelQueries(); client.clear(); });
  return { client, observer, calls, options, observations };
}
function projection(observer, expected) {
  const result = observer.getCurrentResult();
  const before = { data: result.data, error: result.error, status: result.status, fetchStatus: result.fetchStatus, dataUpdatedAt: result.dataUpdatedAt, errorUpdatedAt: result.errorUpdatedAt };
  assert.deepEqual(platformReadPresentation(result), expected);
  for (const [name, value] of Object.entries(before)) assert.equal(result[name], value, `presentation never changes ${name}`);
  return result;
}

test('real QueryObserver preserves the known 503 throughout a pending retry and clears it only on success', async t => {
  const { observer, calls } = setup(t, ['accounts']);
  assert.equal(calls.length, 1);
  assert.equal(projection(observer, { failed: false, loading: true }).isLoading, true);
  const first = observer.refetch();
  calls[0].reject(Object.assign(new Error('Service unavailable'), { status: 503 }));
  await first;
  const failed = projection(observer, { failed: true, loading: false });
  assert.equal(failed.isError, true);
  assert.ok(failed.errorUpdatedAt > 0);
  const retry = observer.refetch();
  assert.equal(calls.length, 2);
  const pending = projection(observer, { failed: true, loading: false });
  assert.equal(pending.status, 'pending', 'the actual query clears error status while retrying without data');
  assert.equal(pending.isLoading, true);
  assert.equal(pending.isError, false);
  assert.equal(pending.errorUpdatedAt, failed.errorUpdatedAt);
  calls[1].reject(Object.assign(new Error('Still unavailable'), { status: 503 }));
  await retry;
  projection(observer, { failed: true, loading: false });
  const recovery = observer.refetch();
  projection(observer, { failed: true, loading: false });
  calls[2].resolve([{ id: 'account-one' }]);
  await recovery;
  const success = projection(observer, { failed: false, loading: false });
  assert.equal(success.isSuccess, true);
  assert.deepEqual(success.data, [{ id: 'account-one' }]);
  assert.ok(success.dataUpdatedAt > 0);
  assert.ok(success.errorUpdatedAt > 0, 'success overrides retained error history, not a cleared timestamp assumption');
});

test('cached data stays present during refetch failure and recovery without an initial-loading skeleton', async t => {
  const { observer, calls } = setup(t, ['cached-accounts']);
  const first = observer.refetch();
  calls[0].resolve([{ id: 'cached' }]);
  await first;
  const cached = observer.getCurrentResult().data;
  const refetch = observer.refetch();
  assert.equal(projection(observer, { failed: false, loading: false }).data, cached);
  calls[1].reject(Object.assign(new Error('Service unavailable'), { status: 503 }));
  await refetch;
  assert.equal(projection(observer, { failed: true, loading: false }).data, cached);
  const recovery = observer.refetch();
  assert.equal(projection(observer, { failed: true, loading: false }).data, cached);
  calls[2].resolve([{ id: 'new' }]);
  await recovery;
  assert.deepEqual(projection(observer, { failed: false, loading: false }).data, [{ id: 'new' }]);
});

test('changing query key and explicit query reset start independent unread loading states', async t => {
  const { observer, calls, options, client } = setup(t, ['branch-a']);
  const first = observer.refetch();
  calls[0].reject(Object.assign(new Error('Branch A unavailable'), { status: 503 }));
  await first;
  projection(observer, { failed: true, loading: false });
  observer.setOptions(options(['branch-b']));
  const fresh = projection(observer, { failed: false, loading: true });
  assert.equal(fresh.errorUpdatedAt, 0);
  assert.equal(fresh.dataUpdatedAt, 0);
  const second = observer.refetch();
  calls[1].reject(Object.assign(new Error('Branch B unavailable'), { status: 503 }));
  await second;
  projection(observer, { failed: true, loading: false });
  const reset = client.resetQueries({ queryKey: ['branch-b'], exact: true });
  const resetState = projection(observer, { failed: false, loading: true });
  assert.equal(resetState.errorUpdatedAt, 0);
  assert.equal(resetState.dataUpdatedAt, 0);
  calls[2].resolve([]);
  await reset;
  assert.deepEqual(projection(observer, { failed: false, loading: false }).data, []);
  assert.equal(client.getQueryState(['branch-a']).status, 'error', 'reset is scoped to its own query key');
});

test('cancelled retry restores the known unread error and ignores a late success from the aborted request', async t => {
  const { observer, calls, client } = setup(t, ['cancel-unread']);
  const first = observer.refetch();
  calls[0].reject(new Error('Known unavailable'));
  await first;
  const failed = observer.getCurrentResult();
  const retry = observer.refetch();
  projection(observer, { failed: true, loading: false });
  await client.cancelQueries({ queryKey: ['cancel-unread'], exact: true });
  await retry;
  const cancelled = projection(observer, { failed: true, loading: false });
  assert.equal(cancelled.error, failed.error);
  assert.equal(cancelled.errorUpdatedAt, failed.errorUpdatedAt);
  assert.equal(cancelled.fetchStatus, 'idle');
  calls[1].resolve([{ id: 'too-late' }]);
  await Promise.resolve(); await Promise.resolve();
  assert.equal(projection(observer, { failed: true, loading: false }).data, undefined);
  const recovery = observer.refetch();
  calls[2].resolve([]);
  await recovery;
  projection(observer, { failed: false, loading: false });
});

test('cancelled cached refetch preserves its successful value, while a later error is not hidden by that success', async t => {
  const { observer, calls, client } = setup(t, ['cancel-cached']);
  const first = observer.refetch(); calls[0].resolve([{ id: 'confirmed' }]); await first;
  const cached = observer.getCurrentResult().data;
  const cancelledFetch = observer.refetch();
  await client.cancelQueries({ queryKey: ['cancel-cached'], exact: true });
  await cancelledFetch;
  assert.equal(projection(observer, { failed: false, loading: false }).data, cached);
  const failingFetch = observer.refetch(); calls[2].reject(new Error('Later outage')); await failingFetch;
  assert.equal(projection(observer, { failed: true, loading: false }).data, cached);
  const cancelledRetry = observer.refetch();
  await client.cancelQueries({ queryKey: ['cancel-cached'], exact: true }); await cancelledRetry;
  assert.equal(projection(observer, { failed: true, loading: false }).data, cached);
  assert.equal(observer.getCurrentResult().error.message, 'Later outage');
});

test('error-success-error never turns a known outage into a healthy summary while its retry is pending', async t => {
  const { observer, calls } = setup(t, ['verdict-sequence']);
  const summary = { total: 0, awaitingHumanGroups: 0, scanExhausted: true, automatic: { enabled: false } };
  const verdict = commercialAttention => {
    const read = platformReadPresentation(observer.getCurrentResult());
    return platformOverviewVerdict({ commercialAttention, readFailed: read.failed, readPending: read.loading, deadLetter: summary });
  };
  assert.equal(verdict(0).key, 'reading');
  const first = observer.refetch(); calls[0].reject(new Error('First error')); await first;
  assert.equal(verdict(0).key, 'unreadable');
  const recovery = observer.refetch(); assert.equal(verdict(0).key, 'unreadable');
  calls[1].resolve(summary); await recovery;
  assert.equal(verdict(0).key, 'calm');
  assert.equal(verdict(1).key, 'needsYou', 'commercial attention retains its own precedence after a successful read');
  const failure = observer.refetch(); calls[2].reject(new Error('Second error')); await failure;
  const retry = observer.refetch();
  assert.equal(verdict(0).key, 'unreadable');
  assert.equal(verdict(1).key, 'unreadable', 'an outage outranks even cached commercial/queue data');
  calls[3].reject(new Error('Still down')); await retry;
  assert.equal(verdict(0).key, 'unreadable');
});
