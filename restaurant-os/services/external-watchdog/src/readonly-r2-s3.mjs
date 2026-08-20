import { AwsClient } from "aws4fetch";

const MAX_LIST_BYTES = 1024 * 1024;
const MAX_MANIFEST_BYTES = 256 * 1024;
const MAX_KEY_BYTES = 1024;
const MAX_CURSOR_BYTES = 2048;
const MAX_SESSION_TOKEN_BYTES = 16 * 1024;
const DEFAULT_REQUEST_TIMEOUT_MS = 4_000;
const MAX_REQUEST_TIMEOUT_MS = 30_000;
const R2_ENDPOINT_HOST =
  /^[a-f0-9]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com$/u;
const R2_ENDPOINT =
  /^https:\/\/[a-f0-9]{32}(?:\.(?:eu|fedramp))?\.r2\.cloudflarestorage\.com\/?$/u;
const BUCKET_NAME = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/u;
const CURSOR = /^[A-Za-z0-9._~+/=-]+$/u;
const XML_DECLARATION = /^<\?xml version="1\.0" encoding="UTF-8"\?>\s*/u;
const CRITICAL_XML_PARENT = Object.freeze({
  ListBucketResult: null,
  IsTruncated: "ListBucketResult",
  NextContinuationToken: "ListBucketResult",
  Contents: "ListBucketResult",
  Key: "Contents",
  LastModified: "Contents",
  Size: "Contents",
});

export class ReadOnlyR2Error extends Error {
  constructor(code) {
    super(code);
    this.name = "ReadOnlyR2Error";
    this.code = code;
  }
}

/**
 * Adapter deliberately exposing only the three reads used by the watchdog.
 * The credential behind it must be an R2 S3 token scoped to Object Read Only.
 * No native R2 binding is accepted because that binding also grants put/delete.
 */
export function createReadOnlyR2Client(
  {
    endpoint,
    bucket,
    accessKeyId,
    secretAccessKey,
    sessionToken = null,
    allowedPrefix,
    timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
  },
  { fetcher = fetch, AwsClientClass = AwsClient } = {},
) {
  const origin = validateEndpoint(endpoint);
  validateBucket(bucket);
  validateCredential(accessKeyId, "R2_S3_ACCESS_KEY_ID_INVALID");
  validateCredential(secretAccessKey, "R2_S3_SECRET_ACCESS_KEY_INVALID");
  if (sessionToken !== null) {
    validateSessionToken(sessionToken);
  }
  validatePrefix(allowedPrefix);
  validateTimeout(timeoutMs);
  if (typeof fetcher !== "function" || typeof AwsClientClass !== "function") {
    throw new ReadOnlyR2Error("R2_S3_CLIENT_INVALID");
  }

  const signer = new AwsClientClass({
    accessKeyId,
    secretAccessKey,
    ...(sessionToken ? { sessionToken } : {}),
    service: "s3",
    region: "auto",
    retries: 0,
  });

  async function request(url, method) {
    const signal = AbortSignal.timeout(timeoutMs);
    let signed;
    try {
      signed = await beforeTimeout(
        signer.sign(url, {
          method,
          redirect: "manual",
          signal,
          headers: { Accept: method === "HEAD" ? "*/*" : "application/xml" },
        }),
        signal,
      );
    } catch (error) {
      if (error instanceof ReadOnlyR2Error) throw error;
      throw new ReadOnlyR2Error("R2_S3_SIGNING_FAILED");
    }
    let response;
    try {
      response = await beforeTimeout(fetcher(signed), signal);
    } catch (error) {
      if (error instanceof ReadOnlyR2Error) throw error;
      throw new ReadOnlyR2Error("R2_S3_READ_UNAVAILABLE");
    }
    if (!(response instanceof Response)) {
      throw new ReadOnlyR2Error("R2_S3_RESPONSE_INVALID");
    }
    if (response.status >= 300 && response.status < 400) {
      await cancelBody(response, signal);
      throw new ReadOnlyR2Error("R2_S3_REDIRECT_REFUSED");
    }
    return { response, signal };
  }

  return Object.freeze({
    async list({ prefix, limit, cursor } = {}) {
      if (
        prefix !== allowedPrefix ||
        !Number.isSafeInteger(limit) ||
        limit < 1 ||
        limit > 1_000 ||
        (cursor !== undefined && !validCursor(cursor))
      ) {
        throw new ReadOnlyR2Error("R2_S3_LIST_ARGUMENT_INVALID");
      }
      const url = bucketUrl(origin, bucket);
      url.searchParams.set("list-type", "2");
      url.searchParams.set("prefix", prefix);
      url.searchParams.set("max-keys", String(limit));
      if (cursor) url.searchParams.set("continuation-token", cursor);
      const { response, signal } = await request(url, "GET");
      await assertSuccess(response, false, signal);
      const bytes = await readBodyLimited(response, MAX_LIST_BYTES, signal);
      return parseListResponse(bytes, { prefix, limit });
    },

    async get(key) {
      validateObjectKey(key, allowedPrefix, ".manifest.json");
      const { response, signal } = await request(
        objectUrl(origin, bucket, key),
        "GET",
      );
      if (response.status === 404) {
        await cancelBody(response, signal);
        return null;
      }
      await assertSuccess(response, false, signal);
      const bytes = await readBodyLimited(response, MAX_MANIFEST_BYTES, signal);
      return Object.freeze({
        arrayBuffer: async () => bytes.slice().buffer,
      });
    },

    async head(key) {
      validateObjectKey(key, allowedPrefix, ".dump.age");
      const { response, signal } = await request(
        objectUrl(origin, bucket, key),
        "HEAD",
      );
      if (response.status === 404) {
        await cancelBody(response, signal);
        return null;
      }
      await assertSuccess(response, true, signal);
      const size = strictUnsignedInteger(
        response.headers.get("content-length"),
        "R2_S3_HEAD_INVALID",
      );
      return Object.freeze({
        size,
        customMetadata: Object.freeze({
          "backup-id": response.headers.get("x-amz-meta-backup-id"),
          "encrypted-sha256": response.headers.get(
            "x-amz-meta-encrypted-sha256",
          ),
          environment: response.headers.get("x-amz-meta-environment"),
          "schema-version": response.headers.get("x-amz-meta-schema-version"),
        }),
      });
    },
  });
}

