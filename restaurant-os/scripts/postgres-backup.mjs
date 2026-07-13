import { createHash, randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import {
  access,
  mkdir,
  readFile,
  readdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { createReadStream } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const environmentFile = fileURLToPath(
  new URL("../services/api/.env", import.meta.url),
);
const backupDirectory = join(projectRoot, "artifacts", "backups");
const LOCAL_DATABASE_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const DATABASE = Object.freeze({
  host: "localhost",
  port: "5432",
  name: "restaurant_os",
  user: "restaurant",
  password: "restaurant",
});
const SNAPSHOT_SQL = `
SELECT json_build_object(
  'tables', (
    SELECT count(*)
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
  ),
  'migrations', (
    SELECT count(*)
    FROM "_prisma_migrations"
    WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
  ),
  'tenants', (SELECT count(*) FROM "Tenant"),
  'users', (SELECT count(*) FROM "User"),
  'events', (SELECT count(*) FROM "EventStoreEntry")
)::text;
`;

const mode = process.argv[2] ?? "backup-and-drill";
const argument = process.argv[3];

if (mode === "--help" || mode === "-h") {
  printHelp();
  process.exit(0);
}

if (!new Set(["backup", "drill", "backup-and-drill"]).has(mode)) {
  fail(`Modo desconhecido: ${mode}. Use --help.`);
}

try {
  await assertLocalDatabaseConfiguration();
  await assertDockerReady();
  await ensurePostgresReady();
  await mkdir(backupDirectory, { recursive: true, mode: 0o700 });

  if (mode === "backup") {
    await createBackup();
  } else if (mode === "drill") {
    const backupPath = argument
      ? resolve(process.cwd(), argument)
      : await findLatestBackup();
    await restoreDrill(backupPath);
  } else {
    const backup = await createBackup();
    await restoreDrill(backup.path);
  }
} catch (error) {
  fail(error instanceof Error ? error.message : String(error));
}

async function createBackup() {
  const startedAt = new Date();
  const suffix = randomBytes(4).toString("hex");
  const stamp = startedAt.toISOString().replaceAll(":", "-").replace(".", "-");
  const fileName = `restaurant-os-${stamp}-${suffix}.dump`;
  const backupPath = join(backupDirectory, fileName);
  const containerPath = `/tmp/mawall-backup-${suffix}.dump`;

  log(`Criando backup consistente em ${backupPath}`);
  let dumpError = null;
  try {
    await run("docker", [
      "compose",
      "exec",
      "-T",
      "postgres",
      "pg_dump",
      "-U",
      DATABASE.user,
      "-d",
      DATABASE.name,
      "--format=custom",
      "--compress=6",
      "--no-owner",
      "--no-acl",
      "--serializable-deferrable",
      `--file=${containerPath}`,
    ]);
    await run("docker", [
      "compose",
      "cp",
      `postgres:${containerPath}`,
      toComposePath(backupPath),
    ]);
  } catch (error) {
    dumpError = error;
  }
  const cleanupError = await removeContainerFile(containerPath);
  if (dumpError && cleanupError) {
    throw new AggregateError(
      [dumpError, cleanupError],
      "Backup falhou e o temporario do container exige limpeza manual.",
    );
  }
  if (dumpError) throw dumpError;
  if (cleanupError) throw cleanupError;

  await validateArchive(backupPath);
  const file = await stat(backupPath);
  const checksum = await sha256(backupPath);
  const snapshot = await readSnapshot(DATABASE.name);
  const manifest = {
    version: 1,
    createdAt: startedAt.toISOString(),
    source: `${DATABASE.host}:${DATABASE.port}/${DATABASE.name}`,
    format: "pg_dump-custom",
    file: fileName,
    bytes: file.size,
    sha256: checksum,
    snapshot,
  };
  await writeJson(`${backupPath}.manifest.json`, manifest);

  log(`Backup validado: ${file.size} bytes, sha256=${checksum}`);
  return { path: backupPath, manifest };
}

async function restoreDrill(backupPath) {
  if (!backupPath.toLowerCase().endsWith(".dump")) {
    throw new Error("O restore drill aceita somente arquivos .dump.");
  }
  await access(backupPath);
  await validateArchive(backupPath);

  const drillDatabase = `restaurant_os_restore_${Date.now()}_${randomBytes(3).toString("hex")}`;
  const startedAt = Date.now();
  let databaseCreated = false;
  let restoredSnapshot = null;
  let operationError = null;

  log(
    `Restaurando ${basename(backupPath)} em banco descartavel ${drillDatabase}`,
  );
  try {
    await run("docker", [
      "compose",
      "exec",
      "-T",
      "postgres",
      "createdb",
      "-U",
      DATABASE.user,
      "--template=template0",
      "--encoding=UTF8",
      drillDatabase,
    ]);
    databaseCreated = true;

    await withArchiveInContainer(backupPath, (containerPath) =>
      run("docker", [
        "compose",
        "exec",
        "-T",
        "postgres",
        "pg_restore",
        "-U",
        DATABASE.user,
        "-d",
        drillDatabase,
        "--exit-on-error",
        "--no-owner",
        "--no-acl",
        containerPath,
      ]),
    );

    const sourceSnapshot = await readSnapshot(DATABASE.name);
    restoredSnapshot = await readSnapshot(drillDatabase);
    if (JSON.stringify(sourceSnapshot) !== JSON.stringify(restoredSnapshot)) {
      throw new Error(
        `Restore inconsistente. origem=${JSON.stringify(sourceSnapshot)} restaurado=${JSON.stringify(restoredSnapshot)}`,
      );
    }
  } catch (error) {
    operationError = error;
  }

  let cleanupError = null;
  if (databaseCreated) {
    const cleanup = await run(
      "docker",
      [
        "compose",
        "exec",
        "-T",
        "postgres",
        "dropdb",
        "-U",
        DATABASE.user,
        "--if-exists",
        "--force",
        drillDatabase,
      ],
      { capture: true, allowFailure: true },
    );
    if (cleanup.code !== 0) {
      cleanupError = new Error(
        `Falha ao remover banco descartavel ${drillDatabase}: ${cleanup.stderr.trim()}`,
      );
    }
  }

  if (operationError && cleanupError) {
    throw new AggregateError(
      [operationError, cleanupError],
      "Restore drill falhou e o banco descartavel exige limpeza manual.",
    );
  }
  if (operationError) throw operationError;
  if (cleanupError) throw cleanupError;

  const report = {
    version: 1,
    testedAt: new Date().toISOString(),
    backup: basename(backupPath),
    sha256: await sha256(backupPath),
    restoreDurationMs: Date.now() - startedAt,
    snapshot: restoredSnapshot,
    result: "passed",
    disposableDatabaseRemoved: true,
  };
  await writeJson(`${backupPath}.drill.json`, report);
  log(
    `Restore drill aprovado em ${report.restoreDurationMs}ms: ${JSON.stringify(restoredSnapshot)}`,
  );
}

async function validateArchive(backupPath) {
  const result = await withArchiveInContainer(backupPath, (containerPath) =>
    run(
      "docker",
      [
        "compose",
        "exec",
        "-T",
        "postgres",
        "pg_restore",
        "--list",
        containerPath,
      ],
      { capture: true },
    ),
  );
  if (!result.stdout.includes("TABLE")) {
    throw new Error("O arquivo de backup nao contem tabelas restauraveis.");
  }
}

async function readSnapshot(databaseName) {
  const result = await run(
    "docker",
    [
      "compose",
      "exec",
      "-T",
      "postgres",
      "psql",
      "-U",
      DATABASE.user,
      "-d",
      databaseName,
      "-tA",
      "-v",
      "ON_ERROR_STOP=1",
      "-c",
      SNAPSHOT_SQL,
    ],
    { capture: true },
  );
  const output = result.stdout.trim();
  try {
    return JSON.parse(output);
  } catch {
    throw new Error(`Snapshot de validacao invalido para ${databaseName}.`);
  }
}

async function findLatestBackup() {
  const files = (await readdir(backupDirectory))
    .filter((file) => file.endsWith(".dump"))
    .sort()
    .reverse();
  if (files.length === 0) {
    throw new Error(
      "Nenhum backup local encontrado. Execute pnpm db:backup primeiro.",
    );
  }
  return join(backupDirectory, files[0]);
}

async function ensurePostgresReady() {
  await run("docker", ["compose", "up", "-d", "postgres"]);
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const result = await run(
      "docker",
      [
        "compose",
        "exec",
        "-T",
        "postgres",
        "pg_isready",
        "-U",
        DATABASE.user,
        "-d",
        DATABASE.name,
      ],
      { capture: true, allowFailure: true },
    );
    if (result.code === 0) return;
    await delay(1_000);
  }
  throw new Error("PostgreSQL nao ficou pronto em 60 segundos.");
}

async function assertDockerReady() {
  const result = await run(
    "docker",
    ["info", "--format", "{{.ServerVersion}}"],
    { capture: true, allowFailure: true },
  );
  if (result.code !== 0 || !result.stdout.trim()) {
    throw new Error("Docker Engine indisponivel. Inicie o Docker Desktop.");
  }
}

async function assertLocalDatabaseConfiguration() {
  const contents = await readFile(environmentFile, "utf8");
  const connectionString = readEnvironmentValue(contents, "DATABASE_URL");
  if (!connectionString) {
    throw new Error("DATABASE_URL nao foi definida em services/api/.env.");
  }

  let url;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error("DATABASE_URL nao e uma URL valida.");
  }

  const database = decodeURIComponent(url.pathname.replace(/^\//, ""));
  const matchesLocalCompose =
    (url.protocol === "postgresql:" || url.protocol === "postgres:") &&
    LOCAL_DATABASE_HOSTS.has(url.hostname.toLowerCase()) &&
    (url.port || "5432") === DATABASE.port &&
    database === DATABASE.name &&
    decodeURIComponent(url.username) === DATABASE.user &&
    decodeURIComponent(url.password) === DATABASE.password;

  if (!matchesLocalCompose) {
    throw new Error(
      "DATABASE_URL nao corresponde ao Compose local; operacao recusada para proteger bancos externos.",
    );
  }
}

async function withArchiveInContainer(backupPath, operation) {
  const suffix = randomBytes(6).toString("hex");
  const containerPath = `/tmp/mawall-restore-${suffix}.dump`;
  let operationResult;
  let operationError = null;
  try {
    await run("docker", [
      "compose",
      "cp",
      toComposePath(backupPath),
      `postgres:${containerPath}`,
    ]);
    operationResult = await operation(containerPath);
  } catch (error) {
    operationError = error;
  }

  const cleanupError = await removeContainerFile(containerPath);
  if (operationError && cleanupError) {
    throw new AggregateError(
      [operationError, cleanupError],
      "Operacao do archive falhou e o temporario exige limpeza manual.",
    );
  }
  if (operationError) throw operationError;
  if (cleanupError) throw cleanupError;
  return operationResult;
}

async function removeContainerFile(containerPath) {
  if (
    !/^\/tmp\/mawall-(?:backup|restore)-[a-f0-9]+\.dump$/.test(containerPath)
  ) {
    return new Error("Caminho temporario recusado pelo guard de cleanup.");
  }
  const cleanup = await run(
    "docker",
    ["compose", "exec", "-T", "postgres", "rm", "-f", "--", containerPath],
    { capture: true, allowFailure: true },
  );
  return cleanup.code === 0
    ? null
    : new Error(
        `Falha ao remover temporario ${containerPath}: ${cleanup.stderr.trim()}`,
      );
}

function toComposePath(path) {
  const relativePath = relative(projectRoot, path);
  if (
    !relativePath ||
    relativePath.startsWith("..") ||
    isAbsolute(relativePath)
  ) {
    throw new Error("O backup precisa permanecer dentro de restaurant-os.");
  }
  return relativePath.replaceAll("\\", "/");
}

function run(command, args, { capture = false, allowFailure = false } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: projectRoot,
      env: process.env,
      stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
      shell: false,
    });
    let stdout = "";
    let stderr = "";
    if (capture) {
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
    }
    child.once("error", (error) => {
      if (allowFailure) {
        resolvePromise({ code: 1, stdout, stderr: error.message });
      } else {
        rejectPromise(error);
      }
    });
    child.once("exit", (code, signal) => {
      const exitCode = code ?? 1;
      if (exitCode === 0 || allowFailure) {
        resolvePromise({ code: exitCode, stdout, stderr });
      } else {
        rejectPromise(
          new Error(
            `${command} ${args.join(" ")} falhou (${signal ?? `exit ${exitCode}`}). ${stderr.trim()}`,
          ),
        );
      }
    });
  });
}

async function sha256(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

function readEnvironmentValue(contents, key) {
  const line = contents
    .split(/\r?\n/)
    .find((candidate) => candidate.trimStart().startsWith(`${key}=`));
  if (!line) return null;
  const raw = line.slice(line.indexOf("=") + 1).trim();
  if (
    raw.length >= 2 &&
    ((raw.startsWith('"') && raw.endsWith('"')) ||
      (raw.startsWith("'") && raw.endsWith("'")))
  ) {
    return raw.slice(1, -1);
  }
  return raw;
}

function writeJson(path, value) {
  return writeFile(path, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
}

function delay(milliseconds) {
  return new Promise((resolvePromise) =>
    setTimeout(resolvePromise, milliseconds),
  );
}

function log(message) {
  console.log(`[backup] ${message}`);
}

function fail(message) {
  console.error(`[backup] ERRO: ${message}`);
  process.exit(1);
}

function printHelp() {
  console.log(`Backup e restore drill local do Restaurant OS

Uso:
  pnpm db:backup
  pnpm db:restore:drill [caminho-do-dump]
  pnpm db:backup:drill

O script aceita somente o PostgreSQL local do docker-compose.yml, nunca reseta
o banco de origem e sempre restaura em um banco descartavel separado.`);
}
