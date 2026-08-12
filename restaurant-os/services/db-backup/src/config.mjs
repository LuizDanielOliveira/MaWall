import { BackupError, assertBackup } from "./errors.mjs";
import { isAbsolute } from "node:path";

const SHA_PATTERN = /^[a-f0-9]{40}$/u;
const SAFE_SEGMENT_PATTERN = /^[a-z0-9][a-z0-9._-]{0,62}$/u;

export function readBackupConfig(environment = process.env) {
  rejectPrivateAgeKey(environment);
  const common = readCommonConfig(environment, {
    timeoutKey: "BACKUP_TIMEOUT_SECONDS",
    timeoutFallback: 900,
    timeoutMaximum: 900,
  });
  const ageRecipient = required(environment, "BACKUP_AGE_RECIPIENT");
  assertBackup(
    /^age1[0-9a-z]{20,}$/u.test(ageRecipient),
    "AGE_RECIPIENT_INVALID",
    "BACKUP_AGE_RECIPIENT precisa ser um recipient publico age valido.",
  );

  return Object.freeze({
    ...common,
    databaseUrl: required(environment, "DATABASE_URL"),
    ageRecipient,
    gitSha: readGitSha(environment),
    deploymentId: optional(environment, "RAILWAY_DEPLOYMENT_ID"),
    railwayEnvironment: optional(environment, "RAILWAY_ENVIRONMENT_NAME"),
    railwayService: optional(environment, "RAILWAY_SERVICE_NAME"),
    retention: Object.freeze({
      daily: integer(environment, "BACKUP_RETENTION_DAILY", 7, 7, 365),
      weekly: integer(environment, "BACKUP_RETENTION_WEEKLY", 4, 4, 104),
      monthly: integer(environment, "BACKUP_RETENTION_MONTHLY", 3, 3, 120),
    }),
    minimumPlaintextBytes: integer(
      environment,
      "BACKUP_MIN_PLAINTEXT_BYTES",
      1_024,
      512,
      1_000_000_000,
    ),
    minimumRestoreListEntries: integer(
      environment,
      "BACKUP_MIN_RESTORE_LIST_ENTRIES",
      10,
      1,
      10_000_000,
    ),
  });
}

export function readRestoreConfig(environment = process.env) {
  rejectLiteralPrivateAgeKey(environment);
  assertBackup(
    !optional(environment, "DATABASE_URL"),
    "RESTORE_SOURCE_DATABASE_FORBIDDEN",
    "Remova DATABASE_URL da sessao de restore para impedir confusao com a origem.",
  );
  const common = readCommonConfig(environment, {
    timeoutKey: "RESTORE_TIMEOUT_SECONDS",
    timeoutFallback: 3_600,
    timeoutMaximum: 7_200,
  });
  const identityFile = required(environment, "BACKUP_AGE_IDENTITY_FILE");

  assertBackup(
    !/^AGE-SECRET-KEY-/u.test(identityFile),
    "AGE_IDENTITY_MUST_BE_A_FILE",
    "BACKUP_AGE_IDENTITY_FILE deve apontar para um arquivo, nunca conter a chave.",
  );
  assertBackup(
    isAbsolute(identityFile),
    "AGE_IDENTITY_PATH_NOT_ABSOLUTE",
    "BACKUP_AGE_IDENTITY_FILE precisa ser um caminho absoluto.",
  );

  const restoreDatabaseUrl = required(environment, "RESTORE_DATABASE_URL");
  const restoreDatabaseName = databaseNameFromUrl(restoreDatabaseUrl);
  assertBackup(
    !new Set(["postgres", "template0", "template1"]).has(
      restoreDatabaseName.toLowerCase(),
    ),
    "RESTORE_SYSTEM_DATABASE_FORBIDDEN",
    "O restore recusa bancos administrativos do PostgreSQL.",
  );
  assertBackup(
    required(environment, "RESTORE_CONFIRM_DATABASE") === restoreDatabaseName,
    "RESTORE_DATABASE_CONFIRMATION_MISMATCH",
    "RESTORE_CONFIRM_DATABASE precisa ser o nome exato do banco alvo.",
  );

  return Object.freeze({
    ...common,
    restoreDatabaseUrl,
    restoreDatabaseName,
    ageIdentityFile: identityFile,
    minimumRestoreListEntries: integer(
      environment,
      "BACKUP_MIN_RESTORE_LIST_ENTRIES",
      10,
      1,
      10_000_000,
    ),
  });
}

