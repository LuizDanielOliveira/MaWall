import assert from 'node:assert/strict';
import test from 'node:test';

import {
  ORDER_PREPARED_TTL_MS,
  ORDER_RECOVERY_TTL_MS,
  ORDER_SNAPSHOT_MAX_AGE_MS,
  canonicalJson,
  createOrderTransaction,
  forgetOrderTransaction,
  markAttempt,
  markConfirmed,
  markRejected,
  markUnknown,
  readConfirmedOrders,
  readOrderState,
  readOrderTransaction,
  settleConfirmedOrder,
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
  // O formato LEGADO (v2, uma transacao so): lixo ali nao pode migrar.
  const legacyKey = 'shop:public-order:v2:cantina';
  for (const invalid of [
    '{',
    JSON.stringify({ ...transaction, createdAt: -1 }),
    JSON.stringify({ ...transaction, createdAt: 1.5 }),
    JSON.stringify({ ...transaction, snapshot: 'x'.repeat(70_000) }),
  ]) {
    storage.setItem(legacyKey, invalid);
    assert.equal(readOrderTransaction('cantina', storage, 20_100), null);
  }
  // E o CONTEINER v3: os mesmos venenos, agora dentro do envelope de lista.
  const key = 'shop:public-order:v3:cantina';
  for (const invalid of [
    '{',
    '[]',
    JSON.stringify({ version: 2, active: transaction, confirmed: [] }),
    JSON.stringify({ version: 3, confirmed: [], extra: true }),
    JSON.stringify({ version: 3, confirmed: 'nao-lista' }),
  ]) {
    storage.setItem(key, invalid);
    assert.equal(readOrderTransaction('cantina', storage, 20_100), null);
  }
  // Item corrompido DENTRO do conteiner e podado sem derrubar o resto.
  storage.setItem(
    key,
    JSON.stringify({
      version: 3,
      active: { ...transaction, createdAt: -1 },
      confirmed: [],
    }),
  );
  assert.equal(readOrderTransaction('cantina', storage, 20_100), null);
  writeOrderTransaction('cantina', transaction, storage);
  assert.equal(
    readOrderTransaction('cantina', storage, 20_000 + ORDER_PREPARED_TTL_MS),
    null,
  );
});

test('migracao v2 -> v3: o single legado vira lista de 1 e a chave antiga some', async () => {
  const legacyKey = 'shop:public-order:v2:cantina';

  // Replay legado (unknown) vira o comando ATIVO — bytes identicos.
  const replayStorage = new MemoryStorage();
  const unknown = markUnknown(
    await createOrderTransaction(
      (clientRequestId) => ({ clientRequestId, customerName: 'Ana' }),
      { id, now: 5_000 },
    ),
    5_100,
  );
  replayStorage.setItem(legacyKey, JSON.stringify(unknown));
  assert.deepEqual(readOrderTransaction('cantina', replayStorage, 5_200), unknown);
  assert.equal(replayStorage.getItem(legacyKey), null);
  assert.ok(replayStorage.getItem('shop:public-order:v3:cantina'));
  // A migracao e estavel: uma segunda leitura devolve o mesmo estado.
  assert.deepEqual(readOrderTransaction('cantina', replayStorage, 5_300), unknown);

  // Tombstone confirmado legado vira lista de 1.
  const confirmedStorage = new MemoryStorage();
  const confirmed = markConfirmed(
    await createOrderTransaction(
      (clientRequestId) => ({ clientRequestId }),
      { id, now: 6_000 },
    ),
    {
      trackingToken: 't'.repeat(43),
      status: 'PENDING_REVIEW',
      totalCents: 1_500,
    },
    6_100,
  );
  confirmedStorage.setItem(legacyKey, JSON.stringify(confirmed));
  assert.deepEqual(readConfirmedOrders('cantina', confirmedStorage, 6_200), [
    confirmed,
  ]);
  assert.equal(readOrderTransaction('cantina', confirmedStorage, 6_200), null);
  assert.equal(confirmedStorage.getItem(legacyKey), null);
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
  // v3: o confirmado mora na LISTA de tombstones; comando ativo nao sobra.
  assert.deepEqual(readConfirmedOrders('cantina', storage, 1_100), [confirmed]);
  assert.equal(readOrderTransaction('cantina', storage, 1_100), null);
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

  // Rejeitado apaga o COMANDO — e, sem tombstone nenhum, o envelope inteiro.
  const bare = new MemoryStorage();
  assert.equal(writeOrderTransaction('cantina', transaction, bare), true);
  assert.equal(
    writeOrderTransaction(
      'cantina',
      markRejected(transaction, 400, 'invalid_order', 3_000),
      bare,
    ),
    true,
  );
  assert.equal(bare.values.size, 0);

  // Com tombstone na lista, a recusa de um comando NOVO nao pode apagar o
  // acompanhamento de um pedido que o servidor JA confirmou (Onda 5).
  assert.equal(writeOrderTransaction('cantina', transaction, storage), true);
  assert.equal(
    writeOrderTransaction(
      'cantina',
      markRejected(transaction, 400, 'invalid_order', 3_000),
      storage,
    ),
    true,
  );
  assert.equal(readOrderTransaction('cantina', storage, 3_100), null);
  assert.deepEqual(readConfirmedOrders('cantina', storage, 3_100), [confirmed]);
});

