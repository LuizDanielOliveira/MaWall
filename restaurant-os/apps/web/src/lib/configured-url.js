/**
 * Resolve build-time URL overrides without treating an empty environment
 * value as a configured endpoint. Release profiles deliberately publish all
 * supported VITE_* keys, using an empty string to select the first-party
 * fallback; nullish coalescing alone does not implement that contract.
 *
 * @param {string} fallback
 * @param {...(string | null | undefined)} candidates
 */
export function resolveConfiguredUrl(fallback, ...candidates) {
  const configured = candidates.find(
    (candidate) => typeof candidate === "string" && candidate.trim() !== "",
  );
  return (configured?.trim() || fallback.trim()).replace(/\/+$/, "");
}
