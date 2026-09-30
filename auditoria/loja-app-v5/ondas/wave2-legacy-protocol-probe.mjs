import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { api, ShopError, SHOP_REFUSED } from '../../../restaurant-os/apps/menu/src/api.ts';
import { hasServerVerdict } from '../../../restaurant-os/apps/menu/src/state/checkout-failure.ts';
import {
  createOrderTransaction, markAttempt, markUnknown, markRejected,
  writeOrderTransaction, readOrderTransaction,
} from '../../../restaurant-os/apps/menu/src/state/public-order-transaction.ts';

// Ensaio do transporte e journal REAIS. A classificacao reproduz o catch
// congelado do App; o teste confirma seus predicados antes de usa-los.
const app = await readFile(new URL('../../../restaurant-os/apps/menu/src/App.tsx', import.meta.url), 'utf8');
for (const predicate of ['!hasServerVerdict(caught)', 'caught.status >= 500', 'caught.kind === "malformed"', 'caught.kind === "unavailable"', 'caught.status === SHOP_REFUSED']) {
  assert.ok(app.includes(predicate), `catch legado mudou: ${predicate}`);
}
const cases = [
  { name: 'protocol guard Nest', status: 503, body: { message: 'Chamador incompativel' }, preserved: true },
  { name: 'upstream 403 sem code', status: 403, body: { message: 'Forbidden' }, preserved: false },
  { name: 'upstream 429 sem code', status: 429, body: { message: 'Too Many Requests' }, preserved: false },
  { name: 'CSRF guard real code', status: 403, body: { statusCode: 403, code: 'ORIGIN_REQUIRED_UNSIGNED_MUTATION', message: 'Origin required' }, preserved: false },
  { name: 'rate dependency real code', status: 503, body: { statusCode: 503, code: 'RATE_LIMIT_DEPENDENCY_UNAVAILABLE', message: 'Unavailable' }, preserved: false },
];
let current;
const server = createServer((req, res) => {
  assert.equal(req.headers['x-public-order-protocol'], undefined);
  res.writeHead(current.status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(current.body));
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
const originalFetch = globalThis.fetch;
// Apenas harness de teste para ligar a URL relativa a este servidor local.
globalThis.fetch = (input, init) => originalFetch(new URL(String(input), `http://127.0.0.1:${address.port}`), init);
const results = [];
try {
  for (current of cases) {
    const values = new Map();
    const storage = { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v), removeItem: (k) => values.delete(k) };
    const id = randomUUID();
    const prepared = await createOrderTransaction((uuid) => ({ clientRequestId: uuid, orderProtocol: 'v5', fulfillment: 'PICKUP', customer: { name: 'Teste', phone: '11999990000' }, items: [{ productId: randomUUID(), quantity: 1 }], honeypot: '', elapsedMs: 5000 }), { id });
    const attempted = markAttempt(markUnknown(prepared));
    assert.ok(writeOrderTransaction('probe', attempted, storage));
    assert.equal(readOrderTransaction('probe', storage)?.id, id);
    let failure;
    try { await api.placeOrderSnapshot('probe', attempted.snapshot, attempted.key); }
    catch (caught) {
      assert.ok(caught instanceof ShopError);
      failure = caught;
      if (!hasServerVerdict(caught) && (caught.status === 0 || caught.status >= 500 || caught.kind === 'malformed' || caught.kind === 'unavailable')) {
        writeOrderTransaction('probe', markUnknown(attempted), storage);
      } else if (caught.status !== SHOP_REFUSED) {
        writeOrderTransaction('probe', markRejected(attempted, caught.status, caught.code), storage);
      }
    }
    assert.ok(failure);
    const retained = readOrderTransaction('probe', storage);
    assert.equal(retained?.id === id, current.preserved);
    if (retained) assert.equal(retained.snapshot, attempted.snapshot);
    results.push({ scenario: current.name, status: failure.status, kind: failure.kind, code: failure.code, hasServerVerdict: hasServerVerdict(failure), uuidAndSnapshotPreserved: !!retained });
  }
  process.stdout.write(JSON.stringify({ boundary: 'local HTTP, frozen API/parser/journal; equivalent frozen App catch, no browser DOM or upstream configuration proof', results }, null, 2) + '\n');
} finally {
  globalThis.fetch = originalFetch;
  await new Promise((resolve) => server.close(resolve));
}
