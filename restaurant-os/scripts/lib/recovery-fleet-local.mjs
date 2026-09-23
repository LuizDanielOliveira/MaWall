import { spawn } from "node:child_process";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { join } from "node:path";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const hash = (value) => createHash("sha256").update(value).digest("hex");
const ensure = (value, code) => {
  if (!value) throw Error(code);
};
async function freePort() {
  const server = createServer();
  await new Promise((ok, no) => {
    server.once("error", no);
    server.listen(0, "127.0.0.1", ok);
  });
  const port = server.address().port;
  await new Promise((ok, no) =>
    server.close((error) => (error ? no(error) : ok())),
  );
  return port;
}

// Every shell statement is constant. Credentials travel only through stdin.
function wsl(environment, script, args, input = "") {
  return new Promise((ok, no) => {
    const child = spawn(
      "wsl.exe",
      ["-d", "Ubuntu", "--exec", "bash", "-c", script, "recovery", ...args],
      { env: environment, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
    );
    let stdout = "",
      stderr = "";
    const timeout = setTimeout(() => {
      child.kill();
      no(Error("WSL_TIMEOUT"));
    }, 30000);
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", () => {
      clearTimeout(timeout);
      no(Error("WSL_START_FAILED"));
    });
    child.on("close", (code) => {
      clearTimeout(timeout);
      code === 0 ? ok(stdout.trim()) : no(Error("WSL_LOCAL_TOOL_FAILED"));
    });
    child.stdin.end(input);
  });
}

