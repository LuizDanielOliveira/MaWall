import { REDIRECT_MODE, recordObservation, sanitizeDetail } from "./alerts.mjs";
import {
  CheckError,
  parseJsonBytes,
  validateApiFleet,
  validateApiLive,
  validateApiReady,
  validateApiVersion,
  validateBackupManifest,
  validateBackupObject,
  validateFrontendVersion,
  validatePublicStatus,
} from "./contracts.mjs";

const MINUTE = 60 * 1_000;
const HOUR = 60 * MINUTE;
const DUE_TOLERANCE_MS = 30 * 1_000;

export const PROBES = Object.freeze([
  httpProbe("api-live", 5 * MINUTE, "/health/live", validateApiLive),
  httpProbe("api-ready", 5 * MINUTE, "/health/ready", validateApiReady),
  httpProbe("api-fleet", 5 * MINUTE, "/health/fleet", validateApiFleet, true),
  httpProbe(
    "api-version",
    5 * MINUTE,
    "/health/version",
    validateApiVersion,
    true,
  ),
  frontendProbe(
    "admin-health",
    15 * MINUTE,
    "adminOrigin",
    "/healthz",
    "restaurant-os-web",
  ),
  frontendProbe(
    "admin-version",
    15 * MINUTE,
    "adminOrigin",
    "/version.json",
    "restaurant-os-web",
  ),
  frontendProbe(
    "menu-health",
    15 * MINUTE,
    "menuOrigin",
    "/healthz",
    "restaurant-os-menu",
  ),
  frontendProbe(
    "menu-version",
    15 * MINUTE,
    "menuOrigin",
    "/version.json",
    "restaurant-os-menu",
  ),
  Object.freeze({
    check: "site",
    intervalMs: 15 * MINUTE,
    code: "SITE_UNAVAILABLE",
    // Sem SITE_ORIGIN a sonda nao roda e o resultado declara isso
    // explicitamente (SITE_NOT_CONFIGURED) — nunca um verde silencioso.
    configured: (config) => Boolean(config.siteOrigin),
    async run(config, context) {
      const body = await fetchHtml(`${config.siteOrigin}/`, {
        fetcher: context.fetcher,
        timeoutMs: config.requestTimeoutMs,
      });
      // Marcador simples de conteudo: um documento HTML completo. Uma resposta
      // 200 vazia ou truncada do CDN nao passa por pagina viva.
      if (!/<html[\s>]/iu.test(body) || !/<\/html>/iu.test(body)) {
        throw new CheckError("SITE_CONTENT_INVALID");
      }
      return {};
    },
  }),
  Object.freeze({
    check: "menu-status",
    intervalMs: 15 * MINUTE,
    code: "STOREFRONT_STATUS_UNAVAILABLE",
    async run(config, context) {
      const body = await fetchJson(config.menuStatusUrl, {
        fetcher: context.fetcher,
        timeoutMs: config.requestTimeoutMs,
      });
      return validatePublicStatus(body, context.now);
    },
  }),
  Object.freeze({
    check: "backup-r2",
    intervalMs: HOUR,
    code: "BACKUP_UNAVAILABLE",
    run: runBackupProbe,
  }),
]);

export async function runDueProbes(
  config,
  { now = new Date(), fetcher = fetch, force = false } = {},
) {
  const results = [];
  for (const probe of PROBES) {
    if (probe.configured && !probe.configured(config)) {
      // Deliberadamente sem fetch, sem escrita em KV e sem alerta: a falta de
      // configuracao e um estado explicito e visivel, nao um incidente que
      // acorda alguem — e nunca vira "healthy" por omissao.
      results.push({
        check: probe.check,
        ok: false,
        code: `${probe.check.replaceAll("-", "_").toUpperCase()}_NOT_CONFIGURED`,
        notificationError: null,
      });
      continue;
    }
    if (!force && !(await isDue(config, probe, now))) continue;
    const observedAt = now.toISOString();
    let observation;
    try {
      const detail = await probe.run(config, { now, fetcher });
      observation = {
        check: probe.check,
        ok: true,
        observedAt,
        ...detail,
      };
    } catch (error) {
      const checked = normalizeCheckError(error, probe.code);
      observation = {
        check: probe.check,
        ok: false,
        observedAt,
        code: checked.code,
        immediate: checked.immediate,
      };
    }

    let notificationError = null;
    try {
      await recordObservation(config, observation, { fetcher });
    } catch {
      notificationError = "RECEIVER_DELIVERY_FAILED";
    }
    await config.state.put(
      scheduleKey(config.environment, probe.check),
      observedAt,
    );
    results.push({
      check: probe.check,
      ok: observation.ok,
      code: observation.ok ? "OK" : observation.code,
      notificationError,
    });
  }
  return results;
}

