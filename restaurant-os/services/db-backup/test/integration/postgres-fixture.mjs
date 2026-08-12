import assert from "node:assert/strict";
import { spawn } from "node:child_process";

import { postgresEnvironment } from "../../src/process-adapter.mjs";

export function disposableUrl(raw, name) {
  assert.ok(raw, `${name} is required when integration is enabled`);
  const parsed = new URL(raw);
  assert.ok(
    new Set(["127.0.0.1", "localhost", "::1"]).has(parsed.hostname),
    `${name} must point to loopback`,
  );
  const database = decodeURIComponent(parsed.pathname.slice(1));
  assert.match(database, /^mawall_bkp_test_[a-z0-9_]+$/u);
  return raw;
}

export async function resetDatabase(databaseUrl, context) {
  await psql(
    databaseUrl,
    `DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;`,
    context,
  );
}

export function psql(databaseUrl, sql, context) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(
      "psql",
      ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "--file", "-"],
      {
        env: postgresEnvironment(databaseUrl),
        shell: false,
        stdio: ["pipe", "ignore", "ignore"],
      },
    );
    child.stdin.on("error", () => {});
    child.once("error", () => rejectPromise(new Error("psql could not start")));
    child.once("exit", (code) => {
      if (code === 0) resolvePromise();
      else
        rejectPromise(
          new Error(`psql exited with ${code ?? 1} during ${context}`),
        );
    });
    child.stdin.end(`${sql.trim()}\n`);
  });
}

export function snapshotSentinels() {
  return {
    migrations: "1",
    tenants: "1",
    users: "1",
    orders: "1",
    bills: "1",
    payments: "1",
    cashRegisters: "1",
    stockMovements: "1",
    outboxEvents: "1",
    auditLogs: "1",
  };
}

export const FIXTURE_SQL = `
CREATE TABLE "_prisma_migrations" (
  migration_name text PRIMARY KEY,
  finished_at timestamptz,
  rolled_back_at timestamptz
);
CREATE TABLE "Tenant" (id text PRIMARY KEY);
CREATE TABLE "User" (id text PRIMARY KEY);
CREATE TABLE "Order" (id text PRIMARY KEY);
CREATE TABLE "Bill" (
  id text PRIMARY KEY,
  "tenantId" text NOT NULL,
  "branchId" text NOT NULL,
  status text NOT NULL,
  "totalCents" integer NOT NULL
);
CREATE TABLE "PaymentCharge" (
  id text PRIMARY KEY,
  "tenantId" text NOT NULL,
  "branchId" text NOT NULL,
  status text NOT NULL,
  "amountCents" integer NOT NULL
);
CREATE TABLE "CashRegister" (
  id text PRIMARY KEY,
  "tenantId" text NOT NULL,
  "branchId" text NOT NULL,
  status text NOT NULL,
  "openingAmountCents" integer NOT NULL
);
CREATE TABLE "Courier" (
  id text PRIMARY KEY,
  "tenantId" text NOT NULL,
  "branchId" text NOT NULL,
  status text NOT NULL,
  "payFixedCents" integer,
  "payPercentBps" integer,
  "payZoneCents" integer[] NOT NULL DEFAULT '{}'
);
CREATE TABLE "StockMovement" (id text PRIMARY KEY);
CREATE TABLE "OutboxEvent" (id text PRIMARY KEY);
CREATE TABLE "AuditLog" (id text PRIMARY KEY);

INSERT INTO "_prisma_migrations" VALUES ('20260812000100_bkp_snapshot', now(), NULL);
INSERT INTO "Tenant" VALUES ('tenant-1');
INSERT INTO "User" VALUES ('user-1');
INSERT INTO "Order" VALUES ('order-1');
INSERT INTO "Bill" VALUES ('bill-1', 'tenant-1', 'branch-1', 'PAID', 12345);
INSERT INTO "PaymentCharge" VALUES ('payment-1', 'tenant-1', 'branch-1', 'PAID', 12345);
INSERT INTO "CashRegister" VALUES ('cash-1', 'tenant-1', 'branch-1', 'OPEN', 5000);
INSERT INTO "Courier" VALUES ('courier-1', 'tenant-1', 'branch-1', 'AVAILABLE', 800, 1250, ARRAY[100, 200, 300]);
INSERT INTO "StockMovement" VALUES ('stock-1');
INSERT INTO "OutboxEvent" VALUES ('outbox-1');
INSERT INTO "AuditLog" VALUES ('audit-1');
`;
