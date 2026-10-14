import assert from "node:assert/strict";
import test from "node:test";

import {
  ReadOnlyR2Error,
  createReadOnlyR2Client,
} from "../src/readonly-r2-s3.mjs";
import { BACKUP_ID, SHA } from "./helpers.mjs";

const PREFIX = "mawall-production/daily/";
const MANIFEST_KEY = `${PREFIX}2026/08/20260812T055500Z_${SHA}_${BACKUP_ID}.manifest.json`;
const OBJECT_KEY = MANIFEST_KEY.replace(".manifest.json", ".dump.age");
const ENDPOINT = `https://${"a".repeat(32)}.r2.cloudflarestorage.com`;
const ACCESS_KEY_ID = "r".repeat(32);
const SECRET_ACCESS_KEY = "s".repeat(64);

function client(fetcher, configuration = {}, dependencies = {}) {
  return createReadOnlyR2Client(
    {
      endpoint: ENDPOINT,
      bucket: "mawall-backups",
      accessKeyId: ACCESS_KEY_ID,
      secretAccessKey: SECRET_ACCESS_KEY,
      allowedPrefix: PREFIX,
      ...configuration,
    },
    { fetcher, ...dependencies },
  );
}

function temporarySessionToken() {
  const header = Buffer.from(
    JSON.stringify({ alg: "HS256", typ: "JWT" }),
  ).toString("base64url");
  const claims = Buffer.from(
    JSON.stringify({
      bucket: "mawall-backups",
      scope: "object-read-only",
      actions: ["ListObjectsV2", "GetObject", "HeadObject"],
      paths: { prefixPaths: [PREFIX], objectPaths: [] },
      sub: "a".repeat(32),
      iss: ACCESS_KEY_ID,
      aud: new URL(ENDPOINT).hostname,
      iat: 1_787_241_600,
      exp: 1_787_242_500,
    }),
  ).toString("base64url");
  const jwt = `${header}.${claims}.${"s".repeat(43)}`;
  return Buffer.from(`jwt/${jwt}`).toString("base64");
}

function hangingResponse(
  headers = {},
  onCancel = () => undefined,
  status = 200,
  chunk = "<ListBucketResult>",
) {
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(chunk));
      },
      cancel() {
        onCancel();
      },
    }),
    { status, headers },
  );
}

function response(body, init = {}) {
  const bytes =
    typeof body === "string" ? new TextEncoder().encode(body) : body;
  return new Response(bytes, {
    ...init,
    headers: {
      "content-length": String(bytes.byteLength),
      ...(init.headers ?? {}),
    },
  });
}

function listXml({ truncated = false, cursor = null } = {}) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Name>mawall-backups</Name>
  <Prefix>${PREFIX}</Prefix>
  <IsTruncated>${truncated}</IsTruncated>
  ${cursor ? `<NextContinuationToken>${cursor}</NextContinuationToken>` : ""}
  <Contents>
    <Key>${MANIFEST_KEY}</Key>
    <LastModified>2026-08-12T06:00:00.000Z</LastModified>
    <Size>123</Size>
  </Contents>
