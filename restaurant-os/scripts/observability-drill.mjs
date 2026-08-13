#!/usr/bin/env node

import { readFile } from "node:fs/promises";

const REQUIRED_DRILLS = new Map([
  ["worker-critical-stopped", "WORKER_CRITICAL_MISSING"],
  ["controlled-5xx", "HTTP_5XX_RATE_HIGH"],
  ["backup-stale", "BACKUP_STALE"],
  ["synthetic-slug-broken", "SYNTHETIC_HTTP_404"],
  ["test-queue-backlog", "JOBS_OLDEST_PENDING_HIGH"],
]);

const mode = process.argv[2] ?? "plan";
if (mode === "plan") {
  process.stdout.write(
    `${JSON.stringify({
      status: "EXTERNAL_EXECUTION_REQUIRED",
      template: "docs/incidents/obs-01-drill.template.json",
      runbook: "docs/observabilidade-homologacao.md",
      drills: [...REQUIRED_DRILLS.keys()],
    })}\n`,
  );
} else if (mode === "verify") {
  const path = process.argv[3];
  if (!path) fail("EVIDENCE_PATH_REQUIRED");
  const report = parse(await readFile(path, "utf8"));
  const failures = verify(report);
  if (failures.length > 0) {
    process.stderr.write(
      `${JSON.stringify({ status: "NO_GO", failures: failures.sort() })}\n`,
    );
    process.exitCode = 1;
  } else {
    process.stdout.write(
      `${JSON.stringify({
        status: "PASS",
        environment: report.environment,
        releaseSha: report.releaseSha,
        drills: REQUIRED_DRILLS.size,
      })}\n`,
    );
  }
} else {
  fail("MODE_INVALID");
}

function verify(report) {
  const failures = [];
  if (!isRecord(report) || report.schemaVersion !== 1) {
    return ["SCHEMA_VERSION_INVALID"];
  }
  exactKeys(
    report,
    [
      "schemaVersion",
      "environment",
      "releaseSha",
      "startedAt",
      "completedAt",
      "operator",
      "drills",
    ],
    "REPORT",
    failures,
  );
  if (!/^(?:staging|production)$/.test(report.environment ?? "")) {
    failures.push("ENVIRONMENT_INVALID");
  }
  if (!/^[0-9a-f]{40}$/i.test(report.releaseSha ?? "")) {
    failures.push("RELEASE_SHA_INVALID");
  }
  if (!safeReference(report.operator)) failures.push("OPERATOR_INVALID");
  const started = instant(report.startedAt);
  const completed = instant(report.completedAt);
  if (!started || !completed || completed <= started) {
    failures.push("DRILL_WINDOW_INVALID");
  }
  if (!Array.isArray(report.drills)) return [...failures, "DRILLS_INVALID"];
  if (report.drills.length !== REQUIRED_DRILLS.size) {
    failures.push("DRILL_COUNT_INVALID");
  }
  const seen = new Set();
  for (const drill of report.drills) {
    if (!isRecord(drill)) {
      failures.push("DRILL_INVALID");
      continue;
    }
    exactKeys(
      drill,
      [
        "id",
        "alertCode",
        "receivedAt",
        "acknowledgedAt",
        "acknowledgedBy",
        "escalatedAt",
        "escalatedTo",
        "recoveredAt",
        "receiver",
        "evidenceRef",
      ],
      `DRILL:${drill.id ?? "unknown"}`,
      failures,
    );
    if (seen.has(drill.id)) failures.push(`DRILL_DUPLICATED:${drill.id}`);
    seen.add(drill.id);
    if (REQUIRED_DRILLS.get(drill.id) !== drill.alertCode) {
      failures.push(`DRILL_ALERT_MISMATCH:${drill.id}`);
    }
    const received = instant(drill.receivedAt);
    const acknowledged = instant(drill.acknowledgedAt);
    const escalated = instant(drill.escalatedAt);
    const recovered = instant(drill.recoveredAt);
    if (
      !received ||
      !acknowledged ||
      !escalated ||
      !recovered ||
      acknowledged < received ||
      escalated < acknowledged ||
      recovered < escalated ||
      (started && received < started) ||
      (completed && recovered > completed)
    ) {
      failures.push(`DRILL_TIMELINE_INVALID:${drill.id}`);
    }
    if (!safeReference(drill.receiver)) {
      failures.push(`DRILL_RECEIVER_INVALID:${drill.id}`);
    }
    if (!safeReference(drill.acknowledgedBy)) {
      failures.push(`DRILL_ACKNOWLEDGER_INVALID:${drill.id}`);
    }
    if (!safeReference(drill.escalatedTo)) {
      failures.push(`DRILL_ESCALATION_INVALID:${drill.id}`);
    }
    if (!/^EV-[A-Z0-9-]{6,64}$/.test(drill.evidenceRef ?? "")) {
      failures.push(`DRILL_EVIDENCE_REF_INVALID:${drill.id}`);
    }
  }
  for (const id of REQUIRED_DRILLS.keys()) {
    if (!seen.has(id)) failures.push(`DRILL_MISSING:${id}`);
  }
  if (forbiddenContent(JSON.stringify(report))) failures.push("PII_OR_SECRET_RISK");
  return failures;
}

function exactKeys(value, expected, prefix, failures) {
  const actual = Object.keys(value).sort();
  const wanted = [...expected].sort();
  if (
    actual.length !== wanted.length ||
    actual.some((key, index) => key !== wanted[index])
  ) {
    failures.push(`${prefix}_KEYS_INVALID`);
  }
}

function instant(value) {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
  ) {
    return null;
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function safeReference(value) {
  return (
    typeof value === "string" &&
    /^[A-Za-z][A-Za-z0-9_.-]{2,95}$/.test(value)
  );
}

function forbiddenContent(serialized) {
  return (
    /(?:https?:\/\/[^\s"}]*[?&](?:token|key|secret)=|bearer\s|postgres(?:ql)?:\/\/|redis(?:s)?:\/\/)/i.test(
      serialized,
    ) ||
    /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.test(serialized) ||
    /\+?55\D*\d{2}\D*\d{4,5}\D*\d{4}/.test(serialized)
  );
}

function parse(source) {
  try {
    return JSON.parse(source);
  } catch {
    fail("EVIDENCE_JSON_INVALID");
  }
}

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function fail(code) {
  process.stderr.write(`${JSON.stringify({ status: "NO_GO", code })}\n`);
  process.exit(1);
}
