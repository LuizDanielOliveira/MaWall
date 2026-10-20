import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { readSyntheticConfig, targetProof } from "../src/config.mjs";
import { executeSyntheticMonitor } from "../src/core.mjs";
import { createProcessAdapter } from "../src/process-adapter.mjs";
import { syntheticFailureLog } from "../src/errors.mjs";
import { validateHeartbeat } from "../../external-watchdog/src/ingest.mjs";

const FIRST_ID = "11111111-2222-4333-8444-555555555555";
const CANCEL_ID = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";

function config() {
  return {
    enabled: true,
    apiOrigin: "https://api.example.invalid",
    publicOrigin: "https://menu.example.invalid",
    storeSlug: "synthetic-sandbox",
    productId: "12345678-1234-4234-8234-123456789012",
    expectedStoreName: "MaWall Synthetic Sandbox",
    environment: "staging",
    quantity: 1,
    maxTotalCents: 5_000,
    timeoutMs: 10_000,
    stateFile: "/state/pending.json",
    watchdogUrl: "https://watchdog.example.invalid/heartbeat",
    watchdogToken: "x".repeat(32),
    releaseSha: "a".repeat(40),
  };
}

class FakeAdapter {
  constructor() {
    this.state = null;
    this.posts = [];
    this.heartbeats = [];
    this.cancelled = false;
  }

  async readState() {
    return this.state;
  }

  async writeState(_path, value) {
    this.state = structuredClone(value);
  }

  async clearState() {
    this.state = null;
  }

  async sendHeartbeat(value) {
    this.heartbeats.push(value);
  }

  async getJson(path) {
    if (path.endsWith("/status")) {
      return {
        open: true,
        reason: null,
        nextOpenAt: null,
        serverNow: "2026-08-12T12:00:00.000Z",
        staleAfter: "2026-08-12T12:01:00.000Z",
      };
    }
    if (path.endsWith("/menu")) {
      // Contrato da Loja V2: envelope { etag, categories } — o formato que a
      // producao serve desde 17/08 e que o primeiro run real provou em 21/08.
      return {
        etag: "fixture-etag",
        categories: [
          {
            id: "category",
            items: [
              {
                id: config().productId,
                available: true,
                priceCents: 1_500,
                modifierGroups: [],
              },
            ],
          },
        ],
      };
    }
    if (path.includes("/t/")) {
      return {
        journeyStep: this.cancelled ? "CANCELADO" : "PENDING_REVIEW",
        fulfillment: "PICKUP",
        totalCents: 1_500,
        serverNow: "2026-08-12T12:00:01.000Z",
        placedAt: "2026-08-12T12:00:00.000Z",
      };
    }
    return {
      name: config().expectedStoreName,
      slug: config().storeSlug,
      minOrderCents: 0,
      maxOrderCents: 5_000,
      fulfillment: { pickup: true, delivery: false },
      onlinePayment: {
        pix: this.pixMode ?? "disabled",
        requiredAboveCents: 0,
        ...(this.cardPolicy === undefined ? {} : { card: this.cardPolicy }),
      },
      ...(this.onDelivery ? { onDeliveryPayment: this.onDelivery } : {}),
    };
  }

  async postJson(path, body, headers) {
    this.posts.push({ path, body, headers });
    if (path.endsWith("/cancel")) {
      this.cancelled = true;
      return { status: "CANCELADO" };
    }
    return {
      trackingToken: "t".repeat(43),
      status: "PENDING_REVIEW",
      totalCents: 1_500,
      payment: null,
    };
  }
}

test("heartbeat retries only its identical confirmation after transient failures", async () => {
  for (const failure of ["timeout", "network", "server"]) {
    const adapter = new FakeAdapter();
    const bodies = [];
    adapter.sendHeartbeat = createProcessAdapter(
      { ...config(), timeoutMs: 10 },
      async (_url, init) => {
        bodies.push(init.body);
        if (bodies.length === 1) {
          if (failure === "server") return new Response(null, { status: 503 });
          if (failure === "network") throw new TypeError("private transport detail");
          return new Promise((_resolve, reject) => {
            init.signal.addEventListener("abort", () =>
              reject(new DOMException("private transport detail", "AbortError")),
            );
          });
        }
        return new Response(null, { status: 202 });
      },
    ).sendHeartbeat;
    const ids = [FIRST_ID, CANCEL_ID];
    const result = await executeSyntheticMonitor({
      config: config(),
      adapter,
      createId: () => ids.shift(),
    });
    assert.equal(result.status, "HEALTHY", failure);
    assert.equal(bodies.length, 2, failure);
    assert.equal(bodies[0], bodies[1], "retry preserves observedAt and payload");
    assert.equal(adapter.posts.length, 2, "order and cancellation are not retried");
    assert.equal(adapter.cancelled, true);
    assert.equal(adapter.state, null);
  }
});

