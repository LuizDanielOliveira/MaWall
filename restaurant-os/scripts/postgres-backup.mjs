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

import {
  buildFinancialReference,
  buildFingerprintSql,
  buildPresenceSql,
  compareFinancialFingerprints,
  formatFinancialReport,
} from "./lib/financial-fingerprint.mjs";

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

// A CONTAGEM NAO E O DINHEIRO.
//
// Ate 07/08/2026 o veredito deste script era o `SNAPSHOT_SQL` acima e mais
// nada: cinco contagens — tabelas, migrations, tenants, usuarios, eventos. Um
// restore que devolvesse TODAS as linhas com os centavos errados passava com a
// palavra "consistente" no log, porque nenhuma das cinco perguntas era sobre
// valor. A auditoria descreveu o furo em uma frase: "restore passa com valor
// corrompido se o numero de linhas bater".
//
// A partir daqui o snapshot estrutural continua (barato e util para detectar
// dump truncado), mas quem DECIDE aprovado/reprovado e a impressao digital
// financeira de `lib/financial-fingerprint.mjs`: soma de cada coluna de
// centavos, recorte por status/metodo/tipo e digest linha a linha, com
// tolerancia ZERO.
//
// DE ONDE VEM A REFERENCIA — corrigido em 08/08/2026. Tanto o snapshot
// estrutural quanto a impressao digital eram lidos da origem AO VIVO depois que
// o restore terminava, e comparados contra o restaurado. Isso comparava o
// arquivo (instante T, fixado pelo `--serializable-deferrable`) com o banco de
// agora (T+Delta): qualquer escrita na janela virava "o backup nao reproduz o
// dinheiro da origem". Hoje as duas referencias vem do MANIFESTO daquele dump,
// escrito no momento em que ele nasceu — o que tambem transforma o drill num
// detector de bit rot de verdade.
const FINANCIAL_REPORT_SUFFIX = ".financial-report.txt";

const mode = process.argv[2] ?? "backup-and-drill";
const argument = process.argv.slice(3).find((value) => !value.startsWith("--"));
// Registra explicitamente um drill que NAO valida dinheiro. Existe para os
// dumps antigos, cujo manifesto nasceu antes da impressao digital financeira;
// nao existe para silenciar uma divergencia.
const structureOnly = process.argv.includes("--structure-only");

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

  // A REFERENCIA PRECISA SER DO MESMO INSTANTE QUE O ARQUIVO.
  //
  // Ate 08/08/2026 a impressao digital era lida DEPOIS do `pg_dump`, e o drill
  // lia a origem AO VIVO depois do restore. Os dois numeros descreviam
  // instantes diferentes: qualquer escrita na janela (um pedido, um pagamento,
  // um movimento de caixa) mudava `rows`, `sum_*` e o `digest`, e com
  // tolerancia zero o veredito saia "RESTORE REPROVADO. O backup nao reproduz
  // o dinheiro da origem" — uma acusacao categorica contra um backup integro.
  // Numa maquina de dev parada isso nunca aparecia; num banco com trafego, que
  // e o destino declarado, o drill reprovaria SEMPRE, e a reacao previsivel a
  // um gate que grita lobo e desliga-lo.
  //
  // O conserto sem coordenacao de snapshot: LER ANTES E DEPOIS do dump e exigir
  // que os dois numeros sejam iguais. Iguais em T0 e em T1 significa que o valor
  // se manteve durante toda a janela em que o `--serializable-deferrable`
  // escolheu o seu instante — entao ele descreve o arquivo. Diferentes
  // significam que a origem recebeu escrita durante o backup: ai o manifesto
  // admite nao saber, em vez de imputar a divergencia ao dump.
  const before = await tryReadFinancialFingerprint(DATABASE.name);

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
  const after = await tryReadFinancialFingerprint(DATABASE.name);
  const reference = buildFinancialReference(before, after);
  const snapshot = await readSnapshot(DATABASE.name);

  const manifest = {
    version: 3,
    createdAt: startedAt.toISOString(),
    source: `${DATABASE.host}:${DATABASE.port}/${DATABASE.name}`,
    format: "pg_dump-custom",
    file: fileName,
    bytes: file.size,
    sha256: checksum,
    migrationsInRepository: await countRepositoryMigrations(),
    snapshot,
    // A impressao digital financeira entra no MANIFESTO, e e ELA que o drill
    // usa como referencia — nunca uma leitura nova da origem. E o que permite,
    // meses depois, perguntar a um dump antigo quanto dinheiro ele deveria
    // conter sem restaura-lo, e o que torna o drill um detector de bit rot de
    // verdade.
    financial: reference.fingerprint,
    financialReference: {
      status: reference.status,
      detail: reference.detail,
      measuredAround: "pg_dump",
    },
  };
  await writeJson(`${backupPath}.manifest.json`, manifest);

  log(`Backup validado: ${file.size} bytes, sha256=${checksum}`);
  if (reference.status === "estavel") {
    log("Referencia financeira do dump gravada no manifesto (origem estavel).");
  } else {
    log(
      `AVISO: manifesto SEM referencia financeira (${reference.status}). ${reference.detail} ` +
        "O dump esta integro; o que falta e a afirmacao sobre o dinheiro que ele contem.",
    );
  }
  return { path: backupPath, manifest };
}

