import { renderAlertMessage } from "./message.mjs";

const STATE_VERSION = 1;
const SAFE_CODE = /^[A-Z][A-Z0-9_]{0,63}$/u;
const SAFE_ERROR_NAME = /^[A-Za-z][A-Za-z0-9]{0,31}$/u;
// `redirect: "error"` NAO EXISTE no runtime de Workers. O workerd rejeita a
// opcao com TypeError ANTES de abrir conexao ("Invalid redirect value, must be
// one of follow or manual"), e como TODO fetch deste Worker usava esse modo,
// nenhuma sonda e nenhum alerta jamais saiu da maquina: as sondas registravam
// HTTP_UNAVAILABLE (outage falso de servicos que estavam de pe) e a entrega
// registrava RECEIVER_NETWORK_ERROR (o Discord do dono mudo desde a ativacao).
// Em Node/undici a opcao e valida, por isso a suite ficava verde. "manual" e o
// modo suportado; quem chama trata 3xx como falha explicita, entao o
// fail-closed contra seguir redirecionamento continua de pe.
export const REDIRECT_MODE = "manual";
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
  const outcome = await sendToChannel(
    config.alertChannel,
    renderAlertMessage(alert),
    { fetcher, timeoutMs: config.requestTimeoutMs },
  );
  await writeDelivery(config, alert.observedAt, outcome);
  if (!outcome.delivered) {
    // O Worker roda com observabilidade ligada: registrar aqui e a diferenca
    // entre "o vigia esta quieto porque esta tudo bem" e "o vigia esta quieto
    // porque nao consegue falar". O texto cru do erro fica SO no log, nunca em
    // KV: e a unica coisa nesta funcao que pode carregar uma URL com token.
    console.error(
      `WATCHDOG_DELIVERY_FAILED channel=${outcome.channel} code=${outcome.code} ${outcome.detail} reason=${outcome.reason}`,
    );
    throw new Error("RECEIVER_DELIVERY_FAILED");
  }
}

/**
 * Envia um texto ja pronto para o canal do dono e DESCREVE a falha em vez de
 * agrupar tudo em "erro de rede". Toda falha volta classificada: quem le
 * `delivery:<ambiente>:latest` precisa saber se o receiver recusou, demorou,
 * redirecionou, ou se o proprio runtime rejeitou a requisicao.
 *
 * Dois campos, de proposito: `detail` e limitado (nome do erro ou status HTTP)
 * porque vai para KV; `reason` e o texto do erro, so para log. Mensagem de erro
 * e texto arbitrario do runtime e pode carregar a URL do webhook — que carrega
 * o token no caminho — entao ela nunca vira estado persistido.
 */
export async function sendToChannel(
  channel,
  text,
  { fetcher = fetch, timeoutMs = 4_000 } = {},
) {
  const kind = channel?.kind === "telegram" ? "telegram" : "discord";
  let response;
  try {
    response =
      kind === "discord"
        ? await fetcher(channel.url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ content: text }),
            redirect: REDIRECT_MODE,
            signal: AbortSignal.timeout(timeoutMs),
          })
        : await fetcher(
            `https://api.telegram.org/bot${channel.token}/sendMessage`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                chat_id: channel.chatId,
                text,
                disable_web_page_preview: true,
              }),
              redirect: REDIRECT_MODE,
              signal: AbortSignal.timeout(timeoutMs),
            },
          );
  } catch (error) {
    return { delivered: false, channel: kind, ...classifyThrow(error) };
  }
  const status = Number.isInteger(response.status) ? response.status : 0;
  if (status >= 300 && status < 400) {
    return failure(kind, "RECEIVER_REDIRECTED", `status=${status}`);
  }
  if (!response.ok) {
    return failure(kind, "RECEIVER_HTTP_ERROR", `status=${status}`);
  }
  return {
    delivered: true,
    channel: kind,
    code: "DELIVERED",
    detail: null,
    reason: null,
  };
}

function classifyThrow(error) {
  const name = SAFE_ERROR_NAME.test(error?.name ?? "") ? error.name : "Error";
  const detail = `name=${name}`;
  const reason = sanitizeDetail(error?.message);
  if (name === "TimeoutError" || name === "AbortError") {
    return { code: "RECEIVER_TIMEOUT", detail, reason };
  }
  // O runtime recusar a requisicao (opcao invalida de fetch, por exemplo) nunca
  // foi "erro de rede" — e foi assim, disfarcado, que o canal do dono ficou
  // mudo. Um nome proprio para essa familia aponta para o lugar certo.
  if (name === "TypeError") {
    return { code: "RECEIVER_REQUEST_REJECTED", detail, reason };
  }
  return { code: "RECEIVER_NETWORK_ERROR", detail, reason };
}

function failure(channel, code, detail) {
  return { delivered: false, channel, code, detail, reason: detail };
}

/**
 * O texto do erro vai para o log do Worker — nunca para o dono e nunca para KV
 * — e mesmo assim passa por aqui antes: nenhuma URL (a do webhook carrega o
 * token no caminho), nenhuma sequencia longa que possa ser segredo colado numa
 * mensagem, nenhum caractere de controle.
 */
export function sanitizeDetail(message) {
  if (typeof message !== "string" || !message.trim()) return "sem detalhe";
  return message
    .replaceAll(/[\u0000-\u001f\u007f]/gu, " ")
    .replaceAll(/[a-z][a-z0-9+.-]*:\/\/\S*/giu, "[url]")
    .replaceAll(/[A-Za-z0-9._-]{24,}/gu, "[redigido]")
    .trim()
    .slice(0, 200);
}

async function writeDelivery(config, observedAt, outcome) {
  await writeState(config.state, `delivery:${config.environment}:latest`, {
    version: STATE_VERSION,
    observedAt,
    status: outcome.delivered ? "delivered" : "failed",
    channel: outcome.channel,
    code: outcome.code,
    detail: outcome.detail,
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
