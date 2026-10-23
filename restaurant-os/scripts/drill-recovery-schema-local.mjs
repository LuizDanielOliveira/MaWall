#!/usr/bin/env node
/**
 * ENSAIO LOCAL DE RECUPERACAO NO SCHEMA ATUAL — backup, conferencia, restore,
 * API restaurada, rollback de codigo e rollback de migration por restore.
 *
 * Por que existe. Os ensaios anteriores (`drill-recovery-fleet-local.mjs`,
 * `drill-artifact-rollback-local.mjs`) foram escritos para UMA execucao: o
 * primeiro tinha o schema 256 escrito no codigo, os dois exigiam PostgreSQL
 * 18 e caminhos de uma estacao Windows. Este roda em qualquer estacao com
 * PostgreSQL >= 16, `age` e Node, e deriva TODO numero de schema do proprio
 * repositorio: o par de commits informado define "atual" e "anterior", e o
 * ensaio exige que o atual seja exatamente o anterior mais as migrations novas.
 *
 * O que ele executa, com o motor REAL de `services/db-backup` (pg_dump com
 * snapshot exportada, age, manifest, fingerprint financeira, verify e restore):
 *
 *   1. exporta e compila os dois commits (git archive, nunca o checkout);
 *   2. cluster PostgreSQL privado em loopback, SCRAM, porta efemera;
 *   3. banco de origem no schema ANTERIOR + seed demo + fixture sintetica;
 *   4. backup B_anterior (o "snapshot antes da migration de risco");
 *   5. `prisma migrate deploy` do commit atual (o deploy), cronometrado;
 *   6. backup B_atual; watchdog; verify raso (`--latest daily`) e profundo;
 *   7. restore de B_atual num banco novo (VERIFIED: migrations, sentinelas,
 *      dinheiro) e `migrate deploy` sem pendencias;
 *   8. smoke de leitura da API ATUAL sobre o restaurado;
 *   9. rollback de CODIGO: smoke da API ANTERIOR sobre o schema atual (e o
 *      que um Redeploy do deployment anterior na Railway faz: a migration nao
 *      volta);
 *  10. rollback de MIGRATION por restore: restaura B_anterior num banco novo,
 *      smoke da API anterior, `migrate deploy` atual de novo (forward),
 *      dinheiro e sentinelas conferidos, smoke da API atual.
 *
 * O destino de objetos e o disco local (`scripts/lib/local-object-store.mjs`):
 * NADA aqui fala com R2, Railway ou banco de producao. Cada relatorio diz isso
 * em `scope`/`notProven`, e os tempos sao LOCAIS — nao sao RTO/RPO de producao.
 *
 *   node scripts/drill-recovery-schema-local.mjs \
 *     --postgres-bin /usr/lib/postgresql/16/bin \
 *     --current-sha <sha40> --previous-sha <sha40> \
 *     --evidence-dir docs/releases/evidence
 *
 * Por padrao B_anterior usa o motor do commit anterior. Quando o motor de
 * backup precisa ser corrigido ANTES de uma migration, informe explicitamente
 * --previous-backup-engine current. O relatorio identifica esse produtor e
 * nao conta a execucao como prova de funcionamento do motor historico.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { childEnvironment, runProcess } from "./drill-restore-fixture.mjs";
import {
  compileArtifact,
  compiledIdentity,
  hashProcessOutput,
} from "./drill-artifact-rollback-local.mjs";
import { schemaIdentity } from "./lib/schema-identity.mjs";
import { createLocalObjectStore } from "./lib/local-object-store.mjs";
import {
  readBackupConfig,
  readRestoreConfig,
  readVerifyConfig,
  readWatchdogConfig,
} from "../services/db-backup/src/config.mjs";
import {
  executeBackup,
  executeRestore,
  executeVerify,
  executeWatchdog,
} from "../services/db-backup/src/core.mjs";
import {
  BackupError,
  describeFailure,
} from "../services/db-backup/src/errors.mjs";
import {
  compareFinancialFingerprints,
  financialCatalogSha256,
  financialFingerprintSha256,
  LATEST_FINANCIAL_CATALOG_VERSION,
  manifestFinancialCatalogVersion,
} from "../services/db-backup/src/financial-fingerprint.mjs";
import { createProcessAdapter } from "../services/db-backup/src/process-adapter.mjs";
import {
  assertCatalogPublicationFixtureAbsent,
  assertCatalogRecoverySnapshot,
  catalogRecoveryFingerprint,
  proveCatalogPublicationRecoveryBarriers,
  readCatalogPublicationRecoverySnapshot,
  seedCatalogPublicationRecoveryFixture,
} from "./lib/catalog-publication-recovery-fixture.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REPO = resolve(ROOT, "..");
const FULL_SHA = /^[a-f0-9]{40}$/u;
const PREFIX = "mawall-artifact-rollback-";
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const seconds = (ms) => Math.round(ms / 10) / 100;

export function parseOptions(args) {
  const allowed = [
    "--postgres-bin",
    "--current-sha",
    "--previous-sha",
    "--evidence-dir",
    "--database-admin-url",
    "--database-prefix",
    "--previous-backup-engine",
  ];
  const values = {};
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index];
    if (!allowed.includes(key) || !args[index + 1] || values[key])
      throw new Error("ARGUMENT_INVALID");
    values[key] = args[index + 1];
  }
  if (
    !values["--postgres-bin"] ||
    !values["--evidence-dir"] ||
    !FULL_SHA.test(values["--current-sha"] ?? "") ||
    !FULL_SHA.test(values["--previous-sha"] ?? "") ||
    values["--current-sha"] === values["--previous-sha"]
  )
    throw new Error("ARTIFACT_IDENTITIES_REQUIRED");
  const previousBackupEngine = values["--previous-backup-engine"] ?? "previous";
  if (!["previous", "current"].includes(previousBackupEngine))
    throw new Error("PREVIOUS_BACKUP_ENGINE_INVALID");
  return {
    postgresBin: resolve(values["--postgres-bin"]),
    currentSha: values["--current-sha"],
    previousSha: values["--previous-sha"],
    previousBackupEngine,
    evidenceDir: resolve(values["--evidence-dir"]),
    ...parseSharedServer(
      values["--database-admin-url"] ?? null,
      values["--database-prefix"] ?? null,
    ),
  };
}

/**
 * SERVIDOR LOCAL JA EXISTENTE em vez de cluster proprio — para a estacao onde
 * o ensaio roda como root (o PostgreSQL recusa `initdb` como root) e ha um
 * servidor de desenvolvimento compartilhado. So loopback, e o ensaio so cria
 * e so apaga bancos `<prefixo>_drill_<32 hex>` e um papel `<prefixo>_ro_<hex>`
 * que ele mesmo registrou; nunca toca outro banco do servidor.
 */
