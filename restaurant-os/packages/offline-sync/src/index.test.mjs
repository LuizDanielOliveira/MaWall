import assert from "node:assert/strict";
import test from "node:test";

/**
 * Specs runtime do kernel offline-sync (transporte e storage injetados):
 *
 * - ordem FIFO preservada no replay, inclusive apos falha no meio da fila;
 * - dedupe: duplicata persistida nao replica e execute() reusa a MESMA
 *   chave de idempotencia entre primeira tentativa e replay;
 * - dead-letter SOMENTE para 4xx permanente (409/412 contam como conflito);
 *   408/425/429 sao transitorios e re-tentam com backoff/Retry-After;
 * - retomada pos-reconexao: evento `online` drena a fila registrada;
 * - identity mismatch: item de outra identidade nunca e reenviado;
 * - retry agendado e amarrado a identidade REGISTRADA no disparo: logout ou
 *   troca de usuario neutraliza o timer (zero replays, item fica na fila) e
 *   o replay usa o token registrado no momento do disparo, nao o capturado.
 *
 * Cada teste cria sua PROPRIA instancia de fila (chaves de storage unicas):
 * alem de isolamento, isso evita o bug do mock de timers do node:test com
 * clearTimeout de handles de mocks de testes anteriores.
 */

function createLocalStorageFake() {
  const store = new Map();
  // `blockWrites` reproduz o iPad em navegacao privada / quota estourada:
  // getItem funciona, setItem SEMPRE lanca. O fake original nunca falhava,
  // entao o caminho de escrita negada nao tinha cobertura nenhuma.
  let blockWrites = false;
  return {
    blockWrites(value) {
      blockWrites = value;
    },
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => {
      if (blockWrites) {
        const error = new Error("QuotaExceededError");
        error.name = "QuotaExceededError";
        throw error;
      }
      store.set(key, String(value));
    },
    removeItem: (key) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
    key: (index) => [...store.keys()][index] ?? null,
    get length() {
      return store.size;
    },
  };
}

const localStorageFake = createLocalStorageFake();
Object.defineProperty(globalThis, "localStorage", {
  value: localStorageFake,
  configurable: true,
});

const windowListeners = new Map();
const windowFake = {
  addEventListener: (eventName, handler) => {
    if (!windowListeners.has(eventName)) {
      windowListeners.set(eventName, new Set());
    }
    windowListeners.get(eventName).add(handler);
  },
  removeEventListener: (eventName, handler) => {
    windowListeners.get(eventName)?.delete(handler);
  },
};
Object.defineProperty(globalThis, "window", {
  value: windowFake,
  configurable: true,
});

function dispatchWindowEvent(eventName, payload = {}) {
  for (const handler of windowListeners.get(eventName) ?? []) {
    handler(payload);
  }
}

const {
  createOfflineAllowlist,
  createOfflineQueue,
  hasOnlyKeys,
  isRecord,
  isSafeText,
} = await import("@restaurant-os/offline-sync");

class HttpError extends Error {
  constructor(status, retryAfterMs = null) {
    super(`http ${status}`);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

class NetworkError extends Error {}

const scope = { tenantId: "tenant-1", branchId: "branch-1", userId: "user-1" };

function makeAllowlist() {
  return createOfflineAllowlist([
    {
      operation: "note_update",
      labelKey: "test.offline.noteUpdate",
      resource: "note",
      method: "PATCH",
      path: /^\/notes\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/,
      isValidBody: (body) =>
        isRecord(body) && hasOnlyKeys(body, ["text"]) && isSafeText(body.text),
    },
  ]);
}

function updateSpec(noteId) {
  return { path: `/notes/${noteId}`, method: "PATCH", body: { text: "ola" } };
}

let queueCounter = 0;

function makeQueue(options = {}) {
  queueCounter += 1;
  // `storageKeys` reusa as chaves de outra instancia: e assim que o teste
  // simula DUAS ABAS do mesmo garcom sobre o mesmo localStorage.
  const queueStorageKey =
    options.storageKeys?.queueStorageKey ??
    `test-offline-queue-${queueCounter}`;
  const deadLetterStorageKey =
    options.storageKeys?.deadLetterStorageKey ?? `${queueStorageKey}-dead`;
  const calls = [];
  let implementation = async () => ({});
  let idCounter = 0;
  const queue = createOfflineQueue({
    queueStorageKey,
    deadLetterStorageKey,
    invalidPayloadLabelKey: "test.offline.invalidPayload",
    maxAgeMs: options.maxAgeMs,
    newId: () => `id-${queueCounter}-${(idCounter += 1)}`,
    allowlist: makeAllowlist(),
    transport: {
      replay: async (token, spec, idempotencyKey) => {
        const call = { token, path: spec.path, idempotencyKey };
        calls.push(call);
        return implementation({ token, spec, idempotencyKey });
      },
      isNetworkError: (error) => error instanceof NetworkError,
      // `errorStatus` sobrescrevivel para reproduzir o transporte que LANCA
      // dentro da passada — o unico jeito de a `flush` rejeitar de verdade.
      errorStatus:
        options.errorStatus ??
        ((error) => (error instanceof HttpError ? error.status : null)),
      retryAfterMs: (error) =>
        error instanceof HttpError ? error.retryAfterMs : null,
    },
    retry: options.retry,
  });
  const scopeId = "v1:tenant=tenant-1:branch=branch-1:user=user-1";
  return {
    queue,
    calls,
    setImplementation: (fn) => {
      implementation = fn;
    },
    storageKeys: { queueStorageKey, deadLetterStorageKey },
    queueKey: `${queueStorageKey}:${scopeId}`,
    deadLetterKey: `${deadLetterStorageKey}:${scopeId}`,
    quarantineKey: `${queueStorageKey}:quarantine:${scopeId}`,
  };
}

function persistedQueue(queueKey) {
  return JSON.parse(localStorageFake.getItem(queueKey) ?? "[]");
}

function persistedDeadLetters(deadLetterKey) {
  return JSON.parse(localStorageFake.getItem(deadLetterKey) ?? "[]");
}

async function settleMicrotasks() {
  await new Promise((resolve) => setImmediate(resolve));
  await new Promise((resolve) => setImmediate(resolve));
}

test("replay preserva a ordem FIFO, inclusive apos falha no meio da fila", async () => {
  const { queue, calls, setImplementation, queueKey } = makeQueue();
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("a"));
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("b"));
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("c"));

