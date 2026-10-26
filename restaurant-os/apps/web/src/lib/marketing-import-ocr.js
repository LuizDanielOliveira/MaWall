import { marketingImportCopy as copy } from "../i18n/marketing-import-copy.js";
export const OCR_ASSET_BASE = "/ocr/tesseract-7.0.0-por-1.0.0";
export const OCR_LIMITS = Object.freeze({
  bytes: 8 * 1024 * 1024,
  pixels: 12000000,
  timeoutMs: 90000,
});

export function validateOcrFile(file) {
  if (file?.type === "application/pdf" || /\.pdf$/i.test(file?.name ?? ""))
    throw new Error(copy("text72"));
  if (!file || !["image/png", "image/jpeg", "image/webp"].includes(file.type))
    throw new Error(copy("text73"));
  if (!file.size || file.size > OCR_LIMITS.bytes)
    throw new Error(copy("text74"));
}

// Inspect bounded headers BEFORE allocating decoded pixels. A tiny compressed
// image can advertise an enormous canvas; decode-time checks are too late.
export async function inspectOcrDimensions(file) {
  const bytes = new Uint8Array(await file.slice(0, 262144).arrayBuffer());
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0;
  let height = 0;
  if (
    file.type === "image/png" &&
    bytes.length >= 24 &&
    [137, 80, 78, 71, 13, 10, 26, 10].every((value, i) => bytes[i] === value) &&
    String.fromCharCode(...bytes.slice(12, 16)) === "IHDR"
  ) {
    width = view.getUint32(16);
    height = view.getUint32(20);
  } else if (
    file.type === "image/jpeg" &&
    bytes[0] === 255 &&
    bytes[1] === 216
  ) {
    for (let offset = 2; offset + 4 < bytes.length;) {
      if (bytes[offset++] !== 255) break;
      while (bytes[offset] === 255) offset += 1;
      const marker = bytes[offset++];
      if (marker === 0xda || marker === 0xd9 || offset + 2 > bytes.length)
        break;
      const length = view.getUint16(offset);
      if (length < 2 || offset + length > bytes.length) break;
      if (
        [
          0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd,
          0xce, 0xcf,
        ].includes(marker) &&
        length >= 7
      ) {
        height = view.getUint16(offset + 3);
        width = view.getUint16(offset + 5);
        break;
      }
      offset += length;
    }
  } else if (
    file.type === "image/webp" &&
    bytes.length >= 30 &&
    String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" &&
    String.fromCharCode(...bytes.slice(8, 12)) === "WEBP"
  ) {
    const type = String.fromCharCode(...bytes.slice(12, 16));
    if (type === "VP8X") {
      width = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16);
      height = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16);
    } else if (
      type === "VP8 " &&
      bytes[23] === 0x9d &&
      bytes[24] === 0x01 &&
      bytes[25] === 0x2a
    ) {
      width = view.getUint16(26, true) & 0x3fff;
      height = view.getUint16(28, true) & 0x3fff;
    } else if (type === "VP8L" && bytes[20] === 0x2f) {
      width = 1 + bytes[21] + ((bytes[22] & 0x3f) << 8);
      height =
        1 + (bytes[22] >> 6) + (bytes[23] << 2) + ((bytes[24] & 0x0f) << 10);
    }
  }
  if (!width || !height) throw new Error(copy("text76"));
  if (width * height > OCR_LIMITS.pixels || width > 12000 || height > 12000)
    throw new Error(copy("text77"));
  return { width, height };
}

/** The seam is injectable for deterministic cancellation/timeout tests. */
export async function recognizeMenuImage(
  file,
  { signal, onProgress = () => {}, timeoutMs = OCR_LIMITS.timeoutMs } = {},
  dependencies = {},
) {
  validateOcrFile(file);
  if (signal?.aborted) throw new DOMException(copy("text78"), "AbortError");
  let worker;
  let bitmap;
  let stopped = false;
  let timer;
  let rejectStop;
  const stop = new Promise((_, reject) => {
    rejectStop = reject;
  });
  const terminate = () => {
    if (worker) void Promise.resolve(worker.terminate()).catch(() => {});
  };
  const abort = () => {
    stopped = true;
    terminate();
    rejectStop(new DOMException(copy("text78"), "AbortError"));
  };
  signal?.addEventListener("abort", abort, { once: true });
  timer = setTimeout(() => {
    stopped = true;
    terminate();
    rejectStop(new Error(copy("text79")));
  }, timeoutMs);
  const work = async () => {
    await (dependencies.inspect ?? inspectOcrDimensions)(file);
    if (stopped) return;
    const decode = dependencies.decode ?? ((image) => createImageBitmap(image));
    bitmap = await decode(file);
    if (stopped) {
      bitmap.close();
      return;
    }
    if (
      !bitmap.width ||
      !bitmap.height ||
      bitmap.width * bitmap.height > OCR_LIMITS.pixels
    )
      throw new Error(copy("text77"));
    bitmap.close();
    bitmap = undefined;
    const module = await (
      dependencies.load ?? (() => import("tesseract.js"))
    )();
    if (stopped) return;
    worker = await module.createWorker("por", 1, {
      workerPath: `${OCR_ASSET_BASE}/worker.min.js`,
      corePath: `${OCR_ASSET_BASE}/tesseract-core-lstm.js`,
      langPath: OCR_ASSET_BASE,
      workerBlobURL: false,
      gzip: true,
      cacheMethod: "write",
      cachePath: "mawall-ocr-por-1.0.0",
      logger: ({ progress, status }) => {
        if (!stopped && Number.isFinite(progress))
          onProgress({
            progress: Math.max(0, Math.min(1, progress)),
            recognizing: status === "recognizing text",
          });
      },
      errorHandler: () => {
        if (!stopped) rejectStop(new Error(copy("text81")));
      },
    });
    if (stopped) {
      terminate();
      return;
    }
    const result = await worker.recognize(file, {}, { text: true });
    const text = result?.data?.text?.trim();
    if (
      !text ||
      text.length > 131072 ||
      !Number.isFinite(result.data.confidence) ||
      result.data.confidence < 30
    )
      throw new Error(copy("text82"));
    return text;
  };
  try {
    return await Promise.race([work(), stop]);
  } finally {
    stopped = true;
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    bitmap?.close();
    terminate();
  }
}