export function parseSharedServer(adminUrl, prefix) {
  if (!adminUrl && !prefix)
    return { databaseAdminUrl: null, databasePrefix: "mawall_test" };
  if (!adminUrl || !prefix || !/^[a-z][a-z0-9]{0,15}$/u.test(prefix))
    throw new Error("SHARED_SERVER_REQUIRES_URL_AND_PREFIX");
  let url;
  try {
    url = new URL(adminUrl);
  } catch {
    throw new Error("SHARED_SERVER_URL_INVALID");
  }
  if (
    url.protocol !== "postgresql:" ||
    url.hostname !== "127.0.0.1" ||
    !url.port ||
    url.search ||
    url.hash
  )
    throw new Error("SHARED_SERVER_MUST_BE_LOOPBACK");
  return { databaseAdminUrl: url.href, databasePrefix: prefix };
}

/**
 * O par de commits precisa formar uma janela de migration REAL: o atual tem
 * todas as migrations do anterior, na mesma ordem, mais pelo menos uma nova
 * no fim. Nenhuma contagem e escrita aqui — ela vem dos dois exports.
 */
export function assertMigrationWindow(previous, current) {
  if (
    !Array.isArray(previous) ||
    !Array.isArray(current) ||
    previous.length === 0 ||
    current.length <= previous.length ||
    previous.some((name, index) => current[index] !== name)
  )
    throw new Error("MIGRATION_WINDOW_INVALID");
  return current.slice(previous.length);
}

/** Nome de evidencia no padrao `recovery-schema<N>-local-<ISO>`. */
export function evidenceStem(migrationCount, now = new Date()) {
  if (!Number.isSafeInteger(migrationCount) || migrationCount <= 0)
    throw new Error("MIGRATION_COUNT_INVALID");
  return `recovery-schema${migrationCount}-local-${now.toISOString().replace(/[:.]/gu, "-")}`;
}

export function assertOwnedDirectory(
  directory,
  owner,
  expected,
  temporaryRoot = tmpdir(),
) {
  const path = resolve(directory);
  if (
    !/^[a-f0-9]{32}$/u.test(expected) ||
    owner !== expected ||
    dirname(path) !== resolve(temporaryRoot) ||
    !path.startsWith(`${resolve(temporaryRoot)}${sep}${PREFIX}`)
  )
    throw new Error("LOCAL_OWNERSHIP_REFUSED");
}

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

function migrationNames(source) {
  return schemaIdentity(join(source, "prisma/migrations"));
}

