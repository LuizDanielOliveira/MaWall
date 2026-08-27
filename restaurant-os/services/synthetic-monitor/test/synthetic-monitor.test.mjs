import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { readSyntheticConfig, targetProof } from "../src/config.mjs";
import { executeSyntheticMonitor } from "../src/core.mjs";
import { createProcessAdapter } from "../src/process-adapter.mjs";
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
 * A ATESTACAO DA LOJA — o que ela mede desde 27/08/2026, e o que ela media
 * antes.
 *
 * ELA EXIGIA `onlinePayment.pix === "disabled"`, e isso derrubou o robo em
 * producao a cada ciclo. A intencao era certa e continua valendo: este robo faz
 * um pedido DE VERDADE numa loja publicada, e precisa saber antes que nenhum
 * dinheiro pode se mover. O erro foi medir um PROXY — "nao ha trilho online
 * ligado" — em vez do fato.
 *
 * As duas frases eram a mesma enquanto o Pix online nascia desligado. Deixaram
 * de ser quando ele passou a nascer `OFFERED` e uma migration ligou o modo em
 * toda filial: a loja continuava incapaz de cobrar um pedido em DINHEIRO, e a
 * assercao reprovava mesmo assim.
 */

test("loja que OFERECE Pix online nao derruba o robo — ele paga em dinheiro", async () => {
  // O caso exato que quebrou producao. Oferecer Pix nao cria cobranca nenhuma
  // num pedido `CASH_ON_DELIVERY`; a loja so passou a mostrar mais uma opcao.
  const adapter = new FakeAdapter();
  adapter.pixMode = "offered";
  const ids = [FIRST_ID, CANCEL_ID];

  const result = await executeSyntheticMonitor({
    config: config(),
    adapter,
    clock: () => new Date("2026-08-12T12:00:00.000Z"),
    createId: () => ids.shift(),
  });

  assert.equal(result.status, "HEALTHY");
});

test("loja que EXIGE pre-pagamento reprova antes de pedir", async () => {
  /*
   * `required` acima do piso faz o servidor recusar um pedido em dinheiro com
   * 400. O robo pararia de qualquer jeito — a diferenca e parar com um codigo
   * que diz o motivo, em vez de um 400 no meio do pedido.
   */
  const adapter = new FakeAdapter();
  adapter.pixMode = "required";
  const ids = [FIRST_ID, CANCEL_ID];

  await assert.rejects(
    executeSyntheticMonitor({
      config: config(),
      adapter,
      clock: () => new Date("2026-08-12T12:00:00.000Z"),
      createId: () => ids.shift(),
    }),
    { code: "SYNTHETIC_STORE_ATTESTATION_FAILED" },
  );
  // Nada foi enviado: a atestacao roda ANTES do pedido, e e por isso que
  // nenhum pedido de verdade nasce quando a loja sai do contrato.
  assert.equal(adapter.posts.length, 0);
});

test("loja que DESLIGOU dinheiro na porta reprova antes de pedir", async () => {
  // A forma que o robo usa. Sem ela ele nao tem como pedir, e descobrir isso
  // no 400 do envio seria descobrir tarde.
  const adapter = new FakeAdapter();
  adapter.onDelivery = { cash: false, card: true, pix: true, voucher: false };
  const ids = [FIRST_ID, CANCEL_ID];

  await assert.rejects(
    executeSyntheticMonitor({
      config: config(),
      adapter,
      clock: () => new Date("2026-08-12T12:00:00.000Z"),
      createId: () => ids.shift(),
    }),
    { code: "SYNTHETIC_STORE_ATTESTATION_FAILED" },
  );
  assert.equal(adapter.posts.length, 0);
});

test("API sem o campo novo continua passando", async () => {
  /*
   * `onDeliveryPayment` nao existia antes desta frente. Exigir presenca aqui
   * trocaria um proxy fragil por outro: o robo passaria a reprovar toda vez
   * que subisse antes da API.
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