/** UUIDs v4 distintas para os testes de lista. */
const ids = [
  '927d0d79-664d-4af2-b730-21c716f7246e',
  'a11f2c30-5b77-4d21-9c44-8e0f6a3d5b91',
  'b22e3d41-6c88-4e32-8d55-9f1a7b4e6ca2',
  'c33f4e52-7d99-4f43-9e66-af2b8c5f7db3',
];

async function confirmedFor(index: number, at: number) {
  return markConfirmed(
    await createOrderTransaction(
      (clientRequestId) => ({ clientRequestId }),
      { id: ids[index], now: at },
    ),
    {
      trackingToken: `token-${index}-`.padEnd(43, 'x'),
      status: 'PENDING_REVIEW',
      totalCents: 1_000 + index,
    },
    at,
  );
}

test('a lista de tombstones tem teto 3 e o mais antigo cede a vaga', async () => {
  const storage = new MemoryStorage();
  const orders = [
    await confirmedFor(0, 1_000),
    await confirmedFor(1, 2_000),
    await confirmedFor(2, 3_000),
    await confirmedFor(3, 4_000),
  ];
  for (const order of orders) {
    assert.equal(writeOrderTransaction('cantina', order, storage), true);
  }
  // Do mais antigo ao mais novo, e o primeiro (1_000) foi embora.
  assert.deepEqual(readConfirmedOrders('cantina', storage, 5_000), [
    orders[1],
    orders[2],
    orders[3],
  ]);
  // Regravar o MESMO pedido deduplica em vez de ocupar segunda vaga.
  assert.equal(writeOrderTransaction('cantina', orders[3], storage), true);
  assert.equal(readConfirmedOrders('cantina', storage, 5_100).length, 3);
});

test('a baixa por tracking remove um tombstone; a ultima limpa o envelope', async () => {
  const storage = new MemoryStorage();
  const first = await confirmedFor(0, 1_000);
  const second = await confirmedFor(1, 2_000);
  writeOrderTransaction('cantina', first, storage);
  writeOrderTransaction('cantina', second, storage);

  settleConfirmedOrder('cantina', first.outcome.result.trackingToken, storage);
  assert.deepEqual(readConfirmedOrders('cantina', storage, 3_000), [second]);
  // Token que nao esta na lista: nada muda, nada quebra.
  settleConfirmedOrder('cantina', 'token-desconhecido', storage);
  assert.deepEqual(readConfirmedOrders('cantina', storage, 3_100), [second]);

  settleConfirmedOrder('cantina', second.outcome.result.trackingToken, storage);
  assert.equal(storage.values.size, 0);
});

