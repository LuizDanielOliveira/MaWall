/**
 * Wrappers finos de `pnpm backup:run`, `pnpm backup:check` e
 * `pnpm backup:verify` (§25.2) sobre o CLI services/db-backup/src/cli.mjs.
 *
 * Eles NAO reimplementam backup, verificacao nem restore: validam argumentos,
 * conferem que o ambiente da sessao tem as variaveis que o CLI vai exigir
 * (apenas NOMES — valor nunca aparece em mensagem) e delegam. Sem
 * credenciais/ambiente, o erro aponta o runbook docs/runbooks/backup-r2.md em
 * vez de deixar o CLI morrer com um codigo generico no meio da operacao.
 *
 * As DUAS conferencias existem de proposito, e a diferenca e de PRECO:
 *
 *   `backup:check` -> `cli.mjs verify`. Barato: manifest + HeadObject, sem
 *   banco. Com `--deep`, decifra e confere o sha do dump claro, ainda sem
 *   banco. E a conferencia de rotina, a que da para fazer todo dia.
 *
 *   `backup:verify` -> `cli.mjs restore`. Caro: exige PostgreSQL descartavel,
 *   restaura de verdade e reconcilia migration, sentinelas e fingerprint
 *   financeira. E a prova do GO/NO-GO e do ensaio mensal, nao a de rotina.
 */

export const BACKUP_RUNBOOK = "docs/runbooks/backup-r2.md";
export const BACKUP_CLI = "services/db-backup/src/cli.mjs";

const ENVIRONMENTS = new Set(["production", "staging"]);
const RETENTION_CLASSES = new Set(["daily", "weekly", "monthly"]);
const MANIFEST_KEY =
  /^mawall-(production|staging)\/(daily|weekly|monthly)\/\d{4}\/\d{2}\/[A-Za-z0-9][A-Za-z0-9._-]*\.manifest\.json$/u;

/** Variaveis que readBackupConfig exige (services/db-backup/src/config.mjs). */
const BACKUP_REQUIRED_ENV = Object.freeze([
  "DATABASE_URL",
  "BACKUP_ENVIRONMENT",
  "BACKUP_AGE_RECIPIENT",
  "R2_ENDPOINT",
  "R2_BUCKET",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "BACKUP_ALERT_WEBHOOK_URL",
  "BACKUP_ALERT_WEBHOOK_TOKEN",
]);

/**
 * Variaveis que readVerifyConfig exige. Note o que NAO esta aqui: nenhuma URL
 * de banco (o comando nao abre conexao) e nenhum webhook de alerta (ele nunca
 * alerta — quem alerta e o watchdog).
 */
const CHECK_REQUIRED_ENV = Object.freeze([
  "BACKUP_ENVIRONMENT",
  "R2_ENDPOINT",
  "R2_BUCKET",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
]);

/** Variaveis que readRestoreConfig exige para o drill de verificacao. */
const VERIFY_REQUIRED_ENV = Object.freeze([
  "BACKUP_ENVIRONMENT",
  "BACKUP_AGE_IDENTITY_FILE",
  "RESTORE_DATABASE_URL",
  "RESTORE_CONFIRM_DATABASE",
  "R2_ENDPOINT",
  "R2_BUCKET",
  "R2_ACCESS_KEY_ID",
  "R2_SECRET_ACCESS_KEY",
  "BACKUP_ALERT_WEBHOOK_URL",
  "BACKUP_ALERT_WEBHOOK_TOKEN",
]);

export class BackupWrapperError extends Error {
  constructor(messageValue) {
    super(messageValue);
    this.name = "BackupWrapperError";
  }
}

/**
 * `pnpm backup:run [--env production|staging]` -> `cli.mjs backup`.
 * `--env` nunca sobrepoe um BACKUP_ENVIRONMENT divergente: divergencia e erro.
 */
export function planBackupRun(argv, env) {
  const flags = parseFlags(argv, ["--env"], "backup:run");
  const envOverride = resolveEnvironmentOverride(flags.get("--env"), env);

  const missing = missingEnvironment(BACKUP_REQUIRED_ENV, env, envOverride);
  if (!present(env.APP_GIT_SHA) && !present(env.RAILWAY_GIT_COMMIT_SHA)) {
    missing.push("APP_GIT_SHA (ou RAILWAY_GIT_COMMIT_SHA)");
  }
  if (missing.length > 0) {
    throw missingEnvironmentError(missing);
  }
  return { cliArgs: ["backup"], envOverride };
}