async function listMigrationDirectories(source) {
  const { readdir } = await import("node:fs/promises");
  return (
    await readdir(join(source, "prisma/migrations"), { withFileTypes: true })
  )
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

const failureCode = (error) => {
  if (error instanceof BackupError) {
    const failure = describeFailure(error);
    return {
      code: failure.code,
      primaryCode: failure.primaryCode,
      causes: [...failure.causes],
    };
  }
  const code = /^[A-Z][A-Z0-9_]{1,100}$/u.test(error?.code ?? "")
    ? error.code
    : /^[A-Z][A-Z0-9_:]{1,140}$/u.test(error?.message ?? "")
      ? error.message
      : "LOCAL_RECOVERY_DRILL_FAILED";
  return { code, primaryCode: code, causes: [] };
};

async function main() {
  const options = parseOptions(process.argv.slice(2));
  const started = Date.now();
  const req = createRequire(join(ROOT, "services/api/package.json"));
  const { Client } = req("pg");
  const environment = childEnvironment();
  const pathKey =
    Object.keys(environment).find((key) => key.toLowerCase() === "path") ??
    "PATH";
  environment[pathKey] = [
    options.postgresBin,
    dirname(process.execPath),
    environment[pathKey] ?? "",
  ].join(delimiter);
  if (process.env.TMPDIR) environment.TMPDIR = process.env.TMPDIR;
  // O adapter real chama psql/pg_dump/pg_restore/age pelo PATH do processo.
  process.env[pathKey] = environment[pathKey];

  const summary = {
    schemaVersion: 1,
    scope: "LOCAL_SCHEMA_RECOVERY_DRILL_FILESYSTEM_OBJECT_STORE",
    label:
      "LOCAL — estação de desenvolvimento, PostgreSQL privado em loopback, destino de objetos em disco. Não é RTO/RPO de produção nem da Railway.",
    status: "RUNNING",
    startedAt: new Date(started).toISOString(),
    currentSha: options.currentSha,
    previousSha: options.previousSha,
    previousBackupEngine: options.previousBackupEngine,
    phase: "preflight",
    operations: {
      R2: 0,
      RAILWAY: 0,
      PRODUCTION_DATABASE: 0,
      EXTERNAL_HTTP: 0,
    },
    objectStoreOperations: {},
    alertsRecorded: [],
    timings: {},
    artifacts: [],
    backups: {},
    restores: {},
    smokes: {},
    migrations: {},
    cleanup: "NOT_CREATED",
    notProven: [
      "R2_S3_PROTOCOL_CREDENTIALS_OBJECT_LOCK_OR_RETENTION",
      "PRODUCTION_DATA_OR_PRODUCTION_BACKUP",
      "POSTGRES_18_SERVER_PARITY_WITH_PRODUCTION",
      "RAILWAY_IMAGE_ROUTING_VOLUME_OR_DEPLOY_ROLLBACK",
      "PRODUCTION_RTO_OR_RPO",
      "WORKERS_REDIS_KAFKA_RECOVERY",
      "WRITE_PATH_PAYMENT_REFUND_OR_NOTIFICATION_REPLAY",
      "PRODUCTION_SECRETS_OR_AGE_KEY_CUSTODY",
      "PREVIOUS_ARTIFACT_BUILT_WITH_ITS_OWN_LOCKFILE_DEPENDENCIES",
      ...(options.previousBackupEngine === "current"
        ? ["PREVIOUS_BACKUP_ENGINE_ON_PREVIOUS_SCHEMA"]
        : []),
    ],
  };
  const owner = randomUUID().replaceAll("-", "");
  let directory;
  let pgCtl;
  let pgInitialized = false;
  let readonlyRole = null;
  let adminEnvironment = null;
  const createdDatabases = [];
  const droppedDatabases = new Set();
  const links = [];
  const command = (name) =>
    join(
      options.postgresBin,
      `${name}${process.platform === "win32" ? ".exe" : ""}`,
    );
  const run = async (cmd, args, timeoutMs = 30000, extra = {}) => {
    const result = await runProcess(cmd, args, {
      env: { ...environment, ...extra },
      timeoutMs,
      detachOutputOnExit: cmd === pgCtl && args.includes("start"),
    });
    if (result.exitCode !== 0) {
      summary.commandFailure = {
        phase: summary.phase,
        exitCode: result.exitCode,
        outputSha256: hash(result.stdout + result.stderr),
        stderrTail: result.stderr
          .replace(/postgres(?:ql)?:\/\/\S+/gu, "[local database]")
          .slice(-600),
      };
      throw new Error("LOCAL_COMMAND_FAILED");
    }
    return result.stdout.trim();
  };
  const git = (args) => run("git", ["-C", REPO, ...args]);
  const stage = (value) => {
    summary.phase = value;
    console.log(`recovery drill phase: ${value}`);
  };
  const timed = async (name, fn) => {
    const at = Date.now();
    try {
      return await fn();
    } finally {
      summary.timings[name] = seconds(Date.now() - at);
    }
  };
  const writeEvidence = async (stem, suffix, value) => {
    const bytes = Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
    await writeFile(join(options.evidenceDir, `${stem}${suffix}.json`), bytes, {
      flag: "wx",
      mode: 0o644,
    });
    return hash(bytes);
  };

  let stem = null;
  try {
    await access(options.evidenceDir);
    const ancestor = await runProcess(
      "git",
      [
        "-C",
        REPO,
        "merge-base",
        "--is-ancestor",
        options.previousSha,
        options.currentSha,
      ],
      { env: environment },
    );
    if (ancestor.exitCode !== 0) throw new Error("PREVIOUS_NOT_ANCESTOR");
    summary.candidateHead = await git(["rev-parse", "HEAD"]);
    summary.toolchain = {
      node: process.version,
      postgres: await run(command("postgres"), ["--version"]),
      pgDump: await run(command("pg_dump"), ["--version"]),
      pgRestore: await run(command("pg_restore"), ["--version"]),
      age: await run("age", ["--version"]),
      typescript: req("typescript/package.json").version,
    };
    const major = Number(
      /PostgreSQL\) (\d+)\./u.exec(summary.toolchain.postgres)?.[1],
    );
    if (!(major >= 16)) throw new Error("POSTGRES_16_OR_NEWER_REQUIRED");
    summary.toolchain.postgresMajor = major;

    directory = await mkdtemp(join(tmpdir(), PREFIX));
    await writeFile(join(directory, "owner"), owner, {
      flag: "wx",
      mode: 0o600,
    });
    summary.cleanup = "PENDING";
    summary.privateDirectory = directory;

    // 1. Exportar e compilar os dois commits.
    const artifacts = {};
    for (const [role, sha] of [
      ["current", options.currentSha],
      ["previous", options.previousSha],
    ]) {
      stage(`build-${role}`);
      const exported = join(directory, role);
      await mkdir(exported);
      const archive = join(exported, "source.tar");
      await git([
        "archive",
        "--format=tar",
        `--output=${archive}`,
        sha,
        ...[
          "src",
          "prisma",
          "tsconfig.json",
          "tsconfig.build.json",
          "package.json",
        ].map((name) => `restaurant-os/services/api/${name}`),
        // Exporta tambem o motor historico para registrar sua identidade e
        // usa-lo quando o ensaio selecionar o produtor anterior (padrao).
        "restaurant-os/services/db-backup/src",
      ]);
      await run("tar", ["-xf", archive, "-C", exported]);
      const source = join(exported, "restaurant-os/services/api");
      for (const [link, origin] of [
        [join(source, "node_modules"), join(ROOT, "services/api/node_modules")],
        [
          join(exported, "restaurant-os/node_modules"),
          join(ROOT, "node_modules"),
        ],
      ]) {
        await symlink(
          await realpath(origin),
          link,
          process.platform === "win32" ? "junction" : "dir",
        );
        links.push(link);
      }
      const compiled = await timed(`compile-${role}`, () =>
        compileArtifact(
          process.execPath,
          [
            req.resolve("typescript/bin/tsc"),
            "-p",
            join(source, "tsconfig.build.json"),
            "--incremental",
            "false",
          ],
          environment,
        ),
      );
      if (compiled.exitCode !== 0) {
        summary.compilerFailure = { role, ...compiled };
        throw new Error("ARTIFACT_COMPILE_FAILED");
      }
      const identity = {
        role,
        sourceSha: sha,
        sourceArchiveSha256: hash(await readFile(archive)),
        ...(await compiledIdentity(join(source, "dist"))),
        schema: migrationNames(source),
        lockfileSha256: await hashProcessOutput(
          "git",
          ["-C", REPO, "show", `${sha}:restaurant-os/pnpm-lock.yaml`],
          environment,
        ),
      };
      summary.artifacts.push(identity);
      artifacts[role] = {
        source,
        sha,
        identity,
        migrations: await listMigrationDirectories(source),
      };
    }
    const addedMigrations = assertMigrationWindow(
      artifacts.previous.migrations,
      artifacts.current.migrations,
    );
    summary.migrationWindow = {
      previousCount: artifacts.previous.migrations.length,
      previousHead: artifacts.previous.migrations.at(-1),
      currentCount: artifacts.current.migrations.length,
      currentHead: artifacts.current.migrations.at(-1),
      addedMigrations,
      lockfilesEqual:
        artifacts.previous.identity.lockfileSha256 ===
        artifacts.current.identity.lockfileSha256,
    };
    stem = evidenceStem(artifacts.current.migrations.length, new Date(started));

    // Registra os dois motores sem presumir a versao do catalogo: ela vem
    // de cada artefato. O produtor de B_anterior e uma escolha explicita.
    const previousEngineDir = join(
      directory,
      "previous",
      "restaurant-os/services/db-backup/src",
    );
    const importEngine = (file) =>
      import(pathToFileURL(join(previousEngineDir, file)).href);
    const engines = {
      previous: {
        sha: options.previousSha,
        config: await importEngine("config.mjs"),
        core: await importEngine("core.mjs"),
        processAdapter: await importEngine("process-adapter.mjs"),
        fingerprint: await importEngine("financial-fingerprint.mjs"),
      },
      current: {
        sha: options.currentSha,
        config: { readBackupConfig },
        core: { executeBackup },
        processAdapter: { createProcessAdapter },
        fingerprint: { LATEST_FINANCIAL_CATALOG_VERSION },
      },
    };
    summary.engines = {};
    for (const [role, engine] of Object.entries(engines)) {
      const base =
        role === "previous"
          ? previousEngineDir
          : join(ROOT, "services/db-backup/src");
      summary.engines[role] = {
        sourceSha: engine.sha,
        latestFinancialCatalogVersion:
          engine.fingerprint.LATEST_FINANCIAL_CATALOG_VERSION ?? 1,
        coreSha256: hash(await readFile(join(base, "core.mjs"))),
        financialFingerprintSha256: hash(
          await readFile(join(base, "financial-fingerprint.mjs")),
        ),
      };
    }
    summary.evidenceStem = stem;

    // 2. Banco: cluster privado (padrao) ou servidor local ja existente.
    stage("initialize-postgres");
    let pgEnvironment;
    let baseUrl;
    if (options.databaseAdminUrl) {
      baseUrl = new URL(options.databaseAdminUrl);
      pgEnvironment = {
        PGHOST: baseUrl.hostname,
        PGPORT: baseUrl.port,
        PGUSER: decodeURIComponent(baseUrl.username || "postgres"),
        ...(baseUrl.password
          ? { PGPASSWORD: decodeURIComponent(baseUrl.password) }
          : {}),
        PGDATABASE: baseUrl.pathname.slice(1) || "postgres",
      };
      summary.target = {
        mode: "SHARED_LOCAL_SERVER",
        host: baseUrl.hostname,
        port: Number(baseUrl.port),
        databasePrefix: options.databasePrefix,
        server: await run(
          command("psql"),
          ["-XAtc", "SHOW server_version"],
          30000,
          pgEnvironment,
        ),
      };
    } else {
      if (typeof process.getuid === "function" && process.getuid() === 0)
        throw new Error("POSTGRES_REFUSES_ROOT_USE_DATABASE_ADMIN_URL");
      const password = randomBytes(32).toString("hex");
      const passwordFile = join(directory, "password");
      await writeFile(passwordFile, password, { flag: "wx", mode: 0o600 });
      pgCtl = command("pg_ctl");
      await run(command("initdb"), [
        "-D",
        join(directory, "data"),
        "--username=drill",
        "--auth=scram-sha-256",
        `--pwfile=${passwordFile}`,
        "--no-locale",
        "--encoding=UTF8",
      ]);
      pgInitialized = true;
      await rm(passwordFile);
      const port = await freePort();
      await run(
        pgCtl,
        [
          "-D",
          join(directory, "data"),
          "-l",
          join(directory, "postgres.log"),
          "-w",
          "-t",
          "30",
          "-o",
          `-h 127.0.0.1 -p ${port} -c max_logical_replication_workers=0 -c timezone=UTC`,
          "start",
        ],
        35000,
      );
      baseUrl = new URL(`postgresql://drill@127.0.0.1:${port}/postgres`);
      baseUrl.password = password;
      pgEnvironment = {
        PGHOST: "127.0.0.1",
        PGPORT: String(port),
        PGUSER: "drill",
        PGPASSWORD: password,
        PGDATABASE: "postgres",
      };
      summary.target = {
        mode: "PRIVATE_CLUSTER",
        host: "127.0.0.1",
        port,
        scram: true,
        logicalReplicationWorkers: 0,
        timezone: "UTC",
      };
    }
    const database = () =>
      `${options.databasePrefix}_drill_${randomUUID().replaceAll("-", "")}`;
    const urlOf = (name) => {
      const url = new URL(baseUrl.href);
      url.pathname = `/${name}`;
      return url.href;
    };
    const createDatabase = async (name) => {
      if (
        !new RegExp(`^${options.databasePrefix}_drill_[a-f0-9]{32}$`, "u").test(
          name,
        )
      )
        throw new Error("DATABASE_NAME_REFUSED");
      await run(command("createdb"), [name], 30000, pgEnvironment);
      createdDatabases.push(name);
    };
    readonlyRole = `${options.databasePrefix}_ro_${randomBytes(8).toString("hex")}`;
    adminEnvironment = pgEnvironment;
    const prismaDeploy = async (role, url) => {
      const config = join(
        directory,
        `prisma-${role}-${randomUUID()}.config.mjs`,
      );
      await writeFile(
        config,
        `export default {schema:${JSON.stringify(join(artifacts[role].source, "prisma/schema.prisma"))},migrations:{path:${JSON.stringify(join(artifacts[role].source, "prisma/migrations"))}},datasource:{url:process.env.DATABASE_URL}};\n`,
        { flag: "wx", mode: 0o600 },
      );
      return run(
        process.execPath,
        [
          req.resolve("prisma/build/index.js"),
          "migrate",
          "deploy",
          "--config",
          config,
        ],
        300000,
        {
          DATABASE_URL: url,
          CHECKPOINT_DISABLE: "1",
          PRISMA_HIDE_UPDATE_MESSAGE: "true",
          DOTENV_CONFIG_PATH: join(directory, "nonexistent-env"),
        },
      );
    };
    const ledger = async (url) => {
      const client = new Client({ connectionString: url });
      await client.connect();
      try {
        return (
          await client.query(
            'SELECT migration_name,checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name',
          )
        ).rows;
      } finally {
        await client.end();
      }
    };
    const scalar = async (url, sql, params = []) => {
      const client = new Client({ connectionString: url });
      await client.connect();
      try {
        return (await client.query(sql, params)).rows;
      } finally {
        await client.end();
      }
    };

    // 3. Origem no schema ANTERIOR, seed demo e fixture sintetica.
    stage("source-previous-schema-and-seed");
    const sourceName = database();
    await createDatabase(sourceName);
    const sourceUrl = urlOf(sourceName);
    await timed("source-migrate-previous", () =>
      prismaDeploy("previous", sourceUrl),
    );
    const seedOutput = await timed("source-seed-demo", () =>
      run(
        process.execPath,
        [
          req.resolve("tsx/cli"),
          join(artifacts.previous.source, "prisma/seed.ts"),
          "--execute",
        ],
        300000,
        {
          DATABASE_URL: sourceUrl,
          DOTENV_CONFIG_PATH: join(directory, "nonexistent-env"),
          NODE_ENV: "development",
        },
      ),
    );
    summary.seed = {
      script:
        "services/api/prisma/seed.ts --execute (export do commit anterior)",
      outputSha256: hash(seedOutput),
    };
    {
      const client = new Client({ connectionString: sourceUrl });
      await client.connect();
      try {
        await client.query(`
          INSERT INTO "Tenant" (id,name,slug,"updatedAt") VALUES ('drill-tenant','Synthetic recovery','drill-tenant',now());
          INSERT INTO "Branch" (id,"tenantId",name,slug,"updatedAt","publicOrderingEnabled") VALUES ('drill-branch','drill-tenant','Synthetic branch','drill-branch',now(),true);
          INSERT INTO "BranchSettings" (id,"tenantId","branchId","updatedAt","publicScheduleEnabled","publicRatingSum","publicRatingCount") VALUES ('drill-settings','drill-tenant','drill-branch',now(),true,48,10);
          INSERT INTO "BranchStorefrontSlug" (id,slug,"tenantId","branchId","createdBy") VALUES ('drill-slug','drill-fixture','drill-tenant','drill-branch','synthetic');
          INSERT INTO "Category" (id,"tenantId","branchId",name,"updatedAt") VALUES ('drill-category','drill-tenant','drill-branch','Fixture',now());
          INSERT INTO "Product" (id,"tenantId","branchId","categoryId",name,"priceCents","updatedAt") VALUES ('drill-product-1','drill-tenant','drill-branch','drill-category','Synthetic meal',2290,now()),('drill-product-2','drill-tenant','drill-branch','drill-category','Synthetic drink',790,now());
          INSERT INTO "CashRegister" (id,"tenantId","branchId",name,"updatedAt") VALUES ('drill-register','drill-tenant','drill-branch','Synthetic cash',now());
          INSERT INTO "CashMovement" (id,"tenantId","branchId","cashRegisterId",type,"amountCents","createdBy") VALUES ('drill-opening','drill-tenant','drill-branch','drill-register','OPENING',10000,'synthetic'),('drill-adjustment','drill-tenant','drill-branch','drill-register','ADJUSTMENT',-17,'synthetic');
          INSERT INTO "StoreCustomerAccount" (id,"tenantId","phoneE164","pointsBalance") VALUES ('drill-account-1','drill-tenant','+5511987650001',120),('drill-account-2','drill-tenant','+5511987650002',35);
          INSERT INTO "LoyaltyProgram" (id,"tenantId","pointsPerReal","ratingBonusPoints","maxPointsPerDay","updatedAt") VALUES ('drill-program','drill-tenant',2,10,500,now());
          INSERT INTO "LoyaltyReward" (id,"tenantId",name,"costPoints","productId","updatedAt") VALUES ('drill-reward','drill-tenant','Synthetic reward',100,'drill-product-2',now());
          INSERT INTO "LoyaltyLedgerEntry" (id,"tenantId","accountId","deltaPoints",kind,"availableAt") VALUES ('drill-ledger-1','drill-tenant','drill-account-1',120,'EARN_ORDER',now()),('drill-ledger-2','drill-tenant','drill-account-2',35,'EARN_REVIEW',now());
          UPDATE "BranchSettings" SET "publicScheduleEnabled" = true;
        `);
      } finally {
        await client.end();
      }
    }
    summary.fixture = {
      syntheticTenant: "drill-tenant",
      storefrontSlug: "drill-fixture",
      products: 2,
      cashMovements: 2,
      publicScheduleEnabledForcedTrueBeforeForwardMigration: true,
      loyalty: {
        accounts: 2,
        pointsBalanceTotal: 155,
        ledgerEntries: 2,
        programs: 1,
        rewards: 1,
        branchRating: "48/10",
      },
      personalData: "nenhum dado real; seed demo e linhas sinteticas",
    };
    summary.sourceRowCounts = (
      await scalar(
        sourceUrl,
        `SELECT (SELECT count(*) FROM "Tenant")::int tenants,(SELECT count(*) FROM "Branch")::int branches,(SELECT count(*) FROM "Product")::int products,(SELECT count(*) FROM "CashMovement")::int "cashMovements",(SELECT count(*) FROM "User")::int users,(SELECT count(*) FROM "BranchSettings" WHERE "publicScheduleEnabled")::int "scheduleEnabledBranches"`,
      )
    )[0];

    // Backup/restore com o motor real e destino em disco.
    const storeRoot = join(directory, "object-store");
    await mkdir(storeRoot, { mode: 0o700 });
    const store = createLocalObjectStore(
      storeRoot,
      summary.objectStoreOperations,
    );
    const native = createProcessAdapter();
    const adapterFor = (engine) => ({
      ...engine.processAdapter.createProcessAdapter(),
      ...store,
      log(event) {
        if (event?.event) console.log(`db-backup event: ${event.event}`);
      },
      async sendAlert({ payload }) {
        summary.alertsRecorded.push({
          kind: payload?.kind ?? payload?.event ?? "alert",
          code: payload?.code ?? null,
        });
      },
    });
    const adapter = {
      ...native,
      ...store,
      log(event) {
        if (event?.event) console.log(`db-backup event: ${event.event}`);
      },
      async sendAlert({ payload }) {
        summary.alertsRecorded.push({
          kind: payload?.kind ?? payload?.event ?? "alert",
          code: payload?.code ?? null,
        });
      },
    };
    const keyDirectory = join(directory, "age");
    await mkdir(keyDirectory, { mode: 0o700 });
    const identityFile = join(keyDirectory, "identity.agekey");
    await run("age-keygen", ["-o", identityFile]);
    const recipient = await run("age-keygen", ["-y", identityFile]);
    const storageEnvironment = {
      BACKUP_ENVIRONMENT: "staging",
      R2_ENDPOINT: "https://local-object-store.invalid",
      R2_BUCKET: "mawall-local-drill",
      R2_ACCESS_KEY_ID: "local-filesystem-only",
      R2_SECRET_ACCESS_KEY: "local-filesystem-only",
      BACKUP_ALERT_WEBHOOK_URL: "https://local-alert.invalid/disabled",
      BACKUP_ALERT_WEBHOOK_TOKEN: "local-alert-recorded-only",
    };
    const backup = async (label, engineRole) => {
      const engine = engines[engineRole];
      const config = engine.config.readBackupConfig({
        ...storageEnvironment,
        DATABASE_URL: sourceUrl,
        BACKUP_AGE_RECIPIENT: recipient,
        APP_GIT_SHA: engine.sha,
      });
      const at = Date.now();
      const result = await engine.core.executeBackup({
        config,
        adapter: adapterFor(engine),
      });
      const manifest = await store.getJson({ key: result.manifestKey });
      summary.backups[label] = {
        status: result.status,
        backupId: result.backupId,
        manifestKey: result.manifestKey,
        manifestSha256: hash(
          await readFile(join(storeRoot, "objects", result.manifestKey)),
        ),
        objectKey: result.objectKey,
        producerGitSha: manifest.gitSha,
        migration: manifest.migration,
        migrationCount: Number(manifest.sentinels.migrations),
        postgresServerVersion: manifest.postgresServerVersion,
        pgDumpVersion: manifest.pgDumpVersion,
        plaintextBytes: manifest.plaintextBytes,
        encryptedBytes: manifest.encryptedBytes,
        plaintextSha256: manifest.plaintextSha256,
        encryptedSha256: manifest.encryptedSha256,
        restoreListEntries: manifest.restoreListEntries,
        engine: engineRole,
        financialCatalogVersion: manifestFinancialCatalogVersion(manifest),
        financialCatalogVersionFieldPresent:
          manifest.financialCatalogVersion !== undefined,
        financialCatalogTables: manifest.financialCatalog.length,
        financialCatalogSha256: manifest.financialCatalogSha256,
        financialFingerprintSha256: manifest.financialFingerprintSha256,
        sentinels: manifest.sentinels,
        startedAt: manifest.startedAt,
        finishedAt: manifest.finishedAt,
        engineSeconds: seconds(Date.now() - at),
      };
      return { result, manifest };
    };

    // 4. Backup antes da migration.
    stage("backup-previous-schema");
    const before = await backup("previous", options.previousBackupEngine);
    if (before.manifest.migration !== artifacts.previous.migrations.at(-1))
      throw new Error("BACKUP_PREVIOUS_HEAD_MISMATCH");

    // 5. Deploy da migration (forward) na origem.
    stage("forward-migrate-source");
    const migrateOutput = await timed("source-forward-migrate", () =>
      prismaDeploy("current", sourceUrl),
    );
    const sourceLedger = await ledger(sourceUrl);
    summary.migrations.sourceForward = {
      outputSha256: hash(migrateOutput),
      ledgerCount: sourceLedger.length,
      head: sourceLedger.at(-1)?.migration_name,
      seconds: summary.timings["source-forward-migrate"],
    };
    if (
      sourceLedger.length !== artifacts.current.migrations.length ||
      sourceLedger.at(-1)?.migration_name !==
        artifacts.current.migrations.at(-1)
    )
      throw new Error("SOURCE_FORWARD_LEDGER_MISMATCH");
    summary.migrations.sourceForward.scheduleEnabledBranchesAfter = (
      await scalar(
        sourceUrl,
        `SELECT count(*)::int n FROM "BranchSettings" WHERE "publicScheduleEnabled"`,
      )
    )[0].n;

    // A new enum value must survive an actual dump/restore with journal rows,
    // not merely be present in an otherwise empty schema. Never seed it into
    // the previous backup, whose Prisma enum deliberately does not know it.
    stage("catalog-publication-recovery-fixture");
    const catalogFixture = await seedCatalogPublicationRecoveryFixture(
      (sql, params) => scalar(sourceUrl, sql, params),
    );
    const catalogSnapshot = await readCatalogPublicationRecoverySnapshot(
      (sql, params) => scalar(sourceUrl, sql, params),
    );
    summary.catalogPublicationRecovery = {
      ...catalogFixture,
      sourceSnapshotSha256: catalogRecoveryFingerprint(catalogSnapshot),
      snapshotRows: catalogSnapshot.commands.length,
      notProven: [
        "PROVIDER_BATCH_FINALITY",
        "WORKER_DISPATCH_OR_REPLAY",
        "OLD_WORKER_NEW_ENUM_COMPATIBILITY",
      ],
    };
    if (catalogFixture.status === "SEEDED")
      summary.catalogPublicationRecovery.sourceBarriers =
        await proveCatalogPublicationRecoveryBarriers({
          source: artifacts.current.source,
          databaseUrl: sourceUrl,
        });

    // 6. Backup no schema atual + watchdog + verify raso e profundo.
    stage("backup-current-schema");
    const after = await backup("current", "current");
    if (after.manifest.migration !== artifacts.current.migrations.at(-1))
      throw new Error("BACKUP_CURRENT_HEAD_MISMATCH");

    stage("watchdog-and-verify");
    const watchdog = await executeWatchdog({
      config: readWatchdogConfig(storageEnvironment),
      adapter,
    });
    summary.watchdog = {
      status: watchdog?.status ?? null,
      latestBackupId: watchdog?.backupId ?? watchdog?.latest?.backupId ?? null,
    };
    const verifyConfig = readVerifyConfig({
      ...storageEnvironment,
      BACKUP_AGE_IDENTITY_FILE: identityFile,
    });
    const shallow = await timed("verify-latest-daily-shallow", () =>
      executeVerify({
        config: verifyConfig,
        adapter,
        manifestKey: null,
        retentionClass: "daily",
        deep: false,
        maxAgeHours: null,
      }),
    );
    const deep = await timed("verify-current-deep", () =>
      executeVerify({
        config: verifyConfig,
        adapter,
        manifestKey: after.result.manifestKey,
        retentionClass: null,
        deep: true,
        maxAgeHours: null,
      }),
    );
    if (
      shallow.backupId !== after.result.backupId ||
      deep.backupId !== after.result.backupId
    )
      throw new Error("VERIFY_SELECTED_WRONG_BACKUP");
    summary.verify = {
      latestDaily: {
        status: shallow.status,
        depth: shallow.depth,
        backupId: shallow.backupId,
        ageHours: shallow.ageHours,
        seconds: summary.timings["verify-latest-daily-shallow"],
      },
      deep: {
        status: deep.status,
        depth: deep.depth,
        backupId: deep.backupId,
        seconds: summary.timings["verify-current-deep"],
      },
    };
    await writeEvidence(stem, "-verify-deep", deep);

    const restore = async (label, manifestKey) => {
      const name = database();
      await createDatabase(name);
      const url = urlOf(name);
      const config = readRestoreConfig({
        ...storageEnvironment,
        BACKUP_EXECUTION_MODE: "drill",
        BACKUP_AGE_IDENTITY_FILE: identityFile,
        RESTORE_DATABASE_URL: url,
        RESTORE_CONFIRM_DATABASE: name,
        RESTORE_TIMEOUT_SECONDS: "3600",
      });
      const report = await executeRestore({ config, adapter, manifestKey });
      if (
        report.status !== "VERIFIED" ||
        !report.migrationsMatch ||
        !report.sentinelsMatch ||
        !report.financialFingerprintMatch
      )
        throw new Error("RESTORE_RECONCILIATION_FAILED");
      summary.restores[label] = {
        status: report.status,
        backupId: report.backupId,
        migration: report.migration,
        dataRestoreSeconds: report.dataRestoreSeconds,
        rtoSeconds: report.rtoSeconds,
        rpoHours: report.rpoHours,
        restoreListEntries: report.restoreListEntries,
        financialMetricsCompared: report.financialMetricsCompared,
        restoredWithEngine: "current",
        database: name,
      };
      return { url, name, report };
    };

    /*
     * A API sobe com NODE_ENV=test, e o guarda do PrismaService
     * (`test-database.guard.ts`) so aceita banco `mawall_test_*`. Num servidor
     * compartilhado cujo prefixo e outro, o smoke roda numa COPIA byte a byte
     * (`CREATE DATABASE ... TEMPLATE`) do banco restaurado, chamada
     * `mawall_test_<prefixo>_drill_<hex>`, apagada logo depois do smoke.
     */
    const smokeTarget = async (url) => {
      if (options.databasePrefix.startsWith("mawall_test"))
        return { url, helperPrefix: options.databasePrefix, copy: null };
      const original = new URL(url).pathname.slice(1);
      const helperPrefix = `mawall_test_${options.databasePrefix}`;
      const copy = `${helperPrefix}_drill_${randomUUID().replaceAll("-", "")}`;
      if (!/^mawall_test_[a-z0-9_]{1,15}_drill_[a-f0-9]{32}$/u.test(copy))
        throw new Error("SMOKE_COPY_NAME_REFUSED");
      createdDatabases.push(copy);
      await run(
        command("psql"),
        ["-XAtc", `CREATE DATABASE "${copy}" TEMPLATE "${original}"`],
        120000,
        adminEnvironment,
      );
      return { url: urlOf(copy), helperPrefix, copy, original };
    };
    const dropSmokeCopy = async (copy) => {
      if (!copy) return;
      await run(
        command("psql"),
        ["-XAtc", `DROP DATABASE IF EXISTS "${copy}" WITH (FORCE)`],
        60000,
        adminEnvironment,
      );
      droppedDatabases.add(copy);
    };

    const smoke = async (label, role, restoredUrl) => {
      const target = await smokeTarget(restoredUrl);
      const url = target.url;
      const apiPort = await freePort();
      const at = Date.now();
      const result = await runProcess(
        process.execPath,
        [join(ROOT, "scripts/lib/isolated-artifact-read-smoke.cjs")],
        {
          env: {
            ...environment,
            RESTORE_PROOF_ROOT: ROOT,
            RESTORE_PROOF_SOURCE: artifacts[role].source,
            RESTORE_PROOF_SOURCE_SHA: artifacts[role].sha,
            RESTORE_PROOF_CWD: directory,
            DATABASE_URL: url,
            RESTORE_PROOF_API_PORT: String(apiPort),
            RESTORE_PROOF_DATABASE_PREFIX: target.helperPrefix,
            RESTORE_PROOF_READONLY_ROLE: readonlyRole,
          },
          timeoutMs: 240000,
        },
      );
      const line = result.stdout
        .split(/\r?\n/u)
        .find((value) => value.startsWith("RESTORE_APP_PROOF="));
      const proof = line
        ? JSON.parse(line.slice("RESTORE_APP_PROOF=".length))
        : { status: "FAILED", error: { code: "APP_PROOF_MISSING" } };
      proof.scope = `LOCAL_READ_SMOKE_${role.toUpperCase()}_CODE_OVER_${label.toUpperCase()}`;
      proof.wallSeconds = seconds(Date.now() - at);
      proof.databaseCopy = target.copy
        ? {
            method: "CREATE DATABASE ... TEMPLATE <banco restaurado>",
            reason:
              "guarda NODE_ENV=test do PrismaService exige banco mawall_test_*; servidor compartilhado usa outro prefixo",
            restoredDatabase: target.original,
            smokeDatabase: target.copy,
          }
        : null;
      await dropSmokeCopy(target.copy);
      summary.smokes[label] = {
        role,
        sourceSha: artifacts[role].sha,
        status: proof.status,
        requests: (proof.requests ?? []).map(
          ({ label: name, status, expectedStatus }) => ({
            label: name,
            status,
            expectedStatus,
          }),
        ),
        restoredMenu: proof.restoredMenu
          ? {
              categoryCount: proof.restoredMenu.categoryCount,
              itemCount: proof.restoredMenu.itemCount,
              everyItemAndBasePriceMatchesRestoredDatabase:
                proof.restoredMenu.everyItemAndBasePriceMatchesRestoredDatabase,
            }
          : null,
        databaseReadOnlyVerified: proof.databaseReadOnlyVerified === true,
        blockedEgress: proof.network?.blockedDuringApplication ?? null,
        error: proof.error?.code ?? null,
        errorStage: proof.error?.stage ?? null,
        wallSeconds: proof.wallSeconds,
      };
      await writeEvidence(stem, `-api-read-${label}`, proof);
      if (result.exitCode !== 0 || proof.status !== "VERIFIED")
        throw new Error("RESTORED_API_SMOKE_FAILED");
      return proof;
    };

    const fingerprintOf = async (url, catalogVersion) => {
      const value = await native.acquireConsistentSnapshot({
        databaseUrl: url,
        signal: AbortSignal.timeout(120000),
        catalogVersion,
      });
      try {
        return {
          migration: value.migration,
          sentinels: value.sentinels,
          catalog: value.financialCatalog,
          fingerprint: value.financialFingerprint,
        };
      } finally {
        await value.release();
      }
    };

    // 7. Restore do backup atual.
    stage("restore-current-backup");
    const current = await timed("restore-current", () =>
      restore("current", after.result.manifestKey),
    );
    await writeEvidence(stem, "-restore", current.report);
    const beforeDeploy = await ledger(current.url);
    const noPending = await timed("restored-current-migrate-deploy", () =>
      prismaDeploy("current", current.url),
    );
    const afterDeploy = await ledger(current.url);
    if (
      afterDeploy.length !== artifacts.current.migrations.length ||
      JSON.stringify(afterDeploy) !== JSON.stringify(beforeDeploy)
    )
      throw new Error("RESTORED_CURRENT_HAS_PENDING_MIGRATIONS");
    summary.migrations.restoredCurrentDeploy = {
      outputSha256: hash(noPending),
      ledgerCount: afterDeploy.length,
      addedMigrations: [],
      seconds: summary.timings["restored-current-migrate-deploy"],
    };

    stage("catalog-publication-restored-receipt-and-barriers");
    const restoredCatalogSnapshot =
      await readCatalogPublicationRecoverySnapshot((sql, params) =>
        scalar(current.url, sql, params),
      );
    assertCatalogRecoverySnapshot(catalogSnapshot, restoredCatalogSnapshot);
    summary.catalogPublicationRecovery.restoredSnapshotSha256 =
      catalogRecoveryFingerprint(restoredCatalogSnapshot);
    summary.catalogPublicationRecovery.snapshotMatch = true;
    if (catalogFixture.status === "SEEDED") {
      summary.catalogPublicationRecovery.restoredBarriers =
        await proveCatalogPublicationRecoveryBarriers({
          source: artifacts.current.source,
          databaseUrl: current.url,
        });
      // Predicates are required to be read-only, including every journal field.
      assertCatalogRecoverySnapshot(
        catalogSnapshot,
        await readCatalogPublicationRecoverySnapshot((sql, params) =>
          scalar(current.url, sql, params),
        ),
      );
      summary.catalogPublicationRecovery.status = "VERIFIED";
    }

    // 7b. O CATALOGO v2 VE O QUE O v1 NAO VIA. Numa copia do restaurado,
    // um ponto a mais numa conta do clube: a fingerprint v1 continua igual
    // (era o buraco), a v2 acusa a tabela.
    stage("financial-catalog-coverage");
    {
      const probe = database();
      createdDatabases.push(probe);
      await run(
        command("psql"),
        ["-XAtc", `CREATE DATABASE "${probe}" TEMPLATE "${current.name}"`],
        120000,
        adminEnvironment,
      );
      const probeUrl = urlOf(probe);
      const v1Before = await fingerprintOf(probeUrl, 1);
      const v2Before = await fingerprintOf(probeUrl, 2);
      await scalar(
        probeUrl,
        `UPDATE "StoreCustomerAccount" SET "pointsBalance" = "pointsBalance" + 1 WHERE id = 'drill-account-1' RETURNING id`,
      );
      const v1After = await fingerprintOf(probeUrl, 1);
      const v2After = await fingerprintOf(probeUrl, 2);
      const v1 = compareFinancialFingerprints(
        v1Before.fingerprint,
        v1After.fingerprint,
        v1Before.catalog,
      );
      const v2 = compareFinancialFingerprints(
        v2Before.fingerprint,
        v2After.fingerprint,
        v2Before.catalog,
      );
      await run(
        command("psql"),
        ["-XAtc", `DROP DATABASE IF EXISTS "${probe}" WITH (FORCE)`],
        60000,
        adminEnvironment,
      );
      droppedDatabases.add(probe);
      summary.financialCatalogCoverage = {
        mutation:
          "copia do restaurado: StoreCustomerAccount.pointsBalance + 1 na conta drill-account-1",
        v1: {
          tables: v1Before.catalog.length,
          metricsCompared: v1.comparedMetrics,
          detected: !v1.ok,
          firstDivergence: v1.firstDivergence,
        },
        v2: {
          tables: v2Before.catalog.length,
          metricsCompared: v2.comparedMetrics,
          detected: !v2.ok,
          firstDivergence: v2.firstDivergence,
        },
      };
      if (!v1.ok || v2.ok)
        throw new Error("FINANCIAL_CATALOG_COVERAGE_NOT_DEMONSTRATED");
    }

    // 8. API atual sobre o restaurado.
    stage("smoke-current-code-over-current-restore");
    await smoke("current-restore-current-code", "current", current.url);

    // 9. Rollback de CODIGO (Redeploy do anterior; a migration nao volta).
    stage("smoke-previous-code-over-current-restore");
    await smoke("current-restore-previous-code", "previous", current.url);

    // 10. Rollback de MIGRATION por restore do backup anterior, e forward.
    stage("restore-previous-backup");
    const previous = await timed("restore-previous", () =>
      restore("previous", before.result.manifestKey),
    );
    await writeEvidence(stem, "-restore-previous", previous.report);
    assertCatalogPublicationFixtureAbsent(
      await readCatalogPublicationRecoverySnapshot((sql, params) =>
        scalar(previous.url, sql, params),
      ),
    );
    stage("smoke-previous-code-over-previous-restore");
    await smoke("previous-restore-previous-code", "previous", previous.url);
    stage("forward-migrate-previous-restore");
    const ledgerBefore = await ledger(previous.url);
    const forward = await timed("restored-previous-forward-migrate", () =>
      prismaDeploy("current", previous.url),
    );
    const ledgerAfter = await ledger(previous.url);
    const added = ledgerAfter
      .filter(
        (row) =>
          !ledgerBefore.some(
            (old) => old.migration_name === row.migration_name,
          ),
      )
      .map((row) => row.migration_name);
    if (
      JSON.stringify(added) !== JSON.stringify(addedMigrations) ||
      ledgerBefore.some(
        (row) =>
          ledgerAfter.find(
            (value) => value.migration_name === row.migration_name,
          )?.checksum !== row.checksum,
      )
    )
      throw new Error("FORWARD_MIGRATION_SET_MISMATCH");
    // Comparado com o manifesto do backup ANTERIOR, na versao de catalogo
    // DELE (v1, motor anterior).
    const upgraded = await fingerprintOf(
      previous.url,
      manifestFinancialCatalogVersion(before.manifest),
    );
    const comparison = compareFinancialFingerprints(
      before.manifest.financialFingerprint,
      upgraded.fingerprint,
      before.manifest.financialCatalog,
    );
    const nonMigrationSentinelsMatch = Object.entries(
      before.manifest.sentinels,
    ).every(
      ([name, value]) =>
        name === "migrations" ||
        String(upgraded.sentinels[name]) === String(value),
    );
    if (
      !comparison.ok ||
      financialCatalogSha256(upgraded.catalog) !==
        before.manifest.financialCatalogSha256 ||
      !nonMigrationSentinelsMatch
    )
      throw new Error("FORWARD_MIGRATION_CHANGED_MONEY_OR_SENTINELS");
    const scheduleAfterForward = (
      await scalar(
        previous.url,
        `SELECT count(*)::int n FROM "BranchSettings" WHERE "publicScheduleEnabled"`,
      )
    )[0].n;
    summary.migrations.rollbackByRestoreThenForward = {
      restoredFromBackupId: before.result.backupId,
      restoredMigrationCount: ledgerBefore.length,
      addedMigrations: added,
      existingMigrationChecksumsUnchanged: true,
      forwardSeconds: summary.timings["restored-previous-forward-migrate"],
      outputSha256: hash(forward),
      financialMetricsCompared: comparison.comparedMetrics,
      financialFingerprintMatch: true,
      financialFingerprintSha256: financialFingerprintSha256(
        upgraded.fingerprint,
        upgraded.catalog,
      ),
      nonMigrationSentinelsMatch,
      scheduleEnabledBranchesBeforeForward:
        summary.sourceRowCounts.scheduleEnabledBranches,
      scheduleEnabledBranchesAfterForward: scheduleAfterForward,
    };
    assertCatalogPublicationFixtureAbsent(
      await readCatalogPublicationRecoverySnapshot((sql, params) =>
        scalar(previous.url, sql, params),
      ),
    );
    summary.catalogPublicationRecovery.previousBackupAndForwardContainNoFutureCommands = true;
    stage("smoke-current-code-over-forwarded-restore");
    await smoke("forwarded-restore-current-code", "current", previous.url);

    summary.status = "VERIFIED";
  } catch (error) {
    summary.status = "FAILED";
    summary.error = failureCode(error);
    process.exitCode = 1;
  } finally {
    const cleanup = {};
    if (options.databaseAdminUrl && adminEnvironment) {
      // Servidor compartilhado: so o que ESTE ensaio criou, pelo nome exato.
      const pattern = new RegExp(
        `^(mawall_test_)?${options.databasePrefix}_drill_[a-f0-9]{32}$`,
        "u",
      );
      for (const name of createdDatabases) {
        if (droppedDatabases.has(name)) {
          cleanup[name] = "DROPPED";
          continue;
        }
        try {
          if (!pattern.test(name)) throw new Error("DATABASE_NAME_REFUSED");
          await run(
            command("psql"),
            ["-XAtc", `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`],
            60000,
            adminEnvironment,
          );
          cleanup[name] = "DROPPED";
        } catch (error) {
          cleanup[name] = `FAILED:${failureCode(error).code}`;
          summary.status = "FAILED";
          process.exitCode = 1;
        }
      }
      if (readonlyRole) {
        try {
          await run(
            command("psql"),
            ["-XAtc", `DROP ROLE IF EXISTS ${readonlyRole}`],
            30000,
            adminEnvironment,
          );
          cleanup[`role:${readonlyRole}`] = "DROPPED";
        } catch (error) {
          cleanup[`role:${readonlyRole}`] = `FAILED:${failureCode(error).code}`;
          summary.status = "FAILED";
          process.exitCode = 1;
        }
      }
    }
    if (directory) {
      try {
        assertOwnedDirectory(
          directory,
          await readFile(join(directory, "owner"), "utf8"),
          owner,
        );
        if (pgInitialized) {
          const status = await runProcess(
            pgCtl,
            ["-D", join(directory, "data"), "status"],
            { env: environment, timeoutMs: 10000 },
          );
          if (status.exitCode === 0)
            await run(
              pgCtl,
              [
                "-D",
                join(directory, "data"),
                "-m",
                "fast",
                "-w",
                "-t",
                "30",
                "stop",
              ],
              35000,
            );
          else if (![3, 4].includes(status.exitCode))
            throw new Error("CLUSTER_STOP_UNCONFIRMED");
        }
        for (const link of links) await rm(link, { force: true });
        await rm(directory, { recursive: true, force: true });
        cleanup.privateDirectory = "REMOVED";
      } catch (error) {
        cleanup.privateDirectory = `FAILED:${failureCode(error).code}`;
        summary.status = "FAILED";
        process.exitCode = 1;
      }
    }
    summary.cleanup = cleanup;
    summary.finishedAt = new Date().toISOString();
    summary.wallSeconds = seconds(Date.now() - started);
    summary.runnerSha256 = hash(await readFile(fileURLToPath(import.meta.url)));
    summary.helperSources = [];
    for (const path of [
      "scripts/lib/local-object-store.mjs",
      "scripts/lib/isolated-artifact-read-smoke.cjs",
      "scripts/drill-artifact-rollback-local.mjs",
      "services/db-backup/src/core.mjs",
      "services/db-backup/src/process-adapter.mjs",
      "services/db-backup/src/financial-fingerprint.mjs",
      "services/db-backup/src/manifest.mjs",
    ])
      summary.helperSources.push({
        path,
        sha256: hash(await readFile(join(ROOT, path))),
      });
    const finalStem =
      stem ??
      `recovery-schema-unknown-local-${new Date(started).toISOString().replace(/[:.]/gu, "-")}`;
    await writeEvidence(finalStem, "-summary", summary);
    console.log(
      JSON.stringify({
        status: summary.status,
        phase: summary.phase,
        error: summary.error,
        stem: finalStem,
        timings: summary.timings,
        cleanup: summary.cleanup,
      }),
    );
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
