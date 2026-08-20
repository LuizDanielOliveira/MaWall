import { expect, it } from "vitest";

import { createReadOnlyR2Client } from "../src/readonly-r2-s3.mjs";

const PREFIX = "mawall-production/daily/";
const KEY = `${PREFIX}2026/08/20260812T055500Z_${"a".repeat(40)}_11111111-2222-4333-8444-555555555555.manifest.json`;

it("executes signing, bounded XML parsing and read-only surface in Workers", async () => {
  const xml = `<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><IsTruncated>false</IsTruncated><Contents><Key>${KEY}</Key><LastModified>2026-08-12T06:00:00.000Z</LastModified><Size>123</Size></Contents></ListBucketResult>`;
  const bytes = new TextEncoder().encode(xml);
  let signedRequest;
  const backups = createReadOnlyR2Client(
    {
      endpoint: `https://${"a".repeat(32)}.eu.r2.cloudflarestorage.com`,
      bucket: "mawall-backups",
      accessKeyId: "r".repeat(32),
      secretAccessKey: "s".repeat(64),
      sessionToken: "t".repeat(768),
      allowedPrefix: PREFIX,
      timeoutMs: 1_000,
    },
    {
      async fetcher(request) {
        signedRequest = request;
        return new Response(bytes, {
          status: 200,
          headers: { "content-length": String(bytes.byteLength) },
        });
      },
    },
  );

  const result = await backups.list({ prefix: PREFIX, limit: 1 });
  expect(Object.keys(backups).sort()).toEqual(["get", "head", "list"]);
  expect(signedRequest).toBeInstanceOf(Request);
  expect(signedRequest.redirect).toBe("manual");
  expect(new URL(signedRequest.url).hostname).toBe(
    `${"a".repeat(32)}.eu.r2.cloudflarestorage.com`,
  );
  expect(signedRequest.headers.get("x-amz-security-token")).toBe(
    "t".repeat(768),
  );
  expect(result).toEqual({
    objects: [
      {
        key: KEY,
        size: 123,
        uploaded: new Date("2026-08-12T06:00:00.000Z"),
      },
    ],
    truncated: false,
  });
});
