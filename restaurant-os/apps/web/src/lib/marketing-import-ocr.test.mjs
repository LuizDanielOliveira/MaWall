import test from "node:test";
import assert from "node:assert/strict";
import {
  OCR_ASSET_BASE,
  recognizeMenuImage,
  validateOcrFile,
  inspectOcrDimensions,
} from "./marketing-import-ocr.js";
import { withoutMarketingOcr, webWorkboxPolicy } from "../../pwa-policy.mjs";

const file = { type: "image/png", name: "menu.png", size: 100 };
const decode = async () => ({ width: 200, height: 200, close() {} });
function png(width, height) {
  const bytes = new Uint8Array(24);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  bytes.set([73, 72, 68, 82], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return new File([bytes], "menu.png", { type: "image/png" });
}
test("headers reject decompression bombs before browser image decoding", async () => {
  assert.deepEqual(await inspectOcrDimensions(png(400, 300)), {
    width: 400,
    height: 300,
  });
  let decoded = false;
  await assert.rejects(
    recognizeMenuImage(
      png(65535, 65535),
      {},
      {
        decode: async () => {
          decoded = true;
          return decode();
        },
      },
    ),
    /megapixels/,
  );
  assert.equal(decoded, false);
  await assert.rejects(
    inspectOcrDimensions(
      new File(["not an image"], "bad.png", { type: "image/png" }),
    ),
    /Formato/,
  );
});
function mock(overrides = {}) {
  const calls = { terminate: 0, load: 0 };
  const worker = {
    recognize: async () => ({ data: { text: "Burger 29,90", confidence: 85 } }),
    terminate: async () => {
      calls.terminate += 1;
    },
    ...overrides,
  };
  return {
    calls,
    worker,
    dependencies: {
      inspect: async () => ({ width: 200, height: 200 }),
      decode,
      load: async () => {
        calls.load += 1;
        return {
          createWorker: async (...args) => {
            calls.args = args;
            return worker;
          },
        };
      },
    },
  };
}
test("empty, oversized, unsupported image and PDF are rejected before engine loads", () => {
  for (const candidate of [
    { ...file, size: 0 },
    { ...file, size: 8 * 1024 * 1024 + 1 },
    { ...file, type: "image/svg+xml" },
    { ...file, type: "application/pdf" },
  ])
    assert.throws(() => validateOcrFile(candidate));
});
test("engine is same-origin with explicit paths and terminates after successful recognition", async () => {
  const { calls, dependencies } = mock();
  assert.equal(
    await recognizeMenuImage(file, {}, dependencies),
    "Burger 29,90",
  );
  assert.equal(calls.terminate, 1);
  const options = calls.args[2];
  for (const key of ["workerPath", "corePath", "langPath"])
    assert.ok(options[key].startsWith(OCR_ASSET_BASE));
  assert.equal(options.workerBlobURL, false);
  assert.equal(calls.args[1], 1);
});
test("oversized dimensions and decode failure never load OCR", async () => {
  const { calls, dependencies } = mock();
  dependencies.decode = async () => ({ width: 4000, height: 4000, close() {} });
  await assert.rejects(
    recognizeMenuImage(file, {}, dependencies),
    /megapixels/,
  );
  assert.equal(calls.load, 0);
  dependencies.decode = async () => {
    throw new Error("bad image");
  };
  await assert.rejects(recognizeMenuImage(file, {}, dependencies));
  assert.equal(calls.load, 0);
});
test("cancel terminates pending recognition and returns an AbortError", async () => {
  const controller = new AbortController();
  const { calls, dependencies } = mock({
    recognize: async () => {
      controller.abort();
      return new Promise(() => {});
    },
  });
  await assert.rejects(
    recognizeMenuImage(file, { signal: controller.signal }, dependencies),
    { name: "AbortError" },
  );
  assert.ok(calls.terminate >= 1);
});
test("timeout terminates pending work", async () => {
  const { calls, dependencies } = mock({
    recognize: () => new Promise(() => {}),
  });
  await assert.rejects(
    recognizeMenuImage(file, { timeoutMs: 5 }, dependencies),
    /90 segundos/,
  );
  assert.ok(calls.terminate >= 1);
});
test("a worker resolving after cancellation is terminated without recognition", async () => {
  const controller = new AbortController();
  let resolve;
  let recognized = 0;
  let terminated = 0;
  const dependencies = {
    inspect: async () => ({ width: 200, height: 200 }),
    decode,
    load: async () => ({
      createWorker: () =>
        new Promise((done) => {
          resolve = done;
          controller.abort();
        }),
    }),
  };
  await assert.rejects(
    recognizeMenuImage(file, { signal: controller.signal }, dependencies),
    { name: "AbortError" },
  );
  resolve({
    recognize: () => {
      recognized += 1;
    },
    terminate: () => {
      terminated += 1;
    },
  });
  await new Promise((done) => setImmediate(done));
  assert.equal(recognized, 0);
  assert.equal(terminated, 1);
});
test("empty and low-confidence outputs require another source instead of guessed products", async () => {
  for (const data of [
    { text: "", confidence: 99 },
    { text: "noise", confidence: 12 },
    { text: "noise", confidence: NaN },
  ]) {
    const { dependencies } = mock({ recognize: async () => ({ data }) });
    await assert.rejects(
      recognizeMenuImage(file, {}, dependencies),
      /ilegível/,
    );
  }
});
test("OCR runtime is omitted from precache while normal application code is preserved", () => {
  const normal = { url: "assets/Catalog-123.js" };
  assert.deepEqual(
    withoutMarketingOcr([
      { url: "assets/marketing-ocr-runtime-abc.js" },
      normal,
    ]).manifest,
    [normal],
  );
  assert.ok(webWorkboxPolicy.manifestTransforms.includes(withoutMarketingOcr));
  assert.ok(
    !webWorkboxPolicy.globPatterns.some((pattern) => pattern.startsWith("ocr")),
  );
});
