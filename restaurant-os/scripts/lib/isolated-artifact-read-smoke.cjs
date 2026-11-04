"use strict";
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { createRequire, syncBuiltinESMExports } = require("node:module");
const root = process.env.RESTORE_PROOF_ROOT;
const privateCwd = process.env.RESTORE_PROOF_CWD;
const source = process.env.RESTORE_PROOF_SOURCE;
const apiPort = Number(process.env.RESTORE_PROOF_API_PORT);
const adminUrl = process.env.DATABASE_URL;
const pgPort = Number(new URL(adminUrl).port);
const diagnostic = false;
// Servidor PostgreSQL COMPARTILHADO (estacao sem cluster proprio): o banco
// descartavel pode carregar outro prefixo curto e o papel somente-leitura,
// que e global ao servidor, pode ter nome proprio para ser apagado depois.
// Os padroes continuam os de sempre; o marcador `_drill_` + 32 hex e o
// loopback continuam obrigatorios.
const databasePrefix =
  process.env.RESTORE_PROOF_DATABASE_PREFIX ?? "mawall_test";
const readonlyRole =
  process.env.RESTORE_PROOF_READONLY_ROLE ?? "restore_app_readonly";
if (
  !source ||
  !/^[a-f0-9]{40}$/.test(process.env.RESTORE_PROOF_SOURCE_SHA ?? "") ||
  !/^[a-z][a-z0-9_]{0,15}$/.test(databasePrefix) ||
  !/^[a-z][a-z0-9_]{0,40}$/.test(readonlyRole) ||
  new URL(adminUrl).hostname !== "127.0.0.1" ||
  new URL(adminUrl).pathname !==
    `/${databasePrefix}_drill_${new URL(adminUrl).pathname.slice(-32)}` ||
  !/^[a-f0-9]{32}$/.test(new URL(adminUrl).pathname.slice(-32)) ||
  !path.basename(privateCwd).startsWith("mawall-artifact-rollback-")
)
  throw new Error("ISOLATED_ARTIFACT_TARGET_REFUSED");
const req = createRequire(path.join(source, "package.json"));
const emit = process.stdout.write.bind(process.stdout);
const proof = {
  schemaVersion: 1,
  status: "STARTED",
  startedAt: new Date().toISOString(),
  applicationStarted: false,
  scope: "LOCAL_ARTIFACT_READ_SMOKE_OVER_RESTORED_SYNTHETIC_SCHEMA",
  sourceSha: process.env.RESTORE_PROOF_SOURCE_SHA,
  sourceExport: source,
  entrypoint:
    "Real bootstrapApi + AppModule; bind address forced to 127.0.0.1; telemetry entrypoint not started",
  network: {
    policy:
      "Only literal 127.0.0.1 TCP to the private PostgreSQL and local API ports; all DNS, TLS, UDP, subprocesses and worker threads denied before application imports",
    osFirewallOrContainer: false,
    selfTests: [],
    blockedDuringApplication: {},
    allowedConnections: 0,
  },
  requests: [],
  limitations: [
    "HTTP read smoke only; no browser or mobile client",
    "Not a production-environment startup: jobs, integrations and network providers are explicitly disabled",
    "Fresh local application keys; does not prove recovery of production secrets",
    "No payment/refund/notification/queue replay",
    "Process-level defensive hooks over trusted application code, not an operating-system security sandbox",
    "Build exported from observed committed SHA; local synthetic read smoke does not prove production image runtime or write compatibility",
  ],
};
const hash = (x) => crypto.createHash("sha256").update(x).digest("hex");
let stage = "ISOLATION",
  selfTesting = true,
  app,
  pg;