async function runBackupProbe(config, { now }) {
  const listed = [];
  let cursor;
  for (let page = 0; page < 5; page += 1) {
    const result = await config.backups.list({
      prefix: config.backupPrefix,
      limit: 1_000,
      ...(cursor ? { cursor } : {}),
    });
    for (const object of result.objects ?? []) {
      if (
        typeof object.key === "string" &&
        object.key.startsWith(config.backupPrefix) &&
        object.key.endsWith(".manifest.json") &&
        !object.key.includes("..")
      ) {
        listed.push(object);
      }
    }
    if (!result.truncated || !result.cursor) break;
    cursor = result.cursor;
  }
  listed.sort((left, right) => right.key.localeCompare(left.key));
  const latest = listed[0];
  if (!latest) throw new CheckError("BACKUP_MANIFEST_MISSING");
  if (latest.size > 256 * 1_024) {
    throw new CheckError("BACKUP_CORRUPT", { immediate: true });
  }
  const object = await config.backups.get(latest.key);
  if (!object) {
    throw new CheckError("BACKUP_CORRUPT", { immediate: true });
  }
  const bytes = await object.arrayBuffer();
  let raw;
  try {
    raw = parseJsonBytes(bytes, 256 * 1_024);
  } catch {
    throw new CheckError("BACKUP_CORRUPT", { immediate: true });
  }
  const manifest = await validateBackupManifest(raw, {
    environment: config.environment,
    manifestKey: latest.key,
    backupPrefix: config.backupPrefix,
    now,
  });
  const head = await config.backups.head(manifest.objectKey);
  validateBackupObject(head, manifest, config.environment);
  if (now.getTime() - manifest.finishedAt > config.backupMaxAgeMs) {
    throw new CheckError("BACKUP_STALE");
  }
  await config.state.put(
    `metric:${config.environment}:backup-finished-at`,
    new Date(manifest.finishedAt).toISOString(),
  );
  return {
    releaseSha: manifest.releaseSha,
    deploymentId: manifest.deploymentId,
  };
}

function httpProbe(check, intervalMs, path, validator, authorized = false) {
  return Object.freeze({
    check,
    intervalMs,
    code: `${check.replaceAll("-", "_").toUpperCase()}_UNAVAILABLE`,
    async run(config, context) {
      const body = await fetchJson(`${config.apiOrigin}${config.apiPathPrefix}${path}`, {
        fetcher: context.fetcher,
        timeoutMs: config.requestTimeoutMs,
        authorization: authorized ? config.apiObservabilityToken : undefined,
      });
      return validator(body, context.now);
    },
  });
}

function frontendProbe(check, intervalMs, originKey, path, expectedService) {
  return Object.freeze({
    check,
    intervalMs,
    code: `${check.replaceAll("-", "_").toUpperCase()}_UNAVAILABLE`,
    async run(config, context) {
      const body = await fetchJson(`${config[originKey]}${path}`, {
        fetcher: context.fetcher,
        timeoutMs: config.requestTimeoutMs,
      });
      return validateFrontendVersion(body, expectedService);
    },
  });
}

