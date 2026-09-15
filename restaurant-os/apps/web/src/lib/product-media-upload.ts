export type ProductMediaKind = "PRODUCT_PHOTO" | "PRODUCT_VIDEO";
export const PRODUCT_PHOTO_MAX_BYTES = 4 * 1024 * 1024;
export const PRODUCT_VIDEO_MAX_BYTES = 50 * 1024 * 1024;
export const PRODUCT_PHOTO_INPUT_MAX_BYTES = 20 * 1024 * 1024;
export const PRODUCT_PHOTO_ACCEPT =
  "image/jpeg,image/png,image/webp,image/avif";
export const PRODUCT_VIDEO_ACCEPT = "video/mp4,video/webm";

export class ProductMediaUploadError extends Error {
  constructor(readonly code: string) {
    super(code);
    this.name = "ProductMediaUploadError";
  }
}

function assertActive(signal: AbortSignal) {
  if (signal.aborted) throw new DOMException("Upload cancelled", "AbortError");
}

export function validateProductMediaFile(file: File, kind: ProductMediaKind) {
  const types = (
    kind === "PRODUCT_PHOTO" ? PRODUCT_PHOTO_ACCEPT : PRODUCT_VIDEO_ACCEPT
  ).split(",");
  if (!types.includes(file.type)) throw new ProductMediaUploadError("type");
  const limit =
    kind === "PRODUCT_PHOTO"
      ? PRODUCT_PHOTO_INPUT_MAX_BYTES
      : PRODUCT_VIDEO_MAX_BYTES;
  if (!file.size || file.size > limit)
    throw new ProductMediaUploadError("size");
}

/** Resize on the device before uploading; only one photo is decoded at a time. */
export async function prepareProductPhoto(
  file: File,
  signal: AbortSignal,
): Promise<Blob> {
  assertActive(signal);
  const objectUrl = URL.createObjectURL(file);
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        image.onload = null;
        image.onerror = null;
      };
      const fail = (error: Error) => {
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
      image.src = objectUrl;
    });
    assertActive(signal);
    const width = image.naturalWidth;
    const height = image.naturalHeight;
    if (!width || !height || width * height > 50_000_000)
      throw new ProductMediaUploadError("image");
    const scale = Math.min(1, 1600 / Math.max(width, height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new ProductMediaUploadError("image");
    try {
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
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
        const complete = (value: Blob | null) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(value);
        };
        const abort = () =>
          fail(new DOMException("Upload cancelled", "AbortError"));
        const timer = setTimeout(
          () => fail(new ProductMediaUploadError("image")),
          15_000,
        );
        signal.addEventListener("abort", abort, { once: true });
        try {
          assertActive(signal);
          canvas.toBlob(complete, "image/webp", 0.86);
        } catch (error) {
          fail(error);
        }
      });
      assertActive(signal);
      if (!blob || blob.size > PRODUCT_PHOTO_MAX_BYTES)
        throw new ProductMediaUploadError("size");
      return blob;
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } finally {
    image.src = "";
    URL.revokeObjectURL(objectUrl);
  }
}

export type UploadTicket = {
  storageKey: string;
  uploadUrl: string;
  requiredHeaders: Record<string, string>;
};

/** The signed URL is used only for the file PUT, without the application's cookies. */
export function putProductMedia(
  ticket: UploadTicket,
  blob: Blob,
  signal: AbortSignal,
  onProgress: (percent: number) => void,
): Promise<void> {
  assertActive(signal);
  const destination = new URL(ticket.uploadUrl);
  if (
    destination.protocol !== "https:" ||
    destination.username ||
    destination.password
  ) {
    throw new ProductMediaUploadError("upload");
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const cleanup = () => signal.removeEventListener("abort", abort);
    const fail = (error: Error) => {
      cleanup();
      reject(error);
    };
    const abort = () => xhr.abort();
    xhr.open("PUT", destination.toString());
    xhr.withCredentials = false;
    xhr.timeout = 180_000;
    for (const [name, value] of Object.entries(ticket.requiredHeaders))
      xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable)
        onProgress(
          Math.min(100, Math.round((event.loaded / event.total) * 100)),
        );
    };
    xhr.onload = () => {
      cleanup();
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new ProductMediaUploadError("upload"));
    };
    xhr.onerror = () => fail(new ProductMediaUploadError("upload"));
    xhr.ontimeout = () => fail(new ProductMediaUploadError("timeout"));
    xhr.onabort = () =>
      fail(new DOMException("Upload cancelled", "AbortError"));
    signal.addEventListener("abort", abort, { once: true });
    try {
      assertActive(signal);
      xhr.send(blob);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}

export type ProductUploadStage = "preparing" | "uploading" | "confirming";
export async function uploadProductMedia(
  file: File,
  kind: ProductMediaKind,
  options: {
    signal: AbortSignal;
    onProgress: (stage: ProductUploadStage, percent: number) => void;
  },
): Promise<string> {
  const { signal, onProgress } = options;
  validateProductMediaFile(file, kind);
  assertActive(signal);
  onProgress("preparing", 0);
  const blob =
    kind === "PRODUCT_PHOTO" ? await prepareProductPhoto(file, signal) : file;
  assertActive(signal);
  const { api } = await import("./api");
  const ticket = await api.request<UploadTicket>("/v1/media/product-uploads", {
    method: "POST",
    body: { kind, contentType: blob.type, byteSize: blob.size },
    signal,
  });
  assertActive(signal);
  onProgress("uploading", 0);
  await putProductMedia(ticket, blob, signal, (percent) =>
    onProgress("uploading", percent),
  );
  assertActive(signal);
  onProgress("confirming", 100);
  const asset = await api.request<{ publicUrl: string }>(
    "/v1/media/product-uploads/confirm",
    {
      method: "POST",
      body: { kind, storageKey: ticket.storageKey },
      signal,
    },
  );
  assertActive(signal);
  const url = new URL(asset.publicUrl);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new ProductMediaUploadError("upload");
  return asset.publicUrl;
}

export function productUploadErrorKey(error: unknown): string {
  if (error instanceof ProductMediaUploadError) return error.code;
  const record = error as {
    code?: string;
    status?: number;
    payload?: { code?: string };
  } | null;
  const code = record?.payload?.code ?? record?.code;
  if (
    code === "MEDIA_STORAGE_NOT_CONFIGURED" ||
    code === "MEDIA_PUBLIC_URL_INSECURE"
  )
    return "configuration";
  if (code === "MEDIA_FILE_TOO_LARGE") return "size";
  if (code === "MEDIA_CONTENT_TYPE_REJECTED") return "type";
  if (record?.status === 403) return "permission";
  if (record?.status === 429) return "rate";
  return "upload";
}
