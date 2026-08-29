import assert from "node:assert/strict";
import { createHash, webcrypto } from "node:crypto";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import {
  clearPaymentIntentIdempotencyKey,
  paymentIntentIdempotencyKey,
} from "./payment-intent-idempotency.js";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

function storageFixture() {
  const values = new Map();
  return {
    values,
    get length() {
      return values.size;
    },
    key(index) {
      return [...values.keys()][index] ?? null;
    },
    getItem(key) {
      return values.get(key) ?? null;
    },
    setItem(key, value) {
      values.set(key, value);
    },
    removeItem(key) {
      values.delete(key);
    },
  };
}

const baseIntent = {
  billId: "bill-123",
  method: "PIX_EXTERNAL",
  amountCents: 5_000,
  note: "Pagamento balcÃ£o",
};

test("reuses the financial intent key after timeout or component remount", async () => {
  const storage = storageFixture();
  const first = await paymentIntentIdempotencyKey(baseIntent, {
    storage,
    cryptoImpl: webcrypto,
    locks: null,
    settleMs: 0,
  });
  const retry = await paymentIntentIdempotencyKey(
    { ...baseIntent },
    {
      storage,
      cryptoImpl: webcrypto,
      locks: null,
      settleMs: 0,
    },
  );

  assert.equal(retry, first);
  assert.equal(storage.values.size, 1);
  assert.doesNotMatch([...storage.values.keys()][0], /Pagamento|PIX|bill-123/);
});

test("creates another key only when the intent changes or a success clears it", async () => {
  const storage = storageFixture();
  const first = await paymentIntentIdempotencyKey(baseIntent, {
    storage,
    cryptoImpl: webcrypto,
    locks: null,
    settleMs: 0,
  });
  const changed = await paymentIntentIdempotencyKey(
    { ...baseIntent, amountCents: 4_000 },
    { storage, cryptoImpl: webcrypto, locks: null, settleMs: 0 },
  );
  assert.notEqual(changed, first);

  await clearPaymentIntentIdempotencyKey(baseIntent, "another-key", {
    storage,
    cryptoImpl: webcrypto,
    locks: null,
    settleMs: 0,
  });
  assert.equal(
    await paymentIntentIdempotencyKey(baseIntent, {
      storage,
      cryptoImpl: webcrypto,
      locks: null,
      settleMs: 0,
    }),
    first,
  );

  await clearPaymentIntentIdempotencyKey(baseIntent, first, {
    storage,
    cryptoImpl: webcrypto,
    locks: null,
    settleMs: 0,
  });
  const nextLegitimateIntent = await paymentIntentIdempotencyKey(baseIntent, {
    storage,
    cryptoImpl: webcrypto,
    locks: null,
    settleMs: 0,
  });
  assert.notEqual(nextLegitimateIntent, first);
});

test("two equal-value bill splits receive distinct financial intents", async () => {
  const storage = storageFixture();
  const options = { storage, cryptoImpl: webcrypto, locks: null, settleMs: 0 };
  const first = await paymentIntentIdempotencyKey(
    { ...baseIntent, billSplitId: "split-a" },
    options,
  );
  const second = await paymentIntentIdempotencyKey(
    { ...baseIntent, billSplitId: "split-b" },
    options,
  );
  assert.notEqual(first, second);
});

/**
 * NOVO EM 15/08/2026 (contrato alterado de proposito).
 *
 * "Guardar na carteira porque o caixa esta fechado" e um comando financeiro
 * DIFERENTE do mesmo recebimento sem motivo: o servidor calcula a impressao
 * digital sobre o corpo inteiro. Enquanto `walletReason` ficou de fora da
 * identidade, a tentativa recusada com CASH_REGISTER_REQUIRED prendia a chave,
 * e a retentativa pela carteira — a unica saida com o cliente na frente —
 * levava 409 IDEMPOTENCY_FINGERPRINT_MISMATCH. O campo entra SO quando existe,
 * exatamente como `billSplitId`, para preservar o hash v1 de tudo que ja foi
 * persistido (o teste do digest abaixo continua valendo sem alteracao).
 */
test("holding the payment in the wallet is a different financial intent", async () => {
  const storage = storageFixture();
  const options = { storage, cryptoImpl: webcrypto, locks: null, settleMs: 0 };
  const refused = await paymentIntentIdempotencyKey(baseIntent, options);
  const heldInWallet = await paymentIntentIdempotencyKey(
    { ...baseIntent, walletReason: "caixa fechado no fim do turno" },
    options,
  );
  assert.notEqual(heldInWallet, refused);

  // Espaco em branco nao cria comando novo, e o mesmo motivo reusa a chave.
  assert.equal(
    await paymentIntentIdempotencyKey(
      { ...baseIntent, walletReason: "  " },
      options,
    ),
    refused,
  );
  assert.equal(
    await paymentIntentIdempotencyKey(
      { ...baseIntent, walletReason: "caixa fechado no fim do turno" },
      options,
    ),
    heldInWallet,
  );
});

