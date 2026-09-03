import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  PRODUCTION_OBSERVABILITY_ENV,
  PRODUCTION_OBSERVABILITY_TEMPLATE,
  ProductionObservabilityContractError,
  REMOTE_WRITE_REQUIRED_SERIES,
  activeYaml,
  productionObservabilityValuesFromEnv,
  renderProductionObservability,
  renderProductionObservabilityFile,
  validateProductionObservabilityTemplate,
} from "../lib/production-observability.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const canonical = await readFile(
  resolve(root, PRODUCTION_OBSERVABILITY_TEMPLATE),
  "utf8",
);

const values = Object.freeze({
  API_HOST: "api.example.com",
  WATCHDOG_HOST: "watchdog.example.com",
  REMOTE_WRITE_URL: "https://prometheus.example.com/api/prom/push",
  METRICS_TOKEN_FILE: "/run/secrets/metrics_token",
  WATCHDOG_TOKEN_FILE: "/run/secrets/watchdog_ingest_token",
  REMOTE_WRITE_USERNAME_FILE: "/run/secrets/remote_write_username",
  REMOTE_WRITE_PASSWORD_FILE: "/run/secrets/remote_write_password",
});

test("canonical production template has an active versioned contract", () => {
  assert.deepEqual(validateProductionObservabilityTemplate(canonical), {
    version: 1,
    placeholders: {
      API_HOST: 2,
      WATCHDOG_HOST: 1,
      REMOTE_WRITE_URL: 1,
      METRICS_TOKEN_FILE: 1,
      WATCHDOG_TOKEN_FILE: 1,
      REMOTE_WRITE_USERNAME_FILE: 1,
      REMOTE_WRITE_PASSWORD_FILE: 1,
    },
  });
});

test("comments cannot satisfy the active production contract", () => {
  const decoy = canonical
    .split(/\r?\n/)
    .map((line) => `# ${line}`)
    .join("\n");
  assert.equal(activeYaml(decoy).trim(), "");
  assert.throws(
    () => validateProductionObservabilityTemplate(decoy),
    errorCode("PLACEHOLDER_ACTIVE_COUNT_INVALID:API_HOST:0"),
  );
});

test("a placeholder moved into a comment fails closed", () => {
  const broken = canonical.replace(
    '      credentials_file: "@@WATCHDOG_TOKEN_FILE@@"',
    '      # credentials_file: "@@WATCHDOG_TOKEN_FILE@@"',
  );
  assert.throws(
    () => validateProductionObservabilityTemplate(broken),
    errorCode("PLACEHOLDER_ACTIVE_COUNT_INVALID:WATCHDOG_TOKEN_FILE:0"),
  );
});

test("remote write allowlist must keep every panel-backing series", () => {
  // Estreitar o regex sem remover os literais "restaurant_os_.*"/"mawall_.*"
  // passaria na checagem textual antiga; o contrato compila o regex e prova
  // que as series dos paineis (duplicidade da Inbox, versao viva por servico)
  // continuam sendo remote-written.
  const inboxDropped = canonical.replace(
    "restaurant_os_.*|",
    "restaurant_os_.*_seconds|",
  );
  assert.throws(
    () => validateProductionObservabilityTemplate(inboxDropped),
    errorCode("REMOTE_WRITE_SERIES_NOT_KEPT:restaurant_os_http_requests_total"),
  );

  const watchdogDropped = canonical.replace("mawall_.*|", "mawall_.*_seconds|");
  assert.throws(
    () => validateProductionObservabilityTemplate(watchdogDropped),
    errorCode("REMOTE_WRITE_SERIES_NOT_KEPT:mawall_external_check_healthy"),
  );
});

test("remote write allowlist must keep the API pool gauges the pool alerts read", () => {
  // Um regex que ainda contem o literal "restaurant_os_.*" (e por isso passa
  // na checagem textual) e continua deixando passar HTTP, Inbox e build_info —
  // mas apaga, em silencio, as tres gauges do pool que
  // MaWallPostgresPoolUsageHigh e MaWallPostgresPoolWaiting consultam. O
  // contrato precisa nomear cada uma delas, nao so o prefixo.
  const poolDropped = canonical.replace(
    "restaurant_os_.*|",
    "restaurant_os_.*_total|restaurant_os_build_info|",
  );
  assert.throws(
    () => validateProductionObservabilityTemplate(poolDropped),
    errorCode(
      "REMOTE_WRITE_SERIES_NOT_KEPT:restaurant_os_postgres_pool_connections",
    ),
  );
  for (const series of [
    "restaurant_os_postgres_pool_connections",
    "restaurant_os_postgres_pool_waiting_requests",
    "restaurant_os_postgres_pool_usage_ratio",
  ]) {
    assert.ok(
      REMOTE_WRITE_REQUIRED_SERIES.includes(series),
      `${series} precisa ser serie obrigatoria do remote_write`,
    );
  }
  // O template canonico continua mantendo as tres.
  validateProductionObservabilityTemplate(canonical);
});

