import { MAX_PUBLIC_ORDER_CENTS } from '@restaurant-os/money-core';

/**
 * Transacao recuperavel do pedido publico.
 *
 * O valor persistido e o comando CONGELADO, nao uma referencia ao carrinho.
 * Depois que o primeiro byte pode ter chegado ao servidor, editar o carrinho e
 * montar outro corpo com a mesma chave seria uma violacao de idempotencia.
 */

export type TransactionResult = {
  trackingToken: string;
  status: string;
  totalCents: number;
};

export type ReplayOrderTransaction = {
  version: 2;
  id: string;
  key: string;
  payloadHash: string;
  /** JSON canonico. Esta string e enviada sem ser serializada de novo. */
  snapshot: string;
  createdAt: number;
  expiresAt: number;
  outcome:
    | { state: 'prepared'; attempts: number }
    | { state: 'unknown'; attempts: number; at: number };
};

export type ConfirmedOrderTransaction = {
  version: 2;
  id: string;
  createdAt: number;
  expiresAt: number;
  outcome: { state: 'confirmed'; at: number; result: TransactionResult };
};

export type RejectedOrderTransaction = {
  version: 2;
  id: string;
  createdAt: number;
  outcome: { state: 'rejected'; at: number; status: number; code: string };
};

export type PublicOrderTransaction =
  | ReplayOrderTransaction
  | ConfirmedOrderTransaction
  | RejectedOrderTransaction;

export function isReplayOrderTransaction(
  transaction: PublicOrderTransaction,
): transaction is ReplayOrderTransaction {
  return (
    'snapshot' in transaction &&
    (transaction.outcome.state === 'prepared' ||
      transaction.outcome.state === 'unknown')
  );
}

function isConfirmedOrderTransaction(
  transaction: PublicOrderTransaction,
): transaction is ConfirmedOrderTransaction {
  return (
    'expiresAt' in transaction && transaction.outcome.state === 'confirmed'
  );
}

export type TransactionStorage = Pick<
  Storage,
  'getItem' | 'setItem' | 'removeItem'
>;

/** Rascunho que nunca cruzou a rede: pode expirar e ser descartado. */
export const ORDER_PREPARED_TTL_MS = 30 * 60_000;
/** Janela operacional publicada no envelope; tentativa/unknown nao auto-apaga. */
export const ORDER_RECOVERY_TTL_MS = 7 * 24 * 60 * 60_000;
const MAX_SNAPSHOT_BYTES = 64 * 1024;
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SHA256 = /^[0-9a-f]{64}$/;
const ORDER_STATUSES = new Set([
  'PENDING_REVIEW',
  'ACCEPTED',
  'REJECTED',
  'EXPIRED',
  'CANCELLED_BY_CUSTOMER',
]);

export function orderTransactionStorageKey(slug: string): string {
  return `shop:public-order:v2:${slug}`;
}

