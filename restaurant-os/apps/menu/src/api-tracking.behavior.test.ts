import assert from 'node:assert/strict';
import test from 'node:test';
import { api } from './api.ts';

const tracked = {
  journeyStep: 'EM_PREPARO', promisedWindow: null, totalCents: 2500,
  placedAt: '2026-09-30T12:00:00.000Z', fulfillment: 'PICKUP',
  serverNow: '2026-09-30T12:01:00.000Z', rejectReason: null,
  paymentStatus: 'PAID',
};

test('tracking opts into the v5 representation using the existing read transport and accepts legacy rollback', async () => {
  const original = globalThis.fetch;
  const reads: Array<{url: string; init: RequestInit}> = [];
  let response: object = { ...tracked, serviceMode: 'TABLE', tableLabel: 'Mesa 7' };
  globalThis.fetch = (async (url, init = {}) => {
    reads.push({ url: String(url), init });
    return new Response(JSON.stringify(response), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    assert.deepEqual(await api.track('filial/um', 'token?opaque'), response);
    response = tracked;
    assert.deepEqual(await api.track('filial/um', 'token?opaque'), tracked);
    assert.equal(reads.length, 2);
    for (const read of reads) {
      assert.ok(read.url.endsWith('/s/filial%2Fum/t/token%3Fopaque?view=v5'));
      assert.equal(read.init.method ?? 'GET', 'GET');
      assert.equal(read.init.credentials, 'omit');
      assert.equal(read.init.body, undefined);
      assert.equal(new Headers(read.init.headers).get('Authorization'), null);
      assert.equal(new Headers(read.init.headers).get('Idempotency-Key'), null);
    }
  } finally { globalThis.fetch = original; }
});

test('v5 tracking keeps the closed runtime projection and does not retry an invalid body', async () => {
  const original = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls++;
    return new Response(JSON.stringify({ ...tracked, customerPhone: '+5511999999999' }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  try {
    await assert.rejects(api.track('filial', 'token'));
    assert.equal(calls, 1);
  } finally { globalThis.fetch = original; }
});