export function readWatchdogConfig(environment = process.env) {
  rejectPrivateAgeKey(environment);
  return readCommonConfig(environment, {
    timeoutKey: "BACKUP_TIMEOUT_SECONDS",
    timeoutFallback: 900,
    timeoutMaximum: 900,
  });
}

function readCommonConfig(
  environment,
  { timeoutKey, timeoutFallback, timeoutMaximum },
) {
  const backupEnvironment = enumValue(environment, "BACKUP_ENVIRONMENT", [
    "production",
    "staging",
  ]);
  const endpoint = required(environment, "R2_ENDPOINT");
  let parsedEndpoint;
  try {
    parsedEndpoint = new URL(endpoint);
  } catch {
    throw new BackupError(
      "R2_ENDPOINT_INVALID",
      "R2_ENDPOINT precisa ser uma URL HTTPS valida.",
    );
  }
  assertBackup(
    parsedEndpoint.protocol === "https:" &&
      !parsedEndpoint.username &&
      !parsedEndpoint.password &&
      parsedEndpoint.pathname === "/" &&
      !parsedEndpoint.search &&
      !parsedEndpoint.hash,
    "R2_ENDPOINT_INVALID",
    "R2_ENDPOINT precisa ser HTTPS e nao pode conter credenciais.",
  );

  const bucket = required(environment, "R2_BUCKET");
  assertBackup(
    SAFE_SEGMENT_PATTERN.test(bucket),
    "R2_BUCKET_INVALID",
    "R2_BUCKET possui formato invalido.",
  );

  const rawPrefix = optional(environment, "BACKUP_PREFIX") ?? backupEnvironment;
  assertBackup(
    SAFE_SEGMENT_PATTERN.test(rawPrefix),
    "BACKUP_PREFIX_INVALID",
    "BACKUP_PREFIX possui formato invalido.",
  );
  const objectRoot = rawPrefix.startsWith("mawall-")
    ? rawPrefix
    : `mawall-${rawPrefix}`;
  assertBackup(
    objectRoot === `mawall-${backupEnvironment}`,
    "BACKUP_PREFIX_ENVIRONMENT_MISMATCH",
    "BACKUP_PREFIX precisa corresponder ao BACKUP_ENVIRONMENT.",
  );

  return Object.freeze({
    environment: backupEnvironment,
    objectRoot,
    timeoutSeconds: integer(
      environment,
      timeoutKey,
      timeoutFallback,
      60,
      timeoutMaximum,
    ),
    maximumAgeHours: integer(environment, "BACKUP_MAX_AGE_HOURS", 30, 1, 30),
    manifestSchemaVersion: integer(
      environment,
      "BACKUP_MANIFEST_SCHEMA_VERSION",
      1,
      1,
      1,
    ),
    storage: Object.freeze({
      endpoint: parsedEndpoint.toString().replace(/\/$/u, ""),
      bucket,
      region: optional(environment, "R2_REGION") ?? "auto",
      accessKeyId: required(environment, "R2_ACCESS_KEY_ID"),
      secretAccessKey: required(environment, "R2_SECRET_ACCESS_KEY"),
    }),
    alert: Object.freeze({
      url: httpsUrl(required(environment, "BACKUP_ALERT_WEBHOOK_URL")),
      token: required(environment, "BACKUP_ALERT_WEBHOOK_TOKEN"),
    }),
  });
}

