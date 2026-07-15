const FORMULA_PREFIX = /^[\t\r\n ]*[=+\-@]/;

/** Prevents spreadsheet formula execution while retaining the displayed value. */
export function sanitizeCsvCell(value) {
  const text = String(value ?? "");
  return FORMULA_PREFIX.test(text) ? `'${text}` : text;
}

export function csvRow(cells) {
  return cells
    .map((cell) => `"${sanitizeCsvCell(cell).replaceAll('"', '""')}"`)
    .join(";");
}

export function impactMetricRows(data) {
  return data.metrics.map((metric) => [
    metric.label,
    metric.value ?? "",
    metric.unit,
    metric.baseline?.value ?? "",
    metric.comparison?.direction ?? "",
    metric.sampleSize,
    Math.round(metric.coverage * 100),
    metric.quality.grade,
    metric.quality.score,
    metric.formulaVersion,
    metric.attributionMethod,
  ]);
}
