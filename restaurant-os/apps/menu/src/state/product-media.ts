import type { MenuItem } from "../api";

/** Public HTTPS photo URLs. No provider-specific transformations are invented. */
export function productGalleryImageUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  const normalized = value.trim();
  if (
    !normalized ||
    /[\\#]/.test(normalized) ||
    Array.from(normalized).some(
      (character) =>
        character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127,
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
    return url.toString().length <= 2048 ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Keep legacy covers compatible, then normalize and deduplicate new photos. */
export function productImageUrls(
  item: Pick<MenuItem, "imageUrl" | "galleryImageUrls">,
): string[] {
  const cover = typeof item.imageUrl === "string" ? item.imageUrl.trim() : "";
  const photos = new Set<string>();
  if (cover) photos.add(productGalleryImageUrl(cover) ?? cover);
  for (const value of item.galleryImageUrls ?? []) {
    const url = productGalleryImageUrl(value);
    if (url) photos.add(url);
    if (photos.size === 8) break;
  }
  return [...photos];
}

export function productCoverImage(
  item: Pick<MenuItem, "imageUrl" | "galleryImageUrls">,
): string | null {
  return productImageUrls(item)[0] ?? null;
}

/** A direct media URL, never an iframe or a server-side media proxy. */
export function productVideoSource(
  value: unknown,
): { src: string; type: "video/mp4" | "video/webm" } | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  const normalized = value.trim();
  if (!normalized) return null;
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.hash ||
    url.port ||
    /[\\#]/.test(normalized) ||
    Array.from(normalized).some(
      (character) =>
        character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127,
    ) ||
    url.toString().length > 2048 ||
    !host.includes(".") ||
    /^[\d.]+$/.test(host) ||
    host.includes(":") ||
    /(?:^|\.)(?:localhost|local|internal|lan|home)$/.test(host) ||
    !/\.(?:mp4|webm)$/i.test(url.pathname)
  )
    return null;
  return {
    src: url.toString(),
    type: /\.webm$/i.test(url.pathname) ? "video/webm" : "video/mp4",
  };
}
