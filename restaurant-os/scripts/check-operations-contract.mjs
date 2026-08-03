import { readFile, readdir } from "node:fs/promises";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const observabilityRoot = resolve(root, "deploy/observability");

const paths = {
  compose: "deploy/observability/compose.yml",
  collector: "deploy/observability/otel-collector/config.yaml",
  prometheus: "deploy/observability/prometheus/prometheus.yml",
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
  workspace: "pnpm-workspace.yaml",
  kafkaPatch: "patches/kafkajs@2.2.4.patch",
};

const requiredAlerts = [
  "MaWallApiTargetMissing",
  "MaWallApiReadinessFailed",
  "MaWallJobsReadinessFailed",
  "MaWallWorkerMissing",
  "MaWallWorkerLaneMissing",
  "MaWallJobsSnapshotStale",
  "MaWallDeadLetterPresent",
  "MaWallOutboxNotReady",
  "MaWallOutboxDeadLetterPresent",
  "MaWallOutboxStaleProcessing",
  "MaWallOutboxBacklogOld",
  "MaWallHttpLatencyP95High",
  "MaWallHttpErrorRateHigh",
  "MaWallTelemetryTargetMissing",
  "MaWallIntegrationCommandBacklogOld",
  "MaWallIntegrationPollingStale",
  "MaWallIntegrationConnectionDegraded",
  "MaWallIntegrationProbeNotReady",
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
checkAlertRules(files.get("alertRules"));
checkAlertTests(files.get("alertTests"));
checkBlackbox(files.get("blackbox"));
checkAlertmanager(files.get("alertmanager"));
checkTempo(files.get("tempo"));
checkGrafana(files);
checkRunbooks(files);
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
    "Operations contract passed: pinned local stack, tested alerts, dashboards, runbooks, Kafka runtime patch and secret hygiene",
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
}

function checkAlertTests(tests) {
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
    "MaWallJobsReadinessFailed",
    "MaWallDeadLetterPresent",
    "MaWallOutboxNotReady",
    "MaWallOutboxDeadLetterPresent",
    "MaWallOutboxStaleProcessing",
    "MaWallOutboxBacklogOld",
    // O pedido do marketplace parando de chegar e o unico modo de falha que
    // custa dinheiro sem produzir um unico erro: exigir teste promtool aqui
    // impede que a regra volte a nascer sem prova de que dispara.
    "MaWallIntegrationCommandBacklogOld",
    "MaWallIntegrationPollingStale",
    "MaWallIntegrationConnectionDegraded",
    "MaWallIntegrationProbeNotReady",
  ]) {
    invariant(
      new RegExp(`alertname:\\s*["']?${name}["']?`).test(tests),
      `PROM_TEST_ALERT_MISSING:${name}`,
      paths.alertTests,
    );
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
    for (const alertName of requiredAlerts) {
      invariant(
        new RegExp(`^### ${alertName}\\s*$`, "m").test(incident),
        `INCIDENT_RUNBOOK_ALERT_ANCHOR_MISSING:${alertName}`,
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
