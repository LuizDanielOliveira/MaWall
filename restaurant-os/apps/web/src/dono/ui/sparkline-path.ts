/**
 * Caminho da curva da `Sparkline`: cubica MONOTONA (Fritsch-Carlson), que
 * nunca passa abaixo do zero nem inventa pico entre dois pontos.
 * Coordenadas no quadro `0..width` x `0..height` (y para baixo).
 */
export type SparkGeometry = {
  line: string;
  area: string;
  end: { x: number; y: number } | null;
};

export function sparkGeometry(
  values: readonly number[],
  width: number,
  height: number,
  pad = 3,
): SparkGeometry {
  const clean = values.map((value) => (Number.isFinite(value) ? value : 0));
  if (clean.length === 0) {
    const base = height - pad;
    return { line: `M0 ${base}H${width}`, area: "", end: null };
  }
  const series = clean.length === 1 ? [clean[0], clean[0]] : clean;
  const max = Math.max(...series);
  const min = Math.min(0, ...series);
  const span = max - min || 1;
  const top = pad;
  const bottom = height - pad;
  const step = width / (series.length - 1);
  const points = series.map((value, index) => ({
    x: index * step,
    y: max === min ? bottom : bottom - ((value - min) / span) * (bottom - top),
  }));

  // Tangentes monotonas.
  const n = points.length;
  const slopes: number[] = [];
  for (let index = 0; index < n - 1; index += 1) {
    slopes.push((points[index + 1].y - points[index].y) / (points[index + 1].x - points[index].x));
  }
  const tangents: number[] = new Array(n).fill(0);
  tangents[0] = slopes[0];
  tangents[n - 1] = slopes[n - 2];
  for (let index = 1; index < n - 1; index += 1) {
    const a = slopes[index - 1];
    const b = slopes[index];
    tangents[index] = a * b <= 0 ? 0 : (a + b) / 2;
  }
  for (let index = 0; index < n - 1; index += 1) {
    const slope = slopes[index];
    if (slope === 0) {
      tangents[index] = 0;
      tangents[index + 1] = 0;
      continue;
    }
    const alpha = tangents[index] / slope;
    const beta = tangents[index + 1] / slope;
    const sum = alpha * alpha + beta * beta;
    if (sum > 9) {
      const scale = 3 / Math.sqrt(sum);
      tangents[index] = scale * alpha * slope;
      tangents[index + 1] = scale * beta * slope;
    }
  }

  const round = (value: number) => Math.round(value * 100) / 100;
  let line = `M${round(points[0].x)} ${round(points[0].y)}`;
  for (let index = 0; index < n - 1; index += 1) {
    const p = points[index];
    const q = points[index + 1];
    const dx = (q.x - p.x) / 3;
    line += `C${round(p.x + dx)} ${round(p.y + tangents[index] * dx)} ${round(q.x - dx)} ${round(
      q.y - tangents[index + 1] * dx,
    )} ${round(q.x)} ${round(q.y)}`;
  }
  const area = `${line}L${round(points[n - 1].x)} ${height}L${round(points[0].x)} ${height}Z`;
  const last = points[n - 1];
  return { line, area, end: { x: last.x, y: last.y } };
}
