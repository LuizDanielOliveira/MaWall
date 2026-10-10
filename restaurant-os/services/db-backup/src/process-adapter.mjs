import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import {
  chmod,
  mkdtemp,
  readFile,
  rm,
  stat,
  statfs,
  writeFile,
} from "node:fs/promises";
import { createReadStream } from "node:fs";
import { basename, join, resolve, sep } from "node:path";
import { tmpdir } from "node:os";

import { isDiscordWebhookUrl } from "./config.mjs";
import { BackupError } from "./errors.mjs";
import {
  buildFinancialCatalogSql,
  buildFinancialFingerprintExpression,
  buildFinancialFingerprintSql,
} from "./financial-fingerprint.mjs";

const SENTINELS_EXPRESSION = `json_build_object(
  'migrations', (SELECT count(*)::text FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL),
  'tenants', (SELECT count(*)::text FROM "Tenant"),
  'users', (SELECT count(*)::text FROM "User"),
  'orders', (SELECT count(*)::text FROM "Order"),
  'bills', (SELECT count(*)::text FROM "Bill"),
  'payments', (SELECT count(*)::text FROM "PaymentCharge"),
  'cashRegisters', (SELECT count(*)::text FROM "CashRegister"),
  'stockMovements', (SELECT count(*)::text FROM "StockMovement"),
  'outboxEvents', (SELECT count(*)::text FROM "OutboxEvent"),
  'auditLogs', (SELECT count(*)::text FROM "AuditLog")
)`;
const SENTINELS_SQL = `SELECT (${SENTINELS_EXPRESSION})::text;`;
// Um alerta que nao chega nao existe: vale reenviar em falha transitoria, mas
// dentro de um teto curto — o cron nao pode ficar preso tentando avisar.
const ALERT_ATTEMPTS = 3;
const ALERT_RETRY_DELAY_MS = 500;
// Limite duro de `content` da API do Discord. Passar dele e 400, ou seja,
// silencio pela mesma porta que este conserto fecha.
const DISCORD_CONTENT_LIMIT = 2000;
const MAX_COMMAND_STDOUT_BYTES = 8 * 1024 * 1024;
const MAX_SNAPSHOT_STDOUT_BYTES = 4 * 1024 * 1024;
const STDERR_CLASSIFY_WINDOW = 2 * 1024;

/**
 * Enum FECHADO de classes de falha de processo filho. O stderr de pg_dump,
 * psql, age e AWS CLI pode conter endpoint, usuario, object key ou token, por
 * isso o texto nunca sai daqui: ele so e comparado com estes padroes e o que
 * viaja para o erro/log/alerta e o token da esquerda, nada mais.
 *
 * Ordem importa (primeiro padrao que casar vence): o mais especifico primeiro.
 */
const CHILD_FAILURE_CLASSES = Object.freeze([
  Object.freeze({
    code: "DISK_FULL",
    pattern:
      /no space left on device|not enough space|there is not enough space|disk quota exceeded|\bENOSPC\b|write error: no space/iu,
  }),
  Object.freeze({
    code: "CREDENTIALS_REJECTED",
    pattern:
      /invalidaccesskeyid|signaturedoesnotmatch|expiredtoken|invalidtoken|password authentication failed|authentication failed for user|unable to locate credentials/iu,
  }),
  Object.freeze({
    code: "PERMISSION_DENIED",
    pattern:
      /accessdenied|permission denied|\bEACCES\b|operation not permitted/iu,
  }),
  Object.freeze({
    code: "OBJECT_NOT_FOUND",
    pattern: /nosuchkey|nosuchbucket|404 not found|key does not exist/iu,
  }),
  Object.freeze({
    code: "HOST_UNRESOLVED",
    pattern:
      /could not translate host name|name or service not known|\bENOTFOUND\b|\bEAI_AGAIN\b|temporary failure in name resolution/iu,
  }),
  Object.freeze({
    code: "CONNECTION_REFUSED",
    pattern:
      /connection refused|\bECONNREFUSED\b|could not connect to server|network is unreachable|connection reset by peer/iu,
  }),
  Object.freeze({
    code: "OPERATION_TIMED_OUT",
    pattern:
      /timed out|timeout expired|\bETIMEDOUT\b|read timeout on endpoint/iu,
  }),
  Object.freeze({
    code: "OUT_OF_MEMORY",
    pattern: /out of memory|cannot allocate memory|\bENOMEM\b|killed \(oom\)/iu,
  }),
  Object.freeze({
    code: "EXECUTABLE_NOT_FOUND",
    pattern:
      /command not found|no such file or directory: |is not recognized as an internal/iu,
  }),
]);

/**
 * Recebe texto de stderr, devolve um token do enum ou null. Funcao pura para
 * que o contrato "so sai token, nunca texto" seja verificavel por teste.
 */
export function classifyChildStderr(text) {
  if (typeof text !== "string" || text.length === 0) return null;
  for (const entry of CHILD_FAILURE_CLASSES) {
    if (entry.pattern.test(text)) return entry.code;
  }
  return null;
}

export const CHILD_FAILURE_CODES = Object.freeze(
  CHILD_FAILURE_CLASSES.map((entry) => entry.code),
);

