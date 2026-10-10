import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import fsPromises from "node:fs/promises";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { basename, join, resolve, sep } from "node:path";
import test from "node:test";

import { SECURITY_HEADERS, createSpaServer } from "../../serve.mjs";

// Deterministic binary bytes test HTTP transport only; the actual generated
// H.264 bitstreams are fully decoded by the encoder and browser QA separately.
const clipBytes = Buffer.from(Array.from({ length: 256 }, (_, index) => index));

async function withVideoServer(run) {
  const distribution = await mkdtemp(join(tmpdir(), "web-video-contract-"));
  const clipPath = join(distribution, "clip.mp4");
  await writeFile(clipPath, clipBytes);
  await writeFile(join(distribution, "empty.mp4"), Buffer.alloc(0));
  await writeFile(
    join(distribution, "index.html"),
    "<!doctype html><title>SPA</title>",
  );
  await writeFile(
    join(distribution, "app.js"),
    "export const value = 'compressible';\n".repeat(100),
  );
  const server = createSpaServer(distribution);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    return await run(base, clipPath);
  } finally {
    server.close();
    await once(server, "close");
    const cleanupTarget = resolve(distribution);
    assert.ok(
      cleanupTarget.startsWith(`${resolve(tmpdir())}${sep}`) &&
        basename(cleanupTarget).startsWith("web-video-contract-"),
      "recursive fixture cleanup stays inside its named temporary directory",
    );
    await rm(cleanupTarget, { recursive: true, force: true });
  }
}

function assertMediaHeaders(response) {
  assert.equal(response.headers.get("content-type"), "video/mp4");
  assert.equal(response.headers.get("accept-ranges"), "bytes");
  assert.equal(response.headers.get("content-encoding"), null);
  for (const [name, value] of Object.entries(SECURITY_HEADERS))
    assert.equal(response.headers.get(name), value, name);
}

test("MP4 GET sends video/mp4 and exact binary bytes without HTTP recompression", async () => {
  await withVideoServer(async (base) => {
    const response = await fetch(`${base}/clip.mp4`, {
      headers: { "Accept-Encoding": "br, gzip" },
    });
    assert.equal(response.status, 200);
    assertMediaHeaders(response);
    assert.equal(
      response.headers.get("content-length"),
      String(clipBytes.length),
    );
    assert.equal(response.headers.get("content-range"), null);
    assert.equal(
      response.headers.get("cache-control"),
      "public, max-age=31536000, immutable",
    );
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), clipBytes);

    // The existing text compression path still negotiates gzip normally.
    const script = await fetch(`${base}/app.js`, {
      headers: { "Accept-Encoding": "gzip" },
    });
    assert.equal(script.headers.get("content-encoding"), "gzip");
    assert.equal(
      await script.text(),
      "export const value = 'compressible';\n".repeat(100),
    );
  });
});

test("single MP4 byte ranges include Safari probe, open, suffix and clamped forms", async () => {
  await withVideoServer(async (base) => {
    for (const [range, start, end] of [
      ["bytes=0-1", 0, 1],
      ["bytes=16-31", 16, 31],
      ["bytes=250-", 250, 255],
      ["bytes=-10", 246, 255],
      ["bytes=-500", 0, 255],
      ["bytes=254-999", 254, 255],
      ["bytes=255-255", 255, 255],
      ["bytes=254-999999999999999999999999999999", 254, 255],
      ["bytes=-999999999999999999999999999999", 0, 255],
    ]) {
      const response = await fetch(`${base}/clip.mp4`, {
        headers: { Range: range },
      });
      assert.equal(response.status, 206, range);
      assertMediaHeaders(response);
      assert.equal(
        response.headers.get("content-range"),
        `bytes ${start}-${end}/256`,
        range,
      );
      assert.equal(
        response.headers.get("content-length"),
        String(end - start + 1),
        range,
      );
      assert.deepEqual(
        Buffer.from(await response.arrayBuffer()),
        clipBytes.subarray(start, end + 1),
        range,
      );
    }
  });
});