  // Primeira passada: "a" aplica, "b" cai por rede — "c" nao pode passar na
  // frente de "b".
  setImplementation(({ spec }) => {
    if (spec.path === "/notes/b") throw new NetworkError("down");
    return {};
  });
  await queue.flush("token-1", scope);
  assert.deepEqual(
    calls.map((call) => call.path),
    ["/notes/a", "/notes/b"],
  );
  assert.deepEqual(
    persistedQueue(queueKey).map((entry) => entry.spec.path),
    ["/notes/b", "/notes/c"],
    "a fila restante mantem a ordem original",
  );

  // Reconectou: o restante drena na MESMA ordem.
  setImplementation(() => ({}));
  await queue.flush("token-1", scope);
  assert.deepEqual(
    calls.map((call) => call.path),
    ["/notes/a", "/notes/b", "/notes/b", "/notes/c"],
  );
  assert.equal(persistedQueue(queueKey).length, 0);
});

test("dedupe: duplicata persistida e quarentenada e nao replica", async () => {
  const { queue, calls, queueKey, deadLetterKey } = makeQueue();
  const entry = await queue.enqueue(
    scope,
    "test.offline.noteUpdate",
    updateSpec("a"),
  );

  // Corrupcao/duplicacao no storage (aba concorrente, restore antigo).
  const raw = JSON.parse(localStorageFake.getItem(queueKey));
  raw.push({ ...entry });
  localStorageFake.setItem(queueKey, JSON.stringify(raw));

  await queue.flush("token-1", scope);

  assert.equal(calls.length, 1, "duplicata nunca gera segundo replay");
  assert.equal(persistedQueue(queueKey).length, 0);
  const invalid = persistedDeadLetters(deadLetterKey).filter(
    (dead) => dead.reason === "invalid_payload",
  );
  assert.equal(invalid.length, 1);
  assert.equal(invalid[0].invalidCode, "duplicate_entry");
});

test("execute() reusa a MESMA chave de idempotencia entre tentativa e replay", async () => {
  const { queue, calls, setImplementation, queueKey } = makeQueue();
  setImplementation(() => {
    throw new NetworkError("down");
  });
  const result = await queue.execute(
    "token-1",
    scope,
    "test.offline.noteUpdate",
    updateSpec("a"),
  );
  assert.equal(result.queued, true);
  assert.equal(persistedQueue(queueKey).length, 1);

  setImplementation(() => ({}));
  await queue.flush("token-1", scope);

  assert.equal(calls.length, 2);
  assert.equal(
    calls[0].idempotencyKey,
    calls[1].idempotencyKey,
    "replay repete a chave da primeira tentativa — exactly-once no servidor",
  );
});

