import { recordObservation, writeState } from "./alerts.mjs";
import { authorized } from "./auth.mjs";

const HEARTBEAT_KEYS = Object.freeze([
  "code",
  "environment",
  "observedAt",
  "releaseSha",
  "source",
  "stage",
  "status",
]);
const HEARTBEAT_SOURCES = new Set(["synthetic-monitor", "alertmanager"]);
const HEARTBEAT_STAGES = new Set([
  "state-recovery",
  "submit",
  "replay",
  "tracking",
  "cancel",
]);
const ALERTMANAGER_TOP_LEVEL_KEYS = new Set([
  "version",
  "groupKey",
  "truncatedAlerts",
  "status",
  "receiver",
  "groupLabels",
  "commonLabels",
  "commonAnnotations",
  "externalURL",
  "alerts",
]);
const ALERT_KEYS = new Set([
  "status",
  "labels",
  "annotations",
  "startsAt",
  "endsAt",
  "generatorURL",
  "fingerprint",
]);
const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/u;
const SAFE_CHECK = /^[a-z][a-z0-9-]{0,63}$/u;
const SAFE_ALERT_NAME = /^[A-Za-z][A-Za-z0-9_:-]{0,63}$/u;
const SHA_40 = /^[a-f0-9]{40}$/u;
const ALERTMANAGER_SEVERITIES = new Map([
  ["critical", "SEV1"],
  ["sev0", "SEV1"],
  ["sev1", "SEV1"],
  ["warning", "SEV2"],
  ["sev2", "SEV2"],
  ["info", "SEV3"],
  ["sev3", "SEV3"],
  ["none", undefined],
]);
const ALERTMANAGER_RECEIVERS = new Set([
  "mawall-watchdog",
  "plantao-webhook",
  "plantao-critico",
  "heartbeat-watchdog",
  "entrega-degradada",
]);
const SENSITIVE_LABEL =
  /(?:authorization|password|secret|token|phone|email|address|customer|qr)/iu;

export async function handleHeartbeat(
  request,
  config,
  { now = new Date(), fetcher = fetch } = {},
) {
  if (!authorized(request, config.ingestToken))
    return response(401, "UNAUTHORIZED");
  let payload;
  try {
    payload = await readJson(request, 8 * 1_024);
    validateHeartbeat(payload, config, now);
  } catch (error) {
    return response(
      error.code === "PAYLOAD_TOO_LARGE" ? 413 : 400,
      "INVALID_PAYLOAD",
    );
  }

  const receivedAt = now.toISOString();
  await writeHeartbeat(config, payload, receivedAt);
  try {
    await recordObservation(
      config,
      {
        check: payload.source,
        ok: payload.status === "healthy",
        observedAt: payload.observedAt,
        code: payload.status === "failed" ? payload.code : undefined,
        immediate: payload.status === "failed",
        releaseSha: payload.releaseSha,
      },
      { fetcher },
    );
    await recordObservation(
      config,
      {
        check: `deadman-${payload.source}`,
        ok: true,
        observedAt: receivedAt,
        releaseSha: payload.releaseSha,
      },
      { fetcher },
    );
  } catch {
    return response(502, "RECEIVER_DELIVERY_FAILED");
  }
  return response(202, "ACCEPTED");
}

export async function handleAlertmanager(
  request,
  config,
  { now = new Date(), fetcher = fetch } = {},
) {
  if (!authorized(request, config.ingestToken))
    return response(401, "UNAUTHORIZED");
  let payload;
  try {
    payload = await readJson(request, 64 * 1_024);
    validateAlertmanagerEnvelope(payload, config);
  } catch (error) {
    return response(
      error.code === "PAYLOAD_TOO_LARGE" ? 413 : 400,
      "INVALID_PAYLOAD",
    );
  }

  const receivedAt = now.toISOString();
  try {
    for (const alert of payload.alerts) {
      // The always-firing Watchdog is a pipeline heartbeat, not an incident.
      // Validating and accepting it refreshes the Alertmanager deadman below;
      // forwarding it would page a human precisely because everything works.
      if (alert.labels.alertname === "Watchdog") continue;
      const normalized = normalizeAlertmanagerAlert(alert, config, receivedAt);
      await recordObservation(config, normalized, { fetcher });
    }
    await writeHeartbeat(
      config,
      {
        source: "alertmanager",
        environment: config.environment,
        observedAt: receivedAt,
        status: "healthy",
      },
      receivedAt,
    );
    await recordObservation(
      config,
      {
        check: "deadman-alertmanager",
        ok: true,
        observedAt: receivedAt,
      },
      { fetcher },
    );
  } catch {
    await writeHeartbeat(
      config,
      {
        source: "alertmanager",
        environment: config.environment,
        observedAt: receivedAt,
        status: "failed",
        code: "RECEIVER_DELIVERY_FAILED",
      },
      receivedAt,
    );
    return response(502, "RECEIVER_DELIVERY_FAILED");
  }
  return response(202, "ACCEPTED");
}

export function validateHeartbeat(value, config, now) {
  if (!isRecord(value) || !onlyAllowedKeys(value, HEARTBEAT_KEYS)) {
    throw invalid();
  }
  if (
    !HEARTBEAT_SOURCES.has(value.source) ||
    value.environment !== config.environment ||
    !new Set(["healthy", "failed"]).has(value.status) ||
    !isInstant(value.observedAt) ||
    Math.abs(now.getTime() - Date.parse(value.observedAt)) >
      25 * 60 * 60 * 1_000 ||
    (value.releaseSha !== undefined && !SHA_40.test(value.releaseSha)) ||
    (value.stage !== undefined &&
      (value.source !== "synthetic-monitor" ||
        !HEARTBEAT_STAGES.has(value.stage))) ||
    (value.status === "failed" && !SAFE_CODE.test(value.code ?? "")) ||
    (value.status === "healthy" && value.code !== undefined)
  ) {
    throw invalid();
  }
  return value;
}

