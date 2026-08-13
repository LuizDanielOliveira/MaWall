const STATE_VERSION = 1;
const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/u;
const SAFE_CHECK = /^[a-z][a-z0-9-]{0,63}$/u;
const SHA_40 = /^[a-f0-9]{40}$/u;
const SAFE_DEPLOYMENT_ID = /^[A-Za-z0-9._:-]{1,80}$/u;

export async function recordObservation(
  config,
  observation,
  { fetcher = fetch } = {},
) {
  const normalized = normalizeObservation(config, observation);
  const key = stateKey(config.environment, normalized.check);
  const previous = await readState(config.state, key);

  if (normalized.ok) {
    if (previous?.phase === "alerting") {
      const recovery = buildAlert(config, {
        ...normalized,
        severity: "SEV3",
        code: "RECOVERED",
        firstFailureAt: previous.firstFailureAt,
        consecutiveFailures: 0,
        releaseSha: normalized.releaseSha ?? previous.releaseSha,
        deploymentId: normalized.deploymentId ?? previous.deploymentId,
      });
      await deliverAlert(config, recovery, { fetcher });
    }
    const healthy = {
      version: STATE_VERSION,
      phase: "healthy",
      consecutiveFailures: 0,
      firstFailureAt: null,
      lastObservedAt: normalized.observedAt,
      lastAlertAt: previous?.lastAlertAt ?? null,
      code: "OK",
      releaseSha: normalized.releaseSha ?? previous?.releaseSha ?? null,
      deploymentId: normalized.deploymentId ?? previous?.deploymentId ?? null,
    };
    await writeState(config.state, key, healthy);
    return { alerted: false, recovered: previous?.phase === "alerting" };
  }

  const consecutiveFailures =
    previous?.phase === "healthy" || !previous
      ? 1
      : Math.min(previous.consecutiveFailures + 1, 1_000_000);
  const firstFailureAt =
    previous?.phase === "failing" || previous?.phase === "alerting"
      ? previous.firstFailureAt
      : normalized.observedAt;
  const shouldAlert = normalized.immediate || consecutiveFailures >= 2;

  if (previous?.phase === "alerting") {
    await writeState(config.state, key, {
      ...previous,
      consecutiveFailures,
      lastObservedAt: normalized.observedAt,
      code: normalized.code,
      releaseSha: normalized.releaseSha ?? previous.releaseSha,
      deploymentId: normalized.deploymentId ?? previous.deploymentId,
    });
    return { alerted: false, recovered: false, deduplicated: true };
  }

  if (shouldAlert) {
    const alert = buildAlert(config, {
      ...normalized,
      severity: normalized.severity ?? severityFor(normalized),
      firstFailureAt,
      consecutiveFailures,
    });
    // Persist `alerting` only after a successful delivery. A broken receiver
    // must not burn the dedupe key and turn the next attempt into a false no-op.
    await deliverAlert(config, alert, { fetcher });
    await writeState(config.state, key, {
      version: STATE_VERSION,
      phase: "alerting",
      consecutiveFailures,
      firstFailureAt,
      lastObservedAt: normalized.observedAt,
      lastAlertAt: normalized.observedAt,
      code: normalized.code,
      releaseSha: normalized.releaseSha ?? null,
      deploymentId: normalized.deploymentId ?? null,
    });
    return { alerted: true, recovered: false };
  }

  await writeState(config.state, key, {
    version: STATE_VERSION,
    phase: "failing",
    consecutiveFailures,
    firstFailureAt,
    lastObservedAt: normalized.observedAt,
    lastAlertAt: previous?.lastAlertAt ?? null,
    code: normalized.code,
    releaseSha: normalized.releaseSha ?? previous?.releaseSha ?? null,
    deploymentId: normalized.deploymentId ?? previous?.deploymentId ?? null,
  });
  return { alerted: false, recovered: false };
}

