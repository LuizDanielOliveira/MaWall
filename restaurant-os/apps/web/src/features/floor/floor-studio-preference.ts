export type FloorSpatialRenderer = 'classic' | 'studio';

/** A preference belongs to one operator, branch and map; it never contains a token. */
export function floorStudioScope(user: { id: string; tenantId: string; branchId: string | null } | null, mapId: string | null): string | null {
  return user?.branchId && mapId ? [user.tenantId, user.branchId, user.id, mapId].map(encodeURIComponent).join(':') : null;
}
export function readFloorSpatialRenderer(scope: string | null): FloorSpatialRenderer {
  if (!scope) return 'classic';
  try { return localStorage.getItem(`mawall-floor-renderer-v1:${scope}`) === 'studio' ? 'studio' : 'classic'; }
  catch { return 'classic'; }
}
export function writeFloorSpatialRenderer(scope: string | null, renderer: FloorSpatialRenderer): void {
  if (!scope) return;
  try { localStorage.setItem(`mawall-floor-renderer-v1:${scope}`, renderer); } catch { /* The current selection still works without browser storage. */ }
}
