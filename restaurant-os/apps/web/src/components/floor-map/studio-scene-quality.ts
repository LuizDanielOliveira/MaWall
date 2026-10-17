export type StudioSceneDetail = 'high' | 'medium' | 'low';

/** Bound per-table shader/draw work before a large room is mounted. */
export function studioSceneDetail(tableCount: number, lite = false): StudioSceneDetail {
  if (tableCount > (lite ? 32 : 64)) return 'low';
  if (tableCount > (lite ? 16 : 32)) return 'medium';
  return 'high';
}
