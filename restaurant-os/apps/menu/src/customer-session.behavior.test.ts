import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import * as apiModule from './api.ts';
import { React, act, deferred, loadComponent, mount } from '../../web/src/lib/test-support/component-harness.mjs';

Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: window.sessionStorage });
const token = 'verified-session-proof-0001';
const profile = { customerContextRef: 'account:v1:857c0768-4135-480e-b9c6-f4b57b6ccaf2', name: 'Cliente', phoneMasked: '***1234', since: '2026-09-30T12:00:00Z', preferredBranchSlug: null, loyalty: null, addresses: [] };
const store = { slug: 'design', tenantRef: 'network-a', capabilities: { customerLogin: true } };

test('a reopened browser restores from scoped cookie without a stored access token or profile', async () => {
  sessionStorage.clear(); const ref = 'a'.repeat(22); const csrf = 'c'.repeat(43); let rotations = 0;
  window.document.cookie = `mw_customer_csrf_${ref}=${csrf}; Path=/`;
  const state = harness({ refreshSession: async (_slug: string, proof: string) => { rotations++; assert.equal(proof, csrf); return { ...profile, token, persistent: true, csrfToken: csrf, sessionExpiresAt: new Date(Date.now() + 900_000).toISOString() }; }, me: async () => ({ ...profile, phone: '+5511987654321' }) });
  const screen = await mount(state.Component, { value: { ...store, tenantRef: ref } });
  try { assert.equal(rotations, 1); assert.equal(state.get().account.token, token); assert.equal(state.get().account.phone, '+5511987654321'); assert.equal(sessionStorage.length, 0); }
  finally { await screen.unmount(); window.document.cookie = `mw_customer_csrf_${ref}=; Max-Age=0; Path=/`; }
});

test('key rotation restores only from public verification scopes and logout revokes cookie authority', async () => {
  sessionStorage.clear(); const previous = 'b'.repeat(22); const csrf = 'c'.repeat(43); let revoked = false;
  window.document.cookie = `mw_customer_csrf_${previous}=${csrf}; Path=/`;
  const state = harness({ refreshSession: async () => ({ ...profile, token, persistent: true, csrfToken: csrf, sessionExpiresAt: new Date(Date.now() + 900_000).toISOString() }), me: async () => profile, logoutSession: async (_slug: string, proof: string) => { assert.equal(proof, csrf); revoked = true; } });
  const screen = await mount(state.Component, { value: { ...store, tenantRef: 'd'.repeat(22), customerSessionTenantRefs: [previous] } });
  try { assert.equal(state.get().account.persistent, true); await act(async () => state.get().logout()); assert.equal(revoked, true); assert.equal(state.get().account, null); }
  finally { await screen.unmount(); window.document.cookie = `mw_customer_csrf_${previous}=; Max-Age=0; Path=/`; }
});

function harness(api: object) {
  const hook = loadComponent(fileURLToPath(new URL('./state/customer-session.ts', import.meta.url)), { '../api-customer': { apiCustomer: api }, '../api': apiModule });
  let current: any;
  const Component = ({ value }: any) => { current = hook.useCustomerSession(value); return React.createElement('p', null, current.account?.customerContextRef ?? 'visitor'); };
  return { ...hook, Component, get: () => current };
}

test('disabled account performs no private request and a phone profile never becomes authenticated', async () => {
  sessionStorage.clear(); let reads = 0;
  const state = harness({ me: async () => { reads++; return profile; } }); state.writeCustomerSession('network-a', token);
  const screen = await mount(state.Component, { value: { ...store, capabilities: { customerLogin: false } } });
  try { assert.equal(reads, 0); assert.equal(state.get().account, null); assert.equal(state.get().loading, false); }
  finally { await screen.unmount(); sessionStorage.clear(); }
});

test('reload validates the opaque proof with me; a revoked session is cleared instead of locally accepted', async () => {
  sessionStorage.clear(); let reject = false; const calls: unknown[][] = [];
  const state = harness({ me: async (...args: unknown[]) => { calls.push(args); if (reject) throw new apiModule.ShopError(401, 'expired'); return profile; } });
  state.writeCustomerSession('network-a', token);
  let screen = await mount(state.Component, { value: store });
  try { assert.equal(state.get().account.token, token); assert.equal(calls[0][0], 'design'); assert.equal(calls[0][1], token); assert.equal(sessionStorage.length, 1); assert.equal(sessionStorage.getItem(sessionStorage.key(0)!), token); }
  finally { await screen.unmount(); }
  reject = true; screen = await mount(state.Component, { value: store });
  try { assert.equal(state.get().account, null); assert.equal(state.readCustomerSession('network-a'), null); }
  finally { await screen.unmount(); sessionStorage.clear(); }
});

