import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import {
  chmod,
  copyFile,
  mkdtemp,
  mkdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const redpandaImage =
  "docker.io/redpandadata/redpanda:v26.1.12@sha256:c07c65173ceb323b2dc41fe3d8cb84a501086e5eaf3f52cbcf917255ccc255dc";
const suffix = `${process.pid}-${randomBytes(4).toString("hex")}`;
const brokerImage = `restaurant-os-redpanda:onda3-smoke-${suffix}`;
const containerName = `restaurant-os-redpanda-${suffix}`;
const networkName = `restaurant-os-redpanda-net-${suffix}`;
const volumeName = `restaurant-os-redpanda-data-${suffix}`;
const advertisedHost = "restaurant-os-kafka.railway.internal";
const temporaryDirectory = await mkdtemp(
  join(tmpdir(), "restaurant-os-redpanda-smoke-"),
);
const clientAssetsDirectory = join(temporaryDirectory, "client-assets");
const brokerEnvironmentFile = join(temporaryDirectory, "broker.env");
const clientEnvironmentFile = join(temporaryDirectory, "client.env");
const adminEnvironmentFile = join(temporaryDirectory, "admin.env");
const plaintextEnvironmentFile = join(temporaryDirectory, "plaintext.env");
const tlsOnlyEnvironmentFile = join(temporaryDirectory, "tls-only.env");
const wrongPasswordEnvironmentFile = join(
  temporaryDirectory,
  "wrong-password.env",
);
const previousClientEnvironmentFile = join(
  temporaryDirectory,
  "previous-client.env",
);
const previousAdminEnvironmentFile = join(
  temporaryDirectory,
  "previous-admin.env",
);
const expectedTopics = [
  "billing.v1",
  "cash.v1",
  "inventory.v1",
  "orders.v1",
  "platform.v1",
  "production.v1",
  "realtime.v1",
  "restaurant.consumer.dlq.v1",
  "table-sessions.v1",
];

let networkCreated = false;
let volumeCreated = false;
let containerCreated = false;
let brokerImageCreated = false;
let auxiliarySequence = 0;
const auxiliaryContainers = new Set();

try {
  await run("docker", [
    "build",
    "--pull=false",
    "--tag",
    brokerImage,
    "--file",
    "deploy/railway/redpanda/Dockerfile",
    ".",
  ]);
  brokerImageCreated = true;

  await generateCertificates();
  await mkdir(clientAssetsDirectory, { mode: 0o700 });
  await copyFile(
    join(temporaryDirectory, "ca.pem"),
    join(clientAssetsDirectory, "ca.pem"),
  );
  await chmod(join(clientAssetsDirectory, "ca.pem"), 0o444);
  await chmod(clientAssetsDirectory, 0o755);

  let adminPassword = randomBytes(32).toString("hex");
  let appPassword = randomBytes(32).toString("hex");
  await writeCredentialFiles(adminPassword, appPassword);
  await writeEnvironmentFile(plaintextEnvironmentFile, {
    RPK_BROKERS: `${advertisedHost}:9092`,
  });
  await writeEnvironmentFile(tlsOnlyEnvironmentFile, {
    RPK_BROKERS: `${advertisedHost}:9092`,
    RPK_TLS_ENABLED: "true",
    RPK_TLS_CA: "/test/ca.pem",
    RPK_TLS_INSECURE_SKIP_VERIFY: "false",
  });
  await writeEnvironmentFile(wrongPasswordEnvironmentFile, {
    ...clientEnvironment(randomBytes(32).toString("hex")),
  });

  await run("docker", ["network", "create", networkName], { quiet: true });
  networkCreated = true;
  await run("docker", ["volume", "create", volumeName], { quiet: true });
  volumeCreated = true;
  await startBroker();

  await waitForReadiness();
  await assertRuntimeConfinement();
  await assertTopicCatalog();
  await assertTopicConfiguration("realtime.v1", "357913941", "604800000");
  await assertTopicConfiguration(
    "restaurant.consumer.dlq.v1",
    "715827882",
    "2592000000",
  );

  await expectClientFailure(
    plaintextEnvironmentFile,
    ["topic", "list", "--format", "json"],
    "BROKER_SMOKE_PLAINTEXT_WAS_ACCEPTED",
  );
  await expectClientFailure(
    tlsOnlyEnvironmentFile,
    ["topic", "list", "--format", "json"],
    "BROKER_SMOKE_UNAUTHENTICATED_TLS_WAS_ACCEPTED",
  );
  await expectClientFailure(
    wrongPasswordEnvironmentFile,
    ["topic", "list", "--format", "json"],
    "BROKER_SMOKE_WRONG_PASSWORD_WAS_ACCEPTED",
  );
  await expectClientFailure(
    clientEnvironmentFile,
    [
      "topic",
      "create",
      `forbidden-${suffix}`,
      "--partitions",
      "1",
      "--replicas",
      "1",
    ],
    "BROKER_SMOKE_APP_CREATE_TOPIC_WAS_AUTHORIZED",
  );

  const marker = `broker-smoke-${suffix}`;
  const produced = await runClient(
    [
      "topic",
      "produce",
      "realtime.v1",
      "--key",
      marker,
      "--acks",
      "-1",
      "--compression",
      "lz4",
      "--partition",
      "0",
    ],
    { capture: true, input: `${marker}\n` },
  );
  invariant(produced.exitCode === 0, "BROKER_SMOKE_PRODUCE_ACK_INVALID");
  const consumed = await runClient(
    [
      "topic",
      "consume",
      "realtime.v1",
      "--partitions",
      "0",
      "--offset",
      "0",
      "--num",
      "1",
      "--format",
      "%v",
      "--fetch-max-wait",
      "1s",
    ],
    { capture: true, timeoutMs: 30_000 },
  );
  invariant(consumed.stdout === marker, "BROKER_SMOKE_READ_WRITE_MISMATCH");

  const groupConsumed = await runClient(
    [
      "topic",
      "consume",
      "realtime.v1",
      "--group",
      "restaurant-os.smoke",
      "--offset",
      "start",
      "--num",
      "1",
      "--format",
      "%v",
      "--fetch-max-wait",
      "1s",
    ],
    { capture: true, timeoutMs: 30_000 },
  );
  invariant(
    groupConsumed.stdout === marker,
    "BROKER_SMOKE_GROUP_PREFIX_ACL_NOT_FUNCTIONAL",
  );
  await expectClientFailure(
    clientEnvironmentFile,
    ["group", "describe", "outside-prefix.smoke"],
    "BROKER_SMOKE_OUTSIDE_GROUP_PREFIX_WAS_AUTHORIZED",
  );

  const groupAcl = await runAdmin(
    [
      "security",
      "acl",
      "list",
      "--allow-principal",
      "User:restaurant-os-smoke",
      "--group",
      "restaurant-os.",
      "--resource-pattern-type",
      "prefixed",
      "--subsystem",
      "kafka",
      "--format",
      "json",
    ],
    { capture: true },
  );
  invariant(
    groupAcl.stdout.includes("restaurant-os.") &&
      /prefix/i.test(groupAcl.stdout),
    "BROKER_SMOKE_GROUP_PREFIX_ACL_MISSING",
  );
  const clusterAcl = await runAdmin(
    [
      "security",
      "acl",
      "list",
      "--allow-principal",
      "User:restaurant-os-smoke",
      "--cluster",
      "--subsystem",
      "kafka",
      "--format",
      "json",
    ],
    { capture: true },
  );
  invariant(
    /idempotent.?write/i.test(clusterAcl.stdout) &&
      !/\"operation\"\s*:\s*\"all\"/i.test(clusterAcl.stdout),
    "BROKER_SMOKE_IDEMPOTENT_WRITE_ACL_MISSING",
  );

  const logs = await run("docker", ["logs", containerName], { capture: true });
  invariant(
    logs.combined.includes(
      "BROKER_READY:tls=true,sasl=SCRAM-SHA-512,topics=9,replicas=1",
    ),
    "BROKER_SMOKE_READY_EVIDENCE_MISSING",
  );

  await copyFile(clientEnvironmentFile, previousClientEnvironmentFile);
  await copyFile(adminEnvironmentFile, previousAdminEnvironmentFile);
  const gracefulExitCode = await stopBrokerGracefully();
  invariant(
    gracefulExitCode === 143,
    `BROKER_SMOKE_UNGRACEFUL_EXIT:${gracefulExitCode}`,
  );

  adminPassword = randomBytes(32).toString("hex");
  appPassword = randomBytes(32).toString("hex");
  await writeCredentialFiles(adminPassword, appPassword);
  await startBroker();
  await waitForReadiness();
  await assertRuntimeConfinement();
  await assertTopicCatalog();

  await expectClientFailure(
    previousClientEnvironmentFile,
    ["topic", "list", "--format", "json"],
    "BROKER_SMOKE_OLD_APP_PASSWORD_STILL_ACCEPTED",
  );
  await expectClientFailure(
    previousAdminEnvironmentFile,
    ["topic", "list", "--format", "json"],
    "BROKER_SMOKE_OLD_BOOTSTRAP_PASSWORD_STILL_ACCEPTED",
  );
  await runAdmin(["topic", "list", "--format", "json"], { capture: true });

  const persisted = await runClient(
    [
      "topic",
      "consume",
      "realtime.v1",
      "--partitions",
      "0",
      "--offset",
      "0",
      "--num",
      "1",
      "--format",
      "%v",
      "--fetch-max-wait",
      "1s",
    ],
    { capture: true, timeoutMs: 30_000 },
  );
  invariant(persisted.stdout === marker, "BROKER_SMOKE_VOLUME_NOT_PERSISTENT");
  await assertTopicConfiguration("realtime.v1", "357913941", "604800000");
  await assertTopicConfiguration(
    "restaurant.consumer.dlq.v1",
    "715827882",
    "2592000000",
  );

  const restartLogs = await run("docker", ["logs", containerName], {
    capture: true,
  });
  invariant(
    restartLogs.combined.includes(
      "BROKER_READY:tls=true,sasl=SCRAM-SHA-512,topics=9,replicas=1",
    ),
    "BROKER_SMOKE_RESTART_READY_EVIDENCE_MISSING",
  );

  console.log(
    "BROKER_SMOKE_PASSED:tls=true,sasl=SCRAM-SHA-512,topics=9,read_write=true,app_user_non_superuser=true,negative_auth=true,group_acl=true,idempotent_write=true,persistence=true,credential_rotation=true,graceful_shutdown=true,non_root=true",
  );
} catch (error) {
  if (containerCreated) {
    const logs = await run("docker", ["logs", "--tail", "200", containerName], {
      allowFailure: true,
      capture: true,
    });
    if (logs.combined) process.stderr.write(sanitizeLogs(logs.combined));
  }
  throw error;
} finally {
  for (const auxiliaryContainer of auxiliaryContainers) {
    await run("docker", ["rm", "--force", auxiliaryContainer], {
      allowFailure: true,
      quiet: true,
      timeoutMs: 30_000,
    });
  }
  if (containerCreated) {
    await run("docker", ["rm", "--force", containerName], {
      allowFailure: true,
      quiet: true,
    });
  }
  if (volumeCreated) {
    await run("docker", ["volume", "rm", volumeName], {
      allowFailure: true,
      quiet: true,
    });
  }
  if (networkCreated) {
    await run("docker", ["network", "rm", networkName], {
      allowFailure: true,
      quiet: true,
    });
  }
  if (brokerImageCreated) {
    await run("docker", ["image", "rm", "--force", brokerImage], {
      allowFailure: true,
      quiet: true,
    });
  }
  await rm(temporaryDirectory, { recursive: true, force: true });
}

async function generateCertificates() {
  const script = [
    "set -Eeuo pipefail",
    "cd /work",
    'openssl req -x509 -newkey rsa:2048 -nodes -keyout ca-key.pem -out ca.pem -subj "/CN=Restaurant OS Broker Smoke CA" -days 2 >/dev/null 2>&1',
    `openssl req -new -newkey rsa:2048 -nodes -keyout server-key.pem -out server.csr -subj "/CN=${advertisedHost}" -addext "subjectAltName=DNS:${advertisedHost},IP:127.0.0.1" >/dev/null 2>&1`,
    "openssl x509 -req -in server.csr -CA ca.pem -CAkey ca-key.pem -CAcreateserial -out server.pem -days 2 -copy_extensions copy >/dev/null 2>&1",
    "chmod 0644 ca.pem server.pem server-key.pem",
  ].join("; ");
  await runAuxiliaryContainer(
    [
      "--user",
      "0",
      "--volume",
      `${temporaryDirectory}:/work`,
      "--entrypoint",
      "/bin/bash",
      redpandaImage,
      "-lc",
      script,
    ],
    { quiet: true },
  );
}

async function writeCredentialFiles(adminPassword, appPassword) {
  await writeEnvironmentFile(brokerEnvironmentFile, {
    NODE_ENV: "production",
    PORT: "8080",
    REDPANDA_ADVERTISED_HOST: advertisedHost,
    REDPANDA_SMP: "1",
    REDPANDA_MEMORY_MB: "1024",
    REDPANDA_RESERVE_MEMORY_MB: "128",
    RAILWAY_VOLUME_MOUNT_PATH: "/var/lib/redpanda/data",
    RP_BOOTSTRAP_USER: `broker_admin_smoke:${adminPassword}:SCRAM-SHA-512`,
    REDPANDA_APP_USERNAME: "restaurant-os-smoke",
    REDPANDA_APP_PASSWORD: appPassword,
    REDPANDA_TLS_CA_B64: await base64("ca.pem"),
    REDPANDA_TLS_CERT_B64: await base64("server.pem"),
    REDPANDA_TLS_KEY_B64: await base64("server-key.pem"),
  });
  await writeEnvironmentFile(
    clientEnvironmentFile,
    clientEnvironment(appPassword),
  );
  await writeEnvironmentFile(
    adminEnvironmentFile,
    adminEnvironment(adminPassword),
  );
}

function clientEnvironment(password) {
  return {
    RPK_BROKERS: `${advertisedHost}:9092`,
    RPK_TLS_ENABLED: "true",
    RPK_TLS_CA: "/test/ca.pem",
    RPK_TLS_INSECURE_SKIP_VERIFY: "false",
    RPK_SASL_MECHANISM: "SCRAM-SHA-512",
    RPK_USER: "restaurant-os-smoke",
    RPK_PASS: password,
  };
}

function adminEnvironment(password) {
  return {
    ...clientEnvironment(password),
    RPK_USER: "broker_admin_smoke",
  };
}

async function startBroker() {
  await run(
    "docker",
    [
      "run",
      "--detach",
      "--name",
      containerName,
      "--hostname",
      advertisedHost,
      "--network",
      networkName,
      "--env-file",
      brokerEnvironmentFile,
      "--volume",
      `${volumeName}:/var/lib/redpanda/data`,
      "--memory",
      "2g",
      "--cpus",
      "2",
      brokerImage,
    ],
    { quiet: true },
  );
  containerCreated = true;
}

async function stopBrokerGracefully() {
  await run("docker", ["stop", "--time", "60", containerName], {
    quiet: true,
    timeoutMs: 75_000,
  });
  const state = await run(
    "docker",
    [
      "inspect",
      "--format",
      "{{.State.ExitCode}} {{.State.OOMKilled}}",
      containerName,
    ],
    { capture: true },
  );
  const [exitCode, oomKilled] = state.stdout.trim().split(/\s+/);
  invariant(oomKilled === "false", "BROKER_SMOKE_OOM_KILLED");
  await run("docker", ["rm", containerName], { quiet: true });
  containerCreated = false;
  return Number.parseInt(exitCode, 10);
}

async function waitForReadiness() {
  for (let attempt = 1; attempt <= 90; attempt += 1) {
    const state = await run(
      "docker",
      ["inspect", "--format", "{{.State.Running}}", containerName],
      { allowFailure: true, capture: true },
    );
    invariant(
      state.exitCode === 0 && state.stdout.trim() === "true",
      "BROKER_SMOKE_EXITED_DURING_STARTUP",
    );
    const readiness = await run(
      "docker",
      [
        "exec",
        containerName,
        "curl",
        "--fail",
        "--silent",
        "http://127.0.0.1:8080/health/ready",
      ],
      { allowFailure: true, quiet: true },
    );
    if (readiness.exitCode === 0) return;
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 2_000));
  }
  throw new Error("BROKER_SMOKE_READINESS_TIMEOUT");
}