/**
 * `pnpm backup:verify --manifest <id> [--report <path>] [--env ...]`
 * -> `cli.mjs restore --manifest <key> [--report <path>]`.
 * "Verificar" um backup E restaura-lo num banco descartavel e reconciliar —
 * exatamente o comando `restore` do CLI, que so grava VERIFIED apos conferir
 * migrations, sentinelas e fingerprint financeira.
 */
export function planBackupVerify(argv, env) {
  const flags = parseFlags(
    argv,
    ["--manifest", "--report", "--env"],
    "backup:verify",
  );
  const manifestKey = flags.get("--manifest");
  if (!manifestKey) {
    throw new BackupWrapperError(
      "--manifest e obrigatorio: informe a chave completa do manifest no R2, por exemplo " +
        "mawall-production/daily/2026/08/<id>.manifest.json. Ver " +
        BACKUP_RUNBOOK +
        ".",
    );
  }
  const keyMatch = MANIFEST_KEY.exec(manifestKey);
  if (!keyMatch) {
    throw new BackupWrapperError(
      `--manifest tem formato invalido: ${JSON.stringify(manifestKey)}. Esperado ` +
        "mawall-<production|staging>/<daily|weekly|monthly>/AAAA/MM/<id>.manifest.json.",
    );
  }
  const envOverride = resolveEnvironmentOverride(flags.get("--env"), env);
  const effectiveEnvironment =
    envOverride.BACKUP_ENVIRONMENT ?? env.BACKUP_ENVIRONMENT;
  if (effectiveEnvironment && keyMatch[1] !== effectiveEnvironment) {
    throw new BackupWrapperError(
      `--manifest aponta para mawall-${keyMatch[1]} mas o ambiente da sessao e ${effectiveEnvironment}; ` +
        "verificar backup de um ambiente com credenciais de outro e recusado.",
    );
  }
  if (present(env.DATABASE_URL)) {
    throw new BackupWrapperError(
      "Remova DATABASE_URL da sessao de verificacao: o restore recusa a URL da origem " +
        "para impedir confusao entre banco vivo e banco descartavel (contrato do CLI; ver " +
        BACKUP_RUNBOOK +
        ").",
    );
  }
  const missing = missingEnvironment(VERIFY_REQUIRED_ENV, env, envOverride);
  if (missing.length > 0) {
    throw missingEnvironmentError(missing);
  }
  const reportPath = flags.get("--report");
  return {
    cliArgs: [
      "restore",
      "--manifest",
      manifestKey,
      ...(reportPath ? ["--report", reportPath] : []),
    ],
    envOverride,
  };
}

/**
 * `pnpm backup:check (--manifest <chave> | --latest <classe>) [--deep]
 *  [--max-age-hours <n>] [--report <path>] [--env ...]` -> `cli.mjs verify`.
 *
 * A conferencia BARATA: nenhum banco, nenhuma variavel de restore. Sem
 * `--deep` ela nem baixa o dump — le o manifest e faz HeadObject do
 * ciphertext. E por isso que a lista de variaveis exigidas aqui e curta: quem
 * pede muito para conferir acaba nao conferindo.
 */
