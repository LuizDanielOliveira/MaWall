const ACTIVATION_BY_ENVIRONMENT = Object.freeze({
  production: "production:enabled:v1",
  staging: "staging:enabled:v1",
});

const SAFE_PREFIX = /^mawall-(production|staging)\/daily\/$/u;
// O prefixo `/api` e OPCIONAL porque a API real o aplica globalmente: em
// producao a vitrine responde em `/api/public/v1/s/<slug>/status`. Sem tolerar
// o prefixo, NENHUMA url valida de producao passava e o Worker morria em
// `MENU_STATUS_URL_INVALID` — silenciosamente, porque o cron roda dentro de
// waitUntil. Mesmo defeito que o runner de smoke teve em 14/08/2026 ao sondar
// `/health/version` sem o prefixo. O resto do caminho segue estrito: slug em
// minusculas com hifen, terminando em /status, sem query e sem porta.
const PUBLIC_STATUS_PATH =
  /^(?:\/api)?\/public\/v1\/s\/[a-z0-9]+(?:-[a-z0-9]+)*\/status$/u;

export class WatchdogConfigError extends Error {
  constructor(code) {
    super(code);
    this.name = "WatchdogConfigError";
    this.code = code;
  }
}

/**
 * Missing activation is deliberately not an error. It is the deployment-safe
 * default: a freshly provisioned Worker performs no fetch, KV write or R2 read.
 */
export function readWatchdogConfig(environment) {
  const activation = optionalString(environment.WATCHDOG_ACTIVATION);
  if (!activation) return Object.freeze({ enabled: false });

  const deploymentEnvironment = requiredString(
    environment.WATCHDOG_ENVIRONMENT,
    "WATCHDOG_ENVIRONMENT_REQUIRED",
  );
  if (!Object.hasOwn(ACTIVATION_BY_ENVIRONMENT, deploymentEnvironment)) {
    throw new WatchdogConfigError("WATCHDOG_ENVIRONMENT_INVALID");
  }
  if (activation !== ACTIVATION_BY_ENVIRONMENT[deploymentEnvironment]) {
    throw new WatchdogConfigError("WATCHDOG_ACTIVATION_INVALID");
  }

  const apiOrigin = httpsOrigin(
    environment.API_BASE_URL,
    "API_BASE_URL_INVALID",
  );
  const adminOrigin = httpsOrigin(
    environment.ADMIN_BASE_URL,
    "ADMIN_BASE_URL_INVALID",
  );
  const menuOrigin = httpsOrigin(
    environment.MENU_BASE_URL,
    "MENU_BASE_URL_INVALID",
  );
  const menuStatusUrl = httpsUrl(
    environment.MENU_STATUS_URL,
    "MENU_STATUS_URL_INVALID",
  );
  // O site institucional (Vercel) e opcional por desenho: uma instalacao sem
  // SITE_ORIGIN nao ganha uma sonda verde de graca — a sonda "site" declara
  // explicitamente "nao configurada" em vez de rodar. Quando presente, a
  // origem falha fechada como as demais (https, sem path/query/porta).
  const siteOrigin = optionalString(environment.SITE_ORIGIN)
    ? httpsOrigin(environment.SITE_ORIGIN, "SITE_ORIGIN_INVALID")
    : null;
  if (
    menuStatusUrl.origin !== apiOrigin ||
    !PUBLIC_STATUS_PATH.test(menuStatusUrl.pathname)
  ) {
    throw new WatchdogConfigError("MENU_STATUS_URL_INVALID");
  }

  const backupPrefix = requiredString(
    environment.BACKUP_PREFIX,
    "BACKUP_PREFIX_REQUIRED",
  );
  const prefixMatch = SAFE_PREFIX.exec(backupPrefix);
  if (!prefixMatch || prefixMatch[1] !== deploymentEnvironment) {
    throw new WatchdogConfigError("BACKUP_PREFIX_INVALID");
  }

  const apiObservabilityToken = secret(
    environment.API_OBSERVABILITY_TOKEN,
    "API_OBSERVABILITY_TOKEN_REQUIRED",
  );
  const ingestToken = secret(
    environment.WATCHDOG_INGEST_TOKEN,
    "WATCHDOG_INGEST_TOKEN_REQUIRED",
  );
  const alertChannel = readAlertChannel(environment);
  assertKv(environment.WATCHDOG_STATE);
  assertR2(environment.BACKUPS);

  return Object.freeze({
    enabled: true,
    environment: deploymentEnvironment,
    apiOrigin,
    adminOrigin,
    menuOrigin,
    siteOrigin,
    // The slug stays only in this secret binding. State and notifications use
    // the fixed identifier `menu-status` and never serialize this URL.
    menuStatusUrl: menuStatusUrl.toString(),
    apiObservabilityToken,
    ingestToken,
    alertChannel,
    backupPrefix,
    backupMaxAgeMs: 30 * 60 * 60 * 1_000,
    requestTimeoutMs: 4_000,
    state: environment.WATCHDOG_STATE,
    backups: environment.BACKUPS,
  });
}