// Exportado com nome explicito para que o teste consiga provar, com um filho
// de verdade, que stderr com credencial vira token e nada mais.
export { run as runChildProcess };

export function createProcessAdapter() {
  return Object.freeze({
    log(value) {
      process.stdout.write(`${JSON.stringify(value)}\n`);
    },

    async createTemporaryDirectory({ mode }) {
      const path = await mkdtemp(join(tmpdir(), "mawall-backup-"));
      await chmod(path, mode);
      return path;
    },

    async removeTemporaryDirectory(path) {
      const resolved = resolve(path);
      const root = `${resolve(tmpdir())}${sep}`;
      if (
        !resolved.startsWith(root) ||
        !basename(resolved).startsWith("mawall-backup-")
      ) {
        throw new BackupError(
          "TEMP_PATH_REFUSED",
          "O guard recusou a remocao do diretorio temporario.",
        );
      }
      await rm(resolved, { force: true, recursive: true, maxRetries: 2 });
    },

    async freeDiskBytes(path) {
      // bavail, nao bfree: blocos disponiveis ao usuario comum. bfree inclui a
      // reserva do root, que este processo (UID 10001) nunca vai conseguir usar
      // e faria o preflight aprovar um disco que na pratica ja acabou.
      const filesystem = await statfs(path);
      const free = Number(filesystem.bavail) * Number(filesystem.bsize);
      if (!Number.isFinite(free) || free < 0) {
        throw new BackupError(
          "RESTORE_SCRATCH_SPACE_UNMEASURABLE",
          "O sistema de arquivos nao informou espaco livre utilizavel.",
        );
      }
      return free;
    },

    acquireDatabaseLock({ databaseUrl, name, signal }) {
      return acquirePostgresAdvisoryLock({ databaseUrl, name, signal });
    },

    async postgresServerVersion(databaseUrl, signal) {
      return psqlScalar(databaseUrl, "SHOW server_version;", signal);
    },

    async pgDumpVersion(signal) {
      const result = await run("pg_dump", ["--version"], {
        signal,
        environment: baseEnvironment(),
      });
      return result.stdout.trim();
    },

    currentMigration(databaseUrl, signal) {
      return psqlScalar(
        databaseUrl,
        `SELECT COALESCE(MAX(migration_name), 'none') FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;`,
        signal,
      );
    },

    async readSentinels(databaseUrl, signal) {
      const output = await psqlScalar(databaseUrl, SENTINELS_SQL, signal);
      try {
        return JSON.parse(output);
      } catch {
        throw new BackupError(
          "SENTINELS_INVALID_JSON",
          "O PostgreSQL retornou sentinelas invalidas.",
        );
      }
    },

    async readFinancialCatalog(databaseUrl, signal, catalogVersion) {
      return parseJsonScalar(
        await psqlScalar(
          databaseUrl,
          buildFinancialCatalogSql(catalogVersion),
          signal,
        ),
        "FINANCIAL_CATALOG_INVALID_JSON",
        "O PostgreSQL retornou um catalogo financeiro invalido.",
      );
    },

    async readFinancialFingerprint({ databaseUrl, catalog, signal }) {
      return parseJsonScalar(
        await psqlScalar(
          databaseUrl,
          buildFinancialFingerprintSql(catalog),
          signal,
        ),
        "FINANCIAL_FINGERPRINT_INVALID_JSON",
        "O PostgreSQL retornou uma impressao digital financeira invalida.",
      );
    },

    acquireConsistentSnapshot({ databaseUrl, signal, catalogVersion }) {
      return acquirePostgresSnapshot({ databaseUrl, signal, catalogVersion });
    },

    async pgDump({
      databaseUrl,
      outputPath,
      format,
      noOwner,
      noPrivileges,
      snapshotId,
      signal,
    }) {
      const args = [
        `--format=${format}`,
        "--compress=6",
        `--snapshot=${snapshotId}`,
        `--file=${outputPath}`,
      ];
      if (noOwner) args.push("--no-owner");
      if (noPrivileges) args.push("--no-privileges");
      await run("pg_dump", args, {
        signal,
        environment: postgresEnvironment(databaseUrl),
      });
    },

    async pgRestoreList(path, signal) {
      const result = await run("pg_restore", ["--list", path], {
        signal,
        environment: baseEnvironment(),
      });
      return result.stdout
        .split(/\r?\n/u)
        .filter((line) => /^\d+;/u.test(line.trim())).length;
    },

    async encryptAge({ inputPath, outputPath, recipient, signal }) {
      await run(
        "age",
        [
          "--encrypt",
          "--recipient",
          recipient,
          "--output",
          outputPath,
          inputPath,
        ],
        { signal, environment: baseEnvironment() },
      );
    },

    async decryptAge({ inputPath, outputPath, identityFile, signal }) {
      await run(
        "age",
        [
          "--decrypt",
          "--identity",
          identityFile,
          "--output",
          outputPath,
          inputPath,
        ],
        { signal, environment: baseEnvironment() },
      );
    },

    fileStat(path) {
      return stat(path);
    },

    async sha256File(path) {
      const hash = createHash("sha256");
      for await (const chunk of createReadStream(path)) hash.update(chunk);
      return hash.digest("hex");
    },

    async putFile({ storage, key, path, metadata, signal }) {
      await aws(
        storage,
        [
          "put-object",
          "--bucket",
          storage.bucket,
          "--key",
          key,
          "--body",
          path,
          "--content-type",
          "application/octet-stream",
          "--metadata",
          formatMetadata(metadata),
        ],
        signal,
      );
    },

    async putJson({ storage, key, value, metadata, signal }) {
      const directory = await mkdtemp(
        join(tmpdir(), "mawall-backup-manifest-"),
      );
      const path = join(directory, `${randomUUID()}.json`);
      try {
        await chmod(directory, 0o700);
        await writeFile(path, `${JSON.stringify(value)}\n`, {
          encoding: "utf8",
          mode: 0o600,
        });
        await aws(
          storage,
          [
            "put-object",
            "--bucket",
            storage.bucket,
            "--key",
            key,
            "--body",
            path,
            "--content-type",
            "application/json",
            "--metadata",
            formatMetadata(metadata),
          ],
          signal,
        );
      } finally {
        await rm(directory, { force: true, recursive: true });
      }
    },

    async headObject({ storage, key, signal }) {
      const value = await awsJson(
        storage,
        ["head-object", "--bucket", storage.bucket, "--key", key],
        signal,
      );
      return {
        size: Number(value.ContentLength),
        metadata: Object.fromEntries(
          Object.entries(value.Metadata ?? {}).map(([name, metadataValue]) => [
            name.toLowerCase(),
            String(metadataValue),
          ]),
        ),
      };
    },

    async copyObject({ storage, sourceKey, targetKey, signal }) {
      const copySource = `${storage.bucket}/${sourceKey
        .split("/")
        .map(encodeURIComponent)
        .join("/")}`;
      await aws(
        storage,
        [
          "copy-object",
          "--bucket",
          storage.bucket,
          "--copy-source",
          copySource,
          "--key",
          targetKey,
          "--metadata-directive",
          "COPY",
        ],
        signal,
      );
    },

    async listObjects({ storage, prefix, signal }) {
      const objects = [];
      let continuationToken = null;
      do {
        const args = [
          "list-objects-v2",
          "--bucket",
          storage.bucket,
          "--prefix",
          prefix,
          "--max-keys",
          "1000",
        ];
        if (continuationToken) {
          args.push("--continuation-token", continuationToken);
        }
        const value = await awsJson(storage, args, signal);
        for (const object of value.Contents ?? []) {
          objects.push({
            key: String(object.Key),
            size: Number(object.Size),
            lastModified: String(object.LastModified),
          });
        }
        continuationToken = value.IsTruncated
          ? String(value.NextContinuationToken)
          : null;
      } while (continuationToken);
      return objects;
    },

    async getJson({ storage, key, signal }) {
      const directory = await mkdtemp(join(tmpdir(), "mawall-backup-read-"));
      const path = join(directory, `${randomUUID()}.json`);
      try {
        await chmod(directory, 0o700);
        await downloadObject(storage, key, path, signal);
        return await readBoundedJson(path);
      } finally {
        await rm(directory, { force: true, recursive: true });
      }
    },

    downloadObject({ storage, key, path, signal }) {
      return downloadObject(storage, key, path, signal);
    },

    readJsonFile(path) {
      return readBoundedJson(path);
    },

    async deleteObject({ storage, key, signal }) {
      await aws(
        storage,
        ["delete-object", "--bucket", storage.bucket, "--key", key],
        signal,
      );
    },

    async assertDatabaseEmpty(databaseUrl, signal) {
      const count = await psqlScalar(
        databaseUrl,
        `SELECT count(*)
           FROM pg_catalog.pg_class relation
           JOIN pg_catalog.pg_namespace namespace ON namespace.oid = relation.relnamespace
          WHERE namespace.nspname <> 'information_schema'
            AND namespace.nspname NOT LIKE 'pg\\_%' ESCAPE '\\'
            AND relation.relkind IN ('r', 'p', 'v', 'm', 'S', 'f');`,
        signal,
      );
      if (count !== "0") {
        throw new BackupError(
          "RESTORE_DATABASE_NOT_EMPTY",
          "O banco de restore contem relacoes fora dos schemas de sistema.",
        );
      }
    },

    async assertIdentityFileSecure(path) {
      const resolved = resolve(path);
      const file = await stat(path);
      if (!file.isFile()) {
        throw new BackupError(
          "AGE_IDENTITY_NOT_A_FILE",
          "A identidade age nao e um arquivo regular.",
        );
      }
      if (process.platform !== "win32" && (file.mode & 0o077) !== 0) {
        throw new BackupError(
          "AGE_IDENTITY_PERMISSIONS_INSECURE",
          "A identidade age precisa ter permissao 0600.",
        );
      }
      if (process.platform !== "win32") {
        const directory = await stat(resolve(resolved, ".."));
        if ((directory.mode & 0o022) !== 0) {
          throw new BackupError(
            "AGE_IDENTITY_DIRECTORY_INSECURE",
            "O diretorio da identidade age nao pode ser gravavel pelo grupo ou por outros.",
          );
        }
        if (
          typeof process.getuid === "function" &&
          file.uid !== process.getuid()
        ) {
          throw new BackupError(
            "AGE_IDENTITY_OWNER_MISMATCH",
            "A identidade age precisa pertencer ao usuario atual.",
          );
        }
      }
    },

    async pgRestore({
      databaseUrl,
      inputPath,
      exitOnError,
      singleTransaction,
      noOwner,
      noPrivileges,
      signal,
    }) {
      const args = [];
      if (exitOnError) args.push("--exit-on-error");
      if (singleTransaction) args.push("--single-transaction");
      if (noOwner) args.push("--no-owner");
      if (noPrivileges) args.push("--no-privileges");
      // An empty conninfo makes libpq use PGDATABASE from the restricted child
      // environment. The secret URL therefore never appears in the process
      // list, while --dbname still tells pg_restore to execute the archive.
      args.push("--dbname", "", inputPath);
      await run("pg_restore", args, {
        signal,
        environment: postgresEnvironment(databaseUrl),
      });
    },

    async analyze(databaseUrl, signal) {
      await psqlScalar(databaseUrl, "ANALYZE; SELECT 'ok';", signal);
    },

    async sendAlert({ alert, payload }) {
      const request = alertRequest(alert, payload);
      let lastFailure = null;
      for (let attempt = 1; attempt <= ALERT_ATTEMPTS; attempt += 1) {
        const outcome = await postAlert(request);
        if (outcome.delivered) return;
        lastFailure = outcome;
        // 4xx nunca melhora repetindo: o receptor entendeu e recusou. Insistir
        // so atrasaria a linha de log que diz ao operador o que houve.
        if (!outcome.retryable || attempt === ALERT_ATTEMPTS) break;
        await delay(ALERT_RETRY_DELAY_MS * attempt);
      }
      const failure = new BackupError(
        "ALERT_DELIVERY_FAILED",
        "O endpoint de alerta recusou a notificacao.",
      );
      // O status viaja no erro para que o log do core diga POR QUE o alerta nao
      // chegou. Sem ele, uma recusa do receptor virava a mesma linha muda de
      // uma queda de rede, e ninguem tinha o que investigar.
      failure.alertStatus = lastFailure?.status ?? null;
      failure.alertFailureCode = lastFailure?.code ?? "ALERT_NETWORK_ERROR";
      throw failure;
    },
  });
}