</ListBucketResult>`;
}

test("S3 read-only adapter signs and exposes only bounded list/get/head", async () => {
  const calls = [];
  const manifest = new TextEncoder().encode('{"schemaVersion":1}');
  const backups = client(async (request) => {
    assert.ok(request instanceof Request);
    calls.push(request);
    assert.equal(request.redirect, "manual");
    assert.equal(request.signal.aborted, false);
    assert.match(
      request.headers.get("authorization") ?? "",
      /^AWS4-HMAC-SHA256/u,
    );
    assert.doesNotMatch(
      request.headers.get("authorization") ?? "",
      new RegExp(SECRET_ACCESS_KEY, "u"),
    );
    const url = new URL(request.url);
    assert.equal(url.username, "");
    assert.equal(url.password, "");
    if (url.searchParams.get("list-type") === "2") {
      assert.equal(url.searchParams.get("prefix"), PREFIX);
      assert.equal(url.searchParams.get("max-keys"), "1000");
      return response(listXml({ truncated: true, cursor: "next-token_1=" }), {
        status: 200,
      });
    }
    if (request.method === "GET") {
      assert.ok(
        url.pathname.endsWith(encodeURIComponent(BACKUP_ID) + ".manifest.json"),
      );
      return response(manifest, { status: 200 });
    }
    assert.equal(request.method, "HEAD");
    return new Response(null, {
      status: 200,
      headers: {
        "content-length": "456",
        "x-amz-meta-backup-id": BACKUP_ID,
        "x-amz-meta-encrypted-sha256": "e".repeat(64),
        "x-amz-meta-environment": "production",
        "x-amz-meta-schema-version": "1",
      },
    });
  });

  assert.deepEqual(Object.keys(backups).sort(), ["get", "head", "list"]);
  const listed = await backups.list({ prefix: PREFIX, limit: 1_000 });
  assert.equal(listed.truncated, true);
  assert.equal(listed.cursor, "next-token_1=");
  assert.deepEqual(listed.objects, [
    {
      key: MANIFEST_KEY,
      size: 123,
      uploaded: new Date("2026-08-12T06:00:00.000Z"),
    },
  ]);
  assert.deepEqual(
    new Uint8Array(await (await backups.get(MANIFEST_KEY)).arrayBuffer()),
    manifest,
  );
  assert.deepEqual(await backups.head(OBJECT_KEY), {
    size: 456,
    customMetadata: {
      "backup-id": BACKUP_ID,
      "encrypted-sha256": "e".repeat(64),
      environment: "production",
      "schema-version": "1",
    },
  });
  assert.equal(calls.length, 3);
});

test("adapter refuses widened prefixes, unsafe keys and write-shaped methods before fetch", async () => {
  let fetched = 0;
  const backups = client(async () => {
    fetched += 1;
    throw new Error("network must not be reached");
  });
  for (const operation of [
    () => backups.list({ prefix: "mawall-production/", limit: 1_000 }),
    () => backups.list({ prefix: PREFIX, limit: 1_001 }),
    () => backups.list({ prefix: PREFIX, limit: 1, cursor: "bad token" }),
    () => backups.get(`${PREFIX}../secret.manifest.json`),
    () => backups.get(OBJECT_KEY),
    () => backups.head(MANIFEST_KEY),
    () => backups.head(`${OBJECT_KEY}%2fother`),
  ]) {
    await assert.rejects(operation, ReadOnlyR2Error);
  }
  assert.equal("put" in backups, false);
  assert.equal("delete" in backups, false);
  assert.equal(fetched, 0);
});

test("adapter rejects redirects, authorization failures and oversized bodies without echoing them", async () => {
  const secretSentinel = "TOP_SECRET_RESPONSE_VALUE";
  for (const [status, code] of [
    [302, "R2_S3_REDIRECT_REFUSED"],
    [403, "R2_S3_AUTHORIZATION_FAILED"],
  ]) {
    let cancelled = false;
    const backups = client(async () =>
      hangingResponse({}, () => (cancelled = true), status, secretSentinel),
    );
    await assert.rejects(
      () => backups.list({ prefix: PREFIX, limit: 1 }),
      (error) => {
        assert.equal(error.code, code);
        assert.doesNotMatch(error.message, new RegExp(secretSentinel, "u"));
        return true;
      },
    );
    assert.equal(cancelled, true, code);
  }

  const oversized = client(async () =>
    response(new Uint8Array(256 * 1024 + 1), { status: 200 }),
  );
  await assert.rejects(() => oversized.get(MANIFEST_KEY), {
    code: "R2_S3_RESPONSE_TOO_LARGE",
  });
});

test("list parser is fatal for invalid UTF-8, XXE, impossible dates and duplicate keys", async () => {
  const cases = [
    new Uint8Array([0xff]),
    listXml().replace(
      "<ListBucketResult",
      '<!DOCTYPE x [<!ENTITY leak SYSTEM "file:///etc/passwd">]><ListBucketResult',
    ),
    listXml().replace("2026-08-12T06:00:00.000Z", "2026-02-30T06:00:00.000Z"),
    listXml().replace(
      "</Contents>",
      `</Contents><Contents><Key>${MANIFEST_KEY}</Key><LastModified>2026-08-12T06:00:00.000Z</LastModified><Size>123</Size></Contents>`,
    ),
    listXml().replace("</Name>", "</BROKEN>"),
    listXml().replace("<Name>mawall-backups</Name>", "<Name>&bogus;</Name>"),
    listXml()
      .replace(
        "<IsTruncated>false</IsTruncated>",
        "<Wrapper><IsTruncated>false</IsTruncated>",
      )
      .replace("</ListBucketResult>", "</Wrapper></ListBucketResult>"),
    listXml().replace(
      /<Contents>[\s\S]*?<\/Contents>/u,
      '<Contents unexpected="ignored-if-not-fail-closed"></Contents>',
    ),
    listXml().replace(/<Contents>[\s\S]*?<\/Contents>/u, "<Contents/>"),
  ];
  for (const body of cases) {
    const backups = client(async () => response(body, { status: 200 }));
    await assert.rejects(() => backups.list({ prefix: PREFIX, limit: 10 }));
  }
});

test("temporary prefix-scoped credentials larger than 512 bytes are signed as a session", async () => {
  const sessionToken = temporarySessionToken();
  assert.ok(sessionToken.length > 512);
  const backups = client(
    async (request) => {
      assert.equal(request.headers.get("x-amz-security-token"), sessionToken);
      assert.match(
        request.headers.get("authorization") ?? "",
        /SignedHeaders=[^,]*x-amz-security-token/u,
      );
      return response(listXml(), { status: 200 });
    },
    { sessionToken },
  );
  await backups.list({ prefix: PREFIX, limit: 1 });
});

test(
  "fetch and response-body stalls share one bounded deadline",
  { timeout: 5_000 },
  async () => {
    // Signing has separate coverage. Avoid racing real WebCrypto against the
    // 25 ms deadline before these fetch/body fixtures have even been reached.
    const dependencies = {
      AwsClientClass: class {
        sign(url, options) {
          return new Request(url, options);
        }
      },
    };
    // AbortSignal.timeout is unrefed in Node; keep the hermetic fixtures alive
    // until both real deadlines fire, even if the event loop is delayed.
    const keepAlive = setInterval(() => undefined, 250);
    try {
      let fetchSignal;
      const stalledFetch = client(
        (request) => {
          fetchSignal = request.signal;
          return new Promise(() => undefined);
        },
        { timeoutMs: 25 },
        dependencies,
      );
      await assert.rejects(
        () => stalledFetch.list({ prefix: PREFIX, limit: 1 }),
        { code: "R2_S3_READ_TIMEOUT" },
      );
      assert.equal(fetchSignal?.aborted, true);

      let cancelled = false;
      let bodySignal;
      const stalledBody = client(
        async (request) => {
          bodySignal = request.signal;
          return hangingResponse({}, () => (cancelled = true));
        },
        { timeoutMs: 25 },
        dependencies,
      );
      await assert.rejects(
        () => stalledBody.list({ prefix: PREFIX, limit: 1 }),
        {
          code: "R2_S3_READ_TIMEOUT",
        },
      );
      assert.equal(bodySignal?.aborted, true);
      assert.equal(cancelled, true);
    } finally {
      clearInterval(keepAlive);
    }
  },
);

test("all header and HEAD-body refusals cancel the unread response stream", async () => {
  for (const { headers, operation, code } of [
    {
      headers: { "content-encoding": "gzip" },
      operation: (backups) => backups.list({ prefix: PREFIX, limit: 1 }),
      code: "R2_S3_RESPONSE_ENCODING_INVALID",
    },
    {
      headers: { "content-length": "not-a-number" },
      operation: (backups) => backups.list({ prefix: PREFIX, limit: 1 }),
      code: "R2_S3_RESPONSE_SIZE_INVALID",
    },
    {
      headers: {},
      operation: (backups) => backups.head(OBJECT_KEY),
      code: "R2_S3_HEAD_INVALID",
    },
  ]) {
    let cancelled = false;
    const backups = client(async () =>
      hangingResponse(headers, () => (cancelled = true)),
    );
    await assert.rejects(() => operation(backups), { code });
    assert.equal(cancelled, true, code);
  }
});

test("default, EU and FedRAMP R2 endpoints remain pinned to Cloudflare", async () => {
  for (const jurisdiction of [null, "eu", "fedramp"]) {
    const host = `${"a".repeat(32)}${jurisdiction ? `.${jurisdiction}` : ""}.r2.cloudflarestorage.com`;
    const backups = client(
      async (request) => {
        assert.equal(new URL(request.url).hostname, host);
        return response(listXml(), { status: 200 });
      },
      { endpoint: `https://${host}` },
    );
    await backups.list({ prefix: PREFIX, limit: 1 });
  }
});

test("endpoint, bucket and credential validation is strict and sanitized", () => {
  const base = {
    endpoint: ENDPOINT,
    bucket: "mawall-backups",
    accessKeyId: ACCESS_KEY_ID,
    secretAccessKey: SECRET_ACCESS_KEY,
    allowedPrefix: PREFIX,
  };
  for (const mutation of [
    { endpoint: "https://example.invalid" },
    { endpoint: `${ENDPOINT}/bucket` },
    { endpoint: `${ENDPOINT}:443` },
    { bucket: "Mawall_Backups" },
    { accessKeyId: "short" },
    { secretAccessKey: "short" },
    { sessionToken: "short" },
    { timeoutMs: 0 },
    { endpoint: `https://${"a".repeat(32)}.eu.r2.cloudflarestorage.com.evil` },
    { allowedPrefix: "mawall-production/" },
  ]) {
    assert.throws(
      () => createReadOnlyR2Client({ ...base, ...mutation }),
      ReadOnlyR2Error,
    );
  }
});