function validateEndpoint(value) {
  if (typeof value !== "string" || !R2_ENDPOINT.test(value)) {
    throw new ReadOnlyR2Error("R2_S3_ENDPOINT_INVALID");
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new ReadOnlyR2Error("R2_S3_ENDPOINT_INVALID");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    !R2_ENDPOINT_HOST.test(url.hostname)
  ) {
    throw new ReadOnlyR2Error("R2_S3_ENDPOINT_INVALID");
  }
  return url.origin;
}

function validateBucket(value) {
  if (typeof value !== "string" || !BUCKET_NAME.test(value)) {
    throw new ReadOnlyR2Error("R2_S3_BUCKET_INVALID");
  }
}

function validateCredential(value, code) {
  if (
    typeof value !== "string" ||
    value.length < 32 ||
    value.length > 512 ||
    /[\u0000-\u0020\u007f]/u.test(value)
  ) {
    throw new ReadOnlyR2Error(code);
  }
}

function validateSessionToken(value) {
  if (
    typeof value !== "string" ||
    value.length < 32 ||
    new TextEncoder().encode(value).byteLength > MAX_SESSION_TOKEN_BYTES ||
    /[\u0000-\u0020\u007f]/u.test(value)
  ) {
    throw new ReadOnlyR2Error("R2_S3_SESSION_TOKEN_INVALID");
  }
}

function validateTimeout(value) {
  if (
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > MAX_REQUEST_TIMEOUT_MS
  ) {
    throw new ReadOnlyR2Error("R2_S3_TIMEOUT_INVALID");
  }
}

function validatePrefix(value) {
  if (
    typeof value !== "string" ||
    !/^mawall-(production|staging)\/daily\/$/u.test(value)
  ) {
    throw new ReadOnlyR2Error("R2_S3_PREFIX_INVALID");
  }
}

