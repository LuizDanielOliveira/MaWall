export type ReportExportValue = string | number;
export type ReportExportRow = [section: string, record: string, field: string, value: ReportExportValue, unit: string];
export type ReportExportOptions = {
  currency: string;
  unknown: string;
  yes: string;
  no: string;
  /** Receives the complete payload path; omitted labels retain that path. */
  fieldLabel?: (path: string) => string;
};

/** An exact decimal representation, without rounding or locale separators. */
function currencyDecimal(cents: number): string | null {
  if (!Number.isSafeInteger(cents)) return null;
  const whole = BigInt(cents);
  const amount = whole < 0n ? -whole : whole;
  return `${whole < 0n ? "-" : ""}${amount / 100n}.${String(amount % 100n).padStart(2, "0")}`;
}

/**
 * One row per leaf, including arrays and unknown values. Exporting a full
 * report must not silently lose its operational sections or record lists.
 * Only metadata present in the payload is included; no synthetic observation
 * timestamp is attached to the live-operation snapshot.
 */
export function flattenReportExport(data: unknown, options: ReportExportOptions): ReportExportRow[] {
  const rows: ReportExportRow[] = [];
  const ancestors = new WeakSet<object>();

  function push(section: string, record: string, path: string, value: ReportExportValue, unit: string) {
    rows.push([section, record, options.fieldLabel?.(path) ?? path, value, unit]);
  }

  function visit(value: unknown, path: string, section: string, record: string): void {
    const monetary = /Cents$/.test(path);
    if (value === null || value === undefined) {
      push(section, record, path, options.unknown, monetary ? options.currency : "unknown");
      return;
    }
    if (typeof value === "number") {
      if (monetary) push(section, record, path, currencyDecimal(value) ?? options.unknown, options.currency);
      else push(section, record, path, Number.isFinite(value) ? value : options.unknown, "number");
      return;
    }
    if (typeof value === "boolean") {
      push(section, record, path, value ? options.yes : options.no, "boolean");
      return;
    }
    if (typeof value === "string") {
      const unit = /^\d{4}-\d{2}-\d{2}$/.test(value) ? "date"
        : /^\d{4}-\d{2}-\d{2}T/.test(value) ? "datetime" : "text";
      push(section, record, path, value, unit);
      return;
    }
    if (value instanceof Date) {
      push(section, record, path, Number.isFinite(value.getTime()) ? value.toISOString() : options.unknown, "datetime");
      return;
    }
    if (typeof value !== "object") {
      push(section, record, path, String(value), typeof value);
      return;
    }
    if (ancestors.has(value)) throw new TypeError("A report export cannot contain a circular reference.");
    ancestors.add(value);
    try {
      if (Array.isArray(value)) {
        if (value.length === 0) push(section, record, path, "[]", "list");
        value.forEach((item, index) => {
          const itemPath = `${path}[${index + 1}]`;
          visit(item, itemPath, section, itemPath);
        });
      } else {
        const entries = Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
        if (entries.length === 0) push(section, record, path, "{}", "object");
        for (const [key, item] of entries) visit(item, path ? `${path}.${key}` : key, section, record);
      }
    } finally {
      ancestors.delete(value);
    }
  }

  if (data && typeof data === "object" && !Array.isArray(data) && !(data instanceof Date)) {
    const entries = Object.entries(data).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
    if (entries.length === 0) visit(data, "report", "summary", "");
    else {
      for (const [key, value] of entries) {
        const metadata = key === "period" || key === "generatedAt" || key === "observedAt" || key === "branch";
        const section = metadata ? "metadata" : value && typeof value === "object" ? key : "summary";
        visit(value, key, section, "");
      }
    }
  } else visit(data, "report", "summary", "");
  return rows;
}
