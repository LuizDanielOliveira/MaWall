import { recordObservation, writeState } from "./alerts.mjs";

const DEADMAN_AFTER_MS = 25 * 60 * 60 * 1_000;
const SOURCES = Object.freeze(["synthetic-monitor", "alertmanager"]);

export async function runDeadmen(
  config,
  { now = new Date(), fetcher = fetch } = {},
) {
  const observedAt = now.toISOString();
  const installedKey = `runtime:${config.environment}:installed-at`;
  const installedAtRaw = await config.state.get(installedKey);
  const installedAt = Number.isFinite(Date.parse(installedAtRaw ?? ""))
    ? Date.parse(installedAtRaw)
    : now.getTime();
  if (!Number.isFinite(Date.parse(installedAtRaw ?? ""))) {
    await config.state.put(installedKey, observedAt);
  }

  const workerKey = `heartbeat:${config.environment}:watchdog`;
  const previousWorker = await config.state.get(workerKey, "json");
  await observeDeadman(config, "watchdog", previousWorker, {
    now,
    fetcher,
    allowMissingUntil: installedAt + DEADMAN_AFTER_MS,
  });
  await writeState(config.state, workerKey, {
    version: 1,
    source: "watchdog",
    receivedAt: observedAt,
    observedAt,
    status: "healthy",
    releaseSha: null,
    code: null,
    stage: null,
  });

  for (const source of SOURCES) {
    const heartbeat = await config.state.get(
      `heartbeat:${config.environment}:${source}`,
      "json",
    );
    await observeDeadman(config, source, heartbeat, {
      now,
      fetcher,
      allowMissingUntil: installedAt + DEADMAN_AFTER_MS,
    });
  }
}

async function observeDeadman(
  config,
  source,
  heartbeat,
  { now, fetcher, allowMissingUntil },
) {
  const receivedAt = Date.parse(heartbeat?.receivedAt ?? "");
  if (!Number.isFinite(receivedAt) && now.getTime() < allowMissingUntil) return;
  const healthy =
    Number.isFinite(receivedAt) &&
    now.getTime() - receivedAt <= DEADMAN_AFTER_MS;
  try {
    await recordObservation(
      config,
      {
        check: `deadman-${source}`,
        ok: healthy,
        observedAt: now.toISOString(),
        code: healthy ? undefined : "HEARTBEAT_MISSING",
        immediate: !healthy,
        releaseSha:
          typeof heartbeat?.releaseSha === "string"
            ? heartbeat.releaseSha
            : undefined,
      },
      { fetcher },
    );
  } catch {
    // A rota de alerta e observada separadamente em `delivery:*`. Uma falha
    // nela nao pode cegar todos os probes do mesmo Cron; como o estado do check
    // so entra em `alerting` depois de entrega bem-sucedida, o proximo ciclo
    // tenta notificar de novo sem queimar a deduplicacao.
  }
}
