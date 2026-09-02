import assert from "node:assert/strict";
import { test } from "node:test";

import {
  PromotionR2Error,
  createPromotionR2ReadClient,
} from "../../services/external-watchdog/src/promotion-r2-s3.mjs";

const SHA = "a".repeat(40);
const DIGEST = "b".repeat(64);
const CONFIG = {
  accessKeyId: "a".repeat(32),
  allowedPrefix: "go-promotion/",
  bucket: "mawall-promotion-evidence",
  endpoint: `https://${"c".repeat(32)}.r2.cloudflarestorage.com/`,
  secretAccessKey: "d".repeat(32),
};

class FakeSigner {
  async sign(url, options) {
    assert.equal(options.method, "GET");
    return new Request(url, options);
  }
}

function code(error, expected) {
  return error instanceof PromotionR2Error && error.code === expected;
}

test("promotion R2 boundary exposes GET only for content-addressed manifests", async () => {
  let observed;
  const client = createPromotionR2ReadClient(CONFIG, {
    AwsClientClass: FakeSigner,
    fetcher: async (request) => {
      observed = request;
      return new Response('{"schemaVersion":1}', {
        status: 200,
        headers: { "content-length": "19" },
      });
    },
  });
  assert.deepEqual(Object.keys(client), ["get"]);
  const result = await client.get(
    `go-promotion/${SHA}/${DIGEST}.manifest.json`,
  );
  const exactBytes = await result.arrayBuffer();
  assert.equal(exactBytes.byteLength, 19);
  assert.equal(
    new URL(observed.url).pathname,
    `/mawall-promotion-evidence/go-promotion/${SHA}/${DIGEST}.manifest.json`,
  );
  assert.equal(Buffer.from(exactBytes).toString(), '{"schemaVersion":1}');
});

test("promotion client refuses backup prefixes, mutable names and redirects", async () => {
  const client = createPromotionR2ReadClient(CONFIG, {
    AwsClientClass: FakeSigner,
    fetcher: async () => new Response(null, { status: 302 }),
  });
  for (const key of [
    `mawall-production/daily/${DIGEST}.manifest.json`,
    `go-promotion/${SHA}/request.manifest.json`,
    `go-promotion/${SHA}/../${DIGEST}.manifest.json`,
  ]) {
    await assert.rejects(client.get(key), (error) =>
      code(error, "PROMOTION_R2_KEY_NOT_CONTENT_ADDRESSED"),
    );
  }
  await assert.rejects(
    client.get(`go-promotion/${SHA}/${DIGEST}.manifest.json`),
    (error) => code(error, "PROMOTION_R2_REDIRECT_REFUSED"),
  );
});

test("promotion client rejects an invalid prefix and oversized body", async () => {
  assert.throws(
    () =>
      createPromotionR2ReadClient(
        { ...CONFIG, allowedPrefix: "mawall-production/daily/" },
        { AwsClientClass: FakeSigner, fetcher: async () => null },
      ),
    (error) => code(error, "PROMOTION_R2_PREFIX_INVALID"),
  );
  const client = createPromotionR2ReadClient(CONFIG, {
    AwsClientClass: FakeSigner,
    fetcher: async () =>
      new Response("{}", {
        status: 200,
        headers: { "content-length": String(256 * 1024 + 1) },
      }),
  });
  await assert.rejects(
    client.get(`go-promotion/${SHA}/${DIGEST}.manifest.json`),
    (error) => code(error, "PROMOTION_R2_BODY_TOO_LARGE"),
  );
});

test("promotion client times out while the response body is stalled", async () => {
  const client = createPromotionR2ReadClient(
    { ...CONFIG, timeoutMs: 5 },
    {
      AwsClientClass: FakeSigner,
      fetcher: async () =>
        new Response(new ReadableStream({ start() {} }), { status: 200 }),
    },
  );
  await assert.rejects(
    client.get(`go-promotion/${SHA}/${DIGEST}.manifest.json`),
    (error) => code(error, "PROMOTION_R2_READ_TIMEOUT"),
  );
});
