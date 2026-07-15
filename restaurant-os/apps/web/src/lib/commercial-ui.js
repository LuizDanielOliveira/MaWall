export function clampUsageForAria(used, limit) {
  if (limit === null) return undefined;
  return Math.max(0, Math.min(used, Math.max(0, limit)));
}
