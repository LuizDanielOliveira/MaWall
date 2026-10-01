import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import * as apiModule from './api.ts';
import { React, act, deferred, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: window.sessionStorage });
const store = { slug: 'design', tenantRef: 'adversarial-network', capabilities: { customerLogin: true } };
const profile = { customerContextRef: 'account:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2', name: 'Cliente', phoneMasked: '***1234', since: '2026-09-30T12:00:00Z', preferredBranchSlug: null, loyalty: null, addresses: [] };
const session = { ...profile, token: 'verified-access-proof-1234', persistent: true, csrfToken: 'c'.repeat(43), sessionExpiresAt: new Date(Date.now() + 900_000).toISOString() };
function harness(api: object) {
  const hook = loadComponent(fileURLToPath(new URL('./state/customer-session.ts', import.meta.url)), { '../api-customer': { apiCustomer: api }, '../api': apiModule });
  let value: any;
  const Component = () => { value = hook.useCustomerSession(store); return React.createElement('p', null, value.account?.customerContextRef ?? 'visitor'); };
  return { Component, get: () => value };
}

for (const status of [401, 403]) test(`persistent logout HTTP ${status} never claims revocation of a surviving HttpOnly cookie`, async () => {
  sessionStorage.clear(); let calls = 0;
  const state = harness({ logoutSession: async () => { calls++; throw new apiModule.ShopError(status, 'csrf/origin refused before revocation'); }, logout: async () => { throw new Error('cookie logout must not silently downgrade to bearer'); } });
  const screen = await mount(state.Component, {});
  try {
    await act(async () => state.get().setAccount(session));
    await act(async () => assert.rejects(state.get().logout()));
    assert.equal(calls, 1);
    assert.equal(state.get().account.token, session.token);
  } finally { await screen.unmount(); sessionStorage.clear(); }
});

test('a successful logout wins over an already pending persistent refresh', async () => {
  sessionStorage.clear(); const pending = deferred(); let refreshes = 0;
  const state = harness({ refreshSession: () => { refreshes++; return pending.promise; }, me: async () => profile, logoutSession: async () => undefined });
  const screen = await mount(state.Component, {});
  try {
    await act(async () => state.get().setAccount(session));
    await act(async () => state.get().expireAccount());
    assert.equal(refreshes, 1); assert.equal(state.get().loading, true);
    await act(async () => state.get().logout());
    assert.equal(state.get().account, null);
    await act(async () => pending.resolve({ ...session, token: 'late-access-proof-1234' }));
    assert.equal(state.get().account, null);
    assert.equal(sessionStorage.length, 0);
  } finally { await screen.unmount(); sessionStorage.clear(); }
});