async function assertRuntimeConfinement() {
  const status = await run(
    "docker",
    [
      "exec",
      containerName,
      "bash",
      "-lc",
      "grep -E '^(Uid|Gid|CapEff|NoNewPrivs):' /proc/1/status; stat -c 'DATA=%u:%g:%a' /var/lib/redpanda/data",
    ],
    { capture: true },
  );
  invariant(
    /^Uid:\s+101\s+101\s+101\s+101$/m.test(status.stdout),
    "BROKER_SMOKE_PID1_UID_INVALID",
  );
  invariant(
    /^Gid:\s+101\s+101\s+101\s+101$/m.test(status.stdout),
    "BROKER_SMOKE_PID1_GID_INVALID",
  );
  invariant(
    /^CapEff:\s+0+$/m.test(status.stdout),
    "BROKER_SMOKE_CAPABILITIES_NOT_DROPPED",
  );
  invariant(
    /^NoNewPrivs:\s+1$/m.test(status.stdout),
    "BROKER_SMOKE_NO_NEW_PRIVS_DISABLED",
  );
  invariant(
    /^DATA=101:101:700$/m.test(status.stdout),
    "BROKER_SMOKE_VOLUME_OWNERSHIP_INVALID",
  );
}

async function assertTopicCatalog() {
  const topics = await runClient(["topic", "list", "--format", "json"], {
    capture: true,
  });
  const actualTopics = JSON.parse(topics.stdout)
    .map((topic) =>
      typeof topic === "string" ? topic : (topic.name ?? topic.topic),
    )
    .filter((topic) => typeof topic === "string")
    .sort();
  invariant(
    JSON.stringify(actualTopics) === JSON.stringify([...expectedTopics].sort()),
    "BROKER_SMOKE_TOPIC_CATALOG_MISMATCH",
  );
}

