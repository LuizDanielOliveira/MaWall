#!/usr/bin/env node
/** Synthetic PostgreSQL drill only. Creates its own private loopback cluster. */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, writeFile, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve, sep, dirname, delimiter } from "node:path";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { childEnvironment } from "./drill-restore-fixture.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(join(root, "services/api/package.json"));
const { Client } = require("pg");
const SHORT = "OperationalMetricSnapshot_tenantId_branchId_capturedAt_idx";
const LONG = "OperationalMetricSnapshot_tenantId_branchId_capturedAt_id_idx";
const SNAP = '"OperationalMetricSnapshot"';
const tenant = "00000000-0000-4000-8000-000000000001";
const branch = "10000000-0000-4000-8000-000000000001";
const cutoff = "2026-06-25T00:00:00Z";
const digest = (rows) =>
  createHash("sha256").update(JSON.stringify(rows)).digest("hex");
const predicate =
  't."tenantId" = $1 AND ($2::text IS NULL OR t."branchId" = $2)';
const workloads = [
  {
    name: "history50",
    sql: `SELECT * FROM ${SNAP} WHERE "tenantId"=$1 AND "branchId"=$2 ORDER BY "capturedAt" DESC LIMIT 50`,
    args: [tenant, branch],
  },
  {
    name: "captureLatest",
    sql: `SELECT * FROM ${SNAP} WHERE "tenantId"=$1 AND "branchId"=$2 ORDER BY "capturedAt" DESC,id DESC LIMIT 1`,
    args: [tenant, branch],
  },
  {
    name: "brainLatestRisk",
    sql: `SELECT "riskLevel" FROM ${SNAP} WHERE "tenantId"=$1 AND "branchId"=$2 ORDER BY "capturedAt" DESC LIMIT 1`,
    args: [tenant, branch],
  },
  ...[branch, null].flatMap((scope) => [
    {
      name: `retentionStats-${scope ? "branch" : "tenant"}`,
      sql: `SELECT count(*)::text,min(t."capturedAt"),max(t."capturedAt") FROM ${SNAP} t WHERE ${predicate} AND t."capturedAt" < $3`,
      args: [tenant, scope, cutoff],
    },
    {
      name: `retentionBatch-${scope ? "branch" : "tenant"}`,
      sql: `WITH candidates AS (SELECT t.id FROM ${SNAP} t WHERE ${predicate} AND t."capturedAt" < $3 ORDER BY t."capturedAt",t.id FOR UPDATE SKIP LOCKED LIMIT $4) DELETE FROM ${SNAP} target USING candidates WHERE target.id=candidates.id RETURNING target.id`,
      args: [tenant, scope, cutoff, 200],
      rollback: true,
    },
  ]),
];

function nodes(plan, result = []) {
  result.push({
    type: plan["Node Type"],
    index: plan["Index Name"] ?? null,
    rows: plan["Actual Rows"],
    sharedHit: plan["Shared Hit Blocks"] ?? 0,
    sharedRead: plan["Shared Read Blocks"] ?? 0,
  });
  for (const child of plan.Plans ?? []) nodes(child, result);
  return result;
}

async function measure(client) {
  const result = [];
  for (const workload of workloads) {
    const samples = [];
    let plan;
    let hash;
    for (let i = 0; i < 4; i++) {
      await client.query("BEGIN");
      try {
        const measured = await client.query(
          "EXPLAIN (ANALYZE,BUFFERS,FORMAT JSON) " + workload.sql,
          workload.args,
        );
        const parsed = measured.rows[0]["QUERY PLAN"][0];
        samples.push(parsed["Execution Time"]);
        plan = nodes(parsed.Plan);
      } finally {
        await client.query("ROLLBACK");
      }
    }
    await client.query("BEGIN");
    try {
      const { rows } = await client.query(workload.sql, workload.args);
      // DELETE RETURNING order is not specified; compare its set.
      hash = digest(
        workload.rollback
          ? rows.sort((a, b) => a.id.localeCompare(b.id))
          : rows,
      );
    } finally {
      await client.query("ROLLBACK");
    }
    result.push({
      name: workload.name,
      samplesMs: samples,
      warmedMedianMs: samples.slice(1).sort((a, b) => a - b)[1],
      nodes: plan,
      resultSha256: hash,
    });
  }
  return result;
}