export async function deliverAlert(config, alert, { fetcher = fetch } = {}) {
  const serialized = `${JSON.stringify(alert)}\n`;
  let response;
  let channel;
  try {
    if (config.alertChannel.kind === "discord") {
      channel = "discord";
      response = await fetcher(config.alertChannel.url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: serialized.trim() }),
        redirect: "error",
        signal: AbortSignal.timeout(config.requestTimeoutMs),
      });
    } else {
      channel = "telegram";
      response = await fetcher(
        `https://api.telegram.org/bot${config.alertChannel.token}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: config.alertChannel.chatId,
            text: serialized.trim(),
            disable_web_page_preview: true,
          }),
          redirect: "error",
          signal: AbortSignal.timeout(config.requestTimeoutMs),
        },
      );
    }
  } catch {
    await writeDelivery(config, alert, channel ?? "unknown", {
      status: "failed",
      code: "RECEIVER_NETWORK_ERROR",
    });
    throw new Error("RECEIVER_DELIVERY_FAILED");
  }

  await writeDelivery(config, alert, channel, {
    status: response.ok ? "delivered" : "failed",
    code: response.ok ? "DELIVERED" : "RECEIVER_HTTP_ERROR",
  });
  if (!response.ok) {
    throw new Error("RECEIVER_DELIVERY_FAILED");
  }
}

async function writeDelivery(config, alert, channel, result) {
  await writeState(config.state, `delivery:${config.environment}:latest`, {
    version: STATE_VERSION,
    observedAt: alert.observedAt,
    status: result.status,
    channel,
    code: result.code,
  });
}

export function buildAlert(config, value) {
  const alert = {
    severity: value.severity,
    environment: config.environment,
    check: value.check,
    observedAt: value.observedAt,
    releaseSha: value.releaseSha ? value.releaseSha.slice(0, 12) : null,
    code: value.code,
    firstFailureAt: value.firstFailureAt,
    consecutiveFailures: value.consecutiveFailures,
    runbook: "observability-watchdog",
  };
  return Object.freeze(alert);
}

export function stateKey(environment, check) {
  return `check:${environment}:${check}`;
}

export async function readState(kv, key) {
  const value = await kv.get(key, "json");
  if (!isValidState(value)) return null;
  return value;
}

export async function writeState(kv, key, value) {
  await kv.put(key, JSON.stringify(value));
}

function normalizeObservation(config, observation) {
  if (!SAFE_CHECK.test(observation.check ?? "")) {
    throw new Error("OBSERVATION_CHECK_INVALID");
  }
  if (!isInstant(observation.observedAt)) {
    throw new Error("OBSERVATION_TIME_INVALID");
  }
  if (observation.ok) {
    return {
      check: observation.check,
      ok: true,
      observedAt: observation.observedAt,
      releaseSha: safeSha(observation.releaseSha),
      deploymentId: safeDeploymentId(observation.deploymentId),
    };
  }
  if (!SAFE_CODE.test(observation.code ?? "")) {
    throw new Error("OBSERVATION_CODE_INVALID");
  }
  if (
    observation.severity !== undefined &&
    !new Set(["SEV1", "SEV2", "SEV3"]).has(observation.severity)
  ) {
    throw new Error("OBSERVATION_SEVERITY_INVALID");
  }
  return {
    check: observation.check,
    ok: false,
    observedAt: observation.observedAt,
    code: observation.code,
    immediate: Boolean(observation.immediate),
    severity: observation.severity,
    releaseSha: safeSha(observation.releaseSha),
    deploymentId: safeDeploymentId(observation.deploymentId),
  };
}

function severityFor(observation) {
  if (
    observation.immediate ||
    observation.check === "api-ready" ||
    observation.check === "api-fleet" ||
    observation.check === "synthetic-monitor"
  ) {
    return "SEV1";
  }
  return "SEV2";
}

function safeSha(value) {
  return typeof value === "string" && SHA_40.test(value) ? value : undefined;
}

function safeDeploymentId(value) {
  return typeof value === "string" && SAFE_DEPLOYMENT_ID.test(value)
    ? value
    : undefined;
}

function isValidState(value) {
  return (
    value &&
    value.version === STATE_VERSION &&
    new Set(["healthy", "failing", "alerting"]).has(value.phase) &&
    Number.isSafeInteger(value.consecutiveFailures) &&
    value.consecutiveFailures >= 0 &&
    (value.firstFailureAt === null || isInstant(value.firstFailureAt)) &&
    isInstant(value.lastObservedAt) &&
    (value.lastAlertAt === null || isInstant(value.lastAlertAt)) &&
    SAFE_CODE.test(value.code ?? "") &&
    (value.releaseSha === null || SHA_40.test(value.releaseSha ?? "")) &&
    (value.deploymentId === null ||
      SAFE_DEPLOYMENT_ID.test(value.deploymentId ?? ""))
  );
}

function isInstant(value) {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}