async function assertTopicConfiguration(
  topic,
  expectedRetentionBytes,
  expectedRetentionMs,
) {
  const description = await runAdmin(
    ["topic", "describe", topic, "--format", "json"],
    { capture: true },
  );
  const parsed = JSON.parse(description.stdout);
  const compact = JSON.stringify(parsed);
  if (process.env.BROKER_SMOKE_DEBUG_CONFIG === "true") {
    process.stderr.write(`${topic}:${compact}\n`);
  }
  invariant(
    compact.includes('"partitions":3'),
    `BROKER_SMOKE_TOPIC_PARTITIONS_INVALID:${topic}`,
  );
  invariant(
    findNamedValue(parsed, "cleanup.policy") === "delete",
    `BROKER_SMOKE_CLEANUP_POLICY_INVALID:${topic}`,
  );
  invariant(
    findNamedValue(parsed, "compression.type") === "lz4",
    `BROKER_SMOKE_COMPRESSION_INVALID:${topic}`,
  );
  invariant(
    findNamedValue(parsed, "segment.ms") === "86400000",
    `BROKER_SMOKE_SEGMENT_MS_INVALID:${topic}`,
  );
  invariant(
    findNamedValue(parsed, "retention.bytes") === expectedRetentionBytes,
    `BROKER_SMOKE_RETENTION_BYTES_INVALID:${topic}`,
  );
  invariant(
    findNamedValue(parsed, "retention.ms") === expectedRetentionMs,
    `BROKER_SMOKE_RETENTION_MS_INVALID:${topic}`,
  );
}

