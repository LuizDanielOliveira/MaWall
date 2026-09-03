import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ProductionObservabilityContractError,
  validateProductionObservabilityTemplate,
} from "./lib/production-observability.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const observabilityRoot = resolve(root, "deploy/observability");

const paths = {
  compose: "deploy/observability/compose.yml",
  collector: "deploy/observability/otel-collector/config.yaml",
  prometheus: "deploy/observability/prometheus/prometheus.yml",
  productionPrometheusTemplate:
    "deploy/observability/prometheus/prometheus.production.v1.yml.tmpl",
  alertRules: "deploy/observability/prometheus/alerts.yml",
  alertTests: "deploy/observability/prometheus/alerts.test.yml",
  blackbox: "deploy/observability/blackbox/blackbox.yml",
  alertmanager: "deploy/observability/alertmanager/alertmanager.yml",
  tempo: "deploy/observability/tempo/tempo.yaml",
  grafanaDatasources:
    "deploy/observability/grafana/provisioning/datasources/datasources.yml",
  grafanaProvisioning:
    "deploy/observability/grafana/provisioning/dashboards/dashboards.yml",
  grafanaDashboard:
    "deploy/observability/grafana/dashboards/restaurant-os-overview.json",
  incidentRunbook: "docs/resposta-a-incidentes.md",
  observabilityRunbook: "docs/observabilidade-homologacao.md",
  watchdogRunbook: "docs/runbooks/observability-watchdog.md",
  watchdogConfig: "services/external-watchdog/src/config.mjs",
  watchdogIngest: "services/external-watchdog/src/ingest.mjs",
  watchdogMetrics: "services/external-watchdog/src/metrics.mjs",
  metricsService: "services/api/src/observability/metrics.service.ts",
  structuredLogger: "services/api/src/observability/structured-logger.ts",
  httpObservability:
    "services/api/src/observability/http-observability.interceptor.ts",
  apiBootstrap: "services/api/src/api.bootstrap.ts",
  workerBootstrap: "services/api/src/worker-bootstrap.ts",
  apiMain: "services/api/src/main.ts",
  workerMain: "services/api/src/worker.ts",
  telemetryRuntime: "services/api/src/telemetry/telemetry.ts",
  gracefulShutdown: "services/api/src/telemetry/graceful-shutdown.ts",
  workspace: "pnpm-workspace.yaml",
  kafkaPatch: "patches/kafkajs@2.2.4.patch",
};

// O alerta que dispara SEMPRE. Ele nao descreve falha nenhuma: o sinal e o
// silencio dele. Se o destino externo parar de receber Watchdog, quem morreu
// foi o pipeline (Prometheus, Alertmanager ou a rota), e nenhum outro alerta
// deste arquivo teria como avisar — porque todos dependem exatamente da peca
// que morreu. Fica fora de `requiredAlerts` porque as invariantes gerais
// (severidade operacional, `for:`) sao o oposto do que ele precisa.
const watchdogAlert = "Watchdog";

// O complemento do Watchdog. O batimento prova que a corrente esta viva ate a
// rota DELE; nao prova nada sobre os canos de plantao, que sao outros receivers
// com outras URLs. Uma URL critica rotacionada com typo devolve 404 em todo POST
// de incidente enquanto a sonda externa segue verde — o Alertmanager registra a
// falha, e log silencioso que ninguem le e indistinguivel de "tudo bem". Este
// alerta transforma esse contador em notificacao.
const alertDeliveryAlert = "MaWallAlertDeliveryFailing";

const requiredAlerts = [
  alertDeliveryAlert,
  "MaWallApiTargetMissing",
  "MaWallApiReadinessFailed",
  "MaWallFleetUnhealthy",
  "MaWallJobsReadinessFailed",
  "MaWallWorkerMissing",
  "MaWallWorkerLaneMissing",
  "MaWallWorkerCriticalMissing",
  "MaWallJobsSnapshotStale",
  "MaWallJobsOldestPendingHigh",
  "MaWallSchedulerLagHigh",
  "MaWallDeadLetterPresent",
  "MaWallOutboxNotReady",
  "MaWallOutboxDeadLetterPresent",
  "MaWallOutboxStaleProcessing",
  "MaWallOutboxBacklogOld",
  "MaWallInboxDuplicateStorm",
  "MaWallHttpLatencyP95High",
  "MaWallHttpErrorRateHigh",
  "MaWallPublicOrderCancellationSpike",
  "MaWallRateLimitDependencyDenied",
  "MaWallExternalWatchdogDown",
  "MaWallExternalCheckUnhealthy",
  "MaWallBackupStaleExternal",
  "MaWallSyntheticStaleExternal",
  "MaWallPostgresObservabilityBlind",
  "MaWallPostgresStorageHigh",
  "MaWallPostgresStorageCritical",
  "MaWallPostgresConnectionsHigh",
  "MaWallPostgresConnectionsCritical",
  "MaWallPostgresPoolUsageHigh",
  "MaWallPostgresPoolWaiting",
  "MaWallTelemetryTargetMissing",
  "MaWallIntegrationCommandBacklogOld",
  "MaWallIntegrationPollingStale",
  "MaWallIntegrationConnectionDegraded",
  "MaWallIntegrationProbeNotReady",
];

/**
 * Papeis de autoridade que podem ser dono de um alerta.
 *
 * NAO E VOCABULARIO NOVO: sao os `roles:` do `authority.yml` do control plane,
 * transliterados para minusculas com hifen. Pessoa nao entra — nome apodrece na
 * primeira mudanca de escala, e o papel e o que diz o que quem atende pode
 * decidir sozinho. Acrescentar um valor aqui sem acrescentar a linha
 * correspondente na tabela do runbook reprova de proposito: dono que so existe
 * no YAML nao responde a pergunta "quem cuida disto?" para quem foi acordado.
 */
const ALERT_OWNERS = Object.freeze([
  "business-owner",
  "data-backup-owner",
  "operations-owner",
  "security-reviewer",
]);

/**
 * Coluna "Confirmacao" da tabela de severidade do runbook, por SEV.
 *
 * Prazo de confirmacao (alguem assumiu), nunca de resolucao.
 */
const SLA_BY_SEVERITY_LEVEL = Object.freeze({
  SEV0: "5m",
  SEV1: "10m",
  SEV2: "30m",
  SEV3: "next-business-day",
});

/**
 * A consulta que faz o SHA do release viajar dentro da notificacao.
 *
 * `last_over_time(...[6h])` e o ponto inteiro: o alerta que mais precisa nomear
 * a versao e justamente o que dispara QUANDO A API PAROU DE SER COLETADA, e sem
 * a janela a serie sumiria junto com o scrape. Exigida byte a byte igual nas 44
 * regras porque grupos do Prometheus avaliam concorrentemente — uma regra de
 * gravacao compartilhada poderia nao ter rodado quando um alerta sem `for:`
 * dispara. Com a igualdade exigida, mudar a janela continua sendo uma edicao so.
 */
const RELEASE_ANNOTATION =
  `release: '{{ with query "topk(1, last_over_time(restaurant_os_build_info[6h]))" }}` +
  `{{ . | first | label "commit" }}{{ else }}unknown{{ end }}'`;

// Contrato de redacao de PII do Collector. Esta lista NAO e documentacao: e a
// afirmacao executavel de quais chaves saem do span antes de qualquer byte
// deixar o processo. Apagar uma linha do `config.yaml` sem apagar a linha
// correspondente aqui reprova o gate — que e exatamente o ponto, porque a
// remocao silenciosa de uma chave e indistinguivel de um vazamento aprovado.
//
// Criterio de entrada: o atributo carrega identificador de pessoa (IP, agente,
// usuario de banco), conteudo de requisicao (corpo, URL com query, cabecalho de
// credencial) ou texto de SQL — tudo que transforma um trace em copia parcial
// do dado operacional do cliente.
const requiredSpanRedactions = [
  "client.address",
  "db.connection_string",
  "db.postgresql.plan",
  "db.postgresql.values",
  "db.query.text",
  "db.statement",
  "db.user",
  "http.client_ip",
  "http.request.body",
  "http.request.header.authorization",
  "http.request.header.cookie",
  "http.target",
  "http.url",
  "http.user_agent",
  "net.peer.ip",
  "network.peer.address",
  "url.full",
  "url.path",
  "url.query",
  "user_agent.original",
];

// Atributos de recurso descrevem a MAQUINA, nao a requisicao, e por isso
// escapam de qualquer filtro por span: linha de comando costuma carregar
// segredo passado por argumento, e hostname/owner identificam a instalacao.
const requiredResourceRedactions = [
  "host.arch",
  "host.id",
  "host.name",
  "os.description",
  "process.command_args",
  "process.command_line",
  "process.executable.path",
  "process.owner",
];

const failures = [];
const files = new Map();