export async function runLocalFleetSmoke({
  root,
  source,
  sourceSha,
  privateCwd,
  databaseUrl,
  environment,
  redisTools,
}) {
  ensure(
    /^\/var\/tmp\/mawall-recovery-redis-[a-f0-9]{32}$/.test(redisTools ?? ""),
    "PRIVATE_REDIS_TOOLS_REQUIRED",
  );
  ensure(
    ["postgres:", "postgresql:"].includes(new URL(databaseUrl).protocol) &&
      new URL(databaseUrl).hostname === "127.0.0.1" &&
      new URL(databaseUrl).username === "drill" &&
      Boolean(new URL(databaseUrl).password) &&
      Number(new URL(databaseUrl).port) > 1024 &&
      Number(new URL(databaseUrl).port) <= 65535 &&
      !new URL(databaseUrl).search &&
      !new URL(databaseUrl).hash &&
      /^\/mawall_test_drill_[a-f0-9]{32}$/.test(new URL(databaseUrl).pathname),
    "LOCAL_DATABASE_REQUIRED",
  );
  const req = createRequire(join(source, "package.json"));
  const { Queue } = req("bullmq");
  const Redis = req("ioredis");
  const { Client } = req("pg");
  const report = {
    schemaVersion: 1,
    scope: "ISOLATED_COPY_API_THREE_WORKER_LANES_AND_REDIS_RESTART",
    startedAt: new Date().toISOString(),
    status: "STARTED",
    processes: [],
    jobs: [],
    cleanup: {},
    externalProviderCalls: 0,
    sourceSha,
    limitations: [
      "Synthetic local queue envelopes; not recovery of production Redis content.",
      "Kafka broker/consumer, production secret recovery, cloud failover and production artifact rollback are not exercised.",
      "Redis is Ubuntu package 8.0.5; this is not the production image.",
      "A clean Redis shutdown/restart proves local AOF reload, not host loss or fsync under power failure.",
    ],
  };
  const token = randomUUID().replaceAll("-", "");
  const password = randomBytes(32).toString("hex");
  const port = await freePort();
  const url = `redis://:${password}@127.0.0.1:${port}`;
  const prefix = `recovery-${token}`;
  const connection = {
    host: "127.0.0.1",
    port,
    password,
    maxRetriesPerRequest: null,
    lazyConnect: false,
  };
  let directory, redis, db;
  const queues = {},
    children = [];
  const startRedis = async () => {
    const config = `bind 127.0.0.1\nprotected-mode yes\nport ${port}\nrequirepass ${password}\ndaemonize yes\nappendonly yes\nappendfsync always\nsave ""\ndir ${directory}\npidfile ${directory}/redis.pid\nlogfile ${directory}/redis.log\n`;
    await wsl(
      environment,
      'set -eu; umask 077; test -d "$2"; cat > "$2/redis.conf"; LD_LIBRARY_PATH="$1/extracted/usr/lib/x86_64-linux-gnu" "$1/extracted/usr/bin/redis-server" "$2/redis.conf"',
      [redisTools, directory],
      config,
    );
    for (let attempt = 0; attempt < 20; attempt++) {
      redis = new Redis(url, {
        lazyConnect: true,
        maxRetriesPerRequest: 1,
        retryStrategy: () => null,
        connectTimeout: 1000,
      });
      redis.on("error", () => {});
      try {
        await redis.connect();
        break;
      } catch {
        redis.disconnect();
        redis = null;
        await wait(500);
      }
    }
    ensure(redis, "REDIS_WINDOWS_LOOPBACK_UNAVAILABLE");
    ensure((await redis.ping()) === "PONG", "REDIS_NOT_READY");
  };
  const shutdownRedis = async () => {
    if (!directory) return;
    if (redis) {
      await redis.call("SHUTDOWN", "NOSAVE").catch(() => {});
      redis.disconnect();
      redis = null;
    }
    await wsl(
      environment,
      'set -eu; if test -e "$2/redis.pid"; then auth=$(sed -n "s/^requirepass //p" "$2/redis.conf"); port=$(sed -n "s/^port //p" "$2/redis.conf"); REDISCLI_AUTH="$auth" LD_LIBRARY_PATH="$1/extracted/usr/lib/x86_64-linux-gnu" "$1/extracted/usr/bin/redis-cli" -h 127.0.0.1 -p "$port" SHUTDOWN NOSAVE >/dev/null; fi',
      [redisTools, directory],
    );
    await wsl(
      environment,
      'set -eu; if test -e "$1/redis.pid"; then p=$(cat "$1/redis.pid"); if kill -0 "$p" 2>/dev/null; then exit 8; fi; fi',
      [directory],
    );
  };
  const launch = async (profile) => {
    const childPort = await freePort();
    const child = spawn(
      process.execPath,
      [join(root, "scripts/lib/isolated-recovery-process.cjs")],
      {
        cwd: privateCwd,
        env: {
          ...environment,
          RESTORE_PROOF_ROOT: root,
          RESTORE_PROOF_SOURCE: source,
          RESTORE_PROOF_SOURCE_SHA: sourceSha,
          RESTORE_PROOF_CWD: privateCwd,
          RESTORE_PROOF_API_PORT: String(childPort),
          DATABASE_URL: databaseUrl,
          RECOVERY_REDIS_URL: url,
          RECOVERY_QUEUE_PREFIX: prefix,
          RECOVERY_PROFILE: profile,
        },
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe", "ipc"],
      },
    );
    const record = { child, profile, output: "", closed: false };
    children.push(record);
    child.stdout.on("data", (chunk) => {
      record.output += chunk;
      if (record.output.length > 512000) child.kill();
    });
    child.stderr.on("data", () => {}); // Do not persist raw application diagnostics.
    record.completed = new Promise((resolve) =>
      child.once("exit", (exitCode) => {
        record.closed = true;
        record.exitCode = exitCode;
        resolve();
      }),
    );
    await new Promise((ok, no) => {
      const timer = setTimeout(
        () => no(Error("PROCESS_READY_TIMEOUT")),
        120000,
      );
      child.once("message", (message) => {
        clearTimeout(timer);
        message.type === "ready" ? ok() : no(Error("INVALID_PROCESS_READY"));
      });
      child.once("exit", () => {
        clearTimeout(timer);
        no(Error("PROCESS_EXITED_BEFORE_READY"));
      });
      child.once("error", () => {
        clearTimeout(timer);
        no(Error("PROCESS_START_FAILED"));
      });
    });
    return record;
  };
  const stop = async (record) => {
    if (!record.closed) record.child.send({ type: "stop" });
    await Promise.race([
      record.completed,
      wait(25000).then(() => {
        if (!record.closed) throw Error("PROCESS_STOP_TIMEOUT");
      }),
    ]);
    const line = record.output
      .split(/\r?\n/)
      .find((value) => value.startsWith("RECOVERY_PROCESS_PROOF="));
    const proof = line
      ? JSON.parse(line.slice("RECOVERY_PROCESS_PROOF=".length))
      : {
          profile: record.profile,
          status: "FAILED",
          error: { code: "PROCESS_PROOF_MISSING" },
        };
    report.processes.push(proof);
    record.proofCollected = true;
    ensure(
      record.exitCode === 0 && proof.status === "VERIFIED",
      "PROCESS_SMOKE_FAILED",
    );
  };
  const complete = async (job) => {
    const until = Date.now() + 60000;
    while (Date.now() < until) {
      const state = await job.getState();
      if (state === "completed") {
        const stored = await job.queue.getJob(job.id);
        const result = stored.returnvalue;
        report.jobs.push({
          name: job.name,
          state,
          executed: result?.executed,
          reason: result?.reason ?? null,
          detailKeys: Object.keys(result?.detail ?? {}),
          counters: Object.fromEntries(
            Object.entries(result?.detail ?? {}).filter(
              ([key, value]) =>
                [
                  "branches",
                  "captured",
                  "calculated",
                  "changed",
                  "heartbeats",
                  "coalesced",
                  "deduplicated",
                  "superseded",
                  "failed",
                ].includes(key) &&
                Number.isSafeInteger(value) &&
                value >= 0,
            ),
          ),
        });
        return result;
      }
      if (state === "failed") {
        const stored = await job.queue.getJob(job.id);
        report.jobs.push({
          name: job.name,
          state,
          errorSha256: hash(stored.failedReason ?? ""),
        });
        throw Error("LOCAL_JOB_FAILED");
      }
      await wait(100);
    }
    throw Error("LOCAL_JOB_TIMEOUT");
  };
  try {
    directory = await wsl(
      environment,
      'set -eu; umask 077; test -x "$1/extracted/usr/bin/redis-server"; mktemp -d "$1/run-XXXXXXXX"',
      [redisTools],
    );
    ensure(
      new RegExp(`^${redisTools}/run-[A-Za-z0-9]{8}$`).test(directory),
      "REDIS_DIRECTORY_REFUSED",
    );
    await startRedis();
    report.redisVersion = /redis_version:([^\r\n]+)/.exec(
      await redis.info("server"),
    )?.[1];
    report.redisPersistence = {
      appendonly: (await redis.config("GET", "appendonly"))[1],
      appendfsync: (await redis.config("GET", "appendfsync"))[1],
      authenticated: true,
      bind: "127.0.0.1",
    };
    ensure((await redis.dbsize()) === 0, "REDIS_NOT_EMPTY");
    for (const lane of ["critical", "outbound", "analytics"])
      queues[lane] = new Queue(`background-${lane}-v1`, { connection, prefix });
    await Promise.all(
      Object.values(queues).map((queue) => queue.waitUntilReady()),
    );
    db = new Client({ connectionString: databaseUrl });
    await db.connect();
    const state = async () =>
      (
        await db.query(
          'SELECT (SELECT count(*)::int FROM "OperationalMetricSnapshot") snapshots,(SELECT count(*)::int FROM "OperationalMetricCaptureCheckpoint") checkpoints,(SELECT count(*)::int FROM "OutboxEvent") outbox,(SELECT md5(string_agg(row_to_json(c)::text,\'|\' ORDER BY c."tenantId",c."branchId")) FROM "OperationalMetricCaptureCheckpoint" c) checkpoint_digest',
        )
      ).rows[0];
    report.before = await state();
    const at = new Date(Math.floor(Date.now() / 15000) * 15000).toISOString();
    const data = {
      schemaVersion: 2,
      source: "manual-redrive",
      scheduledAt: at,
    };
    const jobs = [
      await queues.critical.add("payment.reconcile", data, {
        jobId: `guard-${token}`,
      }),
      await queues.outbound.add("outbox.relay", data, {
        jobId: `guard-${token}`,
      }),
      await queues.analytics.add("operational-load.capture", data, {
        jobId: `capture-${token}`,
      }),
    ];
    report.backlogQueuedWithConsumersStopped = (
      await Promise.all(jobs.map((job) => job.getState()))
    ).every((value) => value === "waiting");
    ensure(
      report.backlogQueuedWithConsumersStopped,
      "UNEXPECTED_LOCAL_QUEUE_CONSUMER",
    );
    for (const queue of Object.values(queues)) await queue.close();
    await shutdownRedis();
    await startRedis();
    for (const lane of Object.keys(queues))
      queues[lane] = new Queue(`background-${lane}-v1`, { connection, prefix });
    const recovered = await Promise.all(
      ["critical", "outbound", "analytics"].map((lane, index) =>
        queues[lane].getJob(jobs[index].id),
      ),
    );
    ensure(recovered.every(Boolean), "REDIS_AOF_BACKLOG_MISSING");
    report.redisRestartBacklogRecovered = true;
    const processes = [];
    for (const profile of ["api", "critical", "outbound", "analytics"])
      processes.push(await launch(profile));
    const results = await Promise.all(recovered.map(complete));
    ensure(
      results[0]?.executed === false &&
        results[0].reason === "disabled" &&
        results[1]?.executed === false &&
        results[1].reason === "disabled",
      "PROVIDER_SIDE_EFFECT_GUARD_FAILED",
    );
    ensure(results[2]?.executed === true, "ANALYTICS_HANDLER_NOT_EXECUTED");
    report.afterCapture = await state();
    ensure(
      report.afterCapture.checkpoints > 0 &&
        report.afterCapture.snapshots >= report.before.snapshots,
      "CAPTURE_CHECKPOINT_NOT_PERSISTED",
    );
    for (const process of processes) await stop(process);
    const replay = await queues.analytics.add(
      "operational-load.capture",
      data,
      { jobId: `replay-${token}` },
    );
    const restarted = await launch("analytics");
    const replayResult = await complete(replay);
    ensure(
      replayResult?.executed === true &&
        replayResult.detail?.branches > 0 &&
        replayResult.detail.deduplicated === replayResult.detail.branches &&
        replayResult.detail.captured === 0 &&
        replayResult.detail.calculated === 0 &&
        replayResult.detail.failed === 0,
      "DURABLE_REPLAY_NOT_SUPPRESSED",
    );
    await stop(restarted);
    report.afterWorkerRestartReplay = await state();
    ensure(
      JSON.stringify(report.afterCapture) ===
        JSON.stringify(report.afterWorkerRestartReplay),
      "RESTART_REPLAY_DUPLICATED_EFFECTS",
    );
    report.durableReplaySuppressedAfterWorkerRestart = true;
    report.status = "VERIFIED";
  } catch (error) {
    report.status = "FAILED";
    report.errorCode = /^[A-Z][A-Z0-9_]{1,100}$/.test(error.message ?? "")
      ? error.message
      : "ISOLATED_FLEET_FAILED";
  } finally {
    for (const record of children)
      if (!record.proofCollected) {
        try {
          await stop(record);
        } catch {
          if (!record.closed) {
            record.child.kill();
            await record.completed;
          }
        }
      }
    for (const record of children)
      if (!report.processes.some((value) => value.profile === record.profile)) {
        const line = record.output
          .split(/\r?\n/)
          .find((value) => value.startsWith("RECOVERY_PROCESS_PROOF="));
        if (line)
          report.processes.push(
            JSON.parse(line.slice("RECOVERY_PROCESS_PROOF=".length)),
          );
      }
    await db?.end().catch(() => {});
    for (const queue of Object.values(queues))
      await queue.close().catch(() => {});
    try {
      await shutdownRedis();
      report.cleanup.redisStopped = true;
    } catch {
      report.cleanup.redisStopped = false;
      report.status = "FAILED";
    }
    if (directory && report.cleanup.redisStopped) {
      try {
        await wsl(
          environment,
          'set -eu; case "$2" in "$1"/run-????????) ;; *) exit 9;; esac; test -d "$2"; rm -rf -- "$2"',
          [redisTools, directory],
        );
        report.cleanup.privateRedisFilesRemoved = true;
      } catch {
        report.cleanup.privateRedisFilesRemoved = false;
        report.status = "FAILED";
      }
    }
    report.cleanup.applicationProcessesStopped = children.every(
      (record) => record.closed,
    );
    report.finishedAt = new Date().toISOString();
  }
  return report;
}