function readAlertChannel(environment) {
  const discord = optionalString(environment.DISCORD_WEBHOOK_URL);
  const telegramToken = optionalString(environment.TELEGRAM_BOT_TOKEN);
  const telegramChatId = optionalString(environment.TELEGRAM_CHAT_ID);
  const telegram = Boolean(telegramToken || telegramChatId);
  if (Boolean(discord) === telegram) {
    throw new WatchdogConfigError("ALERT_CHANNEL_EXACTLY_ONE_REQUIRED");
  }
  if (discord) {
    const url = httpsUrl(discord, "DISCORD_WEBHOOK_URL_INVALID");
    if (
      !new Set(["discord.com", "discordapp.com"]).has(url.hostname) ||
      !/^\/api\/webhooks\/\d+\/[A-Za-z0-9._-]+$/u.test(url.pathname) ||
      url.search ||
      url.hash
    ) {
      throw new WatchdogConfigError("DISCORD_WEBHOOK_URL_INVALID");
    }
    return Object.freeze({ kind: "discord", url: url.toString() });
  }
  if (
    !/^\d{6,20}:[A-Za-z0-9_-]{30,80}$/u.test(telegramToken ?? "") ||
    !/^-?\d{1,20}$/u.test(telegramChatId ?? "")
  ) {
    throw new WatchdogConfigError("TELEGRAM_CONFIG_INVALID");
  }
  return Object.freeze({
    kind: "telegram",
    token: telegramToken,
    chatId: telegramChatId,
  });
}

function httpsOrigin(value, code) {
  const url = httpsUrl(value, code);
  if (url.pathname !== "/" || url.search || url.hash) {
    throw new WatchdogConfigError(code);
  }
  return url.origin;
}

function httpsUrl(value, code) {
  const raw = requiredString(value, code);
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new WatchdogConfigError(code);
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !url.hostname
  ) {
    throw new WatchdogConfigError(code);
  }
  return url;
}

function secret(value, code) {
  const candidate = requiredString(value, code);
  if (
    candidate.length < 32 ||
    candidate.length > 512 ||
    /[\u0000-\u001f\u007f]/u.test(candidate)
  ) {
    throw new WatchdogConfigError(code);
  }
  return candidate;
}

function requiredString(value, code) {
  const candidate = optionalString(value);
  if (!candidate) throw new WatchdogConfigError(code);
  return candidate;
}

function optionalString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function assertKv(binding) {
  if (
    !binding ||
    typeof binding.get !== "function" ||
    typeof binding.put !== "function"
  ) {
    throw new WatchdogConfigError("WATCHDOG_STATE_BINDING_REQUIRED");
  }
}

function assertR2(binding) {
  if (
    !binding ||
    typeof binding.list !== "function" ||
    typeof binding.get !== "function" ||
    typeof binding.head !== "function"
  ) {
    throw new WatchdogConfigError("BACKUPS_BINDING_REQUIRED");
  }
}
