export const MAX_PRODUCT_GALLERY_IMAGES = 7;

/** The API validates again; queries stay intact for signed image URLs. */
export function canonicalGalleryImageUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  const normalized = value.trim();
  if (!normalized || /[\\#]/.test(normalized)) return null;
  if (
    Array.from(normalized).some(
      (char) => char.charCodeAt(0) <= 32 || char.charCodeAt(0) === 127,
    )
  )
    return null;
  try {
    const url = new URL(normalized);
    const host = url.hostname.toLowerCase().replace(/\.$/, "");
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.hash ||
      url.port ||
      !host.includes(".") ||
      /^[\d.]+$/.test(host) ||
      host.includes(":") ||
      /(?:^|\.)(?:localhost|local|localdomain|internal|lan|home|home\.arpa)$/.test(
        host,
      )
    )
      return null;
    url.hostname = host;
    const canonical = url.toString();
    return canonical.length <= 2048 ? canonical : null;
  } catch {
    return null;
  }
}

export type GalleryError = "invalid" | "duplicate" | "limit";

export function validateProductGallery(
  images: readonly string[],
  cover = "",
): { ok: true; images: string[] } | { ok: false; error: GalleryError } {
  if (images.length > MAX_PRODUCT_GALLERY_IMAGES)
    return { ok: false, error: "limit" };
  const seen = new Set<string>();
  const coverUrl = canonicalGalleryImageUrl(cover);
  if (coverUrl) seen.add(coverUrl);
  const canonical: string[] = [];
  for (const image of images) {
    const url = canonicalGalleryImageUrl(image);
    if (!url) return { ok: false, error: "invalid" };
    if (seen.has(url)) return { ok: false, error: "duplicate" };
    seen.add(url);
    canonical.push(url);
  }
  return { ok: true, images: canonical };
}

export function productGalleryInput(
  images: readonly string[],
  previouslyKnown: boolean,
): { galleryImageUrls?: string[] } {
  return images.length || previouslyKnown
    ? { galleryImageUrls: [...images] }
    : {};
}

export function moveGalleryImage(
  images: readonly string[],
  index: number,
  direction: -1 | 1,
): string[] {
  const next = [...images];
  const target = index + direction;
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= next.length ||
    target < 0 ||
    target >= next.length
  )
    return next;
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** A legacy cover is never silently discarded or newly sent as an invalid extra. */
export function promoteGalleryImage(
  cover: string,
  images: readonly string[],
  index: number,
):
  | { ok: true; cover: string; images: string[] }
  | { ok: false; error: "legacyCover" | "invalid" } {
  if (!Number.isInteger(index) || index < 0 || index >= images.length)
    return { ok: false, error: "invalid" };
  const selected = canonicalGalleryImageUrl(images[index]);
  if (!selected) return { ok: false, error: "invalid" };
  const previous = canonicalGalleryImageUrl(cover);
  if (cover.trim() && !previous) return { ok: false, error: "legacyCover" };
  const next = [...images];
  if (previous && previous !== selected) next[index] = previous;
  else next.splice(index, 1);
  return { ok: true, cover: selected, images: next };
}