for (const [name, path] of Object.entries(paths)) {
  try {
    const content = await readFile(resolve(root, path), "utf8");
    files.set(name, content);
    invariant(content.trim().length > 0, "FILE_EMPTY", path);
  } catch (error) {
    if (error?.code === "ENOENT") {
      invariant(false, "FILE_MISSING", path);
      continue;
    }
    throw error;
  }
}

checkCompose(files.get("compose"));
checkCollector(files.get("collector"));
checkPrometheus(files.get("prometheus"));
checkProductionPrometheusTemplate(files.get("productionPrometheusTemplate"));
checkAlertRules(files.get("alertRules"));
checkAlertOwnership(files);
checkAlertTests(files.get("alertTests"), files.get("alertRules"));
checkBlackbox(files.get("blackbox"));
checkAlertmanager(files.get("alertmanager"));
checkAlertmanagerSecretWiring(files.get("alertmanager"), files.get("compose"));
checkTempo(files.get("tempo"));
checkGrafana(files);
checkRunbooks(files);
checkStructuredLogging(files);
checkExternalWatchdog(files);
checkKafkaRuntimePatch(files);
await checkSecretHygiene();

if (failures.length > 0) {
  console.error(
    `Operations contract failed with ${failures.length} violation(s):`,
  );
  for (const failure of failures.sort()) console.error(`- ${failure}`);
  process.exitCode = 1;
} else {
  console.log(
    "Operations contract passed: active production Prometheus v1, pinned local stack, tested alerts, dashboards, runbooks, Kafka runtime patch and secret hygiene",
  );
}

function checkKafkaRuntimePatch(content) {
  const workspace = content.get("workspace");
  const patch = content.get("kafkaPatch");
  if (!workspace || !patch) return;

  requireMatch(
    workspace,
    /^patchedDependencies:\s*\r?\n\s+kafkajs@2\.2\.4:\s+patches\/kafkajs@2\.2\.4\.patch\s*$/m,
    "KAFKA_PATCH_NOT_REGISTERED",
    paths.workspace,
  );

  const touchedFiles = [
    ...patch.matchAll(/^diff --git a\/([^\s]+) b\/([^\s]+)$/gm),
  ];
  invariant(
    touchedFiles.length === 1 &&
      touchedFiles[0][1] === "src/network/requestQueue/index.js" &&
      touchedFiles[0][2] === "src/network/requestQueue/index.js",
    "KAFKA_PATCH_SCOPE_INVALID",
    paths.kafkaPatch,
  );
  requireMatch(
    patch,
    /^\+\s+if \(this\.pending\.length === 0\) \{\r?\n\+\s+return\r?\n\+\s+\}$/m,
    "KAFKA_EMPTY_QUEUE_GUARD_MISSING",
    paths.kafkaPatch,
  );
}

function checkStructuredLogging(content) {
  const logger = content.get("structuredLogger") ?? "";
  for (const marker of [
    "currentRequestCorrelation",
    "resolveBuildIdentity",
    "pseudonymousOperationalRef",
    "safeErrorDescriptor",
    "LOG_PSEUDONYM_KEY",
    "FORBIDDEN_FIELD",
  ]) {
    invariant(
      logger.includes(marker),
      `STRUCTURED_LOGGER_GUARD_MISSING:${marker}`,
      paths.structuredLogger,
    );
  }
  invariant(
    !/console\.(?:log|info|warn|error|debug)/.test(logger),
    "STRUCTURED_LOGGER_CONSOLE_BYPASS",
    paths.structuredLogger,
  );

  for (const [name, path] of [
    ["apiBootstrap", paths.apiBootstrap],
    ["workerBootstrap", paths.workerBootstrap],
  ]) {
    invariant(
      content.get(name)?.includes("logger: new SafeStructuredLogger()"),
      `PROCESS_STRUCTURED_LOGGER_NOT_WIRED:${name}`,
      path,
    );
  }

  const access = content.get("httpObservability") ?? "";
  for (const marker of ["requestId", "traceId", "releaseSha", "tenantRef"]) {
    invariant(
      access.includes(marker),
      `HTTP_LOG_FIELD_MISSING:${marker}`,
      paths.httpObservability,
    );
  }
  invariant(
    access.includes("pseudonymousOperationalRef"),
    "HTTP_TENANT_PSEUDONYM_MISSING",
    paths.httpObservability,
  );

  for (const name of [
    "apiMain",
    "workerMain",
    "telemetryRuntime",
    "gracefulShutdown",
  ]) {
    invariant(
      content.get(name)?.includes("releaseSha"),
      `PROCESS_LOG_RELEASE_SHA_MISSING:${name}`,
      paths[name],
    );
  }
}

function checkExternalWatchdog(content) {
  const ingest = content.get("watchdogIngest") ?? "";
  const config = content.get("watchdogConfig") ?? "";
  const metrics = content.get("watchdogMetrics") ?? "";
  const prometheus = content.get("productionPrometheusTemplate") ?? "";
  const runbook = content.get("watchdogRunbook") ?? "";

  for (const marker of [
    "plantao-webhook",
    "plantao-critico",
    "heartbeat-watchdog",
    "entrega-degradada",
    "ALERTMANAGER_SEVERITIES",
  ]) {
    invariant(
      ingest.includes(marker),
      `WATCHDOG_INGEST_CONTRACT_MISSING:${marker}`,
      paths.watchdogIngest,
    );
  }
  invariant(
    config.includes("WATCHDOG_INGEST_TOKEN"),
    "WATCHDOG_INGEST_TOKEN_CONFIG_MISSING",
    paths.watchdogConfig,
  );
  for (const metric of [
    "mawall_external_check_healthy",
    "mawall_external_check_age_seconds",
    "mawall_backup_age_seconds",
    "mawall_synthetic_last_success_age_seconds",
  ]) {
    invariant(
      metrics.includes(metric),
      `WATCHDOG_METRIC_MISSING:${metric}`,
      paths.watchdogMetrics,
    );
    invariant(
      prometheus.includes(metric) || runbook.includes(metric),
      `WATCHDOG_METRIC_UNDOCUMENTED:${metric}`,
      paths.watchdogRunbook,
    );
  }
  for (const marker of [
    'credentials_file: "@@WATCHDOG_TOKEN_FILE@@"',
    "mawall-external-watchdog",
  ]) {
    invariant(
      prometheus.includes(marker),
      `WATCHDOG_PROMETHEUS_WIRING_MISSING:${marker}`,
      paths.productionPrometheusTemplate,
    );
  }
}

