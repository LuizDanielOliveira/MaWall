import { createHash } from "node:crypto";
import { SyntheticMonitorError } from "./errors.mjs";

const ENABLE_ACK = "CREATE_AND_CANCEL_SANDBOX_ORDER";
const REQUIRED_VOLUME_MOUNT = "/var/lib/mawall-synthetic";
const REQUIRED_STATE_FILE = `${REQUIRED_VOLUME_MOUNT}/pending.json`;

export function readSyntheticConfig(environment = process.env) {
  const enabled = environment.SYNTHETIC_MONITOR_ENABLED === "true";
  if (!enabled) return Object.freeze({ enabled: false });

  const volumeMount = environment.RAILWAY_VOLUME_MOUNT_PATH;
  if (volumeMount !== REQUIRED_VOLUME_MOUNT) {
    throw new SyntheticMonitorError(
      volumeMount
        ? "SYNTHETIC_REQUIRED_VOLUME_INVALID"
        : "SYNTHETIC_REQUIRED_VOLUME_MISSING",
      "Synthetic persistent volume is missing or mounted at the wrong path.",
    );
  }
  if (
    environment.SYNTHETIC_STATE_FILE !== undefined &&
    environment.SYNTHETIC_STATE_FILE !== REQUIRED_STATE_FILE
  ) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_STATE_FILE_INVALID",
      "Synthetic state file must stay inside the required persistent volume.",
    );
  }

  const apiOrigin = httpsOrigin(environment.SYNTHETIC_API_ORIGIN);
  // A guarda CSRF/Origin da API exige `Origin` em toda mutacao publica sem
  // transporte assinado (medido ao vivo em 21/08: SYNTHETIC_HTTP_403 a cada
  // tick). O robo declara a origem da vitrine que ele finge ser — e ela entra
  // na PROVA, para que a atestacao cubra tambem qual origem sera reivindicada.
  const publicOrigin = httpsOrigin(
    environment.SYNTHETIC_PUBLIC_ORIGIN,
    "SYNTHETIC_PUBLIC_ORIGIN_INVALID",
  );
  const storeSlug = requiredText(
    environment.SYNTHETIC_STORE_SLUG,
    "SYNTHETIC_STORE_SLUG_REQUIRED",
  );
  if (!/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/.test(storeSlug)) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_STORE_SLUG_INVALID",
      "Synthetic store slug is invalid.",
    );
  }
  const productId = requiredText(
    environment.SYNTHETIC_PRODUCT_ID,
    "SYNTHETIC_PRODUCT_ID_REQUIRED",
  );
  if (!/^[0-9a-f-]{36}$/i.test(productId)) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_PRODUCT_ID_INVALID",
      "Synthetic product id must be a UUID.",
    );
  }
  const expectedStoreName = requiredText(
    environment.SYNTHETIC_EXPECTED_STORE_NAME,
    "SYNTHETIC_EXPECTED_STORE_NAME_REQUIRED",
  );
  const watchdogUrl = heartbeatUrl(environment.SYNTHETIC_WATCHDOG_URL);
  const expectedProof = targetProof({
    apiOrigin,
    publicOrigin,
    storeSlug,
    productId,
    expectedStoreName,
    watchdogUrl,
  });
  if (environment.SYNTHETIC_SANDBOX_PROOF !== expectedProof) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_SANDBOX_PROOF_INVALID",
      "Synthetic target has not been explicitly attested.",
    );
  }
  if (environment.SYNTHETIC_EFFECTS_ACK !== ENABLE_ACK) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_EFFECTS_ACK_REQUIRED",
      "Synthetic effects acknowledgement is required.",
    );
  }

  const environmentName = requiredText(
    environment.SYNTHETIC_ENVIRONMENT,
    "SYNTHETIC_ENVIRONMENT_REQUIRED",
  );
  if (!/^[a-z][a-z0-9-]{1,31}$/.test(environmentName)) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_ENVIRONMENT_INVALID",
      "Synthetic environment is invalid.",
    );
  }
  const releaseIdentity = readReleaseIdentity(environment);

  return Object.freeze({
    enabled: true,
    apiOrigin,
    publicOrigin,
    storeSlug,
    productId,
    expectedStoreName,
    expectedProof,
    environment: environmentName,
    quantity: integer(environment.SYNTHETIC_PRODUCT_QUANTITY ?? "1", 1, 20),
    maxTotalCents: integer(
      environment.SYNTHETIC_MAX_TOTAL_CENTS ?? "5000",
      1,
      100_000,
    ),
    timeoutMs: integer(
      environment.SYNTHETIC_HTTP_TIMEOUT_MS ?? "10000",
      1_000,
      30_000,
    ),
    stateFile: REQUIRED_STATE_FILE,
    watchdogUrl,
    watchdogToken: longSecret(
      environment.SYNTHETIC_WATCHDOG_TOKEN,
      "SYNTHETIC_WATCHDOG_TOKEN_REQUIRED",
    ),
    // A ADMISSAO PROPRIA NA API (02/10/2026, decisao D6). Desde 01/10 o
    // Turnstile guarda o POST de pedido, e o robo nao resolve desafio: sem
    // este segredo cada ciclo morre em SYNTHETIC_HTTP_400
    // PUBLIC_CHECKOUT_CAPTCHA_REQUIRED. OPCIONAL de proposito — numa API sem
    // captcha o robo segue funcionando sem ele —, mas presente e curto e erro
    // alto: um segredo truncado so trocaria o vermelho de lugar. Fica FORA da
    // prova sandbox: e credencial, nao identidade do alvo, e girar o segredo
    // nao pode exigir reatestar a filial.
    admissionSecret: optionalLongSecret(
      environment.SYNTHETIC_MONITOR_ADMISSION_SECRET,
      "SYNTHETIC_ADMISSION_SECRET_INVALID",
    ),
    ...releaseIdentity,
  });
}

