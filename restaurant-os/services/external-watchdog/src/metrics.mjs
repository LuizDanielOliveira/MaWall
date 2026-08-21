import { readState } from "./alerts.mjs";
import { authorized } from "./auth.mjs";
import { readSyntheticHeartbeat } from "./heartbeat-authority-client.mjs";
import { PROBES } from "./probes.mjs";

const METRIC_PREFIX = "mawall_";
const PHASES = new Set(["healthy", "failing", "alerting"]);

export async function handleMetrics(
  request,
  config,
  { now = new Date() } = {},
) {
  if (!authorized(request, config.ingestToken)) {
    return textResponse(401, "unauthorized\n");
  }

  const rows = [
    "# HELP mawall_external_check_healthy Last bounded watchdog check status.",
    "# TYPE mawall_external_check_healthy gauge",
  ];
  const snapshots = new Map();
  for (const probe of PROBES) {
    // Uma sonda opcional sem origem configurada nunca escreve estado, entao
    // "unknown" seria ambiguo (instalacao nova? sonda morta?). O rotulo
    // "not-configured" declara a decisao — e o valor continua 0, nunca verde.
    const configured = !probe.configured || probe.configured(config);
    const state = configured
      ? await readState(
          config.state,
          `check:${config.environment}:${probe.check}`,
        )
      : null;
    const status = !configured
      ? "not-configured"
      : state && PHASES.has(state.phase)
        ? state.phase
        : "unknown";
    snapshots.set(probe.check, { state, status });
    rows.push(
      sample(
        "mawall_external_check_healthy",
        config.environment,
        probe.check,
        status,
        status === "healthy" ? 1 : 0,
      ),
    );
  }

  rows.push(
    "# HELP mawall_external_check_age_seconds Seconds since the latest bounded observation.",
    "# TYPE mawall_external_check_age_seconds gauge",
  );
  for (const probe of PROBES) {
    const { state, status } = snapshots.get(probe.check);
    rows.push(
      sample(
        "mawall_external_check_age_seconds",
        config.environment,
        probe.check,
        status,
        ageSeconds(state?.lastObservedAt, now),
      ),
    );
  }

  const backup = snapshots.get("backup-r2");
  const backupFinishedAt = await config.state.get(
    `metric:${config.environment}:backup-finished-at`,
  );
  rows.push(
    "# HELP mawall_backup_age_seconds Seconds since the latest verified committed backup.",
    "# TYPE mawall_backup_age_seconds gauge",
    sample(
      "mawall_backup_age_seconds",
      config.environment,
      "backup-r2",
      backup.status,
      ageSeconds(backupFinishedAt, now),
    ),
  );

  /*
   * AUTOTESTE DE ESCRITA KV EM CONTEXTO DE REQUISICAO. Em 21/08 o ingest de
   * heartbeat aparentemente nunca conseguiu persistir estado de check em
   * requisicao (dedupe morto, SEV1 por tick) enquanto o cron gravava normal —
   * e nem tail nem a API de observability estavam acessiveis para provar o
   * motivo. Este gauge responde a pergunta por medicao a cada scrape: put +
   * get de uma chave propria de sonda; o rotulo `status` carrega o NOME do
   * erro quando falha (nunca a mensagem crua, que pode conter URL/token).
   */
  let kvWriteOk = 0;
  let kvWriteStatus = "ok";
  try {
    const probeKey = `probe:${config.environment}:kv-write-selftest`;
    const stamp = now.toISOString();
    await config.state.put(probeKey, JSON.stringify({ version: 1, at: stamp }));
    const echoed = await config.state.get(probeKey, "json");
    kvWriteOk = echoed?.at === stamp ? 1 : 0;
    if (kvWriteOk === 0) kvWriteStatus = "readback-mismatch";
  } catch (error) {
    kvWriteStatus = /^[A-Za-z][A-Za-z0-9_]{0,31}$/u.test(error?.name ?? "")
      ? error.name
      : "Error";
  }
  rows.push(
    "# HELP mawall_kv_request_write_ok KV write+readback health from request context.",
    "# TYPE mawall_kv_request_write_ok gauge",
    sample(
      "mawall_kv_request_write_ok",
      config.environment,
      "kv-write-selftest",
      kvWriteStatus,
      kvWriteOk,
    ),
  );

  const syntheticHeartbeat = await readSyntheticHeartbeat(config);
  const syntheticStatus = syntheticHeartbeat
    ? syntheticHeartbeat.status === "healthy"
      ? "healthy"
      : "alerting"
    : "unknown";
  const syntheticLastSuccessAt = syntheticHeartbeat?.lastSuccessAt ?? null;
  rows.push(
    "# HELP mawall_synthetic_last_success_age_seconds Seconds since the latest healthy synthetic journey.",
    "# TYPE mawall_synthetic_last_success_age_seconds gauge",
    sample(
      "mawall_synthetic_last_success_age_seconds",
      config.environment,
      "synthetic-monitor",
      syntheticStatus,
      ageSeconds(syntheticLastSuccessAt, now),
    ),
  );

  return textResponse(200, `${rows.join("\n")}\n`);
}

function sample(name, environment, check, status, value) {
  if (!name.startsWith(METRIC_PREFIX)) throw new Error("METRIC_NAME_INVALID");
  return `${name}{environment="${environment}",check="${check}",status="${status}"} ${value}`;
}

function ageSeconds(instant, now) {
  const at = Date.parse(instant ?? "");
  // Comparacoes PromQL contra NaN sao falsas. Uma serie presente com NaN
  // escaparia tanto de `absent(...)` quanto do limite de idade. +Inf torna a
  // cronologia ausente/invalida explicitamente vencida e alertavel.
  if (!Number.isFinite(at)) return "+Inf";
  return Math.max(0, Math.floor((now.getTime() - at) / 1_000));
}

function textResponse(status, body) {
  return new Response(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