async function restoreDrill(backupPath) {
  if (!backupPath.toLowerCase().endsWith(".dump")) {
    throw new Error("O restore drill aceita somente arquivos .dump.");
  }
  await access(backupPath);
  await validateArchive(backupPath);

  // A REFERENCIA VEM DO MANIFESTO DAQUELE DUMP, nao de uma leitura nova da
  // origem. Ler a origem ao vivo comparava o arquivo (instante T) com o banco
  // de agora (T+Delta) e chamava a diferenca de "backup corrompido".
  const reference = await readBackupManifest(backupPath);

  const drillDatabase = `restaurant_os_restore_${Date.now()}_${randomBytes(3).toString("hex")}`;
  const startedAt = Date.now();
  let databaseCreated = false;
  let restoredSnapshot = null;
  let financialVerdict = null;
  let financialReport = null;
  let restoreCompletedAt = null;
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

    // O relogio do RTO de restore para AQUI: o que vem depois e conferencia,
    // nao recuperacao. Misturar as duas coisas inflaria o numero que alguem vai
    // usar para prometer um tempo de volta.
    restoreCompletedAt = Date.now();

    restoredSnapshot = await readSnapshot(drillDatabase);
    if (reference.snapshot) {
      if (
        JSON.stringify(reference.snapshot) !== JSON.stringify(restoredSnapshot)
      ) {
        throw new Error(
          `Restore inconsistente com o manifesto do proprio dump. ` +
            `manifesto=${JSON.stringify(reference.snapshot)} restaurado=${JSON.stringify(restoredSnapshot)}`,
        );
      }
    } else {
      log(
        "AVISO: o dump nao tem manifesto com snapshot estrutural; a conferencia de contagens foi PULADA.",
      );
    }

    // AQUI E ONDE O DRILL PASSA A VALER. As contagens acima ja bateram; a
    // pergunta que sobra e se o DINHEIRO voltou.
    if (!reference.financial) {
      // Sem referencia nao existe veredito financeiro. Inventar um comparando
      // com a origem viva seria voltar ao defeito: o dump de 16/07 nasceu num
      // schema de 41 migrations e a origem de hoje tem 178 — a diferenca seria
      // real e a acusacao ("o backup nao reproduz o dinheiro") seria falsa.
      financialVerdict = null;
      financialReport = formatMissingReferenceReport(backupPath, reference);
      await writeFile(
        `${backupPath}${FINANCIAL_REPORT_SUFFIX}`,
        `${financialReport}\n`,
        { encoding: "utf8", mode: 0o600 },
      );
      if (!structureOnly) {
        throw new Error(
          `Este dump nao tem referencia financeira no manifesto (${reference.reason}). ` +
            "O drill consegue provar que as linhas voltaram e NAO consegue provar que o dinheiro voltou. " +
            "Gere um backup novo com `pnpm db:backup` (o manifesto passa a carregar a referencia), " +
            "ou rode de novo com --structure-only para registrar explicitamente um drill que nao valida dinheiro.",
        );
      }
      log(
        "AVISO: drill em modo --structure-only. Ele NAO provou dinheiro nenhum.",
      );
    } else {
      const restoredFinancial = await readFinancialFingerprint(drillDatabase);
      financialVerdict = compareFinancialFingerprints(
        reference.financial,
        restoredFinancial,
      );
      financialReport = formatFinancialReport(financialVerdict, {
        sourceLabel: `${basename(backupPath)}.manifest.json (referencia do dump)`,
        restoredLabel: drillDatabase,
      });
      await writeFile(
        `${backupPath}${FINANCIAL_REPORT_SUFFIX}`,
        `${financialReport}\n`,
        {
          encoding: "utf8",
          mode: 0o600,
        },
      );
      if (!financialVerdict.ok) {
        const first = financialVerdict.firstDivergence;
        throw new Error(
          `Restore REPROVADO na validacao financeira (tolerancia zero): ` +
            `${financialVerdict.divergentMetrics} de ${financialVerdict.comparedMetrics} metricas divergiram. ` +
            `Primeira divergencia na linha ${first.line} (${first.path}): manifesto=${first.source} restaurado=${first.restored}. ` +
            `Relatorio completo: ${basename(backupPath)}${FINANCIAL_REPORT_SUFFIX}`,
        );
      }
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
    // v3: a referencia financeira passou a vir do MANIFESTO do dump, nunca de
    // uma leitura nova da origem. Um `.drill.json` sem `financialValidation` e
    // anterior a 07/08/2026 e provou apenas que as linhas voltaram; um com
    // `financialValidation.referenceSource === "origem-ao-vivo"` nao existe
    // mais, porque essa comparacao era entre dois instantes diferentes.
    version: 3,
    testedAt: new Date().toISOString(),
    backup: basename(backupPath),
    sha256: await sha256(backupPath),
    restoreDurationMs: restoreCompletedAt - startedAt,
    validationDurationMs: Date.now() - restoreCompletedAt,
    migrationsInRepository: await countRepositoryMigrations(),
    snapshot: restoredSnapshot,
    financialValidation: financialVerdict
      ? {
          tolerance: "zero",
          referenceSource: "manifesto-do-dump",
          comparedMetrics: financialVerdict.comparedMetrics,
          divergentMetrics: financialVerdict.divergentMetrics,
          ok: financialVerdict.ok,
          firstDivergence: financialVerdict.firstDivergence,
          report: `${basename(backupPath)}${FINANCIAL_REPORT_SUFFIX}`,
        }
      : null,
    financialReferenceMissing: financialVerdict ? null : reference.reason,
    result: financialVerdict ? "passed" : "estrutura-apenas",
    disposableDatabaseRemoved: true,
  };
  await writeJson(`${backupPath}.drill.json`, report);
  if (financialVerdict) {
    log(
      `Restore drill aprovado: restore ${report.restoreDurationMs}ms, ` +
        `validacao financeira ${report.validationDurationMs}ms sobre ` +
        `${financialVerdict.comparedMetrics} metricas de dinheiro, zero divergencia.`,
    );
  } else {
    log(
      `Restore drill ESTRUTURA-APENAS: restore ${report.restoreDurationMs}ms. ` +
        "Nenhuma metrica de dinheiro foi provada.",
    );
  }
}