function readGitSha(environment) {
  const app = optional(environment, "APP_GIT_SHA");
  const railway = optional(environment, "RAILWAY_GIT_COMMIT_SHA");
  assertBackup(
    !(app && railway && app !== railway),
    "RELEASE_SHA_CONFLICT",
    "APP_GIT_SHA e RAILWAY_GIT_COMMIT_SHA divergem.",
  );
  const value = app ?? railway;
  assertBackup(
    value && SHA_PATTERN.test(value),
    "RELEASE_SHA_REQUIRED",
    "O backup exige o SHA completo de 40 caracteres do release.",
  );
  return value;
}

function rejectPrivateAgeKey(environment) {
  for (const key of [
    "BACKUP_AGE_IDENTITY",
    "BACKUP_AGE_IDENTITY_FILE",
    "BACKUP_AGE_PRIVATE_KEY",
    "AGE_SECRET_KEY",
  ]) {
    assertBackup(
      !optional(environment, key),
      "AGE_PRIVATE_KEY_FORBIDDEN",
      "A chave privada age e proibida no runtime de backup.",
    );
  }
}

function rejectLiteralPrivateAgeKey(environment) {
  for (const key of [
    "BACKUP_AGE_IDENTITY",
    "BACKUP_AGE_PRIVATE_KEY",
    "AGE_SECRET_KEY",
  ]) {
    assertBackup(
      !optional(environment, key),
      "AGE_PRIVATE_KEY_LITERAL_FORBIDDEN",
      "A chave privada age deve existir somente no arquivo local informado.",
    );
  }
}

function databaseNameFromUrl(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new BackupError(
      "RESTORE_DATABASE_URL_INVALID",
      "RESTORE_DATABASE_URL precisa ser uma URL PostgreSQL valida.",
    );
  }
  assertBackup(
    new Set(["postgres:", "postgresql:"]).has(parsed.protocol) &&
      parsed.hostname &&
      parsed.pathname.length > 1,
    "RESTORE_DATABASE_URL_INVALID",
    "RESTORE_DATABASE_URL precisa identificar host e banco PostgreSQL.",
  );
  let name;
  try {
    name = decodeURIComponent(parsed.pathname.slice(1));
  } catch {
    throw new BackupError(
      "RESTORE_DATABASE_URL_INVALID",
      "O nome do banco de restore possui encoding invalido.",
    );
  }
  assertBackup(
    /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,62}$/u.test(name) && !name.includes(".."),
    "RESTORE_DATABASE_NAME_INVALID",
    "O nome do banco de restore possui formato inseguro.",
  );
  return name;
}

function required(environment, key) {
  const value = optional(environment, key);
  if (!value) {
    throw new BackupError(
      "CONFIG_REQUIRED",
      `A configuracao obrigatoria ${key} esta ausente.`,
    );
  }
  return value;
}

function optional(environment, key) {
  const value = environment[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function integer(environment, key, fallback, minimum, maximum) {
  const raw = optional(environment, key);
  const value = raw === null ? fallback : Number(raw);
  assertBackup(
    Number.isSafeInteger(value) && value >= minimum && value <= maximum,
    "CONFIG_INTEGER_INVALID",
    `${key} precisa ser inteiro entre ${minimum} e ${maximum}.`,
  );
  return value;
}

function enumValue(environment, key, allowed) {
  const value = required(environment, key);
  assertBackup(
    allowed.includes(value),
    "CONFIG_ENUM_INVALID",
    `${key} precisa ser um de: ${allowed.join(", ")}.`,
  );
  return value;
}

function httpsUrl(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new BackupError(
      "ALERT_URL_INVALID",
      "BACKUP_ALERT_WEBHOOK_URL precisa ser uma URL HTTPS valida.",
    );
  }
  assertBackup(
    parsed.protocol === "https:" && !parsed.username && !parsed.password,
    "ALERT_URL_INVALID",
    "BACKUP_ALERT_WEBHOOK_URL precisa ser HTTPS e nao conter credenciais.",
  );
  return parsed.toString();
}
