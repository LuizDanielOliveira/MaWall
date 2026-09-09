/** Procedural pieces in metres, with shared grain, weave and polished finishes. */
export const SEATING_VARIANTS = [
  'chair-bistro', 'chair-velvet', 'chair-industrial', 'chair-terrace', 'stool-bar',
  'bench-booth', 'sofa-lounge', 'table-bistro', 'table-marble', 'table-banquet', 'table-terrace',
] as const;
export type SeatingVariant = typeof SEATING_VARIANTS[number];
export function studioTableSeats(width: number, depth: number, seats: number, round: boolean) {
  const count = Math.max(0, Math.min(16, Math.floor(Number.isFinite(seats) ? seats : 0)));
  if (round) return Array.from({ length: count }, (_, i) => {
    const angle = i / count * Math.PI * 2;
    return { x: Math.sin(angle) * (width / 2 + .245), z: Math.cos(angle) * (depth / 2 + .245), angle: angle + Math.PI,
      px: Math.sin(angle) * Math.max(.12, width / 2 - .19), pz: Math.cos(angle) * Math.max(.12, depth / 2 - .19) };
  });
  const end = count >= 4 ? 1 : 0, long = count - end * 2, front = Math.ceil(long / 2), back = Math.floor(long / 2);
  const result: { x: number; z: number; angle: number; px: number; pz: number }[] = [];
  for (const [side, length] of [[1, front], [-1, back]]) for (let i = 0; i < length; i++) {
    const x = ((i + .5) / length - .5) * width * .84;
    result.push({ x, z: side * (depth / 2 + .245), angle: side > 0 ? Math.PI : 0, px: x * .85, pz: side * Math.max(.12, depth / 2 - .19) });
  }
  if (end) result.push({ x: -width / 2 - .245, z: 0, angle: Math.PI / 2, px: -width / 2 + .19, pz: 0 }, { x: width / 2 + .245, z: 0, angle: -Math.PI / 2, px: width / 2 - .19, pz: 0 });
  return result;
}