function findNamedValue(value, target) {
  if (Array.isArray(value)) {
    for (const item of value) {
      const match = findNamedValue(item, target);
      if (match !== undefined) return match;
    }
    return undefined;
  }
  if (!value || typeof value !== "object") return undefined;
  if (
    (value.key === target || value.name === target) &&
    Object.hasOwn(value, "value")
  ) {
    return String(value.value);
  }
  if (Object.hasOwn(value, target)) {
    const direct = value[target];
    if (
      direct &&
      typeof direct === "object" &&
      Object.hasOwn(direct, "value")
    ) {
      return String(direct.value);
    }
    if (direct === null || typeof direct !== "object") return String(direct);
  }
  for (const item of Object.values(value)) {
    const match = findNamedValue(item, target);
    if (match !== undefined) return match;
  }
  return undefined;
}

async function expectClientFailure(environmentFile, args, code) {
  const result = await runClient(args, {
    allowFailure: true,
    capture: true,
    environmentFile,
    timeoutMs: 20_000,
  });
  invariant(result.exitCode !== 0, code);
}

function runClient(args, options = {}) {
  const { environmentFile = clientEnvironmentFile, ...runOptions } = options;
  return runAuxiliaryContainer(
    [
      ...(runOptions.input === undefined ? [] : ["--interactive"]),
      "--network",
      networkName,
      "--env-file",
      environmentFile,
      "--volume",
      `${clientAssetsDirectory}:/test:ro`,
      redpandaImage,
      ...args,
    ],
    {
      ...runOptions,
      label: runOptions.label ?? `client:${args.slice(0, 2).join(":")}`,
    },
  );
}