test("dead-letter SOMENTE para 4xx permanente; conflito e contado a parte", async () => {
  const { queue, setImplementation, queueKey, deadLetterKey } = makeQueue();
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("a"));
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("b"));

  setImplementation(({ spec }) => {
    if (spec.path === "/notes/a") throw new HttpError(422);
    throw new HttpError(409);
  });
  await queue.flush("token-1", scope);

  assert.equal(persistedQueue(queueKey).length, 0);
  const deadLetters = persistedDeadLetters(deadLetterKey);
  assert.deepEqual(
    deadLetters.map((dead) => [dead.reason, dead.status]),
    [
      ["server_rejected", 422],
      ["server_rejected", 409],
    ],
  );
  const snapshot = queue.getSnapshot(scope);
  assert.equal(snapshot.rejectedCount, 1);
  assert.equal(snapshot.conflictCount, 1);
  assert.equal(snapshot.droppedCount, 2);
});

for (const status of [408, 425, 429]) {
  test(`${status} e transitorio: permanece na fila, sem dead-letter`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { queue, setImplementation, queueKey, deadLetterKey } = makeQueue();
    await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("a"));
    setImplementation(() => {
      throw new HttpError(status);
    });

    await queue.flush("token-1", scope);

    assert.equal(persistedQueue(queueKey).length, 1);
    assert.equal(persistedDeadLetters(deadLetterKey).length, 0);
  });
}

test("5xx nao descarta: fila permanece para a proxima janela", async () => {
  const { queue, setImplementation, queueKey, deadLetterKey } = makeQueue();
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("a"));
  setImplementation(() => {
    throw new HttpError(503);
  });

  await queue.flush("token-1", scope);

  assert.equal(persistedQueue(queueKey).length, 1);
  assert.equal(persistedDeadLetters(deadLetterKey).length, 0);
});

test("backoff exponencial: retries automaticos respeitam base * 2^(n-1)", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { queue, calls, setImplementation } = makeQueue({
    retry: { baseDelayMs: 1_000, maxDelayMs: 8_000 },
  });
  queue.registerFlushContext("token-1", scope);
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("a"));
  setImplementation(() => {
    throw new HttpError(429);
  });

  await queue.flush("token-1", scope);
  assert.equal(calls.length, 1);

  // Primeiro retry em base=1000ms.
  t.mock.timers.tick(999);
  await settleMicrotasks();
  assert.equal(calls.length, 1, "antes do backoff nao ha retry");
  t.mock.timers.tick(2);
  await settleMicrotasks();
  assert.equal(calls.length, 2, "retry no vencimento do backoff");

  // Segundo retry dobra: 2000ms.
  t.mock.timers.tick(1_999);
  await settleMicrotasks();
  assert.equal(calls.length, 2);
  t.mock.timers.tick(2);
  await settleMicrotasks();
  assert.equal(calls.length, 3, "backoff dobra a cada tentativa");

  // Terceiro retry: 4000ms. Ate aqui um backoff LINEAR (base * n) dava os
  // mesmos 1000 e 2000; e a terceira espera que separa dobrar de somar.
  t.mock.timers.tick(3_999);
  await settleMicrotasks();
  assert.equal(calls.length, 3, "em 3 s ainda nao: a espera dobra, nao soma");
  t.mock.timers.tick(2);
  await settleMicrotasks();
  assert.equal(calls.length, 4);
});

test("Retry-After do servidor tem prioridade sobre o backoff calculado", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { queue, calls, setImplementation } = makeQueue({
    retry: { baseDelayMs: 1_000, maxDelayMs: 60_000 },
  });
  queue.registerFlushContext("token-1", scope);
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("a"));
  setImplementation(() => {
    throw new HttpError(429, 5_000);
  });

  await queue.flush("token-1", scope);
  assert.equal(calls.length, 1);

  t.mock.timers.tick(4_999);
  await settleMicrotasks();
  assert.equal(calls.length, 1, "o hint do servidor adia o retry");
  t.mock.timers.tick(2);
  await settleMicrotasks();
  assert.equal(calls.length, 2);
});

test("retry agendado morre com o logout: zero replays e o item fica na fila", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { queue, calls, setImplementation, queueKey, deadLetterKey } =
    makeQueue();
  queue.registerFlushContext("token-a", scope);
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("a"));
  setImplementation(() => {
    throw new HttpError(429);
  });

  await queue.flush("token-a", scope);
  assert.equal(calls.length, 1);

  // Logout do usuario A antes do vencimento do backoff.
  queue.registerFlushContext(null, null);
  setImplementation(() => ({}));
  t.mock.timers.tick(120_000);
  await settleMicrotasks();

  assert.equal(calls.length, 1, "nenhum replay apos o logout");
  assert.equal(
    persistedQueue(queueKey).length,
    1,
    "o item aguarda o proximo login da MESMA identidade (semantica de rede)",
  );
  assert.equal(
    persistedDeadLetters(deadLetterKey).length,
    0,
    "logout nunca dead-lettera o que o usuario tem direito de retomar",
  );
});