/**
 * O manifesto do dump e a unica referencia legitima. Um dump sem manifesto (ou
 * com manifesto v1/v2, de antes desta mudanca) nao carrega afirmacao nenhuma
 * sobre dinheiro — e o drill precisa dizer isso, nao substituir por um palpite.
 */
async function readBackupManifest(backupPath) {
  let manifest;
  try {
    manifest = JSON.parse(
      await readFile(`${backupPath}.manifest.json`, "utf8"),
    );
  } catch {
    return {
      snapshot: null,
      financial: null,
      reason: "o dump nao tem .manifest.json ao lado",
    };
  }
  if (!manifest.financial) {
    return {
      snapshot: manifest.snapshot ?? null,
      financial: null,
      reason:
        manifest.financialReference?.detail ??
        `manifesto v${manifest.version ?? 1} sem impressao digital financeira`,
    };
  }
  return {
    snapshot: manifest.snapshot ?? null,
    financial: manifest.financial,
    reason: null,
  };
}

function formatMissingReferenceReport(backupPath, reference) {
  return [
    "RELATORIO FINANCEIRO DO RESTORE",
    `dump         : ${basename(backupPath)}`,
    "referencia   : AUSENTE",
    `motivo       : ${reference.reason}`,
    "",
    "VEREDITO: INDETERMINADO. O restore devolveu as linhas; ninguem consegue afirmar",
    "que devolveu o dinheiro, porque nao existe uma medida do dinheiro que este",
    "arquivo continha quando nasceu. Isso NAO e uma acusacao contra o dump: e a",
    "ausencia de referencia. Gere um backup novo com `pnpm db:backup` para que o",
    "manifesto passe a carregar a impressao digital financeira.",
  ].join("\n");
}

