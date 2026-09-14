/** Keep aligned with the API media policy; saving is validated again there. */
export function isProductVideoUrl(value: string): boolean {
  if (value.length > 2048) return false;
  const normalized = value.trim();
  if (!normalized) return true;
  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  return !(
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
  );
}