test("retry agendado nao cruza troca de usuario: fila de A nunca replica sob B", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { queue, calls, setImplementation, queueKey, deadLetterKey } =
    makeQueue();
  const scopeB = {
    tenantId: "tenant-1",
    branchId: "branch-1",
    userId: "user-2",
  };
  queue.registerFlushContext("token-a", scope);
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("a"));
  setImplementation(() => {
    throw new HttpError(429);
  });

  await queue.flush("token-a", scope);
  assert.equal(calls.length, 1);

  // A desloga e B loga no MESMO dispositivo antes do vencimento do backoff.
  queue.registerFlushContext("token-b", scopeB);
  setImplementation(() => ({}));
  t.mock.timers.tick(120_000);
  await settleMicrotasks();

  assert.equal(
    calls.length,
    1,
    "a operacao de A nunca executa sob a sessao de B",
  );
  assert.equal(
    persistedQueue(queueKey).length,
    1,
    "a fila de A permanece intacta para o proximo login de A",
  );
  assert.equal(persistedDeadLetters(deadLetterKey).length, 0);
});

test("retry usa o token registrado NO DISPARO, nao o capturado no agendamento", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { queue, calls, setImplementation, queueKey } = makeQueue();
  queue.registerFlushContext("token-old", scope);
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("a"));
  setImplementation(() => {
    throw new HttpError(429);
  });

  await queue.flush("token-old", scope);
  assert.equal(calls.length, 1);

  // Mesma identidade, credencial renovada (refresh) antes do retry.
  queue.registerFlushContext("token-new", scope);
  setImplementation(() => ({}));
  t.mock.timers.tick(120_000);
  await settleMicrotasks();

  assert.equal(calls.length, 2, "mesma identidade registrada mantem o retry");
  assert.equal(
    calls[1].token,
    "token-new",
    "o replay usa a credencial corrente, nunca a capturada no agendamento",
  );
  assert.equal(persistedQueue(queueKey).length, 0);
});

test("retomada pos-reconexao: evento online drena a fila registrada", async () => {
  const { queue, calls, setImplementation, queueKey } = makeQueue();
  const unsubscribe = queue.subscribe(() => {});
  queue.registerFlushContext("token-1", scope);

  setImplementation(() => {
    throw new NetworkError("down");
  });
  const result = await queue.execute(
    "token-1",
    scope,
    "test.offline.noteUpdate",
    updateSpec("a"),
  );
  assert.equal(result.queued, true);
  assert.equal(persistedQueue(queueKey).length, 1);

  setImplementation(() => ({}));
  dispatchWindowEvent("online");
  await settleMicrotasks();

  assert.equal(persistedQueue(queueKey).length, 0, "reconexao drena a fila");
  assert.equal(calls.length, 2);
  assert.equal(
    calls[0].idempotencyKey,
    calls[1].idempotencyKey,
    "o auto-flush reusa a chave original",
  );
  const snapshot = queue.getSnapshot(scope);
  assert.equal(snapshot.appliedCount, 1);
  unsubscribe();
});

test("identity mismatch: item de outra identidade nunca e reenviado", async () => {
  const { queue, calls, queueKey, deadLetterKey } = makeQueue();
  const entry = await queue.enqueue(
    scope,
    "test.offline.noteUpdate",
    updateSpec("a"),
  );

  // Storage adulterado: o item declara OUTRA identidade.
  const tampered = {
    ...entry,
    scope: { tenantId: "tenant-2", branchId: "branch-1", userId: "user-2" },
  };
  localStorageFake.setItem(queueKey, JSON.stringify([tampered]));

  await queue.flush("token-1", scope);

  assert.equal(calls.length, 0, "nenhum replay sob identidade divergente");
  assert.equal(persistedQueue(queueKey).length, 0);
  const deadLetters = persistedDeadLetters(deadLetterKey);
  assert.equal(deadLetters.length, 1);
  assert.equal(deadLetters[0].reason, "identity_mismatch");
});

// ---------------------------------------------------------------------------
// Regressoes de PERDA e DUPLICACAO do trabalho do garcom.
//
// Cada teste abaixo reproduz uma SEQUENCIA (nao um estado): e a ordem dos
// eventos que produzia o defeito, e so ela prova a correcao.