async function fetchJson(
  url,
  { fetcher, timeoutMs, authorization = undefined },
) {
  const headers = { Accept: "application/json" };
  if (authorization) headers.Authorization = `Bearer ${authorization}`;
  let response;
  try {
    response = await fetcher(url, {
      method: "GET",
      headers,
      redirect: REDIRECT_MODE,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw unavailable(error);
  }
  // Com `manual` o 3xx volta como resposta em vez de excecao. Um redirect numa
  // rota de saude e regressao de roteamento, nao saude: continua fail-closed,
  // agora com nome proprio em vez de virar "indisponivel" generico.
  if (isRedirect(response.status)) throw new CheckError("HTTP_REDIRECTED");
  // 404 numa rota de saude nunca significa "o servico caiu": significa que o
  // vigia esta perguntando no endereco errado. Separar os dois evita gritar
  // "o sistema saiu do ar" para o dono quando o restaurante esta funcionando e
  // quem esta errado e a configuracao do proprio vigia.
  if (response.status === 404) throw new CheckError("HTTP_ROUTE_NOT_FOUND");
  if (!response.ok) throw new CheckError("HTTP_UNAVAILABLE");
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > 64 * 1_024) {
    throw new CheckError("RESPONSE_TOO_LARGE");
  }
  const bytes = await response.arrayBuffer();
  return parseJsonBytes(bytes);
}

const SITE_MAX_BYTES = 2 * 1_024 * 1_024;

async function fetchHtml(url, { fetcher, timeoutMs }) {
  let response;
  try {
    response = await fetcher(url, {
      method: "GET",
      headers: { Accept: "text/html" },
      redirect: REDIRECT_MODE,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw unavailable(error);
  }
  if (isRedirect(response.status)) throw new CheckError("HTTP_REDIRECTED");
  // Exatamente 200: um 204/206 ou redirect no documento principal do site
  // institucional e regressao de publicacao, nao pagina viva.
  if (response.status !== 200) throw new CheckError("HTTP_UNAVAILABLE");
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > SITE_MAX_BYTES) {
    throw new CheckError("RESPONSE_TOO_LARGE");
  }
  const bytes = await response.arrayBuffer();
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength > SITE_MAX_BYTES) {
    throw new CheckError("RESPONSE_TOO_LARGE");
  }
  return new TextDecoder().decode(bytes);
}

function isRedirect(status) {
  return status >= 300 && status < 400;
}

/**
 * O codigo que chega ao dono continua sendo `HTTP_UNAVAILABLE` — para ele a
 * consequencia e a mesma. O motivo tecnico, que o `catch` engolia inteiro, vai
 * para o log do Worker: foi um `TypeError` do runtime engolido assim que fez
 * TODAS as sondas mentirem que os servicos estavam fora.
 */
function unavailable(error) {
  const timedOut =
    error?.name === "TimeoutError" || error?.name === "AbortError";
  console.error(
    `WATCHDOG_PROBE_FETCH_FAILED name=${error?.name ?? "Error"} detail=${sanitizeDetail(error?.message)}`,
  );
  return new CheckError(timedOut ? "HTTP_TIMEOUT" : "HTTP_UNAVAILABLE");
}

async function isDue(config, probe, now) {
  const previous = await config.state.get(
    scheduleKey(config.environment, probe.check),
  );
  if (typeof previous !== "string") return true;
  const last = Date.parse(previous);
  // Tolerancia obrigatoria: o Cron dispara a cada 5 minutos com alguns
  // milissegundos de jitter, entao uma comparacao exata contra 5 minutos
  // reprovava metade das execucoes por diferenca de 1 ms e as sondas de 5
  // minutos rodavam, na pratica, a cada 10 — dobrando o tempo ate o dono ser
  // avisado. Medido em producao: schedule 21:50:44.533 contra tick
  // 21:55:44.532.
  return (
    !Number.isFinite(last) ||
    now.getTime() - last >= probe.intervalMs - DUE_TOLERANCE_MS
  );
}

function scheduleKey(environment, check) {
  return `schedule:${environment}:${check}`;
}

function normalizeCheckError(error, fallback) {
  if (
    error &&
    typeof error.code === "string" &&
    /^[A-Z][A-Z0-9_]{0,63}$/u.test(error.code)
  ) {
    return { code: error.code, immediate: Boolean(error.immediate) };
  }
  return { code: fallback, immediate: false };
}