export function validateAlertmanagerEnvelope(value, config) {
  if (
    !isRecord(value) ||
    !Object.keys(value).every((key) => ALERTMANAGER_TOP_LEVEL_KEYS.has(key)) ||
    value.version !== "4" ||
    !ALERTMANAGER_RECEIVERS.has(value.receiver) ||
    !new Set(["firing", "resolved"]).has(value.status) ||
    !boundedString(value.groupKey, 1_024) ||
    !Number.isSafeInteger(value.truncatedAlerts) ||
    value.truncatedAlerts < 0 ||
    value.truncatedAlerts > 1_000 ||
    !validLabelMap(value.groupLabels) ||
    !validLabelMap(value.commonLabels) ||
    !validAnnotationMap(value.commonAnnotations) ||
    !boundedString(value.externalURL, 2_048) ||
    !Array.isArray(value.alerts) ||
    value.alerts.length < 1 ||
    value.alerts.length > 20
  ) {
    throw invalid();
  }
  for (const alert of value.alerts) {
    if (
      !isRecord(alert) ||
      !Object.keys(alert).every((key) => ALERT_KEYS.has(key)) ||
      !new Set(["firing", "resolved"]).has(alert.status) ||
      alert.status !== value.status ||
      !validLabelMap(alert.labels) ||
      !SAFE_ALERT_NAME.test(alert.labels.alertname ?? "") ||
      alert.labels.environment !== config.environment ||
      Object.keys(alert.labels).some((key) => SENSITIVE_LABEL.test(key)) ||
      !validAnnotationMap(alert.annotations) ||
      !isInstant(alert.startsAt) ||
      !isInstant(alert.endsAt) ||
      !boundedString(alert.generatorURL, 2_048) ||
      !/^[a-f0-9]{1,128}$/u.test(alert.fingerprint ?? "") ||
      (alert.labels.severity !== undefined &&
        !ALERTMANAGER_SEVERITIES.has(
          String(alert.labels.severity).toLowerCase(),
        )) ||
      (alert.labels.code !== undefined && !SAFE_CODE.test(alert.labels.code)) ||
      (alert.labels.release_sha !== undefined &&
        !SHA_40.test(alert.labels.release_sha))
    ) {
      throw invalid();
    }
  }
  for (const labels of [value.groupLabels, value.commonLabels]) {
    if (Object.keys(labels).some((key) => SENSITIVE_LABEL.test(key))) {
      throw invalid();
    }
  }
  return value;
}

function normalizeAlertmanagerAlert(alert, config, observedAt) {
  const labels = alert.labels;
  const check = SAFE_CHECK.test(labels.check ?? "")
    ? labels.check
    : `am-${labels.alertname
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, "-")
        .replace(/^-+|-+$/gu, "")}`.slice(0, 64);
  return {
    check,
    ok: alert.status === "resolved",
    observedAt,
    code:
      alert.status === "firing"
        ? (labels.code ?? "ALERTMANAGER_FIRING")
        : undefined,
    immediate: alert.status === "firing",
    severity: labels.severity
      ? ALERTMANAGER_SEVERITIES.get(labels.severity.toLowerCase())
      : undefined,
    releaseSha: labels.release_sha,
  };
}

async function writeHeartbeat(config, payload, receivedAt) {
  const value = {
    version: 1,
    source: payload.source,
    receivedAt,
    observedAt: payload.observedAt,
    status: payload.status,
    releaseSha: payload.releaseSha ?? null,
    code: payload.code ?? null,
    stage: payload.stage ?? null,
  };
  await writeState(
    config.state,
    `heartbeat:${config.environment}:${payload.source}`,
    value,
  );
  if (payload.source === "synthetic-monitor" && payload.status === "healthy") {
    await config.state.put(
      `metric:${config.environment}:synthetic-last-success-at`,
      payload.observedAt,
    );
  }
}

async function readJson(request, maxBytes) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    const error = new Error("PAYLOAD_TOO_LARGE");
    error.code = "PAYLOAD_TOO_LARGE";
    throw error;
  }
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > maxBytes) {
    const error = new Error("PAYLOAD_TOO_LARGE");
    error.code = "PAYLOAD_TOO_LARGE";
    throw error;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw invalid();
  }
}

function response(status, code) {
  return Response.json(
    { code },
    {
      status,
      headers: {
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    },
  );
}

function invalid() {
  const error = new Error("INVALID_PAYLOAD");
  error.code = "INVALID_PAYLOAD";
  return error;
}

function onlyAllowedKeys(value, allowed) {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function validLabelMap(value) {
  return (
    isRecord(value) &&
    Object.keys(value).length <= 32 &&
    Object.entries(value).every(
      ([key, entry]) =>
        /^[A-Za-z_][A-Za-z0-9_]{0,63}$/u.test(key) && boundedString(entry, 256),
    )
  );
}

function validAnnotationMap(value) {
  return (
    isRecord(value) &&
    Object.keys(value).length <= 20 &&
    Object.entries(value).every(
      ([key, entry]) =>
        /^[A-Za-z_][A-Za-z0-9_]{0,63}$/u.test(key) &&
        boundedString(entry, 4_096),
    )
  );
}

function boundedString(value, maximum) {
  return (
    typeof value === "string" &&
    value.length <= maximum &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)
  );
}

function isInstant(value) {
  return (
    typeof value === "string" &&
    /(?:Z|[+-]\d{2}:\d{2})$/u.test(value) &&
    Number.isFinite(Date.parse(value))
  );
}

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
