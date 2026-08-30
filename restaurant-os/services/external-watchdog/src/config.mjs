import { createReadOnlyR2Client } from "./readonly-r2-s3.mjs";

const ACTIVATION_BY_ENVIRONMENT = Object.freeze({
  production: "production:enabled:v1",
  staging: "staging:enabled:v1",
});

// As unicas fontes externas que o ingest aceita — e portanto as unicas que um
// dead-man pode cobrar. Cobrar so faz sentido para fonte que existe: ver
// `deadman.mjs`.
export const DEADMAN_SOURCES = Object.freeze([
  "synthetic-monitor",
  "alertmanager",
]);

const SAFE_PREFIX = /^mawall-(production|staging)\/daily\/$/u;
// Um unico segmento em minusculas, comecando com barra e sem barra final:
// `/api` passa, `/api/` ou `/api/../admin` nao.
const SAFE_PATH_PREFIX = /^\/[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const SHA_40 = /^[a-f0-9]{40}$/u;
const WORKER_VERSION_ID = /^[a-f0-9-]{16,64}$/u;
const OFFSET_INSTANT = /(?:Z|[+-]\d{2}:\d{2})$/u;
const REQUEST_TIMEOUT_MS = 4_000;
const MAX_SESSION_TOKEN_BYTES = 16 * 1024;
const R2_S3_ENDPOINT =
  /^https:\/\/[a-f0-9]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com\/?$/u;
// O prefixo `/api` e OPCIONAL porque a API real o aplica globalmente: em
// producao a vitrine responde em `/api/public/v1/s/<slug>/status`. Sem tolerar
// o prefixo, NENHUMA url valida de producao passava e o Worker morria em
// `MENU_STATUS_URL_INVALID` — silenciosamente, porque o cron roda dentro de
// waitUntil. Mesmo defeito que o runner de smoke teve em 14/08/2026 ao sondar
// `/health/version` sem o prefixo. O resto do caminho segue estrito: slug em
// minusculas com hifen, terminando em /status, sem query e sem porta.
const PUBLIC_STATUS_PATH =
  /^(?:\/api)?\/public\/v1\/s\/[a-z0-9]+(?:-[a-z0-9]+)*\/status$/u;

/**
 * As superficies cuja identidade de release e cobrada POR SERVICO, nomeadas
 * exatamente como elas se apresentam em `service` (ver `contracts.mjs`). Chave
 * fora desta lista invalida o roster inteiro: um roster parcialmente entendido
 * absolveria em silencio a superficie que o Worker nao soube ler.
 */
export const RELEASE_ROSTER_SERVICES = Object.freeze([
  "restaurant-os-api",
  "restaurant-os-web",
  "restaurant-os-menu",
]);
const MAX_RELEASE_ROSTER_BYTES = 512;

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
export function readWatchdogConfig(
  environment,
  { createBackups = createReadOnlyR2Client } = {},
) {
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

  // O tag da versao e definido por `wrangler deploy --tag <git-sha>`. Ao
  // contrario de uma var hardcoded no arquivo, ele nao fica obsoleto no commit
  // que publica o proprio Worker e permanece ligado ao version ID imutavel.
  const workerVersion = readWorkerVersion(environment.CF_VERSION_METADATA);

  const apiOrigin = httpsOrigin(
    environment.API_BASE_URL,
    "API_BASE_URL_INVALID",
  );
  // A API real aplica um prefixo global (`app.setGlobalPrefix('api')`), entao em
  // producao a saude mora em `/api/health/*`. Sem o prefixo, as QUATRO sondas de
  // API batiam em 404 e reportavam "sistema fora do ar" com o sistema de pe —
  // mesmo defeito que `MENU_STATUS_URL` teve. Prefixo vazio continua valido para
  // instalacoes que servem na raiz.
  const apiPathPrefix = readApiPathPrefix(environment);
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
  const r2Endpoint = r2S3Endpoint(environment.R2_S3_ENDPOINT);
  const r2Bucket = r2BucketName(environment.R2_S3_BUCKET);
  const r2AccessKeyId = secret(
    environment.R2_S3_ACCESS_KEY_ID,
    "R2_S3_ACCESS_KEY_ID_REQUIRED",
  );
  const r2SecretAccessKey = secret(
    environment.R2_S3_SECRET_ACCESS_KEY,
    "R2_S3_SECRET_ACCESS_KEY_REQUIRED",
  );
  const r2SessionToken = optionalString(environment.R2_S3_SESSION_TOKEN);
  if (r2SessionToken) {
    sessionSecret(r2SessionToken);
  }
  let backups;
  try {
    backups = createBackups({
      endpoint: r2Endpoint,
      bucket: r2Bucket,
      accessKeyId: r2AccessKeyId,
      secretAccessKey: r2SecretAccessKey,
      sessionToken: r2SessionToken,
      allowedPrefix: backupPrefix,
      timeoutMs: REQUEST_TIMEOUT_MS,
    });
  } catch {
    throw new WatchdogConfigError("R2_S3_READ_CLIENT_INVALID");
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
  const deadmanSources = readDeadmanSources(environment);
  assertKv(environment.WATCHDOG_STATE);
  assertReadOnlyR2(backups);
  assertHeartbeatAuthority(environment.SYNTHETIC_HEARTBEAT_AUTHORITY);

  return Object.freeze({
    enabled: true,
    environment: deploymentEnvironment,
    expectedReleaseSha: workerVersion.tag,
    // Amarrado ao tag DESTE deploy dentro de `readReleaseRoster`: roster de um
    // release anterior vira `null`, e `null` e a comparacao estrita de antes.
    releaseRoster: readReleaseRoster(
      environment.WATCHDOG_RELEASE_ROSTER,
      workerVersion.tag,
    ),
    workerVersion,
    apiOrigin,
    apiPathPrefix,
    adminOrigin,
    menuOrigin,
    siteOrigin,
    // The slug stays only in this secret binding. State and notifications use
    // the fixed identifier `menu-status` and never serialize this URL.
    menuStatusUrl: menuStatusUrl.toString(),
    apiObservabilityToken,
    ingestToken,
    alertChannel,
    deadmanSources,
    backupPrefix,
    backupMaxAgeMs: 30 * 60 * 60 * 1_000,
    requestTimeoutMs: REQUEST_TIMEOUT_MS,
    state: environment.WATCHDOG_STATE,
    backups,
    heartbeatAuthority: environment.SYNTHETIC_HEARTBEAT_AUTHORITY,
  });
}

function readApiPathPrefix(environment) {
  const raw = optionalString(environment.API_PATH_PREFIX);
  if (!raw || raw === "/") return "";
  if (!SAFE_PATH_PREFIX.test(raw)) {
    throw new WatchdogConfigError("API_PATH_PREFIX_INVALID");
  }
  return raw;
}

/**
 * Fontes que o dono DECLARA como obrigatorias desde o primeiro dia. Vazio por
 * padrao: o dead-man de uma fonte nao declarada so passa a valer depois que
 * essa fonte bate ponto pela primeira vez. Declarar aqui e o jeito de dizer
 * "ja instalei, quero ser avisado se calar".
 */
function readDeadmanSources(environment) {
  const raw = optionalString(environment.WATCHDOG_DEADMAN_SOURCES);
  if (!raw) return Object.freeze([]);
  const declared = raw
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  if (
    declared.length === 0 ||
    new Set(declared).size !== declared.length ||
    declared.some((source) => !DEADMAN_SOURCES.includes(source))
  ) {
    throw new WatchdogConfigError("WATCHDOG_DEADMAN_SOURCES_INVALID");
  }
  return Object.freeze(declared);
}

export function readAlertChannel(environment) {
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

function r2S3Endpoint(value) {
  const raw = requiredString(value, "R2_S3_ENDPOINT_INVALID");
  if (!R2_S3_ENDPOINT.test(raw)) {
    throw new WatchdogConfigError("R2_S3_ENDPOINT_INVALID");
  }
  const url = httpsUrl(raw, "R2_S3_ENDPOINT_INVALID");
  if (
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    !/^[a-f0-9]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com$/u.test(
      url.hostname,
    )
  ) {
    throw new WatchdogConfigError("R2_S3_ENDPOINT_INVALID");
  }
  return url.origin;
}

function r2BucketName(value) {
  const bucket = requiredString(value, "R2_S3_BUCKET_REQUIRED");
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u.test(bucket)) {
    throw new WatchdogConfigError("R2_S3_BUCKET_INVALID");
  }
  return bucket;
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

function sessionSecret(value) {
  const candidate = requiredString(value, "R2_S3_SESSION_TOKEN_INVALID");
  if (
    candidate.length < 32 ||
    new TextEncoder().encode(candidate).byteLength > MAX_SESSION_TOKEN_BYTES ||
    /[\u0000-\u0020\u007f]/u.test(candidate)
  ) {
    throw new WatchdogConfigError("R2_S3_SESSION_TOKEN_INVALID");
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

function assertReadOnlyR2(binding) {
  if (
    !binding ||
    typeof binding.list !== "function" ||
    typeof binding.get !== "function" ||
    typeof binding.head !== "function" ||
    typeof binding.put === "function" ||
    typeof binding.delete === "function"
  ) {
    throw new WatchdogConfigError("R2_S3_READ_CLIENT_INVALID");
  }
}

function assertHeartbeatAuthority(binding) {
  if (!binding || typeof binding.getByName !== "function") {
    throw new WatchdogConfigError(
      "SYNTHETIC_HEARTBEAT_AUTHORITY_BINDING_REQUIRED",
    );
  }
}

/**
 * O RELEASE VISTO POR SERVICO — a var que o pipeline escreve no deploy.
 *
 * POR QUE ELA EXISTE. A Railway publica por servico: cada
 * `deploy/railway/<servico>/railway.json` tem `watchPatterns`, e um commit que
 * nao toca os padroes de um servico nao o reconstroi. Logo a frota fica
 * legitimamente em varias versoes ao mesmo tempo. Medido em 29/08/2026, com o
 * vigia ja re-etiquetado a mao para o HEAD do `main`: admin em `2bdd402c`,
 * vitrine em `61156dc8`, API em `f00201a1` — e `git diff 61156dc8..f00201a1 --
 * apps/menu/ packages/` VAZIO, isto e, a vitrine servia os bytes certos. O
 * vigia cobrava um numero so e emitia dois SEV2 por release que nao a tocasse.
 *
 * O CI TEM GIT; O WORKER NAO TEM E NUNCA VAI TER. "Qual commit este servico
 * deveria estar servindo" e uma pergunta sobre o REPOSITORIO — a mesma que
 * `scripts/check-published-sha.mjs` responde com `ultimoCommitDasEntradas`. Um
 * Worker que fosse descobrir isso sozinho viraria cliente da API do GitHub,
 * com token, cota e uma segunda zona de falha compartilhada com o que ele
 * observa. Entao a resposta vem PRONTA, pelo unico canal que ja existia: o
 * deploy do proprio vigia.
 *
 * FORMATO sem dois-pontos, de proposito: `wrangler deploy --var CHAVE:VALOR`
 * corta no primeiro `:`, e JSON aqui viraria valor truncado.
 *
 *   release=<sha40>,restaurant-os-api=<sha40>,restaurant-os-web=<sha40>,...
 *
 * `release` E OBRIGATORIO E TEM DE BATER COM O `--tag` DESTE DEPLOY. Sem essa
 * amarra o roster seria perigoso: `keep_vars: true` mantem vars vivas entre
 * deploys, entao um roster de ontem sobreviveria a um release novo e
 * absolveria exatamente o servico que ficou para tras. Com a amarra, um roster
 * velho simplesmente nao vale e a comparacao estrita contra a tag volta.
 *
 * QUALQUER DEFEITO DEVOLVE `null`, e null significa "compare tudo contra a
 * tag" — o comportamento anterior, que e o MAIS ESTRITO dos dois. Um roster
 * ilegivel nunca derruba o Worker (um vigia morto e pior que um vigia
 * barulhento) e nunca absolve ninguem.
 */
export function readReleaseRoster(raw, expectedTag) {
  const text = optionalString(raw);
  if (!text || text.length > MAX_RELEASE_ROSTER_BYTES) return null;
  if (!SHA_40.test(expectedTag ?? "")) return null;

  const services = {};
  let release = null;
  for (const part of text.split(",")) {
    const separator = part.indexOf("=");
    if (separator <= 0) return null;
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (!SHA_40.test(value)) return null;
    if (key === "release") {
      if (release !== null) return null;
      release = value;
      continue;
    }
    if (!RELEASE_ROSTER_SERVICES.includes(key)) return null;
    if (Object.hasOwn(services, key)) return null;
    services[key] = value;
  }

  if (release !== expectedTag) return null;
  if (Object.keys(services).length === 0) return null;
  return Object.freeze({ release, services: Object.freeze(services) });
}

function readWorkerVersion(binding) {
  if (
    !binding ||
    typeof binding !== "object" ||
    Array.isArray(binding) ||
    !WORKER_VERSION_ID.test(binding.id ?? "") ||
    typeof binding.timestamp !== "string" ||
    !OFFSET_INSTANT.test(binding.timestamp) ||
    !Number.isFinite(Date.parse(binding.timestamp))
  ) {
    throw new WatchdogConfigError("CF_VERSION_METADATA_BINDING_REQUIRED");
  }
  if (!SHA_40.test(binding.tag ?? "")) {
    throw new WatchdogConfigError("EXPECTED_RELEASE_SHA_INVALID");
  }
  return Object.freeze({
    id: binding.id,
    tag: binding.tag,
    timestamp: binding.timestamp,
  });
}