function checkCompose(compose) {
  if (!compose) return;

  const images = [
    ...compose.matchAll(/^\s*image:\s*["']?([^\s"'#]+)["']?\s*$/gm),
  ].map((match) => match[1]);
  invariant(images.length >= 6, "COMPOSE_IMAGES_INCOMPLETE", paths.compose);

  const expectedImages = [
    "collector",
    "prometheus",
    "blackbox",
    "tempo",
    "grafana",
    "alertmanager",
  ];
  for (const expected of expectedImages) {
    invariant(
      images.some((image) => image.toLowerCase().includes(expected)),
      `COMPOSE_IMAGE_${expected.toUpperCase()}_MISSING`,
      paths.compose,
    );
  }

  for (const image of images) {
    const pinned = /@sha256:[a-f0-9]{64}$/i.test(image);
    const floating = /:(?:latest|main|master|edge|nightly)$/i.test(image);
    invariant(
      pinned && !floating && !image.includes("${"),
      `COMPOSE_IMAGE_NOT_PINNED:${image}`,
      paths.compose,
    );
  }

  for (const setting of [
    'GF_PLUGINS_PREINSTALL_AUTO_UPDATE: "false"',
    'GF_PLUGINS_PREINSTALL_DISABLED: "true"',
  ]) {
    invariant(
      compose.includes(setting),
      `GRAFANA_OFFLINE_PLUGIN_GUARD_MISSING:${setting.split(":")[0]}`,
      paths.compose,
    );
  }

  invariant(
    !compose.includes("--web.enable-admin-api"),
    "PROM_ADMIN_API_MUST_REMAIN_DISABLED_BY_DEFAULT",
    paths.compose,
  );

  const publishedPorts = composePublishedPorts(compose);
  invariant(publishedPorts.length > 0, "COMPOSE_NO_LOCAL_PORTS", paths.compose);
  for (const port of publishedPorts) {
    invariant(
      /^127\.0\.0\.1:\d{1,5}:\d{1,5}(?:\/(?:tcp|udp))?$/.test(port),
      `COMPOSE_PORT_NOT_LOOPBACK:${port}`,
      paths.compose,
    );
  }

  invariant(
    !/^\s*network_mode:\s*["']?host["']?\s*$/im.test(compose),
    "COMPOSE_HOST_NETWORK_FORBIDDEN",
    paths.compose,
  );
  invariant(
    !/^\s*privileged:\s*true\s*$/im.test(compose),
    "COMPOSE_PRIVILEGED_FORBIDDEN",
    paths.compose,
  );
  invariant(
    !/\/var\/run\/docker\.sock/i.test(compose),
    "COMPOSE_DOCKER_SOCKET_FORBIDDEN",
    paths.compose,
  );
}

function checkCollector(config) {
  if (!config) return;
  requireMatch(
    config,
    /^receivers:\s*$/m,
    "OTEL_RECEIVERS_MISSING",
    paths.collector,
  );
  requireMatch(
    config,
    /^\s{2}otlp(?:\/[A-Za-z0-9_-]+)?:\s*$/m,
    "OTEL_OTLP_RECEIVER_MISSING",
    paths.collector,
  );
  requireMatch(
    config,
    /^\s{2}memory_limiter(?:\/[A-Za-z0-9_-]+)?:\s*$/m,
    "OTEL_MEMORY_LIMITER_MISSING",
    paths.collector,
  );
  requireMatch(
    config,
    /^\s{2}batch(?:\/[A-Za-z0-9_-]+)?:\s*$/m,
    "OTEL_BATCH_PROCESSOR_MISSING",
    paths.collector,
  );
  requireMatch(
    config,
    /^\s{2}health_check:\s*$/m,
    "OTEL_HEALTH_EXTENSION_MISSING",
    paths.collector,
  );
  requireMatch(
    config,
    /^\s{4}traces:\s*$/m,
    "OTEL_TRACES_PIPELINE_MISSING",
    paths.collector,
  );
  requireMatch(
    config,
    /tempo:\d{2,5}/i,
    "OTEL_TEMPO_EXPORTER_MISSING",
    paths.collector,
  );
  requireMatch(
    config,
    /^\s+retry_on_failure:\s*$/m,
    "OTEL_EXPORT_RETRY_MISSING",
    paths.collector,
  );
  requireMatch(
    config,
    /^\s+sending_queue:\s*$/m,
    "OTEL_EXPORT_QUEUE_MISSING",
    paths.collector,
  );

  checkCollectorRedaction(config);
}

/**
 * Afirma o conjunto de chaves redigidas. Tres perguntas separadas, porque so a
 * conjuncao das tres significa alguma coisa:
 *   1. cada chave do contrato e realmente apagada?
 *   2. os processadores que apagam estao NO pipeline e ANTES do exportador?
 *   3. eles casam com TODO span, sem `include`/`exclude`?
 * Um `attributes/privacy` perfeito que ninguem referencia no pipeline nao
 * redige nada — e passaria em qualquer teste que so olhasse a definicao. A
 * variante seguinte e mais silenciosa ainda: o processador esta no pipeline,
 * mas um bloco `exclude: {services: [".*"]}` (ou um `include` com nome de span
 * impossivel) faz ele casar com zero spans. As 20 acoes continuam escritas,
 * `otelcol validate` aceita, e nenhuma delas roda.
 */
function checkCollectorRedaction(config) {
  const processors = [
    {
      name: "attributes/privacy",
      required: requiredSpanRedactions,
      code: "OTEL_SPAN_PII_NOT_REDACTED",
    },
    {
      name: "resource/privacy",
      required: requiredResourceRedactions,
      code: "OTEL_RESOURCE_PII_NOT_REDACTED",
    },
  ];

  for (const processor of processors) {
    const block = yamlBlock(
      config,
      new RegExp(`^\\s{2}${escapeRegExp(processor.name)}:\\s*$`),
    );
    invariant(
      Boolean(block),
      `OTEL_PRIVACY_PROCESSOR_MISSING:${processor.name}`,
      paths.collector,
    );
    if (!block) continue;

    // Redacao de PII nao tem excecao por servico nem por nome de span. Se um dia
    // precisar ter, que a excecao apareca no diff deste contrato em vez de
    // desligar 20 acoes com quatro linhas que passam em qualquer validador.
    invariant(
      !/^\s+(?:include|exclude):\s*$/m.test(block),
      `OTEL_PRIVACY_PROCESSOR_SCOPED:${processor.name}`,
      paths.collector,
    );

    const deleted = deletedAttributeKeys(block);
    for (const key of processor.required) {
      invariant(deleted.has(key), `${processor.code}:${key}`, paths.collector);
    }
  }

  const traces = yamlBlock(config, /^\s{4}traces:\s*$/);
  if (!traces) return;
  const pipeline = yamlBlock(traces, /^\s+processors:\s*$/);
  invariant(
    Boolean(pipeline),
    "OTEL_TRACES_PROCESSORS_MISSING",
    paths.collector,
  );
  if (!pipeline) return;

  const ordered = [...pipeline.matchAll(/^\s*-\s*["']?([^\s"']+)["']?\s*$/gm)]
    .map((match) => match[1])
    .filter((entry) => entry !== "processors:");

  for (const processor of processors) {
    invariant(
      ordered.includes(processor.name),
      `OTEL_PRIVACY_PROCESSOR_NOT_IN_PIPELINE:${processor.name}`,
      paths.collector,
    );
  }

  // `batch` agrupa spans para exportacao. Redigir depois dele ainda funciona no
  // Collector, mas inverte a leitura do arquivo para quem audita e abre espaco
  // para um exportador intermediario futuro ver o dado cru. Ordem explicita.
  const batchPosition = ordered.indexOf("batch");
  if (batchPosition < 0) return;
  for (const processor of processors) {
    const position = ordered.indexOf(processor.name);
    invariant(
      position < 0 || position < batchPosition,
      `OTEL_PRIVACY_PROCESSOR_AFTER_BATCH:${processor.name}`,
      paths.collector,
    );
  }
}

function checkPrometheus(config) {
  if (!config) return;
  requireMatch(
    config,
    /^rule_files:\s*$/m,
    "PROM_RULE_FILES_MISSING",
    paths.prometheus,
  );
  requireMatch(
    config,
    /alerts\.yml/,
    "PROM_ALERT_RULES_NOT_LOADED",
    paths.prometheus,
  );
  requireMatch(
    config,
    /^alerting:\s*$/m,
    "PROM_ALERTMANAGER_MISSING",
    paths.prometheus,
  );
  requireMatch(
    config,
    /^scrape_configs:\s*$/m,
    "PROM_SCRAPES_MISSING",
    paths.prometheus,
  );

  for (const target of ["restaurant-os-api", "otel-collector", "blackbox"]) {
    invariant(
      config.toLowerCase().includes(target),
      `PROM_SCRAPE_${target.toUpperCase().replaceAll("-", "_")}_MISSING`,
      paths.prometheus,
    );
  }
}

function checkProductionPrometheusTemplate(template) {
  if (!template) return;
  try {
    validateProductionObservabilityTemplate(template);
  } catch (error) {
    const code =
      error instanceof ProductionObservabilityContractError
        ? error.code
        : "VALIDATION_FAILED";
    invariant(
      false,
      `PRODUCTION_PROMETHEUS_TEMPLATE_INVALID:${code}`,
      paths.productionPrometheusTemplate,
    );
  }
}

function checkAlertRules(rules) {
  if (!rules) return;
  const blocks = alertBlocks(rules);

  for (const name of requiredAlerts) {
    const block = blocks.get(name);
    invariant(Boolean(block), `ALERT_MISSING:${name}`, paths.alertRules);
    if (!block) continue;

    requireMatch(
      block,
      /^\s+severity:\s*["']?(?:critical|warning|info|sev[0-3])["']?\s*$/im,
      `ALERT_SEVERITY_MISSING:${name}`,
      paths.alertRules,
    );
    requireMatch(
      block,
      /^\s+(?:runbook|runbook_url):\s*.*resposta-a-incidentes/im,
      `ALERT_RUNBOOK_MISSING:${name}`,
      paths.alertRules,
    );

    if (
      name === "MaWallDeadLetterPresent" ||
      name === "MaWallOutboxDeadLetterPresent"
    ) {
      const duration = block.match(/^\s+for:\s*["']?([^\s"']+)/m)?.[1];
      invariant(
        duration === undefined || /^(?:0s|0m)$/.test(duration),
        `ALERT_DLQ_MUST_BE_IMMEDIATE:${duration ?? "missing"}`,
        paths.alertRules,
      );
    } else {
      requireMatch(
        block,
        /^\s+for:\s*["']?\d+(?:s|m|h)["']?\s*$/m,
        `ALERT_FOR_MISSING:${name}`,
        paths.alertRules,
      );
    }
  }

  const apiMissing = blocks.get("MaWallApiTargetMissing") ?? "";
  invariant(
    /\bup\b/.test(apiMissing),
    "ALERT_API_UP_SIGNAL_MISSING",
    paths.alertRules,
  );
  invariant(
    handlesMissingSeries(apiMissing),
    "ALERT_API_ABSENCE_MISSING",
    paths.alertRules,
  );

  const readiness = blocks.get("MaWallApiReadinessFailed") ?? "";
  invariant(
    /probe_success/.test(readiness),
    "ALERT_READINESS_BLACKBOX_MISSING",
    paths.alertRules,
  );
  invariant(
    handlesMissingSeries(readiness),
    "ALERT_READINESS_ABSENCE_MISSING",
    paths.alertRules,
  );

  const telemetry = blocks.get("MaWallTelemetryTargetMissing") ?? "";
  invariant(
    /\bup\b/.test(telemetry),
    "ALERT_OTEL_UP_SIGNAL_MISSING",
    paths.alertRules,
  );
  invariant(
    handlesMissingSeries(telemetry),
    "ALERT_OTEL_ABSENCE_MISSING",
    paths.alertRules,
  );

  const httpErrors = blocks.get("MaWallHttpErrorRateHigh") ?? "";
  invariant(
    /clamp_min\s*\(/.test(httpErrors),
    "ALERT_HTTP_ERROR_DENOMINATOR_NOT_GUARDED",
    paths.alertRules,
  );

  const outboxNotReady = blocks.get("MaWallOutboxNotReady") ?? "";
  for (const signal of [
    "restaurant_os_outbox_enabled",
    "restaurant_os_outbox_ready",
  ]) {
    invariant(
      outboxNotReady.includes(signal),
      `ALERT_OUTBOX_READINESS_SIGNAL_MISSING:${signal}`,
      paths.alertRules,
    );
  }
  invariant(
    handlesMissingSeries(outboxNotReady),
    "ALERT_OUTBOX_READINESS_ABSENCE_MISSING",
    paths.alertRules,
  );

  for (const name of [
    "MaWallExternalWatchdogDown",
    "MaWallExternalCheckUnhealthy",
    "MaWallBackupStaleExternal",
    "MaWallSyntheticStaleExternal",
  ]) {
    invariant(
      handlesMissingSeries(blocks.get(name) ?? ""),
      `ALERT_EXTERNAL_SERIES_ABSENCE_MISSING:${name}`,
      paths.alertRules,
    );
  }

  const postgresBlind = blocks.get("MaWallPostgresObservabilityBlind") ?? "";
  invariant(
    handlesMissingSeries(postgresBlind),
    "ALERT_POSTGRES_OBSERVABILITY_ABSENCE_MISSING",
    paths.alertRules,
  );

  const postgresSignals = new Map([
    ["MaWallPostgresStorageHigh", "restaurant_os_postgres_storage_usage_ratio"],
    [
      "MaWallPostgresStorageCritical",
      "restaurant_os_postgres_storage_usage_ratio",
    ],
    [
      "MaWallPostgresConnectionsHigh",
      "restaurant_os_postgres_connection_usage_ratio",
    ],
    [
      "MaWallPostgresConnectionsCritical",
      "restaurant_os_postgres_connection_usage_ratio",
    ],
    // Ocupacao e fila sao DUAS series de proposito: a fila so aparece quando
    // ja e tarde para a prontidao da replica; a ocupacao e o aviso antes dela.
    ["MaWallPostgresPoolUsageHigh", "restaurant_os_postgres_pool_usage_ratio"],
    [
      "MaWallPostgresPoolWaiting",
      "restaurant_os_postgres_pool_waiting_requests",
    ],
  ]);
  for (const [name, signal] of postgresSignals) {
    invariant(
      (blocks.get(name) ?? "").includes(signal),
      `ALERT_POSTGRES_SIGNAL_MISSING:${name}:${signal}`,
      paths.alertRules,
    );
  }

  const outboxDeadLetter = blocks.get("MaWallOutboxDeadLetterPresent") ?? "";
  invariant(
    /restaurant_os_outbox_events\{status=["']DEAD_LETTER["']\}/.test(
      outboxDeadLetter,
    ),
    "ALERT_OUTBOX_DEAD_LETTER_SIGNAL_MISSING",
    paths.alertRules,
  );

  const outboxStale = blocks.get("MaWallOutboxStaleProcessing") ?? "";
  invariant(
    outboxStale.includes("restaurant_os_outbox_stale_processing_events"),
    "ALERT_OUTBOX_STALE_SIGNAL_MISSING",
    paths.alertRules,
  );

  const outboxBacklog = blocks.get("MaWallOutboxBacklogOld") ?? "";
  for (const signal of [
    "restaurant_os_outbox_enabled",
    "restaurant_os_outbox_oldest_unpublished_age_seconds",
  ]) {
    invariant(
      outboxBacklog.includes(signal),
      `ALERT_OUTBOX_BACKLOG_SIGNAL_MISSING:${signal}`,
      paths.alertRules,
    );
  }

  invariant(
    !/(?:tenant|branch|user|entity)(?:_id)?\s*[=,:]/i.test(rules),
    "ALERT_HIGH_CARDINALITY_LABEL_FORBIDDEN",
    paths.alertRules,
  );

  // O unico sinal capaz de denunciar "o cano existe, mas ninguem esta do outro
  // lado". Precisa vir do proprio Alertmanager: qualquer metrica da aplicacao
  // descreveria a aplicacao, nao a entrega.
  const alertDelivery = blocks.get(alertDeliveryAlert) ?? "";
  invariant(
    alertDelivery.includes("alertmanager_notifications_failed_total"),
    "ALERT_DELIVERY_FAILURE_SIGNAL_MISSING",
    paths.alertRules,
  );

  checkWatchdogRule(blocks);
}

/**
 * O dead-man switch. Todo alerta deste arquivo compartilha um ponto unico de
 * falha: se Prometheus, a regra ou a rota do Alertmanager pararem, nenhum deles
 * dispara — e a ausencia de alerta e exatamente o que um sistema saudavel
 * tambem produz. O Watchdog quebra a ambiguidade invertendo o sinal: ele
 * dispara sempre, o destino externo espera receber, e a FALTA vira o alarme.
 *
 * Por isso as invariantes sao o oposto das dos outros: nada de `for:` (atrasar
 * o batimento e cegar a sonda no exato intervalo), expressao constante (nao
 * pode depender de metrica de aplicacao, senao mede a aplicacao e nao o
 * pipeline) e severidade fora da escala operacional (paginar alguem a cada
 * batimento seria o proprio incidente).
 */
function checkWatchdogRule(blocks) {
  const block = blocks.get(watchdogAlert);
  invariant(Boolean(block), "DEAD_MAN_SWITCH_MISSING", paths.alertRules);
  if (!block) return;

  requireMatch(
    block,
    /^\s+expr:\s*vector\(1\)\s*$/m,
    "WATCHDOG_EXPR_MUST_BE_CONSTANT",
    paths.alertRules,
  );
  invariant(
    !/^\s+for:\s*/m.test(block),
    "WATCHDOG_MUST_NOT_DELAY",
    paths.alertRules,
  );
  requireMatch(
    block,
    /^\s+severity:\s*["']?none["']?\s*$/m,
    "WATCHDOG_SEVERITY_MUST_BE_NONE",
    paths.alertRules,
  );
  requireMatch(
    block,
    /^\s+(?:runbook|runbook_url):\s*.*resposta-a-incidentes/m,
    "WATCHDOG_RUNBOOK_MISSING",
    paths.alertRules,
  );
}

/**
 * DE QUEM E, EM QUANTO TEMPO E DE QUAL VERSAO — nos tres como campo.
 *
 * As tres perguntas que se faz as 3 da manha viviam fora do alerta: o dono nao
 * existia em lugar nenhum, o prazo so em prosa e a versao so atras de
 * `METRICS_TOKEN` em `/api/health/version`. Alerta sem dono e alerta que ninguem
 * atende, e prazo que nao e rotulo nao entra na serie `ALERTS` — logo nao vira
 * consulta, painel nem roteamento.
 *
 * O `sla` NAO e verificado contra uma lista mantida aqui: ele e derivado do
 * `Trate como SEVn` que o runbook de cada alerta ja declara. As duas fontes
 * (regra e runbook) sao independentes de proposito — se alguem reclassificar a
 * SEV na prosa e esquecer o rotulo, ou o contrario, isto reprova.
 */
function checkAlertOwnership(content) {
  const rules = content.get("alertRules");
  const runbook = content.get("incidentRunbook");
  const metrics = content.get("metricsService");
  if (!rules) return;

  const blocks = alertBlocks(rules);
  invariant(
    blocks.size === 44,
    `ALERT_RULE_COUNT_CHANGED:${blocks.size}`,
    paths.alertRules,
  );

  // A SEV declarada em prosa, secao por secao do runbook.
  const declaredSeverity = new Map();
  for (const section of (runbook ?? "").split(/^### /m).slice(1)) {
    const name = section.split(/\r?\n/)[0].trim();
    const level = section.match(
      /Trate\s+(?:inicialmente\s+)?como\s+\*{0,2}(SEV[0-3])/,
    );
    if (level) declaredSeverity.set(name, level[1]);
  }

  for (const [name, block] of blocks) {
    const owner = block.match(/^\s+owner:\s*["']?([^\s"']+)["']?\s*$/m)?.[1];
    invariant(
      owner !== undefined && ALERT_OWNERS.includes(owner),
      `ALERT_OWNER_MISSING_OR_UNKNOWN:${name}:${owner ?? "none"}`,
      paths.alertRules,
    );

    const level = declaredSeverity.get(name);
    invariant(
      level !== undefined,
      `ALERT_RUNBOOK_SEVERITY_NOT_DECLARED:${name}`,
      paths.incidentRunbook,
    );

    const sla = block.match(/^\s+sla:\s*["']?([^\s"']+)["']?\s*$/m)?.[1];
    const expected = level ? SLA_BY_SEVERITY_LEVEL[level] : undefined;
    invariant(
      expected !== undefined && sla === expected,
      `ALERT_SLA_DOES_NOT_MATCH_RUNBOOK:${name}:${sla ?? "none"}!=${expected ?? "none"}`,
      paths.alertRules,
    );

    invariant(
      block.includes(RELEASE_ANNOTATION),
      `ALERT_RELEASE_ANNOTATION_MISSING:${name}`,
      paths.alertRules,
    );
  }

  // O rotulo so serve se alguem souber ler: a tabela do runbook e onde quem foi
  // acordado descobre o que cada dono pode decidir.
  for (const owner of ALERT_OWNERS) {
    invariant(
      (runbook ?? "").includes(`\`${owner}\``),
      `ALERT_OWNER_NOT_DOCUMENTED:${owner}`,
      paths.incidentRunbook,
    );
  }

  // A anotacao `release` e uma promessa sobre uma serie que alguem precisa
  // publicar. Sem ela, as 44 regras renderizam `unknown` para sempre e o campo
  // vira decoracao — o defeito que este contrato existe para nao repetir.
  invariant(
    (metrics ?? "").includes("restaurant_os_build_info"),
    "BUILD_INFO_SERIES_NOT_PUBLISHED",
    paths.metricsService,
  );
  invariant(
    (metrics ?? "").includes("resolveBuildIdentity"),
    "BUILD_INFO_NOT_FROM_SHARED_RESOLVER",
    paths.metricsService,
  );
}

function checkAlertTests(tests, rules) {
  if (!tests) return;
  requireMatch(
    tests,
    /^rule_files:\s*$/m,
    "PROM_TEST_RULE_FILES_MISSING",
    paths.alertTests,
  );
  requireMatch(
    tests,
    /^tests:\s*$/m,
    "PROM_TEST_CASES_MISSING",
    paths.alertTests,
  );

  for (const name of [
    "MaWallApiTargetMissing",
    "MaWallApiReadinessFailed",
    "MaWallFleetUnhealthy",
    "MaWallJobsReadinessFailed",
    "MaWallWorkerCriticalMissing",
    "MaWallJobsOldestPendingHigh",
    "MaWallSchedulerLagHigh",
    "MaWallDeadLetterPresent",
    "MaWallOutboxNotReady",
    "MaWallOutboxDeadLetterPresent",
    "MaWallOutboxStaleProcessing",
    "MaWallOutboxBacklogOld",
    "MaWallInboxDuplicateStorm",
    "MaWallPublicOrderCancellationSpike",
    "MaWallRateLimitDependencyDenied",
    "MaWallExternalWatchdogDown",
    "MaWallExternalCheckUnhealthy",
    "MaWallBackupStaleExternal",
    "MaWallSyntheticStaleExternal",
    "MaWallPostgresObservabilityBlind",
    "MaWallPostgresStorageHigh",
    "MaWallPostgresStorageCritical",
    "MaWallPostgresConnectionsHigh",
    "MaWallPostgresConnectionsCritical",
    "MaWallPostgresPoolUsageHigh",
    "MaWallPostgresPoolWaiting",
    // O pedido do marketplace parando de chegar e o unico modo de falha que
    // custa dinheiro sem produzir um unico erro: exigir teste promtool aqui
    // impede que a regra volte a nascer sem prova de que dispara.
    "MaWallIntegrationCommandBacklogOld",
    "MaWallIntegrationPollingStale",
    "MaWallIntegrationConnectionDegraded",
    "MaWallIntegrationProbeNotReady",
    // Um dead-man switch que nao dispara e pior que nenhum: ele produz
    // silencio permanente, que o destino externo leria como pipeline morto —
    // ou, se ninguem configurou a sonda, como tudo em ordem para sempre.
    watchdogAlert,
    // E o alerta que cobre o buraco do batimento: o Watchdog sai por outra URL,
    // entao ele fica verde enquanto o cano de plantao devolve 404.
    alertDeliveryAlert,
  ]) {
    invariant(
      new RegExp(`alertname:\\s*["']?${name}["']?`).test(tests),
      `PROM_TEST_ALERT_MISSING:${name}`,
      paths.alertTests,
    );
  }
  checkAlertTestAnnotations(tests, rules);
}

/**
 * As anotacoes esperadas nos testes precisam ser as MESMAS das regras.
 *
 * `promtool test rules` compara `exp_annotations` byte a byte, entao uma
 * descricao reescrita em alerts.yml sem o espelho em alerts.test.yml reprova
 * `pnpm observability:validate` no CI — e so la, porque o promtool roda em
 * Docker e nao na maquina de quem edita. Aconteceu em 02/09/2026 com
 * `MaWallFleetUnhealthy`: o contrato so conferia a PRESENCA do caso de teste.
 *
 * Conferencia estatica, por linha: as anotacoes destes arquivos sao escalares
 * de uma linha. Templates `{{ $labels.x }}` sao renderizados com os
 * `exp_labels` do proprio caso (e o que o promtool faz); qualquer outro
 * template (`release`, `$value`) fica fora da comparacao.
 */
function checkAlertTestAnnotations(tests, rules) {
  if (!rules) return;
  const unquote = (value) => value.trim().replace(/^(["'])(.*)\1$/, "$2");
  const annotationKeys = ["summary", "description", "runbook"];
  const declared = new Map();
  for (const block of rules.split(/^\s*- alert:\s*/m).slice(1)) {
    const name = unquote(block.split("\n")[0]);
    const annotations = {};
    for (const key of annotationKeys) {
      const match = block.match(new RegExp(`^\\s+${key}:\\s*(.+)$`, "m"));
      if (match) annotations[key] = unquote(match[1]);
    }
    declared.set(name, annotations);
  }
  const render = (template, labels) => {
    const rendered = template.replace(
      /\{\{\s*\$labels\.([A-Za-z0-9_]+)\s*\}\}/g,
      (_match, label) => labels.get(label) ?? "",
    );
    return rendered.includes("{{") ? null : rendered;
  };
  for (const testCase of tests.split(/^\s+- eval_time:/m).slice(1)) {
    const name = testCase.match(
      /^\s+alertname:\s*["']?([A-Za-z0-9_]+)["']?/m,
    )?.[1];
    if (!name) continue;
    const expected = declared.get(name);
    invariant(
      expected !== undefined,
      `PROM_TEST_ALERT_UNKNOWN:${name}`,
      paths.alertTests,
    );
    if (!expected) continue;
    for (const expectation of testCase.split(/^\s+- exp_labels:/m).slice(1)) {
      const labels = new Map();
      const labelsBlock = expectation.split(/^\s+exp_annotations:/m)[0];
      for (const match of labelsBlock.matchAll(
        /^\s+([A-Za-z0-9_]+):\s*(.+)$/gm,
      )) {
        labels.set(match[1], unquote(match[2]));
      }
      for (const key of annotationKeys) {
        if (expected[key] === undefined) continue;
        const rendered = render(expected[key], labels);
        if (rendered === null) continue;
        const pattern = new RegExp(`^\\s+${key}:\\s*(.+)$`, "gm");
        for (const match of expectation.matchAll(pattern)) {
          invariant(
            unquote(match[1]) === rendered,
            `PROM_TEST_ANNOTATION_DRIFT:${name}:${key}`,
            paths.alertTests,
          );
        }
      }
    }
  }
}

function checkBlackbox(config) {
  if (!config) return;
  requireMatch(
    config,
    /^modules:\s*$/m,
    "BLACKBOX_MODULES_MISSING",
    paths.blackbox,
  );
  requireMatch(
    config,
    /^\s{2}http_(?:2xx|readiness):\s*$/m,
    "BLACKBOX_HTTP_MODULE_MISSING",
    paths.blackbox,
  );
  requireMatch(
    config,
    /^\s+prober:\s*http\s*$/m,
    "BLACKBOX_HTTP_PROBER_MISSING",
    paths.blackbox,
  );
  requireMatch(
    config,
    /^\s+timeout:\s*\d+(?:ms|s)\s*$/m,
    "BLACKBOX_TIMEOUT_MISSING",
    paths.blackbox,
  );
}

function checkAlertmanager(config) {
  if (!config) return;
  requireMatch(
    config,
    /^route:\s*$/m,
    "ALERTMANAGER_ROUTE_MISSING",
    paths.alertmanager,
  );
  requireMatch(
    config,
    /^receivers:\s*$/m,
    "ALERTMANAGER_RECEIVERS_MISSING",
    paths.alertmanager,
  );
  invariant(
    !/^\s*(?:pagerduty|opsgenie|slack|victorops|sns|webex)_configs:\s*$/im.test(
      config,
    ),
    "ALERTMANAGER_EXTERNAL_PAID_RECEIVER_FORBIDDEN",
    paths.alertmanager,
  );

  checkAlertmanagerEscalation(config);
}

/**
 * Escalonamento. Um cano unico com `repeat_interval` unico tem duas falhas de
 * lado oposto e nenhuma configuracao unica as resolve: 4h e tarde demais para
 * uma violacao de isolamento entre clientes, e frequente demais para latencia
 * alta — que, repetida, ensina o plantao a ignorar a notificacao inteira, o
 * ruido apagando o sinal que importa.
 *
 * O gate afirma a ORDEM (critico repete antes de warning), nao valores
 * absolutos: a politica pode ser ajustada, a inversao nao.
 *
 * As afirmacoes de dedicacao sao ABSOLUTAS de proposito. Comparar cada rota
 * contra `route.receiver` deixa o gate a merce de quem escreve a config: basta
 * apontar a rota-pai para um receiver mudo e as duas comparacoes viram
 * vacuosas, com batimento, critico e warning colapsados num cano so — o estado
 * exato que este bloco existe para impedir.
 */
function checkAlertmanagerEscalation(config) {
  const root = yamlBlock(config, /^route:\s*$/);
  if (!root) return;

  const defaultReceiver = root.match(/^\s+receiver:\s*["']?([^\s"']+)/m)?.[1];
  const destinationsByReceiver = receiverDestinationCounts(config);
  const routesBlock = yamlBlock(root, /^\s+routes:\s*$/);
  invariant(
    Boolean(routesBlock),
    "ALERTMANAGER_ESCALATION_ROUTES_MISSING",
    paths.alertmanager,
  );
  if (!routesBlock) return;

  const routes = sequenceItems(routesBlock).map((item) => ({
    raw: item,
    receiver: item.match(/receiver:\s*["']?([^\s"']+)/)?.[1],
    repeat: durationSeconds(
      item.match(/repeat_interval:\s*["']?([0-9]+[smhd])/)?.[1],
    ),
  }));

  const declaredReceivers = new Set(
    [...config.matchAll(/^\s+-\s+name:\s*["']?([^\s"']+)["']?\s*$/gm)].map(
      (match) => match[1],
    ),
  );
  for (const route of routes) {
    invariant(
      route.receiver !== undefined && declaredReceivers.has(route.receiver),
      `ALERTMANAGER_RECEIVER_UNDEFINED:${route.receiver ?? "missing"}`,
      paths.alertmanager,
    );
  }

  // Todo receiver alcancavel por roteamento precisa ter bloco de entrega,
  // inclusive o da rota-pai. Um receiver sem `webhook_configs` e sintaxe valida
  // e entrega zero: o alerta e "tratado", some do Alertmanager e nao chega em
  // lugar nenhum. Rota-pai muda e como nao ter alerta — com a agravante de
  // parecer configurada.
  for (const name of new Set(
    [defaultReceiver, ...routes.map((route) => route.receiver)].filter(Boolean),
  )) {
    invariant(
      (destinationsByReceiver.get(name) ?? 0) > 0,
      `ALERTMANAGER_ROUTED_RECEIVER_WITHOUT_DELIVERY:${name}`,
      paths.alertmanager,
    );
  }

  // O batimento nao pode compartilhar rota com incidente: agrupado junto, ele
  // herdaria `group_interval` e sumiria por minutos sem que nada tenha morrido.
  const watchdogRoute = routes.find((route) =>
    new RegExp(`alertname\\s*=~?\\s*["']?${watchdogAlert}["']?`).test(
      route.raw,
    ),
  );
  invariant(
    Boolean(watchdogRoute),
    "ALERTMANAGER_WATCHDOG_ROUTE_MISSING",
    paths.alertmanager,
  );
  if (watchdogRoute) {
    invariant(
      watchdogRoute.receiver !== defaultReceiver,
      "ALERTMANAGER_WATCHDOG_RECEIVER_NOT_DEDICATED",
      paths.alertmanager,
    );
    // O destino externo declara uma janela de tolerancia; um batimento mais
    // lento que ela produz alarme falso todo ciclo.
    invariant(
      watchdogRoute.repeat !== undefined && watchdogRoute.repeat <= 300,
      `ALERTMANAGER_WATCHDOG_REPEAT_TOO_LONG:${watchdogRoute.repeat ?? "missing"}`,
      paths.alertmanager,
    );
  }

  const criticalRoute = routes.find((route) =>
    /severity\s*=~?\s*["']?[^"'\n]*\b(?:critical|sev0)\b/.test(route.raw),
  );
  invariant(
    Boolean(criticalRoute),
    "ALERTMANAGER_CRITICAL_ROUTE_MISSING",
    paths.alertmanager,
  );

  const warningRoute = routes.find((route) =>
    /severity\s*=~?\s*["']?[^"'\n]*\bwarning\b/.test(route.raw),
  );
  invariant(
    Boolean(warningRoute),
    "ALERTMANAGER_WARNING_ROUTE_MISSING",
    paths.alertmanager,
  );

  // Tres canos, tres destinos — afirmado sem referencia a nenhum valor que o
  // autor da config controle. Se dois deles coincidirem o escalonamento deixou
  // de existir: batimento entregue no canal critico pagina o plantao 1440 vezes
  // por dia, e warning no canal critico e o ruido que ensina a ignorar SEV0.
  const escalation = [
    watchdogRoute?.receiver,
    criticalRoute?.receiver,
    warningRoute?.receiver,
  ];
  if (escalation.every((receiver) => receiver !== undefined)) {
    invariant(
      new Set(escalation).size === 3,
      `ALERTMANAGER_ESCALATION_RECEIVERS_NOT_DISTINCT:${escalation.join(",")}`,
      paths.alertmanager,
    );
  }

  // O alerta de falha de entrega nao pode sair pelo cano que ele denuncia. Se
  // ele herdasse a rota critica, um `plantao-critico` quebrado produziria
  // exatamente o silencio que o alerta existe para quebrar. Por isso: rota
  // propria, ANTES da rota de gravidade (senao o matcher de `severity` a
  // engole), e um receiver que fala em mais de um destino ao mesmo tempo.
  const deliveryRoute = routes.find((route) =>
    new RegExp(`alertname\\s*=~?\\s*["']?${alertDeliveryAlert}["']?`).test(
      route.raw,
    ),
  );
  invariant(
    Boolean(deliveryRoute),
    "ALERTMANAGER_DELIVERY_FAILURE_ROUTE_MISSING",
    paths.alertmanager,
  );
  if (deliveryRoute) {
    const destinations =
      destinationsByReceiver.get(deliveryRoute.receiver) ?? 0;
    invariant(
      destinations >= 2,
      `ALERTMANAGER_DELIVERY_FAILURE_NOT_BROADCAST:${deliveryRoute.receiver ?? "missing"}:${destinations}`,
      paths.alertmanager,
    );
    if (criticalRoute) {
      invariant(
        routes.indexOf(deliveryRoute) < routes.indexOf(criticalRoute),
        "ALERTMANAGER_DELIVERY_FAILURE_ROUTE_AFTER_SEVERITY",
        paths.alertmanager,
      );
    }
  }

  if (criticalRoute) {
    invariant(
      criticalRoute.receiver !== undefined &&
        criticalRoute.receiver !== defaultReceiver,
      "ALERTMANAGER_CRITICAL_RECEIVER_NOT_DEDICATED",
      paths.alertmanager,
    );
    invariant(
      criticalRoute.repeat !== undefined && criticalRoute.repeat <= 3600,
      `ALERTMANAGER_CRITICAL_REPEAT_TOO_LONG:${criticalRoute.repeat ?? "missing"}`,
      paths.alertmanager,
    );
  }

  if (warningRoute) {
    invariant(
      warningRoute.repeat !== undefined && warningRoute.repeat >= 14400,
      `ALERTMANAGER_WARNING_REPEAT_TOO_SHORT:${warningRoute.repeat ?? "missing"}`,
      paths.alertmanager,
    );
  }

  if (
    criticalRoute?.repeat !== undefined &&
    warningRoute?.repeat !== undefined
  ) {
    invariant(
      criticalRoute.repeat < warningRoute.repeat,
      `ALERTMANAGER_ESCALATION_NOT_ORDERED:${criticalRoute.repeat}>=${warningRoute.repeat}`,
      paths.alertmanager,
    );
  }

  // Destino real so entra por arquivo: URL literal aqui vaza no diff e obriga
  // rebuild para rotacionar.
  for (const [, value] of config.matchAll(/^\s+-?\s*url:\s*(\S+)/gm)) {
    invariant(
      false,
      `ALERTMANAGER_WEBHOOK_URL_NOT_FROM_FILE:${value}`,
      paths.alertmanager,
    );
  }
}

/**
 * A fiacao entre `url_file` e o `secrets:` do compose. Os dois arquivos estao
 * corretos isoladamente e mesmo assim o alerta pode nao sair: `url_file` e lido
 * no ENVIO, entao um secret nao montado no servico nao quebra o boot nem o
 * `amtool check-config` (que resolve o caminho sem ler o arquivo, e em outro
 * container) — quebra a entrega, em silencio, na hora em que ela importa. No
 * batimento isso significa sonda externa alarmando para sempre; ou, se ninguem
 * a armou ainda, muda para sempre.
 *
 * Mesmo padrao dos processadores do Collector: afirmar a FIACAO, nao so a
 * definicao.
 */
function checkAlertmanagerSecretWiring(config, compose) {
  if (!config || !compose) return;

  const urlReferenced = new Set(
    [...config.matchAll(/url_file:\s*\/run\/secrets\/([A-Za-z0-9_.-]+)/g)].map(
      (match) => match[1],
    ),
  );
  const credentialReferences = [
    ...config.matchAll(
      /credentials_file:\s*\/run\/secrets\/([A-Za-z0-9_.-]+)/g,
    ),
  ].map((match) => match[1]);
  const referenced = new Set([...urlReferenced, ...credentialReferences]);
  invariant(
    urlReferenced.size > 0,
    "ALERTMANAGER_NO_SECRET_BACKED_DESTINATION",
    paths.alertmanager,
  );
  const webhookCount = [
    ...config.matchAll(/^\s+-\s+send_resolved:\s*(?:true|false)\s*$/gm),
  ].length;
  invariant(
    credentialReferences.length === webhookCount &&
      credentialReferences.every((name) => name === "watchdog_ingest_token"),
    `ALERTMANAGER_WATCHDOG_AUTH_INCOMPLETE:${credentialReferences.length}/${webhookCount}`,
    paths.alertmanager,
  );

  const service = yamlBlock(compose, /^\s{2}alertmanager:\s*$/);
  invariant(
    Boolean(service),
    "COMPOSE_ALERTMANAGER_SERVICE_MISSING",
    paths.compose,
  );
  const mountBlock = service ? yamlBlock(service, /^\s{4}secrets:\s*$/) : null;
  const mounted = new Set(
    mountBlock
      ? [
          ...mountBlock.matchAll(/^\s+-\s*["']?([A-Za-z0-9_.-]+)["']?\s*$/gm),
        ].map((match) => match[1])
      : [],
  );

  const declaredBlock = yamlBlock(compose, /^secrets:\s*$/);
  const declared = new Map(
    declaredBlock
      ? [
          ...declaredBlock.matchAll(
            /^\s{2}([A-Za-z0-9_.-]+):\s*\r?\n\s+file:\s*(\S+)\s*$/gm,
          ),
        ].map((match) => [match[1], match[2]])
      : [],
  );

  for (const name of [...referenced].sort()) {
    invariant(
      mounted.has(name),
      `ALERTMANAGER_SECRET_NOT_MOUNTED:${name}`,
      paths.compose,
    );
    invariant(
      declared.has(name),
      `ALERTMANAGER_SECRET_NOT_DECLARED:${name}`,
      paths.compose,
    );

    // O caminho default do `${VAR:-...}` precisa existir no repositorio, senao
    // `docker compose up` morre no primeiro boot de quem clonou — e o unico
    // jeito de descobrir e tentando.
    const fallback = declared
      .get(name)
      ?.match(/^\$\{[A-Za-z0-9_]+:-([^}]+)\}$/)?.[1];
    if (!fallback) continue;
    invariant(
      existsSync(resolve(observabilityRoot, fallback)),
      `ALERTMANAGER_SECRET_PLACEHOLDER_MISSING:${name}:${fallback}`,
      paths.compose,
    );
  }

  const prometheusService = yamlBlock(compose, /^\s{2}prometheus:\s*$/);
  const prometheusSecrets = prometheusService
    ? yamlBlock(prometheusService, /^\s{4}secrets:\s*$/)
    : null;
  invariant(
    Boolean(
      prometheusSecrets &&
      /^\s+-\s*watchdog_ingest_token\s*$/m.test(prometheusSecrets),
    ),
    "PROMETHEUS_WATCHDOG_SECRET_NOT_MOUNTED",
    paths.compose,
  );
}

function checkTempo(config) {
  if (!config) return;
  requireMatch(config, /^storage:\s*$/m, "TEMPO_STORAGE_MISSING", paths.tempo);
  requireMatch(
    config,
    /^\s+trace:\s*$/m,
    "TEMPO_TRACE_STORAGE_MISSING",
    paths.tempo,
  );
  requireMatch(
    config,
    /^\s+backend:\s*local\s*$/m,
    "TEMPO_MUST_USE_LOCAL_STORAGE",
    paths.tempo,
  );
  requireMatch(
    config,
    /^\s+block_retention:\s*\d+(?:m|h)\s*$/m,
    "TEMPO_RETENTION_MISSING",
    paths.tempo,
  );
}

function checkGrafana(content) {
  const datasources = content.get("grafanaDatasources");
  if (datasources) {
    requireMatch(
      datasources,
      /type:\s*prometheus/i,
      "GRAFANA_PROMETHEUS_MISSING",
      paths.grafanaDatasources,
    );
    requireMatch(
      datasources,
      /type:\s*tempo/i,
      "GRAFANA_TEMPO_MISSING",
      paths.grafanaDatasources,
    );
    requireMatch(
      datasources,
      /isDefault:\s*true/i,
      "GRAFANA_DEFAULT_DATASOURCE_MISSING",
      paths.grafanaDatasources,
    );
  }

  const provisioning = content.get("grafanaProvisioning");
  if (provisioning) {
    requireMatch(
      provisioning,
      /^providers:\s*$/m,
      "GRAFANA_PROVIDER_MISSING",
      paths.grafanaProvisioning,
    );
    requireMatch(
      provisioning,
      /\/var\/lib\/grafana\/dashboards/,
      "GRAFANA_DASHBOARD_PATH_INVALID",
      paths.grafanaProvisioning,
    );
  }

  const serialized = content.get("grafanaDashboard");
  if (!serialized) return;
  let dashboard;
  try {
    dashboard = JSON.parse(serialized);
  } catch {
    invariant(false, "GRAFANA_DASHBOARD_JSON_INVALID", paths.grafanaDashboard);
    return;
  }

  invariant(
    typeof dashboard.uid === "string" && dashboard.uid.length > 0,
    "GRAFANA_UID_MISSING",
    paths.grafanaDashboard,
  );
  invariant(
    typeof dashboard.title === "string" && dashboard.title.length > 0,
    "GRAFANA_TITLE_MISSING",
    paths.grafanaDashboard,
  );
  invariant(
    countPanels(dashboard.panels) >= 6,
    "GRAFANA_PANELS_INCOMPLETE",
    paths.grafanaDashboard,
  );

  for (const metric of [
    "restaurant_os_http_requests_total",
    "restaurant_os_http_request_duration_seconds",
    "restaurant_os_public_order_tickets_total",
    "restaurant_os_rate_limit_dependency_denied_total",
    "mawall_external_check_healthy",
    "mawall_external_check_age_seconds",
    "mawall_backup_age_seconds",
    "mawall_synthetic_last_success_age_seconds",
    "restaurant_os_postgres_database_size_bytes",
    "restaurant_os_postgres_storage_usage_ratio",
    "restaurant_os_postgres_connection_usage_ratio",
    "restaurant_os_postgres_pool_waiting_requests",
    "restaurant_os_dependency_ready",
    "restaurant_os_background_jobs_ready",
    "restaurant_os_background_jobs_workers_active",
    "restaurant_os_background_jobs_dead_letter_jobs",
    "restaurant_os_outbox_enabled",
    "restaurant_os_outbox_ready",
    "restaurant_os_outbox_snapshot_age_seconds",
    "restaurant_os_outbox_events",
    "restaurant_os_outbox_oldest_unpublished_age_seconds",
    "restaurant_os_outbox_stale_processing_events",
    "probe_success",
    "up",
  ]) {
    invariant(
      serialized.includes(metric),
      `GRAFANA_SIGNAL_MISSING:${metric}`,
      paths.grafanaDashboard,
    );
  }
}

function checkRunbooks(content) {
  const incident = content.get("incidentRunbook");
  if (incident) {
    for (const marker of [
      "SEV0",
      "SEV1",
      "SEV2",
      "SEV3",
      "Incident Commander",
      "AUTOPILOT_ENABLED=false",
      "postmortem",
    ]) {
      invariant(
        incident.toLowerCase().includes(marker.toLowerCase()),
        `INCIDENT_RUNBOOK_MARKER_MISSING:${marker}`,
        paths.incidentRunbook,
      );
    }
    for (const alertName of [...requiredAlerts, watchdogAlert]) {
      invariant(
        new RegExp(`^### ${alertName}\\s*$`, "m").test(incident),
        `INCIDENT_RUNBOOK_ALERT_ANCHOR_MISSING:${alertName}`,
        paths.incidentRunbook,
      );
    }

    // O Watchdog e o unico alerta cuja interpretacao mora FORA do MaWall: se o
    // runbook nao disser que a ausencia e o alarme, o destino externo trata o
    // batimento como ruido e silencia justamente a sonda do pipeline.
    for (const marker of ["heartbeat", "ausência", "sonda externa"]) {
      invariant(
        incident.toLowerCase().includes(marker.toLowerCase()),
        `WATCHDOG_INTERPRETATION_UNDOCUMENTED:${marker}`,
        paths.incidentRunbook,
      );
    }
  }

  const observability = content.get("observabilityRunbook");
  if (observability) {
    for (const marker of [
      "docker compose",
      "promtool",
      "OTEL_ENABLED",
      "METRICS_TOKEN",
      "127.0.0.1",
    ]) {
      invariant(
        observability.toLowerCase().includes(marker.toLowerCase()),
        `OBSERVABILITY_RUNBOOK_MARKER_MISSING:${marker}`,
        paths.observabilityRunbook,
      );
    }
  }

  const watchdog = content.get("watchdogRunbook");
  if (watchdog) {
    for (const marker of [
      "WATCHDOG_ACTIVATION",
      "WATCHDOG_INGEST_TOKEN",
      "POST /heartbeat",
      "POST /alerts",
      "GET /metrics",
      "Cloudflare",
      "synthetic-monitor",
    ]) {
      invariant(
        watchdog.toLowerCase().includes(marker.toLowerCase()),
        `WATCHDOG_RUNBOOK_MARKER_MISSING:${marker}`,
        paths.watchdogRunbook,
      );
    }
  }
}

async function checkSecretHygiene() {
  let filePaths;
  try {
    filePaths = await walk(observabilityRoot);
  } catch (error) {
    if (error?.code === "ENOENT") return;
    throw error;
  }

  for (const filePath of filePaths) {
    const content = await readFile(filePath, "utf8");
    const displayPath = relative(root, filePath).replaceAll("\\", "/");
    if (displayPath.includes("/secrets/")) {
      invariant(
        filePath.endsWith(".dev") &&
          /(?:not-for-shared-use|change-before-shared-use)/i.test(content) &&
          content.trim().length <= 128,
        "SECRET_PLACEHOLDER_NOT_EXPLICITLY_LOCAL",
        displayPath,
      );
    }
    invariant(
      !/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(content),
      "PRIVATE_KEY_FORBIDDEN",
      displayPath,
    );
    invariant(
      !/[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/\s@]+@/i.test(content),
      "URL_CREDENTIALS_FORBIDDEN",
      displayPath,
    );
    invariant(
      !/Bearer[ \t]+(?!\$\{|<|REDACTED\b)[A-Za-z0-9._~+/-]{16,}/i.test(content),
      "LITERAL_BEARER_TOKEN_FORBIDDEN",
      displayPath,
    );

    content.split(/\r?\n/).forEach((line, index) => {
      const assignment = line.match(
        /^\s*(?:-\s*)?["']?([A-Za-z0-9_.-]*(?:password|passwd|token|secret|api[-_]?key|authorization)[A-Za-z0-9_.-]*)["']?\s*[:=]\s*(.+?)\s*$/i,
      );
      if (!assignment) return;
      const [, key, rawValue] = assignment;
      invariant(
        safeSecretValue(key, rawValue),
        `LITERAL_SECRET_FORBIDDEN:${key}:line-${index + 1}`,
        displayPath,
      );
    });
  }
}

function composePublishedPorts(compose) {
  const ports = [];
  const lines = compose.split(/\r?\n/);
  let portsIndent = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = line.length - line.trimStart().length;

    if (/^ports:\s*$/.test(trimmed)) {
      portsIndent = indent;
      continue;
    }
    if (portsIndent === null) continue;
    if (indent <= portsIndent) {
      portsIndent = null;
      continue;
    }

    const match = trimmed.match(/^-\s*["']?([^\s"']+)["']?\s*$/);
    if (match) ports.push(match[1]);
  }
  return ports;
}

/**
 * Recorta o bloco YAML cuja linha de cabecalho casa com `header`, ate a
 * primeira linha de indentacao menor ou igual. Sem dependencia nova: o gate
 * roda na raiz do repositorio, onde nao ha `node_modules` garantido.
 */
function yamlBlock(content, header) {
  const lines = content.split(/\r?\n/);
  const start = lines.findIndex((line) => header.test(line));
  if (start < 0) return null;

  const baseIndent = lines[start].length - lines[start].trimStart().length;
  const block = [lines[start]];
  for (let index = start + 1; index < lines.length; index += 1) {
    const line = lines[index];
    if (!line.trim()) {
      block.push(line);
      continue;
    }
    if (line.length - line.trimStart().length <= baseIndent) break;
    block.push(line);
  }
  return block.join("\n");
}

/** Itens de uma sequencia YAML, cada um com suas linhas filhas. */
function sequenceItems(block) {
  const items = [];
  let current = null;
  let itemIndent = null;

  for (const line of block.split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith("#")) {
      if (current) current.push(line);
      continue;
    }
    const indent = line.length - line.trimStart().length;
    const isItem = /^\s*-\s/.test(line);

    if (isItem && (itemIndent === null || indent === itemIndent)) {
      itemIndent ??= indent;
      if (current) items.push(current.join("\n"));
      current = [line];
      continue;
    }
    if (current && indent > itemIndent) current.push(line);
  }
  if (current) items.push(current.join("\n"));
  return items;
}

/**
 * Quantos destinos cada receiver tem de fato. Conta `url_file`, nao a presenca
 * de `webhook_configs:`, porque um `webhook_configs:` vazio tambem entrega zero.
 */
function receiverDestinationCounts(config) {
  const counts = new Map();
  const block = yamlBlock(config, /^receivers:\s*$/);
  if (!block) return counts;

  for (const item of sequenceItems(block)) {
    const name = item.match(/^\s*-\s*name:\s*["']?([^\s"']+)/m)?.[1];
    if (!name) continue;
    counts.set(name, [...item.matchAll(/^\s+-?\s*url_file:\s*\S+/gm)].length);
  }
  return counts;
}

/** Pares `- key: X` / `action: delete` de um bloco de processador. */
function deletedAttributeKeys(block) {
  const keys = new Set();
  for (const [, key] of block.matchAll(
    /-\s+key:\s*["']?([^\s"']+)["']?\s*\r?\n\s+action:\s+delete\b/g,
  )) {
    keys.add(key);
  }
  return keys;
}

function durationSeconds(value) {
  if (!value) return undefined;
  const match = value.match(/^(\d+)([smhd])$/);
  if (!match) return undefined;
  const scale = { s: 1, m: 60, h: 3600, d: 86400 }[match[2]];
  return Number(match[1]) * scale;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

function alertBlocks(rules) {
  const starts = [
    ...rules.matchAll(/^\s*-\s*alert:\s*["']?([^\s"']+)["']?\s*$/gm),
  ];
  const result = new Map();
  starts.forEach((start, index) => {
    const end = starts[index + 1]?.index ?? rules.length;
    result.set(start[1], rules.slice(start.index, end));
  });
  return result;
}

function handlesMissingSeries(block) {
  return /\babsent\s*\(/.test(block) || /\bor\s+vector\(0\)/.test(block);
}

function countPanels(panels) {
  if (!Array.isArray(panels)) return 0;
  return panels.reduce(
    (total, panel) => total + 1 + countPanels(panel?.panels),
    0,
  );
}

function safeSecretValue(key, rawValue) {
  let value = rawValue.replace(/\s+#.*$/, "").trim();
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    value = value.slice(1, -1).trim();
  }

  if (["", "null", "~", "true", "false", "REDACTED"].includes(value)) {
    return true;
  }
  if (/^<[^>]+>$/.test(value)) return true;
  if (
    key.toLowerCase().endsWith("file") &&
    /^@@(?:METRICS_TOKEN_FILE|WATCHDOG_TOKEN_FILE|REMOTE_WRITE_USERNAME_FILE|REMOTE_WRITE_PASSWORD_FILE)@@$/.test(
      value,
    )
  ) {
    return true;
  }
  if (key.toLowerCase().endsWith("file") && value.startsWith("/")) return true;
  if (value.startsWith("/run/secrets/")) return true;
  if (/\$\{[^}]*:-/.test(value)) return false;

  const references = value.match(/\$\{[A-Z][A-Z0-9_]*(?::\?[^}]*)?\}/g) ?? [];
  if (references.length === 0) return false;
  const remaining = references
    .reduce((text, reference) => text.replace(reference, ""), value)
    .replace(/\bBearer\b/gi, "")
    .replace(/[\s,;:[\]{}()"']+/g, "");
  return remaining.length === 0;
}

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const result = [];
  for (const entry of entries) {
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) result.push(...(await walk(path)));
    else if (entry.isFile()) result.push(path);
  }
  return result;
}

function requireMatch(content, pattern, code, path) {
  invariant(pattern.test(content), code, path);
}

function invariant(condition, code, path) {
  if (!condition) failures.push(`${code}:${path}`);
}
