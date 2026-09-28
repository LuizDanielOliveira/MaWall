#!/usr/bin/env node
/** Executes original migration SQL against synthetic pre-migration fixtures only. */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  open,
  readdir,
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
import {
  classifyStatement,
  splitSqlStatements,
} from "./lib/migration-rollback.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PREFIX = "mawall-migration-review-";
const hash = (value) => createHash("sha256").update(value).digest("hex");
// Entregas V3 (27/09/2026): everything before the first new migration is the
// N-1 schema; the merge base with main is the window of exactly the new nine
// (the portal revision is split: column/table first, triggers after; the 3.6
// change channel adds the NOTIFY migration; 5.2 the run plan columns, 4.1 the
// door declaration table, both with no finding; 4.4 the delivery incident
// tables and their portal triggers; and 5.5 the two plan-revision portal
// triggers, last — the two 20260928140000 files sort by name).
const ENTREGAS_V3_FIRST = "20260927180000";
const ENTREGAS_V3_BASE = "b88e662d8533f7a503d4a66a8c8f45eddef02f7a";
const N1_DATABASE = "mawall_review_n1";
// Entregas V3 8.3 (28/09/2026): the Sinapse Chegada branch config table and,
// alone in its own file, the new tenant feature-flag enum value; 8.4 adds the
// courier capacity columns and 8.5 the quality tables. Their window starts at
// the branch base (the V3 migrations are N-1 for them) and is told apart BY
// NAME (`_sinapse_chegada_`), not by timestamp: the base's 4.1
// `20260928120000_declaracao_da_porta` shares the first Sinapse timestamp.
const SINAPSE_BASE = "4700860c66680fb5417f503a4328328696188eee";
const isSinapseMigration = (name) => /_sinapse_chegada_/u.test(name);
// Joined with increments 4.4 and 5 (28/09/2026): the 4.1
// `20260928120000_declaracao_da_porta` is IN the V3 window (`doorDeclaration`
// in ENTREGAS_V3_KEYS, as both sibling branches already reviewed it), so the
// only files the V3 window leaves out are the Sinapse ones, by name.
const inV3Window = (name) => !isSinapseMigration(name);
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
  courierPortal: "20260927180000_courier_portal_revision",
  courierPortalTriggers: "20260927180100_courier_portal_revision_triggers",
  receipt: "20260927200000_recibo_da_corrida",
  receiptCodeIndex: "20260927200100_recibo_da_corrida_codigo_da_parada",
  // Entregas V3 3.6 (28/09/2026): the change channel's NOTIFY.
  courierPortalNotify: "20260928090000_courier_portal_notify",
  // Entregas V3 5.2 and 4.1 (28/09/2026): additive, no finding.
  planoDaCorrida: "20260928100000_plano_da_corrida",
  doorDeclaration: "20260928120000_declaracao_da_porta",
  // Entregas V3 4.4 (28/09/2026): delivery incidents and the ended attempt.
  incidents: "20260928140000_ocorrencias_da_entrega",
  // Entregas V3 5.5 (28/09/2026): the replan wakes the portal.
  planoNoPortal: "20260928140000_revisao_do_plano_no_portal",
  promiseIndex: "20260714120100_onda3_delivery_promise_index",
  sinapseConfig: "20260928120000_sinapse_chegada_config_da_filial",
  sinapseFlag: "20260928120100_sinapse_chegada_chave_do_tenant",
  sinapseCapacity: "20260928130000_sinapse_chegada_capacidade",
  sinapseQuality: "20260928140000_sinapse_chegada_qualidade",
  sinapseMatrix: "20260928150000_sinapse_chegada_roteirizador",
  // Entregas V3 8.7 (28/09/2026): the run knows which decision it came from.
  sinapsePlan: "20260928160000_sinapse_chegada_plano_aplicado",
  // Entregas V3 8.8 (28/09/2026): the outcome of each departure decision.
  sinapseOutcome: "20260928170000_sinapse_chegada_resultado",
};
const SINAPSE_KEYS = [
  "sinapseConfig",
  "sinapseFlag",
  "sinapseCapacity",
  "sinapseQuality",
  "sinapseMatrix",
  "sinapsePlan",
  "sinapseOutcome",
];
const ENTREGAS_V3_KEYS = [
  "courierPortal",
  "courierPortalTriggers",
  "receipt",
  "receiptCodeIndex",
  "courierPortalNotify",
  "planoDaCorrida",
  "doorDeclaration",
  "incidents",
  "planoNoPortal",
];
// Synthetic N-1 rows written with N-1 column lists only. Two tenants, three
// couriers with stops, a delivery bill, a counter bill without delivery, a
// dine-in bill, a public ticket, and the GPS/trace rows that must stay silent.
const ENTREGAS_V3_SEED = `
INSERT INTO "Tenant" (id, name, slug, "updatedAt") VALUES
  ('tenant-a', 'Fixture A', 'fixture-a', now()),
  ('tenant-b', 'Fixture B', 'fixture-b', now());
INSERT INTO "Branch" (id, "tenantId", name, slug, "updatedAt") VALUES
  ('branch-a', 'tenant-a', 'Filial A', 'filial-a', now()),
  ('branch-b', 'tenant-b', 'Filial B', 'filial-b', now());
INSERT INTO "Courier" (id, "tenantId", "branchId", name, "updatedAt") VALUES
  ('courier-a', 'tenant-a', 'branch-a', 'Entregador A', now()),
  ('courier-b', 'tenant-a', 'branch-a', 'Entregador B', now()),
  ('courier-c', 'tenant-a', 'branch-a', 'Entregador C', now()),
  ('courier-x', 'tenant-b', 'branch-b', 'Entregador X', now());
INSERT INTO "Order" (id, "tenantId", "branchId", "createdBy", channel, "updatedAt") VALUES
  ('order-a', 'tenant-a', 'branch-a', 'fixture', 'DELIVERY', now()),
  ('order-b', 'tenant-a', 'branch-a', 'fixture', 'DELIVERY', now()),
  ('order-c', 'tenant-a', 'branch-a', 'fixture', 'DELIVERY', now()),
  ('order-spare', 'tenant-a', 'branch-a', 'fixture', 'DELIVERY', now()),
  ('order-counter', 'tenant-a', 'branch-a', 'fixture', 'COUNTER', now());
INSERT INTO "RestaurantTable" (id, "tenantId", "branchId", code, capacity, "updatedAt") VALUES
  ('table-1', 'tenant-a', 'branch-a', 'M1', 4, now());
INSERT INTO "TableSession" (id, "tenantId", "branchId", "tableId", "openedBy", "updatedAt") VALUES
  ('session-1', 'tenant-a', 'branch-a', 'table-1', 'fixture', now());
INSERT INTO "DeliveryRun" (id, "tenantId", "branchId", "courierId", "dispatchedAt", "updatedAt", "collectedAt", "collectionReceiptId") VALUES
  ('run-a', 'tenant-a', 'branch-a', 'courier-a', now(), now(), now(), 'receipt-a'),
  ('run-a2', 'tenant-a', 'branch-a', 'courier-a', now(), now(), NULL, NULL),
  ('run-b', 'tenant-a', 'branch-a', 'courier-b', now(), now(), NULL, NULL),
  ('run-x', 'tenant-b', 'branch-b', 'courier-x', now(), now(), NULL, NULL);
INSERT INTO "DeliveryOrder" (id, "tenantId", "branchId", code, "customerName", "addressLine", latitude, longitude, "updatedAt", "courierId", "orderId", "runId", status) VALUES
  ('delivery-a1', 'tenant-a', 'branch-a', '#D-1', 'Cliente sintetico', 'Rua sintetica 1', -23.5, -46.6, now(), 'courier-a', 'order-a', 'run-a', 'DISPATCHED'),
  ('delivery-a2', 'tenant-a', 'branch-a', '#D-2', 'Cliente sintetico', 'Rua sintetica 2', -23.5, -46.6, now(), 'courier-a', NULL, 'run-a', 'DISPATCHED'),
  ('delivery-b1', 'tenant-a', 'branch-a', '#D-3', 'Cliente sintetico', 'Rua sintetica 3', -23.5, -46.6, now(), 'courier-b', 'order-b', 'run-b', 'DISPATCHED'),
  ('delivery-c1', 'tenant-a', 'branch-a', '#D-4', 'Cliente sintetico', 'Rua sintetica 4', -23.5, -46.6, now(), 'courier-c', 'order-c', NULL, 'ASSIGNED'),
  ('delivery-free', 'tenant-a', 'branch-a', '#D-5', 'Cliente sintetico', 'Rua sintetica 5', -23.5, -46.6, now(), NULL, NULL, NULL, 'PENDING');
INSERT INTO "Bill" (id, "tenantId", "branchId", channel, "orderId", "tableSessionId", "totalCents", "updatedAt") VALUES
  ('bill-a', 'tenant-a', 'branch-a', 'DELIVERY', 'order-a', NULL, 1000, now()),
  ('bill-counter', 'tenant-a', 'branch-a', 'COUNTER', 'order-counter', NULL, 500, now()),
  ('bill-table', 'tenant-a', 'branch-a', 'DINE_IN', NULL, 'session-1', 800, now());
INSERT INTO "PublicOrderTicket" (id, "tenantId", "branchId", "clientRequestId", "trackingTokenHash", channel, "customerName", "customerPhone", "itemsSnapshot", "subtotalCents", "totalCents", "menuEtag", "expiresAt", "sourceIpHash", "updatedAt", "paymentIntent", "orderId") VALUES
  ('ticket-a', 'tenant-a', 'branch-a', 'request-a', 'tracking-hash-a', 'DELIVERY', 'Cliente sintetico', '0000', '[]', 1000, 1000, 'etag-a', now() + interval '1 day', 'ip-hash-a', now(), 'CASH_ON_DELIVERY', 'order-a');
INSERT INTO "CourierRunToken" (id, "tenantId", "branchId", "courierId", "tokenHash", "expiresAt", "updatedAt") VALUES
  ('token-a', 'tenant-a', 'branch-a', 'courier-a', 'token-hash-a', now() + interval '1 day', now());
INSERT INTO "CourierDeliveryTrace" (id, "tenantId", "branchId", "courierId", "deliveryId", outbound, "returning", "updatedAt") VALUES
  ('trace-a1', 'tenant-a', 'branch-a', 'courier-a', 'delivery-a1', '[]', '[]', now());
`;
const N1_DELIVERY_INSERT = `INSERT INTO "DeliveryOrder" (id, "tenantId", "branchId", code, "customerName", "addressLine", latitude, longitude, "updatedAt", "courierId", "orderId", status) VALUES ($1, 'tenant-a', 'branch-a', $2, 'Cliente sintetico', 'Rua sintetica', -23.5, -46.6, now(), $3, $4, 'ASSIGNED')`;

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
      "Entregas V3 checks start from the committed migration history before 20260927180000 applied by the installed Prisma CLI, with synthetic rows; no N-1 or N service process is executed",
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
  const extraClients = [];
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
    for (const key of [...ENTREGAS_V3_KEYS, "promiseIndex", ...SINAPSE_KEYS]) {
      const { path } = proof.migrations[key];
      // The same policy function, under a path no reviewed exception names:
      // the exact statements an exception must bind, independent of the list.
      proof.migrations[key].migrationSha256 = hash(
        sql[key].replace(/\r\n/gu, "\n"),
      );
      proof.migrations[key].statementCount = splitSqlStatements(
        sql[key],
      ).length;
      proof.migrations[key].statementFindingsWithoutExceptions =
        migrationPolicyFindings([
          { path: `${path}#sem-excecao`, sql: sql[key] },
        ]).map(({ rule, statementSha256 }) => ({ rule, statementSha256 }));
    }
    const sourceGit = async (args) => {
      const result = await runProcess("git", ["-C", ROOT, ...args], {
        env: environment,
      });
      if (result.exitCode !== 0) throw new Error("GIT_SOURCE_READ_FAILED");
      // The reviewed whole-file hash includes the trailing newline. Never
      // trim git-show output like a scalar rev-parse result.
      return result.stdout;
    };
    const baseSha = "1dcb53badf370fe3274e380974d97daae2b584f4";
    const files = await candidateMigrationFiles({
      baseSha,
      headSha: proof.sourceHead,
      git: sourceGit,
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
    const v3Window = await candidateMigrationFiles({
      baseSha: ENTREGAS_V3_BASE,
      headSha: proof.sourceHead,
      git: sourceGit,
    });
    // The V3 window is the V3 files only: what the increment 8 (Sinapse)
    // adds has its own window below, and other increments' files are theirs.
    const v3Files = v3Window.filter((file) =>
      inV3Window(file.path.split("/").at(-2)),
    );
    assert.deepEqual(
      v3Files.map((file) => file.path).sort(),
      ENTREGAS_V3_KEYS.map((key) => proof.migrations[key].path),
    );
    try {
      const passed = verifyCandidateMigrationPolicy(v3Files);
      proof.entregasV3PolicyEvaluation = {
        baseSha: ENTREGAS_V3_BASE,
        sourceHead: proof.sourceHead,
        status: "PASS",
        filesInspected: passed.filesInspected,
        findings: passed.findings,
      };
    } catch (error) {
      if (!error.summary) throw error;
      proof.entregasV3PolicyEvaluation = {
        baseSha: ENTREGAS_V3_BASE,
        sourceHead: proof.sourceHead,
        status: "BLOCKED",
        ...error.summary,
      };
    }
    proof.entregasV3PolicyEvaluation.verifierSha256 =
      proof.policyEvaluation.verifierSha256;
    proof.entregasV3PolicyEvaluation.boundary =
      "Merge base with main before the nine Entregas V3 migrations; committed SQL with current working verifier; not full release preflight or promotion";
    // Exactly the Sinapse files since the branch base, by name: the base's
    // own later migrations (merged into this branch) are not Sinapse's.
    const sinapseFiles = (
      await candidateMigrationFiles({
        baseSha: SINAPSE_BASE,
        headSha: proof.sourceHead,
        git: sourceGit,
      })
    ).filter((file) => isSinapseMigration(file.path.split("/").at(-2)));
    assert.deepEqual(
      sinapseFiles.map((file) => file.path).sort(),
      SINAPSE_KEYS.map((key) => proof.migrations[key].path).sort(),
    );
    try {
      const passed = verifyCandidateMigrationPolicy(sinapseFiles);
      proof.sinapsePolicyEvaluation = {
        baseSha: SINAPSE_BASE,
        sourceHead: proof.sourceHead,
        status: "PASS",
        filesInspected: passed.filesInspected,
        findings: passed.findings,
      };
    } catch (error) {
      if (!error.summary) throw error;
      proof.sinapsePolicyEvaluation = {
        baseSha: SINAPSE_BASE,
        sourceHead: proof.sourceHead,
        status: "BLOCKED",
        ...error.summary,
      };
    }
    proof.sinapsePolicyEvaluation.verifierSha256 =
      proof.policyEvaluation.verifierSha256;
    proof.sinapsePolicyEvaluation.boundary =
      "Branch base before the Sinapse Chegada migrations (8.3 config and flag, 8.4 capacity, 8.5 quality, 8.6 router, 8.7 run plan link, 8.8 outcome), selected by name; committed SQL with current working verifier; not full release preflight or promotion";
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
    // ===== ENTREGAS V3 (27/09/2026) =====
    // Portal revision in two migrations (column/table commit first, then the
    // deferred constraint triggers; no NOTIFY anywhere), the append-only run
    // receipt and the online stop-code index. The N-1 schema is the committed
    // migration history before ENTREGAS_V3_FIRST, applied once by the
    // installed Prisma CLI into a private template database. Each check clones
    // it and executes the ORIGINAL bytes of the new migrations.
    const v3 = { boundaries: {} };
    proof.compatibility.entregasV3 = v3;
    const migrationsRoot = join(ROOT, "services/api/prisma/migrations");
    const datasourceSchema = join(directory, "v3-datasource.prisma");
    const prismaCli = req.resolve("prisma/build/index.js");
    const prismaVersion = JSON.parse(
      await readFile(join(dirname(dirname(prismaCli)), "package.json"), "utf8"),
    ).version;
    let deployRuns = 0;
    const copyMigrations = async (names, target) => {
      await mkdir(target, { mode: 0o700 });
      for (const name of names) {
        await mkdir(join(target, name), { mode: 0o700 });
        await writeFile(
          join(target, name, "migration.sql"),
          await readFile(join(migrationsRoot, name, "migration.sql")),
          { flag: "wx", mode: 0o600 },
        );
      }
      await writeFile(
        join(target, "migration_lock.toml"),
        await readFile(join(migrationsRoot, "migration_lock.toml")),
        { flag: "wx", mode: 0o600 },
      );
    };
    const prismaMigrate = async (args, migrationsPath, database) => {
      deployRuns += 1;
      const configPath = join(directory, `v3-prisma-${deployRuns}.config.mjs`);
      await writeFile(
        configPath,
        `export default {schema:${JSON.stringify(datasourceSchema)},migrations:{path:${JSON.stringify(migrationsPath)}},datasource:{url:process.env.DATABASE_URL}};\n`,
        { flag: "wx", mode: 0o600 },
      );
      const result = await runProcess(
        process.execPath,
        [prismaCli, "migrate", ...args, "--config", configPath],
        {
          env: {
            ...environment,
            DATABASE_URL: `postgresql://drill:${password}@127.0.0.1:${port}/${database}`,
            CHECKPOINT_DISABLE: "1",
            PRISMA_HIDE_UPDATE_MESSAGE: "true",
          },
          timeoutMs: 180000,
        },
      );
      return result.exitCode;
    };
    const prismaDeploy = async (migrationsPath, database) => {
      if ((await prismaMigrate(["deploy"], migrationsPath, database)) !== 0)
        throw new Error("PRISMA_MIGRATE_DEPLOY_FAILED");
    };
    const connectTo = async (database, count) => {
      const clients = [];
      for (let index = 0; index < count; index += 1) {
        const client = new Client({ ...config, database });
        extraClients.push(client);
        await client.connect();
        await client.query("SET statement_timeout=15000");
        clients.push(client);
      }
      return clients;
    };
    const release = async (clients) => {
      for (const client of clients) {
        extraClients.splice(extraClients.indexOf(client), 1);
        await client.end().catch(() => {});
      }
    };
    const freshN1 = async (name, count) => {
      assert.match(name, /^[a-z_]+$/);
      await db.query(`CREATE DATABASE ${name} TEMPLATE ${N1_DATABASE}`);
      return connectTo(name, count);
    };
    const scalar = async (client, text, values) =>
      Object.values((await client.query(text, values)).rows[0])[0];
    const ledger = async (client) =>
      (
        await client.query(
          `SELECT migration_name, checksum, finished_at FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`,
        )
      ).rows;
    const revisions = async (client) =>
      Object.fromEntries(
        (
          await client.query(
            `SELECT "courierId", revision FROM "CourierPortalRevision" ORDER BY "courierId"`,
          )
        ).rows.map((row) => [row.courierId, row.revision]),
      );
    const delta = (before, after) =>
      Object.fromEntries(
        Object.keys(after)
          .filter((key) => after[key] !== (before[key] ?? 0))
          .map((key) => [key, after[key] - (before[key] ?? 0)]),
      );
    // The portal revision ships as two migrations: the column/table one
    // commits on its own before the trigger one starts.
    const applyPortal = async (client) => {
      await client.query(sql.courierPortal);
      await client.query(sql.courierPortalTriggers);
    };
    const waitForLockWait = async (observer, pid) => {
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        if (
          await scalar(
            observer,
            `SELECT EXISTS(SELECT 1 FROM pg_stat_activity WHERE pid=$1 AND wait_event_type='Lock') AS waiting`,
            [pid],
          )
        )
          return;
        await new Promise((ok) => setTimeout(ok, 10));
      }
      throw new Error("LOCK_WAIT_NOT_OBSERVED");
    };
    // Sub-step 3.1 sends NO notification (the channel arrives in 3.6 with its
    // listener). Notifications are delivered in commit order, so a sentinel
    // committed after the action proves that anything the action would have
    // sent on courier_portal has already arrived: every drain must be empty.
    const listen = async (client) => {
      const seen = [];
      const sentinels = new Map();
      client.on("notification", (message) => {
        if (message.channel === "drill_sentinel")
          sentinels.get(message.payload)?.();
        else seen.push(message.payload);
      });
      await client.query("LISTEN courier_portal; LISTEN drill_sentinel");
      return async () => {
        const token = randomUUID();
        const arrived = new Promise((ok) => sentinels.set(token, ok));
        await client.query("SELECT pg_notify('drill_sentinel', $1)", [token]);
        let timer;
        await Promise.race([
          arrived,
          new Promise((_, no) => {
            timer = setTimeout(
              () => no(new Error("NOTIFY_SENTINEL_TIMEOUT")),
              5000,
            );
          }),
        ]);
        clearTimeout(timer);
        sentinels.delete(token);
        return seen.splice(0).sort();
      };
    };
    const portalObjects = async (client) => ({
      table: await scalar(
        client,
        `SELECT to_regclass('"CourierPortalRevision"')::text AS found`,
      ),
      attemptNo: await scalar(
        client,
        `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='DeliveryOrder' AND column_name='attemptNo'`,
      ),
      functions: await scalar(
        client,
        `SELECT count(*)::int AS n FROM pg_proc WHERE proname LIKE 'courier\\_portal\\_%'`,
      ),
      triggers: await scalar(
        client,
        `SELECT count(*)::int AS n FROM pg_trigger WHERE NOT tgisinternal AND tgname LIKE '%\\_courier\\_portal\\_%'`,
      ),
      // No installed portal function sends anything (pg_notify or NOTIFY).
      notifyingFunctions: await scalar(
        client,
        `SELECT count(*)::int AS n FROM pg_proc WHERE proname LIKE 'courier\\_portal\\_%' AND prosrc ~* 'notify'`,
      ),
    });
    // Entregas V3 3.6: what the notify migration installs. `bumpNotifies`
    // reads the INSTALLED courier_portal_bump; the link notifier is a plain
    // AFTER row trigger on CourierRunToken (revokedAt/expiresAt and DELETE).
    const notifyObjects = async (client) => ({
      bumpNotifies: await scalar(
        client,
        `SELECT coalesce(bool_or(prosrc ~ 'pg_notify'), false) AS found FROM pg_proc WHERE proname='courier_portal_bump'`,
      ),
      linkFunction: await scalar(
        client,
        `SELECT count(*)::int AS n FROM pg_proc WHERE proname='courier_link_revoked_notify'`,
      ),
      linkTriggers: (
        await client.query(
          `SELECT t.tgname AS name, t.tgconstraint <> 0 AS "constraint", t.tgdeferrable AS deferrable, (t.tgtype & 1) = 1 AS "rowLevel", t.tgenabled AS enabled FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgrelid = to_regclass('"CourierRunToken"') ORDER BY t.tgname`,
        )
      ).rows,
    });
    const LINK_TRIGGERS = [
      {
        name: "CourierRunToken_link_revoked_delete",
        constraint: false,
        deferrable: false,
        rowLevel: true,
        enabled: "O",
      },
      {
        name: "CourierRunToken_link_revoked_update",
        constraint: false,
        deferrable: false,
        rowLevel: true,
        enabled: "O",
      },
    ];
    // A payload is ids and a revision, or `revoked:<linkId>` — nothing else.
    const IDS_ONLY =
      /^(?:revoked:[A-Za-z0-9_-]+|[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:\d+)$/u;
    // Receipt revision rows written column by column (synthetic, run-a).
    const receiptBase = {
      tenantId: "tenant-a",
      branchId: "branch-a",
      runId: "run-a",
      seq: 1,
      kind: "COLLECT",
      supersedesId: null,
      actorId: "fixture",
      settlement: "SETTLED",
      settlementPendingReason: null,
      expectedCashCents: 1000,
      countKind: "COUNTED",
      countedCashCents: 990,
      differenceCents: -10,
      countReason: "faltou uma nota",
      cashSalesCents: 1000,
      changeFundCents: 0,
      prepaidCents: 0,
      electronicCents: 0,
      notReceivedCents: 0,
      cashRegisterIds: ["cash-1"],
      body: { schema: 2 },
    };
    const receiptNone = {
      countKind: "NONE",
      countedCashCents: null,
      differenceCents: null,
      countReason: null,
    };
    const insertReceiptRevision = (target, id, patch = {}) => {
      const row = { id, commandId: id, ...receiptBase, ...patch };
      const columns = Object.keys(row);
      return target.query(
        `INSERT INTO "DeliveryRunReceiptRevision" (${columns.map((column) => `"${column}"`).join(", ")}) VALUES (${columns.map((_, index) => `$${index + 1}`).join(", ")})`,
        columns.map((column) =>
          column === "body" ? JSON.stringify(row[column]) : row[column],
        ),
      );
    };
    // rev-1..rev-4 of run-a: COLLECT, SETTLEMENT pending, STOP_CLOSURE and
    // STOP_SETTLEMENT without a command id.
    const seedReceiptChain = async (client) => {
      await insertReceiptRevision(client, "rev-1");
      await insertReceiptRevision(client, "rev-2", {
        seq: 2,
        kind: "SETTLEMENT",
        supersedesId: "rev-1",
        settlement: "PENDING",
        settlementPendingReason: "caixa fechado",
      });
      await insertReceiptRevision(client, "rev-3", {
        seq: 3,
        kind: "STOP_CLOSURE",
        supersedesId: "rev-2",
        commandId: null,
        ...receiptNone,
      });
      await insertReceiptRevision(client, "rev-4", {
        seq: 4,
        kind: "STOP_SETTLEMENT",
        supersedesId: "rev-3",
        commandId: null,
        ...receiptNone,
        countKind: "NOT_APPLICABLE",
        expectedCashCents: null,
        cashRegisterIds: [],
      });
    };
    await check(
      "entregas-v3-n1-schema-from-committed-migration-history",
      async () => {
        const names = (await readdir(migrationsRoot, { withFileTypes: true }))
          .filter((entry) => entry.isDirectory())
          .map((entry) => entry.name)
          .sort();
        assert.deepEqual(
          names.filter((name) => name >= ENTREGAS_V3_FIRST && inV3Window(name)),
          ENTREGAS_V3_KEYS.map((key) => MIGRATIONS[key]),
        );
        for (const key of SINAPSE_KEYS)
          assert.ok(names.includes(MIGRATIONS[key]), key);
        const history = names.filter((name) => name < ENTREGAS_V3_FIRST);
        await writeFile(
          datasourceSchema,
          'datasource db {\n  provider = "postgresql"\n}\n',
          { flag: "wx", mode: 0o600 },
        );
        await copyMigrations(history, join(directory, "n1-migrations"));
        await db.query(`CREATE DATABASE ${N1_DATABASE}`);
        await prismaDeploy(join(directory, "n1-migrations"), N1_DATABASE);
        const [client] = await connectTo(N1_DATABASE, 1);
        try {
          const rows = await ledger(client);
          assert.deepEqual(
            rows.map((row) => row.migration_name),
            history,
          );
          for (const row of rows)
            assert.equal(
              row.checksum,
              hash(
                await readFile(
                  join(migrationsRoot, row.migration_name, "migration.sql"),
                ),
              ),
            );
          assert.deepEqual(await portalObjects(client), {
            table: null,
            attemptNo: 0,
            functions: 0,
            triggers: 0,
            notifyingFunctions: 0,
          });
          for (const relation of [
            "DeliveryRunReceiptRevision",
            "DeliveryOrder_tenantId_branchId_code_idx",
          ])
            assert.equal(
              await scalar(client, "SELECT to_regclass($1)::text AS found", [
                `"${relation}"`,
              ]),
              null,
            );
          await client.query(ENTREGAS_V3_SEED);
          v3.n1 = {
            migrationsApplied: rows.length,
            lastMigration: history.at(-1),
            ledgerSha256: hash(
              JSON.stringify(
                rows.map(({ migration_name, checksum }) => ({
                  migration_name,
                  checksum,
                })),
              ),
            ),
            checksumsEqualCommittedFileSha256: true,
            seedSha256: hash(ENTREGAS_V3_SEED),
            prismaVersion,
            mode: "Committed migration history before 20260927180000 applied by installed Prisma migrate deploy into a private template database; synthetic rows written with N-1 column lists",
          };
        } finally {
          await release([client]);
        }
      },
    );
    await check(
      "courier-portal-revision-additive-without-backfill-and-n1-writers",
      async () => {
        const [client, listener] = await freshN1("portal_additive", 2);
        try {
          const drain = await listen(listener);
          const tables = [
            "Courier",
            "DeliveryRun",
            "DeliveryOrder",
            "Bill",
            "PublicOrderTicket",
            "CourierRunToken",
            "CourierDeliveryTrace",
          ];
          const snapshot = async () => {
            const rows = {};
            for (const table of tables)
              rows[table] = (
                await client.query(
                  `SELECT to_jsonb(x) AS row FROM "${table}" x ORDER BY id`,
                )
              ).rows.map((row) => row.row);
            return rows;
          };
          const n1Columns = await scalar(
            client,
            `SELECT string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position) AS list FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='DeliveryOrder'`,
          );
          const n1Read = async () =>
            (
              await client.query(
                `SELECT ${n1Columns} FROM "DeliveryOrder" ORDER BY id`,
              )
            ).rows;
          const before = await snapshot();
          const readBefore = await n1Read();
          // Migration 1 alone: table and column, nothing that bumps yet. An
          // N-1 writer between the two migrations (deploy window) is silent.
          await client.query(sql.courierPortal);
          assert.deepEqual(await portalObjects(client), {
            table: '"CourierPortalRevision"',
            attemptNo: 1,
            functions: 0,
            triggers: 0,
            notifyingFunctions: 0,
          });
          await client.query(N1_DELIVERY_INSERT, [
            "n1-between",
            "#D-89",
            "courier-a",
            null,
          ]);
          assert.equal(
            await scalar(
              client,
              `SELECT "attemptNo" FROM "DeliveryOrder" WHERE id='n1-between'`,
            ),
            0,
          );
          await client.query(
            `DELETE FROM "DeliveryOrder" WHERE id='n1-between'`,
          );
          assert.deepEqual(await revisions(client), {});
          await client.query(sql.courierPortalTriggers);
          assert.deepEqual(await portalObjects(client), {
            table: '"CourierPortalRevision"',
            attemptNo: 1,
            functions: 6,
            triggers: 10,
            notifyingFunctions: 0,
          });
          const after = await snapshot();
          assert.ok(after.DeliveryOrder.every((row) => row.attemptNo === 0));
          after.DeliveryOrder = after.DeliveryOrder.map((row) =>
            Object.fromEntries(
              Object.entries(row).filter(([key]) => key !== "attemptNo"),
            ),
          );
          assert.deepEqual(after, before);
          assert.deepEqual(await n1Read(), readBefore);
          assert.deepEqual(await revisions(client), {});
          assert.deepEqual(await drain(), []);
          assert.deepEqual(
            (
              await client.query(
                `SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='DeliveryOrder' AND column_name='attemptNo'`,
              )
            ).rows,
            [{ data_type: "integer", is_nullable: "NO", column_default: "0" }],
          );
          const triggers = (
            await client.query(
              `SELECT c.relname AS relation, t.tgname AS name, t.tgdeferrable AS deferrable, t.tginitdeferred AS deferred, t.tgconstraint <> 0 AS "constraint", t.tgenabled AS enabled FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE NOT t.tgisinternal AND t.tgname LIKE '%\\_courier\\_portal\\_%' ORDER BY 1, 2`,
            )
          ).rows;
          assert.equal(triggers.length, 10);
          assert.deepEqual(
            [...new Set(triggers.map((trigger) => trigger.relation))].sort(),
            [
              "Bill",
              "Courier",
              "DeliveryOrder",
              "DeliveryRun",
              "PublicOrderTicket",
            ],
          );
          assert.ok(
            triggers.every(
              (trigger) =>
                trigger.deferrable &&
                trigger.deferred &&
                trigger.constraint &&
                trigger.enabled === "O",
            ),
          );
          // N-1 writers: their column lists do not know attemptNo.
          await client.query(N1_DELIVERY_INSERT, [
            "n1-writer",
            "#D-90",
            "courier-b",
            null,
          ]);
          assert.equal(
            await scalar(
              client,
              `SELECT "attemptNo" FROM "DeliveryOrder" WHERE id='n1-writer'`,
            ),
            0,
          );
          assert.deepEqual(await revisions(client), { "courier-b": 1 });
          assert.deepEqual(await drain(), []);
          await client.query(
            `UPDATE "DeliveryOrder" SET status='DISPATCHED', "dispatchedAt"=now(), "updatedAt"=now() WHERE id='n1-writer'`,
          );
          await client.query(
            `INSERT INTO "DeliveryRun" (id, "tenantId", "branchId", "courierId", "dispatchedAt", "updatedAt") VALUES ('n1-run', 'tenant-a', 'branch-a', 'courier-c', now(), now())`,
          );
          await client.query(
            `INSERT INTO "Courier" (id, "tenantId", "branchId", name, "updatedAt") VALUES ('courier-n1', 'tenant-a', 'branch-a', 'Entregador N1', now())`,
          );
          assert.deepEqual(await revisions(client), {
            "courier-b": 2,
            "courier-c": 1,
            "courier-n1": 1,
          });
          assert.deepEqual(await drain(), []);
          v3.portal = {
            existingRowsUnchangedExceptAttemptNoDefault: true,
            attemptNoForExistingRowsAndN1Writers: 0,
            revisionRowsCreatedByMigration: 0,
            n1WriterBetweenTheTwoMigrationsSilent: true,
            notificationsSent: 0,
            installedFunctionsCallingNotify: 0,
            n1ReaderColumnsReturnSameRows: true,
            deferredConstraintTriggers: triggers.length,
          };
        } finally {
          await release([client, listener]);
        }
      },
    );
    await check(
      "courier-portal-revision-projection-columns-only-once-per-transaction",
      async () => {
        const [client, listener] = await freshN1("portal_columns", 2);
        try {
          await applyPortal(client);
          const drain = await listen(listener);
          let bumpsWithoutNotification = 0;
          const expectBumps = async (label, action, expected) => {
            const before = await revisions(client);
            await action();
            const couriers =
              typeof expected === "function" ? await expected() : expected;
            const after = await revisions(client);
            assert.deepEqual(
              delta(before, after),
              Object.fromEntries(couriers.map((id) => [id, 1])),
              label,
            );
            // The revision moved, and nothing was sent on the channel.
            assert.deepEqual(await drain(), [], label);
            bumpsWithoutNotification += couriers.length;
          };
          await expectBumps(
            "six-writes-one-transaction",
            async () => {
              await client.query("BEGIN");
              for (const statement of [
                `UPDATE "DeliveryOrder" SET "routeSeq" = 1 WHERE id = 'delivery-a1'`,
                `UPDATE "DeliveryOrder" SET "routeSeq" = 2 WHERE id = 'delivery-a2'`,
                `UPDATE "DeliveryRun" SET "changeFundCents" = 500 WHERE id = 'run-a'`,
                `UPDATE "Courier" SET name = 'Entregador A2' WHERE id = 'courier-a'`,
                `UPDATE "Bill" SET "paidCents" = 100 WHERE id = 'bill-a'`,
                `UPDATE "PublicOrderTicket" SET "customerNote" = 'portao azul' WHERE id = 'ticket-a'`,
              ])
                await client.query(statement);
              await client.query("COMMIT");
            },
            ["courier-a"],
          );
          await expectBumps(
            "insert-without-courier",
            () =>
              client.query(N1_DELIVERY_INSERT, [
                "insert-free",
                "#D-20",
                null,
                null,
              ]),
            [],
          );
          await expectBumps(
            "insert-delivery-with-courier",
            () =>
              client.query(N1_DELIVERY_INSERT, [
                "insert-c",
                "#D-21",
                "courier-c",
                null,
              ]),
            ["courier-c"],
          );
          await expectBumps(
            "insert-run",
            () =>
              client.query(
                `INSERT INTO "DeliveryRun" (id, "tenantId", "branchId", "courierId", "dispatchedAt", "updatedAt") VALUES ('insert-run-c', 'tenant-a', 'branch-a', 'courier-c', now(), now())`,
              ),
            ["courier-c"],
          );
          await expectBumps(
            "insert-courier",
            () =>
              client.query(
                `INSERT INTO "Courier" (id, "tenantId", "branchId", name, "updatedAt") VALUES ('courier-d', 'tenant-a', 'branch-a', 'Entregador D', now())`,
              ),
            ["courier-d"],
          );
          await client.query(
            `INSERT INTO "Order" (id, "tenantId", "branchId", "createdBy", channel, "updatedAt") VALUES ('order-new', 'tenant-a', 'branch-a', 'fixture', 'DELIVERY', now()), ('order-takeaway', 'tenant-a', 'branch-a', 'fixture', 'TAKEAWAY', now())`,
          );
          await expectBumps(
            "insert-delivery-for-order",
            () =>
              client.query(N1_DELIVERY_INSERT, [
                "delivery-new",
                "#D-22",
                "courier-c",
                "order-new",
              ]),
            ["courier-c"],
          );
          await expectBumps(
            "insert-bill-of-delivery",
            () =>
              client.query(
                `INSERT INTO "Bill" (id, "tenantId", "branchId", channel, "orderId", "updatedAt") VALUES ('bill-new', 'tenant-a', 'branch-a', 'DELIVERY', 'order-new', now())`,
              ),
            ["courier-c"],
          );
          await expectBumps(
            "insert-ticket-of-delivery",
            () =>
              client.query(
                `INSERT INTO "PublicOrderTicket" (id, "tenantId", "branchId", "clientRequestId", "trackingTokenHash", channel, "customerName", "customerPhone", "itemsSnapshot", "subtotalCents", "totalCents", "menuEtag", "expiresAt", "sourceIpHash", "updatedAt", "paymentIntent", "orderId") VALUES ('ticket-new', 'tenant-a', 'branch-a', 'request-new', 'tracking-hash-new', 'DELIVERY', 'Cliente sintetico', '0000', '[]', 1000, 1000, 'etag-new', now() + interval '1 day', 'ip-hash-new', now(), 'PIX_ON_DELIVERY', 'order-new')`,
              ),
            ["courier-c"],
          );
          await expectBumps(
            "insert-bill-without-delivery",
            () =>
              client.query(
                `INSERT INTO "Bill" (id, "tenantId", "branchId", channel, "orderId", "updatedAt") VALUES ('bill-takeaway', 'tenant-a', 'branch-a', 'TAKEAWAY', 'order-takeaway', now())`,
              ),
            [],
          );
          // V3-SYN09: GPS, presence, tracking and the observed trace have no
          // trigger, and a same-value projection write is filtered by WHEN.
          await expectBumps(
            "gps-presence-tracking-trace",
            async () => {
              await client.query(
                `UPDATE "CourierRunToken" SET "lastLatitude"=-23.51, "lastLongitude"=-46.61, "lastPositionAt"=now(), "lastSeenAt"=now(), "trackingEnabled"=true, "trackingConsentVersion"='v1', "trackingConsentAt"=now(), "updatedAt"=now() WHERE id='token-a'`,
              );
              await client.query(
                `UPDATE "CourierDeliveryTrace" SET outbound='[[-46.6,-23.5]]', "updatedAt"=now() WHERE id='trace-a1'`,
              );
              await client.query(
                `INSERT INTO "CourierDeliveryTrace" (id, "tenantId", "branchId", "courierId", "deliveryId", outbound, "returning", "updatedAt") VALUES ('trace-a2', 'tenant-a', 'branch-a', 'courier-a', 'delivery-a2', '[]', '[]', now())`,
              );
            },
            [],
          );
          await expectBumps(
            "same-value-projection-write",
            () =>
              client.query(
                `UPDATE "DeliveryOrder" SET status=status, "courierId"="courierId", "attemptNo"="attemptNo", "updatedAt"=now() WHERE id='delivery-a1'`,
              ),
            [],
          );
          // Column matrix driven by the INSTALLED triggers: every watched
          // column bumps the right courier(s); every other column is silent.
          const updateTriggers = [
            "Bill",
            "Courier",
            "DeliveryOrder",
            "DeliveryRun",
            "PublicOrderTicket",
          ].map((table) => `${table}_courier_portal_update`);
          const watched = Object.fromEntries(
            (
              await client.query(
                `SELECT c.relname AS relation, array(SELECT a.attname::text FROM unnest(t.tgattr::int2[]) AS k(attnum) JOIN pg_attribute a ON a.attrelid=t.tgrelid AND a.attnum=k.attnum ORDER BY 1) AS columns FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE t.tgname = ANY($1) ORDER BY 1`,
                [updateTriggers],
              )
            ).rows.map((row) => [row.relation, new Set(row.columns)]),
          );
          assert.equal(Object.keys(watched).length, 5);
          const targets = {
            Bill: "bill-a",
            PublicOrderTicket: "ticket-a",
            Courier: "courier-a",
            DeliveryRun: "run-a",
            DeliveryOrder: "delivery-a1",
          };
          const couriersOf = async (table, id) =>
            (
              await client.query(
                {
                  Courier: `SELECT id AS courier FROM "Courier" WHERE id=$1`,
                  DeliveryRun: `SELECT "courierId" AS courier FROM "DeliveryRun" WHERE id=$1`,
                  DeliveryOrder: `SELECT "courierId" AS courier FROM "DeliveryOrder" WHERE id=$1`,
                }[table] ??
                  `SELECT d."courierId" AS courier FROM "${table}" x JOIN "DeliveryOrder" d ON d."tenantId"=x."tenantId" AND d."branchId"=x."branchId" AND d."orderId"=x."orderId" WHERE x.id=$1`,
                [id],
              )
            ).rows
              .map((row) => row.courier)
              .filter(Boolean);
          const swap = (column, from, to) =>
            `"${column}" = CASE WHEN "${column}" = '${from}' THEN '${to}' ELSE '${from}' END`;
          const cash = `"cashTenderedCents" = "totalCents" + coalesce("cashChangeCents", 0) + 100, "cashChangeCents" = coalesce("cashChangeCents", 0) + 100`;
          const overrides = {
            "DeliveryOrder.courierId": swap(
              "courierId",
              "courier-a",
              "courier-b",
            ),
            "DeliveryOrder.runId": swap("runId", "run-a", "run-a2"),
            "DeliveryOrder.orderId": swap("orderId", "order-a", "order-spare"),
            "DeliveryRun.courierId": swap(
              "courierId",
              "courier-a",
              "courier-b",
            ),
            "Bill.orderId": swap("orderId", "order-a", "order-b"),
            "Bill.channel": `channel = CASE WHEN channel = 'DELIVERY' THEN 'TAKEAWAY'::"OrderChannel" ELSE 'DELIVERY'::"OrderChannel" END`,
            "PublicOrderTicket.orderId": swap("orderId", "order-a", "order-b"),
            "PublicOrderTicket.cashTenderedCents": cash,
            "PublicOrderTicket.cashChangeCents": cash,
            "PublicOrderTicket.subtotalCents": `"subtotalCents" = "subtotalCents" + 1, "totalCents" = "totalCents" + 1`,
            "PublicOrderTicket.totalCents": `"subtotalCents" = "subtotalCents" + 1, "totalCents" = "totalCents" + 1`,
            "PublicOrderTicket.deliveryFeeCents": `"deliveryFeeCents" = "deliveryFeeCents" + 1, "totalCents" = "totalCents" + 1`,
            "PublicOrderTicket.requestFingerprint": `"requestFingerprint" = md5(coalesce("requestFingerprint", '')) || md5('v')`,
          };
          const skipped = {
            "Bill.tableSessionId":
              "Bill_origin_check: bill with an order never has a table session",
            "PublicOrderTicket.discountCents":
              "PublicOrderTicket_discount_needs_coupon",
            "PublicOrderTicket.couponId": "coupon FK outside the portal view",
          };
          const changed = (column, udt, kind) => {
            const name = `"${column}"`;
            if (kind === "e")
              return `${name} = (SELECT e.enumlabel::"${udt}" FROM pg_enum e WHERE e.enumtypid = '"${udt}"'::regtype AND e.enumlabel::"${udt}" IS DISTINCT FROM ${name} ORDER BY e.enumsortorder LIMIT 1)`;
            const expression = {
              text: `coalesce(${name}, '') || '-v'`,
              int4: `coalesce(${name}, 0) + 1`,
              float8: `coalesce(${name}, 0) + 0.25`,
              timestamp: `coalesce(${name}, TIMESTAMP '2026-09-27 12:00:00') + interval '1 minute'`,
              jsonb: `jsonb_build_object('v', coalesce(${name}, 'null'::jsonb))`,
              bool: `NOT coalesce(${name}, false)`,
              _int4: `array_append(coalesce(${name}, '{}'::int4[]), 1)`,
            }[udt];
            if (!expression) throw new Error("UNMAPPED_COLUMN_TYPE");
            return `${name} = ${expression}`;
          };
          const matrix = {};
          // Silent pass first: it runs while the ticket has no cash fields.
          for (const pass of ["silent", "projection"]) {
            for (const table of Object.keys(targets)) {
              matrix[table] ??= { projection: [], silent: [], skipped };
              const columns = (
                await client.query(
                  `SELECT c.column_name AS name, c.udt_name AS udt, t.typtype AS kind FROM information_schema.columns c JOIN pg_type t ON t.typname=c.udt_name AND t.typnamespace=c.udt_schema::text::regnamespace WHERE c.table_schema=current_schema() AND c.table_name=$1 AND c.column_name NOT IN ('id', 'tenantId', 'branchId') ORDER BY c.column_name`,
                  [table],
                )
              ).rows;
              for (const { name, udt, kind } of columns) {
                const key = `${table}.${name}`;
                if (watched[table].has(name) !== (pass === "projection"))
                  continue;
                if (Object.hasOwn(skipped, key)) {
                  assert.equal(pass, "silent", key);
                  continue;
                }
                const id = targets[table];
                const before = await couriersOf(table, id);
                if (pass === "projection") assert.ok(before.length > 0, key);
                await expectBumps(
                  key,
                  async () => {
                    const result = await client.query(
                      `UPDATE "${table}" SET ${overrides[key] ?? changed(name, udt, kind)} WHERE id=$1`,
                      [id],
                    );
                    assert.equal(result.rowCount, 1, key);
                  },
                  async () =>
                    pass === "projection"
                      ? [
                          ...new Set([
                            ...before,
                            ...(await couriersOf(table, id)),
                          ]),
                        ].sort()
                      : [],
                );
                matrix[table][pass].push(name);
              }
            }
          }
          for (const table of Object.keys(targets))
            assert.deepEqual(
              [...matrix[table].projection].sort(),
              [...watched[table]].sort(),
              `every watched ${table} column was exercised`,
            );
          // What the trigger migration comment states: on PG18 a frozen tuple
          // keeps its raw xmin (only the frozen flag bits are set), and the
          // 32-bit comparison can only misfire after a full 2^32 xid wrap
          // lands exactly on that value (one skipped bump, never an extra).
          await client.query("CREATE EXTENSION pageinspect");
          const tuple = (
            await client.query(
              `SELECT xmin::text AS xmin, ctid::text AS ctid FROM "CourierPortalRevision" WHERE "courierId"='courier-c'`,
            )
          ).rows[0];
          await client.query(`VACUUM (FREEZE) "CourierPortalRevision"`);
          const [block, item] = tuple.ctid.slice(1, -1).split(",").map(Number);
          const frozen = (
            await client.query(
              `SELECT t_xmin::text AS xmin, (t_infomask & 768) = 768 AS frozen FROM heap_page_items(get_raw_page('"CourierPortalRevision"', $1)) WHERE lp=$2`,
              [block, item],
            )
          ).rows[0];
          assert.deepEqual(frozen, { xmin: tuple.xmin, frozen: true });
          assert.equal(
            await scalar(
              client,
              `SELECT xmin::text AS xmin FROM "CourierPortalRevision" WHERE "courierId"='courier-c'`,
            ),
            tuple.xmin,
          );
          assert.notEqual(tuple.xmin, "2");
          await expectBumps(
            "bump-after-freeze",
            () =>
              client.query(
                `UPDATE "DeliveryOrder" SET "routeSeq" = 9 WHERE id = 'delivery-c1'`,
              ),
            ["courier-c"],
          );
          v3.portal.columns = Object.fromEntries(
            Object.entries(matrix).map(([table, value]) => [
              table,
              {
                watchedColumnsBump: value.projection.length,
                otherColumnsSilent: value.silent.length,
              },
            ]),
          );
          v3.portal.columnsSkippedByConstraint = skipped;
          v3.portal.oncePerTransactionAcrossSixWrites = true;
          v3.portal.gpsPresenceTrackingTraceSilent = true;
          v3.portal.sameValueWriteSilent = true;
          v3.portal.billOrTicketWithoutDeliverySilent = true;
          v3.portal.bumpsObservedWithoutAnyNotification =
            bumpsWithoutNotification;
          v3.portal.frozenTupleXmin = "RAW_XID_WITH_FROZEN_FLAG_BITS";
          v3.portal.bumpAfterFreeze = true;
        } finally {
          await release([client, listener]);
        }
      },
    );
    await check(
      "courier-portal-revision-rollback-savepoint-and-dine-in-bill-emit-nothing",
      async () => {
        const [client, listener] = await freshN1("portal_rollback", 2);
        try {
          await applyPortal(client);
          const drain = await listen(listener);
          await client.query("BEGIN");
          await client.query(
            `UPDATE "DeliveryOrder" SET status='DELIVERED', "deliveredAt"=now() WHERE id='delivery-a1'`,
          );
          await client.query(
            `UPDATE "Courier" SET name='Entregador A3' WHERE id='courier-a'`,
          );
          await client.query("ROLLBACK");
          await client.query("BEGIN");
          await client.query("SAVEPOINT stop");
          await client.query(
            `UPDATE "DeliveryOrder" SET status='DELIVERED' WHERE id='delivery-b1'`,
          );
          await client.query("ROLLBACK TO SAVEPOINT stop");
          await client.query(
            `UPDATE "DeliveryOrder" SET "etaMinutes"=12 WHERE id='delivery-b1'`,
          );
          await client.query("COMMIT");
          assert.deepEqual(await revisions(client), {});
          assert.deepEqual(await drain(), []);
          // SET CONSTRAINTS fires the queued deferred events inside the
          // transaction, where the backend function counters see them. The
          // counters may still hold unflushed calls of earlier transactions,
          // so the difference is taken inside the same transaction.
          await client.query("SET track_functions='pl'");
          const orderSideCalls = async (statements) => {
            const counted = () =>
              scalar(
                client,
                `SELECT coalesce(sum(calls), 0)::int AS n FROM pg_stat_xact_user_functions WHERE funcname='courier_portal_order_side_changed'`,
              );
            await client.query("BEGIN");
            const before = await counted();
            for (const statement of statements) await client.query(statement);
            await client.query("SET CONSTRAINTS ALL IMMEDIATE");
            const calls = (await counted()) - before;
            await client.query("COMMIT");
            return calls;
          };
          assert.equal(
            await orderSideCalls([
              `UPDATE "Bill" SET "totalCents"="totalCents"+100, "paidCents"="paidCents"+100, status='PARTIALLY_PAID' WHERE id='bill-table'`,
              `INSERT INTO "RestaurantTable" (id, "tenantId", "branchId", code, capacity, "updatedAt") VALUES ('table-2', 'tenant-a', 'branch-a', 'M2', 2, now())`,
              `INSERT INTO "TableSession" (id, "tenantId", "branchId", "tableId", "openedBy", "updatedAt") VALUES ('session-2', 'tenant-a', 'branch-a', 'table-2', 'fixture', now())`,
              `INSERT INTO "Bill" (id, "tenantId", "branchId", channel, "tableSessionId", "updatedAt") VALUES ('bill-table-2', 'tenant-a', 'branch-a', 'DINE_IN', 'session-2', now())`,
            ]),
            0,
            "dine-in bills queue no event",
          );
          assert.deepEqual(await revisions(client), {});
          assert.deepEqual(await drain(), []);
          assert.equal(
            await orderSideCalls([
              `UPDATE "Bill" SET "paidCents"=500, status='PAID' WHERE id='bill-counter'`,
            ]),
            1,
            "counter bill runs the function and finds no delivery",
          );
          assert.deepEqual(await revisions(client), {});
          assert.deepEqual(await drain(), []);
          assert.equal(
            await orderSideCalls([
              `UPDATE "Bill" SET "paidCents"=1000, status='PAID' WHERE id='bill-a'`,
            ]),
            1,
            "delivery bill control",
          );
          assert.deepEqual(await revisions(client), { "courier-a": 1 });
          assert.deepEqual(await drain(), []);
          v3.portal.rollback = {
            rolledBackTransactionRevisions: 0,
            rolledBackSavepointRevisions: 0,
            notificationsSent: 0,
            dineInBillTriggerFunctionCalls: 0,
            counterBillFunctionCallsWithoutBump: 1,
            deliveryBillControlBumps: 1,
          };
        } finally {
          await release([client, listener]);
        }
      },
    );
    await check(
      "courier-portal-revision-reassign-bumps-both-and-crossed-reassigns-commit",
      async () => {
        const [client, first, other, gate, listener] = await freshN1(
          "portal_reassign",
          5,
        );
        try {
          await applyPortal(client);
          const drain = await listen(listener);
          let before = await revisions(client);
          await client.query(
            `UPDATE "DeliveryOrder" SET "courierId"='courier-b' WHERE id='delivery-a2'`,
          );
          let after = await revisions(client);
          assert.deepEqual(delta(before, after), {
            "courier-a": 1,
            "courier-b": 1,
          });
          assert.deepEqual(await drain(), []);
          // Crossed reassigns A->B and B->A. The gate holds the LOWER key, so
          // both commits queue on it; with sorted locking neither holds B.
          before = after;
          await gate.query("BEGIN");
          await gate.query(
            `SELECT revision FROM "CourierPortalRevision" WHERE "courierId"='courier-a' FOR UPDATE`,
          );
          await first.query("BEGIN");
          await first.query(
            `UPDATE "DeliveryOrder" SET "courierId"='courier-b' WHERE id='delivery-a1'`,
          );
          await other.query("BEGIN");
          await other.query(
            `UPDATE "DeliveryOrder" SET "courierId"='courier-a' WHERE id='delivery-b1'`,
          );
          const firstCommit = first.query("COMMIT").then(
            () => "COMMITTED",
            (error) => error.code,
          );
          await waitForLockWait(client, first.processID);
          const otherCommit = other.query("COMMIT").then(
            () => "COMMITTED",
            (error) => error.code,
          );
          await waitForLockWait(client, other.processID);
          await client.query("BEGIN");
          await client.query(
            `SELECT revision FROM "CourierPortalRevision" WHERE "courierId"='courier-b' FOR UPDATE NOWAIT`,
          );
          await client.query("ROLLBACK");
          await gate.query("COMMIT");
          assert.deepEqual(await Promise.all([firstCommit, otherCommit]), [
            "COMMITTED",
            "COMMITTED",
          ]);
          after = await revisions(client);
          assert.deepEqual(delta(before, after), {
            "courier-a": 2,
            "courier-b": 2,
          });
          assert.deepEqual(await drain(), []);
          v3.portal.reassign = {
            reassignBumpsOldAndNewCourier: true,
            crossedReassignsBothCommitted: true,
            waitersHeldNoHigherKeyWhileQueuedOnLowerKey: true,
            notificationsSent: 0,
          };
        } finally {
          await release([client, first, other, gate, listener]);
        }
      },
    );
    await check(
      "courier-portal-revision-separate-events-cross-order-deadlock-boundary",
      async () => {
        const [client, first, other, gate, listener] = await freshN1(
          "portal_deadlock",
          5,
        );
        try {
          await applyPortal(client);
          await client.query(N1_DELIVERY_INSERT, [
            "delivery-b2",
            "#D-30",
            "courier-b",
            null,
          ]);
          await client.query(
            `UPDATE "DeliveryOrder" SET "routeSeq"=1 WHERE id IN ('delivery-a1', 'delivery-c1')`,
          );
          const drain = await listen(listener);
          const before = await revisions(client);
          assert.deepEqual(Object.keys(before), [
            "courier-a",
            "courier-b",
            "courier-c",
          ]);
          // Separate single-courier events follow WRITE order, not key order:
          // first queues b, c, a; other queues a, b. The gate on c lets each
          // take its first row before asking for the other's.
          await gate.query("BEGIN");
          await gate.query(
            `SELECT revision FROM "CourierPortalRevision" WHERE "courierId"='courier-c' FOR UPDATE`,
          );
          const firstRows = ["delivery-b1", "delivery-c1", "delivery-a1"];
          const otherRows = ["delivery-a2", "delivery-b2"];
          await first.query("BEGIN");
          for (const id of firstRows)
            await first.query(
              `UPDATE "DeliveryOrder" SET "routeSeq"=21 WHERE id=$1`,
              [id],
            );
          await other.query("BEGIN");
          for (const id of otherRows)
            await other.query(
              `UPDATE "DeliveryOrder" SET "routeSeq"=22 WHERE id=$1`,
              [id],
            );
          const firstCommit = first.query("COMMIT").then(
            () => "COMMITTED",
            (error) => error.code,
          );
          await waitForLockWait(client, first.processID);
          const otherCommit = other.query("COMMIT").then(
            () => "COMMITTED",
            (error) => error.code,
          );
          await waitForLockWait(client, other.processID);
          await gate.query("COMMIT");
          const outcomes = await Promise.all([firstCommit, otherCommit]);
          assert.deepEqual([...outcomes].sort(), ["40P01", "COMMITTED"]);
          const firstSurvived = outcomes[0] === "COMMITTED";
          const survivors = firstSurvived
            ? ["courier-a", "courier-b", "courier-c"]
            : ["courier-a", "courier-b"];
          const after = await revisions(client);
          assert.deepEqual(
            delta(before, after),
            Object.fromEntries(survivors.map((id) => [id, 1])),
          );
          assert.deepEqual(await drain(), []);
          const committedRows = (
            await client.query(
              `SELECT id FROM "DeliveryOrder" WHERE "routeSeq" IN (21, 22) ORDER BY id`,
            )
          ).rows.map((row) => row.id);
          assert.deepEqual(
            committedRows,
            [...(firstSurvived ? firstRows : otherRows)].sort(),
          );
          v3.boundaries.separateEventsCrossOrder = {
            deadlockPossible: true,
            sqlstate: "40P01",
            victim: firstSurvived ? "second-committer" : "first-committer",
            victimRevisions: 0,
            victimRowsRolledBack: true,
            survivorCommitted: true,
            notificationsSent: 0,
            scope:
              "Sorted locking covers one event with two couriers (reassign); single-courier events of different rows fire at COMMIT in write order, so two transactions writing rows of two couriers in opposite order can deadlock; the victim rolls back entirely",
          };
        } finally {
          await release([client, first, other, gate, listener]);
        }
      },
    );
    await check(
      "courier-portal-revision-idempotent-rerun-and-lock-timeout-rollback",
      async () => {
        const [client, listener] = await freshN1("portal_rerun", 2);
        try {
          await applyPortal(client);
          await client.query(
            `UPDATE "DeliveryOrder" SET "routeSeq"=3, "attemptNo"=1 WHERE id='delivery-a1'`,
          );
          const catalog = async () => ({
            triggers: (
              await client.query(
                `SELECT t.oid::int AS oid, t.tgname AS name, pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname LIKE '%\\_courier\\_portal\\_%' ORDER BY t.tgname`,
              )
            ).rows,
            functions: (
              await client.query(
                `SELECT p.oid::int AS oid, p.proname AS name, md5(pg_get_functiondef(p.oid)) AS definition FROM pg_proc p WHERE p.proname LIKE 'courier\\_portal\\_%' ORDER BY p.proname`,
              )
            ).rows,
            table: await scalar(
              client,
              `SELECT '"CourierPortalRevision"'::regclass::oid::int AS oid`,
            ),
            attemptNo: (
              await client.query(
                `SELECT attnum, atthasdef FROM pg_attribute WHERE attrelid='"DeliveryOrder"'::regclass AND attname='attemptNo'`,
              )
            ).rows,
            revisions: await revisions(client),
            attempts: (
              await client.query(
                `SELECT id, "attemptNo" FROM "DeliveryOrder" ORDER BY id`,
              )
            ).rows,
          });
          const drain = await listen(listener);
          const installed = await catalog();
          assert.equal(installed.triggers.length, 10);
          assert.equal(installed.functions.length, 6);
          for (const key of ["courierPortal", "courierPortalTriggers"]) {
            await client.query(sql[key]);
            for (const statement of splitSqlStatements(sql[key]))
              await client.query(statement);
          }
          assert.deepEqual(await catalog(), installed);
          assert.deepEqual(await drain(), []);
          v3.portal.rerun = {
            bothMigrationsWholeFileAndStatementByStatementRerunsAreNoop: true,
            triggerOidsUnchanged: true,
            functionOidsAndDefinitionsUnchanged: true,
            revisionsAndAttemptsUnchanged: true,
            notificationsSent: 0,
          };
        } finally {
          await release([client, listener]);
        }
        const [migrator, holder, reader, writer] = await freshN1(
          "portal_failure",
          4,
        );
        try {
          const envelope = (key) => {
            const statements = splitSqlStatements(sql[key]);
            const rules = statements.map(
              (statement) => classifyStatement(statement).rule,
            );
            assert.equal(rules[0], "transaction-control", key);
            assert.equal(rules.at(-1), "transaction-control", key);
            assert.equal(
              rules.filter((rule) => rule === "transaction-control").length,
              2,
              key,
            );
            assert.deepEqual(
              statements.slice(1, 3),
              [
                "SET LOCAL lock_timeout = '5s'",
                "SET LOCAL statement_timeout = '60s'",
              ],
              key,
            );
            return { statements, rules };
          };
          const columns = envelope("courierPortal");
          // The column/table migration has no function, trigger or DO block.
          assert.deepEqual(columns.rules.slice(3, -1), [
            "create-table",
            "add-column",
          ]);
          const { statements, rules } = envelope("courierPortalTriggers");
          assert.ok(!rules.includes("add-column"));
          assert.ok(!rules.includes("create-table"));
          const doIndex = rules.indexOf("do-block");
          assert.equal(doIndex, statements.length - 2);
          // Migration 1 commits on its own: afterwards the migrator holds no
          // lock on DeliveryOrder and other sessions see the column.
          await migrator.query(sql.courierPortal);
          assert.equal(
            await scalar(
              reader,
              `SELECT count(*)::int AS n FROM pg_locks WHERE pid=$1 AND relation=to_regclass('"DeliveryOrder"')`,
              [migrator.processID],
            ),
            0,
          );
          assert.deepEqual(await portalObjects(reader), {
            table: '"CourierPortalRevision"',
            attemptNo: 1,
            functions: 0,
            triggers: 0,
            notifyingFunctions: 0,
          });
          // A hot-table writer holds Courier during the trigger migration: the
          // LAST trigger cannot take its lock. Readers pass meanwhile, writers
          // of the tables already locked wait at most their own lock_timeout,
          // and the whole trigger migration rolls back after its 5 s.
          await holder.query("BEGIN");
          await holder.query(
            `UPDATE "Courier" SET phone='0000' WHERE id='courier-a'`,
          );
          for (const statement of statements.slice(0, doIndex))
            await migrator.query(statement);
          const started = Date.now();
          const pending = migrator.query(statements[doIndex]).then(
            () => null,
            (error) => error,
          );
          await waitForLockWait(reader, migrator.processID);
          const locks = (
            await reader.query(
              `SELECT c.relname AS relation, l.mode, l.granted FROM pg_locks l JOIN pg_class c ON c.oid=l.relation WHERE l.pid=$1 AND c.relname IN ('DeliveryOrder', 'DeliveryRun', 'Bill', 'PublicOrderTicket', 'Courier') ORDER BY c.relname, l.mode`,
              [migrator.processID],
            )
          ).rows;
          assert.deepEqual(locks, [
            { relation: "Bill", mode: "ShareRowExclusiveLock", granted: true },
            {
              relation: "Courier",
              mode: "ShareRowExclusiveLock",
              granted: false,
            },
            {
              relation: "DeliveryOrder",
              mode: "ShareRowExclusiveLock",
              granted: true,
            },
            {
              relation: "DeliveryRun",
              mode: "ShareRowExclusiveLock",
              granted: true,
            },
            {
              relation: "PublicOrderTicket",
              mode: "ShareRowExclusiveLock",
              granted: true,
            },
          ]);
          await reader.query("SET lock_timeout='150ms'");
          for (const table of [
            "DeliveryOrder",
            "DeliveryRun",
            "Bill",
            "PublicOrderTicket",
          ])
            assert.ok(
              (await scalar(
                reader,
                `SELECT count(*)::int AS n FROM "${table}"`,
              )) > 0,
              `${table} readable while the trigger migration waits`,
            );
          assert.equal(
            await scalar(
              reader,
              `SELECT max("attemptNo")::int AS n FROM "DeliveryOrder"`,
            ),
            0,
          );
          await reader.query("SET lock_timeout=0");
          await writer.query("SET lock_timeout='150ms'");
          await rejectsSql(
            writer,
            `UPDATE "DeliveryOrder" SET "etaMinutes"=5 WHERE id='delivery-free'`,
            "55P03",
          );
          await writer.query("SET lock_timeout=0");
          const failure = await pending;
          const waitedMs = Date.now() - started;
          assert.equal(failure?.code, "55P03");
          assert.ok(waitedMs >= 4500 && waitedMs < 15000);
          await migrator.query("ROLLBACK");
          await holder.query("COMMIT");
          // Functions and triggers rolled back; the committed column and
          // table of migration 1 stay (they are additive and unread by N-1).
          assert.deepEqual(await portalObjects(reader), {
            table: '"CourierPortalRevision"',
            attemptNo: 1,
            functions: 0,
            triggers: 0,
            notifyingFunctions: 0,
          });
          await reader.query(N1_DELIVERY_INSERT, [
            "after-failure",
            "#D-40",
            "courier-a",
            null,
          ]);
          assert.deepEqual(await revisions(reader), {});
          assert.equal(
            await scalar(
              reader,
              `SELECT phone FROM "Courier" WHERE id='courier-a'`,
            ),
            "0000",
          );
          // Retrying the trigger migration after the writer is gone succeeds.
          await migrator.query(sql.courierPortalTriggers);
          assert.deepEqual(await portalObjects(reader), {
            table: '"CourierPortalRevision"',
            attemptNo: 1,
            functions: 6,
            triggers: 10,
            notifyingFunctions: 0,
          });
          await reader.query(
            `UPDATE "DeliveryOrder" SET "routeSeq"=4 WHERE id='after-failure'`,
          );
          assert.deepEqual(await revisions(reader), { "courier-a": 1 });
          v3.portal.failure = {
            statementsExecutedSeparately: true,
            singleTransactionEnvelopePerMigration: true,
            columnMigrationCommittedBeforeTriggerMigration: true,
            migratorHeldNoDeliveryOrderLockAfterColumnMigration: true,
            failedStatementRule: "do-block",
            waitingOn: "Courier",
            heldWhileWaiting: {
              mode: "ShareRowExclusiveLock",
              relations: [
                "Bill",
                "DeliveryOrder",
                "DeliveryRun",
                "PublicOrderTicket",
              ],
            },
            readersOfLockedTablesPassedWithLockTimeoutMs: 150,
            deliveryOrderWriterRefusedSqlstate: "55P03",
            sqlstate: "55P03",
            migrationLockTimeoutMs: 5000,
            observedWaitMs: Math.round(waitedMs / 100) * 100,
            triggerMigrationRolledBackColumnAndTableKept: true,
            n1WriterAfterFailure: true,
            retryAfterFailureApplied: true,
          };
        } finally {
          await release([migrator, holder, reader, writer]);
        }
      },
    );
    await check(
      "courier-portal-revision-split-column-migration-commits-alone-and-lock-timeouts-bound-deploy",
      async () => {
        // The column migration's own lock wait: a long reader holds
        // DeliveryOrder, ADD COLUMN queues for ACCESS EXCLUSIVE, new readers
        // queue behind it for at most the 5 s lock_timeout, then nothing
        // changed at all.
        const [migrator, holder, reader] = await freshN1(
          "portal_column_lock",
          3,
        );
        let columnWaitMs;
        try {
          const statements = splitSqlStatements(sql.courierPortal);
          const addIndex = statements.findIndex(
            (statement) => classifyStatement(statement).rule === "add-column",
          );
          assert.equal(addIndex, statements.length - 2);
          await holder.query("BEGIN");
          await holder.query(`SELECT count(*) FROM "DeliveryOrder"`);
          for (const statement of statements.slice(0, addIndex))
            await migrator.query(statement);
          const started = Date.now();
          const pending = migrator.query(statements[addIndex]).then(
            () => null,
            (error) => error,
          );
          await waitForLockWait(reader, migrator.processID);
          await reader.query("SET lock_timeout='150ms'");
          await rejectsSql(
            reader,
            `SELECT count(*) FROM "DeliveryOrder"`,
            "55P03",
          );
          await reader.query("SET lock_timeout=0");
          const failure = await pending;
          columnWaitMs = Date.now() - started;
          assert.equal(failure?.code, "55P03");
          assert.ok(columnWaitMs >= 4500 && columnWaitMs < 15000);
          await migrator.query("ROLLBACK");
          await holder.query("COMMIT");
          assert.deepEqual(await portalObjects(reader), {
            table: null,
            attemptNo: 0,
            functions: 0,
            triggers: 0,
            notifyingFunctions: 0,
          });
          await migrator.query(sql.courierPortal);
          assert.equal(
            (await portalObjects(reader)).attemptNo,
            1,
            "retry after the reader is gone",
          );
        } finally {
          await release([migrator, holder, reader]);
        }
        // The real deploy: a writer holds Courier. prisma migrate deploy
        // records the column migration as finished, fails the trigger
        // migration on lock_timeout and stops before the receipt ones; it
        // refuses to continue until the operator marks it rolled back, and
        // the retry applies the rest.
        const [client, holderDeploy] = await freshN1("portal_split_deploy", 2);
        try {
          const names = (await readdir(migrationsRoot, { withFileTypes: true }))
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name)
            .sort();
          const path = join(directory, "split-migrations");
          await copyMigrations(names, path);
          const v3Rows = async () =>
            (
              await client.query(
                `SELECT migration_name AS name, checksum, finished_at IS NOT NULL AS finished, rolled_back_at IS NOT NULL AS "rolledBack" FROM "_prisma_migrations" WHERE migration_name >= $1 ORDER BY migration_name, started_at`,
                [ENTREGAS_V3_FIRST],
              )
            ).rows;
          await holderDeploy.query("BEGIN");
          await holderDeploy.query(
            `UPDATE "Courier" SET phone='1111' WHERE id='courier-b'`,
          );
          const firstExit = await prismaMigrate(
            ["deploy"],
            path,
            "portal_split_deploy",
          );
          await holderDeploy.query("COMMIT");
          assert.notEqual(firstExit, 0);
          assert.deepEqual(await v3Rows(), [
            {
              name: MIGRATIONS.courierPortal,
              checksum: proof.migrations.courierPortal.fileSha256,
              finished: true,
              rolledBack: false,
            },
            {
              name: MIGRATIONS.courierPortalTriggers,
              checksum: proof.migrations.courierPortalTriggers.fileSha256,
              finished: false,
              rolledBack: false,
            },
          ]);
          assert.deepEqual(await portalObjects(client), {
            table: '"CourierPortalRevision"',
            attemptNo: 1,
            functions: 0,
            triggers: 0,
            notifyingFunctions: 0,
          });
          assert.equal(
            await scalar(
              client,
              `SELECT to_regclass('"DeliveryRunReceiptRevision"')::text AS found`,
            ),
            null,
          );
          const blockedExit = await prismaMigrate(
            ["deploy"],
            path,
            "portal_split_deploy",
          );
          assert.notEqual(blockedExit, 0, "a failed migration blocks deploy");
          assert.equal(
            await prismaMigrate(
              ["resolve", "--rolled-back", MIGRATIONS.courierPortalTriggers],
              path,
              "portal_split_deploy",
            ),
            0,
          );
          await prismaDeploy(path, "portal_split_deploy");
          const rows = await ledger(client);
          assert.deepEqual(
            rows.map((row) => row.migration_name),
            names,
          );
          for (const key of ENTREGAS_V3_KEYS)
            assert.equal(
              rows.find((row) => row.migration_name === MIGRATIONS[key])
                .checksum,
              proof.migrations[key].fileSha256,
            );
          assert.deepEqual(await portalObjects(client), {
            table: '"CourierPortalRevision"',
            attemptNo: 1,
            // 4.4: + courier_portal_delivery_incident_changed and its two
            // triggers on DeliveryIncident; 5.5: the two plan-revision
            // triggers of planoNoPortal (no function).
            functions: 7,
            triggers: 14,
            notifyingFunctions: 1,
          });
          // 3.6: the retry also applied the notify migration.
          assert.deepEqual(await notifyObjects(client), {
            bumpNotifies: true,
            linkFunction: 1,
            linkTriggers: LINK_TRIGGERS,
          });
          await prismaDeploy(path, "portal_split_deploy");
          assert.deepEqual(await ledger(client), rows);
          v3.boundaries.deployLockWindow = {
            split: [MIGRATIONS.courierPortal, MIGRATIONS.courierPortalTriggers],
            columnMigration: {
              holdsAccessExclusiveOnDeliveryOrderOnlyUntilItsOwnCommit: true,
              readersQueueBehindPendingAddColumnAtMostLockTimeoutMs: 5000,
              failureOnLockTimeoutChangesNothing: true,
              observedWaitMs: Math.round(columnWaitMs / 100) * 100,
            },
            triggerMigration: {
              lockMode: "ShareRowExclusiveLock",
              readersNeverBlocked: true,
              writersOfAlreadyLockedTablesWaitWhileItWaits: true,
              eachLockWaitBoundedByLockTimeoutMs: 5000,
              failureRollsBackFunctionsAndTriggersOnly: true,
            },
            prismaDeploy: {
              failedDeployRecordedColumnMigrationFinished: true,
              failedDeployStoppedBeforeReceiptMigrations: true,
              redeployBlockedUntilResolveRolledBack: true,
              retryAfterResolveAppliedRemainingMigrations: true,
              secondDeployNoop: true,
            },
          };
        } finally {
          await release([client, holderDeploy]);
        }
      },
    );
    // ===== ENTREGAS V3 3.6 (28/09/2026): the change channel's NOTIFY =====
    // `20260928090000_courier_portal_notify` replaces courier_portal_bump
    // (same upsert, same xmin filter, plus pg_notify only when it bumped) and
    // adds a plain AFTER row trigger on CourierRunToken that sends
    // `revoked:<linkId>`. Everything the listener hears is drained through the
    // committed sentinel of `listen`, so "nothing" is an observation.
    await check(
      "courier-portal-notify-only-after-commit-ids-only-never-on-rollback",
      async () => {
        const [client, writer, listener] = await freshN1("portal_notify", 3);
        try {
          await applyPortal(client);
          const drain = await listen(listener);
          // Before the notify migration the 3.1 trigger bumps in silence.
          await client.query(
            `UPDATE "DeliveryOrder" SET "routeSeq"=1 WHERE id='delivery-a1'`,
          );
          assert.deepEqual(await revisions(client), { "courier-a": 1 });
          assert.deepEqual(await drain(), []);
          assert.deepEqual(await notifyObjects(client), {
            bumpNotifies: false,
            linkFunction: 0,
            linkTriggers: [],
          });
          await client.query(sql.courierPortalNotify);
          assert.deepEqual(await notifyObjects(client), {
            bumpNotifies: true,
            linkFunction: 1,
            linkTriggers: LINK_TRIGGERS,
          });
          assert.deepEqual(await portalObjects(client), {
            table: '"CourierPortalRevision"',
            attemptNo: 1,
            functions: 6,
            triggers: 10,
            notifyingFunctions: 1,
          });
          // Installing sends nothing and bumps nothing.
          assert.deepEqual(await drain(), []);
          assert.deepEqual(await revisions(client), { "courier-a": 1 });
          const heard = [];
          const payload = (
            courier,
            revisionsNow,
            tenant = "tenant-a",
            branch = "branch-a",
          ) => `${tenant}:${branch}:${courier}:${revisionsNow[courier]}`;
          const expectNotified = async (label, action, expected) => {
            const before = await revisions(client);
            await action();
            const after = await revisions(client);
            const got = await drain();
            heard.push(...got);
            const wanted =
              typeof expected === "function"
                ? expected(after, before)
                : expected;
            assert.deepEqual(got, [...wanted].sort(), label);
            return { before, after };
          };
          // (1) Six writes in five tables, ONE transaction: nothing while it
          // is open (the listener's own sentinel commits meanwhile), exactly
          // one notification at COMMIT, carrying the revision it left.
          await writer.query("BEGIN");
          for (const statement of [
            `UPDATE "DeliveryOrder" SET "routeSeq" = 2 WHERE id = 'delivery-a1'`,
            `UPDATE "DeliveryOrder" SET "routeSeq" = 3 WHERE id = 'delivery-a2'`,
            `UPDATE "DeliveryRun" SET "changeFundCents" = 700 WHERE id = 'run-a'`,
            `UPDATE "Courier" SET name = 'Entregador A7' WHERE id = 'courier-a'`,
            `UPDATE "Bill" SET "paidCents" = 200 WHERE id = 'bill-a'`,
            `UPDATE "PublicOrderTicket" SET "customerNote" = 'portao verde' WHERE id = 'ticket-a'`,
          ])
            await writer.query(statement);
          assert.deepEqual(await drain(), [], "nothing before COMMIT");
          const commit = await expectNotified(
            "six-writes-one-commit",
            () => writer.query("COMMIT"),
            (after) => [payload("courier-a", after)],
          );
          assert.deepEqual(delta(commit.before, commit.after), {
            "courier-a": 1,
          });
          // (2) ROLLBACK: nothing, and no revision.
          await expectNotified(
            "rollback",
            async () => {
              await writer.query("BEGIN");
              await writer.query(
                `UPDATE "DeliveryOrder" SET status='DELIVERED', "deliveredAt"=now() WHERE id='delivery-a1'`,
              );
              await writer.query(
                `UPDATE "Courier" SET name='Entregador A9' WHERE id='courier-a'`,
              );
              await writer.query("ROLLBACK");
            },
            [],
          );
          // (3) A savepoint rolled back while the rest commits unobserved
          // columns: nothing.
          await expectNotified(
            "savepoint-rolled-back",
            async () => {
              await writer.query("BEGIN");
              await writer.query("SAVEPOINT stop");
              await writer.query(
                `UPDATE "DeliveryOrder" SET status='DELIVERED' WHERE id='delivery-b1'`,
              );
              await writer.query("ROLLBACK TO SAVEPOINT stop");
              await writer.query(
                `UPDATE "DeliveryOrder" SET "etaMinutes"=12 WHERE id='delivery-b1'`,
              );
              await writer.query("COMMIT");
            },
            [],
          );
          // (4) A savepoint RELEASED keeps its event: one notification.
          await expectNotified(
            "savepoint-released",
            async () => {
              await writer.query("BEGIN");
              await writer.query("SAVEPOINT keep");
              await writer.query(
                `UPDATE "DeliveryOrder" SET "routeSeq"=5 WHERE id='delivery-b1'`,
              );
              await writer.query("RELEASE SAVEPOINT keep");
              await writer.query("COMMIT");
            },
            (after) => [payload("courier-b", after)],
          );
          // (5) Reassign: both couriers, once each.
          await expectNotified(
            "reassign",
            () =>
              client.query(
                `UPDATE "DeliveryOrder" SET "courierId"='courier-c' WHERE id='delivery-a2'`,
              ),
            (after) => [
              payload("courier-a", after),
              payload("courier-c", after),
            ],
          );
          // (6) Another tenant: its own ids, nothing of tenant-a.
          await expectNotified(
            "other-tenant",
            () =>
              client.query(
                `UPDATE "Courier" SET name='Entregador X2' WHERE id='courier-x'`,
              ),
            (after) => [payload("courier-x", after, "tenant-b", "branch-b")],
          );
          // (7) An N-1 writer (column list without attemptNo) notifies too.
          await expectNotified(
            "n1-writer",
            () =>
              client.query(N1_DELIVERY_INSERT, [
                "notify-n1",
                "#D-70",
                "courier-b",
                null,
              ]),
            (after) => [payload("courier-b", after)],
          );
          // (8) V3-SYN09 silence: GPS, presence, tracking, trace, same-value
          // write, dine-in bill and a counter bill without delivery.
          await expectNotified(
            "silent-writes",
            async () => {
              await client.query(
                `UPDATE "CourierRunToken" SET "lastLatitude"=-23.52, "lastLongitude"=-46.62, "lastPositionAt"=now(), "lastSeenAt"=now(), "trackingEnabled"=true, "trackingConsentVersion"='v2', "trackingConsentAt"=now(), "updatedAt"=now() WHERE id='token-a'`,
              );
              await client.query(
                `UPDATE "CourierDeliveryTrace" SET outbound='[[-46.6,-23.5]]', "updatedAt"=now() WHERE id='trace-a1'`,
              );
              await client.query(
                `UPDATE "DeliveryOrder" SET status=status, "updatedAt"=now() WHERE id='delivery-a1'`,
              );
              await client.query(
                `UPDATE "Bill" SET "paidCents"="paidCents"+1 WHERE id='bill-table'`,
              );
              await client.query(
                `UPDATE "Bill" SET "paidCents"="paidCents"+1 WHERE id='bill-counter'`,
              );
            },
            [],
          );
          // (9) V3-SYN07: the link's validity wakes whoever waits on it, with
          // `revoked:<linkId>`, and never moves a revision. Rolled back or
          // same-value: nothing.
          const revoked = await expectNotified(
            "link-revoked",
            () =>
              client.query(
                `UPDATE "CourierRunToken" SET "revokedAt"=now(), "revokedBy"='fixture' WHERE id='token-a'`,
              ),
            ["revoked:token-a"],
          );
          assert.deepEqual(revoked.after, revoked.before);
          await expectNotified(
            "link-revocation-rolled-back",
            async () => {
              await writer.query("BEGIN");
              await writer.query(
                `UPDATE "CourierRunToken" SET "revokedAt"=NULL WHERE id='token-a'`,
              );
              await writer.query("ROLLBACK");
            },
            [],
          );
          await expectNotified(
            "link-same-value",
            () =>
              client.query(
                `UPDATE "CourierRunToken" SET "revokedAt"="revokedAt", "expiresAt"="expiresAt" WHERE id='token-a'`,
              ),
            [],
          );
          await expectNotified(
            "link-expiry-moved",
            () =>
              client.query(
                `UPDATE "CourierRunToken" SET "expiresAt"=now() - interval '1 minute' WHERE id='token-a'`,
              ),
            ["revoked:token-a"],
          );
          const deleted = await expectNotified(
            "link-deleted",
            () =>
              client.query(`DELETE FROM "CourierRunToken" WHERE id='token-a'`),
            ["revoked:token-a"],
          );
          assert.deepEqual(deleted.after, deleted.before);
          // (10) Deactivation wakes through the revision (3.1 Courier trigger).
          await expectNotified(
            "courier-deactivated",
            () =>
              client.query(
                `UPDATE "Courier" SET "isActive"=false WHERE id='courier-b'`,
              ),
            (after) => [payload("courier-b", after)],
          );
          // Ids and a revision only — never a row's content.
          assert.ok(heard.length >= 10);
          for (const message of heard) {
            assert.match(message, IDS_ONLY);
            for (const text of [
              "Cliente sintetico",
              "Rua sintetica",
              "token-hash-a",
              "tracking-hash-a",
              "portao",
              "Entregador",
            ])
              assert.ok(!message.includes(text), message);
          }
          v3.notify = {
            migration: MIGRATIONS.courierPortalNotify,
            installSendsNothingAndBumpsNothing: true,
            bumpBeforeMigrationSilent: true,
            notificationsWhileWriterOpen: 0,
            sixWritesOneTransactionNotifications: 1,
            notificationRevisionEqualsCommittedRevision: true,
            rolledBackTransactionNotifications: 0,
            rolledBackSavepointNotifications: 0,
            releasedSavepointNotifications: 1,
            reassignNotifiesBothCouriers: true,
            otherTenantCarriesOwnIds: true,
            n1WriterNotifies: true,
            silentWrites: [
              "gps-presence-tracking",
              "trace",
              "same-value-projection-write",
              "dine-in-bill",
              "counter-bill-without-delivery",
            ],
            linkRevokedNotifies: "revoked:<linkId>",
            linkExpiryMovedNotifies: true,
            linkDeletedNotifies: true,
            linkRevocationRolledBackNotifications: 0,
            linkSameValueNotifications: 0,
            linkNotificationsMoveNoRevision: true,
            courierDeactivationNotifiesThroughRevision: true,
            payloadsObserved: heard.length,
            payloadShape: "tenant:branch:courier:revision | revoked:linkId",
            idsOnly: true,
          };
        } finally {
          await release([client, writer, listener]);
        }
      },
    );
    await check(
      "courier-portal-notify-idempotent-rerun-and-lock-timeout-rollback",
      async () => {
        const [client, listener] = await freshN1("portal_notify_rerun", 2);
        try {
          await applyPortal(client);
          await client.query(sql.courierPortalNotify);
          await client.query(
            `UPDATE "DeliveryOrder" SET "routeSeq"=3 WHERE id='delivery-a1'`,
          );
          const catalog = async () => ({
            triggers: (
              await client.query(
                `SELECT t.oid::int AS oid, t.tgname AS name, pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgrelid = to_regclass('"CourierRunToken"') ORDER BY t.tgname`,
              )
            ).rows,
            functions: (
              await client.query(
                `SELECT p.oid::int AS oid, p.proname AS name, md5(pg_get_functiondef(p.oid)) AS definition FROM pg_proc p WHERE p.proname IN ('courier_portal_bump', 'courier_link_revoked_notify') ORDER BY p.proname`,
              )
            ).rows,
            portalTriggers: (
              await client.query(
                `SELECT t.oid::int AS oid FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname LIKE '%\\_courier\\_portal\\_%' ORDER BY t.oid`,
              )
            ).rows,
            revisions: await revisions(client),
          });
          const drain = await listen(listener);
          const installed = await catalog();
          assert.equal(installed.triggers.length, 2);
          assert.equal(installed.functions.length, 2);
          assert.equal(installed.portalTriggers.length, 10);
          await client.query(sql.courierPortalNotify);
          for (const statement of splitSqlStatements(sql.courierPortalNotify))
            await client.query(statement);
          assert.deepEqual(await catalog(), installed);
          assert.deepEqual(await drain(), []);
          v3.notify.rerun = {
            wholeFileAndStatementByStatementRerunsAreNoop: true,
            triggerOidsAndDefinitionsUnchanged: true,
            functionOidsAndDefinitionsUnchanged: true,
            revisionsUnchanged: true,
            notificationsSent: 0,
          };
        } finally {
          await release([client, listener]);
        }
        const [migrator, holder, reader, writer, listenerB] = await freshN1(
          "portal_notify_failure",
          5,
        );
        try {
          await applyPortal(migrator);
          const statements = splitSqlStatements(sql.courierPortalNotify);
          const rules = statements.map(
            (statement) => classifyStatement(statement).rule,
          );
          assert.deepEqual(rules, [
            "transaction-control",
            "session-setting",
            "session-setting",
            "function-or-procedure",
            "function-or-procedure",
            "do-block",
            "transaction-control",
          ]);
          assert.deepEqual(statements.slice(1, 3), [
            "SET LOCAL lock_timeout = '5s'",
            "SET LOCAL statement_timeout = '60s'",
          ]);
          const bumpDefinition = () =>
            scalar(
              reader,
              `SELECT md5(pg_get_functiondef('courier_portal_bump(text,text,text)'::regprocedure)) AS d`,
            );
          const silentBump = await bumpDefinition();
          const drain = await listen(listenerB);
          // A link writer holds CourierRunToken: the trigger block cannot take
          // its SHARE ROW EXCLUSIVE lock.
          await holder.query("BEGIN");
          await holder.query(
            `UPDATE "CourierRunToken" SET "lastSeenAt"=now() WHERE id='token-a'`,
          );
          const doIndex = rules.indexOf("do-block");
          for (const statement of statements.slice(0, doIndex))
            await migrator.query(statement);
          const started = Date.now();
          const pending = migrator.query(statements[doIndex]).then(
            () => null,
            (error) => error,
          );
          await waitForLockWait(reader, migrator.processID);
          const locks = (
            await reader.query(
              `SELECT c.relname AS relation, l.mode, l.granted FROM pg_locks l JOIN pg_class c ON c.oid=l.relation WHERE l.pid=$1 AND c.relname IN ('CourierRunToken', 'CourierPortalRevision', 'DeliveryOrder', 'DeliveryRun', 'Bill', 'PublicOrderTicket', 'Courier') ORDER BY c.relname, l.mode`,
              [migrator.processID],
            )
          ).rows;
          assert.deepEqual(locks, [
            {
              relation: "CourierRunToken",
              mode: "ShareRowExclusiveLock",
              granted: false,
            },
          ]);
          // The portal guard's read passes while the migration waits.
          await reader.query("SET lock_timeout='150ms'");
          assert.equal(
            await scalar(
              reader,
              `SELECT count(*)::int AS n FROM "CourierRunToken"`,
            ),
            1,
          );
          await reader.query("SET lock_timeout=0");
          // A NEW link write (no row conflict) queues behind the migration
          // and is refused by its own lock_timeout.
          await writer.query("SET lock_timeout='150ms'");
          await rejectsSql(
            writer,
            `INSERT INTO "CourierRunToken" (id, "tenantId", "branchId", "courierId", "tokenHash", "expiresAt", "updatedAt") VALUES ('token-b', 'tenant-a', 'branch-a', 'courier-b', 'token-hash-b', now() + interval '1 day', now())`,
            "55P03",
          );
          // Portal writes keep the COMMITTED (silent) bump: the replaced
          // function is invisible until the migration commits.
          await writer.query("SET lock_timeout='1s'");
          await writer.query(
            `UPDATE "DeliveryOrder" SET "routeSeq"=9 WHERE id='delivery-a1'`,
          );
          await writer.query("SET lock_timeout=0");
          assert.deepEqual(await revisions(writer), { "courier-a": 1 });
          assert.deepEqual(await drain(), []);
          const failure = await pending;
          const waitedMs = Date.now() - started;
          assert.equal(failure?.code, "55P03");
          assert.ok(waitedMs >= 4500 && waitedMs < 15000);
          await migrator.query("ROLLBACK");
          await holder.query("COMMIT");
          // All of it rolled back: the 3.1 bump byte for byte, no link
          // function, no link trigger.
          assert.deepEqual(await notifyObjects(reader), {
            bumpNotifies: false,
            linkFunction: 0,
            linkTriggers: [],
          });
          assert.equal(await bumpDefinition(), silentBump);
          // The retry after the writer is gone applies everything.
          await migrator.query(sql.courierPortalNotify);
          assert.deepEqual(await notifyObjects(reader), {
            bumpNotifies: true,
            linkFunction: 1,
            linkTriggers: LINK_TRIGGERS,
          });
          await writer.query(
            `UPDATE "DeliveryOrder" SET "routeSeq"=10 WHERE id='delivery-a1'`,
          );
          assert.deepEqual(await drain(), ["tenant-a:branch-a:courier-a:2"]);
          v3.notify.failure = {
            statementRules: rules,
            singleTransactionEnvelope: true,
            waitingOn: "CourierRunToken",
            lockMode: "ShareRowExclusiveLock",
            otherPortalTablesLockedWhileWaiting: 0,
            linkReadersPassedWithLockTimeoutMs: 150,
            newLinkWriterRefusedSqlstate: "55P03",
            portalWritersKeepCommittedSilentBumpWhileWaiting: true,
            sqlstate: "55P03",
            migrationLockTimeoutMs: 5000,
            observedWaitMs: Math.round(waitedMs / 100) * 100,
            rollbackRestoresPreviousBumpDefinition: true,
            retryAfterFailureApplied: true,
          };
        } finally {
          await release([migrator, holder, reader, writer, listenerB]);
        }
      },
    );
    await check(
      "recibo-da-corrida-append-only-constraints-fk-and-old-writers",
      async () => {
        const [client, other, listener] = await freshN1("receipt", 3);
        try {
          await applyPortal(client);
          const runs = async () =>
            (
              await client.query(
                `SELECT to_jsonb(r) AS row FROM "DeliveryRun" r ORDER BY id`,
              )
            ).rows.map((row) => row.row);
          const runsBefore = await runs();
          await client.query(sql.receipt);
          const runsAfter = await runs();
          assert.ok(runsAfter.every((row) => row.receiptSeq === 0));
          assert.deepEqual(
            runsAfter.map((row) =>
              Object.fromEntries(
                Object.entries(row).filter(([key]) => key !== "receiptSeq"),
              ),
            ),
            runsBefore,
          );
          await client.query(
            `INSERT INTO "DeliveryRun" (id, "tenantId", "branchId", "courierId", "dispatchedAt", "updatedAt") VALUES ('run-n1', 'tenant-a', 'branch-a', 'courier-c', now(), now())`,
          );
          assert.equal(
            await scalar(
              client,
              `SELECT "receiptSeq" FROM "DeliveryRun" WHERE id='run-n1'`,
            ),
            0,
          );
          await client.query(
            `UPDATE "DeliveryRun" SET "returnedAt"=now(), "updatedAt"=now() WHERE id='run-n1'`,
          );
          await rejectsSql(
            client,
            `UPDATE "DeliveryRun" SET "receiptSeq"=-1 WHERE id='run-n1'`,
            "23514",
          );
          const drain = await listen(listener);
          const portalBefore = await revisions(client);
          await client.query(
            `UPDATE "DeliveryRun" SET "receiptSeq"=4 WHERE id='run-a'`,
          );
          assert.deepEqual(await revisions(client), portalBefore);
          assert.deepEqual(await drain(), []);
          const insertRevision = insertReceiptRevision;
          const none = receiptNone;
          const refused = async (id, patch, code, constraint) =>
            assert.rejects(
              insertRevision(client, id, patch),
              (error) => error.code === code && error.constraint === constraint,
              `${id} must fail ${code} on ${constraint}`,
            );
          await seedReceiptChain(client);
          const checks = [
            ["seq-zero", { seq: 0 }, "seq_check"],
            [
              "first-with-predecessor",
              { runId: "run-b", seq: 1, supersedesId: "rev-1" },
              "seq_check",
            ],
            [
              "later-without-predecessor",
              { runId: "run-b", seq: 2, supersedesId: null },
              "seq_check",
            ],
            ["unknown-kind", { kind: "REFUND" }, "kind_check"],
            ["collect-command-mismatch", { commandId: "other" }, "kind_check"],
            [
              "settlement-command-mismatch",
              { kind: "SETTLEMENT", commandId: "other" },
              "kind_check",
            ],
            [
              "unknown-settlement",
              { settlement: "PARTIAL" },
              "settlement_check",
            ],
            [
              "pending-without-reason",
              { settlement: "PENDING" },
              "settlement_check",
            ],
            [
              "settled-with-reason",
              { settlementPendingReason: "motivo" },
              "settlement_check",
            ],
            ["unknown-count", { countKind: "GUESSED" }, "count_check"],
            ["none-with-counted", { countKind: "NONE" }, "count_check"],
            [
              "counted-without-value",
              { countedCashCents: null, differenceCents: null },
              "count_check",
            ],
            [
              "difference-without-count",
              { ...none, differenceCents: 5 },
              "count_check",
            ],
            ["difference-adjusted", { differenceCents: 10 }, "count_check"],
            ["blank-reason", { countReason: "   " }, "count_check"],
            ["long-reason", { countReason: "x".repeat(301) }, "count_check"],
            ["negative-cash-sales", { cashSalesCents: -1 }, "money_check"],
            ["negative-prepaid", { prepaidCents: -1 }, "money_check"],
            ["negative-electronic", { electronicCents: -1 }, "money_check"],
            ["negative-not-received", { notReceivedCents: -1 }, "money_check"],
            ["negative-change-fund", { changeFundCents: -1 }, "money_check"],
            [
              "negative-expected",
              { expectedCashCents: -1, differenceCents: 991 },
              "money_check",
            ],
            [
              "negative-counted",
              { countedCashCents: -1, differenceCents: -1001 },
              "money_check",
            ],
            ["body-array", { body: [2] }, "body_check"],
            ["body-schema-1", { body: { schema: 1 } }, "body_check"],
            ["no-cash-register-list", { cashRegisterIds: null }, "body_check"],
          ];
          for (const [label, patch, constraint] of checks)
            await refused(
              `invalid-${label}`,
              { seq: 10, supersedesId: "rev-4", ...patch },
              "23514",
              `DeliveryRunReceiptRevision_${constraint}`,
            );
          await refused(
            "duplicate-seq",
            { seq: 4, supersedesId: "rev-3", kind: "COUNT_CORRECTION" },
            "23505",
            "DeliveryRunReceiptRevision_run_seq_key",
          );
          await refused(
            "duplicate-command",
            {
              seq: 5,
              supersedesId: "rev-4",
              kind: "STOP_CLOSURE",
              commandId: "rev-1",
            },
            "23505",
            "DeliveryRunReceiptRevision_commandId_key",
          );
          await refused(
            "foreign-run",
            { runId: "run-x" },
            "23503",
            "DeliveryRunReceiptRevision_tenantId_branchId_runId_fkey",
          );
          await refused(
            "missing-run",
            { runId: "run-missing" },
            "23503",
            "DeliveryRunReceiptRevision_tenantId_branchId_runId_fkey",
          );
          // Append-only: statement-level refusal, even when no row matches.
          for (const statement of [
            `UPDATE "DeliveryRunReceiptRevision" SET "countReason"='reescrito'`,
            `UPDATE "DeliveryRunReceiptRevision" SET "countReason"='reescrito' WHERE false`,
            `DELETE FROM "DeliveryRunReceiptRevision"`,
            `DELETE FROM "DeliveryRunReceiptRevision" WHERE false`,
            `TRUNCATE "DeliveryRunReceiptRevision"`,
          ])
            await assert.rejects(
              client.query(statement),
              (error) =>
                error.code === "55000" &&
                error.message === "DeliveryRunReceiptRevision is append-only",
              statement,
            );
          assert.equal(
            await scalar(
              client,
              `SELECT tgtype::int AS type FROM pg_trigger WHERE tgname='DeliveryRunReceiptRevision_append_only'`,
            ),
            2 + 8 + 16 + 32,
            "BEFORE, statement-level, UPDATE|DELETE|TRUNCATE, never INSERT",
          );
          // RESTRICT: a run (or tenant) with a receipt cannot disappear, and
          // ON UPDATE CASCADE of the run key is refused by the append-only
          // trigger, so the receipt never silently changes its run.
          await client.query(
            `INSERT INTO "DeliveryRun" (id, "tenantId", "branchId", "courierId", "dispatchedAt", "updatedAt") VALUES ('run-receipt', 'tenant-a', 'branch-a', 'courier-c', now(), now()), ('run-empty', 'tenant-a', 'branch-a', 'courier-c', now(), now())`,
          );
          await insertRevision(client, "rev-run-receipt", {
            runId: "run-receipt",
          });
          await assert.rejects(
            client.query(`DELETE FROM "DeliveryRun" WHERE id='run-receipt'`),
            (error) =>
              error.code === "23001" &&
              error.constraint ===
                "DeliveryRunReceiptRevision_tenantId_branchId_runId_fkey",
          );
          await client.query(`DELETE FROM "DeliveryRun" WHERE id='run-empty'`);
          await rejectsSql(
            client,
            `UPDATE "DeliveryRun" SET id='run-receipt-renamed' WHERE id='run-receipt'`,
            "55000",
          );
          const tenantDelete = await client
            .query(`DELETE FROM "Tenant" WHERE id='tenant-a'`)
            .then(
              () => "DELETED",
              (error) => error.code,
            );
          assert.ok(["23001", "23503", "55000"].includes(tenantDelete));
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM "Tenant" WHERE id='tenant-a'`,
            ),
            1,
          );
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM "DeliveryRunReceiptRevision" WHERE "runId"='run-receipt'`,
            ),
            1,
          );
          const constraints = (
            await client.query(
              `SELECT conname, convalidated, pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='"DeliveryRunReceiptRevision"'::regclass AND contype IN ('c', 'f') ORDER BY conname`,
            )
          ).rows;
          assert.equal(constraints.length, 8);
          assert.ok(constraints.every((row) => row.convalidated));
          assert.ok(
            constraints
              .filter((row) => row.conname.endsWith("_fkey"))
              .every((row) =>
                /ON UPDATE CASCADE ON DELETE RESTRICT$/.test(row.definition),
              ),
          );
          // The revision is written in the transaction of the money fact:
          // a failure after it reverts the fact, the pointer and the row.
          const seqBefore = await scalar(
            client,
            `SELECT "receiptSeq" FROM "DeliveryRun" WHERE id='run-a'`,
          );
          await client.query("BEGIN");
          await client.query(
            `UPDATE "DeliveryRun" SET "receiptSeq"=5, "collectedCashCents"=1234 WHERE id='run-a'`,
          );
          await insertRevision(client, "rev-5", {
            seq: 5,
            supersedesId: "rev-4",
            kind: "COUNT_CORRECTION",
          });
          await assert.rejects(
            insertRevision(client, "rev-5-copy", {
              seq: 5,
              supersedesId: "rev-4",
              kind: "COUNT_CORRECTION",
            }),
            (error) => error.code === "23505",
          );
          await client.query("ROLLBACK");
          assert.equal(
            await scalar(
              client,
              `SELECT "receiptSeq" FROM "DeliveryRun" WHERE id='run-a'`,
            ),
            seqBefore,
          );
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM "DeliveryRunReceiptRevision" WHERE seq=5`,
            ),
            0,
          );
          // Two concurrent writers of the same seq: the second waits, then
          // fails; only one revision survives.
          await client.query("BEGIN");
          await insertRevision(client, "rev-5", {
            seq: 5,
            supersedesId: "rev-4",
            kind: "COUNT_CORRECTION",
          });
          const competing = insertRevision(other, "rev-5-competing", {
            seq: 5,
            supersedesId: "rev-4",
            kind: "COUNT_CORRECTION",
          }).then(
            () => null,
            (error) => error,
          );
          await waitForLockWait(listener, other.processID);
          await client.query("COMMIT");
          assert.equal((await competing)?.code, "23505");
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM "DeliveryRunReceiptRevision" WHERE seq=5 AND "runId"='run-a'`,
            ),
            1,
          );
          // Not idempotent by design: a replay fails on the first DDL and
          // leaves every receipt row in place.
          const rowsBefore = await scalar(
            client,
            `SELECT count(*)::int AS n FROM "DeliveryRunReceiptRevision"`,
          );
          await rejectsSql(client, sql.receipt, "42701");
          await client.query("ROLLBACK");
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM "DeliveryRunReceiptRevision"`,
            ),
            rowsBefore,
          );
          v3.receipt = {
            existingRunsUnchangedExceptReceiptSeqDefault: true,
            receiptSeqForExistingRunsAndN1Writers: 0,
            receiptSeqIsNotPortalProjection: true,
            validRevisionKinds: 4,
            nullCommandIdsAllowedForStopKinds: true,
            checkViolationsRefusedByNamedConstraint: checks.length,
            uniqueSeqAndCommandId: true,
            foreignScopeAndMissingRunRefused: true,
            updateDeleteTruncateRefusedSqlstate: "55000",
            refusedEvenWhenNoRowMatches: true,
            runWithReceiptDeleteRefusedSqlstate: "23001",
            runKeyUpdateCascadeRefusedByAppendOnly: true,
            tenantDeleteRefusedSqlstate: tenantDelete,
            allConstraintsValidated: constraints.length,
            factAndRevisionRollBackTogether: true,
            concurrentSameSeqSecondWaitsThenFails: true,
            replayFailsClosedSqlstate: "42701",
          };
        } finally {
          await release([client, other, listener]);
        }
      },
    );
    await check(
      "recibo-da-corrida-null-shapes-refused-by-named-checks-and-write-path-shapes-accepted",
      async () => {
        const [client] = await freshN1("receipt_null", 1);
        try {
          await applyPortal(client);
          await client.query(sql.receipt);
          await seedReceiptChain(client);
          // Three-valued logic: a CHECK that evaluates to NULL passes. Each
          // shape below would evaluate to NULL without the explicit IS NOT
          // NULL terms; every one must be refused by the CHECK that names it.
          const nullShapes = [
            [
              "collect-null-command-id",
              { kind: "COLLECT", commandId: null },
              "kind_check",
            ],
            [
              "settlement-null-command-id",
              { kind: "SETTLEMENT", commandId: null },
              "kind_check",
            ],
            [
              "count-correction-null-command-id",
              {
                kind: "COUNT_CORRECTION",
                countKind: "CORRECTED",
                commandId: null,
              },
              "kind_check",
            ],
            [
              "counted-and-expected-null-difference",
              { differenceCents: null },
              "count_check",
            ],
            [
              "counted-null-expected-any-difference",
              { expectedCashCents: null },
              "count_check",
            ],
            [
              "counted-null-expected-null-difference",
              { expectedCashCents: null, differenceCents: null },
              "count_check",
            ],
            ["body-object-without-schema", { body: {} }, "body_check"],
            ["body-schema-null", { body: { schema: null } }, "body_check"],
          ];
          for (const [label, patch, constraint] of nullShapes)
            await assert.rejects(
              insertReceiptRevision(client, `null-${label}`, {
                seq: 20,
                supersedesId: "rev-4",
                ...patch,
              }),
              (error) =>
                error.code === "23514" &&
                error.constraint === `DeliveryRunReceiptRevision_${constraint}`,
              `${label} must fail on ${constraint}`,
            );
          // Every shape the write paths produce (delivery-run.service.ts
          // executeCollect, delivery-run-receipt-revisions.ts closure and the
          // design of the 6.5 correction) stays valid. Each row is inserted
          // inside a savepoint and rolled back, at the same seq.
          const writePathShapes = {
            "collect-counted": {},
            "collect-confirmed-expected": {
              countKind: "CONFIRMED_EXPECTED",
              countedCashCents: 1000,
              differenceCents: 0,
              countReason: null,
            },
            "collect-not-applicable": {
              countKind: "NOT_APPLICABLE",
              expectedCashCents: 0,
              countedCashCents: null,
              differenceCents: null,
              countReason: null,
              cashSalesCents: 0,
              cashRegisterIds: [],
            },
            "collect-pending": {
              settlement: "PENDING",
              settlementPendingReason: "CASH_REGISTER_CLOSED",
              countKind: "CONFIRMED_EXPECTED",
              countedCashCents: 1000,
              differenceCents: 0,
              countReason: null,
              cashRegisterIds: [],
            },
            "settlement-carried": { kind: "SETTLEMENT", countKind: "CARRIED" },
            "settlement-not-applicable": {
              kind: "SETTLEMENT",
              countKind: "NOT_APPLICABLE",
              expectedCashCents: 0,
              countedCashCents: null,
              differenceCents: null,
              countReason: null,
            },
            "stop-settlement-carried-unit-command": {
              kind: "STOP_SETTLEMENT",
              commandId: "unit-settle-key-1",
              countKind: "CARRIED",
            },
            "stop-settlement-none-no-command": {
              kind: "STOP_SETTLEMENT",
              commandId: null,
              ...receiptNone,
            },
            "stop-settlement-not-applicable-no-command": {
              kind: "STOP_SETTLEMENT",
              commandId: null,
              ...receiptNone,
              countKind: "NOT_APPLICABLE",
              expectedCashCents: 0,
            },
            "stop-closure-none-no-command": {
              kind: "STOP_CLOSURE",
              commandId: null,
              ...receiptNone,
              expectedCashCents: 1500,
            },
            "stop-closure-none-unit-command": {
              kind: "STOP_CLOSURE",
              commandId: "unit-settle-key-2",
              ...receiptNone,
            },
            "count-correction-corrected": {
              kind: "COUNT_CORRECTION",
              countKind: "CORRECTED",
              countedCashCents: 1000,
              differenceCents: 0,
              countReason: "recontado",
            },
          };
          await client.query("BEGIN");
          for (const [label, patch] of Object.entries(writePathShapes)) {
            await client.query("SAVEPOINT shape");
            await insertReceiptRevision(client, `shape-${label}`, {
              seq: 20,
              supersedesId: "rev-4",
              ...patch,
            });
            await client.query("ROLLBACK TO SAVEPOINT shape");
          }
          await client.query("ROLLBACK");
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM "DeliveryRunReceiptRevision"`,
            ),
            4,
          );
          v3.receipt.nullShapesRefusedByNamedCheck = Object.fromEntries(
            nullShapes.map(([label, , constraint]) => [
              label,
              `DeliveryRunReceiptRevision_${constraint}`,
            ]),
          );
          v3.receipt.writePathShapesAccepted = Object.keys(writePathShapes);
        } finally {
          await release([client]);
        }
      },
    );
    await check(
      "recibo-da-corrida-late-failure-restores-prior-schema",
      async () => {
        const [client] = await freshN1("receipt_failure", 1);
        try {
          await applyPortal(client);
          // Synthetic late conflict: the deny function name already exists.
          await client.query(
            `CREATE FUNCTION "deny_delivery_run_receipt_revision_mutation"() RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$`,
          );
          const runs = async () =>
            (
              await client.query(
                `SELECT to_jsonb(r) AS row FROM "DeliveryRun" r ORDER BY id`,
              )
            ).rows.map((row) => row.row);
          const runsBefore = await runs();
          const statements = splitSqlStatements(sql.receipt);
          let failure;
          let failedAt;
          for (const [index, statement] of statements.entries()) {
            try {
              await client.query(statement);
            } catch (error) {
              failure = error;
              failedAt = index;
              break;
            }
          }
          assert.equal(failure?.code, "42723");
          assert.equal(
            classifyStatement(statements[failedAt]).rule,
            "function-or-procedure",
          );
          assert.equal(failedAt, statements.length - 4);
          await client.query("ROLLBACK");
          assert.equal(
            await scalar(
              client,
              `SELECT to_regclass('"DeliveryRunReceiptRevision"')::text AS found`,
            ),
            null,
          );
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='DeliveryRun' AND column_name='receiptSeq'`,
            ),
            0,
          );
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM pg_constraint WHERE conname LIKE 'DeliveryRun%receipt%' OR conname LIKE 'DeliveryRunReceiptRevision%'`,
            ),
            0,
          );
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM pg_class WHERE relname LIKE 'DeliveryRunReceiptRevision%'`,
            ),
            0,
          );
          assert.match(
            await scalar(
              client,
              `SELECT prosrc FROM pg_proc WHERE proname='deny_delivery_run_receipt_revision_mutation'`,
            ),
            /RETURN NULL/,
          );
          assert.deepEqual(await runs(), runsBefore);
          await client.query(
            `INSERT INTO "DeliveryRun" (id, "tenantId", "branchId", "courierId", "dispatchedAt", "updatedAt") VALUES ('run-after-failure', 'tenant-a', 'branch-a', 'courier-c', now(), now())`,
          );
          v3.receipt.lateFailure = {
            statementsExecutedSeparately: true,
            failedStatementIndex: failedAt,
            statementCount: statements.length,
            sqlstate: "42723",
            columnTableConstraintsAndIndexesRolledBack: true,
            preexistingObjectUntouched: true,
            n1WriterAfterFailure: true,
          };
        } finally {
          await release([client]);
        }
      },
    );
    await check(
      "recibo-codigo-da-parada-online-index-single-statement-fail-closed",
      async () => {
        const [client, builder, holder, writer, observer] = await freshN1(
          "receipt_index",
          5,
        );
        try {
          await applyPortal(client);
          await client.query(sql.receipt);
          const indexName = "DeliveryOrder_tenantId_branchId_code_idx";
          const shape = {};
          for (const key of ["receiptCodeIndex", "promiseIndex"]) {
            const statements = splitSqlStatements(sql[key]);
            assert.equal(statements.length, 1, key);
            const classified = classifyStatement(statements[0]);
            assert.equal(classified.rule, "create-index", key);
            assert.match(
              classified.statement,
              /^CREATE INDEX CONCURRENTLY "[A-Za-z_]+" ON "DeliveryOrder"\("tenantId", "branchId", "[A-Za-z]+"\)$/,
            );
            assert.deepEqual(
              migrationPolicyFindings([
                { path: proof.migrations[key].path, sql: sql[key] },
              ]),
              [],
            );
            shape[key] = {
              statements: 1,
              rule: classified.rule,
              policyFindings: 0,
            };
          }
          const indexSql = sql.receiptCodeIndex;
          // Why the file must stay one command: any transaction block,
          // explicit or implicit (multi-command string), refuses it.
          await client.query("BEGIN");
          await rejectsSql(client, indexSql, "25001");
          await client.query("ROLLBACK");
          await rejectsSql(client, `SELECT 1; ${indexSql}`, "25001");
          const state = async () =>
            (
              await client.query(
                `SELECT indisvalid AS valid, indisready AS ready FROM pg_index WHERE indexrelid=to_regclass($1)`,
                [`"${indexName}"`],
              )
            ).rows;
          assert.deepEqual(await state(), []);
          await writer.query("SET lock_timeout='150ms'");
          // Negative control, NOT the migration: without CONCURRENTLY the
          // same build queues a SHARE lock and a writer times out.
          const control = splitSqlStatements(indexSql)[0].replace(
            `CREATE INDEX CONCURRENTLY "${indexName}"`,
            `CREATE INDEX "drill_negative_control_idx"`,
          );
          assert.notEqual(control, splitSqlStatements(indexSql)[0]);
          await holder.query("BEGIN");
          await holder.query(
            `UPDATE "DeliveryOrder" SET "etaMinutes"=7 WHERE id='delivery-free'`,
          );
          const blocking = builder.query(control).then(
            () => null,
            (error) => error,
          );
          await waitForLockWait(observer, builder.processID);
          await rejectsSql(
            writer,
            `UPDATE "DeliveryOrder" SET "etaMinutes"=8 WHERE id='delivery-c1'`,
            "55P03",
          );
          await holder.query("COMMIT");
          assert.equal(await blocking, null);
          await client.query(`DROP INDEX "drill_negative_control_idx"`);
          // Interrupted build: INVALID index, replay fails closed (no IF NOT
          // EXISTS), the operator drops it CONCURRENTLY and retries.
          await holder.query("BEGIN");
          await holder.query(
            `UPDATE "DeliveryOrder" SET "etaMinutes"=9 WHERE id='delivery-free'`,
          );
          const interrupted = builder.query(indexSql).then(
            () => null,
            (error) => error,
          );
          await waitForLockWait(observer, builder.processID);
          await observer.query("SELECT pg_cancel_backend($1)", [
            builder.processID,
          ]);
          assert.equal((await interrupted)?.code, "57014");
          await holder.query("COMMIT");
          const invalid = await state();
          assert.equal(invalid.length, 1);
          assert.equal(invalid[0].valid, false);
          await rejectsSql(client, indexSql, "42P07");
          assert.deepEqual(await state(), invalid);
          await client.query(`DROP INDEX CONCURRENTLY "${indexName}"`);
          assert.deepEqual(await state(), []);
          // The original statement: writes commit while the build waits.
          await holder.query("BEGIN");
          await holder.query(
            `UPDATE "DeliveryOrder" SET "etaMinutes"=10 WHERE id='delivery-free'`,
          );
          const build = builder.query(indexSql).then(
            () => null,
            (error) => error,
          );
          await waitForLockWait(observer, builder.processID);
          await writer.query(N1_DELIVERY_INSERT, [
            "during-build",
            "#D-9001",
            null,
            null,
          ]);
          await writer.query(
            `UPDATE "DeliveryOrder" SET code='#D-9002' WHERE id='delivery-c1'`,
          );
          assert.equal(
            await scalar(
              observer,
              `SELECT count(*)::int AS n FROM pg_stat_progress_create_index WHERE pid=$1`,
              [builder.processID],
            ),
            1,
          );
          await holder.query("COMMIT");
          assert.equal(await build, null);
          assert.deepEqual(await state(), [{ valid: true, ready: true }]);
          await client.query("CREATE EXTENSION amcheck");
          await client.query(`SELECT bt_index_check(to_regclass($1), true)`, [
            `"${indexName}"`,
          ]);
          assert.deepEqual(
            (
              await client.query(
                `SELECT id FROM "DeliveryOrder" WHERE "tenantId"='tenant-a' AND "branchId"='branch-a' AND code IN ('#D-9001', '#D-9002') ORDER BY id`,
              )
            ).rows.map((row) => row.id),
            ["delivery-c1", "during-build"],
          );
          await rejectsSql(client, indexSql, "42P07");
          assert.deepEqual(await state(), [{ valid: true, ready: true }]);
          v3.onlineIndex = {
            shape,
            refusedInsideTransactionBlockSqlstate: "25001",
            refusedInMultiCommandStringSqlstate: "25001",
            negativeControlWithoutConcurrentlyBlocksWriter: true,
            writesCommittedDuringBuildWithLockTimeoutMs: 150,
            validAndReadyAfterBuild: true,
            amcheckHeapAllIndexed: true,
            rowsWrittenDuringBuildFound: true,
            interruptedBuildLeavesInvalidIndex: true,
            replaySqlstate: "42P07",
            recovery: "DROP INDEX CONCURRENTLY then replay",
          };
        } finally {
          await release([client, builder, holder, writer, observer]);
        }
      },
    );
    // ===== SINAPSE CHEGADA 8.3 (28/09/2026) =====
    // N-1 for these two files is the V3 schema: clone the V3 template and
    // execute the ORIGINAL V3 bytes, then the ORIGINAL Sinapse bytes. The
    // enum value is proven against a Prisma client generated from the enum
    // at the branch base (the N-1 reader/writer of the flag ledger).
    const sinapse = {};
    proof.compatibility.sinapseChegada = sinapse;
    await check(
      "sinapse-chegada-branch-config-table-checks-fk-cascade",
      async () => {
        const [client] = await freshN1("sinapse_config", 1);
        try {
          await applyPortal(client);
          await client.query(sql.receipt);
          await client.query(sql.receiptCodeIndex);
          const before = await scalar(
            client,
            `SELECT count(*)::int AS n FROM "Branch"`,
          );
          await client.query(sql.sinapseConfig);
          assert.equal(
            await scalar(client, `SELECT count(*)::int AS n FROM "Branch"`),
            before,
          );
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM "SinapseArrivalBranchConfig"`,
            ),
            0,
            "no backfill",
          );
          // Defaults are the pre-8.3 constants.
          await client.query(
            `INSERT INTO "SinapseArrivalBranchConfig" (id, "tenantId", "branchId", "updatedAt") VALUES ('cfg-a', 'tenant-a', 'branch-a', now())`,
          );
          assert.deepEqual(
            (
              await client.query(
                `SELECT revision, mode::text AS mode, "waitAtStoreForReadyMaxSec" AS wait, "serviceSec" AS service, "pickupSlackSec" AS slack, "returnToStore" AS back, "stationParallelism" AS par, "prepFallbackMinutes" AS fallback, "estimateSpeedKmh" AS speed FROM "SinapseArrivalBranchConfig" WHERE id='cfg-a'`,
              )
            ).rows[0],
            {
              revision: 1,
              mode: "OBSERVE",
              wait: 900,
              service: 180,
              slack: 120,
              back: true,
              par: 2,
              fallback: 15,
              speed: 25,
            },
          );
          // One row per branch.
          await rejectsSql(
            client,
            `INSERT INTO "SinapseArrivalBranchConfig" (id, "tenantId", "branchId", "updatedAt") VALUES ('cfg-dup', 'tenant-a', 'branch-a', now())`,
            "23505",
          );
          // Never another tenant's branch: composite FK.
          await rejectsSql(
            client,
            `INSERT INTO "SinapseArrivalBranchConfig" (id, "tenantId", "branchId", "updatedAt") VALUES ('cfg-cross', 'tenant-a', 'branch-b', now())`,
            "23503",
          );
          const refused = {};
          for (const [column, value, constraint] of [
            ["revision", 0, "SinapseArrivalBranchConfig_revision_check"],
            [
              "waitAtStoreForReadyMaxSec",
              3601,
              "SinapseArrivalBranchConfig_wait_check",
            ],
            ["serviceSec", 29, "SinapseArrivalBranchConfig_service_check"],
            ["pickupSlackSec", 901, "SinapseArrivalBranchConfig_slack_check"],
            [
              "stationParallelism",
              0,
              "SinapseArrivalBranchConfig_parallelism_check",
            ],
            [
              "prepFallbackMinutes",
              121,
              "SinapseArrivalBranchConfig_fallback_check",
            ],
            ["estimateSpeedKmh", 4, "SinapseArrivalBranchConfig_speed_check"],
          ]) {
            await assert.rejects(
              client.query(
                `UPDATE "SinapseArrivalBranchConfig" SET "${column}"=$1 WHERE id='cfg-a'`,
                [value],
              ),
              (error) =>
                error.code === "23514" && error.constraint === constraint,
            );
            refused[column] = constraint;
          }
          await rejectsSql(
            client,
            `UPDATE "SinapseArrivalBranchConfig" SET mode='AUTO' WHERE id='cfg-a'`,
            "22P02",
          );
          // Re-running the file fails closed on the existing type, and
          // changes nothing (one transaction).
          await rejectsSql(client, sql.sinapseConfig, "42710");
          // The file's own BEGIN left the session in an aborted block.
          await client.query("ROLLBACK");
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM "SinapseArrivalBranchConfig"`,
            ),
            1,
          );
          // The config goes with its branch (preference, not history).
          await client.query(
            `INSERT INTO "Branch" (id, "tenantId", name, slug, "updatedAt") VALUES ('branch-gone', 'tenant-a', 'Filial temporaria', 'filial-temporaria', now())`,
          );
          await client.query(
            `INSERT INTO "SinapseArrivalBranchConfig" (id, "tenantId", "branchId", "updatedAt", mode) VALUES ('cfg-gone', 'tenant-a', 'branch-gone', now(), 'OFF')`,
          );
          await client.query(`DELETE FROM "Branch" WHERE id='branch-gone'`);
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM "SinapseArrivalBranchConfig" WHERE id='cfg-gone'`,
            ),
            0,
          );
          assert.equal(
            await scalar(
              client,
              `SELECT convalidated FROM pg_constraint WHERE conname='SinapseArrivalBranchConfig_tenantId_branchId_fkey'`,
            ),
            true,
          );
          sinapse.config = {
            noBackfill: true,
            defaultsArePre83Constants: true,
            uniquePerBranchSqlstate: "23505",
            crossTenantBranchSqlstate: "23503",
            fkValidated: true,
            refusedByNamedCheck: refused,
            unknownModeSqlstate: "22P02",
            rerunSqlstate: "42710",
            cascadesWithBranch: true,
          };
        } finally {
          await release([client]);
        }
      },
    );
    await check(
      "sinapse-chegada-tenant-flag-enum-value-n1-reader-writer",
      async () => {
        // Only the enum block: the whole schema exceeds the runner's output cap.
        const source = await git([
          "grep",
          "-h",
          "-A",
          "12",
          "-e",
          "^enum TenantFeatureFlagKey {",
          SINAPSE_BASE,
          "--",
          // Root-relative, like the `git show <rev>:<path>` reads above.
          ":(top)restaurant-os/services/api/prisma/schema.prisma",
        ]);
        const match = source.match(
          /^enum TenantFeatureFlagKey \{([\s\S]*?)^\}/m,
        );
        assert.ok(match);
        const historicalEnum = match[0];
        assert.ok(!historicalEnum.includes("SINAPSE_ARRIVAL_ASSIST_ENABLED"));
        // Every N-1 read of the ledger filters by the reader's own key.
        const readerSource = await git([
          "show",
          `${SINAPSE_BASE}:restaurant-os/services/api/src/feature-flags/feature-flags.service.ts`,
        ]);
        const reads = [
          ...readerSource.matchAll(
            /tenantFeatureFlagEvent\.(findFirst|findMany|findUnique|count|aggregate|groupBy)\(\{[\s\S]*?where: \{([^}]*)\}/g,
          ),
        ];
        assert.ok(reads.length >= 3);
        for (const read of reads) assert.match(read[2], /\bkey\b/);
        const [client] = await freshN1("sinapse_flag", 1);
        const minimal = `generator client {\n provider = "prisma-client-js"\n output = "./sinapse-flag-client"\n}\ndatasource db {\n provider = "postgresql"\n}\n${historicalEnum}\nmodel TenantFeatureFlagEvent {\n id String @id\n tenantId String\n key TenantFeatureFlagKey\n beforeEnabled Boolean\n afterEnabled Boolean\n revision Int\n actorId String\n reason String\n createdAt DateTime @default(now())\n}\n`;
        const schemaPath = join(directory, "sinapse-flag-historical.prisma");
        const configPath = join(directory, "sinapse-flag-prisma.config.mjs");
        await writeFile(schemaPath, minimal, { flag: "wx", mode: 0o600 });
        await writeFile(
          configPath,
          `export default {schema:${JSON.stringify(schemaPath)}};\n`,
          { flag: "wx", mode: 0o600 },
        );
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
        const { PrismaClient } = req(
          join(directory, "sinapse-flag-client/index.js"),
        );
        const { PrismaPg } = req("@prisma/adapter-pg");
        const old = new PrismaClient({
          adapter: new PrismaPg({ ...config, database: "sinapse_flag" }),
        });
        try {
          await applyPortal(client);
          await client.query(sql.receipt);
          await client.query(sql.receiptCodeIndex);
          await client.query(sql.sinapseConfig);
          await client.query(
            `INSERT INTO "TenantFeatureFlagEvent" (id, "tenantId", key, "beforeEnabled", "afterEnabled", revision, "actorId", reason) VALUES ('flag-1', 'tenant-a', 'HELP_CENTER_ENABLED', false, true, 1, 'fixture', 'fixture')`,
          );
          const readOld = () =>
            old.tenantFeatureFlagEvent.findFirst({
              where: { tenantId: "tenant-a", key: "HELP_CENTER_ENABLED" },
              orderBy: { revision: "desc" },
              select: { afterEnabled: true, revision: true },
            });
          const beforeRead = await readOld();
          const enumBefore = await scalar(
            client,
            `SELECT array_agg(enumlabel ORDER BY enumsortorder)::text AS labels FROM pg_enum WHERE enumtypid='"TenantFeatureFlagKey"'::regtype`,
          );
          await client.query(sql.sinapseFlag);
          const labels = async () =>
            scalar(
              client,
              `SELECT array_agg(enumlabel ORDER BY enumsortorder)::text AS labels FROM pg_enum WHERE enumtypid='"TenantFeatureFlagKey"'::regtype`,
            );
          const enumAfter = await labels();
          assert.equal(
            enumAfter,
            enumBefore.replace(/\}$/, ",SINAPSE_ARRIVAL_ASSIST_ENABLED}"),
          );
          // Idempotent (IF NOT EXISTS): re-running changes nothing.
          await client.query(sql.sinapseFlag);
          assert.equal(await labels(), enumAfter);
          // Old rows and the N-1 keyed read are unchanged.
          assert.deepEqual(await readOld(), beforeRead);
          // N-1 writer on its own key still works.
          await old.tenantFeatureFlagEvent.create({
            data: {
              id: "flag-2",
              tenantId: "tenant-a",
              key: "HELP_CENTER_ENABLED",
              beforeEnabled: true,
              afterEnabled: false,
              revision: 2,
              actorId: "old-writer",
              reason: "old writer",
            },
          });
          // The N writer of the new key (what FeatureFlagsService writes).
          await client.query(
            `INSERT INTO "TenantFeatureFlagEvent" (id, "tenantId", key, "beforeEnabled", "afterEnabled", revision, "actorId", reason) VALUES ('flag-3', 'tenant-a', 'SINAPSE_ARRIVAL_ASSIST_ENABLED', false, true, 1, 'owner', 'piloto')`,
          );
          // With a new-key row present, every N-1 keyed read is unaffected.
          assert.deepEqual(await readOld(), {
            afterEnabled: false,
            revision: 2,
          });
          // Negative control only: an UNFILTERED read (which no N-1 path
          // performs, proven above) meets the unknown value.
          let unknownValueBehavior;
          try {
            const all = await old.tenantFeatureFlagEvent.findMany({
              where: { tenantId: "tenant-a" },
            });
            assert.ok(
              all.some((row) => row.key === "SINAPSE_ARRIVAL_ASSIST_ENABLED"),
            );
            unknownValueBehavior = "READS_UNKNOWN_STRING";
          } catch (error) {
            if (error.code === "ERR_ASSERTION") throw error;
            assert.match(
              String(error.message),
              /SINAPSE_ARRIVAL_ASSIST_ENABLED[\s\S]*enum|enum[\s\S]*SINAPSE_ARRIVAL_ASSIST_ENABLED/,
            );
            unknownValueBehavior = "REJECTS_UNKNOWN_ENUM";
          }
          sinapse.flag = {
            baseSha: SINAPSE_BASE,
            enumSourceSha256: hash(historicalEnum),
            generatedProjectionSha256: hash(minimal),
            prismaVersion: req("@prisma/client/package.json").version,
            valueAppendedLast: true,
            idempotentRerun: true,
            oldRowsAndKeyedReadsUnchanged: true,
            oldWriterSucceeds: true,
            newKeyWritable: true,
            n1ReadsFilterByKey: reads.length,
            unfilteredOldReaderBehavior: unknownValueBehavior,
            mode: "Historical enum in a minimal model projection generated with installed Prisma; not the full historical application",
          };
        } finally {
          await old.$disconnect();
          await release([client]);
        }
      },
    );
    await check(
      "sinapse-chegada-quality-tables-checks-composite-fk-restrict",
      async () => {
        const [client] = await freshN1("sinapse_quality", 1);
        try {
          await applyPortal(client);
          await client.query(sql.receipt);
          await client.query(sql.receiptCodeIndex);
          await client.query(sql.sinapseConfig);
          // A branch config written BEFORE 8.5 gets the default policies.
          await client.query(
            `INSERT INTO "SinapseArrivalBranchConfig" (id, "tenantId", "branchId", "updatedAt") VALUES ('cfg-q', 'tenant-a', 'branch-a', now())`,
          );
          await client.query(sql.sinapseCapacity);
          await client.query(sql.sinapseQuality);
          assert.deepEqual(
            (
              await client.query(
                `SELECT "qualityLimitPolicy"::text AS quality, "loadCompatibilityPolicy"::text AS load FROM "SinapseArrivalBranchConfig" WHERE id='cfg-q'`,
              )
            ).rows[0],
            { quality: "WARN", load: "WARN" },
          );
          for (const table of ["SinapsePackagingProfile", "SinapseQualityRule"])
            assert.equal(
              await scalar(client, `SELECT count(*)::int AS n FROM "${table}"`),
              0,
              `${table}: no backfill`,
            );
          await client.query(
            `INSERT INTO "SinapsePackagingProfile" (id, "tenantId", "branchId", name, "maxMinutesAfterReady", tags, "incompatibleTags", "updatedAt") VALUES ('pack-hot', 'tenant-a', 'branch-a', 'Caixa termica', 20, ARRAY['QUENTE'], ARRAY['CONGELADO'], now())`,
          );
          await client.query(
            `INSERT INTO "SinapseQualityRule" (id, "tenantId", "branchId", "targetType", "targetId", "packagingProfileId", "updatedAt") VALUES ('rule-a', 'tenant-a', 'branch-a', 'CATEGORY', 'cat-a', 'pack-hot', now())`,
          );
          const refused = {};
          for (const [label, statement, constraint] of [
            [
              "packagingLimitZero",
              `UPDATE "SinapsePackagingProfile" SET "maxMinutesAfterReady"=0 WHERE id='pack-hot'`,
              "SinapsePackagingProfile_limit_check",
            ],
            [
              "packagingNineTags",
              `UPDATE "SinapsePackagingProfile" SET tags=ARRAY['A','B','C','D','E','F','G','H','I'] WHERE id='pack-hot'`,
              "SinapsePackagingProfile_tags_check",
            ],
            [
              "packagingBlankName",
              `UPDATE "SinapsePackagingProfile" SET name='   ' WHERE id='pack-hot'`,
              "SinapsePackagingProfile_name_check",
            ],
            [
              "ruleLimitAbove240",
              `UPDATE "SinapseQualityRule" SET "maxMinutesAfterReady"=241 WHERE id='rule-a'`,
              "SinapseQualityRule_limit_check",
            ],
            [
              "ruleSaysNothing",
              `INSERT INTO "SinapseQualityRule" (id, "tenantId", "branchId", "targetType", "targetId", "updatedAt") VALUES ('rule-empty', 'tenant-a', 'branch-a', 'PRODUCT', 'prod-a', now())`,
              "SinapseQualityRule_says_something_check",
            ],
            [
              "ruleSaysNothingWithNullTags",
              `INSERT INTO "SinapseQualityRule" (id, "tenantId", "branchId", "targetType", "targetId", tags, "updatedAt") VALUES ('rule-null', 'tenant-a', 'branch-a', 'PRODUCT', 'prod-b', NULL, now())`,
              "SinapseQualityRule_says_something_check",
            ],
          ]) {
            await assert.rejects(
              client.query(statement),
              (error) =>
                error.code === "23514" && error.constraint === constraint,
            );
            refused[label] = constraint;
          }
          // One rule per target per branch.
          await rejectsSql(
            client,
            `INSERT INTO "SinapseQualityRule" (id, "tenantId", "branchId", "targetType", "targetId", "maxMinutesAfterReady", "updatedAt") VALUES ('rule-dup', 'tenant-a', 'branch-a', 'CATEGORY', 'cat-a', 10, now())`,
            "23505",
          );
          // The rule's packaging is of the SAME branch: composite FK.
          await client.query(
            `INSERT INTO "Branch" (id, "tenantId", name, slug, "updatedAt") VALUES ('branch-a2', 'tenant-a', 'Filial dois', 'filial-dois', now())`,
          );
          await rejectsSql(
            client,
            `INSERT INTO "SinapseQualityRule" (id, "tenantId", "branchId", "targetType", "targetId", "packagingProfileId", "updatedAt") VALUES ('rule-cross', 'tenant-a', 'branch-a2', 'CATEGORY', 'cat-b', 'pack-hot', now())`,
            "23503",
          );
          // Never another tenant's branch.
          await rejectsSql(
            client,
            `INSERT INTO "SinapsePackagingProfile" (id, "tenantId", "branchId", name, "updatedAt") VALUES ('pack-cross', 'tenant-a', 'branch-b', 'Alheia', now())`,
            "23503",
          );
          // The packaging does not vanish under a rule (RESTRICT). PostgreSQL
          // 18 reports it as restrict_violation (23001), not the generic
          // foreign_key_violation (23503) of NO ACTION.
          await rejectsSql(
            client,
            `DELETE FROM "SinapsePackagingProfile" WHERE id='pack-hot'`,
            "23001",
          );
          // Re-running fails closed on the existing type; one transaction.
          await rejectsSql(client, sql.sinapseQuality, "42710");
          await client.query("ROLLBACK");
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM "SinapseQualityRule"`,
            ),
            1,
          );
          // Both go with their branch (preference, not history).
          await client.query(
            `INSERT INTO "SinapsePackagingProfile" (id, "tenantId", "branchId", name, "updatedAt") VALUES ('pack-a2', 'tenant-a', 'branch-a2', 'Da filial dois', now())`,
          );
          await client.query(
            `INSERT INTO "SinapseQualityRule" (id, "tenantId", "branchId", "targetType", "targetId", "packagingProfileId", "updatedAt") VALUES ('rule-a2', 'tenant-a', 'branch-a2', 'CATEGORY', 'cat-b', 'pack-a2', now())`,
          );
          await client.query(`DELETE FROM "Branch" WHERE id='branch-a2'`);
          assert.equal(
            await scalar(
              client,
              `SELECT ((SELECT count(*) FROM "SinapsePackagingProfile" WHERE "branchId"='branch-a2') + (SELECT count(*) FROM "SinapseQualityRule" WHERE "branchId"='branch-a2'))::int AS n`,
            ),
            0,
          );
          const validated = (
            await client.query(
              `SELECT conname AS name, convalidated AS valid FROM pg_constraint WHERE conname IN ('SinapsePackagingProfile_tenantId_branchId_fkey','SinapseQualityRule_tenantId_branchId_fkey','SinapseQualityRule_packaging_fkey') ORDER BY conname`,
            )
          ).rows;
          assert.deepEqual(validated, [
            {
              name: "SinapsePackagingProfile_tenantId_branchId_fkey",
              valid: true,
            },
            { name: "SinapseQualityRule_packaging_fkey", valid: true },
            { name: "SinapseQualityRule_tenantId_branchId_fkey", valid: true },
          ]);
          sinapse.quality = {
            noBackfill: true,
            existingConfigGetsWarnPolicies: true,
            refusedByNamedCheck: refused,
            uniqueTargetPerBranchSqlstate: "23505",
            ruleToOtherBranchPackagingSqlstate: "23503",
            crossTenantBranchSqlstate: "23503",
            packagingDeleteUnderRuleSqlstate: "23001",
            rerunSqlstate: "42710",
            cascadesWithBranch: true,
            fksValidated: validated.length,
          };
        } finally {
          await release([client]);
        }
      },
    );
    await check(
      "sinapse-chegada-router-columns-off-by-default-budget-checks",
      async () => {
        const [client] = await freshN1("sinapse_router", 1);
        try {
          await applyPortal(client);
          await client.query(sql.receipt);
          await client.query(sql.receiptCodeIndex);
          await client.query(sql.sinapseConfig);
          await client.query(sql.sinapseCapacity);
          await client.query(sql.sinapseQuality);
          // A branch config written BEFORE 8.6 stays OFF with budget 0.
          await client.query(
            `INSERT INTO "SinapseArrivalBranchConfig" (id, "tenantId", "branchId", "updatedAt") VALUES ('cfg-r', 'tenant-a', 'branch-a', now())`,
          );
          await client.query(sql.sinapseMatrix);
          assert.deepEqual(
            (
              await client.query(
                `SELECT "matrixProvider"::text AS provider, "matrixDailyElementBudget" AS budget FROM "SinapseArrivalBranchConfig" WHERE id='cfg-r'`,
              )
            ).rows[0],
            { provider: "OFF", budget: 0 },
          );
          const refused = {};
          for (const [label, statement, constraint] of [
            [
              "mapboxWithoutBudget",
              `UPDATE "SinapseArrivalBranchConfig" SET "matrixProvider"='MAPBOX' WHERE id='cfg-r'`,
              "SinapseArrivalBranchConfig_matrix_provider_budget_check",
            ],
            [
              "budgetAbove100000",
              `UPDATE "SinapseArrivalBranchConfig" SET "matrixDailyElementBudget"=100001 WHERE id='cfg-r'`,
              "SinapseArrivalBranchConfig_matrix_budget_check",
            ],
            [
              "negativeBudget",
              `UPDATE "SinapseArrivalBranchConfig" SET "matrixDailyElementBudget"=-1 WHERE id='cfg-r'`,
              "SinapseArrivalBranchConfig_matrix_budget_check",
            ],
          ]) {
            await assert.rejects(
              client.query(statement),
              (error) =>
                error.code === "23514" && error.constraint === constraint,
            );
            refused[label] = constraint;
          }
          await client.query(
            `UPDATE "SinapseArrivalBranchConfig" SET "matrixProvider"='MAPBOX', "matrixDailyElementBudget"=500 WHERE id='cfg-r'`,
          );
          await rejectsSql(
            client,
            `UPDATE "SinapseArrivalBranchConfig" SET "matrixProvider"='WAZE' WHERE id='cfg-r'`,
            "22P02",
          );
          await rejectsSql(client, sql.sinapseMatrix, "42710");
          await client.query("ROLLBACK");
          assert.deepEqual(
            (
              await client.query(
                `SELECT conname AS name, convalidated AS valid FROM pg_constraint WHERE conname IN ('SinapseArrivalBranchConfig_matrix_budget_check','SinapseArrivalBranchConfig_matrix_provider_budget_check') ORDER BY conname`,
              )
            ).rows,
            [
              {
                name: "SinapseArrivalBranchConfig_matrix_budget_check",
                valid: true,
              },
              {
                name: "SinapseArrivalBranchConfig_matrix_provider_budget_check",
                valid: true,
              },
            ],
          );
          sinapse.router = {
            existingConfigStaysOffWithZeroBudget: true,
            refusedByNamedCheck: refused,
            mapboxWithBudgetAccepted: true,
            unknownProviderSqlstate: "22P02",
            rerunSqlstate: "42710",
            checksValidated: 2,
          };
        } finally {
          await release([client]);
        }
      },
    );
    // ===== SINAPSE CHEGADA 8.7 (28/09/2026) =====
    // `20260928160000_sinapse_chegada_plano_aplicado` links a run to the
    // Sinapse decision it applied: five columns on DeliveryRun, one CHECK
    // written so that NO branch can evaluate to NULL (NOT VALID + VALIDATE)
    // and the partial unique index "one run per decision, per branch". Every
    // Entregas V3 migration and every earlier Sinapse one runs first, with the
    // original bytes. N-1 runs stay NULL/empty, and the N-1 insert (column
    // list without the new columns) keeps working after the migration.
    await check(
      "sinapse-chegada-run-plan-link-null-safe-check-one-run-per-decision",
      async () => {
        const [client] = await freshN1("sinapse_plan", 1);
        try {
          for (const key of ENTREGAS_V3_KEYS) await client.query(sql[key]);
          for (const key of SINAPSE_KEYS.slice(
            0,
            SINAPSE_KEYS.indexOf("sinapsePlan"),
          ))
            await client.query(sql[key]);
          const n1Runs = await scalar(
            client,
            `SELECT count(*)::int AS n FROM "DeliveryRun"`,
          );
          assert.ok(n1Runs > 0, "the N-1 fixture has runs");
          await client.query(sql.sinapsePlan);
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM "DeliveryRun" WHERE "planSource" IS NULL AND "planDecisionId" IS NULL AND "planId" IS NULL AND "planDigest" IS NULL AND cardinality("planStopIds") = 0`,
            ),
            n1Runs,
          );
          // The N-1 writer: the column list it knows, nothing else.
          await client.query(
            `INSERT INTO "DeliveryRun" (id, "tenantId", "branchId", "courierId", "dispatchedAt", "updatedAt") VALUES ('run-plan-n1', 'tenant-a', 'branch-a', 'courier-a', now(), now())`,
          );
          await client.query(
            `UPDATE "DeliveryRun" SET "planSource"='MANUAL' WHERE id='run-plan-n1'`,
          );
          const digest = "a".repeat(64);
          const insertSinapse = (id, values) =>
            client.query(
              `INSERT INTO "DeliveryRun" (id, "tenantId", "branchId", "courierId", "dispatchedAt", "updatedAt", "planSource", "planDecisionId", "planId", "planStopIds", "planDigest") VALUES ($1, $2, $3, $4, now(), now(), $5, $6, $7, $8, $9)`,
              [
                id,
                values.tenantId ?? "tenant-a",
                values.branchId ?? "branch-a",
                values.courierId ?? "courier-b",
                values.source === undefined ? "SINAPSE" : values.source,
                values.decisionId === undefined ? "dec-1" : values.decisionId,
                values.planId === undefined ? "plan-1" : values.planId,
                values.stops ?? ["s1", "s2"],
                values.digest === undefined ? digest : values.digest,
              ],
            );
          await insertSinapse("run-plan-s1", {});
          const refused = {};
          const constraint = "DeliveryRun_plan_source_check";
          for (const [label, values] of [
            ["unknownSource", { source: "AUTO" }],
            ["sinapseWithoutDecision", { decisionId: null }],
            ["sinapseEmptyDecision", { decisionId: "" }],
            ["sinapseWithoutPlan", { planId: null }],
            ["sinapseWithoutDigest", { digest: null }],
            ["sinapseDigestNotHex", { digest: "Z".repeat(64) }],
            ["sinapseNoStops", { stops: [] }],
            ["sinapseNullStop", { stops: ["s1", null] }],
            [
              "sinapseElevenStops",
              { stops: Array.from({ length: 11 }, (_, i) => `s${i}`) },
            ],
            ["nullSourceWithDecision", { source: null }],
            ["manualWithDecision", { source: "MANUAL" }],
          ]) {
            await assert.rejects(
              // Each case carries its own decision: only the CHECK can refuse.
              insertSinapse(`run-plan-${label}`, {
                decisionId: `dec-${label}`,
                ...values,
              }),
              (error) =>
                error.code === "23514" && error.constraint === constraint,
              label,
            );
            refused[label] = constraint;
          }
          // One run per decision, per branch: the same decision again in the
          // same branch is refused by the partial unique index...
          await assert.rejects(
            insertSinapse("run-plan-dup", {}),
            (error) =>
              error.code === "23505" &&
              error.constraint === "DeliveryRun_plan_decision_key",
          );
          // ...while runs without a decision never collide.
          await client.query(
            `INSERT INTO "DeliveryRun" (id, "tenantId", "branchId", "courierId", "dispatchedAt", "updatedAt", "planSource") VALUES ('run-plan-m2', 'tenant-a', 'branch-a', 'courier-c', now(), now(), 'MANUAL')`,
          );
          await insertSinapse("run-plan-other-branch", {
            tenantId: "tenant-b",
            branchId: "branch-b",
            courierId: "courier-x",
          });
          await rejectsSql(client, sql.sinapsePlan, "42701");
          await client.query("ROLLBACK");
          assert.deepEqual(
            (
              await client.query(
                `SELECT conname AS name, convalidated AS valid FROM pg_constraint WHERE conname = 'DeliveryRun_plan_source_check'`,
              )
            ).rows,
            [{ name: "DeliveryRun_plan_source_check", valid: true }],
          );
          assert.deepEqual(
            (
              await client.query(
                `SELECT i.indisunique AS "unique", pg_get_expr(i.indpred, i.indrelid) AS predicate FROM pg_index i WHERE i.indexrelid = to_regclass('"DeliveryRun_plan_decision_key"')`,
              )
            ).rows,
            [{ unique: true, predicate: '("planDecisionId" IS NOT NULL)' }],
          );
          sinapse.planLink = {
            n1RunsKeptNullAndEmpty: n1Runs,
            n1InsertStillWorks: true,
            manualAndSinapseAccepted: true,
            refusedByNamedCheck: refused,
            duplicateDecisionSqlstate: "23505",
            otherBranchSameDecisionAccepted: true,
            rerunSqlstate: "42701",
            checkValidated: true,
            partialUniquePredicate: '("planDecisionId" IS NOT NULL)',
          };
        } finally {
          await release([client]);
        }
      },
    );
    // ===== SINAPSE CHEGADA 8.8 (28/09/2026) =====
    // `20260928170000_sinapse_chegada_resultado` creates the outcome table:
    // two enums, one row per decision (unique), a composite branch FK and a
    // decision FK, both cascading, and CHECKs where no branch evaluates to
    // NULL. Every Entregas V3 and earlier Sinapse migration runs first.
    await check(
      "sinapse-chegada-outcome-table-null-safe-checks-cascade-one-per-decision",
      async () => {
        const [client] = await freshN1("sinapse_outcome", 1);
        try {
          for (const key of ENTREGAS_V3_KEYS) await client.query(sql[key]);
          for (const key of SINAPSE_KEYS.slice(
            0,
            SINAPSE_KEYS.indexOf("sinapseOutcome"),
          ))
            await client.query(sql[key]);
          await client.query(sql.sinapseOutcome);
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM "SinapseArrivalOutcome"`,
            ),
            0,
          );
          const decision = async (
            id,
            tenant = "tenant-a",
            branch = "branch-a",
          ) =>
            client.query(
              `INSERT INTO "AiDecisionLog" (id, "tenantId", "branchId", "decisionType", "decisionData") VALUES ($1, $2, $3, 'sinapse.arrival.run_plan', '{}'::jsonb)`,
              [id, tenant, branch],
            );
          await decision("dec-a");
          await decision("dec-b");
          const digest = "b".repeat(64);
          const insert = (id, values) =>
            client.query(
              `INSERT INTO "SinapseArrivalOutcome" (id, "tenantId", "branchId", "decisionId", "followed", "status", "finalReason", "revision", "factsDigest", "stops", "run", "metrics", "decidedAt", "evaluatedAt", "finalizedAt", "updatedAt") VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12::jsonb, now(), now(), $13, now())`,
              [
                id,
                values.tenantId ?? "tenant-a",
                values.branchId ?? "branch-a",
                values.decisionId ?? "dec-a",
                values.followed ?? "APPLIED",
                values.status ?? "OPEN",
                values.finalReason ?? null,
                values.revision ?? 1,
                values.digest === undefined ? digest : values.digest,
                values.stops ?? "[]",
                values.run ?? "{}",
                values.metrics ?? "{}",
                values.finalizedAt ?? null,
              ],
            );
          await insert("out-open", {});
          const refused = {};
          for (const [label, values, constraint] of [
            [
              "openWithFinalizedAt",
              { finalizedAt: new Date() },
              "SinapseArrivalOutcome_final_check",
            ],
            [
              "openWithReason",
              { finalReason: "RUN_COMPLETED" },
              "SinapseArrivalOutcome_final_check",
            ],
            [
              "finalWithoutFinalizedAt",
              { status: "FINAL", finalReason: "RUN_COMPLETED" },
              "SinapseArrivalOutcome_final_check",
            ],
            [
              "finalWithoutReason",
              { status: "FINAL", finalizedAt: new Date() },
              "SinapseArrivalOutcome_final_check",
            ],
            [
              "finalUnknownReason",
              {
                status: "FINAL",
                finalizedAt: new Date(),
                finalReason: "SAVED_MONEY",
              },
              "SinapseArrivalOutcome_final_check",
            ],
            [
              "revisionZero",
              { revision: 0 },
              "SinapseArrivalOutcome_revision_check",
            ],
            [
              "digestNotHex",
              { digest: "Z".repeat(64) },
              "SinapseArrivalOutcome_digest_check",
            ],
            [
              "stopsNotArray",
              { stops: "{}" },
              "SinapseArrivalOutcome_shape_check",
            ],
            [
              "runNotObject",
              { run: "[]" },
              "SinapseArrivalOutcome_shape_check",
            ],
            [
              "metricsNull",
              { metrics: "null" },
              "SinapseArrivalOutcome_shape_check",
            ],
          ]) {
            await assert.rejects(
              insert(`out-${label}`, { decisionId: "dec-b", ...values }),
              (error) =>
                error.code === "23514" && error.constraint === constraint,
              label,
            );
            refused[label] = constraint;
          }
          await insert("out-final", {
            decisionId: "dec-b",
            status: "FINAL",
            finalReason: "WINDOW_ELAPSED",
            finalizedAt: new Date(),
            followed: "NOT_DISPATCHED",
          });
          // One row per decision.
          await assert.rejects(
            insert("out-dup", {}),
            (error) =>
              error.code === "23505" &&
              error.constraint === "SinapseArrivalOutcome_decisionId_key",
          );
          // The branch belongs to the tenant (composite FK).
          await decision("dec-cross");
          await assert.rejects(
            insert("out-cross", {
              decisionId: "dec-cross",
              branchId: "branch-b",
            }),
            (error) =>
              error.code === "23503" &&
              error.constraint ===
                "SinapseArrivalOutcome_tenantId_branchId_fkey",
          );
          await rejectsSql(
            client,
            `INSERT INTO "SinapseArrivalOutcome" (id, "tenantId", "branchId", "decisionId", "followed", "factsDigest", "stops", "run", "metrics", "decidedAt", "evaluatedAt", "updatedAt") VALUES ('out-bad-enum', 'tenant-a', 'branch-a', 'dec-cross', 'SAVED', '${digest}', '[]', '{}', '{}', now(), now(), now())`,
            "22P02",
          );
          // The outcome dies with its decision.
          await client.query(`DELETE FROM "AiDecisionLog" WHERE id = 'dec-a'`);
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM "SinapseArrivalOutcome" WHERE "decisionId" = 'dec-a'`,
            ),
            0,
          );
          await rejectsSql(client, sql.sinapseOutcome, "42710");
          await client.query("ROLLBACK");
          assert.deepEqual(
            (
              await client.query(
                `SELECT conname AS name, convalidated AS valid FROM pg_constraint WHERE conrelid = to_regclass('"SinapseArrivalOutcome"') AND contype IN ('c', 'f') ORDER BY conname`,
              )
            ).rows,
            [
              { name: "SinapseArrivalOutcome_decisionId_fkey", valid: true },
              { name: "SinapseArrivalOutcome_digest_check", valid: true },
              { name: "SinapseArrivalOutcome_final_check", valid: true },
              { name: "SinapseArrivalOutcome_revision_check", valid: true },
              { name: "SinapseArrivalOutcome_shape_check", valid: true },
              {
                name: "SinapseArrivalOutcome_tenantId_branchId_fkey",
                valid: true,
              },
            ],
          );
          sinapse.outcome = {
            emptyAfterMigration: true,
            openAndFinalAccepted: true,
            refusedByNamedCheck: refused,
            duplicateDecisionSqlstate: "23505",
            crossBranchSqlstate: "23503",
            unknownFollowedSqlstate: "22P02",
            cascadesWithDecision: true,
            rerunSqlstate: "42710",
            constraintsValidated: 6,
          };
        } finally {
          await release([client]);
        }
      },
    );
    // ===== ENTREGAS V3 4.4 (28/09/2026): delivery incidents =====
    // `20260928140000_ocorrencias_da_entrega` creates two tables, one trigger
    // function and a DO block with two deferred constraint triggers on the NEW
    // table (the portal revision of the courier the incident froze), and adds
    // three NULL columns to DeliveryOrder last. Every earlier Entregas V3
    // migration runs first, in order, with its original bytes.
    const applyV3Before = async (client, key) => {
      for (const earlier of ENTREGAS_V3_KEYS.slice(
        0,
        ENTREGAS_V3_KEYS.indexOf(key),
      ))
        await client.query(sql[earlier]);
    };
    const incidentObjects = async (client) => ({
      tables: (
        await client.query(
          `SELECT c.relname AS name FROM pg_class c WHERE c.relname IN ('DeliveryIncident', 'DeliveryIncidentEntry') AND c.relkind = 'r' AND c.relnamespace = to_regnamespace(current_schema())::oid ORDER BY 1`,
        )
      ).rows.map((row) => row.name),
      attemptColumns: (
        await client.query(
          `SELECT column_name::text AS name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'DeliveryOrder' AND column_name IN ('attemptEndedAt', 'attemptEndedBy', 'attemptEndIncidentId') ORDER BY 1`,
        )
      ).rows.map((row) => row.name),
      functions: await scalar(
        client,
        `SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'courier_portal_delivery_incident_changed'`,
      ),
      triggers: (
        await client.query(
          `SELECT t.tgname AS name, t.tgconstraint <> 0 AS "constraint", t.tgdeferrable AS deferrable, t.tginitdeferred AS deferred, (t.tgtype & 1) = 1 AS "rowLevel" FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgrelid = to_regclass('"DeliveryIncident"') ORDER BY t.tgname`,
        )
      ).rows,
    });
    const INCIDENTS_ABSENT = {
      tables: [],
      attemptColumns: [],
      functions: 0,
      triggers: [],
    };
    const INCIDENT_TRIGGER_SHAPE = {
      constraint: true,
      deferrable: true,
      deferred: true,
      rowLevel: true,
    };
    const INCIDENTS_INSTALLED = {
      tables: ["DeliveryIncident", "DeliveryIncidentEntry"],
      attemptColumns: [
        "attemptEndIncidentId",
        "attemptEndedAt",
        "attemptEndedBy",
      ],
      functions: 1,
      triggers: [
        {
          name: "DeliveryIncident_courier_portal_insert",
          ...INCIDENT_TRIGGER_SHAPE,
        },
        {
          name: "DeliveryIncident_courier_portal_update",
          ...INCIDENT_TRIGGER_SHAPE,
        },
      ],
    };
    // The 17 columns the portal view reads from an incident: exactly the
    // UPDATE trigger's column list (the 3.1 inventory contract, in PG18).
    const INCIDENT_OBSERVED = [
      "attemptNo",
      "courierId",
      "deliveryId",
      "goodsCustody",
      "instruction",
      "instructionAckAt",
      "instructionAt",
      "instructionSeq",
      "intentId",
      "kind",
      "notifiedAt",
      "resolution",
      "resolvedAt",
      "runId",
      "seenAt",
      "status",
      "version",
    ];
    const insertIncident = (client, id, extra = {}) => {
      const row = {
        id,
        tenantId: "tenant-a",
        branchId: "branch-a",
        deliveryId: "delivery-a1",
        runId: "run-a",
        attemptNo: 1,
        courierId: "courier-a",
        kind: "CUSTOMER_ABSENT",
        source: "COURIER",
        reportedBy: "courier:courier-a",
        intentId: `gesto-${id}`,
        status: "OPEN",
        severity: "WARNING",
        updatedAt: new Date(),
        ...extra,
      };
      const names = Object.keys(row);
      return client.query(
        `INSERT INTO "DeliveryIncident" (${names.map((name) => `"${name}"`).join(", ")}) VALUES (${names.map((_, index) => `$${index + 1}`).join(", ")})`,
        names.map((name) =>
          row[name] !== null &&
          typeof row[name] === "object" &&
          !(row[name] instanceof Date)
            ? JSON.stringify(row[name])
            : row[name],
        ),
      );
    };
    const insertEntry = (client, id, incidentId, seq) =>
      client.query(
        `INSERT INTO "DeliveryIncidentEntry" (id, "tenantId", "branchId", "incidentId", seq, type, actor, body) VALUES ($1, 'tenant-a', 'branch-a', $2, $3, 'INSTRUCTION', 'user:fixture', 'Volte para a loja')`,
        [id, incidentId, seq],
      );
    const incidentPayload = (courier, revisionsNow) =>
      `tenant-a:branch-a:${courier}:${revisionsNow[courier]}`;
    await check(
      "delivery-incident-additive-no-backfill-and-portal-bump-once-at-commit",
      async () => {
        const [client, writer, listener] = await freshN1("incident_bump", 3);
        try {
          await applyV3Before(client, "incidents");
          const drain = await listen(listener);
          assert.deepEqual(await incidentObjects(client), INCIDENTS_ABSENT);
          const deliveries = async () =>
            (
              await client.query(
                `SELECT to_jsonb(d) AS row FROM "DeliveryOrder" d ORDER BY id`,
              )
            ).rows.map((row) => row.row);
          const deliveriesBefore = await deliveries();
          const revisionsBefore = await revisions(client);
          await client.query(sql.incidents);
          assert.deepEqual(await incidentObjects(client), INCIDENTS_INSTALLED);
          // No backfill: the existing deliveries only gained three NULL keys;
          // installing moved no revision and sent nothing.
          const deliveriesAfter = await deliveries();
          const attemptKeys = [
            "attemptEndedAt",
            "attemptEndedBy",
            "attemptEndIncidentId",
          ];
          assert.ok(
            deliveriesAfter.every((row) =>
              attemptKeys.every((key) => key in row && row[key] === null),
            ),
          );
          assert.deepEqual(
            deliveriesAfter.map((row) =>
              Object.fromEntries(
                Object.entries(row).filter(
                  ([key]) => !attemptKeys.includes(key),
                ),
              ),
            ),
            deliveriesBefore,
          );
          assert.deepEqual(await revisions(client), revisionsBefore);
          assert.deepEqual(await drain(), []);
          // The catalog observes exactly the 17 columns the view reads.
          const observed = (
            await client.query(
              `SELECT array(SELECT a.attname::text FROM unnest(t.tgattr::int2[]) AS k(attnum) JOIN pg_attribute a ON a.attrelid = t.tgrelid AND a.attnum = k.attnum ORDER BY a.attname) AS columns FROM pg_trigger t WHERE t.tgname = 'DeliveryIncident_courier_portal_update'`,
            )
          ).rows[0].columns;
          assert.deepEqual(observed, INCIDENT_OBSERVED);
          // An N-1 DeliveryOrder writer (no attempt columns) keeps working.
          await client.query(N1_DELIVERY_INSERT, [
            "incident-n1",
            "#D-80",
            "courier-c",
            null,
          ]);
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM "DeliveryOrder" WHERE id = 'incident-n1' AND "attemptEndedAt" IS NULL AND "attemptEndedBy" IS NULL AND "attemptEndIncidentId" IS NULL`,
            ),
            1,
          );
          await drain();
          const heard = [];
          const expectNotified = async (label, action, expected) => {
            const before = await revisions(client);
            await action();
            const after = await revisions(client);
            const got = await drain();
            heard.push(...got);
            const wanted =
              typeof expected === "function"
                ? expected(after, before)
                : expected;
            assert.deepEqual(got, [...wanted].sort(), label);
            return { before, after };
          };
          // (1) Report + thread entry + repeat + an observed stop write in
          // ONE transaction: nothing while open, one revision and one
          // notification at COMMIT.
          await writer.query("BEGIN");
          await insertIncident(writer, "inc-1");
          await insertEntry(writer, "entry-1", "inc-1", 1);
          await writer.query(
            `UPDATE "DeliveryIncident" SET version = version + 1 WHERE id = 'inc-1'`,
          );
          await writer.query(
            `UPDATE "DeliveryOrder" SET "routeSeq" = 7 WHERE id = 'delivery-a1'`,
          );
          assert.deepEqual(await drain(), [], "nothing before COMMIT");
          const reported = await expectNotified(
            "report-one-commit",
            () => writer.query("COMMIT"),
            (after) => [incidentPayload("courier-a", after)],
          );
          assert.deepEqual(delta(reported.before, reported.after), {
            "courier-a": 1,
          });
          // (2) ROLLBACK and a rolled-back savepoint: nothing.
          await expectNotified(
            "rollback",
            async () => {
              await writer.query("BEGIN");
              await insertIncident(writer, "inc-rolled-back", {
                kind: "WRONG_ADDRESS",
              });
              await writer.query(
                `UPDATE "DeliveryIncident" SET status = 'IN_REVIEW' WHERE id = 'inc-1'`,
              );
              await writer.query("ROLLBACK");
            },
            [],
          );
          await expectNotified(
            "savepoint-rolled-back",
            async () => {
              await writer.query("BEGIN");
              await writer.query("SAVEPOINT incident");
              await writer.query(
                `UPDATE "DeliveryIncident" SET "notifiedAt" = now() WHERE id = 'inc-1'`,
              );
              await writer.query("ROLLBACK TO SAVEPOINT incident");
              await writer.query(
                `UPDATE "DeliveryIncident" SET "updatedAt" = now() WHERE id = 'inc-1'`,
              );
              await writer.query("COMMIT");
            },
            [],
          );
          // Give inc-1 a seen stamp and an instruction (so every stamp below
          // changes alone) and add a RESOLVED one for the outcome columns.
          await expectNotified(
            "instruction",
            async () => {
              await client.query(
                `UPDATE "DeliveryIncident" SET "seenAt" = now(), "seenBy" = 'user:fixture', instruction = 'Aguarde na portaria', "instructionSeq" = 1, "instructionAt" = now(), "instructionBy" = 'user:fixture' WHERE id = 'inc-1'`,
              );
              await insertIncident(client, "inc-2", {
                kind: "ACCESS_BLOCKED",
                status: "RESOLVED",
                resolution: "NO_ACTION",
                resolvedAt: new Date(),
                resolvedBy: "user:fixture",
              });
            },
            // Two autocommit writes: two commits, two revisions.
            (after) => [
              `tenant-a:branch-a:courier-a:${after["courier-a"] - 1}`,
              incidentPayload("courier-a", after),
            ],
          );
          // (3) Each observed column, alone, bumps the right courier(s) ONCE
          // (measured with SET CONSTRAINTS ALL IMMEDIATE inside a rolled-back
          // transaction, so each starts from the same row).
          const observedWrites = {
            attemptNo: [`"attemptNo" = "attemptNo" + 1`],
            courierId: [`"courierId" = 'courier-b'`],
            deliveryId: [`"deliveryId" = 'delivery-a2'`],
            goodsCustody: [`"goodsCustody" = 'WITH_COURIER'`],
            instruction: [`instruction = 'Volte para a loja agora'`],
            instructionAckAt: [`"instructionAckAt" = now()`],
            instructionAt: [
              `"instructionAt" = "instructionAt" + interval '1 minute'`,
            ],
            instructionSeq: [`"instructionSeq" = "instructionSeq" + 1`],
            intentId: [`"intentId" = 'gesto-outra-intencao'`],
            kind: [`kind = 'WRONG_ADDRESS'`],
            notifiedAt: [`"notifiedAt" = now()`],
            resolution: [`resolution = 'RETRY_NOW'`, "inc-2"],
            resolvedAt: [
              `"resolvedAt" = "resolvedAt" + interval '1 minute'`,
              "inc-2",
            ],
            runId: [`"runId" = 'run-a2'`],
            seenAt: [`"seenAt" = "seenAt" + interval '1 minute'`],
            status: [`status = 'IN_REVIEW'`],
            version: [`version = version + 1`],
          };
          assert.deepEqual(Object.keys(observedWrites), INCIDENT_OBSERVED);
          const probe = async (statement) => {
            await writer.query("BEGIN");
            try {
              const before = await revisions(writer);
              await writer.query(statement);
              await writer.query("SET CONSTRAINTS ALL IMMEDIATE");
              return delta(before, await revisions(writer));
            } finally {
              await writer.query("ROLLBACK");
            }
          };
          const bumps = {};
          for (const [column, [set, id = "inc-1"]] of Object.entries(
            observedWrites,
          ))
            bumps[column] = await probe(
              `UPDATE "DeliveryIncident" SET ${set} WHERE id = '${id}'`,
            );
          assert.deepEqual(
            bumps,
            Object.fromEntries(
              INCIDENT_OBSERVED.map((column) => [
                column,
                column === "courierId"
                  ? { "courier-a": 1, "courier-b": 1 }
                  : { "courier-a": 1 },
              ]),
            ),
          );
          // (4) Everything the view does not read stays silent: the portal's
          // own read stamp, who saw/instructed/resolved, the report text, the
          // routing, the reference, updatedAt; the same-value write; the
          // thread; an incident without courier; and DeliveryOrder's attempt
          // columns ALONE (boundary: every writer of attemptEndedAt writes an
          // observed column in the same transaction).
          const silent = {
            "DeliveryIncident.instructionFetchedAt": `UPDATE "DeliveryIncident" SET "instructionFetchedAt" = now() WHERE id = 'inc-1'`,
            "DeliveryIncident.seenBy": `UPDATE "DeliveryIncident" SET "seenBy" = 'user:outro' WHERE id = 'inc-1'`,
            "DeliveryIncident.instructionBy": `UPDATE "DeliveryIncident" SET "instructionBy" = 'user:outro' WHERE id = 'inc-1'`,
            "DeliveryIncident.resolvedBy": `UPDATE "DeliveryIncident" SET "resolvedBy" = 'user:outro' WHERE id = 'inc-2'`,
            "DeliveryIncident.note": `UPDATE "DeliveryIncident" SET note = 'portao azul' WHERE id = 'inc-1'`,
            "DeliveryIncident.reportedBy": `UPDATE "DeliveryIncident" SET "reportedBy" = 'courier:outro' WHERE id = 'inc-1'`,
            "DeliveryIncident.reasonCode": `UPDATE "DeliveryIncident" SET "reasonCode" = 'OTHER' WHERE id = 'inc-1'`,
            "DeliveryIncident.requestedAction": `UPDATE "DeliveryIncident" SET "requestedAction" = 'REDELIVER' WHERE id = 'inc-1'`,
            "DeliveryIncident.severity": `UPDATE "DeliveryIncident" SET severity = 'CRITICAL' WHERE id = 'inc-1'`,
            "DeliveryIncident.routedTo": `UPDATE "DeliveryIncident" SET "routedTo" = 'BILLS' WHERE id = 'inc-1'`,
            "DeliveryIncident.resolutionRef": `UPDATE "DeliveryIncident" SET "resolutionRef" = '{"chargeId":"c1"}' WHERE id = 'inc-1'`,
            "DeliveryIncident.updatedAt": `UPDATE "DeliveryIncident" SET "updatedAt" = now() + interval '1 minute' WHERE id = 'inc-1'`,
            "DeliveryIncident.status (same value)": `UPDATE "DeliveryIncident" SET status = status, version = version WHERE id = 'inc-1'`,
            "DeliveryIncidentEntry INSERT": `INSERT INTO "DeliveryIncidentEntry" (id, "tenantId", "branchId", "incidentId", seq, type, actor) VALUES ('entry-silent', 'tenant-a', 'branch-a', 'inc-1', 9, 'SEEN', 'user:fixture')`,
            "DeliveryIncident INSERT without courier": `INSERT INTO "DeliveryIncident" (id, "tenantId", "branchId", "deliveryId", "attemptNo", kind, source, "reportedBy", status, severity, "updatedAt") VALUES ('inc-system', 'tenant-a', 'branch-a', 'delivery-free', 0, 'PAYMENT_CONFLICT', 'SYSTEM', 'system:fixture', 'OPEN', 'CRITICAL', now())`,
            "DeliveryOrder.attemptEndedAt alone": `UPDATE "DeliveryOrder" SET "attemptEndedAt" = now(), "attemptEndedBy" = 'user:fixture', "attemptEndIncidentId" = 'inc-1' WHERE id = 'delivery-a1'`,
          };
          const silentBumps = {};
          for (const [name, statement] of Object.entries(silent))
            silentBumps[name] = await probe(statement);
          assert.deepEqual(
            silentBumps,
            Object.fromEntries(Object.keys(silent).map((name) => [name, {}])),
          );
          // Every probe rolled back: nothing was ever sent.
          assert.deepEqual(await drain(), []);
          // (5) Reassign committed: both couriers, once each.
          await expectNotified(
            "reassign",
            () =>
              client.query(
                `UPDATE "DeliveryIncident" SET "courierId" = 'courier-c' WHERE id = 'inc-1'`,
              ),
            (after) => [
              incidentPayload("courier-a", after),
              incidentPayload("courier-c", after),
            ],
          );
          for (const message of heard) {
            assert.match(message, IDS_ONLY);
            for (const text of [
              "Aguarde",
              "portaria",
              "CUSTOMER_ABSENT",
              "gesto-",
              "Cliente sintetico",
            ])
              assert.ok(!message.includes(text), message);
          }
          v3.incidents = {
            migration: MIGRATIONS.incidents,
            installMovesNoRevisionAndSendsNothing: true,
            existingDeliveriesOnlyGainNullAttemptColumns: true,
            n1DeliveryWriterKeepsWorking: true,
            observedColumns: INCIDENT_OBSERVED,
            reportThreadRepeatAndStopWriteOneTransaction: {
              notificationsWhileOpen: 0,
              revisionsAtCommit: 1,
              notificationsAtCommit: 1,
            },
            rolledBackTransactionNotifications: 0,
            rolledBackSavepointNotifications: 0,
            eachObservedColumnBumpsOnce: true,
            courierChangeBumpsBoth: true,
            silentWrites: Object.keys(silent),
            attemptEndedAtAloneIsSilent:
              "boundary: DeliveryOrder trigger unchanged; every attemptEndedAt writer also writes an observed column in the same transaction",
            payloadsObserved: heard.length,
            idsOnly: true,
          };
        } finally {
          await release([client, writer, listener]);
        }
      },
    );
    await check(
      "delivery-incident-rerun-fails-closed-and-lock-timeout-rolls-back-everything",
      async () => {
        const statements = splitSqlStatements(sql.incidents);
        const rules = statements.map(
          (statement) => classifyStatement(statement).rule,
        );
        assert.equal(rules[0], "transaction-control");
        assert.equal(rules.at(-1), "transaction-control");
        assert.deepEqual(statements.slice(1, 3), [
          "SET LOCAL lock_timeout = '5s'",
          "SET LOCAL statement_timeout = '15min'",
        ]);
        assert.equal(
          rules.filter((rule) => rule === "function-or-procedure").length,
          1,
        );
        assert.equal(rules.filter((rule) => rule === "do-block").length, 1);
        const functionIndex = rules.indexOf("function-or-procedure");
        const doIndex = rules.indexOf("do-block");
        const firstForeignKey = statements.findIndex((statement) =>
          /REFERENCES "DeliveryOrder"/u.test(statement),
        );
        const firstAddColumn = rules.indexOf("add-column");
        assert.ok(
          statements
            .slice(firstAddColumn, -1)
            .every((statement) =>
              /ALTER TABLE "DeliveryOrder" ADD COLUMN "attemptEnd/u.test(
                statement,
              ),
            ),
        );
        assert.ok(firstForeignKey > 2 && firstAddColumn > doIndex);
        assert.equal(firstAddColumn, statements.length - 4);
        const [client, listener] = await freshN1("incident_rerun", 2);
        try {
          await applyV3Before(client, "incidents");
          await client.query(sql.incidents);
          await insertIncident(client, "inc-rerun");
          const catalog = async () => ({
            objects: await incidentObjects(client),
            tables: (
              await client.query(
                `SELECT c.oid::int AS oid, c.relname AS name FROM pg_class c WHERE c.relname IN ('DeliveryIncident', 'DeliveryIncidentEntry') ORDER BY 2`,
              )
            ).rows,
            triggers: (
              await client.query(
                `SELECT t.oid::int AS oid, pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgrelid = to_regclass('"DeliveryIncident"') ORDER BY t.tgname`,
              )
            ).rows,
            function: (
              await client.query(
                `SELECT p.oid::int AS oid, md5(pg_get_functiondef(p.oid)) AS definition FROM pg_proc p WHERE p.proname = 'courier_portal_delivery_incident_changed'`,
              )
            ).rows,
            incidents: await scalar(
              client,
              `SELECT count(*)::int AS n FROM "DeliveryIncident"`,
            ),
            revisions: await revisions(client),
          });
          const drain = await listen(listener);
          const installed = await catalog();
          // The whole file again fails CLOSED on the first CREATE TABLE and
          // changes nothing (one BEGIN ... COMMIT envelope).
          await rejectsSql(client, sql.incidents, "42P07");
          await client.query("ROLLBACK");
          assert.deepEqual(await catalog(), installed);
          // The idempotent pieces alone (function OR REPLACE, the DO block
          // guarded by pg_trigger) are no-ops with the same OIDs.
          await client.query(statements[functionIndex]);
          await client.query(statements[doIndex]);
          assert.deepEqual(await catalog(), installed);
          assert.deepEqual(await drain(), []);
          v3.incidents.rerun = {
            statementRules: rules,
            wholeFileRerunSqlstate: "42P07",
            wholeFileRerunChangesNothing: true,
            functionAndDoBlockRerunAreNoopWithSameOids: true,
            notificationsSent: 0,
          };
        } finally {
          await release([client, listener]);
        }
        // (a) A DeliveryOrder WRITER holds its row: the first composite FK
        // (SHARE ROW EXCLUSIVE on DeliveryOrder) waits, readers pass, a new
        // writer queues and is refused by its own lock_timeout, and at 5 s the
        // whole migration rolls back.
        const [migrator, holder, reader, writer] = await freshN1(
          "incident_lock_writer",
          4,
        );
        let writerWaitMs;
        try {
          await applyV3Before(migrator, "incidents");
          await holder.query("BEGIN");
          await holder.query(
            `UPDATE "DeliveryOrder" SET "etaMinutes" = 9 WHERE id = 'delivery-a1'`,
          );
          for (const statement of statements.slice(0, firstForeignKey))
            await migrator.query(statement);
          const started = Date.now();
          const pending = migrator.query(statements[firstForeignKey]).then(
            () => null,
            (error) => error,
          );
          await waitForLockWait(reader, migrator.processID);
          assert.deepEqual(
            (
              await reader.query(
                `SELECT c.relname AS relation, l.mode, l.granted FROM pg_locks l JOIN pg_class c ON c.oid = l.relation WHERE l.pid = $1 AND c.relname = 'DeliveryOrder' ORDER BY l.mode`,
                [migrator.processID],
              )
            ).rows,
            [
              {
                relation: "DeliveryOrder",
                mode: "ShareRowExclusiveLock",
                granted: false,
              },
            ],
          );
          await reader.query("SET lock_timeout = '150ms'");
          assert.ok(
            (await scalar(
              reader,
              `SELECT count(*)::int AS n FROM "DeliveryOrder"`,
            )) > 0,
          );
          await reader.query("SET lock_timeout = 0");
          await writer.query("SET lock_timeout = '150ms'");
          await rejectsSql(
            writer,
            `UPDATE "DeliveryOrder" SET "etaMinutes" = 3 WHERE id = 'delivery-b1'`,
            "55P03",
          );
          await writer.query("SET lock_timeout = 0");
          const failure = await pending;
          writerWaitMs = Date.now() - started;
          assert.equal(failure?.code, "55P03");
          assert.ok(writerWaitMs >= 4500 && writerWaitMs < 15000);
          await migrator.query("ROLLBACK");
          await holder.query("COMMIT");
          assert.deepEqual(await incidentObjects(reader), INCIDENTS_ABSENT);
          await migrator.query(sql.incidents);
          assert.deepEqual(await incidentObjects(reader), INCIDENTS_INSTALLED);
        } finally {
          await release([migrator, holder, reader, writer]);
        }
        // (b) A long DeliveryOrder READER: everything before the three
        // ADD COLUMN applies, the first ADD COLUMN waits for ACCESS EXCLUSIVE
        // and new readers queue behind it (the boundary lock_timeout bounds),
        // then the whole migration — tables, function, triggers — rolls back.
        const [migratorB, holderB, readerB] = await freshN1(
          "incident_lock_reader",
          3,
        );
        let readerWaitMs;
        try {
          await applyV3Before(migratorB, "incidents");
          await holderB.query("BEGIN");
          await holderB.query(`SELECT count(*) FROM "DeliveryOrder"`);
          for (const statement of statements.slice(0, firstAddColumn))
            await migratorB.query(statement);
          const started = Date.now();
          const pending = migratorB.query(statements[firstAddColumn]).then(
            () => null,
            (error) => error,
          );
          await waitForLockWait(readerB, migratorB.processID);
          assert.deepEqual(
            (
              await readerB.query(
                `SELECT l.mode, l.granted FROM pg_locks l JOIN pg_class c ON c.oid = l.relation WHERE l.pid = $1 AND c.relname = 'DeliveryOrder' AND NOT l.granted`,
                [migratorB.processID],
              )
            ).rows,
            [{ mode: "AccessExclusiveLock", granted: false }],
          );
          await readerB.query("SET lock_timeout = '150ms'");
          await rejectsSql(
            readerB,
            `SELECT count(*) FROM "DeliveryOrder"`,
            "55P03",
          );
          await readerB.query("SET lock_timeout = 0");
          const failure = await pending;
          readerWaitMs = Date.now() - started;
          assert.equal(failure?.code, "55P03");
          assert.ok(readerWaitMs >= 4500 && readerWaitMs < 15000);
          await migratorB.query("ROLLBACK");
          await holderB.query("COMMIT");
          assert.deepEqual(await incidentObjects(readerB), INCIDENTS_ABSENT);
          await migratorB.query(sql.incidents);
          assert.deepEqual(await incidentObjects(readerB), INCIDENTS_INSTALLED);
        } finally {
          await release([migratorB, holderB, readerB]);
        }
        v3.incidents.failure = {
          singleTransactionEnvelope: true,
          migrationLockTimeoutMs: 5000,
          sqlstate: "55P03",
          writerHolder: {
            waitingOn: "DeliveryOrder",
            lockMode: "ShareRowExclusiveLock",
            readersPassedWithLockTimeoutMs: 150,
            newWriterRefusedSqlstate: "55P03",
            observedWaitMs: Math.round(writerWaitMs / 100) * 100,
          },
          readerHolder: {
            waitingOn: "DeliveryOrder",
            lockMode: "AccessExclusiveLock",
            newReadersQueueBehindPendingAddColumnAtMostLockTimeoutMs: 5000,
            observedWaitMs: Math.round(readerWaitMs / 100) * 100,
          },
          failureRollsBackTablesFunctionTriggersAndColumns: true,
          retryAfterFailureApplied: true,
        };
      },
    );
    await check(
      "delivery-incident-null-shapes-refused-by-named-checks-and-write-path-shapes-accepted",
      async () => {
        const [client] = await freshN1("incident_checks", 1);
        try {
          await applyV3Before(client, "incidents");
          await client.query(sql.incidents);
          const now = new Date();
          await insertIncident(client, "ok-thread", { attemptNo: 50 });
          await insertEntry(client, "entry-ok", "ok-thread", 1);
          const accepted = [
            {},
            { deliveryId: null, kind: "COURIER_UNABLE" },
            {
              kind: "PAYMENT_CONFLICT",
              source: "SYSTEM",
              reportedBy: "system:fixture",
              intentId: null,
              courierId: null,
              status: "ROUTED",
              routedTo: "BILLS",
              severity: "CRITICAL",
              resolutionRef: { chargeId: "charge-1" },
            },
            {
              kind: "WRONG_ADDRESS",
              status: "IN_REVIEW",
              seenAt: now,
              seenBy: "user:fixture",
              instruction: "Volte para a loja",
              instructionSeq: 1,
              instructionAt: now,
              instructionBy: "user:fixture",
              instructionFetchedAt: now,
              instructionAckAt: now,
            },
            {
              kind: "STORE_CANCELLED_IN_ROUTE",
              source: "OPERATOR",
              reportedBy: "user:fixture",
              intentId: null,
              status: "RESOLVED",
              resolution: "CANCELLED",
              resolvedAt: now,
              resolvedBy: "user:fixture",
              goodsCustody: "WITH_COURIER",
            },
          ];
          for (const [index, extra] of accepted.entries())
            await insertIncident(client, `ok-${index}`, {
              attemptNo: 10 + index,
              ...extra,
            });
          const refused = [
            [{ kind: "OUTRO" }, "vocabulary_check"],
            [{ deliveryId: null }, "target_check"],
            [{ intentId: null }, "report_check"],
            [{ note: "x".repeat(141) }, "report_check"],
            [{ seenAt: now }, "seen_check"],
            [{ instructionAckAt: now }, "instruction_check"],
            [{ status: "RESOLVED" }, "resolution_check"],
            [{ status: "ROUTED" }, "resolution_check"],
          ];
          const refusals = [];
          for (const [index, [extra, name]] of refused.entries()) {
            const error = await insertIncident(client, `no-${index}`, {
              attemptNo: 100 + index,
              ...extra,
            }).then(
              () => null,
              (caught) => caught,
            );
            refusals.push({ code: error?.code, constraint: error?.constraint });
            assert.deepEqual(refusals.at(-1), {
              code: "23514",
              constraint: `DeliveryIncident_${name}`,
            });
          }
          // INC05 in the catalog: a second ACTIVE report of the same kind in
          // the same attempt collides on the partial unique index.
          const second = await insertIncident(client, "no-second", {
            attemptNo: 10,
          }).then(
            () => null,
            (caught) => caught,
          );
          assert.equal(second?.code, "23505");
          assert.equal(second?.constraint, "DeliveryIncident_active_stop_key");
          // NULL never passes: each column nulled over a valid shape makes
          // every installed CHECK TRUE or FALSE, never NULL.
          const nulls = [];
          for (const table of ["DeliveryIncident", "DeliveryIncidentEntry"]) {
            const checks = (
              await client.query(
                `SELECT conname AS name, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conrelid = $1::regclass AND contype = 'c' ORDER BY conname`,
                [`"${table}"`],
              )
            ).rows;
            const columns = (
              await client.query(
                `SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type FROM pg_attribute a WHERE a.attrelid = $1::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
                [`"${table}"`],
              )
            ).rows;
            const bases = (
              await client.query(
                `SELECT to_jsonb(t) AS row FROM "${table}" t ORDER BY id`,
              )
            ).rows.map((row) => row.row);
            assert.ok(bases.length > 0);
            const select = columns
              .map(
                (column, index) =>
                  `$${index + 1}::${column.type} AS "${column.name}"`,
              )
              .join(", ");
            for (const base of bases)
              for (const nulled of columns)
                for (const constraint of checks) {
                  const values = columns.map((column) => {
                    if (column.name === nulled.name) return null;
                    const value = base[column.name];
                    return value !== null && typeof value === "object"
                      ? JSON.stringify(value)
                      : value;
                  });
                  const expression = constraint.def
                    .replace(/^CHECK\s*/u, "")
                    .replace(/\s+NOT VALID$/u, "");
                  const result = await client.query(
                    `SELECT (${expression}) AS ok FROM (SELECT ${select}) AS t`,
                    values,
                  );
                  if (result.rows[0].ok === null)
                    nulls.push(`${constraint.name}:${nulled.name}`);
                }
          }
          assert.deepEqual(nulls, []);
          v3.incidents.checks = {
            writePathShapesAccepted: accepted.length,
            refusedByNamedCheck: refusals.length,
            secondActiveSameKindSameAttempt:
              "23505 DeliveryIncident_active_stop_key",
            checkEvaluatesNullForSomeNulledColumn: 0,
          };
        } finally {
          await release([client]);
        }
      },
    );
    // ===== ENTREGAS V3 5.5 (28/09/2026): the replan wakes the portal =====
    // `20260928140000_revisao_do_plano_no_portal` adds two NEW deferred
    // constraint triggers, on DeliveryOrder.legPlanRevision and
    // DeliveryRun.planRevision, that call the SAME 3.1 functions. No function
    // is created or replaced. The schema under test is the 3.1 portal, the 3.6
    // notify and the 5.2 plan columns; then the original bytes.
    const applyPlanPrerequisites = async (client) => {
      await applyPortal(client);
      await client.query(sql.courierPortalNotify);
      await client.query(sql.planoDaCorrida);
    };
    const planTriggers = async (client) =>
      (
        await client.query(
          `SELECT c.relname AS "table", t.tgname AS name, p.proname AS fn, array(SELECT a.attname::text FROM unnest(t.tgattr::int2[]) AS k(attnum) JOIN pg_attribute a ON a.attrelid = t.tgrelid AND a.attnum = k.attnum ORDER BY a.attname) AS columns, t.tgconstraint <> 0 AS "constraint", t.tgdeferrable AS deferrable, t.tginitdeferred AS deferred, (t.tgtype & 1) = 1 AS "rowLevel", (t.tgtype & 2) = 0 AND (t.tgtype & 64) = 0 AS after, t.tgenabled AS enabled FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid JOIN pg_proc p ON p.oid = t.tgfoid WHERE NOT t.tgisinternal AND t.tgname LIKE '%\\_courier\\_portal\\_plan\\_update' ORDER BY t.tgname`,
        )
      ).rows;
    const planTrigger = (table, column, fn) => ({
      table,
      name: `${table}_courier_portal_plan_update`,
      fn,
      columns: [column],
      constraint: true,
      deferrable: true,
      deferred: true,
      rowLevel: true,
      after: true,
      enabled: "O",
    });
    const PLAN_TRIGGERS = [
      planTrigger(
        "DeliveryOrder",
        "legPlanRevision",
        "courier_portal_delivery_order_changed",
      ),
      planTrigger(
        "DeliveryRun",
        "planRevision",
        "courier_portal_delivery_run_changed",
      ),
    ];
    const courierFunctions = async (client) =>
      (
        await client.query(
          `SELECT p.oid::int AS oid, p.proname AS name, md5(pg_get_functiondef(p.oid)) AS definition FROM pg_proc p WHERE p.proname LIKE 'courier\\_%' ORDER BY p.proname`,
        )
      ).rows;
    await check(
      "plano-no-portal-plan-revisions-bump-once-and-plan-rows-stay-silent",
      async () => {
        const [client, writer, listener] = await freshN1("plano_portal", 3);
        try {
          await applyPlanPrerequisites(client);
          const drain = await listen(listener);
          // Before the migration a write of the plan columns alone (what a
          // replan can be) moves no revision and wakes nobody.
          await client.query(
            `UPDATE "DeliveryOrder" SET "legPlanRevision"=2 WHERE id='delivery-a1'`,
          );
          await client.query(
            `UPDATE "DeliveryRun" SET "planRevision"=2 WHERE id='run-a2'`,
          );
          assert.deepEqual(await revisions(client), {});
          assert.deepEqual(await drain(), []);
          assert.deepEqual(await planTriggers(client), []);
          const functionsBefore = await courierFunctions(client);
          assert.equal(functionsBefore.length, 7);
          await client.query(sql.planoNoPortal);
          assert.deepEqual(await planTriggers(client), PLAN_TRIGGERS);
          assert.deepEqual(await portalObjects(client), {
            table: '"CourierPortalRevision"',
            attemptNo: 1,
            functions: 6,
            triggers: 12,
            notifyingFunctions: 1,
          });
          // No function created or replaced: same OIDs, same definitions.
          assert.deepEqual(await courierFunctions(client), functionsBefore);
          // Installing sends nothing and bumps nothing.
          assert.deepEqual(await drain(), []);
          assert.deepEqual(await revisions(client), {});
          const heard = [];
          const payload = (
            courier,
            revisionsNow,
            tenant = "tenant-a",
            branch = "branch-a",
          ) => `${tenant}:${branch}:${courier}:${revisionsNow[courier]}`;
          const expectNotified = async (label, action, expected) => {
            const before = await revisions(client);
            await action();
            const after = await revisions(client);
            const got = await drain();
            heard.push(...got);
            const wanted =
              typeof expected === "function"
                ? expected(after, before)
                : expected;
            assert.deepEqual(got, [...wanted].sort(), label);
            if (wanted.length === 0)
              assert.deepEqual(after, before, `${label}: revisions`);
            return { before, after };
          };
          // (1) The stop's plan revision alone: its courier, once.
          const stop = await expectNotified(
            "stop-plan-revision",
            () =>
              client.query(
                `UPDATE "DeliveryOrder" SET "legPlanRevision"=3 WHERE id='delivery-a2'`,
              ),
            (after) => [payload("courier-a", after)],
          );
          assert.deepEqual(delta(stop.before, stop.after), { "courier-a": 1 });
          // (2) The run's plan revision alone (a replan that keeps no stop).
          const run = await expectNotified(
            "run-plan-revision",
            () =>
              client.query(
                `UPDATE "DeliveryRun" SET "planRevision"=3 WHERE id='run-b'`,
              ),
            (after) => [payload("courier-b", after)],
          );
          assert.deepEqual(delta(run.before, run.after), { "courier-b": 1 });
          // (3) The replan transaction: the run head and every kept stop with
          // the new leg. Nothing while it is open; ONE bump and ONE
          // notification at COMMIT.
          await writer.query("BEGIN");
          for (const statement of [
            `UPDATE "DeliveryRun" SET "planRevision"=4, "planAppliedAt"=now(), "planReason"='STOP_CANCELLED', "planStartState"='UNCERTAIN' WHERE id='run-a2'`,
            `UPDATE "DeliveryOrder" SET "legPlanRevision"=4, "legFromKind"='STOP', "legFromDeliveryId"='delivery-a1', "legTargetLatitude"=-23.5, "legTargetLongitude"=-46.6, "routeGeometry"='[[-46.6,-23.5],[-46.61,-23.51]]' WHERE id='delivery-a2'`,
            `UPDATE "DeliveryOrder" SET "legPlanRevision"=4, "legFromKind"='STOP', "legFromDeliveryId"='delivery-a2', "legTargetLatitude"=-23.5, "legTargetLongitude"=-46.6 WHERE id='delivery-a1'`,
          ])
            await writer.query(statement);
          assert.deepEqual(await drain(), [], "nothing before COMMIT");
          const replan = await expectNotified(
            "replan-one-commit",
            () => writer.query("COMMIT"),
            (after) => [payload("courier-a", after)],
          );
          assert.deepEqual(delta(replan.before, replan.after), {
            "courier-a": 1,
          });
          // (4) Dispatch writes the status (3.1 trigger) and revision 1 of
          // the leg (5.5 trigger) on the SAME row: still once.
          const dispatch = await expectNotified(
            "dispatch-both-triggers-same-row",
            () =>
              client.query(
                `UPDATE "DeliveryOrder" SET status='DISPATCHED', "dispatchedAt"=now(), "legPlanRevision"=1, "legFromKind"='STORE' WHERE id='delivery-c1'`,
              ),
            (after) => [payload("courier-c", after)],
          );
          assert.deepEqual(delta(dispatch.before, dispatch.after), {
            "courier-c": 1,
          });
          // (5) ROLLBACK and a rolled-back savepoint: nothing.
          await expectNotified(
            "rollback",
            async () => {
              await writer.query("BEGIN");
              await writer.query(
                `UPDATE "DeliveryRun" SET "planRevision"=5 WHERE id='run-a2'`,
              );
              await writer.query(
                `UPDATE "DeliveryOrder" SET "legPlanRevision"=5 WHERE id='delivery-a2'`,
              );
              await writer.query("ROLLBACK");
            },
            [],
          );
          await expectNotified(
            "savepoint-rolled-back",
            async () => {
              await writer.query("BEGIN");
              await writer.query("SAVEPOINT plan");
              await writer.query(
                `UPDATE "DeliveryOrder" SET "legPlanRevision"=6 WHERE id='delivery-b1'`,
              );
              await writer.query("ROLLBACK TO SAVEPOINT plan");
              await writer.query(
                `UPDATE "DeliveryOrder" SET "etaMinutes"=12 WHERE id='delivery-b1'`,
              );
              await writer.query("COMMIT");
            },
            [],
          );
          // (6) Silence: same-value writes, the plan columns that always
          // travel WITH a revision, a stop without courier, and every write
          // of the plan document table (preview, expiry, received and
          // acknowledged stamps of 5.7).
          await expectNotified(
            "silent-plan-writes",
            async () => {
              await client.query(
                `UPDATE "DeliveryOrder" SET "legPlanRevision"="legPlanRevision" WHERE id='delivery-a1'`,
              );
              await client.query(
                `UPDATE "DeliveryRun" SET "planRevision"="planRevision" WHERE id='run-a2'`,
              );
              await client.query(
                `UPDATE "DeliveryOrder" SET "legFromKind"='POINT', "legFromDeliveryId"=NULL, "legTargetLatitude"=-23.51, "legTargetLongitude"=-46.61, "returnRouteSource"='osrm' WHERE id='delivery-a1'`,
              );
              await client.query(
                `UPDATE "DeliveryRun" SET "planAppliedAt"=now(), "planReason"='OPERATOR', "planStartState"='ON_PLAN' WHERE id='run-a2'`,
              );
              await client.query(
                `UPDATE "DeliveryOrder" SET "legPlanRevision"=2 WHERE id='delivery-free'`,
              );
              await client.query(
                `INSERT INTO "DeliveryRunPlanRevision" (id, "tenantId", "branchId", "runId", "courierId", "baseRevision", state, reason, "startPoint", sequence, legs, "validUntil") VALUES ('plan-preview', 'tenant-a', 'branch-a', 'run-a2', 'courier-a', 4, 'PREVIEW', 'OPERATOR', '{"kind":"STORE"}', '[]', '[]', now() + interval '5 minutes')`,
              );
              await client.query(
                `UPDATE "DeliveryRunPlanRevision" SET state='EXPIRED' WHERE id='plan-preview'`,
              );
              await client.query(
                `INSERT INTO "DeliveryRunPlanRevision" (id, "tenantId", "branchId", "runId", "courierId", revision, "baseRevision", state, reason, "startPoint", sequence, legs, "appliedAt") VALUES ('plan-applied', 'tenant-a', 'branch-a', 'run-a2', 'courier-a', 4, 3, 'APPLIED', 'STOP_CANCELLED', '{"kind":"STORE"}', '[]', '[]', now())`,
              );
              await client.query(
                `UPDATE "DeliveryRunPlanRevision" SET "portalReceivedAt"=now() WHERE id='plan-applied'`,
              );
              await client.query(
                `UPDATE "DeliveryRunPlanRevision" SET "portalAcknowledgedAt"=now(), "acknowledgedVia"='PORTAL' WHERE id='plan-applied'`,
              );
            },
            [],
          );
          // (7) Another tenant: its own ids.
          await expectNotified(
            "other-tenant",
            () =>
              client.query(
                `UPDATE "DeliveryRun" SET "planRevision"=2 WHERE id='run-x'`,
              ),
            (after) => [payload("courier-x", after, "tenant-b", "branch-b")],
          );
          // (8) The 3.1 triggers are untouched: a routeSeq write bumps once.
          await expectNotified(
            "portal-3-1-trigger-unchanged",
            () =>
              client.query(
                `UPDATE "DeliveryOrder" SET "routeSeq"=7 WHERE id='delivery-b1'`,
              ),
            (after) => [payload("courier-b", after)],
          );
          for (const message of heard) assert.match(message, IDS_ONLY);
          v3.planoNoPortal = {
            migration: MIGRATIONS.planoNoPortal,
            planOnlyWriteBeforeMigrationSilent: true,
            triggers: PLAN_TRIGGERS.map(({ table, name, fn, columns }) => ({
              table,
              name,
              fn,
              columns,
            })),
            deferredConstraintRowAfter: true,
            functionsCreatedOrReplaced: 0,
            installSendsNothingAndBumpsNothing: true,
            stopPlanRevisionBumpsItsCourierOnce: true,
            runPlanRevisionBumpsItsCourierOnce: true,
            notificationsWhileReplanOpen: 0,
            replanTransactionNotifications: 1,
            dispatchBothTriggersSameRowBumpsOnce: true,
            rolledBackTransactionNotifications: 0,
            rolledBackSavepointNotifications: 0,
            silentWrites: [
              "same-value-plan-revisions",
              "plan-columns-without-revision",
              "stop-without-courier",
              "plan-preview-insert-and-expiry",
              "portal-received-and-acknowledged-stamps",
            ],
            otherTenantCarriesOwnIds: true,
            portal31TriggersUnchanged: true,
            payloadsObserved: heard.length,
            idsOnly: true,
          };
        } finally {
          await release([client, writer, listener]);
        }
      },
    );
    await check(
      "plano-no-portal-idempotent-rerun-and-lock-timeout-rollback",
      async () => {
        const [client, listener] = await freshN1("plano_portal_rerun", 2);
        try {
          await applyPlanPrerequisites(client);
          await client.query(sql.planoNoPortal);
          await client.query(
            `UPDATE "DeliveryOrder" SET "legPlanRevision"=2 WHERE id='delivery-a1'`,
          );
          const catalog = async () => ({
            triggers: (
              await client.query(
                `SELECT t.oid::int AS oid, t.tgname AS name, pg_get_triggerdef(t.oid) AS definition FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname LIKE '%\\_courier\\_portal\\_%' ORDER BY t.tgname`,
              )
            ).rows,
            functions: await courierFunctions(client),
            revisions: await revisions(client),
          });
          const drain = await listen(listener);
          const installed = await catalog();
          assert.equal(installed.triggers.length, 12);
          assert.deepEqual(installed.revisions, { "courier-a": 1 });
          await client.query(sql.planoNoPortal);
          for (const statement of splitSqlStatements(sql.planoNoPortal))
            await client.query(statement);
          assert.deepEqual(await catalog(), installed);
          assert.deepEqual(await drain(), []);
          v3.planoNoPortal.rerun = {
            wholeFileAndStatementByStatementRerunsAreNoop: true,
            triggerOidsAndDefinitionsUnchanged: true,
            functionOidsAndDefinitionsUnchanged: true,
            revisionsUnchanged: true,
            notificationsSent: 0,
          };
        } finally {
          await release([client, listener]);
        }
        const [migrator, holder, reader, writer, listenerB] = await freshN1(
          "plano_portal_failure",
          5,
        );
        try {
          await applyPlanPrerequisites(migrator);
          const statements = splitSqlStatements(sql.planoNoPortal);
          const rules = statements.map(
            (statement) => classifyStatement(statement).rule,
          );
          assert.deepEqual(rules, [
            "transaction-control",
            "session-setting",
            "session-setting",
            "do-block",
            "transaction-control",
          ]);
          assert.deepEqual(statements.slice(1, 3), [
            "SET LOCAL lock_timeout = '5s'",
            "SET LOCAL statement_timeout = '60s'",
          ]);
          const drain = await listen(listenerB);
          // A run writer holds DeliveryRun (an unobserved column: silent).
          // The block takes DeliveryOrder first, then waits for DeliveryRun.
          await holder.query("BEGIN");
          await holder.query(
            `UPDATE "DeliveryRun" SET "updatedAt"=now() WHERE id='run-b'`,
          );
          const doIndex = rules.indexOf("do-block");
          for (const statement of statements.slice(0, doIndex))
            await migrator.query(statement);
          const started = Date.now();
          const pending = migrator.query(statements[doIndex]).then(
            () => null,
            (error) => error,
          );
          await waitForLockWait(reader, migrator.processID);
          const locks = (
            await reader.query(
              `SELECT c.relname AS relation, l.mode, l.granted FROM pg_locks l JOIN pg_class c ON c.oid=l.relation WHERE l.pid=$1 AND c.relname IN ('DeliveryOrder', 'DeliveryRun', 'DeliveryRunPlanRevision', 'CourierPortalRevision', 'Bill', 'PublicOrderTicket', 'Courier', 'CourierRunToken') ORDER BY c.relname, l.mode`,
              [migrator.processID],
            )
          ).rows;
          assert.deepEqual(locks, [
            {
              relation: "DeliveryOrder",
              mode: "ShareRowExclusiveLock",
              granted: true,
            },
            {
              relation: "DeliveryRun",
              mode: "ShareRowExclusiveLock",
              granted: false,
            },
          ]);
          // Reads of both tables pass while the migration waits.
          await reader.query("SET lock_timeout='150ms'");
          assert.equal(
            await scalar(
              reader,
              `SELECT count(*)::int AS n FROM "DeliveryOrder"`,
            ),
            5,
          );
          assert.equal(
            await scalar(
              reader,
              `SELECT count(*)::int AS n FROM "DeliveryRun"`,
            ),
            4,
          );
          await reader.query("SET lock_timeout=0");
          // A stop writer waits behind the lock the block already holds, and
          // its own lock_timeout refuses it: the window is bounded by 5 s.
          await writer.query("SET lock_timeout='150ms'");
          await rejectsSql(
            writer,
            `UPDATE "DeliveryOrder" SET "routeSeq"=11 WHERE id='delivery-a1'`,
            "55P03",
          );
          await writer.query("SET lock_timeout=0");
          const failure = await pending;
          const waitedMs = Date.now() - started;
          assert.equal(failure?.code, "55P03");
          assert.ok(waitedMs >= 4500 && waitedMs < 15000);
          await migrator.query("ROLLBACK");
          await holder.query("COMMIT");
          // All of it rolled back: no plan trigger, the ten of 3.1.
          assert.deepEqual(await planTriggers(reader), []);
          assert.equal((await portalObjects(reader)).triggers, 10);
          assert.deepEqual(await revisions(reader), {});
          assert.deepEqual(await drain(), []);
          // The stop writer goes through once the migration is gone.
          await writer.query(
            `UPDATE "DeliveryOrder" SET "routeSeq"=11 WHERE id='delivery-a1'`,
          );
          assert.deepEqual(await drain(), ["tenant-a:branch-a:courier-a:1"]);
          // The retry after the holder is gone applies both triggers.
          await migrator.query(sql.planoNoPortal);
          assert.deepEqual(await planTriggers(reader), PLAN_TRIGGERS);
          await writer.query(
            `UPDATE "DeliveryOrder" SET "legPlanRevision"=2 WHERE id='delivery-a1'`,
          );
          assert.deepEqual(await drain(), ["tenant-a:branch-a:courier-a:2"]);
          v3.planoNoPortal.failure = {
            statementRules: rules,
            singleTransactionEnvelope: true,
            lockOrder: ["DeliveryOrder", "DeliveryRun"],
            waitingOn: "DeliveryRun",
            heldWhileWaiting: "DeliveryOrder",
            lockMode: "ShareRowExclusiveLock",
            readersPassedWithLockTimeoutMs: 150,
            stopWriterRefusedWhileWaitingSqlstate: "55P03",
            sqlstate: "55P03",
            migrationLockTimeoutMs: 5000,
            observedWaitMs: Math.round(waitedMs / 100) * 100,
            rollbackLeavesNoPlanTrigger: true,
            retryAfterFailureApplied: true,
          };
        } finally {
          await release([migrator, holder, reader, writer, listenerB]);
        }
      },
    );
    await check(
      "entregas-v3-prisma-deploy-applies-original-migrations-once",
      async () => {
        const [client] = await freshN1("entregas_deploy", 1);
        try {
          const names = (await readdir(migrationsRoot, { withFileTypes: true }))
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name)
            .sort();
          await copyMigrations(names, join(directory, "all-migrations"));
          await prismaDeploy(
            join(directory, "all-migrations"),
            "entregas_deploy",
          );
          const rows = await ledger(client);
          assert.deepEqual(
            rows.map((row) => row.migration_name),
            names,
          );
          for (const key of ENTREGAS_V3_KEYS)
            assert.equal(
              rows.find((row) => row.migration_name === MIGRATIONS[key])
                .checksum,
              proof.migrations[key].fileSha256,
            );
          assert.deepEqual(await portalObjects(client), {
            table: '"CourierPortalRevision"',
            attemptNo: 1,
            // 4.4: the incident function and its two triggers; 5.5: the two
            // plan-revision triggers of planoNoPortal.
            functions: 7,
            triggers: 14,
            notifyingFunctions: 1,
          });
          assert.deepEqual(await notifyObjects(client), {
            bumpNotifies: true,
            linkFunction: 1,
            linkTriggers: LINK_TRIGGERS,
          });
          assert.deepEqual(await incidentObjects(client), INCIDENTS_INSTALLED);
          assert.equal(
            await scalar(
              client,
              `SELECT count(*)::int AS n FROM pg_trigger WHERE tgname='DeliveryRunReceiptRevision_append_only'`,
            ),
            1,
          );
          assert.deepEqual(
            (
              await client.query(
                `SELECT indisvalid AS valid, indisready AS ready FROM pg_index WHERE indexrelid='"DeliveryOrder_tenantId_branchId_code_idx"'::regclass`,
              )
            ).rows,
            [{ valid: true, ready: true }],
          );
          assert.deepEqual(await revisions(client), {});
          await prismaDeploy(
            join(directory, "all-migrations"),
            "entregas_deploy",
          );
          assert.deepEqual(await ledger(client), rows);
          v3.deploy = {
            migrationsInLedger: rows.length,
            appliedByThisDeploy: ENTREGAS_V3_KEYS.map((key) => MIGRATIONS[key]),
            checksumsEqualFileSha256: true,
            concurrentIndexAppliedOutsideTransactionAndValid: true,
            noRevisionBackfill: true,
            redeployLedgerUnchanged: true,
            prismaVersion,
          };
        } finally {
          await release([client]);
        }
        // A brand-new empty database: the whole history, once.
        await db.query("CREATE DATABASE entregas_fresh");
        const [fresh] = await connectTo("entregas_fresh", 1);
        try {
          const names = (await readdir(migrationsRoot, { withFileTypes: true }))
            .filter((entry) => entry.isDirectory())
            .map((entry) => entry.name)
            .sort();
          await prismaDeploy(
            join(directory, "all-migrations"),
            "entregas_fresh",
          );
          const rows = await ledger(fresh);
          assert.deepEqual(
            rows.map((row) => row.migration_name),
            names,
          );
          for (const row of rows)
            assert.equal(
              row.checksum,
              hash(
                await readFile(
                  join(migrationsRoot, row.migration_name, "migration.sql"),
                ),
              ),
            );
          assert.deepEqual(await portalObjects(fresh), {
            table: '"CourierPortalRevision"',
            attemptNo: 1,
            // 4.4: the incident function and its two triggers; 5.5: the two
            // plan-revision triggers of planoNoPortal.
            functions: 7,
            triggers: 14,
            notifyingFunctions: 1,
          });
          assert.deepEqual(await notifyObjects(fresh), {
            bumpNotifies: true,
            linkFunction: 1,
            linkTriggers: LINK_TRIGGERS,
          });
          assert.deepEqual(await incidentObjects(fresh), INCIDENTS_INSTALLED);
          await prismaDeploy(
            join(directory, "all-migrations"),
            "entregas_fresh",
          );
          assert.deepEqual(await ledger(fresh), rows);
          v3.deploy.freshEmptyDatabase = {
            migrationsApplied: rows.length,
            checksumsEqualFileSha256: true,
            secondDeployLedgerUnchanged: true,
          };
        } finally {
          await release([fresh]);
        }
      },
    );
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
    for (const client of extraClients) await client.end().catch(() => {});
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