function validCursor(value) {
  return (
    typeof value === "string" &&
    Buffer.byteLength(value, "utf8") <= MAX_CURSOR_BYTES &&
    CURSOR.test(value)
  );
}

function validateObjectKey(value, prefix, suffix) {
  if (
    typeof value !== "string" ||
    Buffer.byteLength(value, "utf8") > MAX_KEY_BYTES ||
    !value.startsWith(prefix) ||
    !value.endsWith(suffix) ||
    /[\\%\u0000-\u001f\u007f]/u.test(value) ||
    value.includes("//") ||
    value.split("/").some((part) => part === "." || part === "..") ||
    !/^mawall-(production|staging)\/daily\/\d{4}\/\d{2}\/\d{8}T\d{6}Z_[a-f0-9]{40}_[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\.(?:dump\.age|manifest\.json)$/u.test(
      value,
    )
  ) {
    throw new ReadOnlyR2Error("R2_S3_OBJECT_KEY_INVALID");
  }
}

function bucketUrl(origin, bucket) {
  return new URL(`${encodeURIComponent(bucket)}`, `${origin}/`);
}

function objectUrl(origin, bucket, key) {
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  return new URL(`${encodeURIComponent(bucket)}/${encodedKey}`, `${origin}/`);
}

async function assertSuccess(response, head, signal) {
  if (response.status === 401 || response.status === 403) {
    await cancelBody(response, signal);
    throw new ReadOnlyR2Error("R2_S3_AUTHORIZATION_FAILED");
  }
  if (response.status !== 200) {
    await cancelBody(response, signal);
    throw new ReadOnlyR2Error("R2_S3_READ_FAILED");
  }
  if (head && response.body !== null) {
    await cancelBody(response, signal);
    throw new ReadOnlyR2Error("R2_S3_HEAD_INVALID");
  }
}

async function readBodyLimited(response, maxBytes, signal) {
  const encoding = response.headers.get("content-encoding");
  if (encoding && encoding.toLowerCase() !== "identity") {
    await cancelBody(response, signal);
    throw new ReadOnlyR2Error("R2_S3_RESPONSE_ENCODING_INVALID");
  }
  const declared = response.headers.get("content-length");
  let expected = null;
  if (declared !== null) {
    try {
      expected = strictUnsignedInteger(declared, "R2_S3_RESPONSE_SIZE_INVALID");
    } catch (error) {
      await cancelBody(response, signal);
      throw error;
    }
  }
  if (expected !== null && expected > maxBytes) {
    await cancelBody(response, signal);
    throw new ReadOnlyR2Error("R2_S3_RESPONSE_TOO_LARGE");
  }
  if (!response.body) {
    if (expected === 0) return new Uint8Array();
    throw new ReadOnlyR2Error("R2_S3_RESPONSE_BODY_MISSING");
  }
  let reader;
  try {
    reader = response.body.getReader();
  } catch {
    await cancelBody(response, signal);
    throw new ReadOnlyR2Error("R2_S3_RESPONSE_READ_FAILED");
  }
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await beforeTimeout(reader.read(), signal);
      if (done) break;
      if (!(value instanceof Uint8Array)) {
        throw new ReadOnlyR2Error("R2_S3_RESPONSE_BODY_INVALID");
      }
      total += value.byteLength;
      if (total > maxBytes) {
        throw new ReadOnlyR2Error("R2_S3_RESPONSE_TOO_LARGE");
      }
      chunks.push(value.slice());
    }
  } catch (error) {
    await cancelReader(reader, signal);
    if (error instanceof ReadOnlyR2Error) throw error;
    throw new ReadOnlyR2Error("R2_S3_RESPONSE_READ_FAILED");
  }
  if (expected !== null && expected !== total) {
    throw new ReadOnlyR2Error("R2_S3_RESPONSE_SIZE_MISMATCH");
  }
  const output = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