export function planBackupCheck(argv, env) {
  const flags = parseFlags(
    argv,
    ["--manifest", "--latest", "--max-age-hours", "--report", "--env"],
    "backup:check",
    ["--deep"],
  );
  const manifestKey = flags.get("--manifest");
  const latest = flags.get("--latest");
  if (Boolean(manifestKey) === Boolean(latest)) {
    throw new BackupWrapperError(
      "informe exatamente um de --manifest <chave completa do R2> ou --latest <daily|weekly|monthly>. Ver " +
        BACKUP_RUNBOOK +
        ".",
    );
  }
  if (latest && !RETENTION_CLASSES.has(latest)) {
    throw new BackupWrapperError(
      `--latest aceita daily, weekly ou monthly; recebido ${JSON.stringify(latest)}.`,
    );
  }

  const envOverride = resolveEnvironmentOverride(flags.get("--env"), env);
  const effectiveEnvironment =
    envOverride.BACKUP_ENVIRONMENT ?? env.BACKUP_ENVIRONMENT;
  if (manifestKey) {
    const keyMatch = MANIFEST_KEY.exec(manifestKey);
    if (!keyMatch) {
      throw new BackupWrapperError(
        `--manifest tem formato invalido: ${JSON.stringify(manifestKey)}. Esperado ` +
          "mawall-<production|staging>/<daily|weekly|monthly>/AAAA/MM/<id>.manifest.json.",
      );
    }
    if (effectiveEnvironment && keyMatch[1] !== effectiveEnvironment) {
      throw new BackupWrapperError(
        `--manifest aponta para mawall-${keyMatch[1]} mas o ambiente da sessao e ${effectiveEnvironment}; ` +
          "conferir backup de um ambiente com credenciais de outro e recusado.",
      );
    }
  }

  const deep = flags.get("--deep") === true;
  const missing = missingEnvironment(
    // A identidade age so entra na lista quando o operador pede --deep: a
    // conferencia rasa nao decifra nada e roda so com token de leitura.
    deep ? [...CHECK_REQUIRED_ENV, "BACKUP_AGE_IDENTITY_FILE"] : CHECK_REQUIRED_ENV,
    env,
    envOverride,
  );
  if (missing.length > 0) {
    throw missingEnvironmentError(missing);
  }

  const maxAgeHours = flags.get("--max-age-hours");
  const reportPath = flags.get("--report");
  return {
    cliArgs: [
      "verify",
      ...(manifestKey
        ? ["--manifest", manifestKey]
        : ["--latest", String(latest)]),
      ...(deep ? ["--deep"] : []),
      ...(maxAgeHours ? ["--max-age-hours", maxAgeHours] : []),
      ...(reportPath ? ["--report", reportPath] : []),
    ],
    envOverride,
  };
}

function parseFlags(argv, known, commandLabel, booleans = []) {
  const flags = new Map();
  for (let index = 0; index < argv.length; index += 1) {
    const raw = String(argv[index]);
    const separator = raw.indexOf("=");
    const flag = separator === -1 ? raw : raw.slice(0, separator);
    if (!known.includes(flag) && !booleans.includes(flag)) {
      throw new BackupWrapperError(
        `argumento desconhecido ${JSON.stringify(raw)} em ${commandLabel}; aceitos: ${[...known, ...booleans].join(", ")}.`,
      );
    }
    if (booleans.includes(flag)) {
      if (separator !== -1) {
        throw new BackupWrapperError(`${flag} nao aceita valor.`);
      }
      if (flags.has(flag)) {
        throw new BackupWrapperError(`${flag} informado mais de uma vez.`);
      }
      flags.set(flag, true);
      continue;
    }
    let value;
    if (separator !== -1) {
      value = raw.slice(separator + 1);
    } else {
      index += 1;
      value = argv[index];
    }
    if (value === undefined || value === "" || String(value).startsWith("--")) {
      throw new BackupWrapperError(`faltou o valor de ${flag}.`);
    }
    if (flags.has(flag)) {
      throw new BackupWrapperError(`${flag} informado mais de uma vez.`);
    }
    flags.set(flag, String(value));
  }
  return flags;
}

function resolveEnvironmentOverride(flagValue, env) {
  if (flagValue === undefined) return {};
  if (!ENVIRONMENTS.has(flagValue)) {
    throw new BackupWrapperError(
      `--env deve ser production ou staging; recebido ${JSON.stringify(flagValue)}.`,
    );
  }
  if (present(env.BACKUP_ENVIRONMENT) && env.BACKUP_ENVIRONMENT !== flagValue) {
    throw new BackupWrapperError(
      `--env ${flagValue} diverge de BACKUP_ENVIRONMENT=${env.BACKUP_ENVIRONMENT} na sessao; ` +
        "corrija um dos dois em vez de deixar o wrapper escolher.",
    );
  }
  return present(env.BACKUP_ENVIRONMENT)
    ? {}
    : { BACKUP_ENVIRONMENT: flagValue };
}

function missingEnvironment(required, env, envOverride) {
  return required.filter(
    (name) => !present(env[name]) && !present(envOverride[name]),
  );
}

function missingEnvironmentError(missing) {
  return new BackupWrapperError(
    `variaveis de ambiente ausentes: ${missing.join(", ")}. ` +
      `Configure a sessao conforme ${BACKUP_RUNBOOK} (secoes "Variaveis e destino exato" e ` +
      '"Restore drill"); valores nunca entram em log ou evidencia.',
  );
}

function present(value) {
  return typeof value === "string" && value.trim() !== "";
}
