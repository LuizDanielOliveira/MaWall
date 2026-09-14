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