function parseListResponse(bytes, { prefix, limit }) {
  let xml;
  try {
    xml = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
  }
  xml = xml.replace(XML_DECLARATION, "").trim();
  if (/<!|<\?/u.test(xml)) {
    throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
  }
  assertWellFormedXml(xml);
  const root =
    /^<ListBucketResult(?: xmlns="http:\/\/s3\.amazonaws\.com\/doc\/2006-03-01\/")?>([\s\S]*)<\/ListBucketResult>$/u.exec(
      xml,
    );
  if (!root) throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
  const body = root[1];
  const truncatedText = oneTag(body, "IsTruncated", true);
  if (truncatedText !== "true" && truncatedText !== "false") {
    throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
  }
  const truncated = truncatedText === "true";
  const cursorText = oneTag(body, "NextContinuationToken", false);
  const cursor = cursorText === null ? null : decodeXml(cursorText);
  if ((truncated && !validCursor(cursor)) || (!truncated && cursor !== null)) {
    throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
  }

  const contents = [...body.matchAll(/<Contents>([\s\S]*?)<\/Contents>/gu)];
  if (contents.length > limit) {
    throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
  }
  const seen = new Set();
  const objects = contents.map((match) => {
    const key = decodeXml(oneTag(match[1], "Key", true));
    validateObjectKeyByPrefix(key, prefix);
    if (seen.has(key)) throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
    seen.add(key);
    const size = strictUnsignedInteger(
      oneTag(match[1], "Size", true),
      "R2_S3_LIST_XML_INVALID",
    );
    const uploadedRaw = decodeXml(oneTag(match[1], "LastModified", true));
    const uploadedMs = Date.parse(uploadedRaw);
    if (
      !Number.isFinite(uploadedMs) ||
      new Date(uploadedMs).toISOString() !== uploadedRaw
    ) {
      throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
    }
    return Object.freeze({ key, size, uploaded: new Date(uploadedMs) });
  });
  return Object.freeze({
    objects: Object.freeze(objects),
    truncated,
    ...(cursor ? { cursor } : {}),
  });
}

function validateObjectKeyByPrefix(key, prefix) {
  const suffix = key.endsWith(".manifest.json")
    ? ".manifest.json"
    : key.endsWith(".dump.age")
      ? ".dump.age"
      : null;
  if (!suffix) throw new ReadOnlyR2Error("R2_S3_OBJECT_KEY_INVALID");
  validateObjectKey(key, prefix, suffix);
}

function oneTag(xml, name, required) {
  const expression = new RegExp(`<${name}>([^<]*)<\\/${name}>`, "gu");
  const values = [...xml.matchAll(expression)];
  if (values.length === 0 && !required) return null;
  if (values.length !== 1) {
    throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
  }
  return values[0][1];
}

function decodeXml(value) {
  try {
    return value.replace(
      /&(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9A-Fa-f]{1,6});/gu,
      (entity) => {
        const named = {
          "&amp;": "&",
          "&lt;": "<",
          "&gt;": ">",
          "&quot;": '"',
          "&apos;": "'",
        }[entity];
        if (named !== undefined) return named;
        const point = entity.startsWith("&#x")
          ? Number.parseInt(entity.slice(3, -1), 16)
          : Number.parseInt(entity.slice(2, -1), 10);
        if (!Number.isInteger(point) || !validXmlCodePoint(point)) {
          throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
        }
        return String.fromCodePoint(point);
      },
    );
  } catch (error) {
    if (error instanceof ReadOnlyR2Error) throw error;
    throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
  }
}

function assertWellFormedXml(xml) {
  const tag = /<(\/?)([A-Za-z_][A-Za-z0-9_.:-]*)([^<>]*?)(\/?)>/uy;
  const stack = [];
  let offset = 0;
  let roots = 0;
  while (offset < xml.length) {
    if (xml[offset] !== "<") {
      const next = xml.indexOf("<", offset);
      const end = next === -1 ? xml.length : next;
      const text = xml.slice(offset, end);
      assertXmlText(text);
      if (stack.length === 0 && /[^ \t\r\n]/u.test(text)) {
        throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
      }
      offset = end;
      continue;
    }

    tag.lastIndex = offset;
    const match = tag.exec(xml);
    if (!match) throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
    const [, closing, name, attributes, selfClosing] = match;
    if (closing) {
      if (selfClosing || attributes.trim()) {
        throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
      }
      if (stack.pop() !== name) {
        throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
      }
    } else {
      assertXmlAttributes(attributes);
      if (Object.hasOwn(CRITICAL_XML_PARENT, name)) {
        const invalidParent =
          CRITICAL_XML_PARENT[name] !== (stack.at(-1) ?? null);
        // Every field consumed below has one canonical element shape.  In
        // particular, an attributed/self-closing Contents element must not be
        // accepted structurally and then silently skipped by the extractor.
        const invalidShape =
          Boolean(selfClosing) ||
          (name !== "ListBucketResult" && Boolean(attributes.trim()));
        if (invalidParent || invalidShape) {
          throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
        }
      }
      if (stack.length === 0) roots += 1;
      if (!selfClosing) stack.push(name);
    }
    offset = tag.lastIndex;
  }
  if (roots !== 1 || stack.length !== 0) {
    throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
  }
}