function deviceStorage(): TransactionStorage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** JSON estavel: objetos ordenados; arrays preservam a ordem escolhida. */
export function canonicalJson(value: unknown): string {
  const seen = new Set<object>();
  const visit = (current: unknown): string => {
    if (current === null) return 'null';
    if (typeof current === 'string' || typeof current === 'boolean') {
      return JSON.stringify(current);
    }
    if (typeof current === 'number') {
      if (!Number.isFinite(current)) throw new TypeError('non-finite number');
      return JSON.stringify(current);
    }
    if (typeof current !== 'object') throw new TypeError('unsupported value');
    if (seen.has(current)) throw new TypeError('cyclic value');
    seen.add(current);
    try {
      if (Array.isArray(current)) {
        return `[${current.map((entry) => visit(entry)).join(',')}]`;
      }
      const record = current as Record<string, unknown>;
      const body = Object.keys(record)
        .filter((key) => record[key] !== undefined)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${visit(record[key])}`)
        .join(',');
      return `{${body}}`;
    } finally {
      seen.delete(current);
    }
  };
  return visit(value);
}

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export async function createOrderTransaction(
  buildPayload: (id: string) => Record<string, unknown>,
  options: { id: string; now?: number },
): Promise<ReplayOrderTransaction> {
  if (!UUID.test(options.id)) throw new TypeError('transaction id must be UUID');
  const payload = buildPayload(options.id);
  if (payload.clientRequestId !== options.id) {
    throw new TypeError('clientRequestId must equal transaction id');
  }
  const snapshot = canonicalJson(payload);
  if (new TextEncoder().encode(snapshot).byteLength > MAX_SNAPSHOT_BYTES) {
    throw new TypeError('transaction snapshot is too large');
  }
  const createdAt = options.now ?? Date.now();
  if (!Number.isSafeInteger(createdAt) || createdAt < 0) {
    throw new TypeError('invalid transaction timestamp');
  }
  return {
    version: 2,
    id: options.id,
    key: options.id,
    payloadHash: await sha256Hex(snapshot),
    snapshot,
    createdAt,
    expiresAt: createdAt + ORDER_PREPARED_TTL_MS,
    outcome: { state: 'prepared', attempts: 0 },
  };
}

function validResult(value: unknown): value is TransactionResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const result = value as Record<string, unknown>;
  return (
    Object.keys(result).sort().join(',') ===
      'status,totalCents,trackingToken' &&
    typeof result.trackingToken === 'string' &&
    result.trackingToken.length >= 20 &&
    result.trackingToken.length <= 512 &&
    typeof result.status === 'string' &&
    ORDER_STATUSES.has(result.status) &&
    Number.isSafeInteger(result.totalCents) &&
    Number(result.totalCents) > 0 &&
    Number(result.totalCents) <= MAX_PUBLIC_ORDER_CENTS
  );
}

function validReplayOutcome(
  value: unknown,
): value is ReplayOrderTransaction['outcome'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const outcome = value as Record<string, unknown>;
  if (outcome.state === 'prepared') {
    return (
      Object.keys(outcome).sort().join(',') === 'attempts,state' &&
      Number.isSafeInteger(outcome.attempts) &&
      Number(outcome.attempts) >= 0
    );
  }
  if (outcome.state === 'unknown') {
    return (
      Object.keys(outcome).sort().join(',') === 'at,attempts,state' &&
      Number.isSafeInteger(outcome.attempts) &&
      Number(outcome.attempts) >= 1 &&
      Number.isSafeInteger(outcome.at) &&
      Number(outcome.at) >= 0
    );
  }
  return false;
}

function validConfirmedOutcome(
  value: unknown,
): value is ConfirmedOrderTransaction['outcome'] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const outcome = value as Record<string, unknown>;
  return (
    Object.keys(outcome).sort().join(',') === 'at,result,state' &&
    outcome.state === 'confirmed' &&
    Number.isSafeInteger(outcome.at) &&
    Number(outcome.at) >= 0 &&
    validResult(outcome.result)
  );
}

export function readOrderTransaction(
  slug: string,
  storage: TransactionStorage | null = deviceStorage(),
  now = Date.now(),
): PublicOrderTransaction | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(orderTransactionStorageKey(slug));
    if (!raw) return null;
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      storage.removeItem(orderTransactionStorageKey(slug));
      return null;
    }
    const record = value as Record<string, unknown>;
    const commonValid =
      record.version === 2 &&
      typeof record.id === 'string' &&
      UUID.test(record.id) &&
      Number.isSafeInteger(record.createdAt) &&
      Number(record.createdAt) >= 0 &&
      Number.isSafeInteger(record.expiresAt) &&
      Number(record.expiresAt) > Number(record.createdAt);
    if (!commonValid) {
      storage.removeItem(orderTransactionStorageKey(slug));
      return null;
    }

    if (validConfirmedOutcome(record.outcome)) {
      const keys = Object.keys(record).sort().join(',');
      if (keys !== 'createdAt,expiresAt,id,outcome,version') {
        storage.removeItem(orderTransactionStorageKey(slug));
        return null;
      }
      // Confirmado e um tombstone sem PII. So a acao explicita "novo pedido",
      // depois de tracking autoritativo, o remove; relogio civil nunca o apaga.
      return value as ConfirmedOrderTransaction;
    }

    const replayValid =
      Object.keys(record).sort().join(',') ===
        'createdAt,expiresAt,id,key,outcome,payloadHash,snapshot,version' &&
      record.key === record.id &&
      typeof record.payloadHash === 'string' &&
      SHA256.test(record.payloadHash) &&
      typeof record.snapshot === 'string' &&
      new TextEncoder().encode(record.snapshot).byteLength <= MAX_SNAPSHOT_BYTES &&
      validReplayOutcome(record.outcome);
    if (!replayValid) {
      storage.removeItem(orderTransactionStorageKey(slug));
      return null;
    }
    const replay = value as ReplayOrderTransaction;
    // Somente um rascunho NUNCA enviado pode expirar automaticamente. Desde a
    // primeira tentativa, o mesmo UUID/snapshot continua bloqueando novo envio
    // ate uma resposta autoritativa, mesmo se o relogio do aparelho mudar.
    if (
      replay.outcome.state === 'prepared' &&
      replay.outcome.attempts === 0 &&
      replay.expiresAt <= now
    ) {
      storage.removeItem(orderTransactionStorageKey(slug));
      return null;
    }
    return replay;
  } catch {
    try {
      storage.removeItem(orderTransactionStorageKey(slug));
    } catch {
      // Storage bloqueado: a transacao ainda pode viver em memoria.
    }
    return null;
  }
}

export async function verifyOrderTransaction(
  transaction: PublicOrderTransaction,
): Promise<boolean> {
  if (isConfirmedOrderTransaction(transaction)) {
    return validResult(transaction.outcome.result);
  }
  if (!isReplayOrderTransaction(transaction)) return false;
  if ((await sha256Hex(transaction.snapshot)) !== transaction.payloadHash) {
    return false;
  }
  try {
    const payload = JSON.parse(transaction.snapshot) as Record<string, unknown>;
    return payload.clientRequestId === transaction.id;
  } catch {
    return false;
  }
}

export function writeOrderTransaction(
  slug: string,
  transaction: PublicOrderTransaction,
  storage: TransactionStorage | null = deviceStorage(),
): boolean {
  if (!storage) return false;
  try {
    if (!('expiresAt' in transaction)) {
      storage.removeItem(orderTransactionStorageKey(slug));
      return true;
    }
    const persisted =
      isConfirmedOrderTransaction(transaction)
        ? {
            version: 2 as const,
            id: transaction.id,
            createdAt: transaction.createdAt,
            expiresAt: transaction.expiresAt,
            outcome: transaction.outcome,
          }
        : transaction;
    storage.setItem(orderTransactionStorageKey(slug), JSON.stringify(persisted));
    return true;
  } catch {
    return false;
  }
}

export function forgetOrderTransaction(
  slug: string,
  storage: TransactionStorage | null = deviceStorage(),
): void {
  try {
    storage?.removeItem(orderTransactionStorageKey(slug));
  } catch {
    // O estado em memoria continua sendo a fonte desta aba.
  }
}

export function markAttempt(
  transaction: ReplayOrderTransaction,
  now = Date.now(),
): ReplayOrderTransaction {
  const attempts =
    transaction.outcome.state === 'prepared' ||
    transaction.outcome.state === 'unknown'
      ? transaction.outcome.attempts + 1
      : 1;
  return {
    ...transaction,
    expiresAt: Math.max(transaction.expiresAt, now + ORDER_RECOVERY_TTL_MS),
    outcome: { state: 'prepared', attempts },
  };
}

export function markUnknown(
  transaction: ReplayOrderTransaction,
  now = Date.now(),
): ReplayOrderTransaction {
  const attempts =
    transaction.outcome.state === 'prepared' ||
    transaction.outcome.state === 'unknown'
      ? Math.max(1, transaction.outcome.attempts)
      : 1;
  return {
    ...transaction,
    expiresAt: Math.max(transaction.expiresAt, now + ORDER_RECOVERY_TTL_MS),
    outcome: { state: 'unknown', attempts, at: now },
  };
}

export function markConfirmed(
  transaction: ReplayOrderTransaction,
  result: TransactionResult,
  now = Date.now(),
): ConfirmedOrderTransaction {
  return {
    version: 2,
    id: transaction.id,
    createdAt: transaction.createdAt,
    expiresAt: now + ORDER_RECOVERY_TTL_MS,
    // O tombstone precisa do token para reencontrar o ticket, nao do QR Pix.
    // Copiar explicitamente a allowlist impede que propriedades extras do POST
    // (payment/chargeId/qrCodeText) acabem no localStorage por tipagem estrutural.
    outcome: {
      state: 'confirmed',
      at: now,
      result: {
        trackingToken: result.trackingToken,
        status: result.status,
        totalCents: result.totalCents,
      },
    },
  };
}

export function markRejected(
  transaction: ReplayOrderTransaction,
  status: number,
  code: string,
  now = Date.now(),
): RejectedOrderTransaction {
  return {
    version: 2,
    id: transaction.id,
    createdAt: transaction.createdAt,
    outcome: { state: 'rejected', at: now, status, code },
  };
}

type OrderLockLease = { owner: string; expiresAt: number };

const LOCK_LEASE_MS = 60_000;
const LOCK_HEARTBEAT_MS = 15_000;
const LOCK_SETTLE_MS = 25;
const LOCK_WAIT_MS = 90_000;

function parseLockLease(raw: string | null): OrderLockLease | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const lease = value as Record<string, unknown>;
    return typeof lease.owner === 'string' &&
      lease.owner.length >= 16 &&
      Number.isSafeInteger(lease.expiresAt) &&
      Number(lease.expiresAt) >= 0
      ? { owner: lease.owner, expiresAt: Number(lease.expiresAt) }
      : null;
  } catch {
    return null;
  }
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, milliseconds));
}

/**
 * Lease de localStorage para browsers sem Web Locks.
 *
 * A espera curta depois da escrita resolve a corrida "duas abas leram vazio":
 * a ultima escrita vence, e somente o owner ainda visivel cruza a rede. Depois
 * disso concorrentes respeitam o lease renovado; crash da aba libera pelo TTL.
 */
async function acquireStorageLease(
  slug: string,
): Promise<(() => void) | null> {
  const storage = deviceStorage();
  const uuid = globalThis.crypto?.randomUUID;
  if (!storage || typeof uuid !== 'function') return null;
  const owner = uuid.call(globalThis.crypto);
  const key = `shop:public-order-lock:v1:${slug}`;
  const waitUntil = Date.now() + LOCK_WAIT_MS;

  while (Date.now() < waitUntil) {
    try {
      const now = Date.now();
      const active = parseLockLease(storage.getItem(key));
      if (!active || active.expiresAt <= now) {
        const candidate = JSON.stringify({
          owner,
          expiresAt: now + LOCK_LEASE_MS,
        });
        storage.setItem(key, candidate);
        await delay(LOCK_SETTLE_MS);
        const acquired = parseLockLease(storage.getItem(key));
        if (acquired?.owner === owner) {
          const heartbeat = globalThis.setInterval(() => {
            try {
              const current = parseLockLease(storage.getItem(key));
              if (current?.owner !== owner) return;
              storage.setItem(
                key,
                JSON.stringify({ owner, expiresAt: Date.now() + LOCK_LEASE_MS }),
              );
            } catch {
              // O comando ja esta sob o lease adquirido. A chave idempotente
              // ainda protege o servidor se o storage falhar durante a rede.
            }
          }, LOCK_HEARTBEAT_MS);
          return () => {
            globalThis.clearInterval(heartbeat);
            try {
              if (parseLockLease(storage.getItem(key))?.owner === owner) {
                storage.removeItem(key);
              }
            } catch {
              // O TTL libera o lease se a remocao ficar indisponivel.
            }
          };
        }
      }
    } catch {
      return null;
    }
    await delay(LOCK_SETTLE_MS * 2);
  }
  throw new Error('order submission lock timeout');
}

/** Web Locks serializa abas; lease persistente cobre browsers sem a API. */
const localLocks = new Map<string, Promise<void>>();

export async function withOrderSubmissionLock<T>(
  slug: string,
  action: () => Promise<T>,
): Promise<T> {
  const browserLocks =
    typeof globalThis.navigator === 'undefined'
      ? undefined
      : (
          globalThis.navigator as Navigator & {
            locks?: {
              request<R>(name: string, callback: () => Promise<R>): Promise<R>;
            };
          }
        ).locks;
  const name = `shop:public-order:${slug}`;
  if (browserLocks) return browserLocks.request(name, action);

  const previous = localLocks.get(name) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queued = previous.then(() => current);
  localLocks.set(name, queued);
  await previous;
  let releaseStorageLease: (() => void) | null = null;
  try {
    releaseStorageLease = await acquireStorageLease(slug);
    return await action();
  } finally {
    releaseStorageLease?.();
    release();
    if (localLocks.get(name) === queued) localLocks.delete(name);
  }
}