test("exhausted heartbeat timeout reports confirmation failure after verified cancellation", async () => {
  const adapter = new FakeAdapter();
  const bodies = [];
  adapter.sendHeartbeat = createProcessAdapter(
    { ...config(), timeoutMs: 10 },
    async (_url, init) => {
      bodies.push(JSON.parse(init.body));
      if (bodies.at(-1).status === "failed") {
        return new Response(null, { status: 202 });
      }
      return new Promise((_resolve, reject) => {
        init.signal.addEventListener("abort", () =>
          reject(new DOMException("private transport detail", "AbortError")),
        );
      });
    },
  ).sendHeartbeat;
  const ids = [FIRST_ID, CANCEL_ID];
  await assert.rejects(
    executeSyntheticMonitor({ config: config(), adapter, createId: () => ids.shift() }),
    (error) => {
      assert.deepEqual(syntheticFailureLog(error), {
        event: "synthetic_monitor_failed",
        code: "SYNTHETIC_HEARTBEAT_TIMEOUT",
        stage: "heartbeat",
      });
      return true;
    },
  );
  assert.equal(adapter.posts.length, 2);
  assert.equal(adapter.cancelled, true);
  assert.equal(adapter.state, null);
  assert.equal(bodies.length, 3);
  assert.deepEqual(bodies[0], bodies[1]);
  assert.equal(bodies[2].status, "failed");
  assert.equal(bodies[2].stage, "heartbeat");
  validateHeartbeat(bodies[2], config(), new Date(bodies[2].observedAt));
});

test("heartbeat rejects permanent HTTP failures once and bounds persistent server failures", async () => {
  for (const status of [400, 401, 403, 409, 429, 500, 503]) {
    let calls = 0;
    const adapter = createProcessAdapter(config(), async () => {
      calls += 1;
      return new Response(null, { status });
    });
    await assert.rejects(adapter.sendHeartbeat({ status: "healthy" }), {
      code: status >= 500
        ? "SYNTHETIC_HEARTBEAT_UNAVAILABLE"
        : "SYNTHETIC_HEARTBEAT_REJECTED",
    });
    assert.equal(calls, status >= 500 ? 2 : 1, `HTTP ${status}`);
  }
});

test("failed state removal preserves recovery state and identifies the post-cancellation stage", async () => {
  const directory = await mkdtemp(join(tmpdir(), "mawall-synthetic-clear-"));
  try {
    const adapter = new FakeAdapter();
    adapter.clearState = createProcessAdapter(config()).clearState;
    const ids = [FIRST_ID, CANCEL_ID];
    await assert.rejects(
      executeSyntheticMonitor({
        config: { ...config(), stateFile: directory },
        adapter,
        createId: () => ids.shift(),
      }),
      (error) => {
        assert.deepEqual(syntheticFailureLog(error), {
          event: "synthetic_monitor_failed",
          code: "SYNTHETIC_STATE_CLEAR_FAILED",
          stage: "state-clear",
        });
        return true;
      },
    );
    assert.equal(adapter.cancelled, true);
    assert.equal(adapter.posts.length, 2);
    assert.equal(adapter.state.key, FIRST_ID);
    assert.equal(adapter.heartbeats.at(-1).stage, "state-clear");
  } finally {
    await rm(directory, { recursive: true });
  }
});

test("disabled monitor is inert", async () => {
  assert.deepEqual(readSyntheticConfig({}), { enabled: false });
  assert.deepEqual(
    await executeSyntheticMonitor({
      config: { enabled: false },
      adapter: null,
    }),
    { status: "DISABLED" },
  );
});

