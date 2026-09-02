import { canonicalJson } from "./go-promotion-receipt.mjs";
import { parseStrictJson } from "./strict-json.mjs";

const MAX_RESPONSE_BYTES = 16 * 1024;
const MAX_REQUEST_BYTES = 512 * 1024;
const JWT = /^[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$/u;
const SAFE_AUDIENCE = /^[A-Za-z0-9][A-Za-z0-9._:/-]{2,255}$/u;

export class GoPromotionSignerHttpError extends Error {
  constructor(code) {
    super(code);
    this.name = "GoPromotionSignerHttpError";
    this.code = code;
  }
}

/**
 * Produces the deliberately tiny, non-exportable interface accepted by the
 * promotion gate. GitHub's OIDC request token and the resulting JWT live only
 * in this closure and are never returned, logged or attached to errors.
 */
export function createGitHubOidcReceiptSigner(
  { endpoint, audience, oidcRequestUrl, oidcRequestToken, timeoutMs = 15_000 },
  { fetcher = globalThis.fetch } = {},
) {
  const signerUrl = signerEndpoint(endpoint);
  const signerAudience = audienceForSigner(audience, signerUrl);
  const tokenUrl = githubOidcEndpoint(oidcRequestUrl, signerAudience);
  if (
    typeof oidcRequestToken !== "string" ||
    oidcRequestToken.length < 16 ||
    oidcRequestToken.length > 4096 ||
    /[\u0000-\u001f\u007f]/u.test(oidcRequestToken)
  ) {
    fail("GITHUB_OIDC_REQUEST_TOKEN_INVALID");
  }
  if (typeof fetcher !== "function") fail("SIGNER_FETCHER_INVALID");
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1_000 ||
    timeoutMs > 60_000
  ) {
    fail("SIGNER_TIMEOUT_INVALID");
  }

  return Object.freeze({
    sign: async (request) => {
      let body;
      try {
        body = canonicalJson(request);
      } catch {
        fail("SIGNER_REQUEST_INVALID");
      }
      if (Buffer.byteLength(body, "utf8") > MAX_REQUEST_BYTES) {
        fail("SIGNER_REQUEST_TOO_LARGE");
      }
      const oidc = await fetchJson(
        fetcher,
        tokenUrl,
        {
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${oidcRequestToken}`,
          },
          method: "GET",
          redirect: "manual",
        },
        timeoutMs,
        "GITHUB_OIDC",
      );
      if (!plainObject(oidc) || !JWT.test(oidc.value ?? "")) {
        fail("GITHUB_OIDC_RESPONSE_INVALID");
      }

      const signed = await fetchJson(
        fetcher,
        signerUrl,
        {
          body,
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${oidc.value}`,
            "Content-Type": "application/json",
          },
          method: "POST",
          redirect: "manual",
        },
        timeoutMs,
        "SIGNER",
      );
      if (!plainObject(signed)) fail("SIGNER_RESPONSE_INVALID");
      return signed;
    },
  });
}

function audienceForSigner(value, signerUrl) {
  if (!SAFE_AUDIENCE.test(value ?? "")) fail("SIGNER_AUDIENCE_INVALID");
  if (value !== new URL(signerUrl).origin) {
    fail("SIGNER_AUDIENCE_ENDPOINT_MISMATCH");
  }
  return value;
}

function signerEndpoint(value) {
  const url = strictHttpsUrl(value, "SIGNER_ENDPOINT_INVALID");
  if (url.search !== "" || url.pathname === "/" || isLocalOrIp(url.hostname)) {
    fail("SIGNER_ENDPOINT_INVALID");
  }
  return url.toString();
}

function githubOidcEndpoint(value, audience) {
  const url = strictHttpsUrl(value, "GITHUB_OIDC_REQUEST_URL_INVALID");
  if (
    !url.hostname.endsWith(".actions.githubusercontent.com") ||
    isLocalOrIp(url.hostname)
  ) {
    fail("GITHUB_OIDC_REQUEST_URL_INVALID");
  }
  url.searchParams.set("audience", audience);
  return url.toString();
}

function strictHttpsUrl(value, code) {
  let url;
  try {
    url = new URL(value);
  } catch {
    fail(code);
  }
  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.hash !== "" ||
    url.port !== ""
  ) {
    fail(code);
  }
  return url;
}

function isLocalOrIp(hostname) {
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    /^\d{1,3}(?:\.\d{1,3}){3}$/u.test(hostname) ||
    hostname.includes(":")
  );
}

async function fetchJson(fetcher, url, options, timeoutMs, label) {
  const controller = new AbortController();
  const timeoutMarker = Symbol("signer-timeout");
  let rejectTimeout;
  const timedOut = new Promise((_, reject) => {
    rejectTimeout = () => reject(timeoutMarker);
  });
  const timeout = setTimeout(() => {
    controller.abort();
    rejectTimeout();
  }, timeoutMs);
  try {
    let response;
    try {
      response = await Promise.race([
        fetcher(url, { ...options, signal: controller.signal }),
        timedOut,
      ]);
    } catch (error) {
      fail(
        error === timeoutMarker
          ? `${label}_REQUEST_TIMEOUT`
          : `${label}_REQUEST_FAILED`,
      );
    }
    if (
      !response ||
      response.status !== 200 ||
      response.type === "opaqueredirect"
    ) {
      fail(`${label}_HTTP_STATUS_INVALID`);
    }
    const contentLength = Number(response.headers?.get?.("content-length"));
    if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
      fail(`${label}_RESPONSE_TOO_LARGE`);
    }
    const text = await readBoundedText(
      response,
      timedOut,
      timeoutMarker,
      label,
    );
    try {
      return parseStrictJson(text);
    } catch {
      fail(`${label}_RESPONSE_JSON_INVALID`);
    }
  } finally {
    clearTimeout(timeout);
    controller.abort();
  }
}

async function readBoundedText(response, timedOut, timeoutMarker, label) {
  const reader = response.body?.getReader?.();
  if (!reader) fail(`${label}_RESPONSE_READ_FAILED`);
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      let part;
      try {
        part = await Promise.race([reader.read(), timedOut]);
      } catch (error) {
        fail(
          error === timeoutMarker
            ? `${label}_REQUEST_TIMEOUT`
            : `${label}_RESPONSE_READ_FAILED`,
        );
      }
      if (part.done) break;
      if (!(part.value instanceof Uint8Array)) {
        fail(`${label}_RESPONSE_READ_FAILED`);
      }
      size += part.value.byteLength;
      if (size > MAX_RESPONSE_BYTES) fail(`${label}_RESPONSE_TOO_LARGE`);
      chunks.push(Buffer.from(part.value));
    }
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(
        Buffer.concat(chunks, size),
      );
    } catch {
      fail(`${label}_RESPONSE_JSON_INVALID`);
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function plainObject(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function fail(code) {
  throw new GoPromotionSignerHttpError(code);
}
