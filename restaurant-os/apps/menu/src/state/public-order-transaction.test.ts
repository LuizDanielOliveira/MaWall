import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ORDER_PREPARED_TTL_MS,
  ORDER_RECOVERY_TTL_MS,
  canonicalJson,
  createOrderTransaction,
  markAttempt,
  markConfirmed,
  markRejected,
  markUnknown,
  readOrderTransaction,
  verifyOrderTransaction,
  withOrderSubmissionLock,
  writeOrderTransaction,
} from './public-order-transaction.ts';

class MemoryStorage {
  readonly values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
  removeItem(key: string) {
    this.values.delete(key);
  }
}

const id = '927d0d79-664d-4af2-b730-21c716f7246e';

/**
 * Os testes de fallback precisam do caminho SEM Web Locks. O Node novo expoe
 * navigator.locks e tomaria o caminho de browser, deixando o lease sem prova
 * — entao o navigator some durante o teste e volta no finally.
 */
async function withoutWebLocks<T>(run: () => Promise<T>): Promise<T> {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: undefined,
  });
  try {
    return await run();
  } finally {
    if (descriptor) {
      Object.defineProperty(globalThis, 'navigator', descriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
  }
}

test('canonico ignora ordem de chaves, preserva arrays e rejeita numero invalido', () => {
  assert.equal(
    canonicalJson({ z: 1, a: { c: 3, b: [2, 1] }, omitted: undefined }),
    '{"a":{"b":[2,1],"c":3},"z":1}',
  );
  assert.throws(() => canonicalJson({ value: Number.POSITIVE_INFINITY }));
  const cyclic: unknown[] = [];
  cyclic.push(cyclic);
  assert.throws(() => canonicalJson(cyclic), /cyclic/);
});

test('uma unica UUID fica no envelope, header e snapshot congelado', async () => {
  const transaction = await createOrderTransaction(
    (clientRequestId) => ({
      items: [{ productId: 'b', quantity: 1 }],
      clientRequestId,
    }),
    { id, now: 1_000 },
  );
  assert.equal(transaction.id, id);
  assert.equal(transaction.key, id);
  assert.equal(JSON.parse(transaction.snapshot).clientRequestId, id);
  assert.equal(transaction.payloadHash.length, 64);
  assert.equal(await verifyOrderTransaction(transaction), true);

  const unknown = markUnknown(transaction, 2_000);
  assert.equal(unknown.snapshot, transaction.snapshot);
  assert.equal(unknown.key, transaction.key);
  assert.equal(unknown.payloadHash, transaction.payloadHash);
});

test('o cliente recusa UUID que nao seja v4 antes de persistir ou enviar', async () => {
  await assert.rejects(
    createOrderTransaction(
      (clientRequestId) => ({ clientRequestId, items: [] }),
      { id: '018f3f11-98dc-7b44-8d9f-63f3c587b606' },
    ),
    /UUID/,
  );
});

test('F5 e outra aba leem os mesmos bytes e a mesma chave enquanto outcome e incerto', async () => {
  const storage = new MemoryStorage();
  const transaction = markUnknown(
    await createOrderTransaction(
      (clientRequestId) => ({ clientRequestId, customerName: 'Ana' }),
      { id, now: 10_000 },
    ),
    10_100,
  );
  writeOrderTransaction('cantina', transaction, storage);
  const reload = readOrderTransaction('cantina', storage, 10_200);
  const duplicateTab = readOrderTransaction('cantina', storage, 10_300);
  assert.deepEqual(reload, transaction);
  assert.deepEqual(duplicateTab, transaction);
});

test('sem persistencia o envio pode falhar fechado antes da rede', async () => {
  const transaction = await createOrderTransaction(
    (clientRequestId) => ({ clientRequestId }),
    { id, now: 10_000 },
  );
  const blocked = new MemoryStorage();
  blocked.setItem = () => {
    throw new DOMException('QuotaExceededError');
  };
  assert.equal(writeOrderTransaction('cantina', transaction, null), false);
  assert.equal(writeOrderTransaction('cantina', transaction, blocked), false);
});

test('fallback sem Web Locks serializa dois submits da mesma aba', async () => {
  await withoutWebLocks(async () => {
    const order: string[] = [];
    let releaseFirst!: () => void;
    let markStarted!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const first = withOrderSubmissionLock('cantina', async () => {
      order.push('first:start');
      markStarted();
      await firstGate;
      order.push('first:end');
    });
    const second = withOrderSubmissionLock('cantina', async () => {
      order.push('second:start');
      order.push('second:end');
    });
    await started;
    assert.deepEqual(order, ['first:start']);
    releaseFirst();
    await Promise.all([first, second]);
    assert.deepEqual(order, [
      'first:start',
      'first:end',
      'second:start',
      'second:end',
    ]);
  });
});

test('fallback cria lease persistente e o remove ao terminar', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = new MemoryStorage();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: storage,
  });
  try {
    await withoutWebLocks(async () => {
      await withOrderSubmissionLock('cantina-lease', async () => {
        assert.equal(
          [...storage.values.keys()].some((key) =>
            key.startsWith('shop:public-order-lock:v1:'),
          ),
          true,
        );
      });
      assert.equal(
        [...storage.values.keys()].some((key) =>
          key.startsWith('shop:public-order-lock:v1:'),
        ),
        false,
      );
    });
  } finally {
    if (descriptor) {
      Object.defineProperty(globalThis, 'localStorage', descriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  }
});