async function postAlert({ url, headers, body }) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  timeout.unref?.();
  try {
    const response = await fetch(url, {
      method: "POST",
      headers,
      body,
      redirect: "error",
      signal: controller.signal,
    });
    if (response.ok) return { delivered: true };
    return {
      delivered: false,
      status: response.status,
      code: "ALERT_RECEIVER_HTTP_ERROR",
      // 429 e 5xx sao transitorios; o resto e recusa definitiva do receptor.
      retryable: response.status === 429 || response.status >= 500,
    };
  } catch {
    // O texto do erro de rede pode carregar a URL do webhook (com o token no
    // path), entao ele nunca sai daqui: so a classe da falha viaja.
    return {
      delivered: false,
      status: null,
      code: "ALERT_NETWORK_ERROR",
      retryable: true,
    };
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Monta a requisicao no protocolo que o canal fala.
 *
 * Discord: a API exige `content` (ou embeds/components/file/poll) e responde
 * 400 `50006 Cannot send an empty message` a qualquer outro corpo — era
 * exatamente o que acontecia com o payload estruturado cru. O token do webhook
 * ja esta no path da URL e a rota nao pede header Authorization: mandar um
 * `Bearer` ali so exporta um segredo nosso para um terceiro sem necessidade.
 *
 * Generico: mantem o corpo estruturado e o Bearer, que e o contrato de um
 * receptor proprio.
 */
function alertRequest(alert, payload) {
  // O host tem a ultima palavra: um alvo que chegue aqui sem `kind` (ou com o
  // kind errado) apontando para o Discord ainda sai no formato do Discord. Uma
  // declaracao esquecida nao pode virar silencio no canal do dono.
  if (alert.kind === "discord" || isDiscordWebhookUrl(alert.url)) {
    return {
      url: alert.url,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ content: discordContent(payload) }),
    };
  }
  return {
    url: alert.url,
    headers: {
      authorization: `Bearer ${alert.token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  };
}

/**
 * O texto que o dono le no celular as 3h da manha. Sem jargao de JSON, com o
 * fato primeiro e o codigo depois, e SEMPRE dentro do limite de 2000 chars do
 * Discord — um corpo maior seria recusado com 400 e viraria silencio de novo.
 */
function discordContent(payload) {
  const drill = payload.drill === true;
  const head = drill
    ? "ENSAIO (nao e incidente): falha em um teste de restore"
    : "FALHA NO BACKUP DO BANCO - o backup automatico nao concluiu";
  const lines = [
    `${drill ? "[ENSAIO]" : "[CRITICO]"} ${head}`,
    `operacao: ${payload.operation}`,
    `codigo: ${payload.code}`,
  ];
  if (payload.primaryCode && payload.primaryCode !== payload.code) {
    lines.push(`causa primaria: ${payload.primaryCode}`);
  }
  if (Array.isArray(payload.causes) && payload.causes.length > 0) {
    lines.push(`cadeia: ${payload.causes.join(" <- ")}`);
  }
  lines.push(
    `ambiente: ${payload.environment}`,
    `quando: ${payload.occurredAt}`,
    `id: ${payload.backupId}`,
    "o que fazer: docs/runbooks/backup-r2.md",
  );
  const text = lines.join("\n");
  return text.length <= DISCORD_CONTENT_LIMIT
    ? text
    : `${text.slice(0, DISCORD_CONTENT_LIMIT - 3)}...`;
}

function delay(milliseconds) {
  return new Promise((resolvePromise) => {
    const timer = setTimeout(resolvePromise, milliseconds);
    timer.unref?.();
  });
}

function acquirePostgresSnapshot({ databaseUrl, signal, catalogVersion }) {
  // Valida a versao ANTES de abrir conexao: versao desconhecida e erro do
  // chamador, nao do banco.
  const catalogSql = buildFinancialCatalogSql(catalogVersion)
    .trim()
    .replace(/;$/u, "");
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn("psql", ["-X", "-qAt", "-v", "ON_ERROR_STOP=1"], {
      env: postgresEnvironment(databaseUrl),
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let ready = false;
    let released = false;
    let settled = false;
    let stdout = "";
    let releasePromise = null;
    let catalogSubmitted = false;
    let financialCatalog = null;

    const acquisitionTimeout = setTimeout(() => {
      cancelPsqlChild(child);
      rejectOnce(
        new BackupError(
          "SNAPSHOT_TIMEOUT",
          "O PostgreSQL nao exportou a snapshot no prazo.",
        ),
      );
    }, 120_000);
    acquisitionTimeout.unref?.();

    const abort = () => {
      if (ready) {
        releaseSnapshotSession().catch(() => {});
        return;
      }
      cancelPsqlChild(child);
      rejectOnce(
        new BackupError(
          "SNAPSHOT_ABORTED",
          "A snapshot consistente foi cancelada.",
        ),
      );
    };
    signal?.addEventListener("abort", abort, { once: true });

    child.stdout.setEncoding("utf8");
    child.stderr.resume();
    child.stdin.on("error", () => {});
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (Buffer.byteLength(stdout, "utf8") > MAX_SNAPSHOT_STDOUT_BYTES) {
        cancelPsqlChild(child);
        rejectOnce(
          new BackupError(
            "SNAPSHOT_PAYLOAD_TOO_LARGE",
            "A referencia da snapshot excedeu o limite seguro.",
          ),
        );
        return;
      }
      if (
        !catalogSubmitted &&
        /(?:^|\r?\n)CATALOG_READY(?:\r?\n|$)/u.test(stdout)
      ) {
        try {
          const catalogHex = marker(stdout, "CATALOG");
          if (!/^(?:[a-f0-9]{2})+$/u.test(catalogHex)) {
            throw new BackupError(
              "SNAPSHOT_CATALOG_INVALID",
              "O catalogo da snapshot possui formato invalido.",
            );
          }
          financialCatalog = parseJsonScalar(
            Buffer.from(catalogHex, "hex").toString("utf8"),
            "SNAPSHOT_CATALOG_INVALID",
            "O catalogo da snapshot nao e JSON valido.",
          );
          const financialExpression =
            buildFinancialFingerprintExpression(financialCatalog);
          const payloadExpression = `json_build_object(
            'migration', (SELECT COALESCE(MAX(migration_name), 'none') FROM "_prisma_migrations" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL),
            'sentinels', ${SENTINELS_EXPRESSION},
            'financialFingerprint', ${financialExpression}
          )`;
          catalogSubmitted = true;
          child.stdin.write(`
SELECT 'PAYLOAD=' || encode(convert_to((${payloadExpression})::text, 'UTF8'), 'hex');
SELECT 'READY';
`);
        } catch (error) {
          cancelPsqlChild(child);
          rejectOnce(error);
          return;
        }
      }
      if (ready || !/(?:^|\r?\n)READY(?:\r?\n|$)/u.test(stdout)) return;
      try {
        const snapshotId = marker(stdout, "SNAPSHOT");
        const payloadHex = marker(stdout, "PAYLOAD");
        if (
          !/^[0-9A-Fa-f-]{5,100}$/u.test(snapshotId) ||
          !/^(?:[a-f0-9]{2})+$/u.test(payloadHex)
        ) {
          throw new BackupError(
            "SNAPSHOT_PAYLOAD_INVALID",
            "A referencia da snapshot possui formato invalido.",
          );
        }
        const payload = parseJsonScalar(
          Buffer.from(payloadHex, "hex").toString("utf8"),
          "SNAPSHOT_PAYLOAD_INVALID",
          "A referencia da snapshot nao e JSON valido.",
        );
        ready = true;
        settled = true;
        clearTimeout(acquisitionTimeout);
        resolvePromise(
          Object.freeze({
            snapshotId,
            migration: payload.migration,
            sentinels: payload.sentinels,
            financialCatalog,
            financialFingerprint: payload.financialFingerprint,
            release() {
              return releaseSnapshotSession();
            },
          }),
        );
      } catch (error) {
        cancelPsqlChild(child);
        rejectOnce(error);
      }
    });
    child.once("error", (error) => rejectOnce(error));
    child.once("exit", (code) => {
      clearTimeout(acquisitionTimeout);
      signal?.removeEventListener("abort", abort);
      if (!ready) {
        rejectOnce(
          new BackupError(
            "SNAPSHOT_PROCESS_EXITED",
            `A conexao da snapshot terminou antes de ficar pronta (exit ${code ?? 1}).`,
          ),
        );
      } else if (!released) {
        // The exported snapshot becomes unusable before pg_dump imports it.
        // pg_dump will fail closed with --snapshot instead of taking a new one.
      }
    });
    child.stdin.write(`
BEGIN TRANSACTION ISOLATION LEVEL SERIALIZABLE READ ONLY DEFERRABLE;
SELECT 'SNAPSHOT=' || pg_export_snapshot();
SELECT 'CATALOG=' || encode(convert_to((${catalogSql})::text, 'UTF8'), 'hex');
SELECT 'CATALOG_READY';
`);

    function releaseSnapshotSession() {
      if (releasePromise) return releasePromise;
      released = true;
      signal?.removeEventListener("abort", abort);
      releasePromise = closePsqlSession({
        child,
        commands: "ROLLBACK;\n\\quit",
        code: "SNAPSHOT_RELEASE_FAILED",
        message: "A sessao da snapshot nao encerrou corretamente.",
      });
      return releasePromise;
    }

    function rejectOnce(error) {
      if (settled) return;
      settled = true;
      clearTimeout(acquisitionTimeout);
      signal?.removeEventListener("abort", abort);
      rejectPromise(error);
    }
  });
}

function acquirePostgresAdvisoryLock({ databaseUrl, name, signal }) {
  return new Promise((resolvePromise, rejectPromise) => {
    const [firstKey, secondKey] = advisoryLockKeys(name);
    const child = spawn("psql", ["-X", "-qAt", "-v", "ON_ERROR_STOP=1"], {
      env: postgresEnvironment(databaseUrl),
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
    });
    let settled = false;
    let stdout = "";
    const acquisitionTimeout = setTimeout(() => {
      cancelPsqlChild(child);
      finishReject(
        new BackupError(
          "LOCK_TIMEOUT",
          "O PostgreSQL nao respondeu ao pedido de lock.",
        ),
      );
    }, 15_000);
    acquisitionTimeout.unref?.();

    const abort = () => {
      cancelPsqlChild(child);
      finishReject(
        new BackupError("LOCK_ABORTED", "A aquisicao do lock foi cancelada."),
      );
    };
    signal?.addEventListener("abort", abort, { once: true });

    child.stdout.setEncoding("utf8");
    child.stderr.resume();
    child.stdin.on("error", () => {});
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (!settled && stdout.includes("LOCK_ACQUIRED")) {
        settled = true;
        clearTimeout(acquisitionTimeout);
        signal?.removeEventListener("abort", abort);
        resolvePromise(async () => {
          await closePsqlSession({
            child,
            commands: `SELECT pg_advisory_unlock(${firstKey}, ${secondKey});\n\\quit`,
            code: "LOCK_RELEASE_FAILED",
            message: "A sessao do lock nao encerrou corretamente.",
          });
        });
      } else if (!settled && stdout.includes("LOCK_BUSY")) {
        settled = true;
        clearTimeout(acquisitionTimeout);
        signal?.removeEventListener("abort", abort);
        closePsqlSession({
          child,
          commands: "\\quit",
          code: "LOCK_BUSY_CLOSE_FAILED",
          message: "A consulta do lock concorrente nao encerrou corretamente.",
        }).then(() => resolvePromise(null), rejectPromise);
      }
    });
    child.once("error", (error) => finishReject(error));
    child.once("exit", (code) => {
      if (!settled) {
        finishReject(
          new BackupError(
            "LOCK_PROCESS_EXITED",
            `A conexao de lock terminou antes da aquisicao (exit ${code ?? 1}).`,
          ),
        );
      }
    });
    child.stdin.write(`
SELECT pg_try_advisory_lock(${firstKey}, ${secondKey}) AS acquired \\gset
\\if :acquired
\\echo LOCK_ACQUIRED
\\else
\\echo LOCK_BUSY
\\endif
`);

    function finishReject(error) {
      if (settled) return;
      settled = true;
      clearTimeout(acquisitionTimeout);
      signal?.removeEventListener("abort", abort);
      rejectPromise(error);
    }
  });
}

function advisoryLockKeys(name) {
  const digest = createHash("sha256").update(name).digest();
  return [digest.readInt32BE(0), digest.readInt32BE(4)];
}

function terminateChild(child) {
  if (child.exitCode !== null || child.killed) return;
  child.kill("SIGTERM");
  const force = setTimeout(() => {
    if (child.exitCode === null) child.kill("SIGKILL");
  }, 5_000);
  force.unref?.();
  child.once("exit", () => clearTimeout(force));
}

function cancelPsqlChild(child) {
  if (child.exitCode !== null) return;
  child.kill("SIGINT");
  if (!child.stdin.destroyed) child.stdin.end("\\quit\n");
  const terminate = setTimeout(() => {
    if (child.exitCode === null) child.kill("SIGTERM");
  }, 1_000);
  const force = setTimeout(() => {
    if (child.exitCode === null) child.kill("SIGKILL");
  }, 6_000);
  terminate.unref?.();
  force.unref?.();
  child.once("exit", () => {
    clearTimeout(terminate);
    clearTimeout(force);
  });
}

function closePsqlSession({ child, commands, code, message }) {
  if (child.exitCode !== null) {
    return child.exitCode === 0
      ? Promise.resolve()
      : Promise.reject(new BackupError(code, message));
  }
  return new Promise((resolvePromise, rejectPromise) => {
    let settled = false;
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      terminateChild(child);
      rejectPromise(new BackupError(code, message));
    }, 10_000);
    timeout.unref?.();
    child.once("exit", (exitCode) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      if (exitCode === 0) resolvePromise();
      else rejectPromise(new BackupError(code, message));
    });
    if (!child.stdin.destroyed) child.stdin.end(`${commands}\n`);
  });
}

async function psqlScalar(databaseUrl, sql, signal) {
  const result = await run(
    "psql",
    ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "--file", "-"],
    {
      signal,
      environment: postgresEnvironment(databaseUrl),
      stdin: `${sql.trim()}\n`,
    },
  );
  return result.stdout.trim();
}

export function postgresEnvironment(databaseUrl) {
  let parsed;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new BackupError(
      "DATABASE_URL_INVALID",
      "A URL PostgreSQL possui formato invalido.",
    );
  }
  if (
    !new Set(["postgres:", "postgresql:"]).has(parsed.protocol) ||
    !parsed.hostname ||
    !parsed.username ||
    parsed.pathname.length <= 1 ||
    parsed.hash
  ) {
    throw new BackupError(
      "DATABASE_URL_INVALID",
      "A URL PostgreSQL precisa identificar protocolo, host, usuario e banco.",
    );
  }

  const result = {
    ...baseEnvironment(),
    PGHOST: parsed.hostname.replace(/^\[|\]$/gu, ""),
    PGPORT: parsed.port || "5432",
    PGUSER: decodeUrlComponent(parsed.username),
    PGPASSWORD: decodeUrlComponent(parsed.password, { allowEmpty: true }),
    PGDATABASE: decodeUrlComponent(parsed.pathname.slice(1)),
    PGCONNECT_TIMEOUT: "15",
    PGAPPNAME: "mawall-db-backup",
  };
  const supportedOptions = Object.freeze({
    sslmode: "PGSSLMODE",
    sslcert: "PGSSLCERT",
    sslkey: "PGSSLKEY",
    sslrootcert: "PGSSLROOTCERT",
    sslcrl: "PGSSLCRL",
    sslcrldir: "PGSSLCRLDIR",
    requirepeer: "PGREQUIREPEER",
    krbsrvname: "PGKRBSRVNAME",
    gsslib: "PGGSSLIB",
    gssencmode: "PGGSSENCMODE",
    target_session_attrs: "PGTARGETSESSIONATTRS",
    channel_binding: "PGCHANNELBINDING",
    ssl_min_protocol_version: "PGSSLMINPROTOCOLVERSION",
    ssl_max_protocol_version: "PGSSLMAXPROTOCOLVERSION",
  });
  const ignoredPrismaOptions = new Set([
    "connection_limit",
    "pgbouncer",
    "pool_timeout",
    "schema",
    "sslaccept",
  ]);
  const seen = new Set();
  for (const [name, value] of parsed.searchParams) {
    if (seen.has(name)) {
      throw new BackupError(
        "DATABASE_URL_OPTION_DUPLICATED",
        "A URL PostgreSQL contem uma opcao duplicada.",
      );
    }
    seen.add(name);
    if (ignoredPrismaOptions.has(name)) {
      if (name === "schema" && value !== "public") {
        throw new BackupError(
          "DATABASE_URL_SCHEMA_UNSUPPORTED",
          "O backup exige o schema publico do PostgreSQL.",
        );
      }
      continue;
    }
    const environmentName = supportedOptions[name];
    if (!environmentName || !value || /[\u0000\r\n]/u.test(value)) {
      throw new BackupError(
        "DATABASE_URL_OPTION_UNSUPPORTED",
        "A URL PostgreSQL contem uma opcao de conexao nao suportada.",
      );
    }
    result[environmentName] = value;
  }
  return result;
}

function decodeUrlComponent(value, { allowEmpty = false } = {}) {
  try {
    const decoded = decodeURIComponent(value);
    if ((!allowEmpty && !decoded) || /\u0000/u.test(decoded)) {
      throw new Error("invalid value");
    }
    return decoded;
  } catch {
    throw new BackupError(
      "DATABASE_URL_INVALID",
      "A URL PostgreSQL possui encoding invalido.",
    );
  }
}

function storageEnvironment(storage) {
  return {
    ...baseEnvironment(),
    AWS_ACCESS_KEY_ID: storage.accessKeyId,
    AWS_SECRET_ACCESS_KEY: storage.secretAccessKey,
    AWS_DEFAULT_REGION: storage.region,
    AWS_EC2_METADATA_DISABLED: "true",
    AWS_PAGER: "",
  };
}

function baseEnvironment() {
  const result = {};
  for (const key of [
    "PATH",
    "HOME",
    "LANG",
    "LC_ALL",
    "SYSTEMROOT",
    "WINDIR",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
  ]) {
    if (process.env[key]) result[key] = process.env[key];
  }
  return result;
}

function aws(storage, args, signal) {
  return run(
    "aws",
    [
      "--endpoint-url",
      storage.endpoint,
      "--region",
      storage.region,
      "s3api",
      ...args,
      "--output",
      "json",
      "--no-cli-pager",
    ],
    { signal, environment: storageEnvironment(storage) },
  );
}

async function awsJson(storage, args, signal) {
  const result = await aws(storage, args, signal);
  try {
    return JSON.parse(result.stdout || "{}");
  } catch {
    throw new BackupError(
      "STORAGE_RESPONSE_INVALID",
      "O cliente S3 retornou JSON invalido.",
    );
  }
}

function downloadObject(storage, key, path, signal) {
  return aws(
    storage,
    ["get-object", "--bucket", storage.bucket, "--key", key, path],
    signal,
  );
}

async function readBoundedJson(path) {
  const file = await stat(path);
  if (file.size <= 0 || file.size > 256 * 1024) {
    throw new BackupError(
      "JSON_SIZE_INVALID",
      "O documento JSON possui tamanho invalido.",
    );
  }
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    throw new BackupError(
      "JSON_INVALID",
      "O documento baixado nao e JSON valido.",
    );
  }
}

function parseJsonScalar(value, code, message) {
  try {
    return JSON.parse(value);
  } catch {
    throw new BackupError(code, message);
  }
}

function marker(stdout, name) {
  const prefix = `${name}=`;
  const line = stdout
    .split(/\r?\n/u)
    .find((candidate) => candidate.startsWith(prefix));
  if (!line) {
    throw new BackupError(
      "SNAPSHOT_MARKER_MISSING",
      `A snapshot nao retornou o marcador ${name}.`,
    );
  }
  return line.slice(prefix.length);
}

function formatMetadata(metadata) {
  return Object.entries(metadata)
    .map(([key, value]) => `${key}=${value}`)
    .join(",");
}

function run(command, args, { signal, environment, stdin } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(command, args, {
      env: environment,
      shell: false,
      stdio: [stdin === undefined ? "ignore" : "pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let settled = false;
    let outputExceeded = false;
    let failureClass = null;
    let stderrWindow = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (
        !outputExceeded &&
        Buffer.byteLength(stdout, "utf8") > MAX_COMMAND_STDOUT_BYTES
      ) {
        outputExceeded = true;
        terminateChild(child);
      }
    });
    // O texto do stderr continua sendo descartado: ele passa por uma janela
    // curta em memoria apenas para ser CLASSIFICADO num token de enum fixo, e
    // e jogado fora assim que a classe e conhecida. Nada dele e guardado no
    // erro, no log ou no alerta.
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      if (failureClass !== null) return;
      stderrWindow = (stderrWindow + chunk).slice(-STDERR_CLASSIFY_WINDOW);
      failureClass = classifyChildStderr(stderrWindow);
      if (failureClass !== null) stderrWindow = "";
    });
    if (stdin !== undefined) {
      child.stdin.on("error", () => {});
      child.stdin.end(stdin);
    }

    const abort = () => terminateChild(child);
    signal?.addEventListener("abort", abort, { once: true });
    child.once("error", (error) => finish(error));
    child.once("exit", (code) => {
      if (outputExceeded) {
        finish(
          new BackupError(
            "COMMAND_OUTPUT_TOO_LARGE",
            `${command} excedeu o limite seguro de stdout.`,
          ),
        );
      } else if (signal?.aborted) {
        finish(new BackupError("COMMAND_ABORTED", `${command} foi cancelado.`));
      } else if (code === 0) {
        finish(null, { code, stdout });
      } else {
        // stderr is intentionally not copied into the error: provider and
        // libpq diagnostics can contain endpoints, usernames or object keys.
        // Sai apenas a CLASSE do erro, um token do enum acima, como causa —
        // e assim "disco cheio" deixa de virar um COMMAND_FAILED mudo.
        finish(
          new BackupError(
            "COMMAND_FAILED",
            `${command} terminou com exit code ${code ?? 1}.`,
            failureClass === null
              ? {}
              : {
                  cause: new BackupError(
                    failureClass,
                    "Classe sanitizada do stderr do processo filho.",
                  ),
                },
          ),
        );
      }
    });

    function finish(error, value) {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      if (error) rejectPromise(error);
      else resolvePromise(value);
    }
  });
}