test("enabled config requires an exact sandbox proof and effects acknowledgement", () => {
  const base = {
    SYNTHETIC_MONITOR_ENABLED: "true",
    SYNTHETIC_API_ORIGIN: config().apiOrigin,
    SYNTHETIC_PUBLIC_ORIGIN: config().publicOrigin,
    SYNTHETIC_STORE_SLUG: config().storeSlug,
    SYNTHETIC_PRODUCT_ID: config().productId,
    SYNTHETIC_EXPECTED_STORE_NAME: config().expectedStoreName,
    SYNTHETIC_ENVIRONMENT: "staging",
    SYNTHETIC_WATCHDOG_URL: config().watchdogUrl,
    SYNTHETIC_WATCHDOG_TOKEN: "x".repeat(32),
    APP_GIT_SHA: "a".repeat(40),
    RAILWAY_VOLUME_MOUNT_PATH: "/var/lib/mawall-synthetic",
  };
  assert.throws(() => readSyntheticConfig(base), {
    code: "SYNTHETIC_SANDBOX_PROOF_INVALID",
  });
  const proof = targetProof({
    apiOrigin: base.SYNTHETIC_API_ORIGIN,
    publicOrigin: base.SYNTHETIC_PUBLIC_ORIGIN,
    storeSlug: base.SYNTHETIC_STORE_SLUG,
    productId: base.SYNTHETIC_PRODUCT_ID,
    expectedStoreName: base.SYNTHETIC_EXPECTED_STORE_NAME,
    watchdogUrl: base.SYNTHETIC_WATCHDOG_URL,
  });
  assert.throws(
    () => readSyntheticConfig({ ...base, SYNTHETIC_SANDBOX_PROOF: proof }),
    { code: "SYNTHETIC_EFFECTS_ACK_REQUIRED" },
  );
  const parsed = readSyntheticConfig({
    ...base,
    SYNTHETIC_SANDBOX_PROOF: proof,
    SYNTHETIC_EFFECTS_ACK: "CREATE_AND_CANCEL_SANDBOX_ORDER",
  });
  assert.equal(parsed.expectedProof, proof);
  assert.equal(parsed.releaseShaSource, "APP_GIT_SHA");
  assert.equal(
    parsed.watchdogUrl,
    "https://watchdog.example.invalid/heartbeat",
  );
  assert.equal(
    parsed.stateFile,
    "/var/lib/mawall-synthetic/pending.json",
    "the runtime default must stay inside the Railway requiredMountPath",
  );

  for (const invalidUrl of [
    "https://watchdog.example.invalid",
    "https://watchdog.example.invalid/heartbeats",
    "https://watchdog.example.invalid/heartbeat/",
    "https://watchdog.example.invalid:8443/heartbeat",
    "https://watchdog.example.invalid/heartbeat?forward=elsewhere",
  ]) {
    assert.throws(
      () =>
        readSyntheticConfig({
          ...base,
          SYNTHETIC_WATCHDOG_URL: invalidUrl,
        }),
      { code: "SYNTHETIC_WATCHDOG_URL_INVALID" },
    );
  }
  assert.throws(
    () =>
      readSyntheticConfig({
        ...base,
        SYNTHETIC_WATCHDOG_URL:
          "https://other-watchdog.example.invalid/heartbeat",
        SYNTHETIC_SANDBOX_PROOF: proof,
        SYNTHETIC_EFFECTS_ACK: "CREATE_AND_CANCEL_SANDBOX_ORDER",
      }),
    { code: "SYNTHETIC_SANDBOX_PROOF_INVALID" },
  );
  const enabled = {
    ...base,
    SYNTHETIC_SANDBOX_PROOF: proof,
    SYNTHETIC_EFFECTS_ACK: "CREATE_AND_CANCEL_SANDBOX_ORDER",
  };
  assert.equal(
    readSyntheticConfig({
      ...enabled,
      RAILWAY_GIT_COMMIT_SHA: "a".repeat(40),
    }).releaseShaSource,
    "RAILWAY_GIT_COMMIT_SHA",
  );
  assert.throws(
    () =>
      readSyntheticConfig({
        ...enabled,
        RAILWAY_GIT_COMMIT_SHA: "b".repeat(40),
      }),
    { code: "SYNTHETIC_RELEASE_SHA_CONFLICT" },
  );
});

