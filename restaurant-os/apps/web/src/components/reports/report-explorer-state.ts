import { addCalendarDays, currentBranchDateKey } from "../../ui/formatters";

export type ReportPreset = "today" | "yesterday" | "7d" | "30d" | "month" | "lastMonth" | "custom";
export type ReportPeriodRange = { from: string; to: string };
export type ReportRangeInput = { from?: string; to?: string };
export type ReportRangeError = "required" | "invalid-date" | "reversed" | "too-long";
export type ReportRangeValidation =
  | { valid: true; days: number; range: ReportPeriodRange }
  | { valid: false; reason: ReportRangeError };

export const MAX_REPORT_DAYS = 366;
const DAY_MS = 86_400_000;

/** Validate the calendar itself: Date.parse alone normalizes February 30. */
function calendarDay(value: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const instant = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(instant) || new Date(instant).toISOString().slice(0, 10) !== value) return null;
  return instant;
}

export function validateReportRange(
  input: ReportRangeInput,
  maxDays = MAX_REPORT_DAYS,
): ReportRangeValidation {
  if (!Number.isInteger(maxDays) || maxDays < 1) throw new RangeError("Invalid report day limit.");
  if (!input.from || !input.to) return { valid: false, reason: "required" };
  const from = calendarDay(input.from);
  const to = calendarDay(input.to);
  if (from === null || to === null) return { valid: false, reason: "invalid-date" };
  if (to < from) return { valid: false, reason: "reversed" };
  const days = (to - from) / DAY_MS + 1;
  if (days > maxDays) return { valid: false, reason: "too-long" };
  return { valid: true, days, range: { from: input.from, to: input.to } };
}

/** Branch calendar, including across midnight and daylight-saving changes. */
export function resolveReportPreset(
  preset: ReportPreset,
  custom: ReportRangeInput,
  now = new Date(),
): ReportPeriodRange {
  const today = currentBranchDateKey(now);
  switch (preset) {
    case "today": return { from: today, to: today };
    case "yesterday": {
      const yesterday = addCalendarDays(today, -1);
      return { from: yesterday, to: yesterday };
    }
    case "7d": return { from: addCalendarDays(today, -6), to: today };
    case "30d": return { from: addCalendarDays(today, -29), to: today };
    case "month": return { from: `${today.slice(0, 7)}-01`, to: today };
    case "lastMonth": {
      const end = addCalendarDays(`${today.slice(0, 7)}-01`, -1);
      return { from: `${end.slice(0, 7)}-01`, to: end };
    }
    case "custom": return { from: custom.from ?? today, to: custom.to ?? today };
  }
}

/** Edit the period on screen, never an old custom period hidden by a preset. */
export function updateReportRangeEndpoint(
  displayed: ReportPeriodRange,
  endpoint: keyof ReportPeriodRange,
  value: string,
): ReportPeriodRange {
  return { ...displayed, [endpoint]: value };
}

/** The immediately preceding non-overlapping period, with the same day count. */
export function previousReportPeriod(range: ReportRangeInput): ReportPeriodRange | null {
  const checked = validateReportRange(range);
  if (!checked.valid) return null;
  const previous = {
    from: addCalendarDays(checked.range.from, -checked.days),
    to: addCalendarDays(checked.range.from, -1),
  };
  return validateReportRange(previous).valid ? previous : null;
}

export type ReportValueComparison = {
  delta: number;
  /** A zero baseline has no meaningful percentage; it never becomes Infinity. */
  percent: number | null;
  direction: "up" | "down" | "same";
  baseline: "zero" | "nonzero";
};

export function compareReportValue(current: number, previous: number): ReportValueComparison {
  if (!Number.isFinite(current) || !Number.isFinite(previous)) {
    throw new RangeError("Report comparison requires finite values.");
  }
  const delta = current - previous;
  return {
    delta,
    percent: previous === 0 ? null : (delta / Math.abs(previous)) * 100,
    direction: delta === 0 ? "same" : delta > 0 ? "up" : "down",
    baseline: previous === 0 ? "zero" : "nonzero",
  };
}

export function normalizeReportSearch(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase().trim().replace(/\s+/g, " ");
}

/** Every word must match, including when the words occur in different cells. */
export function matchesReportSearch(cells: readonly unknown[], search: string): boolean {
  const words = normalizeReportSearch(search).split(" ").filter(Boolean);
  if (words.length === 0) return true;
  const text = cells.map(normalizeReportSearch).join(" ");
  return words.every((word) => text.includes(word));
}

export type ReportSortKind = "number" | "text" | "date";
export type ReportSortDirection = "asc" | "desc";
export type ReportSortValue = string | number | Date | null | undefined;

function sortValue(value: ReportSortValue, kind: ReportSortKind): string | number | null {
  if (value === null || value === undefined || value === "") return null;
  if (kind === "number") return typeof value === "number" && Number.isFinite(value) ? value : null;
  if (kind === "text") return String(value);
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const day = calendarDay(value);
  if (day !== null) return day;
  // Refuse local/ambiguous dates. API instants include an explicit UTC offset.
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
  if (calendarDay(value.slice(0, 10)) === null) return null;
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? instant : null;
}

/** Sort underlying numbers/instants, not formatted currency or date labels. */
export function stableSortReportRows<T>(
  rows: readonly T[],
  accessor: (row: T) => ReportSortValue,
  kind: ReportSortKind,
  direction: ReportSortDirection = "asc",
  locale?: string,
): T[] {
  const collator = new Intl.Collator(locale, { sensitivity: "base", numeric: true });
  const sign = direction === "asc" ? 1 : -1;
  return rows.map((row, index) => ({ row, index, value: sortValue(accessor(row), kind) }))
    .sort((a, b) => {
      // Unknown values belong at the end in either direction, never as zero.
      if (a.value === null) return b.value === null ? a.index - b.index : 1;
      if (b.value === null) return -1;
      const result = typeof a.value === "number" && typeof b.value === "number"
        ? a.value - b.value
        : collator.compare(String(a.value), String(b.value));
      return result * sign || a.index - b.index;
    })
    .map(({ row }) => row);
}