test('storage malformado, adulterado, negativo, fracionario, enorme e expirado falha fechado', async () => {
  const storage = new MemoryStorage();
  const transaction = await createOrderTransaction(
    (clientRequestId) => ({ clientRequestId }),
    { id, now: 20_000 },
  );
  const key = 'shop:public-order:v2:cantina';
  for (const invalid of [
    '{',
    JSON.stringify({ ...transaction, createdAt: -1 }),
    JSON.stringify({ ...transaction, createdAt: 1.5 }),
    JSON.stringify({ ...transaction, snapshot: 'x'.repeat(70_000) }),
  ]) {
    storage.setItem(key, invalid);
    assert.equal(readOrderTransaction('cantina', storage, 20_100), null);
  }
  writeOrderTransaction('cantina', transaction, storage);
  assert.equal(
    readOrderTransaction('cantina', storage, 20_000 + ORDER_PREPARED_TTL_MS),
    null,
  );
});

test('unknown nao expira silenciosamente em 31 min nem com relogio avancado', async () => {
  const storage = new MemoryStorage();
  const prepared = await createOrderTransaction(
    (clientRequestId) => ({
      clientRequestId,
      customerPhone: '11987654321',
      note: 'sem cebola',
    }),
    { id, now: 10_000 },
  );
  const attempted = markAttempt(prepared, 10_100);
  const unknown = markUnknown(attempted, 10_200);
  assert.equal(writeOrderTransaction('cantina', unknown, storage), true);

  for (const now of [
    10_200 + 31 * 60_000,
    10_200 + 2 * 60 * 60_000,
    10_200 + ORDER_RECOVERY_TTL_MS + 1,
  ]) {
    const recovered = readOrderTransaction('cantina', storage, now);
    assert.equal(recovered?.id, id);
    assert.equal(recovered?.outcome.state, 'unknown');
    if (recovered?.outcome.state === 'unknown') {
      assert.equal(recovered.key, id);
      assert.equal(recovered.snapshot, unknown.snapshot);
    }
  }
});

test('snapshot adulterado nao passa pela verificacao criptografica', async () => {
  const transaction = await createOrderTransaction(
    (clientRequestId) => ({ clientRequestId, items: ['a'] }),
    { id, now: 1 },
  );
  assert.equal(
    await verifyOrderTransaction({
      ...transaction,
      snapshot: transaction.snapshot.replace('"a"', '"b"'),
    }),
    false,
  );
  assert.equal(
    markConfirmed(transaction, {
      trackingToken: 't'.repeat(43),
      status: 'PENDING_REVIEW',
      totalCents: 100,
    }).outcome.state,
    'confirmed',
  );
});

test('tombstone confirmado persiste somente a allowlist e nunca o QR Pix', async () => {
  const storage = new MemoryStorage();
  const transaction = await createOrderTransaction(
    (clientRequestId) => ({ clientRequestId }),
    { id, now: 1_000 },
  );
  const response = {
    trackingToken: 't'.repeat(43),
    status: 'PENDING_REVIEW',
    totalCents: 2_500,
    payment: {
      chargeId: 'charge-secret',
      qrCodeText: 'pix-secret',
    },
  };
  const confirmed = markConfirmed(transaction, response, 1_000);
  assert.deepEqual(confirmed.outcome, {
    state: 'confirmed',
    at: 1_000,
    result: {
      trackingToken: 't'.repeat(43),
      status: 'PENDING_REVIEW',
      totalCents: 2_500,
    },
  });
  assert.equal(writeOrderTransaction('cantina', confirmed, storage), true);
  const raw = [...storage.values.values()].join('');
  assert.equal(raw.includes('charge-secret'), false);
  assert.equal(raw.includes('pix-secret'), false);
  assert.deepEqual(readOrderTransaction('cantina', storage, 1_100), confirmed);
});

test('confirmado limpa PII e rejeitado remove o envelope inteiro', async () => {
  const storage = new MemoryStorage();
  const transaction = await createOrderTransaction(
    (clientRequestId) => ({
      clientRequestId,
      customerName: 'Ana',
      customerPhone: '11987654321',
      note: 'portao azul',
    }),
    { id, now: 1_000 },
  );
  const confirmed = markConfirmed(
    transaction,
    {
      trackingToken: 't'.repeat(43),
      status: 'PENDING_REVIEW',
      totalCents: 2_500,
    },
    2_000,
  );
  assert.equal(writeOrderTransaction('cantina', confirmed, storage), true);
  const confirmedRaw = [...storage.values.values()].join('');
  for (const pii of ['Ana', '11987654321', 'portao azul', 'snapshot', 'payloadHash']) {
    assert.equal(confirmedRaw.includes(pii), false, pii);
  }

  assert.equal(writeOrderTransaction('cantina', transaction, storage), true);
  assert.equal(
    writeOrderTransaction(
      'cantina',
      markRejected(transaction, 400, 'invalid_order', 3_000),
      storage,
    ),
    true,
  );
  assert.equal(storage.values.size, 0);
});