test("two tabs converge on one key and the portable hash remains persistent", async () => {
  const storage = storageFixture();
  const options = {
    storage,
    cryptoImpl: null,
    locks: null,
    settleMs: 0,
    wait: () => new Promise((resolve) => setTimeout(resolve, 0)),
  };
  const [left, right] = await Promise.all([
    paymentIntentIdempotencyKey(baseIntent, options),
    paymentIntentIdempotencyKey({ ...baseIntent }, options),
  ]);
  assert.equal(left, right);
  const persistedKeys = [...storage.values.keys()].filter(
    (key) => !key.includes(":claim:"),
  );
  assert.equal(persistedKeys.length, 1);
  const expectedDigest = createHash("sha256")
    .update(
      JSON.stringify([
        "payment-intent-v1",
        baseIntent.billId,
        baseIntent.method,
        baseIntent.amountCents,
        baseIntent.note,
      ]),
    )
    .digest("hex");
  assert.equal(
    persistedKeys[0],
    `restaurant-os:payment-intent:v1:${expectedDigest}`,
  );
});

test("fails closed when no cross-refresh storage is available", async () => {
  await assert.rejects(
    paymentIntentIdempotencyKey(baseIntent, {
      storage: null,
      cryptoImpl: null,
      locks: null,
    }),
    /PAYMENT_INTENT_STORAGE_UNAVAILABLE/,
  );
});

test("a 2xx followed by refresh failure keeps the key until UI confirmation", async () => {
  const storage = storageFixture();
  const options = {
    storage,
    cryptoImpl: webcrypto,
    locks: null,
    settleMs: 0,
  };
  const sentKey = await paymentIntentIdempotencyKey(baseIntent, options);

  // O HTTP terminou, mas a UI ainda nao confirmou o refresh: nao limpa.
  const retryAfterRefreshFailure = await paymentIntentIdempotencyKey(
    baseIntent,
    options,
  );
  assert.equal(retryAfterRefreshFailure, sentKey);

  await clearPaymentIntentIdempotencyKey(baseIntent, sentKey, options);
  const nextLegitimatePayment = await paymentIntentIdempotencyKey(
    baseIntent,
    options,
  );
  assert.notEqual(nextLegitimatePayment, sentKey);
});

test("a late confirmation cannot clear a newer legitimate payment intent", async () => {
  const storage = storageFixture();
  const options = {
    storage,
    cryptoImpl: webcrypto,
    locks: null,
    settleMs: 0,
  };
  const firstKey = await paymentIntentIdempotencyKey(baseIntent, options);
  await clearPaymentIntentIdempotencyKey(baseIntent, firstKey, options);
  const secondKey = await paymentIntentIdempotencyKey(baseIntent, options);
  assert.notEqual(secondKey, firstKey);

  await clearPaymentIntentIdempotencyKey(baseIntent, firstKey, options);
  assert.equal(
    await paymentIntentIdempotencyKey(baseIntent, options),
    secondKey,
  );
});

test("the request keeps its key until every UI flow confirms after refresh", () => {
  const source = readFileSync(new URL("./api.ts", import.meta.url), "utf8");
  assert.match(
    source,
    /async registerBillPayment[\s\S]*?paymentIntentIdempotencyKey\(intent\)[\s\S]*?return \{ bill, idempotencyKey \}[\s\S]*?async confirmBillPaymentIntent/,
  );
  const registerBlock = source.match(
    /async registerBillPayment[\s\S]*?(?=async confirmBillPaymentIntent)/,
  )?.[0];
  assert.match(
    registerBlock ?? "",
    /IDEMPOTENCY_RECONCILED_NO_RETRY[\s\S]*?clearPaymentIntentIdempotencyKey\(intent, idempotencyKey\)[\s\S]*?throw new ApiError/,
  );
  const confirmBlock = source.match(
    /async confirmBillPaymentIntent[\s\S]*?(?=\n\s{2}[a-zA-Z].*\()/,
  )?.[0];
  assert.match(
    confirmBlock ?? "",
    /idempotencyKey: string[\s\S]*?clearPaymentIntentIdempotencyKey\(intent, idempotencyKey\)/,
  );
  assert.doesNotMatch(
    confirmBlock ?? "",
    /paymentIntentIdempotencyKey\(intent\)/,
  );

  for (const relative of [
    "../components/billing/BillingCenter.tsx",
    "../components/table-action/TableActionDrawer.tsx",
    // O TableOperationModal delega o registro de pagamentos ao PaymentPanel.
    "../components/table-action/PaymentPanel.tsx",
    "../waiter/routes/WaiterCheckout.tsx",
  ]) {
    const caller = readFileSync(new URL(relative, import.meta.url), "utf8");
    assert.match(caller, /registerBillPayment[\s\S]*?confirmBillPaymentIntent/);
  }
});