test('esquecer o comando ativo preserva os tombstones confirmados', async () => {
  const storage = new MemoryStorage();
  const tombstone = await confirmedFor(1, 1_000);
  writeOrderTransaction('cantina', tombstone, storage);
  const active = markUnknown(
    await createOrderTransaction(
      (clientRequestId) => ({ clientRequestId }),
      { id: ids[0], now: 2_000 },
    ),
    2_100,
  );
  writeOrderTransaction('cantina', active, storage);
  assert.deepEqual(readOrderTransaction('cantina', storage, 2_200), active);

  forgetOrderTransaction('cantina', storage);
  assert.equal(readOrderTransaction('cantina', storage, 2_300), null);
  assert.deepEqual(readConfirmedOrders('cantina', storage, 2_300), [tombstone]);
});

test('tombstone corrompido na lista e podado sem derrubar o comando ativo', async () => {
  const storage = new MemoryStorage();
  const active = markUnknown(
    await createOrderTransaction(
      (clientRequestId) => ({ clientRequestId }),
      { id: ids[0], now: 1_000 },
    ),
    1_100,
  );
  const tombstone = await confirmedFor(1, 1_500);
  storage.setItem(
    'shop:public-order:v3:cantina',
    JSON.stringify({
      version: 3,
      active,
      confirmed: [tombstone, { version: 2, id: 'lixo' }],
    }),
  );
  const state = readOrderState('cantina', storage, 2_000);
  assert.deepEqual(state.active, active);
  assert.deepEqual(state.confirmed, [tombstone]);
  // A poda foi reescrita: a proxima leitura ja nasce limpa.
  const rewritten = storage.getItem('shop:public-order:v3:cantina');
  assert.ok(rewritten);
  assert.equal(rewritten.includes('lixo'), false);
});

/*
 * ===========================================================================
 * O TETO DE PII DO SNAPSHOT (LGPD-06/PUB-05, 02/09/2026)
 * ===========================================================================
 *
 * O snapshot e o corpo do pedido em JSON claro: nome, telefone e endereco.
 * Ate esta data so um rascunho NUNCA enviado vencia; um envelope `unknown` —
 * o pedido que caiu numa rede ruim e nunca soube o desfecho — ficava no
 * aparelho para sempre. Estes dois casos fixam os dois lados do prazo.
 */

test('snapshot com PII nao fica para sempre quando o desfecho nunca chegou', async () => {
  const storage = new MemoryStorage();
  const nascimento = 5_000_000;
  const transaction = markUnknown(
    await createOrderTransaction(
      (clientRequestId) => ({
        clientRequestId,
        customerName: 'Ana',
        customerPhone: '11987654321',
      }),
      { id, now: nascimento },
    ),
    nascimento + 1_000,
  );
  writeOrderTransaction('cantina', transaction, storage);

  const vencido = nascimento + ORDER_SNAPSHOT_MAX_AGE_MS;
  assert.equal(readOrderTransaction('cantina', storage, vencido), null);
  // A poda reescreve o conteiner: o nome nao pode continuar nos bytes.
  assert.equal(
    (storage.getItem('shop:public-order:v3:cantina') ?? '').includes('Ana'),
    false,
  );
});

test('o teto de PII nao encurta a janela operacional do reenvio', async () => {
  const storage = new MemoryStorage();
  const nascimento = 5_000_000;
  const transaction = markUnknown(
    await createOrderTransaction(
      (clientRequestId) => ({ clientRequestId, customerName: 'Ana' }),
      { id, now: nascimento },
    ),
    nascimento + 1_000,
  );
  writeOrderTransaction('cantina', transaction, storage);

  // Um dia antes do teto — e muito depois dos sete dias da janela publicada —
  // o mesmo comando continua de pe, protegendo o POST de um segundo envio.
  const aindaVivo = nascimento + ORDER_SNAPSHOT_MAX_AGE_MS - 24 * 60 * 60_000;
  assert.deepEqual(
    readOrderTransaction('cantina', storage, aindaVivo),
    transaction,
  );
});
