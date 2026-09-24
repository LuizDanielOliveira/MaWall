import { isValidElement, type ReactNode } from "react";

export function reportCellText(cell: ReactNode): string {
  if (cell == null || typeof cell === "boolean") return "";
  if (typeof cell === "string" || typeof cell === "number") return String(cell);
  if (Array.isArray(cell)) return cell.map(reportCellText).join(" ");
  if (isValidElement<{ children?: ReactNode }>(cell)) return reportCellText(cell.props.children);
  return "";
}

/** Parse the displayed localized scalar; names/identifiers stay text. */
export function reportCellSortValue(text: string, locale: string): number | string | null {
  const normalized = text.trim().replaceAll("−", "-");
  if (!normalized || normalized === "—") return null;
  const parts = new Intl.NumberFormat(locale).formatToParts(123456789.6);
  const decimal = parts.find((part) => part.type === "decimal")?.value ?? ".";
  const group = parts.find((part) => part.type === "group")?.value ?? ",";
  // Remove only identifiable money symbols. "Mesa 10" and "SKU 100" are names.
  const candidate = normalized
    .replace(/^([+-]?)\s*(?:R\$|US\$|\p{Sc})\s*/u, "$1")
    .replace(/\s*(?:R\$|US\$|\p{Sc})$/u, "")
    .replace(/\s*%$/, "");
  const unsigned = candidate.replace(/^[+-]/, "");
  const chunks = unsigned.split(decimal);
  if (chunks.length > 2 || (chunks.length === 2 && !/^\d+$/.test(chunks[1]))) return normalized;
  const integers = chunks[0].split(group);
  const groupSizes = parts.filter((part) => part.type === "integer").map((part) => part.value.length).reverse();
  const primary = groupSizes[0] ?? 3;
  const secondary = groupSizes[1] ?? primary;
  if (integers.some((part) => !/^\d+$/.test(part))) return normalized;
  if (integers.length > 1 && (integers[0].length > secondary || integers.at(-1)?.length !== primary || integers.slice(1, -1).some((part) => part.length !== secondary))) return normalized;
  const numeric = candidate.replaceAll(group, "").replace(decimal, ".");
  return /^[+-]?\d+(\.\d+)?$/.test(numeric) && Number.isFinite(Number(numeric)) ? Number(numeric) : normalized;
}
