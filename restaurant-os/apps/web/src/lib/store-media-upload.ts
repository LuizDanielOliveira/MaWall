import {
  ProductMediaUploadError,
  putProductMedia,
  productUploadErrorKey,
  type UploadTicket,
} from "./product-media-upload";

export type StoreMediaKind = "STORE_LOGO" | "STORE_COVER";
export type StoreMediaCrop = { x: number; y: number; aspect: number };
export type StoreUploadStage = "preparing" | "uploading" | "confirming";
export const STORE_MEDIA_ACCEPT = "image/jpeg,image/png,image/webp,image/avif";
export const STORE_MEDIA_INPUT_MAX_BYTES = 20 * 1024 * 1024;
export function storeMediaLimit(kind: StoreMediaKind) {
  return (kind === "STORE_LOGO" ? 2 : 6) * 1024 * 1024;
}
export function validateStoreMedia(file: File, kind: StoreMediaKind) {
  if (!STORE_MEDIA_ACCEPT.split(",").includes(file.type))
    throw new ProductMediaUploadError("type");
  if (!file.size || file.size > STORE_MEDIA_INPUT_MAX_BYTES)
    throw new ProductMediaUploadError("size");
  if (kind !== "STORE_LOGO" && kind !== "STORE_COVER")
    throw new ProductMediaUploadError("type");
}
function active(signal: AbortSignal) {
  signal.throwIfAborted();
}

/** O recorte altera os pixels enviados; nao grava ponto focal ficticio no config. */
export async function prepareStorePhoto(
  file: File,
  kind: StoreMediaKind,
  signal: AbortSignal,
  crop?: StoreMediaCrop,
): Promise<Blob> {
  active(signal);
  if (
    crop &&
    (![crop.x, crop.y, crop.aspect].every(Number.isFinite) ||
      crop.x < 0 ||
      crop.x > 1 ||
      crop.y < 0 ||
      crop.y > 1 ||
      crop.aspect <= 0)
  )
    throw new ProductMediaUploadError("image");
  const objectUrl = URL.createObjectURL(file);
  const image = new Image();
  const canvas = document.createElement("canvas");
  try {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        image.onload = null;
        image.onerror = null;
      };
      const fail = (error: unknown) => {
        cleanup();
        reject(error);
      };
      const abort = () =>
        fail(new DOMException("Upload cancelled", "AbortError"));
      const timer = setTimeout(
        () => fail(new ProductMediaUploadError("image")),
        15_000,
      );
      image.onload = () => {
        cleanup();
        resolve();
      };
      image.onerror = () => fail(new ProductMediaUploadError("image"));
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) {
        abort();
        return;
      }
      image.src = objectUrl;
    });
    active(signal);
    const width = image.naturalWidth,
      height = image.naturalHeight;
    if (!width || !height || width * height > 50_000_000)
      throw new ProductMediaUploadError("image");
    const aspect = crop?.aspect ?? width / height;
    const sourceWidth = Math.min(width, height * aspect);
    const sourceHeight = Math.min(height, width / aspect);
    const sourceX = (width - sourceWidth) * (crop?.x ?? 0.5);
    const sourceY = (height - sourceHeight) * (crop?.y ?? 0.5);
    const scale = Math.min(
      1,
      (kind === "STORE_LOGO" ? 512 : 1600) /
        Math.max(sourceWidth, sourceHeight),
    );
    canvas.width = Math.max(1, Math.round(sourceWidth * scale));
    canvas.height = Math.max(1, Math.round(sourceHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new ProductMediaUploadError("image");
    context.drawImage(
      image,
      sourceX,
      sourceY,
      sourceWidth,
      sourceHeight,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    const blob = await new Promise<Blob | null>((resolve, reject) => {
      let settled = false;
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
      };
      const fail = (error: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      };
      const abort = () =>
        fail(new DOMException("Upload cancelled", "AbortError"));
      const timer = setTimeout(
        () => fail(new ProductMediaUploadError("image")),
        15_000,
      );
      signal.addEventListener("abort", abort, { once: true });
      try {
        active(signal);
        canvas.toBlob(
          (value) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(value);
          },
          "image/webp",
          0.86,
        );
      } catch (error) {
        fail(error);
      }
    });
    active(signal);
    if (!blob || blob.size > storeMediaLimit(kind))
      throw new ProductMediaUploadError("size");
    return blob;
  } finally {
    image.src = "";
    URL.revokeObjectURL(objectUrl);
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function uploadStoreMedia(
  file: File,
  kind: StoreMediaKind,
  options: {
    signal: AbortSignal;
    crop?: StoreMediaCrop;
    onProgress: (stage: StoreUploadStage, percent: number) => void;
  },
): Promise<string> {
  validateStoreMedia(file, kind);
  active(options.signal);
  options.onProgress("preparing", 0);
  const blob = await prepareStorePhoto(
    file,
    kind,
    options.signal,
    options.crop,
  );
  active(options.signal);
  const { api } = await import("./api");
  const ticket = await api.request<UploadTicket>("/v1/media/uploads", {
    method: "POST",
    body: { kind, contentType: blob.type, byteSize: blob.size },
    signal: options.signal,
  });
  active(options.signal);
  options.onProgress("uploading", 0);
  await putProductMedia(ticket, blob, options.signal, (percent) =>
    options.onProgress("uploading", percent),
  );
  active(options.signal);
  options.onProgress("confirming", 100);
  const asset = await api.request<{ publicUrl: string }>(
    "/v1/media/uploads/confirm",
    {
      method: "POST",
      body: { kind, storageKey: ticket.storageKey },
      signal: options.signal,
    },
  );
  active(options.signal);
  const url = new URL(asset.publicUrl);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new ProductMediaUploadError("upload");
  return asset.publicUrl;
}
export function storeUploadErrorKey(error: unknown): string {
  const record = error as { code?: string; payload?: { code?: string } } | null;
  const code = record?.payload?.code ?? record?.code;
  if (code === "STOREFRONT_IMAGE_STORAGE_UNAVAILABLE") return "configuration";
  if (code === "STOREFRONT_IMAGE_ORIGIN_REJECTED") return "origin";
  return productUploadErrorKey(error);
}
