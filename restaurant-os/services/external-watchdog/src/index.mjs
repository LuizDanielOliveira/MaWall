import { sanitizeDetail, sendToChannel } from "./alerts.mjs";
import {
  WatchdogConfigError,
  readAlertChannel,
  readWatchdogConfig,
} from "./config.mjs";
import { runDeadmen } from "./deadman.mjs";
import { handleAlertmanager, handleHeartbeat } from "./ingest.mjs";
import { renderScheduledFailureMessage } from "./message.mjs";
import { handleMetrics } from "./metrics.mjs";
import { runDueProbes } from "./probes.mjs";

const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/u;
const SAFE_ERROR_NAME = /^[A-Za-z][A-Za-z0-9]{0,31}$/u;
const SAFE_ENVIRONMENT = /^[a-z][a-z0-9-]{0,31}$/u;
// Um erro de configuracao no cron nao muda sozinho: ele se repete a cada 5
// minutos. Avisar em toda execucao viraria 288 mensagens por dia e o dono
// silenciaria o canal — que e exatamente a doenca que estamos curando. Uma vez
// por hora, e imediatamente quando o erro MUDA, mantem alto sem virar ruido.
const RENOTIFY_AFTER_MS = 60 * 60 * 1_000;

export async function runScheduled(
  environment,
  { now = new Date(), fetcher = fetch, force = false, createBackups } = {},
) {
  const config = readWatchdogConfig(environment, { createBackups });
  if (!config.enabled) return { status: "disabled", checks: [] };
  await runDeadmen(config, { now, fetcher });
  const checks = await runDueProbes(config, { now, fetcher, force });
  return { status: "completed", checks };
}

/**
 * O cron roda dentro de `waitUntil`, onde uma excecao morre sem deixar rastro:
 * sem log, sem estado, sem alerta. `readWatchdogConfig` LANCA na primeira linha
 * de `runScheduled`, entao qualquer variavel errada apagava a execucao inteira
 * e o vigia parecia saudavel por nao reclamar de nada. Foi assim que o defeito
 * do prefixo `/api` passou uma manha inteira invisivel. Aqui a falha de
 * configuracao vira log, vira estado em KV e vira alerta no canal do dono.
 */
export async function runScheduledSafely(environment, options = {}) {
  try {
    return await runScheduled(environment, options);
  } catch (error) {
    const code = failureCode(error);
    // QUEM SABE SE FOI CONFIGURACAO E QUEM PEGOU A EXCECAO — SO AQUI.
    //
    // `WatchdogConfigError` e a unica falha que reprovou uma variavel nomeada,
    // e o codigo dela diz qual. Qualquer outra coisa quebrou antes disso e cai
    // no generico `WATCHDOG_SCHEDULED_FAILED`. A mensagem do dono precisa da
    // diferenca (ver `renderScheduledFailureMessage`), e adivinhar pelo formato
    // do codigo seria chutar: o flag desce junto com ele.
    const configFault = error instanceof WatchdogConfigError;
    // Mesma regra da entrega: para KV vai so o nome do erro (limitado); o texto
    // cru, que pode carregar segredo, fica no log do Worker.
    const detail = `name=${SAFE_ERROR_NAME.test(error?.name ?? "") ? error.name : "Error"}`;
    console.error(
      `WATCHDOG_SCHEDULED_FAILED code=${code} ${detail} reason=${sanitizeDetail(error?.message)}`,
    );
    const reported = await reportScheduledFailure(
      environment,
      { code, detail, configFault },
      options,
    );
    return { status: "failed", code, checks: [], ...reported };
  }
}

export async function routeRequest(
  request,
  environment,
  { now = new Date(), fetcher = fetch } = {},
) {
  let config;
  try {
    config = readWatchdogConfig(environment);
  } catch (error) {
    console.error(
      `WATCHDOG_MISCONFIGURED code=${failureCode(error)} detail=${sanitizeDetail(error?.message)}`,
    );
    return json(503, "WATCHDOG_MISCONFIGURED");
  }
  if (!config.enabled) return json(503, "WATCHDOG_DISABLED");
  const { pathname, search } = new URL(request.url);
  if (search) return json(404, "NOT_FOUND");
  if (request.method === "POST" && pathname === "/heartbeat") {
    return handleHeartbeat(request, config, { now, fetcher });
  }
  if (request.method === "POST" && pathname === "/alerts") {
    return handleAlertmanager(request, config, { now, fetcher });
  }
  if (request.method === "GET" && pathname === "/metrics") {
    return handleMetrics(request, config, { now });
  }
  return json(404, "NOT_FOUND");
}

const worker = {
  scheduled(_event, environment, context) {
    context.waitUntil(runScheduledSafely(environment));
  },
  fetch(request, environment, _context) {
    return routeRequest(request, environment);
  },
};

export default worker;

async function reportScheduledFailure(
  environment,
  failure,
  { now = new Date(), fetcher = fetch } = {},
) {
  const label = SAFE_ENVIRONMENT.test(environment?.WATCHDOG_ENVIRONMENT ?? "")
    ? environment.WATCHDOG_ENVIRONMENT
    : "unknown";
  const observedAt = now.toISOString();
  const state = usableKv(environment?.WATCHDOG_STATE)
    ? environment.WATCHDOG_STATE
    : null;
  const key = `cron:${label}:last-error`;

  let previous = null;
  if (state) {
    try {
      previous = await state.get(key, "json");
    } catch {
      previous = null;
    }
  }
  const notifiedAt = Date.parse(previous?.notifiedAt ?? "");
  const notified =
    previous?.code !== failure.code ||
    !Number.isFinite(notifiedAt) ||
    now.getTime() - notifiedAt >= RENOTIFY_AFTER_MS
      ? await notifyScheduledFailure(environment, label, failure.code, {
          observedAt,
          fetcher,
          configFault: failure.configFault === true,
        })
      : false;

  if (state) {
    try {
      await state.put(
        key,
        JSON.stringify({
          version: 1,
          observedAt,
          code: failure.code,
          detail: failure.detail,
          notifiedAt: notified ? observedAt : (previous?.notifiedAt ?? null),
        }),
      );
    } catch {
      // KV pode ser exatamente a peca quebrada. O log acima ja saiu.
    }
  }
  return { notified };
}

async function notifyScheduledFailure(
  environment,
  label,
  code,
  { observedAt, fetcher, configFault },
) {
  let channel;
  try {
    channel = readAlertChannel(environment);
  } catch {
    // Quando o proprio canal e o que esta mal configurado nao ha para onde
    // gritar. Resta o log, e o `cron:*:last-error` que a sonda externa le.
    return false;
  }
  const outcome = await sendToChannel(
    channel,
    renderScheduledFailureMessage({
      code,
      environment: label,
      observedAt,
      configFault,
    }),
    { fetcher },
  );
  if (!outcome.delivered) {
    console.error(
      `WATCHDOG_SCHEDULED_ALERT_FAILED channel=${outcome.channel} code=${outcome.code} ${outcome.detail} reason=${outcome.reason}`,
    );
  }
  return outcome.delivered;
}

function failureCode(error) {
  return SAFE_CODE.test(error?.code ?? "")
    ? error.code
    : "WATCHDOG_SCHEDULED_FAILED";
}

function usableKv(binding) {
  return Boolean(
    binding &&
    typeof binding.get === "function" &&
    typeof binding.put === "function",
  );
}

function json(status, code) {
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