test("unsatisfiable MP4 ranges return 416 with representation length and no body", async () => {
  await withVideoServer(async (base) => {
    for (const range of [
      "bytes=256-",
      "bytes=300-400",
      "bytes=20-10",
      "bytes=-0",
      "bytes=999999999999999999999999999999-",
    ]) {
      const response = await fetch(`${base}/clip.mp4`, {
        headers: { Range: range },
      });
      assert.equal(response.status, 416, range);
      assertMediaHeaders(response);
      assert.equal(response.headers.get("content-range"), "bytes */256", range);
      assert.equal(response.headers.get("content-length"), "0", range);
      assert.equal(response.headers.get("cache-control"), "no-store", range);
      assert.equal((await response.arrayBuffer()).byteLength, 0, range);
    }
    const empty = await fetch(`${base}/empty.mp4`, {
      headers: { Range: "bytes=0-1" },
    });
    assert.equal(empty.status, 416);
    assert.equal(empty.headers.get("content-range"), "bytes */0");
    assert.equal((await empty.arrayBuffer()).byteLength, 0);
  });
});

test("unsupported, multipart and malformed ranges are ignored with complete 200", async () => {
  await withVideoServer(async (base) => {
    for (const range of [
      "items=0-1",
      "bytes=0-1,4-5",
      "bytes=-",
      "bytes=hello",
      "bytes=+1-2",
    ]) {
      const response = await fetch(`${base}/clip.mp4`, {
        headers: { Range: range },
      });
      assert.equal(response.status, 200, range);
      assertMediaHeaders(response);
      assert.equal(response.headers.get("content-range"), null, range);
      assert.deepEqual(
        Buffer.from(await response.arrayBuffer()),
        clipBytes,
        range,
      );
    }
    for (const ifRange of [
      '"unmatched-etag"',
      "Wed, 21 Oct 2015 07:28:00 GMT",
    ]) {
      const response = await fetch(`${base}/clip.mp4`, {
        headers: { Range: "bytes=0-1", "If-Range": ifRange },
      });
      assert.equal(response.status, 200, ifRange);
      assert.equal(response.headers.get("content-range"), null);
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), clipBytes);
    }
  });
});

test("MP4 HEAD is metadata-only and ignores every Range; GET uses bounded streams", async (t) => {
  const originalReadFile = fsPromises.readFile;
  const originalCreateReadStream = fs.createReadStream;
  const fullReads = [];
  const streams = [];
  t.mock.method(fsPromises, "readFile", (...args) => {
    if (String(args[0]).endsWith(".mp4")) fullReads.push(args[0]);
    return originalReadFile(...args);
  });
  t.mock.method(fs, "createReadStream", (...args) => {
    if (String(args[0]).endsWith(".mp4")) streams.push(args);
    return originalCreateReadStream(...args);
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  await withVideoServer(async (base, clipPath) => {
    for (const range of [
      undefined,
      "bytes=0-1",
      "bytes=256-",
      "bytes=0-1,4-5",
    ]) {
      const response = await fetch(`${base}/clip.mp4`, {
        method: "HEAD",
        headers: range ? { Range: range } : {},
      });
      assert.equal(response.status, 200, range);
      assertMediaHeaders(response);
      assert.equal(response.headers.get("content-length"), "256");
      assert.equal(response.headers.get("content-range"), null);
      assert.equal((await response.arrayBuffer()).byteLength, 0);
    }
    assert.equal(fullReads.length, 0, "HEAD must not read the MP4");
    assert.equal(streams.length, 0, "HEAD must not open a file stream");
    const range = await fetch(`${base}/clip.mp4`, {
      headers: { Range: "bytes=16-31" },
    });
    assert.deepEqual(
      Buffer.from(await range.arrayBuffer()),
      clipBytes.subarray(16, 32),
    );
    assert.deepEqual(
      streams,
      [[clipPath, { start: 16, end: 31 }]],
      "range reads only the requested bytes",
    );
    const full = await fetch(`${base}/clip.mp4`);
    assert.deepEqual(Buffer.from(await full.arrayBuffer()), clipBytes);
    assert.equal(streams.length, 2);
    assert.equal(streams[1][1], undefined, "full GET still uses a file stream");
    assert.equal(fullReads.length, 0, "MP4 is never allocated by readFile");
  });
});

test("missing MP4, traversal and write methods preserve existing SPA security behavior", async () => {
  await withVideoServer(async (base) => {
    const missing = await fetch(`${base}/missing.mp4`);
    assert.equal(missing.status, 404);
    assert.equal(missing.headers.get("cache-control"), "no-store");
    assert.equal(await missing.text(), "");
    const traversal = await fetch(`${base}/%2e%2e%2foutside.mp4`);
    assert.equal(traversal.status, 400);
    assert.equal(traversal.headers.get("x-frame-options"), "DENY");
    const post = await fetch(`${base}/clip.mp4`, { method: "POST" });
    assert.equal(post.status, 405);
    assert.equal(post.headers.get("allow"), "GET, HEAD");
    assert.equal(post.headers.get("x-frame-options"), "DENY");
  });
});
