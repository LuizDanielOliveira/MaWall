#!/usr/bin/env node
/** Executes original migration SQL against synthetic pre-migration fixtures only. */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  mkdtemp,
  open,
  readFile,
  realpath,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { runInNewContext } from "node:vm";
import { childEnvironment, runProcess } from "./drill-restore-fixture.mjs";
import { migrationPolicyFindings } from "./lib/release-candidate.mjs";
import {
  candidateMigrationFiles,
  verifyCandidateMigrationPolicy,
} from "./lib/release-runner.mjs";
import { splitSqlStatements } from "./lib/migration-rollback.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PREFIX = "mawall-migration-review-";
const hash = (value) => createHash("sha256").update(value).digest("hex");
const MIGRATIONS = {
  cash: "20260826135000_money01_caixa_zerado",
  release: "20260826170000_pagar_antes_de_a_loja_ver",
  pix: "20260827120000_pix_ligado_so_onde_ha_conta",
  ledger: "20260829160000_livro_do_repasse_do_canal",
  rbac: "20260919160000_delivery_code_waive_rbac",
  retention: "20260922121000_retention_personal_classes",
  paymentDefaults: "20260826180000_pix_e_cartao_ja_vem_ligados",
  paymentFirst: "20260827140000_o_pedido_so_chega_depois_de_pago",
  orderLimit: "20260827160000_o_link_aceita_qualquer_valor",
  posCore: "20260829130000_pos_core_a_capability_do_produto",
  terminal: "20260826160000_maquininha_pareada_por_filial",
  ifoodGrant: "20260923150000_ifood_orders_production_grants",
};

export function parseOptions(args) {
  const values = {};
  for (let i = 0; i < args.length; i += 2) {
    if (
      !["--postgres-bin", "--report"].includes(args[i]) ||
      !args[i + 1] ||
      values[args[i]]
    )
      throw new Error("ARGUMENT_INVALID");
    values[args[i]] = resolve(args[i + 1]);
  }
  if (!values["--postgres-bin"] || !values["--report"])
    throw new Error("ARGUMENT_REQUIRED");
  return { postgresBin: values["--postgres-bin"], report: values["--report"] };
}