test("mutacao enfileirada DURANTE o replay sobrevive ao flush", async () => {
  const { queue, calls, setImplementation, queueKey, deadLetterKey } =
    makeQueue();
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("a"));

  // O garcom volta para a area de wifi, o flush comeca e o replay de "a" fica
  // em voo. Nesse intervalo ele toca em mais um produto e a rede ainda oscila:
  // `execute` cai em `enqueue`, que grava [a, b] no localStorage.
  let releaseHead = () => {};
  const headInFlight = new Promise((resolve) => {
    releaseHead = resolve;
  });
  setImplementation(async ({ spec }) => {
    if (spec.path === "/notes/a") await headInFlight;
    return {};
  });

  const flushing = queue.flush("token-1", scope);
  await settleMicrotasks();
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("b"));
  releaseHead();
  await flushing;

  assert.deepEqual(
    calls.map((call) => call.path),
    ["/notes/a", "/notes/b"],
    "o item enfileirado durante o await e DRENADO na mesma passada",
  );
  assert.equal(
    persistedQueue(queueKey).length,
    0,
    "nada sobra na fila — e nada foi apagado por uma copia obsoleta",
  );
  assert.equal(
    persistedDeadLetters(deadLetterKey).length,
    0,
    "nenhum item some sem rastro",
  );
  assert.equal(queue.getSnapshot(scope).appliedCount, 2);
});

test("401 no meio do flush mantem a fila INTEIRA e ela e entregue apos re-login", async () => {
  const { queue, calls, setImplementation, queueKey, deadLetterKey } =
    makeQueue();
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("a"));
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("b"));
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("c"));

  // Aparelho ficou idle, o cookie de acesso expirou. A rede volta e o flush
  // dispara: 401 no primeiro item.
  setImplementation(() => {
    throw new HttpError(401);
  });
  await queue.flush("token-expirado", scope);

  assert.equal(calls.length, 1, "a passada PARA no 401, nao drena a fila");
  assert.deepEqual(
    persistedQueue(queueKey).map((entry) => entry.spec.path),
    ["/notes/a", "/notes/b", "/notes/c"],
    "sessao expirada nao e recusa do pedido: as 3 mutacoes continuam na fila",
  );
  assert.equal(
    persistedDeadLetters(deadLetterKey).length,
    0,
    "nada vira dead-letter irrecuperavel por causa de um 401",
  );
  const blocked = queue.getSnapshot(scope);
  assert.equal(blocked.droppedCount, 0);
  assert.equal(blocked.pending.length, 3);

  // O garcom entra de novo: a MESMA identidade, credencial nova.
  setImplementation(() => ({}));
  await queue.flush("token-novo", scope);

  assert.deepEqual(
    calls.slice(1).map((call) => call.path),
    ["/notes/a", "/notes/b", "/notes/c"],
    "apos re-login as 3 sao entregues na ordem original",
  );
  assert.equal(persistedQueue(queueKey).length, 0);
  assert.equal(queue.getSnapshot(scope).appliedCount, 3);
});

test("403 tambem preserva a fila (CSRF/permissao transitoria nao descarta pedido)", async () => {
  const { queue, setImplementation, queueKey, deadLetterKey } = makeQueue();
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("a"));
  setImplementation(() => {
    throw new HttpError(403);
  });

  await queue.flush("token-1", scope);

  assert.equal(persistedQueue(queueKey).length, 1);
  assert.equal(persistedDeadLetters(deadLetterKey).length, 0);
});

test("storage que recusa escrita: aplicado conta, pendente zera, nada vira 'nao aplicada'", async () => {
  const { queue, calls, queueKey, deadLetterKey } = makeQueue();
  for (const note of ["a", "b", "c", "d", "e"]) {
    await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec(note));
  }

  // A partir daqui o aparelho aceita ler e recusa gravar.
  localStorageFake.blockWrites(true);
  try {
    await queue.flush("token-1", scope);

    assert.equal(calls.length, 5, "os 5 chegaram ao servidor");
    const snapshot = queue.getSnapshot(scope);
    assert.equal(
      snapshot.appliedCount,
      5,
      "a aplicacao aconteceu no SERVIDOR: o disco local nao decide isso",
    );
    assert.equal(
      snapshot.pending.length,
      0,
      "a faixa 'N aguardam confirmacao' nao pode ficar eterna sobre item ja aplicado",
    );
    assert.equal(
      snapshot.droppedCount,
      0,
      "item APLICADO nunca pode virar 'nao aplicada' e mandar o garcom redigitar",
    );
    assert.equal(
      snapshot.storageBlocked,
      true,
      "o estado do aparelho e dito, nao disfarcado de pendencia",
    );

    // Segunda passada no mesmo aparelho: nao pode reenviar o que ja aplicou.
    await queue.flush("token-1", scope);
    assert.equal(calls.length, 5, "zero re-replay — zero duplicata no cliente");
  } finally {
    localStorageFake.blockWrites(false);
  }
  assert.equal(persistedDeadLetters(deadLetterKey).length, 0);
  // O storage voltou: a proxima escrita reconcilia o disco com a verdade.
  await queue.flush("token-1", scope);
  assert.equal(persistedQueue(queueKey).length, 0);
  assert.equal(queue.getSnapshot(scope).storageBlocked, false);
});

