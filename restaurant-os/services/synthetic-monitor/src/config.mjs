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
  const expectedProof = targetProof({
    apiOrigin,
    storeSlug,
    productId,
    expectedStoreName,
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

  return Object.freeze({
    enabled: true,
    apiOrigin,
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
    watchdogUrl: httpsUrl(environment.SYNTHETIC_WATCHDOG_URL),
    watchdogToken: longSecret(
      environment.SYNTHETIC_WATCHDOG_TOKEN,
      "SYNTHETIC_WATCHDOG_TOKEN_REQUIRED",
    ),
    releaseSha: fullSha(
      environment.APP_GIT_SHA ?? environment.RAILWAY_GIT_COMMIT_SHA,
    ),
  });
}

export function targetProof({
  apiOrigin,
  storeSlug,
  productId,
  expectedStoreName,
}) {
  return createHash("sha256")
    .update(
      [
        "mawall-synthetic-sandbox-v1",
        apiOrigin,
        storeSlug,
        productId,
        expectedStoreName,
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

function httpsOrigin(value) {
  const url = parsedUrl(value, "SYNTHETIC_API_ORIGIN_INVALID");
  if (
    url.protocol !== "https:" ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_API_ORIGIN_INVALID",
      "Synthetic API origin must be an HTTPS origin.",
    );
  }
  return url.origin;
}

function httpsUrl(value) {
  const url = parsedUrl(value, "SYNTHETIC_WATCHDOG_URL_INVALID");
  if (url.protocol !== "https:" || url.username || url.password || url.hash) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_WATCHDOG_URL_INVALID",
      "Synthetic watchdog URL must be HTTPS.",
    );
  }
  return url.toString();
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

function fullSha(value) {
  if (typeof value !== "string" || !/^[0-9a-f]{40}$/i.test(value)) {
    throw new SyntheticMonitorError(
      "SYNTHETIC_RELEASE_SHA_REQUIRED",
      "Synthetic release SHA must be a full commit SHA.",
    );
  }
  return value.toLowerCase();
}