const blocked = {};
const deny = (kind) => {
  blocked[kind] = (blocked[kind] ?? 0) + 1;
  const error = new Error("EGRESS_BLOCKED");
  error.code = "EGRESS_BLOCKED";
  throw error;
};
function replace(obj, key, value) {
  Object.defineProperty(obj, key, {
    value,
    writable: false,
    configurable: false,
    enumerable: true,
  });
}
function endpoint(args) {
  const a = Array.isArray(args[0]) ? args[0] : args;
  return typeof a[0] === "object" && a[0] !== null
    ? a[0]
    : typeof a[0] === "number" ||
        (typeof a[0] === "string" && /^\d+$/.test(a[0]))
      ? {
          port: Number(a[0]),
          host: typeof a[1] === "string" ? a[1] : undefined,
        }
      : { path: a[0] };
}
function allowed(options) {
  return (
    !options.path &&
    options.host === "127.0.0.1" &&
    [pgPort, apiPort].includes(Number(options.port))
  );
}
const net = require("node:net");
const originalConnect = net.Socket.prototype.connect;
replace(net.Socket.prototype, "connect", function (...args) {
  if (!allowed(endpoint(args))) return deny("tcp");
  proof.network.allowedConnections++;
  return Reflect.apply(originalConnect, this, args);
});
const originalListen = net.Server.prototype.listen;
replace(net.Server.prototype, "listen", function (...args) {
  const o = endpoint(args);
  if (!selfTesting && o.host === "0.0.0.0" && Number(o.port) === apiPort) {
    proof.network.bindOverride = {
      requestedHost: o.host,
      actualHost: "127.0.0.1",
      port: apiPort,
    };
    const callback = args.at(-1);
    return Reflect.apply(originalListen, this, [
      { port: apiPort, host: "127.0.0.1" },
      ...(typeof callback === "function" ? [callback] : []),
    ]);
  }
  if (o.host !== "127.0.0.1" || Number(o.port) !== apiPort) {
    proof.network.rejectedBind = {
      host: o.host ?? null,
      port: Number(o.port) || null,
      firstArgumentType: typeof args[0],
    };
    return deny("listen");
  }
  return Reflect.apply(originalListen, this, args);
});
const tls = require("node:tls");
replace(tls, "connect", () => deny("tls"));
const dns = require("node:dns");
for (const module of [dns, dns.promises])
  for (const key of Object.keys(module))
    if (
      typeof module[key] === "function" &&
      key !== "getServers" &&
      key !== "Resolver" &&
      key !== "lookup"
    )
      replace(module, key, () => deny("dns"));
replace(
  dns,
  "Resolver",
  class {
    constructor() {
      deny("dnsResolver");
    }
  },
);
replace(
  dns.promises,
  "Resolver",
  class {
    constructor() {
      deny("dnsResolver");
    }
  },
);
replace(dns, "lookup", (hostname, options, callback) => {
  if (hostname !== "127.0.0.1") return deny("dns");
  const cb = typeof options === "function" ? options : callback;
  proof.network.literalLoopbackAnswers =
    (proof.network.literalLoopbackAnswers ?? 0) + 1;
  process.nextTick(() =>
    options?.all
      ? cb(null, [{ address: "127.0.0.1", family: 4 }])
      : cb(null, "127.0.0.1", 4),
  );
});
replace(dns.promises, "lookup", async (hostname, options) => {
  if (hostname !== "127.0.0.1") return deny("dns");
  proof.network.literalLoopbackAnswers =
    (proof.network.literalLoopbackAnswers ?? 0) + 1;
  return options?.all
    ? [{ address: "127.0.0.1", family: 4 }]
    : { address: "127.0.0.1", family: 4 };
});
const dgram = require("node:dgram");
replace(dgram, "createSocket", () => deny("udp"));
for (const key of ["send", "connect", "bind"])
  replace(dgram.Socket.prototype, key, () => deny("udp"));
const child = require("node:child_process");
for (const key of [
  "spawn",
  "spawnSync",
  "exec",
  "execSync",
  "execFile",
  "execFileSync",
  "fork",
])
  replace(child, key, () => deny("subprocess"));
