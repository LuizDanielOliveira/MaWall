import { recordObservation, writeState } from "./alerts.mjs";
import { authorized } from "./auth.mjs";
import { acceptSyntheticHeartbeat } from "./heartbeat-authority-client.mjs";
import {
  HEARTBEAT_ORDERING_STATUS,
  SYNTHETIC_HEARTBEAT_SOURCE,
} from "./heartbeat-authority-contract.mjs";
import { readReleaseWindow, withinReleaseTransition } from "./probes.mjs";

export { HEARTBEAT_ORDERING_STATUS } from "./heartbeat-authority-contract.mjs";

const HEARTBEAT_KEYS = Object.freeze([
  "code",
  "environment",
  "observedAt",
  "releaseSha",
  "source",
  "stage",
  "status",
]);
const HEARTBEAT_SOURCES = new Set([SYNTHETIC_HEARTBEAT_SOURCE, "alertmanager"]);
export const ALERTMANAGER_HEARTBEAT_ORDERING_STATUS =
  "BEST_EFFORT_KV_UNVERIFIED";
const HEARTBEAT_STAGES = new Set([
  "state-recovery",
  "submit",
  "replay",
  "tracking",
  "cancel",
  "state-clear",
  "heartbeat",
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
const SAFE_ERROR_NAME = /^[A-Za-z][A-Za-z0-9]{0,31}$/u;
const SHA_40 = /^[a-f0-9]{40}$/u;
const HEARTBEAT_MAX_AGE_MS = 10 * 60 * 1_000;
const HEARTBEAT_MAX_FUTURE_MS = 2 * 60 * 1_000;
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
    return heartbeatResponse(401, "UNAUTHORIZED");
  let payload;
  try {
    payload = await readJson(request, 8 * 1_024);
    validateHeartbeat(payload, config, now);
  } catch (error) {
    return heartbeatResponse(
      error.code === "PAYLOAD_TOO_LARGE" ? 413 : 400,
      "INVALID_PAYLOAD",
    );
  }

  // Uma LEITURA de KV por batimento, nunca escrita: quem carimba o inicio da
  // janela e o laco de sondas. A janela e usada apenas para qualificar o log
  // de deriva de versao abaixo — ela nao decide mais desfecho nenhum aqui.
  let release = null;
  try {
    release = await readReleaseWindow(config, now);
  } catch {
    // Falha de KV nunca pode mudar o desfecho de um batimento saudavel.
    release = null;
  }
  noteHeartbeatReleaseDrift(payload, config, release, now);
  const normalizedPayload = payload;
  if (normalizedPayload.source === "alertmanager") {
    return handleLegacyAlertmanagerHeartbeat(normalizedPayload, config, {
      now,
      fetcher,
    });
  }
  let authority;
  try {
    authority = await acceptSyntheticHeartbeat(config, normalizedPayload, now);
  } catch (error) {
    const errorName = SAFE_ERROR_NAME.test(error?.name ?? "")
      ? error.name
      : "Error";
    console.error(
      JSON.stringify({
        event: "WATCHDOG_HEARTBEAT_AUTHORITY_FAILED",
        code: "HEARTBEAT_AUTHORITY_UNAVAILABLE",
        errorName,
      }),
    );
    return heartbeatResponse(503, "HEARTBEAT_AUTHORITY_UNAVAILABLE");
  }
  if (authority.disposition === "regressed") {
    return heartbeatResponse(
      409,
      "HEARTBEAT_REGRESSED",
      authority.heartbeat.sequence,
    );
  }
  if (authority.disposition === "conflict") {
    return heartbeatResponse(
      409,
      "HEARTBEAT_CONFLICT",
      authority.heartbeat.sequence,
    );
  }

  const acceptedHeartbeat = authority.heartbeat;
  let bookkeeping = "RECORDED";
  try {
    await recordObservation(
      config,
      {
        check: acceptedHeartbeat.source,
        ok: acceptedHeartbeat.status === "healthy",
        observedAt: acceptedHeartbeat.observedAt,
        code:
          acceptedHeartbeat.status === "failed"
            ? acceptedHeartbeat.code
            : undefined,
        immediate: acceptedHeartbeat.status === "failed",
        releaseSha: acceptedHeartbeat.releaseSha,
      },
      { fetcher },
    );
    if (authority.disposition === "accepted") {
      await recordObservation(
        config,
        {
          check: `deadman-${acceptedHeartbeat.source}`,
          ok: true,
          observedAt: acceptedHeartbeat.receivedAt,
          releaseSha: acceptedHeartbeat.releaseSha,
        },
        { fetcher },
      );
    }
  } catch (error) {
    /*
     * A AUTORIDADE JA ACEITOU — e esse e o unico fato que o remetente precisa.
     *
     * Ate 21/08 este catch respondia 502, e o custo foi medido em producao
     * (12:45Z): o synthetic-monitor tratava o 502 como jornada falhada,
     * emitia um SEGUNDO heartbeat "failed" (que a autoridade aceitava,
     * sujando o estado), saia com codigo != 0, derrubava o proprio
     * deployment de cron e o dono levava um SEV1 por tick — sem dedupe,
     * porque o estado do check nunca chegava a persistir.
     *
     * Nada de deduplicacao foi queimado aqui (o estado so persiste apos
     * entrega bem-sucedida), entao o proximo heartbeat re-observa e
     * reentrega. Canal calado tem cobertura propria: deadman + delivery:*.
     * O motivo sanitizado vai para o log e para a resposta, porque tail e a
     * unica outra janela e nem sempre esta disponivel.
     */
    const detail = SAFE_CODE.test(error?.message ?? "")
      ? error.message
      : SAFE_ERROR_NAME.test(error?.name ?? "")
        ? error.name
        : "Error";
    bookkeeping = `FAILED_${detail}`;
    console.error(
      JSON.stringify({
        event: "WATCHDOG_HEARTBEAT_BOOKKEEPING_FAILED",
        code: "HEARTBEAT_BOOKKEEPING_FAILED",
        detail,
      }),
    );
  }
  // Resposta perdida no cliente nao pode obrigar uma nova jornada. A
  // observacao acima ainda e reprocessada para permitir retry de uma entrega
  // humana que tenha falhado; so o heartbeat/deadman nao avanca.
  return heartbeatResponse(
    202,
    authority.disposition === "duplicate" ? "ALREADY_ACCEPTED" : "ACCEPTED",
    acceptedHeartbeat.sequence,
    { bookkeeping },
  );
}

async function handleLegacyAlertmanagerHeartbeat(
  payload,
  config,
  { now, fetcher },
) {
  const previous = await config.state.get(
    `heartbeat:${config.environment}:alertmanager`,
    "json",
  );
  const disposition = heartbeatDisposition(payload, previous);
  if (disposition === "regressed") {
    return heartbeatResponse(409, "HEARTBEAT_REGRESSED", undefined, {
      orderingStatus: ALERTMANAGER_HEARTBEAT_ORDERING_STATUS,
    });
  }
  if (disposition === "conflict") {
    return heartbeatResponse(409, "HEARTBEAT_CONFLICT", undefined, {
      orderingStatus: ALERTMANAGER_HEARTBEAT_ORDERING_STATUS,
    });
  }

  const receivedAt = now.toISOString();
  if (disposition !== "duplicate") {
    await writeHeartbeat(config, payload, receivedAt);
  }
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
    if (disposition !== "duplicate") {
      await recordObservation(
        config,
        {
          check: "deadman-alertmanager",
          ok: true,
          observedAt: receivedAt,
          releaseSha: payload.releaseSha,
        },
        { fetcher },
      );
    }
  } catch {
    return heartbeatResponse(502, "RECEIVER_DELIVERY_FAILED", undefined, {
      orderingStatus: ALERTMANAGER_HEARTBEAT_ORDERING_STATUS,
    });
  }
  return heartbeatResponse(
    202,
    disposition === "duplicate" ? "ALREADY_ACCEPTED" : "ACCEPTED",
    undefined,
    { orderingStatus: ALERTMANAGER_HEARTBEAT_ORDERING_STATUS },
  );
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
    (value.source === SYNTHETIC_HEARTBEAT_SOURCE &&
      !isCanonicalUtcInstant(value.observedAt)) ||
    now.getTime() - Date.parse(value.observedAt) > HEARTBEAT_MAX_AGE_MS ||
    Date.parse(value.observedAt) - now.getTime() > HEARTBEAT_MAX_FUTURE_MS ||
    (value.source === "synthetic-monitor" &&
      !SHA_40.test(value.releaseSha ?? "")) ||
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

/*
 * O CONTRATO DE DEPLOY MANDA AQUI (24/08/2026).
 *
 * Historico: em 23/08 este caminho ganhou a janela de publicacao, porque o
 * robo que ainda estava subindo virava SEV2 assim que a tag do vigia mudava.
 * A janela resolveu o caso do robo ATRASADO por minutos, e escondeu o
 * problema de fundo por mais um dia — ate 24/08, quando o mesmo alerta voltou
 * e nao passou mais: `deploy/railway/RELEASE_TRIGGER.md` EXCLUI o robo do
 * roster de release, com justificativa propria ("um release comum nao deve
 * fazer o robo executar uma transacao extra"). Ele so e reconstruido quando o
 * codigo dele muda, logo a versao dele fica para tras POR DESENHO e nenhuma
 * janela alcanca isso.
 *
 * Exigir dele a versao da frota era cobrar uma invariante que o contrato nao
 * promete. O resultado pratico era um SEV2 recorrente sem acao possivel — e
 * alerta sem acao ensina a ignorar alerta, que e o oposto do que uma corrente
 * de aviso existe para fazer.
 *
 * O que CONTINUA vigiado, sem afrouxar nada: a vida do robo (dead-man, com
 * check proprio) e o DESFECHO da jornada (SEV1). Divergencia de versao das
 * superficies que o contrato inclui — api, admin, menu — segue reprovando em
 * `assertExpectedReleaseIdentity`. Aqui a versao vira LOG, para a deriva ficar
 * visivel a quem for procurar sem acordar ninguem.
 */
function noteHeartbeatReleaseDrift(payload, config, release, now) {
  if (
    payload.source !== "synthetic-monitor" ||
    payload.releaseSha === config.expectedReleaseSha
  ) {
    return;
  }
  console.log(
    JSON.stringify({
      event: "WATCHDOG_HEARTBEAT_RELEASE_DRIFT",
      source: payload.source,
      releaseSha: payload.releaseSha,
      expectedReleaseSha: config.expectedReleaseSha,
      // Publicacao em andamento continua sendo distinguivel no log, mesmo sem
      // mudar desfecho: e a diferenca entre "ainda subindo" e "ficou para tras".
      withinReleaseTransition: withinReleaseTransition(release, now),
    }),
  );
}

function heartbeatDisposition(payload, previous) {
  const previousAt = Date.parse(previous?.observedAt ?? "");
  if (!Number.isFinite(previousAt)) return "new";
  const incomingAt = Date.parse(payload.observedAt);
  if (incomingAt < previousAt) return "regressed";
  if (incomingAt > previousAt) return "new";
  return sameHeartbeat(payload, previous) ? "duplicate" : "conflict";
}

function sameHeartbeat(payload, previous) {
  return (
    previous?.source === payload.source &&
    previous?.observedAt === payload.observedAt &&
    previous?.status === payload.status &&
    previous?.releaseSha === (payload.releaseSha ?? null) &&
    previous?.code === (payload.code ?? null) &&
    previous?.stage === (payload.stage ?? null)
  );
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
    orderingStatus: ALERTMANAGER_HEARTBEAT_ORDERING_STATUS,
  };
  await writeState(
    config.state,
    `heartbeat:${config.environment}:${payload.source}`,
    value,
  );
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

function heartbeatResponse(
  status,
  code,
  sequence,
  { orderingStatus = HEARTBEAT_ORDERING_STATUS, bookkeeping } = {},
) {
  const body = { code, orderingStatus };
  if (Number.isSafeInteger(sequence)) body.sequence = sequence;
  if (typeof bookkeeping === "string" && bookkeeping !== "RECORDED") {
    body.bookkeeping = bookkeeping;
  }
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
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

function isCanonicalUtcInstant(value) {
  if (typeof value !== "string") return false;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === value;
}

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
