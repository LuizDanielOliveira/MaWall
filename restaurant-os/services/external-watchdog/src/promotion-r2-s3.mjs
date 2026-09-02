import { AwsClient } from "aws4fetch";

const ENDPOINT =
  /^https:\/\/[a-f0-9]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com\/?$/u;
const BUCKET = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u;
const PREFIX = /^go-promotion\/$/u;
const CONTENT_ADDRESSED_KEY =
  /^go-promotion\/[0-9a-f]{40}\/[0-9a-f]{64}\.manifest\.json$/u;
const MAX_BYTES = 256 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;

export class PromotionR2Error extends Error {
  constructor(code) {
    super(code);
    this.name = "PromotionR2Error";
    this.code = code;
  }
}

/**
 * Promotion evidence has a separate read-only boundary from backup storage.
 * The API intentionally exposes GET only and accepts content-addressed keys.
 */
export function createPromotionR2ReadClient(
  {
    endpoint,
    bucket,
    accessKeyId,
    secretAccessKey,
    allowedPrefix,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  },
  { fetcher = fetch, AwsClientClass = AwsClient } = {},
) {
  const origin = validateEndpoint(endpoint);
  if (!BUCKET.test(bucket ?? "")) fail("PROMOTION_R2_BUCKET_INVALID");
  if (!PREFIX.test(allowedPrefix ?? "")) fail("PROMOTION_R2_PREFIX_INVALID");
  validateCredential(accessKeyId, "PROMOTION_R2_ACCESS_KEY_INVALID");
  validateCredential(secretAccessKey, "PROMOTION_R2_SECRET_KEY_INVALID");
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
    fail("PROMOTION_R2_TIMEOUT_INVALID");
  }
  if (typeof fetcher !== "function" || typeof AwsClientClass !== "function") {
    fail("PROMOTION_R2_DEPENDENCY_INVALID");
  }
  const signer = new AwsClientClass({
    accessKeyId,
    secretAccessKey,
    service: "s3",
    region: "auto",
    retries: 0,
  });

  return Object.freeze({
    async get(key) {
      if (!CONTENT_ADDRESSED_KEY.test(key ?? "")) {
        fail("PROMOTION_R2_KEY_NOT_CONTENT_ADDRESSED");
      }
      const url = new URL(
        `/${encodeURIComponent(bucket)}/${key
          .split("/")
          .map((part) => encodeURIComponent(part))
          .join("/")}`,
        origin,
      );
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response;
      try {
        const signed = await signer.sign(url, {
          method: "GET",
          redirect: "manual",
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
        response = await fetcher(signed);
      } catch {
        clearTimeout(timer);
        if (controller.signal.aborted) fail("PROMOTION_R2_READ_TIMEOUT");
        fail("PROMOTION_R2_READ_UNAVAILABLE");
      }
      try {
        if (!(response instanceof Response))
          fail("PROMOTION_R2_RESPONSE_INVALID");
        if (response.status >= 300 && response.status < 400) {
          await response.body?.cancel().catch(() => {});
          fail("PROMOTION_R2_REDIRECT_REFUSED");
        }
        if (response.status === 404) {
          await response.body?.cancel().catch(() => {});
          return null;
        }
        if (response.status !== 200) {
          await response.body?.cancel().catch(() => {});
          fail("PROMOTION_R2_HTTP_STATUS_INVALID");
        }
        const contentLength = response.headers.get("content-length");
        if (
          contentLength !== null &&
          (!/^[0-9]+$/u.test(contentLength) ||
            Number(contentLength) > MAX_BYTES)
        ) {
          await response.body?.cancel().catch(() => {});
          fail("PROMOTION_R2_BODY_TOO_LARGE");
        }
        const bytes = await readLimited(response, controller.signal);
        const exact = Uint8Array.from(bytes).buffer;
        return Object.freeze({ arrayBuffer: async () => exact.slice(0) });
      } finally {
        clearTimeout(timer);
      }
    },
  });
}

function validateEndpoint(value) {
  if (!ENDPOINT.test(value ?? "")) fail("PROMOTION_R2_ENDPOINT_INVALID");
  const url = new URL(value);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    fail("PROMOTION_R2_ENDPOINT_INVALID");
  }
  return url.origin;
}

function validateCredential(value, code) {
  if (
    typeof value !== "string" ||
    value.length < 32 ||
    value.length > 512 ||
    /[\u0000-\u0020\u007f]/u.test(value)
  ) {
    fail(code);
  }
}

async function readLimited(response, signal) {
  if (!response.body || typeof response.body.getReader !== "function") {
    fail("PROMOTION_R2_BODY_INVALID");
  }
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  let rejectOnAbort;
  const aborted = new Promise((_, reject) => {
    rejectOnAbort = () =>
      reject(new PromotionR2Error("PROMOTION_R2_READ_TIMEOUT"));
  });
  signal.addEventListener("abort", rejectOnAbort, { once: true });
  try {
    for (;;) {
      if (signal.aborted) fail("PROMOTION_R2_READ_TIMEOUT");
      const { done, value } = await Promise.race([reader.read(), aborted]);
      if (done) break;
      if (!(value instanceof Uint8Array)) fail("PROMOTION_R2_BODY_INVALID");
      size += value.byteLength;
      if (size > MAX_BYTES) fail("PROMOTION_R2_BODY_TOO_LARGE");
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    if (error instanceof PromotionR2Error) throw error;
    fail("PROMOTION_R2_BODY_READ_FAILED");
  } finally {
    signal.removeEventListener("abort", rejectOnAbort);
    reader.releaseLock();
  }
  if (size < 2) fail("PROMOTION_R2_BODY_INVALID");
  return Buffer.concat(
    chunks.map((chunk) => Buffer.from(chunk)),
    size,
  );
}

function fail(code) {
  throw new PromotionR2Error(code);
}