function runAdmin(args, options = {}) {
  return runAuxiliaryContainer(
    [
      "--network",
      networkName,
      "--env-file",
      adminEnvironmentFile,
      "--volume",
      `${clientAssetsDirectory}:/test:ro`,
      redpandaImage,
      ...args,
    ],
    {
      ...options,
      label: options.label ?? `admin:${args.slice(0, 3).join(":")}`,
    },
  );
}

async function runAuxiliaryContainer(args, options = {}) {
  auxiliarySequence += 1;
  const name = `restaurant-os-redpanda-aux-${suffix}-${auxiliarySequence}`;
  auxiliaryContainers.add(name);
  try {
    return await run(
      "docker",
      ["run", "--rm", "--name", name, ...args],
      options,
    );
  } finally {
    await run("docker", ["rm", "--force", name], {
      allowFailure: true,
      quiet: true,
      timeoutMs: 30_000,
    });
    auxiliaryContainers.delete(name);
  }
}

async function base64(name) {
  return (await readFile(join(temporaryDirectory, name))).toString("base64");
}

async function writeEnvironmentFile(path, values) {
  for (const [name, value] of Object.entries(values)) {
    invariant(/^[A-Z0-9_]+$/.test(name), "BROKER_SMOKE_ENV_NAME_INVALID");
    invariant(!/[\r\n]/.test(value), "BROKER_SMOKE_ENV_VALUE_INVALID");
  }
  await writeFile(
    path,
    `${Object.entries(values)
      .map(([name, value]) => `${name}=${value}`)
      .join("\n")}\n`,
    { mode: 0o600 },
  );
}