const workers = require("node:worker_threads");
replace(
  workers,
  "Worker",
  class {
    constructor() {
      deny("worker");
    }
  },
);
const https = require("node:https");
for (const key of ["request", "get"]) replace(https, key, () => deny("https"));
const http = require("node:http");
for (const key of ["request", "get"]) {
  const original = http[key];
  replace(http, key, function (...args) {
    const first = args[0];
    const o =
      typeof first === "string" || first instanceof URL
        ? new URL(first)
        : first;
    const host = o.hostname ?? o.host;
    if (host !== "127.0.0.1" || Number(o.port) !== apiPort) return deny("http");
    return Reflect.apply(original, this, args);
  });
}
const http2 = require("node:http2");
replace(http2, "connect", () => deny("http2"));
const originalFetch = globalThis.fetch;
replace(globalThis, "fetch", async (input, init) => {
  const u = new URL(
    typeof input === "string" || input instanceof URL ? input : input.url,
  );
  if (
    u.protocol !== "http:" ||
    u.hostname !== "127.0.0.1" ||
    Number(u.port) !== apiPort
  )
    return deny("fetch");
  return originalFetch(input, { ...init, redirect: "error" });
});
syncBuiltinESMExports();
// Prevent application logging from writing restored names, URLs or query parameters.
for (const key of ["log", "info", "warn", "error", "debug", "trace"])
  console[key] = () => {};