test("intencao velha nao e reenviada como se fosse de agora, e nao trava a fila", async () => {
  const { queue, calls, queueKey, deadLetterKey } = makeQueue({
    maxAgeMs: 60_000,
  });
  const stale = await queue.enqueue(
    scope,
    "test.offline.noteUpdate",
    updateSpec("sabado"),
  );
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("segunda"));

  // Sabado 22h presa na fila; ninguem abriu o app no domingo.
  const persisted = JSON.parse(localStorageFake.getItem(queueKey));
  persisted[0] = {
    ...persisted[0],
    createdAt: new Date(Date.now() - 36 * 60 * 60 * 1_000).toISOString(),
  };
  localStorageFake.setItem(queueKey, JSON.stringify(persisted));

  await queue.flush("token-1", scope);

  assert.deepEqual(
    calls.map((call) => call.path),
    ["/notes/segunda"],
    "a comanda de sabado nao volta para a cozinha na segunda",
  );
  assert.equal(
    persistedQueue(queueKey).length,
    0,
    "o item velho nao vira cabeca eterna travando as acoes novas atras dele",
  );
  const deadLetters = persistedDeadLetters(deadLetterKey);
  assert.equal(deadLetters.length, 1);
  assert.equal(deadLetters[0].reason, "stale");
  assert.equal(deadLetters[0].idempotencyKey, stale.idempotencyKey);
  const snapshot = queue.getSnapshot(scope);
  assert.equal(snapshot.staleCount, 1, "a UI pode dizer ANTIGA, nao RECUSADA");
  assert.equal(snapshot.rejectedCount, 0);
  assert.equal(snapshot.conflictCount, 0);
});

test("createdAt no futuro (relogio adiantado) conta como velho: fail-closed", async () => {
  const { queue, calls, queueKey, deadLetterKey } = makeQueue({
    maxAgeMs: 60_000,
  });
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("a"));
  const persisted = JSON.parse(localStorageFake.getItem(queueKey));
  persisted[0] = {
    ...persisted[0],
    createdAt: new Date(Date.now() + 72 * 60 * 60 * 1_000).toISOString(),
  };
  localStorageFake.setItem(queueKey, JSON.stringify(persisted));

  await queue.flush("token-1", scope);

  assert.equal(calls.length, 0, "relogio adulterado nao abre excecao");
  assert.equal(persistedDeadLetters(deadLetterKey)[0].reason, "stale");
});

test("payload reprovado pela allowlist nova NAO e apagado do disco e aparece no PRIMEIRO snapshot", () => {
  const { queue, queueKey, quarantineKey } = makeQueue();
  // Deploy que muda o corpo de uma operacao: os itens gravados pela versao
  // anterior deixam de passar na allowlist.
  const legacy = JSON.stringify([
    {
      id: "legado-1",
      createdAt: new Date().toISOString(),
      labelKey: "test.offline.noteUpdate",
      spec: { path: "/notes/a", method: "PATCH", body: { texto: "ola" } },
      idempotencyKey: "chave-legado-1",
      scope,
    },
  ]);
  localStorageFake.setItem(queueKey, legacy);

  const snapshot = queue.getSnapshot(scope);

  assert.equal(snapshot.pending.length, 0, "o item reprovado nunca vira fetch");
  assert.ok(
    snapshot.droppedCount > 0,
    "a faixa 'nao foi aplicada' aparece JA nesta pintura, nao na proxima",
  );
  assert.equal(
    localStorageFake.getItem(queueKey),
    legacy,
    "o pedido do cliente continua no disco — recuperavel, nao destruido",
  );
  assert.equal(
    localStorageFake.getItem(quarantineKey),
    legacy,
    "e uma copia vai para a quarentena, que o replay automatico nunca le",
  );
});

test("invalid_json nao zera a fila persistida", () => {
  const { queue, queueKey } = makeQueue();
  localStorageFake.setItem(queueKey, "{corrompido");

  const snapshot = queue.getSnapshot(scope);

  assert.equal(snapshot.pending.length, 0);
  assert.ok(snapshot.droppedCount > 0);
  assert.equal(
    localStorageFake.getItem(queueKey),
    "{corrompido",
    "corrupcao de leitura nao autoriza destruir o que estava gravado",
  );
});

test("dinheiro fora por construcao: operacao fora da allowlist nunca enfileira", async () => {
  const { queue, queueKey } = makeQueue();
  assert.throws(
    () =>
      queue.enqueue(scope, "test.offline.noteUpdate", {
        path: "/payments/charge-1/capture",
        method: "POST",
        body: {},
      }),
    /offline_queue_operation_not_allowed/,
  );
  assert.equal(persistedQueue(queueKey).length, 0);
});