test("renderer resolves only validated values and never embeds secret contents", () => {
  const rendered = renderProductionObservability(canonical, values);
  assert.doesNotMatch(rendered, /@@[A-Z][A-Z0-9_]*@@/);
  assert.match(rendered, /api\.example\.com/);
  assert.match(rendered, /watchdog\.example\.com/);
  assert.match(
    rendered,
    /username_file: "\/run\/secrets\/remote_write_username"/,
  );
  assert.doesNotMatch(rendered, /super-secret|token-value|password-value/);

  const dollarUrl = "https://prometheus.example.com/api/$&/push";
  assert.match(
    renderProductionObservability(canonical, {
      ...values,
      REMOTE_WRITE_URL: dollarUrl,
    }),
    /https:\/\/prometheus\.example\.com\/api\/\$&\/push/,
  );
});

test("missing environment input and unsafe endpoints fail without echoing values", () => {
  const env = environment(values);
  delete env[PRODUCTION_OBSERVABILITY_ENV.API_HOST];
  assert.throws(
    () => productionObservabilityValuesFromEnv(env),
    errorCode(`ENV_MISSING:${PRODUCTION_OBSERVABILITY_ENV.API_HOST}`),
  );

  for (const unsafeUrl of [
    "http://prometheus.example.com/api/prom/push",
    "https://user:secret@prometheus.example.com/api/prom/push",
    "https://prometheus.example.com/api/prom/push?token=secret",
    "https://prometheus.example.com/api/../push",
    "https://prometheus.example.com/api/prom/push\nremote_write:",
    "https://PROMETHEUS.example.com/api/prom/push",
    "https://localhost/api/prom/push",
  ]) {
    assert.throws(
      () =>
        renderProductionObservability(canonical, {
          ...values,
          REMOTE_WRITE_URL: unsafeUrl,
        }),
      ProductionObservabilityContractError,
    );
  }
});

test("hosts and secret files reject schemes, traversal and reuse", () => {
  assert.throws(
    () =>
      renderProductionObservability(canonical, {
        ...values,
        API_HOST: "https://api.example.com",
      }),
    errorCode("PUBLIC_HOST_INVALID:API_HOST"),
  );
  assert.throws(
    () =>
      renderProductionObservability(canonical, {
        ...values,
        METRICS_TOKEN_FILE: "/run/secrets/../metrics_token",
      }),
    errorCode("SECRET_FILE_PATH_INVALID:METRICS_TOKEN_FILE"),
  );
  assert.throws(
    () =>
      renderProductionObservability(canonical, {
        ...values,
        WATCHDOG_TOKEN_FILE: values.METRICS_TOKEN_FILE,
      }),
    errorCode("SECRET_FILE_PATH_REUSED"),
  );
});

test("file renderer writes a complete config and refuses to overwrite the template", async () => {
  const sandbox = await mkdtemp(resolve(tmpdir(), "mawall-observability-"));
  const templatePath = resolve(sandbox, PRODUCTION_OBSERVABILITY_TEMPLATE);
  await mkdir(dirname(templatePath), { recursive: true });
  await writeFile(templatePath, canonical, "utf8");
  await renderProductionObservabilityFile({
    root: sandbox,
    outputPath: "generated/prometheus.production.yml",
    env: environment(values),
    inspectSecretFile: safeSecretMetadata,
  });
  const rendered = await readFile(
    resolve(sandbox, "generated/prometheus.production.yml"),
    "utf8",
  );
  assert.match(rendered, /cluster: mawall-production-v1/);
  assert.doesNotMatch(rendered, /@@/);
  await assert.rejects(
    renderProductionObservabilityFile({
      root: sandbox,
      outputPath: PRODUCTION_OBSERVABILITY_TEMPLATE,
      env: environment(values),
      inspectSecretFile: safeSecretMetadata,
    }),
    errorCode("OUTPUT_OVERWRITES_TEMPLATE"),
  );
});

test("file renderer fails closed when a mounted secret file is absent", async () => {
  const sandbox = await mkdtemp(resolve(tmpdir(), "mawall-observability-"));
  const templatePath = resolve(sandbox, PRODUCTION_OBSERVABILITY_TEMPLATE);
  await mkdir(dirname(templatePath), { recursive: true });
  await writeFile(templatePath, canonical, "utf8");

  await assert.rejects(
    renderProductionObservabilityFile({
      root: sandbox,
      outputPath: "generated/prometheus.production.yml",
      env: environment(values),
      inspectSecretFile: async () => {
        throw new Error("secret-value-that-must-not-leak");
      },
    }),
    (error) =>
      error instanceof ProductionObservabilityContractError &&
      error.code === "SECRET_FILE_UNAVAILABLE:METRICS_TOKEN_FILE" &&
      !error.message.includes("secret-value-that-must-not-leak"),
  );
});

function environment(input) {
  return Object.fromEntries(
    Object.entries(PRODUCTION_OBSERVABILITY_ENV).map(([name, envName]) => [
      envName,
      input[name],
    ]),
  );
}

function errorCode(code) {
  return (error) =>
    error instanceof ProductionObservabilityContractError &&
    error.code === code;
}

async function safeSecretMetadata() {
  return { isFile: () => true, size: 64 };
}