export function assertOwnedDirectory(directory, owner, expected) {
  if (
    !/^[a-f0-9]{32}$/.test(expected) ||
    owner !== expected ||
    dirname(resolve(directory)) !== resolve(tmpdir()) ||
    !resolve(directory).startsWith(`${resolve(tmpdir())}${sep}${PREFIX}`)
  )
    throw new Error("OWNERSHIP_REFUSED");
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const reportFile = await open(options.report, "wx");
  const proof = {
    schema: "mawall-migration-review/1",
    status: "FAILED",
    startedAt: new Date().toISOString(),
    checks: [],
    migrations: {},
    compatibility: {},
    cleanup: "NOT_CREATED",
    limitations: [
      "Synthetic minimal pre-migration fixtures; not production data",
      "Original migration bytes; no down migration, no production credentials or network endpoints",
      "Historical source method/policy execution is not an N-1 full application or fleet certification",
      "No claim of merchant preference approval, external payment replay or financial provider certification",
    ],
  };
  const environment = childEnvironment();
  const command = (name) =>
    join(
      options.postgresBin,
      `${name}${process.platform === "win32" ? ".exe" : ""}`,
    );
  const run = async (cmd, args, detachOutputOnExit = false) => {
    const result = await runProcess(cmd, args, {
      env: environment,
      timeoutMs: 40000,
      detachOutputOnExit,
    });
    if (result.exitCode !== 0) throw new Error("LOCAL_COMMAND_FAILED");
    return result.stdout.trim();
  };
  const git = (args) => run("git", ["-C", ROOT, ...args]);
  const req = createRequire(join(ROOT, "services/api/package.json"));
  const { Client } = req("pg");
  const ts = req("typescript");
  const owner = randomUUID().replaceAll("-", "");
  let directory,
    db,
    second,
    initialized = false;
  const links = [];
  const check = async (name, fn) => {
    proof.phase = name;
    await fn();
    proof.checks.push({ name, status: "PASS" });
    console.log(`migration proof: ${name}`);
  };
  const rejectsSql = (client, sql, code, values) =>
    assert.rejects(client.query(sql, values), (error) => error.code === code);
  const sql = {};
  try {
    proof.sourceHead = await git(["rev-parse", "HEAD"]);
    proof.postgres = await run(command("postgres"), ["--version"]);
    proof.node = process.version;
    assert.match(proof.postgres, /PostgreSQL\) 18\./);
    for (const [key, migration] of Object.entries(MIGRATIONS)) {
      const path = `services/api/prisma/migrations/${migration}/migration.sql`;
      sql[key] = await readFile(join(ROOT, path), "utf8");
      proof.migrations[key] = {
        path,
        fileSha256: hash(sql[key]),
        policyFindingsAtExecution: migrationPolicyFindings([
          { path, sql: sql[key] },
        ]),
      };
    }
    const baseSha = "1dcb53badf370fe3274e380974d97daae2b584f4";
    const files = await candidateMigrationFiles({
      baseSha,
      headSha: proof.sourceHead,
      git: async (args) => {
        const result = await runProcess("git", ["-C", ROOT, ...args], {
          env: environment,
        });
        if (result.exitCode !== 0) throw new Error("GIT_SOURCE_READ_FAILED");
        // The reviewed whole-file hash includes the trailing newline. Never
        // trim git-show output like a scalar rev-parse result.
        return result.stdout;
      },
    });
    try {
      verifyCandidateMigrationPolicy(files);
      proof.policyEvaluation = {
        baseSha,
        sourceHead: proof.sourceHead,
        status: "PASS",
      };
    } catch (error) {
      if (!error.summary) throw error;
      proof.policyEvaluation = {
        baseSha,
        sourceHead: proof.sourceHead,
        status: "BLOCKED",
        ...error.summary,
      };
    }
    proof.policyEvaluation.verifierSha256 = hash(
      await readFile(join(ROOT, "scripts/lib/release-candidate.mjs")),
    );
    proof.policyEvaluation.boundary =
      "Committed SQL with current working verifier; not full release preflight or promotion";
    directory = await mkdtemp(join(tmpdir(), PREFIX));
    if (process.platform === "win32") {
      const sid = (
        await run("whoami.exe", ["/user", "/fo", "csv", "/nh"])
      ).match(/S-1-[0-9-]+/)?.[0];
      assert.ok(sid);
      await run("icacls.exe", [
        directory,
        "/inheritance:r",
        "/grant:r",
        `*${sid}:(OI)(CI)F`,
      ]);
    }
    await writeFile(join(directory, "owner"), owner, {
      flag: "wx",
      mode: 0o600,
    });
    proof.cleanup = "PENDING";
    const password = randomBytes(32).toString("hex");
    const pwfile = join(directory, "password");
    await writeFile(pwfile, password, { flag: "wx", mode: 0o600 });
    await run(command("initdb"), [
      "-D",
      join(directory, "data"),
      "--username=drill",
      "--auth=scram-sha-256",
      `--pwfile=${pwfile}`,
      "--no-locale",
      "--encoding=UTF8",
    ]);
    initialized = true;
    await rm(pwfile);
    const server = createServer();
    await new Promise((ok, no) =>
      server.once("error", no).listen(0, "127.0.0.1", ok),
    );
    const port = server.address().port;
    await new Promise((ok) => server.close(ok));
    await run(
      command("pg_ctl"),
      [
        "-D",
        join(directory, "data"),
        "-l",
        join(directory, "postgres.log"),
        "-w",
        "-t",
        "30",
        "-o",
        `-h 127.0.0.1 -p ${port} -c max_logical_replication_workers=0`,
        "start",
      ],
      true,
    );
    const config = {
      host: "127.0.0.1",
      port,
      user: "drill",
      password,
      database: "postgres",
      connectionTimeoutMillis: 10000,
    };
    db = new Client(config);
    second = new Client(config);
    await db.connect();
    await second.connect();
    proof.database = { host: "127.0.0.1", port, scram: true, ownCluster: true };
    await db.query("SET statement_timeout=15000");
    await second.query("SET statement_timeout=15000");
    async function schema(name) {
      assert.match(name, /^[a-z_]+$/);
      await db.query(`CREATE SCHEMA ${name}; SET search_path=${name}`);
      await second.query(`SET search_path=${name}`);
    }
    const oldCash = `CHECK (CASE WHEN "type"='ADJUSTMENT' THEN "amountCents" BETWEEN -100000000 AND 100000000 AND "amountCents"<>0 ELSE "amountCents" BETWEEN 1 AND 100000000 END)`;
    async function cashTable(invalid = false) {
      await db.query(
        `CREATE TYPE "CashMovementType" AS ENUM ('OPENING','CLOSING','IN','OUT','WITHDRAWAL','ADJUSTMENT'); CREATE TABLE "CashMovement" (id SERIAL PRIMARY KEY, type "CashMovementType" NOT NULL, "amountCents" INTEGER NOT NULL); INSERT INTO "CashMovement" (type,"amountCents") VALUES ('OPENING',${invalid ? 100000001 : 0}); ALTER TABLE "CashMovement" ADD CONSTRAINT "CashMovement_amount_money01_check" ${oldCash} NOT VALID`,
      );
    }
    await check("cash-original-migration-boundaries", async () => {
      await schema("cash");
      await cashTable();
      await db.query(sql.cash);
      for (const type of [
        "OPENING",
        "CLOSING",
        "IN",
        "OUT",
        "WITHDRAWAL",
        "ADJUSTMENT",
      ]) {
        for (const amount of [
          -100000001, -100000000, -1, 0, 1, 100000000, 100000001,
        ]) {
          const valid =
            type === "ADJUSTMENT"
              ? amount !== 0 && Math.abs(amount) <= 100000000
              : amount >= (["OPENING", "CLOSING"].includes(type) ? 0 : 1) &&
                amount <= 100000000;
          const insert =
            'INSERT INTO "CashMovement" (type,"amountCents") VALUES ($1,$2)';
          if (valid) await db.query(insert, [type, amount]);
          else await rejectsSql(db, insert, "23514", [type, amount]);
        }
      }
      assert.equal(
        (
          await db.query(
            `SELECT convalidated FROM pg_constraint WHERE conname='CashMovement_amount_money01_check' AND connamespace='cash'::regnamespace`,
          )
        ).rows[0].convalidated,
        true,
      );
    });
    await check("cash-validation-failure-restores-prior-check", async () => {
      await schema("cash_failure");
      await cashTable(true);
      const definition = async () =>
        (
          await db.query(
            `SELECT pg_get_constraintdef(oid) AS value FROM pg_constraint WHERE conname='CashMovement_amount_money01_check' AND connamespace='cash_failure'::regnamespace`,
          )
        ).rows[0].value;
      const before = await definition();
      await rejectsSql(db, sql.cash, "23514");
      await db.query("ROLLBACK");
      assert.equal(await definition(), before);
      await rejectsSql(
        db,
        `INSERT INTO "CashMovement" (type,"amountCents") VALUES ('IN',0)`,
        "23514",
      );
    });
    await check("cash-no-concurrent-unprotected-window", async () => {
      await schema("cash_lock");
      await cashTable();
      await db.query(splitSqlStatements(sql.cash).slice(0, -1).join(";") + ";");
      await second.query("SET lock_timeout='150ms'");
      await rejectsSql(
        second,
        `INSERT INTO "CashMovement" (type,"amountCents") VALUES ('IN',0)`,
        "55P03",
      );
      await db.query("COMMIT");
      await rejectsSql(
        second,
        `INSERT INTO "CashMovement" (type,"amountCents") VALUES ('IN',0)`,
        "23514",
      );
      await second.query("SET lock_timeout='5s'");
    });
    await check(
      "historical-cash-calculator-zero-and-signed-adjustment",
      async () => {
        const revision = await git([
          "rev-parse",
          "54c9ca60788e90a0d961b4eaab44570be2f62285^",
        ]);
        const source = await git([
          "show",
          `${revision}:restaurant-os/services/api/src/cash-registers/cash-registers.service.ts`,
        ]);
        const ast = ts.createSourceFile(
          "historical.ts",
          source,
          ts.ScriptTarget.Latest,
          true,
        );
        const cls = ast.statements.find(
          (s) =>
            ts.isClassDeclaration(s) && s.name?.text === "CashRegistersService",
        );
        const member = cls?.members.find(
          (m) => m.name?.getText(ast) === "calculateFinancialSnapshot",
        );
        assert.ok(member);
        const method = member.getText(ast);
        const compiled = ts.transpileModule(
          `class Historical { ${method} }; result = new Historical();`,
          { compilerOptions: { target: ts.ScriptTarget.ES2022 } },
        ).outputText;
        const sandbox = {
          result: null,
          paymentMethods: ["CASH", "CREDIT_CARD"],
          CashMovementType: Object.fromEntries(
            ["OPENING", "CLOSING", "IN", "OUT", "WITHDRAWAL", "ADJUSTMENT"].map(
              (x) => [x, x],
            ),
          ),
        };
        runInNewContext(compiled, sandbox, { timeout: 1000 });
        const movements = [
          { type: "OPENING", amountCents: 0 },
          { type: "CLOSING", amountCents: 0 },
          { type: "ADJUSTMENT", amountCents: -17 },
          { type: "IN", amountCents: 20 },
        ];
        const result = await sandbox.result.calculateFinancialSnapshot(
          {
            externalPaymentRecord: { findMany: async () => [] },
            cashMovement: { findMany: async () => movements },
          },
          { id: "fixture", openingAmountCents: 0 },
        );
        assert.equal(result.cash.expectedCashCents, 3);
        proof.compatibility.cash = {
          revision,
          sourceSha256: hash(source),
          methodSha256: hash(method),
          expectedCashCents: 3,
          mode: "original-method-executed-with-synthetic-record-adapter",
        };
      },
    );
    const classes = [
      "AI_RAW",
      "AI_DERIVED",
      "AI_DECISION",
      "AUDIT",
      "DOMAIN_EVENT",
      "OPERATIONAL_SNAPSHOT",
      "TECHNICAL_TRANSIENT",
      "INTEGRATION_HISTORY",
      "COMMERCIAL_LEDGER",
      "PERSONAL_INTAKE",
      "PERSONAL_REGISTRY",
      "PERSONAL_PROSPECT",
    ];
    async function retentionTables(invalid = false) {
      for (const table of ["DataRetentionRun", "DataRetentionHold"]) {
        const invalidRow =
          invalid === true ||
          (invalid === "hold" && table === "DataRetentionHold");
        await db.query(
          `CREATE TABLE "${table}" (id SERIAL PRIMARY KEY,"dataClass" TEXT); INSERT INTO "${table}" ("dataClass") VALUES (${invalidRow ? "'INVALID'" : "'AUDIT'"}); ALTER TABLE "${table}" ADD CONSTRAINT "${table}_dataClass_check" CHECK ("dataClass" IS NULL OR "dataClass" IN ('AI_RAW','AI_DERIVED','AI_DECISION','AUDIT','DOMAIN_EVENT','OPERATIONAL_SNAPSHOT','TECHNICAL_TRANSIENT')) ${invalidRow ? "NOT VALID" : ""}`,
        );
      }
    }
    await check("retention-all-domains-and-rejected-unknown", async () => {
      await schema("retention");
      await retentionTables();
      await db.query(sql.retention);
      for (const table of ["DataRetentionRun", "DataRetentionHold"]) {
        for (const value of [...classes, null])
          await db.query(`INSERT INTO "${table}" ("dataClass") VALUES ($1)`, [
            value,
          ]);
        for (const value of [
          "UNKNOWN",
          "personal_intake",
          "",
          "AUDIT' OR true --",
        ])
          await rejectsSql(
            db,
            `INSERT INTO "${table}" ("dataClass") VALUES ($1)`,
            "23514",
            [value],
          );
      }
      assert.equal(
        (
          await db.query(
            `SELECT count(*)::int AS value FROM pg_constraint WHERE connamespace='retention'::regnamespace AND contype='c' AND convalidated`,
          )
        ).rows[0].value,
        2,
      );
    });
    await check(
      "retention-validation-rollback-and-lock-protection",
      async () => {
        await schema("retention_failure");
        await retentionTables(true);
        const definitions = async () =>
          (
            await db.query(
              `SELECT conname,pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE connamespace='retention_failure'::regnamespace AND contype='c' ORDER BY conname`,
            )
          ).rows;
        const before = await definitions();
        await rejectsSql(db, sql.retention, "23514");
        await db.query("ROLLBACK");
        assert.deepEqual(await definitions(), before);
        await schema("retention_hold_failure");
        await retentionTables("hold");
        const holdDefinitions = async () =>
          (
            await db.query(
              `SELECT conname,pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE connamespace='retention_hold_failure'::regnamespace AND contype='c' ORDER BY conname`,
            )
          ).rows;
        const beforeHold = await holdDefinitions();
        await rejectsSql(db, sql.retention, "23514");
        await db.query("ROLLBACK");
        assert.deepEqual(await holdDefinitions(), beforeHold);
        await schema("retention_lock");
        await retentionTables();
        await db.query(
          splitSqlStatements(sql.retention).slice(0, -1).join(";") + ";",
        );
        await second.query("SET lock_timeout='150ms'");
        for (const table of ["DataRetentionRun", "DataRetentionHold"])
          await rejectsSql(
            second,
            `INSERT INTO "${table}" ("dataClass") VALUES ('UNKNOWN')`,
            "55P03",
          );
        await db.query("COMMIT");
        for (const table of ["DataRetentionRun", "DataRetentionHold"])
          await rejectsSql(
            second,
            `INSERT INTO "${table}" ("dataClass") VALUES ('UNKNOWN')`,
            "23514",
          );
        await second.query("SET lock_timeout='5s'");
      },
    );
    await check(
      "historical-retention-policy-already-recognizes-all-classes",
      async () => {
        const revision = await git([
          "rev-parse",
          "54c94aff755fa232dfb1c84ac6ab6eb05da1569d^",
        ]);
        const policyPath =
          "restaurant-os/services/api/src/data-retention/retention-policy.ts";
        const source = await git(["show", `${revision}:${policyPath}`]);
        const dependency = await git([
          "show",
          `${revision}:restaurant-os/services/api/src/domain-events/money-command-scopes.ts`,
        ]);
        const depExports = {};
        const compile = (value) =>
          ts.transpileModule(value, {
            compilerOptions: {
              target: ts.ScriptTarget.ES2022,
              module: ts.ModuleKind.CommonJS,
            },
          }).outputText;
        runInNewContext(
          compile(dependency),
          { exports: depExports },
          { timeout: 1000 },
        );
        const exports = {};
        runInNewContext(
          compile(source),
          {
            exports,
            require: (name) => {
              assert.equal(name, "../domain-events/money-command-scopes");
              return depExports;
            },
          },
          { timeout: 1000 },
        );
        for (const value of classes) {
          assert.equal(exports.isRetentionDataClass(value), true);
          assert.ok(exports.resourcesForClass(value).length > 0);
        }
        assert.equal(exports.isRetentionDataClass("UNKNOWN"), false);
        proof.compatibility.retention = {
          revision,
          sourceSha256: hash(source),
          dependencySha256: hash(dependency),
          classesRecognized: classes.length,
          policyVersion: exports.RETENTION_POLICY_VERSION,
          mode: "original-policy-module-executed",
        };
      },
    );
    await check(
      "ledger-append-only-update-delete-truncate-and-uniqueness",
      async () => {
        await schema("ledger");
        await db.query(sql.ledger);
        const insert = `INSERT INTO "ChannelFinanceLedgerEntry" (id,"tenantId","branchId","connectionId","channelOrderLinkId","externalId",revision,source,"windowBegin","windowEnd","netCents") VALUES ($1,'t','b','c','link','external',$2,'financial-v3','2026-09-20','2026-09-21',$3)`;
        await db.query(insert, ["entry-1", 1, 100]);
        for (const statement of [
          `UPDATE "ChannelFinanceLedgerEntry" SET "netCents"=0`,
          `DELETE FROM "ChannelFinanceLedgerEntry"`,
          `TRUNCATE "ChannelFinanceLedgerEntry"`,
        ])
          await rejectsSql(db, statement, "55000");
        await rejectsSql(db, insert, "23505", ["duplicate", 1, 200]);
        await rejectsSql(db, insert, "23514", ["zero-revision", 0, 100]);
        await db.query(
          'CREATE TABLE "LinkFixture" (id TEXT PRIMARY KEY,net INTEGER); INSERT INTO "LinkFixture" VALUES (\'link\',100)',
        );
        await db.query("BEGIN");
        await db.query(`UPDATE "LinkFixture" SET net=200`);
        await rejectsSql(db, insert, "23505", ["atomic-duplicate", 1, 200]);
        await db.query("ROLLBACK");
        assert.equal(
          (await db.query('SELECT net FROM "LinkFixture"')).rows[0].net,
          100,
        );
        await db.query("BEGIN");
        await db.query(insert, ["entry-2", 2, 200]);
        const competing = second.query(insert, ["entry-2-competing", 2, 300]);
        const rejected = assert.rejects(
          competing,
          (error) => error.code === "23505",
        );
        // Confirm the second connection actually waits on our uncommitted insert.
        // This distinguishes a concurrency proof from two sequential duplicates.
        const deadline = Date.now() + 3000;
        let waiting = false;
        while (Date.now() < deadline && !waiting) {
          waiting = (
            await db.query(
              `SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND wait_event_type='Lock') AS waiting`,
              [second.processID],
            )
          ).rows[0].waiting;
          if (!waiting) await new Promise((ok) => setTimeout(ok, 10));
        }
        assert.equal(waiting, true);
        await db.query("COMMIT");
        await rejected;
        assert.equal(
          (
            await db.query(
              'SELECT count(*)::int AS n FROM "ChannelFinanceLedgerEntry"',
            )
          ).rows[0].n,
          2,
        );
      },
    );
    await check(
      "historical-ledger-is-additive-with-no-previous-table-consumer",
      async () => {
        const revision = await git([
          "rev-parse",
          "12ae1f91837ecff737c2cabdfeee04ef404a2d60^",
        ]);
        const result = await runProcess(
          "git",
          [
            "-C",
            ROOT,
            "grep",
            "-l",
            "ChannelFinanceLedgerEntry",
            revision,
            "--",
            "services/api/src",
            "services/api/prisma/schema.prisma",
          ],
          { env: environment },
        );
        assert.equal(result.exitCode, 1);
        assert.equal(result.stdout.trim(), "");
        proof.compatibility.ledger = {
          revision,
          previousSourceReferences: 0,
          mode: "historical-git-grep-not-full-worker-execution",
        };
      },
    );
    await check(
      "ticket-release-preserves-history-and-old-writer-default",
      async () => {
        await schema("ticket");
        await db.query(
          `CREATE TABLE "PublicOrderTicket" (id TEXT PRIMARY KEY,"createdAt" TIMESTAMP(3) NOT NULL); CREATE TABLE "BranchSettings" (id TEXT PRIMARY KEY); INSERT INTO "PublicOrderTicket" VALUES ('old','2026-01-01T10:00:00Z')`,
        );
        await db.query(sql.release);
        const row = (
          await db.query(
            'SELECT "createdAt"="releasedToStoreAt" AS same FROM "PublicOrderTicket"',
          )
        ).rows[0];
        assert.equal(row.same, true);
        await db.query(
          `INSERT INTO "PublicOrderTicket" (id,"createdAt") VALUES ('old-writer',CURRENT_TIMESTAMP); INSERT INTO "PublicOrderTicket" (id,"createdAt","releasedToStoreAt") VALUES ('explicit-hold',CURRENT_TIMESTAMP,NULL)`,
        );
        assert.deepEqual(
          (
            await db.query(
              'SELECT id,"releasedToStoreAt" IS NULL AS held FROM "PublicOrderTicket" ORDER BY id',
            )
          ).rows,
          [
            { id: "explicit-hold", held: true },
            { id: "old", held: false },
            { id: "old-writer", held: false },
          ],
        );
        // Replay the backfill before new-code held rows exist is safe. Replaying it
        // afterwards releases explicit holds: expose that boundary, never waive it.
        const backfill = splitSqlStatements(sql.release).find((x) =>
          /UPDATE "PublicOrderTicket"/.test(x),
        );
        await db.query(backfill);
        assert.equal(
          (
            await db.query(
              `SELECT "releasedToStoreAt" IS NOT NULL AS released FROM "PublicOrderTicket" WHERE id='explicit-hold'`,
            )
          ).rows[0].released,
          true,
        );
        proof.compatibility.ticket = {
          arbitraryBackfillReplaySafe: false,
          reason:
            "Replaying UPDATE after new writers created explicit holds releases those tickets",
        };
      },
    );
    await check(
      "pix-backfill-tenant-branch-account-matrix-and-replay",
      async () => {
        await schema("pix");
        await db.query(
          `CREATE TABLE "BranchSettings" (id TEXT PRIMARY KEY,"tenantId" TEXT,"branchId" TEXT,"publicOrderOnlinePixMode" TEXT); CREATE TABLE "PaymentProviderAccount" ("tenantId" TEXT,"branchId" TEXT,provider TEXT,status TEXT,"credentialRef" TEXT,"externalAccountRef" TEXT)`,
        );
        const fixtures = [
          [
            "valid",
            "OFFERED",
            "t",
            "valid",
            "mercadopago",
            "ACTIVE",
            "ref",
            "account",
            "OFFERED",
          ],
          [
            "no-account",
            "OFFERED",
            null,
            null,
            null,
            null,
            null,
            null,
            "DISABLED",
          ],
          [
            "tenant-mismatch",
            "OFFERED",
            "other",
            "tenant-mismatch",
            "mercadopago",
            "ACTIVE",
            "ref",
            "account",
            "DISABLED",
          ],
          [
            "branch-mismatch",
            "OFFERED",
            "t",
            "other",
            "mercadopago",
            "ACTIVE",
            "ref",
            "account",
            "DISABLED",
          ],
          [
            "inactive",
            "OFFERED",
            "t",
            "inactive",
            "mercadopago",
            "REVOKED",
            "ref",
            "account",
            "DISABLED",
          ],
          [
            "missing-ref",
            "OFFERED",
            "t",
            "missing-ref",
            "mercadopago",
            "ACTIVE",
            null,
            "account",
            "DISABLED",
          ],
          [
            "required",
            "REQUIRED",
            null,
            null,
            null,
            null,
            null,
            null,
            "REQUIRED",
          ],
          [
            "disabled",
            "DISABLED",
            null,
            null,
            null,
            null,
            null,
            null,
            "DISABLED",
          ],
        ];
        for (const [
          id,
          mode,
          tenant,
          branch,
          provider,
          status,
          credential,
          external,
        ] of fixtures) {
          await db.query(
            "INSERT INTO \"BranchSettings\" VALUES ($1,'t',$1,$2)",
            [id, mode],
          );
          if (tenant)
            await db.query(
              'INSERT INTO "PaymentProviderAccount" VALUES ($1,$2,$3,$4,$5,$6)',
              [tenant, branch, provider, status, credential, external],
            );
        }
        await db.query(sql.pix);
        await db.query(sql.pix);
        for (const fixture of fixtures)
          assert.equal(
            (
              await db.query(
                'SELECT "publicOrderOnlinePixMode" AS mode FROM "BranchSettings" WHERE id=$1',
                [fixture[0]],
              )
            ).rows[0].mode,
            fixture[8],
          );
      },
    );
    await check(
      "permission-backfill-role-matrix-idempotent-and-existing-id",
      async () => {
        await schema("rbac");
        await db.query(
          `CREATE TABLE "Permission" (id TEXT PRIMARY KEY,key TEXT UNIQUE,name TEXT,module TEXT,"createdAt" TIMESTAMP,"updatedAt" TIMESTAMP); CREATE TABLE "Role" (id TEXT PRIMARY KEY,key TEXT); CREATE TABLE "RolePermission" (id TEXT PRIMARY KEY,"roleId" TEXT REFERENCES "Role","permissionId" TEXT REFERENCES "Permission","createdAt" TIMESTAMP, UNIQUE("roleId","permissionId")); INSERT INTO "Permission" VALUES ('existing-id','delivery.code.waive','old','delivery',now(),now())`,
        );
        for (const key of [
          "owner",
          "admin",
          "manager",
          "waiter",
          "courier",
          "custom-cancel",
          "Owner",
        ])
          await db.query('INSERT INTO "Role" VALUES ($1,$1)', [key]);
        await db.query(sql.rbac);
        await db.query(sql.rbac);
        assert.deepEqual(
          (
            await db.query(
              'SELECT "roleId","permissionId" FROM "RolePermission" ORDER BY "roleId"',
            )
          ).rows,
          [
            { roleId: "admin", permissionId: "existing-id" },
            { roleId: "manager", permissionId: "existing-id" },
            { roleId: "owner", permissionId: "existing-id" },
          ],
        );
      },
    );
    await check(
      "payment-default-backfills-expose-preference-overwrite",
      async () => {
        await schema("payment_defaults");
        await db.query(
          `CREATE TABLE "BranchSettings" (id TEXT PRIMARY KEY,"publicOrderOnlinePixMode" TEXT DEFAULT 'DISABLED',"publicOrderAcceptsOnlineCard" BOOLEAN DEFAULT false,"publicOrderPaymentFirst" BOOLEAN DEFAULT false,"publicOrderMaxTotalCents" INTEGER DEFAULT 50000); INSERT INTO "BranchSettings" VALUES ('factory','DISABLED',false,false,50000),('explicit-same','DISABLED',false,false,50000),('custom','REQUIRED',true,true,20000)`,
        );
        for (const key of ["paymentDefaults", "paymentFirst", "orderLimit"])
          await db.query(sql[key]);
        const rows = (
          await db.query('SELECT * FROM "BranchSettings" ORDER BY id')
        ).rows;
        assert.equal(rows[0].publicOrderOnlinePixMode, "REQUIRED");
        assert.equal(rows[0].publicOrderMaxTotalCents, 20000);
        for (const row of rows.slice(1)) {
          assert.equal(row.publicOrderOnlinePixMode, "OFFERED");
          assert.equal(row.publicOrderAcceptsOnlineCard, true);
          assert.equal(row.publicOrderPaymentFirst, true);
          assert.equal(row.publicOrderMaxTotalCents, 10000000);
        }
        for (const key of ["paymentDefaults", "paymentFirst", "orderLimit"])
          await db.query(sql[key]);
        assert.deepEqual(
          (await db.query('SELECT * FROM "BranchSettings" ORDER BY id')).rows,
          rows,
        );
        proof.compatibility.paymentDefaults = {
          sqlReplayIdempotent: true,
          preferencePreserving: false,
          factoryAndExplicitSameValuesIndistinguishable: true,
          customLimitPreserved: true,
          exactReversalWithoutPriorState: false,
        };
      },
    );
    await check(
      "pos-core-backfill-preserves-explicit-disabled-entitlement",
      async () => {
        await schema("pos_core");
        await db.query(
          `CREATE TABLE "PlanVersion" (id TEXT PRIMARY KEY); CREATE TABLE "PlanEntitlement" (id TEXT PRIMARY KEY,"planVersionId" TEXT REFERENCES "PlanVersion",capability TEXT,enabled BOOLEAN,"limit" INTEGER,config JSONB,UNIQUE("planVersionId",capability)); INSERT INTO "PlanVersion" VALUES ('missing'),('disabled'),('custom'); INSERT INTO "PlanEntitlement" VALUES ('disabled','disabled','pos.core',false,17,'{"preserved":true}'),('custom','custom','pos.core',true,18,'{"preserved":true}')`,
        );
        await db.query(sql.posCore);
        await db.query(sql.posCore);
        const rows = (
          await db.query(
            'SELECT "planVersionId",enabled,"limit",config FROM "PlanEntitlement" ORDER BY "planVersionId"',
          )
        ).rows;
        assert.deepEqual(rows, [
          {
            planVersionId: "custom",
            enabled: true,
            limit: 18,
            config: { preserved: true },
          },
          {
            planVersionId: "disabled",
            enabled: false,
            limit: 17,
            config: { preserved: true },
          },
          {
            planVersionId: "missing",
            enabled: true,
            limit: null,
            config: null,
          },
        ]);
      },
    );
    await check(
      "ifood-grant-late-ddl-failure-restores-entire-prior-schema",
      async () => {
        await schema("ifood_grant_rollback");
        await db.query(
          `CREATE TABLE "IntegrationConnection" (id TEXT PRIMARY KEY,"tenantId" TEXT NOT NULL,"branchId" TEXT NOT NULL,"executionRevision" INTEGER NOT NULL DEFAULT 1,UNIQUE("tenantId","branchId",id)); CREATE TABLE "ProviderCommandJournal" (id TEXT PRIMARY KEY,"tenantId" TEXT NOT NULL,"branchId" TEXT NOT NULL,"connectionId" TEXT NOT NULL); INSERT INTO "IntegrationConnection" VALUES ('connection','tenant','branch',1); INSERT INTO "ProviderCommandJournal" VALUES ('old-row','tenant','branch','connection'); CREATE FUNCTION legacy_noop() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END; $$; CREATE TRIGGER "ProviderCommandJournal_bind_revision" BEFORE INSERT ON "ProviderCommandJournal" FOR EACH ROW EXECUTE FUNCTION legacy_noop()`,
        );
        // Execute separate requests: a single multi-statement simple query has
        // an implicit transaction even without BEGIN, which would mask a
        // missing transaction envelope in the actual migration file.
        let failure;
        for (const statement of splitSqlStatements(sql.ifoodGrant)) {
          try {
            await db.query(statement);
          } catch (error) {
            failure = error;
            break;
          }
        }
        assert.equal(
          failure?.code,
          "42710",
          "late duplicate trigger must fail",
        );
        await db.query("ROLLBACK");
        assert.equal(
          (
            await db.query(
              `SELECT to_regclass('"IntegrationProductionGrant"') AS found`,
            )
          ).rows[0].found,
          null,
          "new grant table must not survive the failed migration",
        );
        assert.equal(
          (
            await db.query(
              `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='ProviderCommandJournal' AND column_name='executionRevision'`,
            )
          ).rows[0].n,
          0,
          "new journal column must not survive the failed migration",
        );
        assert.equal(
          (
            await db.query(
              `SELECT to_regprocedure('bind_provider_command_execution_revision()') AS found`,
            )
          ).rows[0].found,
          null,
          "new trigger function must not survive the failed migration",
        );
        await db.query(
          `INSERT INTO "ProviderCommandJournal" VALUES ('old-writer','tenant','branch','connection')`,
        );
        assert.equal(
          (
            await db.query(
              `SELECT count(*)::int AS n FROM "ProviderCommandJournal"`,
            )
          ).rows[0].n,
          2,
        );
        assert.equal(
          (
            await db.query(
              `SELECT count(*)::int AS n FROM pg_trigger WHERE tgrelid='"ProviderCommandJournal"'::regclass AND tgname='ProviderCommandJournal_bind_revision' AND NOT tgisinternal`,
            )
          ).rows[0].n,
          1,
        );
      },
    );
    await check(
      "ifood-grant-source-revision-trigger-preserves-legacy-and-fences-races",
      async () => {
        await schema("ifood_grant");
        await db.query(
          `CREATE TABLE "IntegrationConnection" (id TEXT PRIMARY KEY,"tenantId" TEXT NOT NULL,"branchId" TEXT NOT NULL,"executionRevision" INTEGER NOT NULL DEFAULT 1,UNIQUE("tenantId","branchId",id)); CREATE TABLE "ProviderCommandJournal" (id TEXT PRIMARY KEY,"tenantId" TEXT NOT NULL,"branchId" TEXT NOT NULL,"connectionId" TEXT NOT NULL,FOREIGN KEY ("tenantId","branchId","connectionId") REFERENCES "IntegrationConnection"("tenantId","branchId",id)); INSERT INTO "IntegrationConnection" VALUES ('connection','tenant','branch',1),('other','other-tenant','other-branch',1); INSERT INTO "ProviderCommandJournal" VALUES ('old-row','tenant','branch','connection')`,
        );
        await db.query(sql.ifoodGrant);
        await db.query(
          `INSERT INTO "ProviderCommandJournal" (id,"tenantId","branchId","connectionId") VALUES ('old-writer','tenant','branch','connection')`,
        );
        assert.equal(
          (
            await db.query(
              `SELECT count(*)::int AS n FROM "ProviderCommandJournal" WHERE "executionRevision" IS NULL`,
            )
          ).rows[0].n,
          2,
        );
        const insert = `INSERT INTO "ProviderCommandJournal" (id,"tenantId","branchId","connectionId","executionRevision") VALUES ($1,$2,$3,$4,$5)`;
        await db.query(insert, [
          "matching",
          "tenant",
          "branch",
          "connection",
          1,
        ]);
        await rejectsSql(db, insert, "P0001", [
          "mismatched",
          "tenant",
          "branch",
          "connection",
          2,
        ]);
        await rejectsSql(db, insert, "P0001", [
          "foreign",
          "other-tenant",
          "other-branch",
          "connection",
          1,
        ]);
        await db.query("BEGIN");
        await db.query(insert, ["held", "tenant", "branch", "connection", 1]);
        await second.query("SET lock_timeout='150ms'");
        await rejectsSql(
          second,
          `UPDATE "IntegrationConnection" SET "executionRevision"=2 WHERE id='connection'`,
          "55P03",
        );
        await db.query("ROLLBACK");
        await second.query(
          `UPDATE "IntegrationConnection" SET "executionRevision"=2 WHERE id='connection'`,
        );
        await second.query("SET lock_timeout='5s'");
        await rejectsSql(db, insert, "P0001", [
          "stale",
          "tenant",
          "branch",
          "connection",
          1,
        ]);
        await db.query(insert, [
          "new-source",
          "tenant",
          "branch",
          "connection",
          2,
        ]);
        assert.equal(
          (
            await db.query(
              `SELECT count(*)::int AS n FROM "ProviderCommandJournal" WHERE id IN ('held','foreign','stale','mismatched')`,
            )
          ).rows[0].n,
          0,
        );
        const grant = `INSERT INTO "IntegrationProductionGrant" (id,"tenantId","branchId","connectionId",provider,"clientId","merchantId","adapterVersion","executionRevision","credentialFingerprint","applicationApprovalEvidence","merchantAuthorizationEvidence",reason,"grantedBy","expiresAt") VALUES ($1,$2,$3,$4,'ifood','app','merchant',1,2,'sha256:fixture','fixture app proof','fixture merchant proof','synthetic proof','operator',now()+interval '1 day')`;
        await db.query(grant, ["grant-1", "tenant", "branch", "connection"]);
        await rejectsSql(db, grant, "23505", [
          "grant-duplicate",
          "tenant",
          "branch",
          "connection",
        ]);
        await rejectsSql(db, grant, "23503", [
          "grant-foreign",
          "tenant",
          "branch",
          "other",
        ]);
        await db.query("BEGIN");
        await db.query(
          `UPDATE "IntegrationProductionGrant" SET "revokedAt"=now() WHERE id='grant-1'`,
        );
        await db.query(grant, [
          "grant-rollback",
          "tenant",
          "branch",
          "connection",
        ]);
        await rejectsSql(db, insert, "P0001", [
          "wrong-in-transaction",
          "tenant",
          "branch",
          "connection",
          1,
        ]);
        await db.query("ROLLBACK");
        assert.equal(
          (
            await db.query(
              `SELECT count(*)::int AS n FROM "IntegrationProductionGrant" WHERE "revokedAt" IS NULL`,
            )
          ).rows[0].n,
          1,
        );
        assert.equal(
          (
            await db.query(
              `SELECT count(*)::int AS n FROM "IntegrationProductionGrant" WHERE id='grant-rollback'`,
            )
          ).rows[0].n,
          0,
        );
        proof.compatibility.ifoodGrant = {
          lateDdlFailureRevertsWholeMigration: true,
          ddlExecutedAsSeparateStatements: true,
          legacyRowsRemainUnproven: true,
          legacyWriterOmittingRevisionSucceeds: true,
          revisionMismatchRejected: true,
          foreignScopeRejected: true,
          sourceChangeWaitsForInsert: true,
          failedTransactionRevertsGrantAndCommand: true,
          scope:
            "Trigger and constraints only; not outbound approval or provider execution",
        };
      },
    );
    await check("terminal-additive-schema-historical-enum-client", async () => {
      const introduction = "a518e8ecf2719fcb2521e667a33a6abcaae4621e";
      const revision = await git(["rev-parse", `${introduction}^`]);
      const source = await git([
        "show",
        `${revision}:restaurant-os/services/api/prisma/schema.prisma`,
      ]);
      const enums = {};
      for (const name of ["PaymentChargeRail", "PaymentMethod"]) {
        const match = source.match(
          new RegExp(`^enum ${name} \\{([\\s\\S]*?)^\\}`, "m"),
        );
        assert.ok(match);
        enums[name] = match[0];
      }
      assert.ok(!enums.PaymentChargeRail.includes("TERMINAL"));
      assert.ok(!enums.PaymentMethod.includes("CARD_TERMINAL"));
      await schema("terminal");
      for (const [name, definition] of Object.entries(enums)) {
        const values = definition
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => /^[A-Z][A-Z0-9_]*$/.test(line));
        await db.query(
          `CREATE TYPE "${name}" AS ENUM (${values.map((value) => `'${value}'`).join(",")})`,
        );
      }
      await db.query(
        `CREATE TABLE "PaymentCharge" (id TEXT PRIMARY KEY,rail "PaymentChargeRail" NOT NULL); CREATE TABLE "ExternalPaymentRecord" (id TEXT PRIMARY KEY,method "PaymentMethod" NOT NULL); CREATE TABLE "Tenant" (id TEXT PRIMARY KEY); CREATE TABLE "Branch" (id TEXT,"tenantId" TEXT,UNIQUE("tenantId",id)); INSERT INTO "PaymentCharge" VALUES ('legacy','PIX'); INSERT INTO "ExternalPaymentRecord" VALUES ('legacy','CASH')`,
      );
      const minimal = `generator client {\n provider = "prisma-client-js"\n output = "./terminal-client"\n}\ndatasource db {\n provider = "postgresql"\n}\n${Object.values(enums).join("\n")}\nmodel PaymentCharge {\n id String @id\n rail PaymentChargeRail\n}\nmodel ExternalPaymentRecord {\n id String @id\n method PaymentMethod\n}\n`;
      const schemaPath = join(directory, "terminal-historical.prisma");
      const configPath = join(directory, "terminal-prisma.config.mjs");
      await writeFile(schemaPath, minimal, { flag: "wx", mode: 0o600 });
      await writeFile(
        configPath,
        `export default {schema:${JSON.stringify(schemaPath)}};\n`,
        { flag: "wx", mode: 0o600 },
      );
      const dependencyLink = join(directory, "node_modules");
      await symlink(
        await realpath(
          dirname(dirname(dirname(req.resolve("@prisma/client/package.json")))),
        ),
        dependencyLink,
        process.platform === "win32" ? "junction" : "dir",
      );
      links.push(dependencyLink);
      const generated = await runProcess(
        process.execPath,
        [
          req.resolve("prisma/build/index.js"),
          "generate",
          "--config",
          configPath,
        ],
        {
          env: {
            ...environment,
            PRISMA_GENERATE_SKIP_AUTOINSTALL: "true",
            CHECKPOINT_DISABLE: "1",
          },
          timeoutMs: 40000,
        },
      );
      if (generated.exitCode !== 0)
        throw new Error("HISTORICAL_CLIENT_GENERATION_FAILED");
      const { PrismaClient } = req(join(directory, "terminal-client/index.js"));
      const { PrismaPg } = req("@prisma/adapter-pg");
      const client = new PrismaClient({
        adapter: new PrismaPg(config, { schema: "terminal" }),
      });
      try {
        const before = {
          charges: await client.paymentCharge.findMany(),
          payments: await client.externalPaymentRecord.findMany(),
        };
        await db.query(sql.terminal);
        assert.deepEqual(await client.paymentCharge.findMany(), before.charges);
        assert.deepEqual(
          await client.externalPaymentRecord.findMany(),
          before.payments,
        );
        await client.paymentCharge.create({
          data: { id: "old-writer", rail: "CARD" },
        });
        await client.externalPaymentRecord.create({
          data: { id: "old-writer", method: "CREDIT_MACHINE" },
        });
        assert.equal(
          (
            await db.query(
              `SELECT count(*)::int AS n FROM "PaymentCharge" WHERE rail='TERMINAL'`,
            )
          ).rows[0].n,
          0,
        );
        assert.equal(
          (
            await db.query(
              `SELECT count(*)::int AS n FROM "ExternalPaymentRecord" WHERE method IN ('CARD_TERMINAL_CREDIT','CARD_TERMINAL_DEBIT')`,
            )
          ).rows[0].n,
          0,
        );
        // Intentionally expose the old client's behavior on a value its schema
        // does not know. This is a negative control, never a compatibility claim.
        await db.query(
          `INSERT INTO "PaymentCharge" VALUES ('forced-new','TERMINAL')`,
        );
        let unknownValueBehavior;
        try {
          const forced = await client.paymentCharge.findUnique({
            where: { id: "forced-new" },
          });
          assert.equal(forced.rail, "TERMINAL");
          unknownValueBehavior = "READS_UNKNOWN_STRING";
        } catch (error) {
          if (error.code === "ERR_ASSERTION") throw error;
          assert.match(
            String(error.message),
            /TERMINAL[\s\S]*enum|enum[\s\S]*TERMINAL/,
          );
          unknownValueBehavior = "REJECTS_UNKNOWN_ENUM";
        }
        proof.compatibility.terminal = {
          revision,
          enumSourceSha256: hash(Object.values(enums).join("\n")),
          generatedProjectionSha256: hash(minimal),
          prismaVersion: req("@prisma/client/package.json").version,
          oldRowsPreserved: true,
          oldWriterSucceeds: true,
          unknownValueBehavior,
          mode: "Historical enum declarations in minimal model projections, generated with installed Prisma; not full historical application",
        };
      } finally {
        await client.$disconnect();
      }
      for (const [label, source] of [
        [
          "introduction",
          await git([
            "show",
            `${introduction}:restaurant-os/services/api/src/config/release-capabilities.ts`,
          ]),
        ],
        [
          "current",
          await readFile(
            join(ROOT, "services/api/src/config/release-capabilities.ts"),
            "utf8",
          ),
        ],
      ]) {
        const exports = {};
        const compiled = ts.transpileModule(source, {
          compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.CommonJS,
          },
        }).outputText;
        runInNewContext(compiled, { exports }, { timeout: 1000 });
        for (const flag of ["false", "true"])
          assert.equal(
            exports.resolveReleaseCapabilities({
              NODE_ENV: "production",
              TERMINAL_PAYMENTS: flag,
            }).TERMINAL_PAYMENTS,
            false,
          );
        proof.compatibility.terminal[`${label}GateSourceSha256`] = hash(source);
      }
    });
    proof.status = "LOCAL_MIGRATION_BEHAVIOR_VERIFIED";
  } catch (error) {
    proof.error = {
      code: /^[A-Z0-9_]{3,100}$/.test(error.code ?? "")
        ? error.code
        : "MIGRATION_PROOF_FAILED",
      messageSha256: hash(String(error.message)),
    };
    console.error(
      `migration proof failed: ${proof.phase} (${proof.error.code})`,
    );
    process.exitCode = 1;
  } finally {
    await db?.end().catch(() => {});
    await second?.end().catch(() => {});
    if (directory) {
      try {
        assertOwnedDirectory(
          await realpath(directory),
          await readFile(join(directory, "owner"), "utf8"),
          owner,
        );
        if (initialized) {
          const state = await runProcess(
            command("pg_ctl"),
            ["-D", join(directory, "data"), "status"],
            { env: environment },
          );
          if (state.exitCode === 0)
            await run(command("pg_ctl"), [
              "-D",
              join(directory, "data"),
              "-m",
              "fast",
              "-w",
              "-t",
              "30",
              "stop",
            ]);
          else if (![3, 4].includes(state.exitCode))
            throw new Error("STOP_UNCONFIRMED");
        }
        for (const link of links) await unlink(link);
        await rm(directory, { recursive: true, force: true });
        proof.cleanup = "STOPPED_AND_REMOVED";
      } catch {
        proof.cleanup = "FAILED";
        proof.status = "FAILED";
        process.exitCode = 1;
      }
    }
    proof.finishedAt = new Date().toISOString();
    proof.runnerSha256 = hash(await readFile(fileURLToPath(import.meta.url)));
    await reportFile.writeFile(JSON.stringify(proof, null, 2) + "\n");
    await reportFile.close();
    console.log(
      JSON.stringify({
        status: proof.status,
        checks: proof.checks.length,
        cleanup: proof.cleanup,
        report: options.report,
      }),
    );
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main();
