const instant = (value) =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/u.test(
    value,
  ) &&
  Number.isFinite(Date.parse(value));

/** Evaluate distinct recorded attempts, never treating log replay as another journey. */
export function evaluateSyntheticLogs(log, now = Date.now()) {
  if (!Number.isFinite(now)) throw new Error("OBSERVATION_CLOCK_INVALID");
  const observations = [];
  const validationIssues = [];
  const seen = new Set();
  let duplicateObservations = 0;
  for (const line of log.split(/\r?\n/u).filter(Boolean)) {
    let row;
    try {
      row = JSON.parse(line);
    } catch {
      continue;
    }
    let message;
    try {
      message = JSON.parse(row.message);
    } catch {
      message = row;
    }
    if (
      !message ||
      !/^synthetic_monitor_(completed|failed)$/u.test(message.event ?? "")
    )
      continue;
    const observedAt = message.observedAt ?? row.timestamp;
    if (
      !instant(observedAt) ||
      Date.parse(observedAt) > now ||
      (row.timestamp !== undefined &&
        (!instant(row.timestamp) || Date.parse(row.timestamp) > now))
    ) {
      validationIssues.push("INVALID_OR_FUTURE_OBSERVATION_TIME");
      continue;
    }
    const status =
      message.event === "synthetic_monitor_failed"
        ? "FAILED"
        : message.status === "HEALTHY"
          ? "HEALTHY"
          : "UNCONFIRMED";
    // HEALTHY completion has its own timestamp in the producer's contract.
    if (status === "HEALTHY" && !instant(message.observedAt)) {
      validationIssues.push("HEALTHY_COMPLETION_TIME_MISSING");
      continue;
    }
    const key = `${message.event}:${status}:${Date.parse(observedAt)}`;
    if (seen.has(key)) {
      duplicateObservations++;
      continue;
    }
    seen.add(key);
    observations.push({
      timestamp: instant(row.timestamp) ? row.timestamp : null,
      event: message.event,
      status,
      observedAt,
      recovered:
        typeof message.recovered === "boolean" ? message.recovered : null,
      durationMs:
        Number.isFinite(message.durationMs) && message.durationMs >= 0
          ? message.durationMs
          : null,
      code: /^[A-Z][A-Z0-9_]{0,80}$/u.test(message.code ?? "")
        ? message.code
        : null,
    });
  }
  observations.sort(
    (a, b) =>
      Date.parse(a.observedAt) - Date.parse(b.observedAt) ||
      Number(a.status !== "HEALTHY") - Number(b.status !== "HEALTHY"),
  );
  const recent = observations.slice(-2);
  const twoLatestConsecutiveHealthy =
    recent.length === 2 && recent.every((row) => row.status === "HEALTHY");
  const twoLatestWithinWindow =
    recent.length === 2 &&
    recent.every(
      (row) =>
        now - Date.parse(row.observedAt) >= 0 &&
        now - Date.parse(row.observedAt) < 1_800_000,
    );
  const lastSuccess = observations.findLast((row) => row.status === "HEALTHY");
  return {
    observations,
    duplicateObservations,
    validationIssues,
    twoLatestConsecutiveHealthy,
    twoLatestWithinWindow,
    lastSuccessAgeSeconds: lastSuccess
      ? Math.floor((now - Date.parse(lastSuccess.observedAt)) / 1000)
      : null,
    status:
      twoLatestConsecutiveHealthy &&
      twoLatestWithinWindow &&
      validationIssues.length === 0
        ? "VERIFIED_TWO_RECENT_NATURAL_JOURNEYS"
        : "INCOMPLETE",
  };
}

export function selectSyntheticDeployment(result, expected = {}) {
  const row = result?.serviceInstance;
  if (
    row?.serviceId !== "f934e2fb-b7ef-4369-8bb6-efb49593aceb" ||
    row.serviceName !== "synthetic-monitor" ||
    row.activeDeployments?.length !== 1
  )
    throw new Error("SYNTHETIC_ACTIVE_DEPLOYMENT_AMBIGUOUS");
  const active = row.activeDeployments[0];
  if (
    active.projectId !== "e479532f-934b-48c4-a03b-e4fb52b685e2" ||
    active.environmentId !== "462e1f50-6a07-4673-8e63-d3251d91eb78" ||
    active.serviceId !== row.serviceId ||
    active.status !== "SUCCESS"
  )
    throw new Error("SYNTHETIC_DEPLOYMENT_SCOPE_OR_STATUS");
  if (
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u.test(
      active.id ?? "",
    ) ||
    !/^[a-f0-9]{40}$/u.test(active.meta?.commitHash ?? "") ||
    !/^sha256:[a-f0-9]{64}$/u.test(active.meta?.imageDigest ?? "")
  )
    throw new Error("SYNTHETIC_ARTIFACT_IDENTITY_MISSING");
  if (
    (expected.id && active.id !== expected.id) ||
    (expected.imageDigest && active.meta.imageDigest !== expected.imageDigest)
  )
    throw new Error("SYNTHETIC_DEPLOYMENT_PIN_MISMATCH");
  return {
    id: active.id,
    status: active.status,
    createdAt: active.createdAt,
    sourceSha: active.meta.commitHash,
    imageDigest: active.meta.imageDigest,
    cronSchedule: active.meta.cronSchedule ?? null,
  };
}