/**
 * Quantas migrations existem NO REPOSITORIO agora. Fica no relatorio para que
 * `check-recovery-readiness.mjs` consiga responder "este drill ainda vale?"
 * sem adivinhar: um drill de 40 migrations nao diz nada sobre um schema de 177.
 */
async function countRepositoryMigrations() {
  const entries = await readdir(
    join(projectRoot, "services", "api", "prisma", "migrations"),
    { withFileTypes: true },
  );
  return entries.filter(
    (entry) => entry.isDirectory() && /^\d{14}_/u.test(entry.name),
  ).length;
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
  const output = await psqlScalar(databaseName, SNAPSHOT_SQL);
  try {
    return JSON.parse(output);
  } catch {
    throw new Error(`Snapshot de validacao invalido para ${databaseName}.`);
  }
}

/**
 * A impressao digital financeira do banco. Em duas etapas de proposito:
 * primeiro quais COLUNAS de dinheiro existem, depois as somas so sobre elas.
 * Uma unica query sobre a lista fixa morreria com `column ... does not exist`
 * em qualquer banco atras do HEAD — e "a query explodiu" e indistinguivel de
 * "o restore quebrou" para quem esta as 3h da manha lendo o log.
 */
async function readFinancialFingerprint(databaseName) {
  const presenceRaw = await psqlScalar(databaseName, buildPresenceSql());
  let columns;
  try {
    columns = JSON.parse(presenceRaw);
  } catch {
    throw new Error(
      `Nao foi possivel listar as colunas financeiras de ${databaseName}.`,
    );
  }
  const payloadRaw = await psqlScalar(
    databaseName,
    buildFingerprintSql(columns),
  );
  let payload;
  try {
    payload = JSON.parse(payloadRaw);
  } catch {
    throw new Error(
      `Impressao digital financeira invalida para ${databaseName}.`,
    );
  }
  return {
    // `presence` continua booleano por tabela porque e o eixo que o relatorio
    // numera primeiro; `columns` guarda o detalhe que explica um `~ausente~`.
    presence: Object.fromEntries(
      Object.keys(columns).map((table) => [table, true]),
    ),
    columns,
    tables: payload.tables ?? {},
    groups: payload.groups ?? {},
  };
}

/**
 * A leitura financeira NAO PODE MATAR O BACKUP. Ela e uma afirmacao SOBRE o
 * dump; se ela falhar, o certo e um manifesto que admite nao saber, nunca um
 * `.dump` orfao no disco porque a metrica nao pode ser calculada.
 */
async function tryReadFinancialFingerprint(databaseName) {
  try {
    return { fingerprint: await readFinancialFingerprint(databaseName) };
  } catch (error) {
    return {
      fingerprint: null,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

// A consulta vai por STDIN, nunca por `-c`. O SQL gerado passa de 15 KB e o
// limite de linha de comando do Windows e a primeira coisa que quebraria — de
// forma intermitente, que e a pior forma.
async function psqlScalar(databaseName, sql) {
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
      "-f",
      "-",
    ],
    { capture: true, stdin: sql },
  );
  return result.stdout.trim();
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

function run(
  command,
  args,
  { capture = false, allowFailure = false, stdin } = {},
) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      cwd: projectRoot,
      env: process.env,
      stdio: capture
        ? [stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"]
        : "inherit",
      shell: false,
    });
    if (capture && stdin !== undefined) child.stdin.end(stdin);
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
  pnpm db:restore:drill [caminho-do-dump] [--structure-only]
  pnpm db:backup:drill
  pnpm db:drill:audit          (nao precisa de Docker: audita a validade do ultimo drill)

O script aceita somente o PostgreSQL local do docker-compose.yml, nunca reseta
o banco de origem e sempre restaura em um banco descartavel separado.

O veredito do drill NAO e contagem de linhas: ele compara, com tolerancia ZERO,
a soma de cada coluna de centavos, o recorte por status/metodo/tipo e um digest
linha a linha. A referencia e a impressao digital gravada no MANIFESTO daquele
dump — nunca uma leitura nova da origem, que descreveria outro instante e
acusaria de corrupcao qualquer escrita ocorrida no meio. A primeira divergencia
sai numerada em <dump>${FINANCIAL_REPORT_SUFFIX}.

--structure-only aceita rodar sem referencia (dumps antigos, cujo manifesto
nasceu antes da impressao digital). O relatorio registra INDETERMINADO e o
.drill.json sai com result "estrutura-apenas": ele nao prova dinheiro nenhum.`);
}
