import {
  mkdir,
  readFile,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { dirname, resolve } from "node:path";

export const PRODUCTION_OBSERVABILITY_TEMPLATE =
  "deploy/observability/prometheus/prometheus.production.v1.yml.tmpl";

export const PRODUCTION_OBSERVABILITY_ENV = Object.freeze({
  API_HOST: "MAWALL_OBSERVABILITY_API_HOST",
  WATCHDOG_HOST: "MAWALL_OBSERVABILITY_WATCHDOG_HOST",
  REMOTE_WRITE_URL: "MAWALL_OBSERVABILITY_REMOTE_WRITE_URL",
  METRICS_TOKEN_FILE: "MAWALL_OBSERVABILITY_METRICS_TOKEN_FILE",
  WATCHDOG_TOKEN_FILE: "MAWALL_OBSERVABILITY_WATCHDOG_TOKEN_FILE",
  REMOTE_WRITE_USERNAME_FILE: "MAWALL_OBSERVABILITY_REMOTE_WRITE_USERNAME_FILE",
  REMOTE_WRITE_PASSWORD_FILE: "MAWALL_OBSERVABILITY_REMOTE_WRITE_PASSWORD_FILE",
});

const PLACEHOLDER_COUNTS = Object.freeze({
  API_HOST: 2,
  WATCHDOG_HOST: 1,
  REMOTE_WRITE_URL: 1,
  METRICS_TOKEN_FILE: 1,
  WATCHDOG_TOKEN_FILE: 1,
  REMOTE_WRITE_USERNAME_FILE: 1,
  REMOTE_WRITE_PASSWORD_FILE: 1,
});

/**
 * Series que os paineis e regras de producao consomem e que, portanto, o
 * allowlist de remote_write PRECISA continuar deixando passar. Estreitar o
 * regex do template a ponto de derrubar uma delas apaga um painel/alerta em
 * producao sem nenhum erro visivel — por isso o contrato compila o regex e
 * testa cada nome, em vez de confiar na presenca literal de "restaurant_os_.*".
 */
export const REMOTE_WRITE_REQUIRED_SERIES = Object.freeze([
  "up",
  "probe_success",
  "restaurant_os_http_requests_total",
  "restaurant_os_inbox_deliveries_total",
  // A anotacao `release` das 44 regras le esta serie. Derruba-la do allowlist
  // nao apaga nenhum painel: apaga o SHA de DENTRO de todo alerta de producao,
  // que e o unico lugar onde ele e lido as 3 da manha.
  "restaurant_os_build_info",
  // As tres gauges do pool da API. `/health/ready` usa o MESMO pool que
  // atende trafego, entao a saturacao e o unico sinal que chega ANTES da
  // prontidao cair; MaWallPostgresPoolUsageHigh e MaWallPostgresPoolWaiting
  // leem as duas ultimas, e o painel de conexoes por estado le a primeira.
  // Sem elas no remote_write o incidente so aparece como restart em cascata.
  "restaurant_os_postgres_pool_connections",
  "restaurant_os_postgres_pool_waiting_requests",
  "restaurant_os_postgres_pool_usage_ratio",
  "mawall_external_check_healthy",
  "mawall_external_check_age_seconds",
  "mawall_backup_age_seconds",
  "mawall_synthetic_last_success_age_seconds",
]);

const SECRET_FILE_KEYS = Object.freeze([
  "METRICS_TOKEN_FILE",
  "WATCHDOG_TOKEN_FILE",
  "REMOTE_WRITE_USERNAME_FILE",
  "REMOTE_WRITE_PASSWORD_FILE",
]);

export class ProductionObservabilityContractError extends Error {
  constructor(code) {
    super(code);
    this.name = "ProductionObservabilityContractError";
    this.code = code;
  }
}

export function activeYaml(source) {
  return source
    .split(/\r?\n/)
    .filter((line) => !/^\s*#/.test(line))
    .join("\n");
}

export function validateProductionObservabilityTemplate(source) {
  assertNonEmpty(source, "TEMPLATE_EMPTY");
  const active = activeYaml(source);

  for (const [name, expectedCount] of Object.entries(PLACEHOLDER_COUNTS)) {
    const token = placeholder(name);
    const activeCount = countLiteral(active, token);
    if (activeCount !== expectedCount) {
      fail(`PLACEHOLDER_ACTIVE_COUNT_INVALID:${name}:${activeCount}`);
    }
    if (countLiteral(source, token) !== activeCount) {
      fail(`PLACEHOLDER_PRESENT_IN_COMMENT:${name}`);
    }
  }

  const unknown = [...active.matchAll(/@@([A-Z][A-Z0-9_]*)@@/g)].map(
    (match) => match[1],
  );
  for (const name of unknown) {
    if (!(name in PLACEHOLDER_COUNTS)) fail(`PLACEHOLDER_UNKNOWN:${name}`);
  }

  assertActive(active, /^global:\s*$/m, "GLOBAL_MISSING");
  assertActive(
    active,
    /^\s+cluster:\s*mawall-production-v1\s*$/m,
    "VERSION_LABEL_MISSING",
  );
  assertActive(
    active,
    /^\s+environment:\s*production\s*$/m,
    "PRODUCTION_LABEL_MISSING",
  );
  assertActive(active, /^rule_files:\s*$/m, "RULE_FILES_MISSING");
  assertActive(active, /\/etc\/prometheus\/alerts\.yml/, "ALERT_RULES_MISSING");
  assertActive(active, /^alerting:\s*$/m, "ALERTING_MISSING");
  assertActive(active, /^remote_write:\s*$/m, "REMOTE_WRITE_MISSING");
  assertActive(active, /^scrape_configs:\s*$/m, "SCRAPE_CONFIGS_MISSING");

  const remoteWrite = section(active, "remote_write", "scrape_configs");
  assertActive(
    remoteWrite,
    new RegExp(
      `^\\s+- url:\\s*["']?${escapeRegex(placeholder("REMOTE_WRITE_URL"))}["']?\\s*$`,
      "m",
    ),
    "REMOTE_WRITE_URL_NOT_WIRED",
  );
  assertActive(
    remoteWrite,
    /^\s+basic_auth:\s*$/m,
    "REMOTE_WRITE_AUTH_MISSING",
  );
  assertActive(
    remoteWrite,
    fieldTokenPattern("username_file", "REMOTE_WRITE_USERNAME_FILE"),
    "REMOTE_WRITE_USERNAME_FILE_NOT_WIRED",
  );
  assertActive(
    remoteWrite,
    fieldTokenPattern("password_file", "REMOTE_WRITE_PASSWORD_FILE"),
    "REMOTE_WRITE_PASSWORD_FILE_NOT_WIRED",
  );
  assertActive(
    remoteWrite,
    /regex:\s*\([^\n]*restaurant_os_\.\*[^\n]*mawall_\.\*[^\n]*\)/,
    "REMOTE_WRITE_ALLOWLIST_INCOMPLETE",
  );
  assertActive(
    remoteWrite,
    /^\s+action:\s*keep\s*$/m,
    "REMOTE_WRITE_KEEP_MISSING",
  );
  const allowlist = remoteWrite.match(/^\s+regex:\s*\((.*)\)\s*$/m);
  if (!allowlist) fail("REMOTE_WRITE_ALLOWLIST_INCOMPLETE");
  let allowlistMatcher;
  try {
    // Prometheus ancora o regex do relabel; reproduzimos a mesma semantica.
    allowlistMatcher = new RegExp(`^(?:${allowlist[1]})$`);
  } catch {
    fail("REMOTE_WRITE_ALLOWLIST_INVALID");
  }
  for (const series of REMOTE_WRITE_REQUIRED_SERIES) {
    if (!allowlistMatcher.test(series)) {
      fail(`REMOTE_WRITE_SERIES_NOT_KEPT:${series}`);
    }
  }

  const api = jobBlock(active, "restaurant-os-api");
  assertHttpsJob(api, "API");
  assertActive(
    api,
    /metrics_path:\s*\/api\/metrics/,
    "API_METRICS_PATH_MISSING",
  );
  assertActive(
    api,
    fieldTokenPattern("credentials_file", "METRICS_TOKEN_FILE"),
    "API_METRICS_TOKEN_FILE_NOT_WIRED",
  );
  assertActive(api, quotedTokenLine("API_HOST"), "API_HOST_NOT_WIRED");

  const readiness = jobBlock(active, "restaurant-os-readiness");
  assertActive(readiness, /metrics_path:\s*\/probe/, "READINESS_PROBE_MISSING");
  assertActive(
    readiness,
    /module:\s*\n\s+- http_readiness/,
    "READINESS_MODULE_MISSING",
  );
  assertActive(
    readiness,
    new RegExp(
      `https://${escapeRegex(placeholder("API_HOST"))}/api/health/ready`,
    ),
    "READINESS_API_HOST_NOT_WIRED",
  );
  assertActive(
    readiness,
    /replacement:\s*blackbox:9115/,
    "BLACKBOX_RELAY_MISSING",
  );

  const watchdog = jobBlock(active, "mawall-external-watchdog");
  assertHttpsJob(watchdog, "WATCHDOG");
  assertActive(
    watchdog,
    /metrics_path:\s*\/metrics/,
    "WATCHDOG_METRICS_PATH_MISSING",
  );
  assertActive(
    watchdog,
    fieldTokenPattern("credentials_file", "WATCHDOG_TOKEN_FILE"),
    "WATCHDOG_TOKEN_FILE_NOT_WIRED",
  );
  assertActive(
    watchdog,
    quotedTokenLine("WATCHDOG_HOST"),
    "WATCHDOG_HOST_NOT_WIRED",
  );

  if (
    /\benvironment:\s*local\b|host\.docker\.internal|\bhttp:\/\//i.test(active)
  ) {
    fail("PRODUCTION_TEMPLATE_LOCAL_OR_PLAINTEXT_TARGET");
  }

  return Object.freeze({ version: 1, placeholders: { ...PLACEHOLDER_COUNTS } });
}

export function productionObservabilityValuesFromEnv(env) {
  const values = {};
  for (const [name, envName] of Object.entries(PRODUCTION_OBSERVABILITY_ENV)) {
    const value = env[envName];
    if (typeof value !== "string" || value.trim() === "") {
      fail(`ENV_MISSING:${envName}`);
    }
    values[name] = value.trim();
  }
  return values;
}

export function renderProductionObservability(source, values) {
  validateProductionObservabilityTemplate(source);
  validateValues(values);

  let rendered = source;
  for (const name of Object.keys(PLACEHOLDER_COUNTS)) {
    rendered = rendered.replaceAll(placeholder(name), () => values[name]);
  }

  if (/@@[A-Z][A-Z0-9_]*@@/.test(rendered))
    fail("RENDER_UNRESOLVED_PLACEHOLDER");
  if (
    /\benvironment:\s*local\b|host\.docker\.internal|\bhttp:\/\//i.test(
      activeYaml(rendered),
    )
  ) {
    fail("RENDER_LOCAL_OR_PLAINTEXT_TARGET");
  }
  return rendered;
}

export async function renderProductionObservabilityFile({
  root,
  outputPath,
  env,
  inspectSecretFile = stat,
}) {
  if (typeof outputPath !== "string" || outputPath.trim() === "") {
    fail("OUTPUT_PATH_MISSING");
  }
  const templatePath = resolve(root, PRODUCTION_OBSERVABILITY_TEMPLATE);
  const destination = resolve(root, outputPath);
  if (destination === templatePath) fail("OUTPUT_OVERWRITES_TEMPLATE");
  if (!/\.ya?ml$/i.test(destination)) fail("OUTPUT_EXTENSION_INVALID");

  const values = productionObservabilityValuesFromEnv(env);
  validateValues(values);
  await assertSecretFilesAvailable(values, inspectSecretFile);

  const template = await readFile(templatePath, "utf8");
  const rendered = renderProductionObservability(template, values);
  const temporary = resolve(
    dirname(destination),
    `.prometheus-production-${process.pid}-${Date.now()}.tmp`,
  );

  try {
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(temporary, rendered, {
      encoding: "utf8",
      flag: "wx",
      mode: 0o640,
    });
    await rename(temporary, destination);
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    if (error instanceof ProductionObservabilityContractError) throw error;
    fail("OUTPUT_WRITE_FAILED");
  }
}

async function assertSecretFilesAvailable(values, inspectSecretFile) {
  if (typeof inspectSecretFile !== "function")
    fail("SECRET_FILE_INSPECTOR_INVALID");
  for (const name of SECRET_FILE_KEYS) {
    let metadata;
    try {
      metadata = await inspectSecretFile(values[name]);
    } catch {
      fail(`SECRET_FILE_UNAVAILABLE:${name}`);
    }
    if (
      !metadata ||
      typeof metadata.isFile !== "function" ||
      !metadata.isFile() ||
      !Number.isSafeInteger(metadata.size) ||
      metadata.size < 1 ||
      metadata.size > 65_536
    ) {
      fail(`SECRET_FILE_UNSAFE:${name}`);
    }
  }
}

function validateValues(values) {
  if (!values || typeof values !== "object") fail("VALUES_MISSING");
  validatePublicHost(values.API_HOST, "API_HOST");
  validatePublicHost(values.WATCHDOG_HOST, "WATCHDOG_HOST");
  validateRemoteWriteUrl(values.REMOTE_WRITE_URL);

  const files = [];
  for (const name of SECRET_FILE_KEYS) {
    const value = values[name];
    if (
      typeof value !== "string" ||
      !/^\/run\/secrets\/[a-z0-9][a-z0-9_.-]{0,127}$/.test(value)
    ) {
      fail(`SECRET_FILE_PATH_INVALID:${name}`);
    }
    files.push(value);
  }
  if (new Set(files).size !== files.length) fail("SECRET_FILE_PATH_REUSED");
}

function validatePublicHost(value, name) {
  if (
    typeof value !== "string" ||
    value.length > 253 ||
    value !== value.toLowerCase() ||
    !value.includes(".") ||
    !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(
      value,
    ) ||
    /^(?:localhost|.*\.(?:local|internal|localhost))$/.test(value)
  ) {
    fail(`PUBLIC_HOST_INVALID:${name}`);
  }
}

function validateRemoteWriteUrl(value) {
  if (
    typeof value !== "string" ||
    value !== value.trim() ||
    /[\u0000-\u0020\u007f"'\\]/.test(value)
  ) {
    fail("REMOTE_WRITE_URL_UNSAFE");
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    fail("REMOTE_WRITE_URL_INVALID");
  }
  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== "" ||
    url.port !== "" ||
    url.pathname === "/" ||
    /\/(?:\.{1,2})(?:\/|$)/.test(value) ||
    !value.startsWith(`https://${url.hostname}/`)
  ) {
    fail("REMOTE_WRITE_URL_UNSAFE");
  }
  validatePublicHost(url.hostname, "REMOTE_WRITE_HOST");
}

function section(source, start, end) {
  const match = source.match(
    new RegExp(
      `^${escapeRegex(start)}:\\s*$([\\s\\S]*?)(?=^${escapeRegex(end)}:\\s*$)`,
      "m",
    ),
  );
  if (!match) fail(`SECTION_MISSING:${start}`);
  return match[0];
}

function jobBlock(source, name) {
  const blocks = [
    ...source.matchAll(
      /^ {2}- job_name:\s*([^\s#]+)\s*$([\s\S]*?)(?=^ {2}- job_name:|(?![\s\S]))/gm,
    ),
  ];
  const match = blocks.find((entry) => entry[1] === name);
  if (!match) fail(`JOB_MISSING:${name}`);
  return match[0];
}

function assertHttpsJob(block, code) {
  assertActive(block, /^\s+scheme:\s*https\s*$/m, `${code}_HTTPS_MISSING`);
  assertActive(block, /^\s+authorization:\s*$/m, `${code}_AUTH_MISSING`);
  assertActive(block, /^\s+type:\s*Bearer\s*$/m, `${code}_BEARER_MISSING`);
}

function fieldTokenPattern(field, name) {
  return new RegExp(
    `^\\s+${escapeRegex(field)}:\\s*["']?${escapeRegex(placeholder(name))}["']?\\s*$`,
    "m",
  );
}

function quotedTokenLine(name) {
  return new RegExp(
    `^\\s+-\\s*["']${escapeRegex(placeholder(name))}["']\\s*$`,
    "m",
  );
}

function assertActive(source, pattern, code) {
  if (!pattern.test(source)) fail(code);
}

function assertNonEmpty(value, code) {
  if (typeof value !== "string" || value.trim() === "") fail(code);
}

function placeholder(name) {
  return `@@${name}@@`;
}

function countLiteral(source, value) {
  return source.split(value).length - 1;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function fail(code) {
  throw new ProductionObservabilityContractError(code);
}
