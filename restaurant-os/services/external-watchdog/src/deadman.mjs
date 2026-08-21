import { recordObservation, writeState } from "./alerts.mjs";
import { DEADMAN_SOURCES } from "./config.mjs";
import { readSyntheticHeartbeat } from "./heartbeat-authority-client.mjs";
import { SYNTHETIC_HEARTBEAT_SOURCE } from "./heartbeat-authority-contract.mjs";

const DEADMAN_AFTER_MS = 25 * 60 * 60 * 1_000;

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
  // O batimento do proprio vigia so precisa provar vida dentro da janela de
  // 25h do deadman — regrava-lo a cada 5 minutos custava 288 das 1.000
  // escritas KV/dia do plano free. Uma vez por hora prova o mesmo fato.
  const previousWorkerAt = Date.parse(previousWorker?.observedAt ?? "");
  if (
    !Number.isFinite(previousWorkerAt) ||
    now.getTime() - previousWorkerAt >= 55 * 60 * 1_000
  ) {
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
  }

  for (const source of DEADMAN_SOURCES) {
    const heartbeat =
      source === SYNTHETIC_HEARTBEAT_SOURCE
        ? await readSyntheticHeartbeat(config)
        : await config.state.get(
            `heartbeat:${config.environment}:${source}`,
            "json",
          );
    // FAIL-SAFE, e so aqui: uma fonte que NUNCA existiu nao pode gritar. Antes,
    // `synthetic-monitor` e `alertmanager` eram cobrados por decreto, e como
    // nenhum dos dois esta no ar, ~25h depois da ativacao o dono receberia dois
    // alertas vermelhos de "coracao parado" de coisas que nunca foram
    // instaladas. Alarme falso na estreia ensina a pessoa a ignorar o canal — e
    // um canal ignorado ja esta morto quando vier o incidente de verdade. So
    // vigia quem ja bateu ponto ao menos uma vez (KV para Alertmanager, DO
    // SQLite para synthetic) ou quem o dono declarou explicitamente em
    // `WATCHDOG_DEADMAN_SOURCES`.
    if (!everReported(heartbeat) && !config.deadmanSources.includes(source)) {
      continue;
    }
    await observeDeadman(config, source, heartbeat, {
      now,
      fetcher,
      allowMissingUntil: installedAt + DEADMAN_AFTER_MS,
    });
  }
}

function everReported(heartbeat) {
  return Number.isFinite(Date.parse(heartbeat?.receivedAt ?? ""));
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