// ---------------------------------------------------------------------------
// E5 (02/09/2026) — fila honesta: ordem, trava entre abas e item recusado

async function waitUntil(predicate, description, attempts = 50) {
  for (let index = 0; index < attempts; index += 1) {
    if (predicate()) return;
    await settleMicrotasks();
  }
  assert.fail(`tempo esgotado esperando: ${description}`);
}

test("execute() nao fura a fila: com pendencia, a acao nova entra ATRAS e drena em ordem", async () => {
  const { queue, calls, setImplementation, queueKey } = makeQueue();
  // "antiga" cai por rede e fica pendente.
  setImplementation(() => {
    throw new NetworkError("down");
  });
  const first = await queue.execute(
    "token-1",
    scope,
    "test.offline.noteUpdate",
    updateSpec("antiga"),
  );
  assert.equal(first.queued, true);

  // A rede volta. Antes da correcao, "nova" ia DIRETO ao servidor e chegava
  // antes de "antiga" — o send da comanda na frente do add-item.
  setImplementation(() => ({}));
  const second = await queue.execute(
    "token-1",
    scope,
    "test.offline.noteUpdate",
    updateSpec("nova"),
  );
  assert.equal(
    second.queued,
    true,
    "com item pendente no escopo, a acao nova nunca passa na frente",
  );
  await waitUntil(
    () => persistedQueue(queueKey).length === 0,
    "a fila drenar em ordem",
  );
  assert.deepEqual(
    calls.map((call) => call.path),
    ["/notes/antiga", "/notes/antiga", "/notes/nova"],
    "o servidor recebe as acoes na ordem em que o garcom as fez",
  );
});

test("duas abas: a trava do escopo impede o replay concorrente da mesma cabeca", async () => {
  const tabA = makeQueue();
  const tabB = makeQueue({ storageKeys: tabA.storageKeys });
  await tabA.queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("a"));

  // Replay LENTO: a aba B acorda no meio da passada da aba A.
  let releaseReplay;
  const replayGate = new Promise((resolve) => {
    releaseReplay = resolve;
  });
  const slow = async () => {
    await replayGate;
    return {};
  };
  tabA.setImplementation(slow);
  tabB.setImplementation(slow);

  const flushA = tabA.queue.flush("token-1", scope);
  await settleMicrotasks();
  const flushB = tabB.queue.flush("token-1", scope);
  await settleMicrotasks();
  releaseReplay();
  await Promise.all([flushA, flushB]);

  const replays = [...tabA.calls, ...tabB.calls];
  assert.equal(
    replays.length,
    1,
    "a cabeca ja aplicada pela aba A nunca e replayada pela aba B",
  );
  assert.equal(persistedQueue(tabA.queueKey).length, 0);
});

test("com Web Locks disponivel, enqueue e flush pedem a trava do escopo pelo nome", async () => {
  const requested = [];
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const chains = new Map();
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      locks: {
        request: async (name, callback) => {
          requested.push(name);
          const previous = chains.get(name) ?? Promise.resolve();
          const run = previous.then(() => callback());
          chains.set(
            name,
            run.catch(() => undefined),
          );
          return run;
        },
      },
    },
  });
  try {
    const { queue, storageKeys } = makeQueue();
    await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("a"));
    // Conferido ANTES do flush: o flush tambem pede a trava do storage, e
    // sozinho esconderia um enqueue que gravasse fora dela.
    const requestedByEnqueue = [...requested];
    await queue.flush("token-1", scope);
    const scopeId = "v1:tenant=tenant-1:branch=branch-1:user=user-1";
    assert.ok(
      requestedByEnqueue.includes(
        `${storageKeys.queueStorageKey}:lock:${scopeId}`,
      ),
      "o read-modify-write do enqueue roda sob a trava do escopo",
    );
    assert.ok(
      requested.includes(`${storageKeys.queueStorageKey}:flush:${scopeId}`),
      "a passada de replay roda sob a trava de flush do escopo",
    );
  } finally {
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete globalThis.navigator;
  }
});

test("item recusado pelo servidor carrega o resumo para o garcom reconhecer o que caiu", async () => {
  const { queue, setImplementation, deadLetterKey } = makeQueue();
  await queue.enqueue(
    scope,
    "test.offline.noteUpdate",
    updateSpec("picanha"),
    undefined,
    { summary: "  2x Picanha  — Mesa 12 " },
  );
  setImplementation(() => {
    throw new HttpError(400);
  });
  await queue.flush("token-1", scope);

  const [dropped] = persistedDeadLetters(deadLetterKey);
  assert.equal(dropped.reason, "server_rejected");
  assert.equal(dropped.status, 400);
  assert.equal(
    dropped.summary,
    "2x Picanha — Mesa 12",
    "o resumo normalizado sobrevive no dead-letter",
  );
  const snapshot = queue.getSnapshot(scope);
  assert.equal(
    snapshot.dropped.length,
    1,
    "a tela recebe a LISTA, nao so o total",
  );
  assert.equal(snapshot.dropped[0].summary, "2x Picanha — Mesa 12");
  assert.equal(
    "body" in dropped || "spec" in dropped,
    false,
    "corpo e IDs continuam fora do dead-letter",
  );
});

