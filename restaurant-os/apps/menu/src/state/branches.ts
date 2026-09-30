import type { StoreBranchSummary } from "../public-response-schemas";

export type Coordinates = { latitude: number; longitude: number };
export function distanceKm(a: Coordinates, b: Coordinates): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
}
export function branchDistance(branch: StoreBranchSummary, location: Coordinates | null): number | null {
  return location && typeof branch.latitude === "number" && typeof branch.longitude === "number"
    ? distanceKm(location, { latitude: branch.latitude, longitude: branch.longitude }) : null;
}
export function sortBranches(branches: readonly StoreBranchSummary[], current: string, location: Coordinates | null): StoreBranchSummary[] {
  return [...branches].sort((a, b) => {
    if (a.slug === current) return -1;
    if (b.slug === current) return 1;
    const aa = branchDistance(a, location); const bb = branchDistance(b, location);
    if (aa !== null && bb !== null && aa !== bb) return aa - bb;
    if (aa !== null && bb === null) return -1;
    if (bb !== null && aa === null) return 1;
    return a.label.localeCompare(b.label, "pt-BR");
  });
}
