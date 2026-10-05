import assert from 'node:assert/strict';
import test from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { JSDOM } from 'jsdom';
import { loadCompiledFixture } from './testing/compiled-fixture.mjs';

// Real page, helper and verdict; QueryObserver supplies the real query states.
// SSR deliberately does not mount timers, sockets, WebGL or mutations. Leaf
// chrome is replaced by inert renderers; this proves presentation, not browser
// animation/frame rates, authorization endpoints or commercial mutations.
let snapshots = new Map(), allowed = true;
const queryOptions = [];
const h = React.createElement;
const failNetwork = () => assert.fail('presentation fixture must not execute a network/mutation action');
const nothing = () => null;
const field = ({ children }) => h('div', null, children);
const pendingDetail = { data: undefined, isError: false, isLoading: false, isSuccess: false, dataUpdatedAt: 0, errorUpdatedAt: 0 };
const { PlatformAccountsPage } = await loadCompiledFixture(new URL('../pages/PlatformAccountsPage.tsx', import.meta.url), {
  overrides: {
    '@tanstack/react-query': {
      useQuery: options => { queryOptions.push(options); return snapshots.get(options.queryKey[0]) ?? pendingDetail; },
      useQueries: () => [],
      useMutation: () => ({ mutate: failNetwork, mutateAsync: failNetwork, isPending: false, error: null, reset() {} }),
      useQueryClient: () => ({ invalidateQueries: failNetwork }),
    },
    '../auth/use-auth': { useAuth: () => ({ token: 'fixture-only', user: { id: 'operator', name: 'Operator', isSuperAdmin: allowed } }) },
    '../app/use-effective-feature-flags': { useEffectiveFeatureFlags: () => ({ releaseCapabilities: {} }) },
    '../lib/effective-feature-flags': { releaseCapabilityQueryPolicy: () => 'mount' },
    '../lib/api': { api: new Proxy({}, { get: () => failNetwork }), ApiError: class extends Error {} },
    '../lib/config': { config: { apiUrl: 'http://fixture.invalid' } },
    '../ui/dialog-lifecycle': { useDialogLifecycle() {} },
    '../components/platform/BackgroundJobsDeadLetterPanel': { BackgroundJobsDeadLetterPanel: nothing },
    '../components/help/StandaloneHelpEntry': { StandaloneHelpEntry: nothing },
    '../components/platform/PlatformTenantPanels': {
      PlatformTenantBillingPanel: nothing, PlatformTenantImpactPanel: nothing,
      PlatformTenantIntegrationPanel: nothing, PlatformTenantOnboardingPanel: nothing, PlatformTenantPlanPanel: nothing,
    },
    '../components/platform/PlatformTenantIfoodOrdersPanel': { PlatformTenantIfoodOrdersPanel: nothing },
    'react-i18next': { useTranslation: () => ({ t: (key, options) => options?.count === undefined ? key : `${key}:${options.count}`, i18n: { language: 'en-US' } }) },
    '../ui/components': {
      Badge: field, Field: field,
      Button: ({ children, disabled }) => h('button', { disabled }, children),
      Input: () => h('input', { readOnly: true }), Textarea: () => h('textarea', { readOnly: true }),
      Toggle: nothing, Modal: nothing, ConfirmDialog: nothing,
      RealtimeStatus: ({ state, label }) => h('span', { 'data-realtime-state': state }, label),
      MetricCard: ({ label, value }) => h('div', { className: 'ds-metric', 'data-label': label }, value),
      Skeleton: () => h('span', { className: 'ds-skeleton', 'aria-hidden': true }),
      EmptyState: ({ title }) => h('div', { className: 'fixture-empty' }, title),
      useToast: () => ({ success: failNetwork, error: failNetwork }),
    },
  },
});
function deferred() {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const data = {
  'platform-tenants': [],
  'platform-overview': { tenants: 0, users: 0, branches: 0, openSessions: 0, openRegisters: 0 },
  'platform-background-dead-letter-summary': { total: 0, awaitingHumanGroups: 0, scanExhausted: true, automatic: { enabled: false } },
};
function setup(t) {
  const previousWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { location: { pathname: '/platform' } } });
  allowed = true; queryOptions.length = 0;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, networkMode: 'always' } } });
  const reads = new Map(Object.keys(data).map(key => {
    const calls = [];
    const observer = new QueryObserver(client, { queryKey: [key], queryFn: () => { const call = deferred(); calls.push(call); return call.promise; } });
    const unsubscribe = observer.subscribe(() => {});
    return [key, { calls, observer, unsubscribe }];
  }));
  t.after(async () => {
    for (const read of reads.values()) { read.unsubscribe(); read.observer.destroy(); }
    await client.cancelQueries(); client.clear(); snapshots = new Map();
    if (previousWindow) Object.defineProperty(globalThis, 'window', previousWindow); else delete globalThis.window;
  });
  function render() {
    snapshots = new Map([...reads].map(([key, { observer }]) => [key, observer.getCurrentResult()]));
    const dom = new JSDOM(renderToStaticMarkup(h(PlatformAccountsPage)));
    return dom;
  }
  return { reads, render, client };
}
const errors = {
  'platform-tenants': '.pc-clients-list .pc-clients-error',
  'platform-overview': '.pc-kpis-error',
  'platform-background-dead-letter-summary': '#pc-action-zone .pc-clients-error',
};
for (const failedKey of Object.keys(data)) {
  test(`actual page keeps ${failedKey} failure through retry/cancel until confirmed success`, async t => {
    const { reads, render, client } = setup(t);
    const firstDom = render();
    try {
      assert.ok(firstDom.window.document.querySelectorAll('.ds-skeleton').length >= 9);
      assert.equal(firstDom.window.document.querySelector('.pc-kpis').getAttribute('aria-busy'), 'true');
      assert.equal(firstDom.window.document.querySelector('.pc-clients-count').textContent, '—');
      assert.match(firstDom.window.document.querySelector('.pc-verdict').textContent, /verdict\.reading/);
    } finally { firstDom.window.close(); }
    const completions = [];
    for (const [key, read] of reads) {
      completions.push(read.observer.refetch());
      if (key === failedKey) read.calls[0].reject(new Error('Service unavailable'));
      else read.calls[0].resolve(data[key]);
    }
    await Promise.all(completions);
    const read = reads.get(failedKey);
    function assertKnownFailure() {
      const dom = render();
      try {
        const document = dom.window.document;
        assert.ok(document.querySelector(errors[failedKey]), 'actual error region persists');
        assert.equal(document.querySelectorAll('.ds-skeleton').length, 0, 'retry does not remount pulsing skeletons');
        assert.match(document.querySelector('.pc-verdict').textContent, /verdict\.unreadable/);
        assert.doesNotMatch(document.querySelector('.pc-verdict').textContent, /verdict\.factNothing|verdict\.calm/);
        if (failedKey === 'platform-tenants') {
          assert.equal(document.querySelector('.pc-clients-count').textContent, '—');
          assert.equal(document.querySelector('.pc-clients-list .fixture-empty'), null);
        }
        if (failedKey === 'platform-overview') assert.equal(document.querySelector('.pc-kpis').getAttribute('aria-busy'), 'false');
        if (failedKey === 'platform-background-dead-letter-summary') assert.equal(document.querySelector('.pc-queue-calm'), null);
      } finally { dom.window.close(); }
    }
    assertKnownFailure();
    const retry = read.observer.refetch(); assertKnownFailure();
    assert.equal(read.observer.getCurrentResult().isError, false, 'cover the actual pending-retry hole');
    await client.cancelQueries({ queryKey: [failedKey], exact: true }); await retry; assertKnownFailure();
    const recovery = read.observer.refetch(); assertKnownFailure();
    read.calls[2].resolve(data[failedKey]); await recovery;
    const recoveredDom = render();
    try {
      const document = recoveredDom.window.document;
      assert.equal(document.querySelector(errors[failedKey]), null);
      assert.equal(document.querySelectorAll('.ds-skeleton').length, 0);
      assert.match(document.querySelector('.pc-verdict').textContent, /verdict\.calm/);
      assert.ok(document.querySelector('.pc-clients-list .fixture-empty'), 'a confirmed empty account list is now allowed');
    } finally { recoveredDom.window.close(); }
  });
}
test('actual page keeps the existing denied console and disables all reads without the super-admin grant', async t => {
  const { render } = setup(t); allowed = false;
  const dom = render();
  try {
    assert.ok(dom.window.document.querySelector('.pc-denied'));
    assert.equal(dom.window.document.querySelector('.pc-shell'), null);
    assert.ok(queryOptions.length >= 4);
    assert.ok(queryOptions.every(options => options.enabled === false));
  } finally { dom.window.close(); }
});
