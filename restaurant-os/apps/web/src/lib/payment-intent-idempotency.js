const STORAGE_PREFIX = "restaurant-os:payment-intent:v1:";
const VALID_KEY = /^[A-Za-z0-9._:-]{8,200}$/;
const CLAIM_TTL_MS = 5_000;
const CLAIM_SETTLE_MS = 40;

const SHA256_CONSTANTS = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function canonicalIntent(intent) {
  const identity = [
    "payment-intent-v1",
    intent.billId,
    intent.method,
    intent.amountCents,
    intent.note?.trim() || null,
  ];
  // Preserva o hash v1 de pagamentos integrais ja persistidos. A parte entra
  // somente quando existe, evitando colisao entre dois splits do mesmo valor.
  if (intent.billSplitId) identity.push(intent.billSplitId);
  // "Guardar na carteira porque o caixa esta fechado" e OUTRO comando, nao o
  // mesmo com um detalhe a mais: o servidor calcula a impressao digital sobre
  // o corpo INTEIRO. Sem isto, a tentativa sem motivo falhava com
  // CASH_REGISTER_REQUIRED e a retentativa com o motivo reusava a chave da
  // primeira, sendo recusada com 409 IDEMPOTENCY_FINGERPRINT_MISMATCH — a
  // saida de emergencia do caixa fechado ficava fechada tambem.
  if (intent.walletReason?.trim()) {
    identity.push(`wallet:${intent.walletReason.trim()}`);
  }
  return JSON.stringify(identity);
}

async function sha256(value, cryptoImpl) {
  if (cryptoImpl?.subtle && typeof TextEncoder !== "undefined") {
    try {
      const digest = await cryptoImpl.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(value),
      );
      return Array.from(new Uint8Array(digest), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
    } catch {
      // O fallback mantem a mesma identidade sem persistir o payload bruto.
    }
  }
  return sha256Portable(value);
}

function utf8Bytes(value) {
  const bytes = [];
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint <= 0x7f) bytes.push(codePoint);
    else if (codePoint <= 0x7ff) {
      bytes.push(0xc0 | (codePoint >>> 6), 0x80 | (codePoint & 0x3f));
    } else if (codePoint <= 0xffff) {
      bytes.push(
        0xe0 | (codePoint >>> 12),
        0x80 | ((codePoint >>> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (codePoint >>> 18),
        0x80 | ((codePoint >>> 12) & 0x3f),
        0x80 | ((codePoint >>> 6) & 0x3f),
        0x80 | (codePoint & 0x3f),
      );
    }
  }
  return bytes;
}

function rotateRight(value, amount) {
  return (value >>> amount) | (value << (32 - amount));
}

function sha256Portable(value) {
  const bytes = utf8Bytes(value);
  const bitLength = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  const high = Math.floor(bitLength / 0x100000000);
  const low = bitLength >>> 0;
  for (let shift = 24; shift >= 0; shift -= 8) {
    bytes.push((high >>> shift) & 0xff);
  }
  for (let shift = 24; shift >= 0; shift -= 8) {
    bytes.push((low >>> shift) & 0xff);
  }

  const hash = [
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
    0x1f83d9ab, 0x5be0cd19,
  ];
  const words = new Uint32Array(64);
  for (let offset = 0; offset < bytes.length; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      const start = offset + index * 4;
      words[index] =
        ((bytes[start] << 24) |
          (bytes[start + 1] << 16) |
          (bytes[start + 2] << 8) |
          bytes[start + 3]) >>>
        0;
    }
    for (let index = 16; index < 64; index += 1) {
      const x = words[index - 15];
      const y = words[index - 2];
      const sigma0 = rotateRight(x, 7) ^ rotateRight(x, 18) ^ (x >>> 3);
      const sigma1 = rotateRight(y, 17) ^ rotateRight(y, 19) ^ (y >>> 10);
      words[index] =
        (words[index - 16] + sigma0 + words[index - 7] + sigma1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = hash;
    for (let index = 0; index < 64; index += 1) {
      const sum1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const choice = (e & f) ^ (~e & g);
      const temporary1 =
        (h + sum1 + choice + SHA256_CONSTANTS[index] + words[index]) >>> 0;
      const sum0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      const temporary2 = (sum0 + majority) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temporary1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temporary1 + temporary2) >>> 0;
    }
    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }
  return hash.map((word) => word.toString(16).padStart(8, "0")).join("");
}