test("resumo adulterado (caractere de controle) invalida a entrada persistida: nunca vira fetch", async () => {
  const { queue, setImplementation, queueKey, deadLetterKey, calls } =
    makeQueue();
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("a"));
  const raw = JSON.parse(localStorageFake.getItem(queueKey));
  raw[0].summary = "ruim \u0007";
  localStorageFake.setItem(queueKey, JSON.stringify(raw));

  setImplementation(() => {
    throw new HttpError(400);
  });
  await queue.flush("token-1", scope);
  assert.equal(calls.length, 0, "entrada adulterada nunca vira fetch");
  assert.equal(
    persistedDeadLetters(deadLetterKey).some(
      (dead) => dead.reason === "invalid_payload",
    ),
    true,
  );
});

test("a comanda segue com os itens aceitos: recusa do add-item nao segura o send atras dela", async () => {
  const { queue, calls, setImplementation, queueKey, deadLetterKey } =
    makeQueue();
  await queue.enqueue(
    scope,
    "test.offline.noteUpdate",
    updateSpec("add-a"),
    undefined,
    { summary: "1x Item indisponivel — Mesa 3" },
  );
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("add-b"));
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("send"));
  setImplementation(({ spec }) => {
    if (spec.path === "/notes/add-a") throw new HttpError(400);
    return {};
  });
  await queue.flush("token-1", scope);

  assert.deepEqual(
    calls.map((call) => call.path),
    ["/notes/add-a", "/notes/add-b", "/notes/send"],
  );
  assert.equal(persistedQueue(queueKey).length, 0);
  const rejected = persistedDeadLetters(deadLetterKey);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].summary, "1x Item indisponivel — Mesa 3");
});

test("a decisao do FIFO acontece SOB a trava: enqueue de outra aba nao e furado", async () => {
  const { queue, calls, queueKey } = makeQueue();

  // A outra aba ja pediu o enfileiramento de "/notes/a" e ainda esta com a
  // trava de storage na mao quando esta aba chama `execute`. Ate 03/09/2026 a
  // decisao do FIFO (`readPendingQueue`) ficava FORA da trava: esta aba lia
  // "fila vazia", ia direto ao servidor e "/notes/b" chegava ANTES de
  // "/notes/a" — o furo exato que a trava existe para fechar.
  const outraAba = queue.enqueue(
    scope,
    "test.offline.noteUpdate",
    updateSpec("a"),
  );
  const resultado = await queue.execute(
    "token-1",
    scope,
    "test.offline.noteUpdate",
    updateSpec("b"),
  );
  await outraAba;
  // A passada que o proprio `execute` dispara em segundo plano ja esta em voo:
  // deixa ela terminar antes de pedir outra (uma segunda sai pelo guarda de
  // `flushingScopes` sem replayar nada).
  await settleMicrotasks();
  await queue.flush("token-1", scope);

  assert.equal(resultado.queued, true, "com fila viva, a acao entra atras");
  assert.deepEqual(
    calls.map((call) => call.path),
    ["/notes/a", "/notes/b"],
  );
  assert.deepEqual(persistedQueue(queueKey), []);
});

test("passada em segundo plano que rejeita nao vira rejeicao nao tratada", async () => {
  const { queue, setImplementation, queueKey } = makeQueue({
    errorStatus: () => {
      throw new Error("transporte quebrou ao classificar o erro");
    },
  });
  await queue.enqueue(scope, "test.offline.noteUpdate", updateSpec("a"));
  setImplementation(() => {
    throw new NetworkError("down");
  });

  // Com fila viva, `execute` enfileira e dispara a passada em SEGUNDO PLANO.
  // Ate 03/09/2026 era `void flush(...)` sem `.catch`: a rejeicao subia como
  // `unhandledrejection` — no navegador, para o relatorio de erro do painel,
  // como se fosse defeito de tela — em vez de ficar no estado da fila.
  const resultado = await queue.execute(
    "token-1",
    scope,
    "test.offline.noteUpdate",
    updateSpec("b"),
  );
  assert.equal(resultado.queued, true);
  await settleMicrotasks();
  await settleMicrotasks();

  // Nada foi perdido pela falha da passada: os dois itens continuam na fila.
  assert.equal(persistedQueue(queueKey).length, 2);
});
