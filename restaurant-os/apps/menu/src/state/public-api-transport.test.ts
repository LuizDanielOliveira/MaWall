import assert from 'node:assert/strict';
import test from 'node:test';

import { api } from '../api.ts';

test('GET não força preflight e POST envia snapshot/UUID sem reserializar', async () => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ input: string; init: RequestInit }> = [];
  const id = '927d0d79-664d-4af2-b730-21c716f7246e';
  const snapshot = `{"clientRequestId":"${id}","elapsedMs":123,"items":[]}`;

  globalThis.fetch = (async (input, init = {}) => {
    requests.push({ input: String(input), init });
    const status = String(input).endsWith('/status');
    return new Response(
      JSON.stringify(
        status
          ? {
              open: true,
              reason: 'weekly_schedule',
              nextOpenAt: null,
              serverNow: '2026-08-12T12:00:00.000Z',
              staleAfter: '2026-08-12T12:00:25.000Z',
            }
          : {
              trackingToken: 't'.repeat(43),
              status: 'PENDING_REVIEW',
              totalCents: 1_000,
            },
      ),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  }) as typeof fetch;

  try {
    await api.status('cantina');
    await api.placeOrderSnapshot('cantina', snapshot, id);
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(requests.length, 2);
  const getHeaders = new Headers(requests[0].init.headers);
  assert.equal(requests[0].init.method, undefined);
  assert.equal(getHeaders.get('accept'), 'application/json');
  assert.equal(getHeaders.get('content-type'), null);

  const postHeaders = new Headers(requests[1].init.headers);
  assert.equal(requests[1].init.method, 'POST');
  assert.equal(requests[1].init.body, snapshot);
  assert.equal(postHeaders.get('idempotency-key'), id);
  assert.equal(postHeaders.get('content-type'), 'application/json');
  assert.equal(JSON.parse(String(requests[1].init.body)).clientRequestId, id);
});

test('cancel e um POST token-scoped, com chave idempotente e sem corpo', async () => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ input: string; init: RequestInit }> = [];
  const key = '3f1cf9a0-52ce-4f6c-9b6e-51e3a1f0b070';

  globalThis.fetch = (async (input, init = {}) => {
    requests.push({ input: String(input), init });
    return new Response(JSON.stringify({ status: 'CANCELADO' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const result = await api.cancel('cantina', 'Tok3n-Original', key);
    // O schema fechado ja validou o corpo; aqui provamos a projecao.
    assert.deepEqual(result, { status: 'CANCELADO' });
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(requests.length, 1);
  // A rota e a do servico (`POST /s/:slug/t/:token/cancel`), com o token na
  // CAIXA original: baixar a caixa o invalidaria no servidor.
  assert.match(requests[0].input, /\/s\/cantina\/t\/Tok3n-Original\/cancel$/);
  const headers = new Headers(requests[0].init.headers);
  assert.equal(requests[0].init.method, 'POST');
  // Sem corpo: a posse do token E o comando. E sem corpo, sem content-type —
  // o preflight nao ganha um motivo novo.
  assert.equal(requests[0].init.body, undefined);
  assert.equal(headers.get('content-type'), null);
  assert.equal(headers.get('idempotency-key'), key);
});