async function expectsBlocked(name, call) {
  try {
    await call();
    throw new Error("EGRESS_SELF_TEST_FAILED");
  } catch (error) {
    if (error.code !== "EGRESS_BLOCKED") throw error;
    proof.network.selfTests.push({ transport: name, blocked: true });
  }
}
function ensure(value, code) {
  if (!value) throw new Error(code);
}
async function get(label, pathname, expected, headers = {}) {
  const result = await new Promise((resolve, reject) => {
    const request = http.get(
      `http://127.0.0.1:${apiPort}${pathname}`,
      { headers },
      (response) => {
        const chunks = [];
        let bytes = 0;
        response.on("data", (chunk) => {
          bytes += chunk.length;
          if (bytes > 2 * 1024 * 1024) {
            request.destroy(new Error("READ_RESPONSE_TOO_LARGE"));
            return;
          }
          chunks.push(chunk);
        });
        response.on("error", reject);
        response.on("end", () =>
          resolve({
            status: response.statusCode,
            headers: response.headers,
            text: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    request.on("error", reject);
    request.setTimeout(20000, () =>
      request.destroy(new Error("READ_REQUEST_TIMEOUT")),
    );
  });
  const json = result.text ? JSON.parse(result.text) : null;
  proof.requests.push({
    label,
    method: "GET",
    status: result.status,
    expectedStatus: expected,
    matched: result.status === expected,
    client: "node:http explicit headers",
  });
  ensure(result.status === expected, "READ_ROUTE_STATUS_MISMATCH");
  return {
    response: {
      status: result.status,
      headers: { get: (key) => result.headers[key.toLowerCase()] },
    },
    json,
  };
}
(async () => {
  try {
    for (const [name, call] of [
      ["tcp", () => net.connect(443, "198.51.100.1")],
      ["tls", () => tls.connect({ host: "198.51.100.1", port: 443 })],
      ["dns", () => dns.lookup("proof.invalid", () => {})],
      ["udp", () => dgram.createSocket("udp4")],
      ["http", () => http.get("http://198.51.100.1/")],
      ["https", () => https.get("https://proof.invalid/")],
      ["http2", () => http2.connect("https://proof.invalid")],
      ["fetch", () => fetch("https://proof.invalid/")],
      ["subprocess", () => child.spawn("noop")],
      ["worker", () => new workers.Worker("noop")],
      [
        "nonloopback-listen",
        () => net.createServer().listen(apiPort, "0.0.0.0"),
      ],
    ])
      await expectsBlocked(name, call);
    const control = net.createServer();
    await new Promise((ok, no) => {
      control.once("error", no);
      control.listen(String(apiPort), "127.0.0.1", ok);
    });
    ensure(
      control.address().address === "127.0.0.1",
      "LOOPBACK_CONTROL_FAILED",
    );
    await new Promise((ok, no) =>
      control.close((error) => (error ? no(error) : ok())),
    );
    proof.network.positiveControl = {
      literalLoopbackListen: true,
      numericStringPort: true,
      dnsNetworkRequests: 0,
    };
    for (const key of Object.keys(blocked)) delete blocked[key];
    delete proof.network.rejectedBind;
    selfTesting = false;
    stage = "DATABASE_READ_ROLE";
    const { Client } = req("pg");
    let store = { slug: "absent", tenantId: "absent", branchId: "absent" },
      products = [];
    const readonlyPassword = crypto.randomBytes(32).toString("hex");
    if (!diagnostic) {
      pg = new Client({ connectionString: adminUrl });
      await pg.connect();
      await pg.query(
        `DO $$ BEGIN CREATE ROLE ${readonlyRole} LOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$`,
      );
      await pg.query(
        `ALTER ROLE ${readonlyRole} LOGIN PASSWORD '${readonlyPassword}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`,
      );
      await pg.query(`GRANT USAGE ON SCHEMA public TO ${readonlyRole}`);
      await pg.query(
        `GRANT SELECT ON ALL TABLES IN SCHEMA public TO ${readonlyRole}`,
      );
      await pg.query(
        `ALTER ROLE ${readonlyRole} SET default_transaction_read_only = on`,
      );
      const candidates = await pg.query(
        'SELECT s.slug,s."tenantId",s."branchId" FROM "BranchStorefrontSlug" s JOIN "Branch" b ON b.id=s."branchId" AND b."tenantId"=s."tenantId" WHERE s.status=\'ACTIVE\' AND s."brandId" IS NULL AND b."publicOrderingEnabled"=true AND EXISTS (SELECT 1 FROM "Product" p WHERE p."tenantId"=s."tenantId" AND p."branchId"=s."branchId") ORDER BY s.slug LIMIT 1',
      );
      ensure(candidates.rows.length === 1, "NO_RESTORED_PUBLISHED_STORE");
      store = candidates.rows[0];
      products = (
        await pg.query(
          'SELECT id,"priceCents" FROM "Product" WHERE "tenantId"=$1 AND "branchId"=$2',
          [store.tenantId, store.branchId],
        )
      ).rows;
      await pg.end();
      pg = null;
    }
    const localUrl = new URL(adminUrl);
    localUrl.username = readonlyRole;
    localUrl.password = readonlyPassword;
    if (!diagnostic) {
      const readProbe = new Client({ connectionString: localUrl.toString() });
      await readProbe.connect();
      try {
        const privileges = (
          await readProbe.query(
            `SELECT current_user AS role,current_setting('default_transaction_read_only') AS read_only,has_table_privilege(current_user,'"PaymentCharge"','INSERT') AS insert_payment,has_table_privilege(current_user,'"Order"','UPDATE') AS update_order`,
          )
        ).rows[0];
        ensure(
          privileges.role === readonlyRole &&
            privileges.read_only === "on" &&
            !privileges.insert_payment &&
            !privileges.update_order,
          "APP_DATABASE_NOT_READ_ONLY",
        );
        proof.databaseReadOnlyVerified = true;
      } finally {
        await readProbe.end();
      }
    }
    const allowedEnvironment = new Set([
      "path",
      "systemroot",
      "windir",
      "temp",
      "tmp",
      "pathext",
    ]);
    for (const key of Object.keys(process.env))
      if (!allowedEnvironment.has(key.toLowerCase())) delete process.env[key];
    const baseEnvSource = fs.readFileSync(
      path.join(source, "src/config/env.schema.ts"),
      "utf8",
    );
    const disabledFlags = [
      ...baseEnvSource.matchAll(/^\s{4}([A-Z][A-Z0-9_]*_ENABLED):/gm),
    ].map((match) => match[1]);
    for (const key of disabledFlags) process.env[key] = "false";
    Object.assign(process.env, {
      NODE_ENV: "test",
      DATABASE_URL: localUrl.toString(),
      DB_SUITE_RUN_ID: crypto.randomUUID(),
      DATABASE_POOL_SIZE: "3",
      JWT_ACCESS_SECRET: crypto.randomBytes(32).toString("hex"),
      JWT_REFRESH_SECRET: crypto.randomBytes(32).toString("hex"),
      SECRETS_MASTER_KEY: crypto.randomBytes(32).toString("hex"),
      MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
      PUBLIC_STORE_TOKEN_SECRET: crypto.randomBytes(32).toString("hex"),
      PUBLIC_STORE_ENABLED: "true",
      PUBLIC_STOREFRONT: "true",
      PUBLIC_PICKUP: "true",
      PUBLIC_DELIVERY: "false",
      PUBLIC_PIX_ONLINE: "false",
      PUBLIC_CARD_ONLINE: "false",
      PUBLIC_ADDRESS_MAP: "false",
      AI_MODE: "off",
      AI_PROVIDER: "deterministic",
      BACKGROUND_JOBS_MODE: "off",
      BACKGROUND_JOBS_ROLE: "api",
      FLEET_PROCESS_ROLE: "api",
      TRUST_PROXY: "127.0.0.1",
      TENANT_GUARD_MODE: "enforce",
      PORT: String(apiPort),
      CORS_ORIGIN: `http://127.0.0.1:${apiPort}`,
      FRONTEND_URL: `http://127.0.0.1:${apiPort}`,
      PUBLIC_STORE_ORIGIN: `http://127.0.0.1:${apiPort}`,
      APP_GIT_SHA: proof.sourceSha,
      MEDIA_STORAGE_DRIVER: "disabled",
      REDIS_URL: "",
      KAFKA_BROKERS: "",
      BILLING_CHARGE_PROVIDER: "disabled",
    });
    proof.environment = {
      dotenvDisabledByDbSuite: true,
      workingDirectoryPrivateAndWithoutDotenv: true,
      productionEnvironmentInherited: false,
      productionEncryptionKeysLoaded: false,
      databaseRole: "SELECT_ONLY",
      disabledFlags: disabledFlags.filter((k) => process.env[k] === "false"),
      backgroundJobsMode: "off",
      aiProvider: "deterministic",
    };
    process.chdir(privateCwd);
    stage = "BOOTSTRAP";
    const parsed = req(
      path.join(source, "dist/config/env.schema.js"),
    ).envSchema.safeParse(process.env);
    if (!parsed.success) {
      proof.invalidEnvironmentKeys = parsed.error.issues.map((issue) => ({
        path: issue.path,
        code: issue.code,
      }));
      throw new Error("ENVIRONMENT_SCHEMA_INVALID");
    }
    const { NestFactory } = req("@nestjs/core");
    const create = NestFactory.create.bind(NestFactory);
    NestFactory.create = async (module, options) => {
      const instance = await create(module, {
        ...options,
        logger: false,
        abortOnError: false,
      });
      const listen = instance.listen.bind(instance);
      instance.listen = (port, host, ...rest) =>
        listen(port, "127.0.0.1", ...rest);
      return instance;
    };
    const { bootstrapApi } = req(path.join(source, "dist/api.bootstrap.js"));
    app = await bootstrapApi();
    proof.applicationStarted = true;
    const address = app.getHttpServer().address();
    ensure(
      address.address === "127.0.0.1" && address.port === apiPort,
      "API_BIND_NOT_ISOLATED",
    );
    proof.listener = { host: address.address, port: address.port };
    const { BackgroundJobsService } = req(
      path.join(source, "dist/background-jobs/background-jobs.service.js"),
    );
    const jobs = app.get(BackgroundJobsService).status();
    ensure(
      jobs.mode === "off" &&
        !jobs.producer.enabled &&
        !jobs.worker.enabled &&
        jobs.worker.queues.length === 0,
      "BACKGROUND_WORK_STARTED",
    );
    proof.backgroundJobs = {
      mode: jobs.mode,
      producerEnabled: jobs.producer.enabled,
      workerEnabled: jobs.worker.enabled,
      workerQueues: jobs.worker.queues.length,
    };
    stage = "READ_REQUESTS";
    await get("liveness", "/api/health", 200);
    const ready = await get(
      "readiness under deliberately disabled jobs",
      "/api/health/ready",
      503,
    );
    ensure(
      ready.json?.database?.status === "up" ||
        ready.json?.checks?.database?.status === "up",
      "DATABASE_READINESS_NOT_UP",
    );
    const menu = await get(
      "restored public menu",
      `/api/public/v1/s/${encodeURIComponent(store.slug)}/menu`,
      200,
    );
    ensure(Array.isArray(menu.json.categories), "MENU_SHAPE_INVALID");
    const menuItems = menu.json.categories.flatMap(
      (category) => category.items,
    );
    ensure(
      menuItems.length > 0 &&
        menuItems.every((item) =>
          products.some(
            (product) =>
              product.id === item.id && product.priceCents === item.priceCents,
          ),
        ),
      "MENU_RESTORED_DATA_MISMATCH",
    );
    proof.restoredMenu = {
      categoryCount: menu.json.categories.length,
      itemCount: menuItems.length,
      everyItemAndBasePriceMatchesRestoredDatabase: true,
      tenantBoundary: "public-store enforce guard",
      bodySha256: hash(JSON.stringify(menu.json)),
      productIdentityAndPriceSha256: hash(
        JSON.stringify(
          menuItems.map(({ id, priceCents }) => ({ id, priceCents })),
        ),
      ),
    };
    const etag = menu.response.headers.get("etag");
    ensure(Boolean(etag), "MENU_ETAG_MISSING");
    await get(
      "menu conditional revalidation",
      `/api/public/v1/s/${encodeURIComponent(store.slug)}/menu`,
      304,
      { "if-none-match": etag },
    );
    await get(
      "unknown store rejected",
      "/api/public/v1/s/restore-proof-does-not-exist/menu",
      404,
    );
    await get("protected account route unauthenticated", "/api/auth/me", 401);
    ensure(
      Object.keys(blocked).length === 0,
      "APPLICATION_ATTEMPTED_FORBIDDEN_EGRESS",
    );
    proof.status = "VERIFIED";
  } catch (error) {
    proof.status = "FAILED";
    proof.error = {
      stage,
      code: /^[A-Z][A-Z0-9_]{1,100}$/.test(error.code ?? "")
        ? error.code
        : /^[A-Z][A-Z0-9_]{1,100}$/.test(error.message ?? "")
          ? error.message
          : "ISOLATED_APP_SMOKE_FAILED",
      name: error.constructor?.name ?? "Error",
      messageSha256: hash(String(error.message ?? "")),
      stackFrames: String(error.stack ?? "")
        .split("\n")
        .slice(1, 5)
        .map((line) => line.trim()),
    };
    if (diagnostic)
      proof.error.diagnosticMessage = String(error.message).replace(
        /postgres(?:ql)?:\/\/\S+/g,
        "[local database]",
      );
  } finally {
    await pg?.end().catch(() => {});
    try {
      await app?.close();
      proof.applicationClosed = true;
    } catch {
      proof.applicationClosed = false;
      proof.status = "FAILED";
    }
    proof.network.blockedDuringApplication = { ...blocked };
    proof.finishedAt = new Date().toISOString();
    proof.harnessSha256 = hash(fs.readFileSync(__filename));
    proof.sourceArchiveSha256 = hash(
      fs.readFileSync(path.resolve(source, "../../..", "source.tar")),
    );
    emit("RESTORE_APP_PROOF=" + JSON.stringify(proof) + "\n");
    process.exit(proof.status === "VERIFIED" ? 0 : 1);
  }
})();