async function main() {
  const argv = process.argv.slice(2);
  assert.equal(argv.length, 4, "Usage: --pg-bin PATH --report PATH");
  assert.equal(argv[0], "--pg-bin");
  assert.equal(argv[2], "--report");
  const pg = resolve(argv[1]);
  const output = resolve(argv[3]);
  const owner = randomUUID();
  const taskRoot = await mkdtemp(join(tmpdir(), "mawall-index-drill-"));
  const data = join(taskRoot, "data");
  const password = randomBytes(24).toString("hex");
  const env = childEnvironment({
    ...process.env,
    PATH: [pg, dirname(process.execPath), process.env.PATH].join(delimiter),
  });
  const exec = promisify(execFile);
  const command = (bin, args) =>
    exec(bin, args, { env, windowsHide: true, timeout: 60000, maxBuffer: 1e6 });
  const pgcmd = (name, args) => command(join(pg, `${name}.exe`), args);
  const report = {
    schema: "mawall-operational-index-local/1",
    startedAt: new Date().toISOString(),
    status: "FAILED",
    scope:
      "Synthetic local fixture only; no production connections, credentials or data",
    rowCount: 600000,
    tenants: 3,
    branches: 15,
    planSource: "Actual EXPLAIN ANALYZE BUFFERS, not inferred plans",
    productionEstimateSource:
      "postgres-metrics-storage-readonly-2026-09-23T02-52-40-999Z.json",
    historicalProductionShortIndexBytes: 927989760,
    limitations: [
      "600k synthetic rows versus approximately 4.68m estimated production rows",
      "Warm local plans are not a production latency guarantee",
      "Removing the index does not change TTL, row data, primary key or isolation FK",
      "Rebuilding the index needs free disk and WAL; rollback is not instantaneous at production size",
    ],
  };
  let started = false;
  const clients = [];
  try {
    const sid = (
      await command("whoami.exe", ["/user", "/fo", "csv", "/nh"])
    ).stdout.match(/S-1-[0-9-]+/)[0];
    await command("icacls.exe", [
      taskRoot,
      "/inheritance:r",
      "/grant:r",
      `*${sid}:(OI)(CI)F`,
    ]);
    await writeFile(join(taskRoot, "owner"), owner, { flag: "wx" });
    const server = createServer();
    await new Promise((res, rej) =>
      server.once("error", rej).listen(0, "127.0.0.1", res),
    );
    const port = server.address().port;
    await new Promise((res) => server.close(res));
    const pwfile = join(taskRoot, "pw");
    await writeFile(pwfile, password, { mode: 0o600, flag: "wx" });
    await pgcmd("initdb", [
      "-D",
      data,
      "-U",
      "index_proof",
      "--auth-local=scram-sha-256",
      "--auth-host=scram-sha-256",
      "--pwfile=" + pwfile,
      "--encoding=UTF8",
      "--locale=C",
    ]);
    await rm(pwfile);
    await pgcmd("pg_ctl", [
      "-D",
      data,
      "-l",
      join(taskRoot, "postgres.log"),
      "-o",
      `-h 127.0.0.1 -p ${port} -c max_logical_replication_workers=0`,
      "-w",
      "start",
    ]);
    started = true;
    const connect = async () => {
      const c = new Client({
        host: "127.0.0.1",
        port,
        user: "index_proof",
        password,
        database: "postgres",
        statement_timeout: 120000,
      });
      await c.connect();
      clients.push(c);
      return c;
    };
    const client = await connect();
    report.postgres = (await client.query("SELECT version()")).rows[0].version;
    console.log(
      "Building isolated 600k-row fixture with the three observed production indexes.",
    );
    await client.query(`CREATE TABLE "Branch"("tenantId" text,"id" text,PRIMARY KEY("tenantId",id));
      INSERT INTO "Branch" SELECT '00000000-0000-4000-8000-'||lpad(((b-1)/5+1)::text,12,'0'),'10000000-0000-4000-8000-'||lpad(b::text,12,'0') FROM generate_series(1,15) b;
      CREATE TABLE ${SNAP}(id text PRIMARY KEY,"tenantId" text NOT NULL,"branchId" text NOT NULL,"capturedAt" timestamp(3) NOT NULL,"riskLevel" text NOT NULL,"pendingItems" int NOT NULL DEFAULT 0,"lateItems" int NOT NULL DEFAULT 0,"breachedDeadlines" int NOT NULL DEFAULT 0,"prepP50" float8,"prepP90" float8,"prepP95" float8,"prepP99" float8,"sampleSize" int NOT NULL DEFAULT 0,CONSTRAINT "OperationalMetricSnapshot_tenantId_branchId_fkey" FOREIGN KEY("tenantId","branchId") REFERENCES "Branch"("tenantId",id));
      INSERT INTO ${SNAP}(id,"tenantId","branchId","capturedAt","riskLevel") SELECT 'load_'||md5(b.id||n)||md5('snapshot'||b.id||n),b."tenantId",b.id,(CASE WHEN n<=20000 THEN timestamp '2026-06-01' ELSE timestamp '2026-09-19' END)+((n-1)%20000)*interval '15 seconds',CASE WHEN n%100=0 THEN 'ATTENTION' ELSE 'NORMAL' END FROM "Branch" b CROSS JOIN generate_series(1,40000) n;
      CREATE INDEX "${SHORT}" ON ${SNAP}("tenantId","branchId","capturedAt");
      CREATE INDEX "${LONG}" ON ${SNAP}("tenantId","branchId","capturedAt",id);
      ANALYZE ${SNAP};`);
    const inventory = async () =>
      (
        await client.query(
          `SELECT i.relname AS name,pg_relation_size(i.oid)::text AS bytes,x.indisvalid AS valid,x.indisunique AS unique,x.indisprimary AS primary,pg_get_indexdef(i.oid) AS definition FROM pg_index x JOIN pg_class i ON i.oid=x.indexrelid WHERE x.indrelid='${SNAP}'::regclass ORDER BY i.relname`,
        )
      ).rows;
    report.beforeIndexes = await inventory();
    report.dependencies = (
      await client.query(
        `SELECT c.conname::text AS name,c.contype::text AS type FROM pg_constraint c WHERE c.conindid=to_regclass($1) UNION ALL SELECT d.deptype::text,d.classid::regclass::text FROM pg_depend d WHERE d.refobjid=to_regclass($1)`,
        ['"' + SHORT + '"'],
      )
    ).rows;
    assert.equal(
      report.dependencies.length,
      0,
      "Short index has constraint or external dependencies",
    );
    report.before = await measure(client);
    const candidate = await readFile(
      join(
        root,
        "docs/releases/evidence/operational-index-consolidation-candidate-2026-09-23.sql",
      ),
      "utf8",
    );
    const preflight = candidate.match(/DO \$\$[\s\S]*?END \$\$;/)?.[0];
    assert.ok(preflight, "Candidate guard is required");
    await client.query(
      `ALTER INDEX "${LONG}" RENAME TO "survivor_temporarily_missing"`,
    );
    await assert.rejects(
      client.query(preflight),
      /Surviving operational index/,
    );
    await client.query(
      `ALTER INDEX "survivor_temporarily_missing" RENAME TO "${LONG}"`,
    );
    await client.query(preflight);
    report.candidateGuard = {
      rejectsMissingSurvivor: true,
      acceptsObservedDefinitions: true,
    };
    const dropper = await connect();
    const holder = await connect();
    const observer = await connect();
    await holder.query("BEGIN");
    await holder.query(
      `INSERT INTO ${SNAP}(id,"tenantId","branchId","capturedAt","riskLevel") VALUES('concurrency-fixture',$1,$2,'2026-09-23','NORMAL')`,
      [tenant, branch],
    );
    const dropPid = (await dropper.query("SELECT pg_backend_pid() AS pid"))
      .rows[0].pid;
    let finished = false;
    const dropping = dropper
      .query(`DROP INDEX CONCURRENTLY "${SHORT}"`)
      .finally(() => {
        finished = true;
      });
    let waiting = false;
    for (let i = 0; i < 100; i++) {
      const state = (
        await observer.query(
          "SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1",
          [dropPid],
        )
      ).rows[0];
      if (state?.wait_event_type === "Lock") {
        waiting = true;
        break;
      }
      if (finished) break;
      await new Promise((res) => setTimeout(res, 25));
    }
    const duringRead = await observer.query(
      workloads[0].sql,
      workloads[0].args,
    );
    await observer.query(
      `INSERT INTO ${SNAP}(id,"tenantId","branchId","capturedAt","riskLevel") VALUES('concurrent-second-writer',$1,$2,'2026-09-23','NORMAL')`,
      [tenant, branch],
    );
    await observer.query(
      `DELETE FROM ${SNAP} WHERE id='concurrent-second-writer'`,
    );
    await holder.query("ROLLBACK");
    await dropping;
    report.concurrentDrop = {
      waitedForWriter: waiting,
      readerRowsWhileWaiting: duringRead.rowCount,
      secondWriterCompletedWhileWaiting: true,
      completed: true,
    };
    assert.equal(waiting, true);
    assert.equal(duringRead.rowCount, 50);
    report.afterIndexes = await inventory();
    await client.query(preflight);
    report.candidateGuard.acceptsAlreadyRemovedShortIndex = true;
    assert.equal(
      report.afterIndexes.some((x) => x.name === SHORT),
      false,
    );
    assert.ok(report.afterIndexes.some((x) => x.name === LONG && x.valid));
    report.after = await measure(client);
    assert.deepEqual(
      report.after.map((q) => q.resultSha256),
      report.before.map((q) => q.resultSha256),
    );
    report.resultParityAfterDrop = true;
    // Every branch workload should still find the surviving compound index.
    for (const q of report.after.filter((x) => !x.name.endsWith("-tenant")))
      assert.ok(
        q.nodes.some((n) => n.index === LONG),
        `Surviving index absent from ${q.name}`,
      );
    report.rowCountAfterDrop = Number(
      (await client.query(`SELECT count(*) FROM ${SNAP}`)).rows[0].count,
    );
    assert.equal(report.rowCountAfterDrop, report.rowCount);
    console.log(
      "Concurrent removal and result parity passed; recreating the short index as rollback.",
    );
    await client.query(
      `CREATE INDEX CONCURRENTLY "${SHORT}" ON ${SNAP}("tenantId","branchId","capturedAt")`,
    );
    report.rollbackIndexes = await inventory();
    assert.ok(report.rollbackIndexes.some((x) => x.name === SHORT && x.valid));
    report.rollback = await measure(client);
    assert.deepEqual(
      report.rollback.map((q) => q.resultSha256),
      report.before.map((q) => q.resultSha256),
    );
    report.resultParityAfterRollback = true;
    report.performanceComparison = report.before.map((before) => {
      const after = report.after.find((row) => row.name === before.name);
      const rollback = report.rollback.find((row) => row.name === before.name);
      return {
        name: before.name,
        beforeMedianMs: before.warmedMedianMs,
        afterMedianMs: after.warmedMedianMs,
        rollbackMedianMs: rollback.warmedMedianMs,
        afterToBeforeRatio: after.warmedMedianMs / before.warmedMedianMs,
        beforeSequentialScan: before.nodes.some(
          (node) => node.type === "Seq Scan",
        ),
        afterSequentialScan: after.nodes.some(
          (node) => node.type === "Seq Scan",
        ),
      };
    });
    report.productionApproval = false;
    report.decisionBoundary =
      "PASS covers local data parity, usable surviving index, concurrent drop and reconstruction. Inspect each workload delta; it does not certify equal performance or authorize production removal.";
    report.status = "PASS";
  } catch (error) {
    report.failure = {
      name: error.name,
      code: error.code ?? "LOCAL_DRILL_FAILURE",
      assertion:
        error.name === "AssertionError"
          ? error.message.split("\n")[0]
          : undefined,
    };
    process.exitCode = 1;
  } finally {
    await Promise.allSettled(clients.map((c) => c.end()));
    if (started) {
      await pgcmd("pg_ctl", ["-D", data, "-m", "fast", "-w", "stop"]);
      report.serverStopped = true;
    }
    const actual = await realpath(taskRoot);
    const allowed = (await realpath(tmpdir())) + sep;
    assert.ok(
      actual.startsWith(allowed) &&
        actual.split(sep).at(-1).startsWith("mawall-index-drill-"),
    );
    assert.equal(await readFile(join(taskRoot, "owner"), "utf8"), owner);
    await rm(actual, { recursive: true, force: true });
    report.clusterRemoved = true;
    report.finishedAt = new Date().toISOString();
    await writeFile(output, JSON.stringify(report, null, 2) + "\n", {
      flag: "wx",
    });
    console.log(
      JSON.stringify({
        status: report.status,
        report: output,
        failure: report.failure,
      }),
    );
  }
}
await main();
