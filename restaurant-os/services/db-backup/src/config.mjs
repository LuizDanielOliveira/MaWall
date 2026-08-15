import { BackupError, assertBackup } from "./errors.mjs";
import {
  assertDisposableRestoreTarget,
  parseAllowedRestoreHosts,
  parseRestoreDatabaseUrl,
} from "./restore-guards.mjs";
import { isAbsolute } from "node:path";

const SHA_PATTERN = /^[a-f0-9]{40}$/u;
const SAFE_SEGMENT_PATTERN = /^[a-z0-9][a-z0-9._-]{0,62}$/u;
// Hosts EXATOS que falam o protocolo de webhook do Discord. Lista fechada de
// proposito: casar por sufixo (`endsWith(".discord.com")`) faria um host
// parecido de terceiro receber um corpo no formato do Discord.
const DISCORD_HOSTS = new Set([
  "discord.com",
  "discordapp.com",
  "ptb.discord.com",
  "canary.discord.com",
]);

export function readBackupConfig(environment = process.env) {
  rejectPrivateAgeKey(environment);
  const common = readCommonConfig(environment, {
    timeoutKey: "BACKUP_TIMEOUT_SECONDS",
    timeoutFallback: 900,
    timeoutMaximum: 900,
    allowDrill: false,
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
    allowDrill: true,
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
  const restoreDatabaseName =
    parseRestoreDatabaseUrl(restoreDatabaseUrl).database;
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

  // Confirmar o nome nunca foi suficiente: o banco de producao chama-se
  // literalmente `railway`, entao RESTORE_CONFIRM_DATABASE=railway sobre a URL
  // de producao passava por aqui. A guarda de alvo descartavel
  // (services/db-backup/src/restore-guards.mjs) exige host reconhecido E nome
  // com marcador de descarte, e recusa producao mesmo com o nome certo.
  const restoreAllowedHosts = parseAllowedRestoreHosts(
    optional(environment, "RESTORE_ALLOWED_HOSTS"),
  );
  const restoreTarget = assertDisposableRestoreTarget({
    databaseUrl: restoreDatabaseUrl,
    allowedHosts: restoreAllowedHosts,
  });

  return Object.freeze({
    ...common,
    drillAlert: readDrillAlert(environment, common.alert?.url ?? null),
    restoreDatabaseUrl,
    restoreDatabaseName,
    restoreAllowedHosts,
    restoreTarget,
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
    allowDrill: false,
  });
}

/**
 * Configuracao do `verify`: a conferencia BARATA de um backup.
 *
 * Ela nao pede DATABASE_URL nem RESTORE_DATABASE_URL porque o comando nunca
 * abre conexao com banco nenhum — nem com a origem, nem com um descartavel.
 * DATABASE_URL PODE existir na sessao (o env-file exportado do servico traz a
 * URL de producao) e continua sem uso: recusa-la aqui obrigaria o operador a
 * editar o arquivo de segredo so para fazer a checagem mais barata que existe.
 * O restore continua recusando, porque la a URL da origem ao lado de um
 * `pg_restore` e risco real de restaurar por cima de producao.
 *
 * A identidade age so e exigida quando o operador pede `--deep`; a verificacao
 * rasa nao decifra nada e roda com token somente-leitura do R2.
 */
export function readVerifyConfig(environment = process.env) {
  rejectLiteralPrivateAgeKey(environment);
  const common = readCommonConfig(environment, {
    timeoutKey: "VERIFY_TIMEOUT_SECONDS",
    timeoutFallback: 900,
    timeoutMaximum: 3_600,
    // `drill` e aceito aqui apenas para que a MESMA sessao do ensaio sirva aos
    // dois comandos. Nao ha o que calar: verify nunca alerta em modo nenhum.
    allowDrill: true,
    // verify e comando de operador sob demanda. Abrir incidente critico porque
    // alguem conferiu um backup seria ruido, nao sinal: quem alerta e o
    // watchdog, que roda sozinho de hora em hora.
    alertMode: "none",
  });
  const identityFile = optional(environment, "BACKUP_AGE_IDENTITY_FILE");
  if (identityFile) {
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
  }

  return Object.freeze({
    ...common,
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

function readCommonConfig(
  environment,
  {
    timeoutKey,
    timeoutFallback,
    timeoutMaximum,
    allowDrill,
    alertMode = "required",
  },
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
    executionMode: readExecutionMode(environment, allowDrill),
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
    // `alertMode: "none"` (hoje so o verify) nao apenas deixa de enviar: nem
    // sequer LE o webhook. Um comando que nao alerta nao pode exigir do
    // operador a credencial do canal de incidente para rodar.
    alert:
      alertMode === "none"
        ? null
        : alertTarget(
            httpsUrl(required(environment, "BACKUP_ALERT_WEBHOOK_URL")),
            required(environment, "BACKUP_ALERT_WEBHOOK_TOKEN"),
          ),
  });
}

/**
 * O canal declara QUAL protocolo ele fala, e o protocolo sai do proprio host.
 *
 * Ate 15/08/2026 o alvo era so {url, token} e o adapter postava o payload
 * estruturado cru em qualquer endpoint. Para um receptor generico isso serve;
 * para o Discord, nao: a API dele exige `content` (ou `embeds`/`components`/
 * `file`/`poll`) e responde 400 `50006 Cannot send an empty message` a um corpo
 * que so tem campos desconhecidos. O alerta saia do processo e morria na porta
 * do Discord, sem nunca aparecer no canal do dono.
 *
 * Reconhecer o host aqui — e nao adivinhar dentro do adapter — mantem a decisao
 * junto do resto da configuracao e deixa o adapter com um enum fechado.
 */
function alertTarget(url, token) {
  return Object.freeze({
    url,
    token,
    kind: isDiscordWebhookUrl(url) ? "discord" : "generic",
  });
}

/**
 * Exportada porque o adapter tambem consulta: um alvo montado sem `kind` (config
 * feita a mao, teste, refactor futuro) nao pode voltar a mandar corpo generico
 * para o Discord — seria o defeito de 15/08/2026 de novo, e em silencio.
 */
export function isDiscordWebhookUrl(url) {
  let host;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return DISCORD_HOSTS.has(host);
}

/**
 * Modo de execucao (eixo independente de BACKUP_ENVIRONMENT, que num ensaio
 * continua sendo `production` porque o prefixo dos objetos precisa bater).
 *
 * Fail-closed em tres camadas:
 *   1. ausente  -> `live`, ou seja, alerta o canal de incidente como sempre;
 *   2. valor desconhecido -> erro de configuracao ANTES de qualquer operacao,
 *      logo antes de qualquer alerta: um typo nunca vira silencio nem pagina;
 *   3. `drill` so e aceito no restore e no verify. O cron de backup e o
 *      watchdog recusam o valor, entao ninguem consegue calar producao por
 *      esta porta; e no verify nao ha o que calar, porque ele nunca alerta.
 */
function readExecutionMode(environment, allowDrill) {
  const raw = optional(environment, "BACKUP_EXECUTION_MODE");
  if (raw === null) return "live";
  assertBackup(
    raw === "live" || raw === "drill",
    "EXECUTION_MODE_INVALID",
    "BACKUP_EXECUTION_MODE precisa ser exatamente live ou drill.",
  );
  assertBackup(
    raw === "live" || allowDrill === true,
    "DRILL_MODE_FORBIDDEN",
    "O modo drill existe somente no comando restore; backup e watchdog sempre alertam producao.",
  );
  return raw;
}

/**
 * Canal opcional e SEPARADO para ensaios. Sem ele o ensaio simplesmente nao
 * alerta ninguem (a falha continua no exit code, no relatorio e no log). Com
 * ele, o alerta marcado como ENSAIO vai para outro endpoint — nunca para o
 * canal de incidente, o que e verificado aqui.
 */
function readDrillAlert(environment, incidentUrl) {
  const url = optional(environment, "BACKUP_DRILL_ALERT_WEBHOOK_URL");
  const token = optional(environment, "BACKUP_DRILL_ALERT_WEBHOOK_TOKEN");
  if (!url && !token) return null;
  assertBackup(
    Boolean(url) && Boolean(token),
    "DRILL_ALERT_INCOMPLETE",
    "BACKUP_DRILL_ALERT_WEBHOOK_URL e BACKUP_DRILL_ALERT_WEBHOOK_TOKEN andam juntos.",
  );
  const parsed = httpsUrl(url, "BACKUP_DRILL_ALERT_WEBHOOK_URL");
  assertBackup(
    parsed !== incidentUrl,
    "DRILL_ALERT_URL_MUST_DIFFER",
    "O canal de ensaio nao pode ser o mesmo endpoint do canal de incidente.",
  );
  return alertTarget(parsed, token);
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

function httpsUrl(value, key = "BACKUP_ALERT_WEBHOOK_URL") {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new BackupError(
      "ALERT_URL_INVALID",
      `${key} precisa ser uma URL HTTPS valida.`,
    );
  }
  assertBackup(
    parsed.protocol === "https:" && !parsed.username && !parsed.password,
    "ALERT_URL_INVALID",
    `${key} precisa ser HTTPS e nao conter credenciais.`,
  );
  return parsed.toString();
}
