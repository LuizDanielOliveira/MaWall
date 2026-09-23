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
const profile = process.env.RECOVERY_PROFILE;
const validateOnly = process.env.RECOVERY_VALIDATE_ONLY === "true";
const redisUrl = process.env.RECOVERY_REDIS_URL;
const redisPort = Number(new URL(redisUrl).port);
const prefix = process.env.RECOVERY_QUEUE_PREFIX;
const send = process.send?.bind(process);
if (
  !["api", "critical", "outbound", "analytics"].includes(profile) ||
  new URL(redisUrl).hostname !== "127.0.0.1" ||
  !/^recovery-[a-f0-9]{32}$/.test(prefix ?? "")
)
  throw Error("ISOLATED_WORKER_CONFIGURATION_REFUSED");
const diagnostic = false;
if (
  !source ||
  !/^[a-f0-9]{40}$/.test(process.env.RESTORE_PROOF_SOURCE_SHA ?? "") ||
  !["postgres:", "postgresql:"].includes(new URL(adminUrl).protocol) ||
  new URL(adminUrl).search ||
  new URL(adminUrl).hash ||
  new URL(adminUrl).username !== "drill" ||
  !new URL(adminUrl).password ||
  new URL(adminUrl).hostname !== "127.0.0.1" ||
  !/^\/mawall_test_drill_[a-f0-9]{32}$/.test(new URL(adminUrl).pathname) ||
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
  scope: "LOCAL_API_WORKER_QUEUE_SMOKE_OVER_RESTORED_PRODUCTION_COPY",
  sourceSha: process.env.RESTORE_PROOF_SOURCE_SHA,
  sourceExport: source,
  entrypoint:
    "Real bootstrapApi/bootstrapWorker + AppModule and worker health; bind forced to 127.0.0.1; telemetry entrypoint not started",
  network: {
    policy:
      "Only literal 127.0.0.1 TCP to the private PostgreSQL and local API and private Redis ports; all DNS, TLS, UDP, subprocesses and worker threads denied before application imports",
    osFirewallOrContainer: false,
    selfTests: [],
    blockedDuringApplication: {},
    allowedConnections: 0,
  },
  profile,
  requests: [],
  limitations: [
    "No browser or mobile client",
    "Not a production-environment startup: automatic schedulers, integrations and external network providers are disabled",
    "Fresh local application keys; does not prove recovery of production secrets",
    "No payment/refund/notification replay; queue envelopes are synthetic and nonfinancial",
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
    [pgPort, apiPort, redisPort].includes(Number(options.port))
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

    stage = "ISOLATED_ENVIRONMENT";
    const keep = new Set([
      "path",
      "systemroot",
      "windir",
      "temp",
      "tmp",
      "pathext",
    ]);
    for (const key of Object.keys(process.env))
      if (!keep.has(key.toLowerCase())) delete process.env[key];
    const envSource = fs.readFileSync(
      path.join(source, "src/config/env.schema.ts"),
      "utf8",
    );
    const disabledFlags = [
      ...envSource.matchAll(/^\s{4}([A-Z][A-Z0-9_]*_ENABLED):/gm),
    ].map((m) => m[1]);
    for (const key of disabledFlags) process.env[key] = "false";
    Object.assign(process.env, {
      NODE_ENV: "test",
      DATABASE_URL: adminUrl,
      DB_SUITE_RUN_ID: crypto.randomUUID(),
      DATABASE_POOL_SIZE: "10",
      JWT_ACCESS_SECRET: crypto.randomBytes(32).toString("hex"),
      JWT_REFRESH_SECRET: crypto.randomBytes(32).toString("hex"),
      SECRETS_MASTER_KEY: crypto.randomBytes(32).toString("hex"),
      MFA_ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"),
      PUBLIC_STORE_TOKEN_SECRET: crypto.randomBytes(32).toString("hex"),
      PUBLIC_STORE_ENABLED: "false",
      PUBLIC_STOREFRONT: "false",
      PUBLIC_PICKUP: "false",
      PUBLIC_DELIVERY: "false",
      PUBLIC_PIX_ONLINE: "false",
      PUBLIC_CARD_ONLINE: "false",
      AI_MODE: "off",
      AI_PROVIDER: "deterministic",
      BACKGROUND_JOBS_MODE: "queue",
      BACKGROUND_JOBS_TOPOLOGY: "lanes",
      BACKGROUND_JOBS_ROLE: profile === "api" ? "api" : "worker",
      BACKGROUND_JOB_SCHEDULERS_ENABLED: "false",
      BACKGROUND_JOBS_DRAIN_LEGACY: "false",
      BACKGROUND_JOBS_QUEUE_PREFIX: prefix,
      REALTIME_REDIS_EMITTER_ENABLED: "false",
      LOAD_MONITOR_ENABLED: profile === "analytics" ? "true" : "false",
      FLEET_PROCESS_ROLE: profile,
      TRUST_PROXY: "127.0.0.1",
      TENANT_GUARD_MODE: "enforce",
      PORT: String(apiPort),
      CORS_ORIGIN: "http://127.0.0.1:" + apiPort,
      FRONTEND_URL: "http://127.0.0.1:" + apiPort,
      PUBLIC_STORE_ORIGIN: "http://127.0.0.1:" + apiPort,
      APP_GIT_SHA: proof.sourceSha,
      MEDIA_STORAGE_DRIVER: "disabled",
      REDIS_URL: redisUrl,
      KAFKA_BROKERS: "",
      BILLING_CHARGE_PROVIDER: "disabled",
    });
    if (profile !== "api")
      req(
        path.join(source, "dist/worker-environment.js"),
      ).configureWorkerProfileFromArguments(["--profile=" + profile]);
    proof.environment = {
      productionEnvironmentInherited: false,
      productionEncryptionKeysLoaded: false,
      externalSideEffectsEnabled: false,
      dotenvDisabledByDbSuite: true,
      backgroundJobsMode: "queue",
      schedulersEnabled: false,
      loadMonitorEnabled: profile === "analytics",
      database: "DISPOSABLE_RESTORED_COPY_ONLY",
      redis: "LOOPBACK_AUTHENTICATED_EMPTY_NAMESPACE",
    };
    proof.limitations = proof.limitations.filter(
      (v) => !v.includes("write compatibility"),
    );
    proof.limitations.push(
      "Application runtime exported from committed source; dependencies reused locally; not the Railway image. Kafka consumer not exercised.",
    );
    process.chdir(privateCwd);
    const parsed = req(
      path.join(source, "dist/config/env.schema.js"),
    ).envSchema.safeParse(process.env);
    if (!parsed.success) {
      proof.invalidEnvironmentKeys = parsed.error.issues.map((i) => ({
        path: i.path,
        code: i.code,
      }));
      throw Error("ENVIRONMENT_SCHEMA_INVALID");
    }
    if (validateOnly) {
      proof.status = "VERIFIED";
      proof.validationOnly = true;
      return;
    }
    stage = "BOOTSTRAP";
    const { NestFactory } = req("@nestjs/core");
    const createContext =
      NestFactory.createApplicationContext.bind(NestFactory);
    NestFactory.createApplicationContext = (module, options) =>
      createContext(module, { ...options, logger: false, abortOnError: false });
    const create = NestFactory.create.bind(NestFactory);
    NestFactory.create = async (module, options) => {
      const result = await create(module, {
        ...options,
        logger: false,
        abortOnError: false,
      });
      const listen = result.listen.bind(result);
      result.listen = (port, host, ...rest) =>
        listen(port, "127.0.0.1", ...rest);
      return result;
    };
    let health;
    if (profile === "api")
      app = await req(
        path.join(source, "dist/api.bootstrap.js"),
      ).bootstrapApi();
    else {
      app = await req(
        path.join(source, "dist/worker-bootstrap.js"),
      ).bootstrapWorker();
      health = await req(
        path.join(source, "dist/worker-health.js"),
      ).startWorkerHealthServer(app);
    }
    proof.applicationStarted = true;
    const { BackgroundJobsService } = req(
      path.join(source, "dist/background-jobs/background-jobs.service.js"),
    );
    const jobs = app.get(BackgroundJobsService);
    const until = Date.now() + 15000;
    while (!jobs.status().ready && Date.now() < until)
      await new Promise((r) => setTimeout(r, 100));
    const status = jobs.status();
    ensure(
      status.ready && status.mode === "queue",
      "BACKGROUND_JOBS_NOT_READY",
    );
    proof.backgroundJobs = {
      mode: status.mode,
      role: status.role,
      ready: status.ready,
      producerEnabled: status.producer.enabled,
      workerEnabled: status.worker.enabled,
      workerQueues: status.worker.queues,
    };
    await get(
      "readiness",
      profile === "api" ? "/api/health/ready" : "/health/ready",
      200,
    );
    await get(
      "liveness",
      profile === "api" ? "/api/health" : "/health/live",
      200,
    );
    send?.({ type: "ready", profile, proof });
    stage = "AWAIT_LOCAL_QUEUE_PROOF";
    await new Promise((ok, no) => {
      const timer = setTimeout(() => no(Error("CONTROLLER_TIMEOUT")), 180000);
      process.once("message", (message) => {
        clearTimeout(timer);
        message?.type === "stop"
          ? ok()
          : no(Error("UNEXPECTED_CONTROLLER_MESSAGE"));
      });
    });
    await health?.close();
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
          : "ISOLATED_WORKER_FAILED",
      name: error.constructor?.name ?? "Error",
      messageSha256: hash(String(error.message ?? "")),
      stackFrames: String(error.stack ?? "")
        .split("\n")
        .slice(1, 4)
        .map((l) => l.trim()),
    };
  } finally {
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
    emit("RECOVERY_PROCESS_PROOF=" + JSON.stringify(proof) + "\n");
    process.exit(proof.status === "VERIFIED" ? 0 : 1);
  }
})();