export function targetProof({
  apiOrigin,
  publicOrigin,
  storeSlug,
  productId,
  expectedStoreName,
  watchdogUrl,
}) {
  // v3: a origem publica reivindicada entrou na atestacao (21/08). Provas v2
  // antigas param de validar de proposito — atestacao parcial nao e atestacao.
  return createHash("sha256")
    .update(
      [
        "mawall-synthetic-sandbox-v3",
        apiOrigin,
        publicOrigin,
        storeSlug,
        productId,
        expectedStoreName,
        watchdogUrl,
      ].join("\n"),
    )
    .digest("hex");
}

function requiredText(value, code) {
  if (typeof value !== "string" || !value.trim() || value.length > 200) {
    throw new SyntheticMonitorError(code, "Required synthetic config missing.");
  }
  return value.trim();
}

function integer(value, minimum, maximum) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < minimum || parsed > maximum) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_INTEGER_INVALID",
      "Synthetic integer config is invalid.",
    );
  }
  return parsed;
}

function httpsOrigin(value, code = "SYNTHETIC_API_ORIGIN_INVALID") {
  const url = parsedUrl(value, code);
  if (
    url.protocol !== "https:" ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new SyntheticMonitorError(
      code,
      "Synthetic origin must be an HTTPS origin.",
    );
  }
  return url.origin;
}

function heartbeatUrl(value) {
  const url = parsedUrl(value, "SYNTHETIC_WATCHDOG_URL_INVALID");
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== "/heartbeat" ||
    url.search ||
    url.hash ||
    url.hostname.endsWith(".")
  ) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_WATCHDOG_URL_INVALID",
      "Synthetic watchdog URL must be a canonical HTTPS /heartbeat endpoint.",
    );
  }
  return `${url.origin}/heartbeat`;
}

function parsedUrl(value, code) {
  try {
    return new URL(requiredText(value, code));
  } catch (error) {
    if (error instanceof SyntheticMonitorError) throw error;
    throw new SyntheticMonitorError(code, "Synthetic URL is invalid.");
  }
}

function longSecret(value, code) {
  const secret = requiredText(value, code);
  if (Buffer.byteLength(secret) < 32) {
    throw new SyntheticMonitorError(code, "Synthetic secret is too short.");
  }
  return secret;
}

// Ausente ou vazio = `null` (sem admissao). Presente: as mesmas regras de
// `longSecret` — 32+ bytes (o piso que a API tambem exige) e o teto de 200 de
// `requiredText`, abaixo do corte de 512 que a API aplica ao cabecalho.
function optionalLongSecret(value, code) {
  if (value === undefined || value === null) return null;
  if (typeof value === "string" && value.trim() === "") return null;
  return longSecret(value, code);
}

function readReleaseIdentity(environment) {
  const explicit = optionalFullSha(environment.APP_GIT_SHA);
  const platform = optionalFullSha(environment.RAILWAY_GIT_COMMIT_SHA);
  if (explicit && platform && explicit !== platform) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_RELEASE_SHA_CONFLICT",
      "APP_GIT_SHA and RAILWAY_GIT_COMMIT_SHA must identify the same release.",
    );
  }
  const releaseSha = platform ?? explicit;
  if (!releaseSha) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_RELEASE_SHA_REQUIRED",
      "Synthetic release SHA must be a full commit SHA.",
    );
  }
  return Object.freeze({
    releaseSha,
    releaseShaSource: platform ? "RAILWAY_GIT_COMMIT_SHA" : "APP_GIT_SHA",
  });
}

function optionalFullSha(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || !value.trim()) return null;
  const candidate = value.trim().toLowerCase();
  if (!/^[0-9a-f]{40}$/u.test(candidate)) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_RELEASE_SHA_INVALID",
      "Synthetic release SHA must be a full commit SHA.",
    );
  }
  return candidate;
}