test("http adapter always claims the attested public origin", async () => {
  // A guarda CSRF da API exige `Origin` publica em mutacao anonima; sem este
  // header, cada tick de producao morre em SYNTHETIC_HTTP_403 (SEV1 de 21/08).
  const seen = [];
  const fakeFetch = async (url, init) => {
    seen.push({ url, headers: init.headers });
    return new Response("{}", {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };
  const adapter = createProcessAdapter(config(), fakeFetch);
  await adapter.getJson("/api/public/v1/s/synthetic-sandbox/menu");
  await adapter.postJson("/api/public/v1/s/synthetic-sandbox/orders", "{}", {
    "Idempotency-Key": FIRST_ID,
  });
  assert.equal(seen.length, 2);
  for (const request of seen) {
    assert.equal(request.headers.Origin, config().publicOrigin);
  }
  assert.equal(seen[1].headers["Idempotency-Key"], FIRST_ID);
});

test("enabled config refuses a missing or non-origin public origin", () => {
  const proof = targetProof(config());
  const base = {
    SYNTHETIC_MONITOR_ENABLED: "true",
    SYNTHETIC_API_ORIGIN: config().apiOrigin,
    SYNTHETIC_PUBLIC_ORIGIN: config().publicOrigin,
    SYNTHETIC_STORE_SLUG: config().storeSlug,
    SYNTHETIC_PRODUCT_ID: config().productId,
    SYNTHETIC_EXPECTED_STORE_NAME: config().expectedStoreName,
    SYNTHETIC_ENVIRONMENT: "staging",
    SYNTHETIC_WATCHDOG_URL: config().watchdogUrl,
    SYNTHETIC_WATCHDOG_TOKEN: "x".repeat(32),
    APP_GIT_SHA: "a".repeat(40),
    RAILWAY_VOLUME_MOUNT_PATH: "/var/lib/mawall-synthetic",
    SYNTHETIC_SANDBOX_PROOF: proof,
    SYNTHETIC_EFFECTS_ACK: "CREATE_AND_CANCEL_SANDBOX_ORDER",
  };
  assert.equal(readSyntheticConfig(base).publicOrigin, config().publicOrigin);
  for (const invalid of [
    undefined,
    "http://menu.example.invalid",
    "https://menu.example.invalid/pedir",
    "https://menu.example.invalid/?x=1",
  ]) {
    assert.throws(
      () => readSyntheticConfig({ ...base, SYNTHETIC_PUBLIC_ORIGIN: invalid }),
      { code: "SYNTHETIC_PUBLIC_ORIGIN_INVALID" },
    );
  }
  // Prova v2 (sem a origem publica) tem que morrer alto, nunca validar.
  assert.throws(
    () =>
      readSyntheticConfig({
        ...base,
        SYNTHETIC_PUBLIC_ORIGIN: "https://evil.example.invalid",
      }),
    { code: "SYNTHETIC_SANDBOX_PROOF_INVALID" },
  );
});

test("enabled config fails closed when the Railway volume is missing or mounted elsewhere", () => {
  const enabled = { SYNTHETIC_MONITOR_ENABLED: "true" };
  assert.throws(() => readSyntheticConfig(enabled), {
    code: "SYNTHETIC_REQUIRED_VOLUME_MISSING",
  });
  assert.throws(
    () =>
      readSyntheticConfig({
        ...enabled,
        RAILWAY_VOLUME_MOUNT_PATH: "/tmp/ephemeral",
      }),
    { code: "SYNTHETIC_REQUIRED_VOLUME_INVALID" },
  );
});

test("deployment bootstrap owns only the required mount and drops privileges before Node", async () => {
  const [manifest, dockerfile, dockerignore, entrypoint] = await Promise.all([
    readFile(
      new URL(
        "../../../deploy/railway/synthetic-monitor/railway.json",
        import.meta.url,
      ),
      "utf8",
    ).then(JSON.parse),
    readFile(
      new URL(
        "../../../deploy/railway/synthetic-monitor/Dockerfile",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../../../deploy/railway/synthetic-monitor/Dockerfile.dockerignore",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../../../deploy/railway/synthetic-monitor/entrypoint.sh",
        import.meta.url,
      ),
      "utf8",
    ),
  ]);

  assert.equal(manifest.deploy.requiredMountPath, "/var/lib/mawall-synthetic");
  assert.match(dockerfile, /RUN command -v setpriv >\/dev\/null/u);
  assert.match(
    dockerfile,
    /ENTRYPOINT \["\/usr\/local\/bin\/mawall-synthetic-entrypoint"\]/u,
  );
  assert.match(
    dockerfile,
    /CMD \["\/usr\/local\/bin\/node", "\/opt\/mawall-synthetic\/src\/cli\.mjs"\]/u,
  );
  assert.doesNotMatch(dockerfile, /^USER\s+/mu);
  assert.match(
    dockerignore,
    /!deploy\/railway\/synthetic-monitor\/entrypoint\.sh/u,
  );
  assert.match(entrypoint, /RAILWAY_VOLUME_MOUNT_PATH/u);
  assert.match(entrypoint, /chown "\$\{runtime_uid\}:\$\{runtime_gid\}"/u);
  assert.match(entrypoint, /chmod 0700/u);
  assert.match(entrypoint, /exec setpriv/u);
  assert.match(entrypoint, /--clear-groups/u);
  assert.match(entrypoint, /--no-new-privs/u);
  assert.match(entrypoint, /-- "\$@"/u);
  assert.doesNotMatch(entrypoint, /\benv\b|set -x|printenv/u);
});

test("creates, tracks and cancels one pickup/cash sandbox order", async () => {
  const adapter = new FakeAdapter();
  const ids = [FIRST_ID, CANCEL_ID];
  const result = await executeSyntheticMonitor({
    config: config(),
    adapter,
    clock: () => new Date("2026-08-12T12:00:00.000Z"),
    createId: () => ids.shift(),
  });

  assert.equal(result.status, "HEALTHY");
  assert.equal(adapter.state, null);
  assert.equal(adapter.posts.length, 2);
  const submit = adapter.posts[0];
  assert.equal(submit.headers["Idempotency-Key"], FIRST_ID);
  assert.equal(JSON.parse(submit.body).clientRequestId, FIRST_ID);
  assert.equal(JSON.parse(submit.body).paymentIntent, "CASH_ON_DELIVERY");
  assert.equal(JSON.parse(submit.body).fulfillment, "PICKUP");
  assert.equal(adapter.posts[1].headers["Idempotency-Key"], CANCEL_ID);
  const producedHeartbeat = adapter.heartbeats.at(-1);
  assert.equal(producedHeartbeat.status, "healthy");
  assert.equal(Object.hasOwn(producedHeartbeat, "code"), false);
  assert.doesNotThrow(() =>
    validateHeartbeat(
      producedHeartbeat,
      { environment: config().environment },
      new Date(producedHeartbeat.observedAt),
    ),
  );
});

/*
 * A ATESTACAO DA LOJA — o que ela mede, e o afrouxamento que foi desfeito.
 *
 * Este robo faz um pedido DE VERDADE, a cada ciclo, sem ninguem olhando, numa
 * loja PUBLICADA. A unica coisa que torna isso seguro e a loja nao ter como
 * receber dinheiro.
 *
 * A verificacao ja foi afrouxada uma vez e voltou no mesmo dia. Um backfill
 * ligou Pix em toda filial, o robo passou a reprovar, e a primeira correcao
 * trocou a igualdade por "nao pode ser `required`" — argumentando que um pedido
 * em dinheiro nao cria cobranca. Verdadeiro, e mesmo assim errado: media se o
 * ROBO corria risco, quando o que a linha protege e se a LOJA esta num estado
 * que alguem autorizou. O conserto certo era o estado, nao a regua.
 *
 * Os casos abaixo fixam a regua alta — inclusive o cartao, que a versao
 * original nem olhava.
 */

test("loja de teste NAO pode oferecer Pix ao publico", async () => {
  // O estado que o backfill criou. Reprovar aqui e o alarme funcionando: a
  // vitrine de teste esta anunciando pagamento real para quem passar pelo link.
  const adapter = new FakeAdapter();
  adapter.pixMode = "offered";

  await assert.rejects(
    executeSyntheticMonitor({
      config: config(),
      adapter,
      clock: () => new Date("2026-08-12T12:00:00.000Z"),
      createId: () => FIRST_ID,
    }),
    { code: "SYNTHETIC_STORE_ATTESTATION_FAILED" },
  );
  // Nada foi enviado: a atestacao roda ANTES do pedido, e e por isso que
  // nenhum pedido de verdade nasce quando a loja sai do contrato.
  assert.equal(adapter.posts.length, 0);
});

test("`required` reprova pelo mesmo motivo, e nao por um motivo pior", async () => {
  const adapter = new FakeAdapter();
  adapter.pixMode = "required";

  await assert.rejects(
    executeSyntheticMonitor({
      config: config(),
      adapter,
      clock: () => new Date("2026-08-12T12:00:00.000Z"),
      createId: () => FIRST_ID,
    }),
    { code: "SYNTHETIC_STORE_ATTESTATION_FAILED" },
  );
  assert.equal(adapter.posts.length, 0);
});

test("loja de teste NAO pode oferecer cartao — o buraco que a versao antiga tinha", async () => {
  /*
   * `publicOrderAcceptsOnlineCard` passou a nascer LIGADA. Basta esta loja
   * ganhar um vinculo com chave publica para o cartao aparecer na vitrine sem
   * ninguem decidir, e a assercao original nao olhava para la.
   */
  const adapter = new FakeAdapter();
  adapter.cardPolicy = {
    mode: "offered",
    provider: "mercadopago",
    publicKey: "APP_USR-chave-publica",
    maxInstallments: 1,
    minInstallmentCents: 0,
    environment: "production",
  };

  await assert.rejects(
    executeSyntheticMonitor({
      config: config(),
      adapter,
      clock: () => new Date("2026-08-12T12:00:00.000Z"),
      createId: () => FIRST_ID,
    }),
    { code: "SYNTHETIC_STORE_ATTESTATION_FAILED" },
  );
  assert.equal(adapter.posts.length, 0);
});

test("cartao ausente e cartao DESLIGADO sao os dois estados que passam", async () => {
  /*
   * `null` e o contrato de "esta API nao tem cartao"; `mode: 'disabled'` e a
   * instalacao que tem e cuja filial escolheu nao usar. Os dois significam que
   * o cliente nao ve cartao, e amontoa-los num so faria a assercao reprovar uma
   * loja perfeitamente segura.
   */
  for (const card of [undefined, null, { mode: "disabled" }]) {
    const adapter = new FakeAdapter();
    adapter.cardPolicy = card;
    const ids = [FIRST_ID, CANCEL_ID];

    const result = await executeSyntheticMonitor({
      config: config(),
      adapter,
      clock: () => new Date("2026-08-12T12:00:00.000Z"),
      createId: () => ids.shift(),
    });

    assert.equal(result.status, "HEALTHY");
  }
});

test("loja que DESLIGOU dinheiro na porta reprova antes de pedir", async () => {
  // Esta nao e sobre seguranca: e a forma que o robo usa. Sem ela o servidor
  // recusa o pedido dele com 400, e descobrir no envio e descobrir tarde.
  const adapter = new FakeAdapter();
  adapter.onDelivery = { cash: false, card: true, pix: true, voucher: false };

  await assert.rejects(
    executeSyntheticMonitor({
      config: config(),
      adapter,
      clock: () => new Date("2026-08-12T12:00:00.000Z"),
      createId: () => FIRST_ID,
    }),
    { code: "SYNTHETIC_STORE_ATTESTATION_FAILED" },
  );
  assert.equal(adapter.posts.length, 0);
});

test("API sem o campo novo continua passando", async () => {
  /*
   * `onDeliveryPayment` nao existia antes desta frente. Exigir presenca aqui
   * faria o robo reprovar toda vez que subisse antes da API.
   */
  const adapter = new FakeAdapter();
  adapter.onDelivery = null;
  const ids = [FIRST_ID, CANCEL_ID];

  const result = await executeSyntheticMonitor({
    config: config(),
    adapter,
    clock: () => new Date("2026-08-12T12:00:00.000Z"),
    createId: () => ids.shift(),
  });

  assert.equal(result.status, "HEALTHY");
});

test("persists before submit and replays byte-identical state after unknown outcome", async () => {
  const adapter = new FakeAdapter();
  const originalPost = adapter.postJson.bind(adapter);
  let failOnce = true;
  adapter.postJson = async (path, body, headers) => {
    if (!path.endsWith("/cancel") && failOnce) {
      failOnce = false;
      adapter.posts.push({ path, body, headers });
      throw Object.assign(new Error("network secret must not escape"), {
        code: "SYNTHETIC_HTTP_UNAVAILABLE",
      });
    }
    return originalPost(path, body, headers);
  };
  const ids = [FIRST_ID, CANCEL_ID];
  await executeSyntheticMonitor({
    config: config(),
    adapter,
    createId: () => ids.shift(),
  });
  assert.equal(adapter.posts[0].body, adapter.posts[1].body);
  assert.equal(
    adapter.posts[0].headers["Idempotency-Key"],
    adapter.posts[1].headers["Idempotency-Key"],
  );
});

test("keeps recovery state and emits only a safe failure code", async () => {
  const adapter = new FakeAdapter();
  adapter.getJson = async (path) => {
    if (path.endsWith("/status")) {
      return {
        open: false,
        reason: "secret opening note",
        nextOpenAt: null,
        serverNow: "2026-08-12T12:00:00.000Z",
        staleAfter: "2026-08-12T12:01:00.000Z",
      };
    }
    throw new Error("unexpected");
  };
  await assert.rejects(executeSyntheticMonitor({ config: config(), adapter }), {
    code: "SYNTHETIC_STOREFRONT_NOT_OPEN",
  });
  const heartbeat = adapter.heartbeats.at(-1);
  assert.deepEqual(
    { ...heartbeat, observedAt: "<iso>" },
    {
      source: "synthetic-monitor",
      environment: "staging",
      observedAt: "<iso>",
      status: "failed",
      releaseSha: "a".repeat(40),
      code: "SYNTHETIC_STOREFRONT_NOT_OPEN",
      stage: "state-recovery",
    },
  );
  assert.match(heartbeat.observedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(
    JSON.stringify(adapter.heartbeats).includes("secret opening note"),
    false,
  );
});

test("reconciles a prior journal before making a new order", async () => {
  const adapter = new FakeAdapter();
  const snapshot = JSON.stringify({
    clientRequestId: FIRST_ID,
    customerName: "MaWall Synthetic Monitor",
    customerPhone: "11900000000",
    items: [{ productId: config().productId, quantity: 1 }],
    fulfillment: "PICKUP",
    paymentIntent: "CASH_ON_DELIVERY",
    elapsedMs: 5_000,
  });
  adapter.state = {
    version: 1,
    storeSlug: config().storeSlug,
    key: FIRST_ID,
    cancelKey: CANCEL_ID,
    snapshot,
    totalCents: 1_500,
    preparedAt: "2026-08-12T11:45:00.000Z",
  };
  const result = await executeSyntheticMonitor({
    config: config(),
    adapter,
    createId: () => {
      throw new Error("must not create a second transaction");
    },
  });
  assert.equal(result.recovered, true);
  assert.equal(adapter.state, null);
});

test("commercial 409 identifies its stage while preserving the exact pending journal", async () => {
  const adapter = new FakeAdapter();
  const originalPost = adapter.postJson.bind(adapter);
  const http = createProcessAdapter(
    config(),
    async () =>
      new Response(
        JSON.stringify({
          code: "PUBLIC_STORE_UNAVAILABLE",
          message: "sensitive commercial context",
          token: "secret-tracking-token",
        }),
        { status: 409, headers: { "content-type": "application/json" } },
      ),
  );
  adapter.postJson = http.postJson;
  const ids = [FIRST_ID, CANCEL_ID];
  await assert.rejects(
    executeSyntheticMonitor({
      config: config(),
      adapter,
      createId: () => ids.shift(),
    }),
    (error) => {
      assert.deepEqual(syntheticFailureLog(error), {
        event: "synthetic_monitor_failed",
        code: "SYNTHETIC_HTTP_409",
        stage: "submit",
        businessCode: "PUBLIC_STORE_UNAVAILABLE",
      });
      assert.doesNotMatch(
        JSON.stringify(syntheticFailureLog(error)),
        /sensitive|secret|token/,
      );
      return true;
    },
  );
  const pending = structuredClone(adapter.state);
  assert.equal(pending.key, FIRST_ID);
  assert.equal(adapter.heartbeats.at(-1).status, "failed");
  assert.equal(adapter.heartbeats.at(-1).stage, "submit");
  adapter.postJson = originalPost;
  const result = await executeSyntheticMonitor({
    config: config(),
    adapter,
    createId: () => {
      throw Error("must replay, not recreate");
    },
  });
  assert.equal(result.recovered, true);
  assert.equal(adapter.posts[0].body, pending.snapshot);
  assert.equal(adapter.posts[0].headers["Idempotency-Key"], FIRST_ID);
  assert.equal(adapter.state, null);
});

test("rejected bodies cannot inject logs or force an unbounded JSON read", async () => {
  for (const [body, contentType] of [
    [
      JSON.stringify({ code: "SECRET_CUSTOMER_TOKEN", message: "private" }),
      "application/json",
    ],
    [
      JSON.stringify({
        code: "PUBLIC_STORE_UNAVAILABLE",
        padding: "x".repeat(4096),
      }),
      "application/json",
    ],
    ["not-json private content", "application/json"],
    ["<html>private content</html>", "text/html"],
  ]) {
    const adapter = createProcessAdapter(
      config(),
      async () =>
        new Response(body, {
          status: 409,
          headers: { "content-type": contentType },
        }),
    );
    await assert.rejects(adapter.getJson("/diagnostic"), (error) => {
      assert.deepEqual(syntheticFailureLog(error), {
        event: "synthetic_monitor_failed",
        code: "SYNTHETIC_HTTP_409",
      });
      return true;
    });
  }
});

/*
 * A ADMISSAO PROPRIA NA API (02/10/2026, decisao D6).
 *
 * Desde 01/10 o Turnstile guarda o POST de pedido e o robo morria em
 * SYNTHETIC_HTTP_400 PUBLIC_CHECKOUT_CAPTCHA_REQUIRED a cada ciclo. O segredo
 * de admissao vai SO no POST de pedido, vive SO na memoria do processo, e
 * nunca chega ao journal, ao heartbeat ou ao log de falha.
 */
const ADMISSION_SECRET = "s".repeat(24) + "-admissao-canario-0123456789";

function enabledEnvironment(extra = {}) {
  return {
    SYNTHETIC_MONITOR_ENABLED: "true",
    SYNTHETIC_API_ORIGIN: config().apiOrigin,
    SYNTHETIC_PUBLIC_ORIGIN: config().publicOrigin,
    SYNTHETIC_STORE_SLUG: config().storeSlug,
    SYNTHETIC_PRODUCT_ID: config().productId,
    SYNTHETIC_EXPECTED_STORE_NAME: config().expectedStoreName,
    SYNTHETIC_ENVIRONMENT: "staging",
    SYNTHETIC_WATCHDOG_URL: config().watchdogUrl,
    SYNTHETIC_WATCHDOG_TOKEN: "x".repeat(32),
    APP_GIT_SHA: "a".repeat(40),
    RAILWAY_VOLUME_MOUNT_PATH: "/var/lib/mawall-synthetic",
    SYNTHETIC_SANDBOX_PROOF: targetProof(config()),
    SYNTHETIC_EFFECTS_ACK: "CREATE_AND_CANCEL_SANDBOX_ORDER",
    ...extra,
  };
}

test("admission secret is optional, strict when present, and outside the sandbox proof", () => {
  // Ausente ou vazio: sem admissao, e o robo segue igual (API sem captcha).
  assert.equal(readSyntheticConfig(enabledEnvironment()).admissionSecret, null);
  assert.equal(
    readSyntheticConfig(
      enabledEnvironment({ SYNTHETIC_MONITOR_ADMISSION_SECRET: "  " }),
    ).admissionSecret,
    null,
  );
  // Presente: a MESMA prova sandbox continua valendo (credencial nao e alvo).
  assert.equal(
    readSyntheticConfig(
      enabledEnvironment({
        SYNTHETIC_MONITOR_ADMISSION_SECRET: ADMISSION_SECRET,
      }),
    ).admissionSecret,
    ADMISSION_SECRET,
  );
  // Curto demais e erro alto, com codigo proprio — nunca um vermelho mudo.
  assert.throws(
    () =>
      readSyntheticConfig(
        enabledEnvironment({ SYNTHETIC_MONITOR_ADMISSION_SECRET: "curto" }),
      ),
    { code: "SYNTHETIC_ADMISSION_SECRET_INVALID" },
  );
});

test("only the order POST carries the admission header; cancel and reads never do", async () => {
  const adapter = new FakeAdapter();
  const ids = [FIRST_ID, CANCEL_ID];
  const result = await executeSyntheticMonitor({
    config: { ...config(), admissionSecret: ADMISSION_SECRET },
    adapter,
    clock: () => new Date("2026-10-02T12:00:00.000Z"),
    createId: () => ids.shift(),
  });

  assert.equal(result.status, "HEALTHY");
  const [submit, cancel] = adapter.posts;
  assert.ok(submit.path.endsWith("/orders"));
  assert.equal(
    submit.headers["x-synthetic-monitor-admission"],
    ADMISSION_SECRET,
  );
  assert.equal(submit.headers["Idempotency-Key"], FIRST_ID);
  assert.ok(cancel.path.endsWith("/cancel"));
  assert.equal(
    Object.hasOwn(cancel.headers, "x-synthetic-monitor-admission"),
    false,
  );
  // O segredo nunca entra no heartbeat nem no corpo do pedido.
  assert.doesNotMatch(JSON.stringify(adapter.heartbeats), /admissao-canario/);
  assert.doesNotMatch(submit.body, /admissao-canario/);
});

test("without the secret the order POST is byte-identical to before", async () => {
  const adapter = new FakeAdapter();
  const ids = [FIRST_ID, CANCEL_ID];
  await executeSyntheticMonitor({
    config: { ...config(), admissionSecret: null },
    adapter,
    clock: () => new Date("2026-10-02T12:00:00.000Z"),
    createId: () => ids.shift(),
  });
  assert.deepEqual(adapter.posts[0].headers, { "Idempotency-Key": FIRST_ID });
});

test("the admission secret never reaches the journal, even when the submit fails", async () => {
  const adapter = new FakeAdapter();
  const writes = [];
  const originalWrite = adapter.writeState.bind(adapter);
  adapter.writeState = async (path, value) => {
    writes.push(JSON.stringify(value));
    return originalWrite(path, value);
  };
  const http = createProcessAdapter(
    config(),
    async () =>
      new Response(
        JSON.stringify({ code: "PUBLIC_CHECKOUT_CAPTCHA_REQUIRED" }),
        { status: 400, headers: { "content-type": "application/json" } },
      ),
  );
  adapter.postJson = http.postJson;
  const ids = [FIRST_ID, CANCEL_ID];
  await assert.rejects(
    executeSyntheticMonitor({
      config: { ...config(), admissionSecret: ADMISSION_SECRET },
      adapter,
      createId: () => ids.shift(),
    }),
    (error) => {
      assert.deepEqual(syntheticFailureLog(error), {
        event: "synthetic_monitor_failed",
        code: "SYNTHETIC_HTTP_400",
        stage: "submit",
        businessCode: "PUBLIC_CHECKOUT_CAPTCHA_REQUIRED",
      });
      assert.doesNotMatch(
        JSON.stringify(syntheticFailureLog(error)),
        /admissao-canario/,
      );
      return true;
    },
  );
  assert.ok(writes.length > 0);
  for (const written of writes) {
    assert.doesNotMatch(written, /admissao-canario/);
  }
  assert.doesNotMatch(JSON.stringify(adapter.state), /admissao-canario/);
});

test("http adapter forwards the admission header to fetch without touching it", async () => {
  const seen = [];
  const adapter = createProcessAdapter(config(), async (url, init) => {
    seen.push(init.headers);
    return new Response("{}", {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  });
  await adapter.postJson("/api/public/v1/s/synthetic-sandbox/orders", "{}", {
    "Idempotency-Key": FIRST_ID,
    "x-synthetic-monitor-admission": ADMISSION_SECRET,
  });
  assert.equal(seen[0]["x-synthetic-monitor-admission"], ADMISSION_SECRET);
  assert.equal(seen[0].Origin, config().publicOrigin);
});

test("an account wall on the sentinel store names itself in the failure log", async () => {
  const adapter = new FakeAdapter();
  adapter.postJson = createProcessAdapter(
    config(),
    async () =>
      new Response(JSON.stringify({ code: "CUSTOMER_SESSION_REQUIRED" }), {
        status: 401,
        headers: { "content-type": "application/json" },
      }),
  ).postJson;
  const ids = [FIRST_ID, CANCEL_ID];
  await assert.rejects(
    executeSyntheticMonitor({
      config: config(),
      adapter,
      createId: () => ids.shift(),
    }),
    (error) => {
      assert.deepEqual(syntheticFailureLog(error), {
        event: "synthetic_monitor_failed",
        code: "SYNTHETIC_HTTP_401",
        stage: "submit",
        businessCode: "CUSTOMER_SESSION_REQUIRED",
      });
      return true;
    },
  );
});