test('late restore cannot overwrite a fresh login or resurrect a cleared session', async () => {
  sessionStorage.clear(); const pending = deferred();
  const state = harness({ me: () => pending.promise }); state.writeCustomerSession('network-a', token);
  const screen = await mount(state.Component, { value: store });
  try {
    await act(async () => state.get().setAccount({ ...profile, token: 'new-verified-session-proof' }));
    await act(async () => pending.resolve({ ...profile, name: 'Old restore' }));
    assert.equal(state.get().account.token, 'new-verified-session-proof'); assert.equal(state.get().account.name, 'Cliente');
    await act(async () => state.get().setAccount(null)); assert.equal(state.readCustomerSession('network-a'), null);
  } finally { await screen.unmount(); sessionStorage.clear(); }
});

test('logout revokes before clearing local proof and cannot clear a newer login', async () => {
  sessionStorage.clear(); const pending = deferred(); let revoked: string | null = null;
  const state = harness({ me: async () => profile, logout: async (_slug: string, proof: string) => { revoked = proof; await pending.promise; } }); state.writeCustomerSession('network-a', token);
  const screen = await mount(state.Component, { value: store });
  try {
    let finishing: Promise<void>; await act(async () => { finishing = state.get().logout(); }); assert.equal(revoked, token); assert.equal(state.get().account.token, token);
    await act(async () => state.get().setAccount({ ...profile, token: 'new-verified-session-proof' }));
    await act(async () => { pending.resolve(); await finishing!; }); assert.equal(state.get().account.token, 'new-verified-session-proof');
  } finally { await screen.unmount(); sessionStorage.clear(); }
});

test('changing tenant cannot render the previous private account while restoring the next scope', async () => {
  sessionStorage.clear(); const state = harness({ me: async () => profile }); state.writeCustomerSession('network-a', token);
  const screen = await mount(state.Component, { value: store });
  try { assert.equal(state.get().account.customerContextRef, profile.customerContextRef); await screen.render({ value: { ...store, tenantRef: 'network-b', slug: 'other' } }); assert.equal(state.get().account, null); }
  finally { await screen.unmount(); sessionStorage.clear(); }
});

test('logout clears an already revoked proof but a network failure keeps the recoverable session', async () => {
  for (const status of [401, 0]) {
    sessionStorage.clear(); const state = harness({ me: async () => profile, logout: async () => { throw new apiModule.ShopError(status, 'failed'); } }); state.writeCustomerSession('network-a', token);
    const screen = await mount(state.Component, { value: store });
    try { await act(async () => { if (status === 401) await state.get().logout(); else await assert.rejects(state.get().logout()); }); assert.equal(state.get().account?.token ?? null, status === 401 ? null : token); }
    finally { await screen.unmount(); sessionStorage.clear(); }
  }
});

test('failed restoration stays blocked until retry succeeds or visitor is explicitly chosen', async () => {
  sessionStorage.clear(); let failed = true;
  const state = harness({ me: async () => { if (failed) throw new apiModule.ShopError(503, 'unavailable'); return profile; } }); state.writeCustomerSession('network-a', token);
  const screen = await mount(state.Component, { value: store });
  try {
    assert.equal(state.get().account, null); assert.equal(state.get().restoreIssue, 'unavailable'); assert.equal(state.readCustomerSession('network-a'), token);
    failed = false; await act(async () => state.get().retryRestore()); assert.equal(state.get().account.token, token); assert.equal(state.get().restoreIssue, null);
    await screen.unmount(); failed = true;
    const again = await mount(state.Component, { value: store });
    try { assert.equal(state.get().restoreIssue, 'unavailable'); await act(async () => state.get().continueAsVisitor()); assert.equal(state.get().account, null); assert.equal(state.get().restoreIssue, null); assert.equal(state.readCustomerSession('network-a'), null); }
    finally { await again.unmount(); }
  } finally { sessionStorage.clear(); }
});

test('an expired order session keeps its explicit decision after reload without storing private data', async () => {
  sessionStorage.clear(); const state = harness({ me: async () => profile }); state.writeCustomerSession('network-a', token);
  const screen = await mount(state.Component, { value: store });
  await act(async () => state.get().expireAccount());
  assert.equal(state.get().restoreIssue, 'expired'); assert.equal(state.readCustomerSession('network-a'), null);
  assert.equal(sessionStorage.length, 1); assert.equal(sessionStorage.getItem(sessionStorage.key(0)!), '1');
  await screen.unmount();
  const restored = await mount(state.Component, { value: store });
  try { assert.equal(state.get().restoreIssue, 'expired'); assert.equal(state.get().account, null); await act(async () => state.get().continueAsVisitor()); assert.equal(state.get().restoreIssue, null); assert.equal(sessionStorage.length, 0); }
  finally { await restored.unmount(); sessionStorage.clear(); }
});
