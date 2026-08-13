import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(
  new URL("../observability-drill.mjs", import.meta.url),
);
const drills = [
  ["worker-critical-stopped", "WORKER_CRITICAL_MISSING"],
  ["controlled-5xx", "HTTP_5XX_RATE_HIGH"],
  ["backup-stale", "BACKUP_STALE"],
  ["synthetic-slug-broken", "SYNTHETIC_HTTP_404"],
  ["test-queue-backlog", "JOBS_OLDEST_PENDING_HIGH"],
];

function report() {
  return {
    schemaVersion: 1,
    environment: "staging",
    releaseSha: "a".repeat(40),
    startedAt: "2026-08-12T12:00:00.000Z",
    completedAt: "2026-08-12T13:00:00.000Z",
    operator: "on-call-primary",
    drills: drills.map(([id, alertCode], index) => ({
      id,
      alertCode,
      receivedAt: `2026-08-12T12:${String(index * 5).padStart(2, "0")}:01.000Z`,
      acknowledgedAt: `2026-08-12T12:${String(index * 5).padStart(2, "0")}:30.000Z`,
      acknowledgedBy: "on-call-primary",
      escalatedAt: `2026-08-12T12:${String(index * 5).padStart(2, "0")}:45.000Z`,
      escalatedTo: "incident-commander",
      recoveredAt: `2026-08-12T12:${String(index * 5 + 1).padStart(2, "0")}:00.000Z`,
      receiver: "discord-on-call",
      evidenceRef: `EV-OBS01-${index + 1}`,
    })),
  };
}

async function run(value) {
  const directory = await mkdtemp(join(tmpdir(), "mawall-obs-drill-"));
  const path = join(directory, "evidence.json");
  await writeFile(path, JSON.stringify(value));
  return spawnSync(process.execPath, [script, "verify", path], {
    encoding: "utf8",
  });
}

test("accepts complete human-received drill evidence", async () => {
  const result = await run(report());
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /"status":"PASS"/);
});

test("fails when acknowledgement or recovery is missing", async () => {
  const value = report();
  value.drills[0].acknowledgedAt = null;
  value.drills[0].escalatedAt = null;
  value.drills[0].recoveredAt = null;
  const result = await run(value);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /DRILL_TIMELINE_INVALID/);
});

test("rejects PII and credential-like evidence", async () => {
  const value = report();
  value.operator = "pessoa@example.com";
  const result = await run(value);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /PII_OR_SECRET_RISK/);
});