function run(command, args, options = {}) {
  const {
    allowFailure = false,
    capture = false,
    input,
    label = command,
    quiet = false,
    timeoutMs = 120_000,
  } = options;
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: projectRoot,
      shell: false,
      stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => {
      stdout.push(chunk);
      if (!capture && !quiet) process.stdout.write(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr.push(chunk);
      if (!capture && !quiet) process.stderr.write(chunk);
    });
    child.on("error", rejectPromise);
    if (input !== undefined) child.stdin.end(input);

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeoutMs);
    child.on("close", (exitCode, signal) => {
      clearTimeout(timer);
      const result = {
        exitCode: exitCode ?? 1,
        stdout: Buffer.concat(stdout).toString("utf8").trim(),
        stderr: Buffer.concat(stderr).toString("utf8").trim(),
        combined: Buffer.concat([...stdout, ...stderr]).toString("utf8"),
      };
      if (timedOut || signal) {
        rejectPromise(new Error(`BROKER_SMOKE_COMMAND_TIMEOUT:${label}`));
      } else if (result.exitCode !== 0 && !allowFailure) {
        const safeDiagnostic = result.stderr
          .replaceAll(temporaryDirectory, "[TEMP]")
          .replace(/password[^\s,}]*/gi, "password=[REDACTED]")
          .replace(/pass[^\s,}]*/gi, "pass=[REDACTED]")
          .slice(-2_000);
        rejectPromise(
          new Error(
            `BROKER_SMOKE_COMMAND_FAILED:${label}:${result.exitCode}:${safeDiagnostic}`,
          ),
        );
      } else {
        resolvePromise(result);
      }
    });
  });
}

function sanitizeLogs(value) {
  return `${value
    .replace(/password[^\s,}]*/gi, "password=[REDACTED]")
    .replace(/pass[^\s,}]*/gi, "pass=[REDACTED]")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0 && !/^INFO\b/.test(line))
    .slice(-60)
    .join("\n")}\n`;
}

function invariant(condition, code) {
  if (!condition) throw new Error(code);
}