function assertXmlAttributes(value) {
  const attribute =
    /([A-Za-z_][A-Za-z0-9_.:-]*)[ \t\r\n]*=[ \t\r\n]*(?:"([^"<]*)"|'([^'<]*)')/uy;
  const seen = new Set();
  let offset = 0;
  while (offset < value.length) {
    const separator = offset;
    while (isXmlWhitespace(value[offset])) offset += 1;
    if (offset === value.length) return;
    if (offset === separator) {
      throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
    }
    attribute.lastIndex = offset;
    const match = attribute.exec(value);
    if (!match || seen.has(match[1])) {
      throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
    }
    seen.add(match[1]);
    assertXmlText(match[2] ?? match[3]);
    offset = attribute.lastIndex;
  }
}

function isXmlWhitespace(value) {
  return value === " " || value === "\t" || value === "\r" || value === "\n";
}

function assertXmlText(value) {
  if (
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(value) ||
    value.includes("]]>")
  ) {
    throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
  }
  const entity = /&(?:amp|lt|gt|quot|apos|#\d{1,7}|#x[0-9A-Fa-f]{1,6});/gy;
  let offset = 0;
  while (true) {
    const start = value.indexOf("&", offset);
    if (start === -1) return;
    entity.lastIndex = start;
    const match = entity.exec(value);
    if (!match) throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
    if (match[0].startsWith("&#")) {
      const point = match[0].startsWith("&#x")
        ? Number.parseInt(match[0].slice(3, -1), 16)
        : Number.parseInt(match[0].slice(2, -1), 10);
      if (!validXmlCodePoint(point)) {
        throw new ReadOnlyR2Error("R2_S3_LIST_XML_INVALID");
      }
    }
    offset = entity.lastIndex;
  }
}

function validXmlCodePoint(point) {
  return (
    Number.isInteger(point) &&
    (point === 0x9 ||
      point === 0xa ||
      point === 0xd ||
      (point >= 0x20 && point <= 0xd7ff) ||
      (point >= 0xe000 && point <= 0xfffd) ||
      (point >= 0x10000 && point <= 0x10ffff))
  );
}

function beforeTimeout(promise, signal) {
  if (signal.aborted) {
    Promise.resolve(promise).catch(() => undefined);
    return Promise.reject(new ReadOnlyR2Error("R2_S3_READ_TIMEOUT"));
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (operation, value) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      operation(value);
    };
    const onAbort = () =>
      finish(reject, new ReadOnlyR2Error("R2_S3_READ_TIMEOUT"));
    signal.addEventListener("abort", onAbort, { once: true });
    Promise.resolve(promise).then(
      (value) => finish(resolve, value),
      (error) => finish(reject, error),
    );
  });
}

async function cancelBody(response, signal) {
  if (!response?.body) return;
  try {
    await beforeTimeout(response.body.cancel(), signal);
  } catch {
    // Cancellation is best effort after the operation has already failed.
  }
}

async function cancelReader(reader, signal) {
  try {
    await beforeTimeout(reader.cancel(), signal);
  } catch {
    // Cancellation is best effort after the operation has already failed.
  }
}

function strictUnsignedInteger(value, code) {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d*)$/u.test(value)) {
    throw new ReadOnlyR2Error(code);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 0) {
    throw new ReadOnlyR2Error(code);
  }
  return parsed;
}