function requestKey(cryptoImpl) {
  if (typeof cryptoImpl?.randomUUID === "function") {
    return cryptoImpl.randomUUID();
  }
  return `pay-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function browserStorage(explicitStorage) {
  if (explicitStorage !== undefined) return explicitStorage;
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

function browserCrypto(explicitCrypto) {
  if (explicitCrypto !== undefined) return explicitCrypto;
  return typeof globalThis === "undefined" ? null : globalThis.crypto;
}

function browserLocks(explicitLocks) {
  if (explicitLocks !== undefined) return explicitLocks;
  return typeof navigator === "undefined" ? null : navigator.locks;
}

function parseStoredKey(value) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value);
    return typeof parsed?.key === "string" && VALID_KEY.test(parsed.key)
      ? parsed.key
      : null;
  } catch {
    return null;
  }
}

async function locatorFor(prefix, canonical, cryptoImpl) {
  const digest = await sha256(canonical, cryptoImpl);
  return {
    canonical,
    storageKey: `${prefix}${digest}`,
  };
}

function storedOrCreate(storage, storageKey, cryptoImpl) {
  const stored = parseStoredKey(storage.getItem(storageKey));
  if (stored) return stored;
  const generated = requestKey(cryptoImpl);
  storage.setItem(
    storageKey,
    JSON.stringify({ key: generated, createdAt: new Date().toISOString() }),
  );
  return parseStoredKey(storage.getItem(storageKey)) ?? generated;
}

function storageKeys(storage) {
  const keys = [];
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key) keys.push(key);
  }
  return keys;
}

function claimsFor(storage, storageKey, now) {
  const prefix = `${storageKey}:claim:`;
  const claims = [];
  for (const key of storageKeys(storage)) {
    if (!key.startsWith(prefix)) continue;
    try {
      const claim = JSON.parse(storage.getItem(key));
      if (
        typeof claim?.id !== "string" ||
        typeof claim?.createdAt !== "number" ||
        now - claim.createdAt > CLAIM_TTL_MS
      ) {
        storage.removeItem(key);
        continue;
      }
      claims.push({ key, id: claim.id });
    } catch {
      storage.removeItem(key);
    }
  }
  return claims.sort((left, right) => left.id.localeCompare(right.id));
}

async function consensusCreate(
  storage,
  storageKey,
  cryptoImpl,
  wait,
  settleMs,
) {
  const existing = parseStoredKey(storage.getItem(storageKey));
  if (existing) return existing;

  const claimId = requestKey(cryptoImpl);
  const claimKey = `${storageKey}:claim:${claimId}`;
  storage.setItem(
    claimKey,
    JSON.stringify({ id: claimId, createdAt: Date.now() }),
  );
  try {
    // Duas janelas impedem que um contender quase simultaneo apareca entre a
    // primeira eleicao e a publicacao. Todos elegem o menor claim visivel.
    await wait(settleMs);
    await wait(settleMs);
    const afterWait = parseStoredKey(storage.getItem(storageKey));
    if (afterWait) return afterWait;

    const claims = claimsFor(storage, storageKey, Date.now());
    if (claims[0]?.id === claimId) {
      return storedOrCreate(storage, storageKey, cryptoImpl);
    }

    const deadline = Date.now() + CLAIM_TTL_MS + settleMs * 2;
    while (Date.now() < deadline) {
      await wait(Math.max(settleMs, 10));
      const published = parseStoredKey(storage.getItem(storageKey));
      if (published) return published;
      const liveClaims = claimsFor(storage, storageKey, Date.now());
      if (!liveClaims.length || liveClaims[0]?.id === claimId) {
        return storedOrCreate(storage, storageKey, cryptoImpl);
      }
    }
    throw new Error("PAYMENT_INTENT_LOCK_TIMEOUT");
  } finally {
    storage.removeItem(claimKey);
  }
}

/**
 * A MESMA MAQUINA SERVE A QUALQUER COMANDO QUE NAO PODE ACONTECER DUAS VEZES.
 *
 * Ela nasceu para pagamento, mas nada aqui e de pagamento: e eleicao entre
 * abas (Web Locks com consenso de reserva como reserva), leitura-ou-criacao
 * atomica e limpeza seletiva. A venda de balcao precisa exatamente disso —
 * `POST /orders/direct` exige chave de idempotencia e o cliente sorteava uma
 * nova a cada tentativa, entao uma resposta perdida virava SEGUNDO pedido e
 * SEGUNDA conta, com o cliente na frente do balcao.
 *
 * Escrever uma segunda copia disto seria escrever uma segunda maquina de
 * dinheiro, com a segunda chance de errar. O `prefix` separa os espacos: o de
 * pagamento continua byte a byte o mesmo (`restaurant-os:payment-intent:v1:`),
 * e ha teste fixando esse formato.
 */
export async function commandIdempotencyKey(prefix, canonical, options = {}) {
  const cryptoImpl = browserCrypto(options.cryptoImpl);
  const storage = browserStorage(options.storage);
  const locks = browserLocks(options.locks);
  const wait =
    options.wait ??
    ((milliseconds) =>
      new Promise((resolve) => {
        setTimeout(resolve, milliseconds);
      }));
  const settleMs = options.settleMs ?? CLAIM_SETTLE_MS;
  const locator = await locatorFor(prefix, canonical, cryptoImpl);
  if (!storage) {
    throw new Error("PAYMENT_INTENT_STORAGE_UNAVAILABLE");
  }
  try {
    const existing = parseStoredKey(storage.getItem(locator.storageKey));
    if (existing) return existing;
    if (locks?.request) {
      return locks.request(`idempotency:${locator.storageKey}`, () =>
        storedOrCreate(storage, locator.storageKey, cryptoImpl),
      );
    }
    return consensusCreate(
      storage,
      locator.storageKey,
      cryptoImpl,
      wait,
      settleMs,
    );
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === "PAYMENT_INTENT_LOCK_TIMEOUT" ||
        error.message === "PAYMENT_INTENT_STORAGE_UNAVAILABLE")
    ) {
      throw error;
    }
    throw new Error("PAYMENT_INTENT_STORAGE_UNAVAILABLE", { cause: error });
  }
}

/** Remove somente o comando que acabou de receber uma resposta confirmada. */
export async function clearCommandIdempotencyKey(
  prefix,
  canonical,
  expectedKey,
  options = {},
) {
  const cryptoImpl = browserCrypto(options.cryptoImpl);
  const storage = browserStorage(options.storage);
  const locator = await locatorFor(prefix, canonical, cryptoImpl);
  if (!storage) return;
  try {
    if (parseStoredKey(storage.getItem(locator.storageKey)) === expectedKey) {
      storage.removeItem(locator.storageKey);
    }
  } catch {
    // A resposta ja foi confirmada; falha ao limpar storage nao reabre o risco
    // de duplicidade, apenas faz um retry futuro receber o replay anterior.
  }
}

/**
 * Mantem a mesma chave para o mesmo intent financeiro, inclusive depois de
 * timeout, refresh ou reabertura em outra tela. O payload nunca e persistido:
 * o localStorage recebe apenas SHA-256(intent) -> chave aleatoria.
 */
export async function paymentIntentIdempotencyKey(intent, options = {}) {
  return commandIdempotencyKey(
    STORAGE_PREFIX,
    canonicalIntent(intent),
    options,
  );
}

/** Remove somente o intent que acabou de receber uma resposta confirmada. */
export async function clearPaymentIntentIdempotencyKey(
  intent,
  expectedKey,
  options = {},
) {
  return clearCommandIdempotencyKey(
    STORAGE_PREFIX,
    canonicalIntent(intent),
    expectedKey,
    options,
  );
}
