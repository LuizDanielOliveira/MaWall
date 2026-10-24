import type { TFunction } from "i18next";

/** Presentation only: server evidence remains untouched and authoritative. */
export function evidenceLabel(key: string, t: TFunction): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_./-]+/g, " ");
  return t(
    `alerts.evidence.${key}`,
    words.charAt(0).toUpperCase() + words.slice(1),
  );
}

export function evidenceValue(
  value: unknown,
  t: TFunction,
  formatTimestamp: (value: string) => string,
): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean")
    return t(value ? "alerts.evidenceValues.yes" : "alerts.evidenceValues.no");
  if (typeof value === "string") {
    // Only explicit instants are dates; IDs and local date strings keep their meaning.
    if (
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(
        value,
      ) &&
      Number.isFinite(Date.parse(value))
    ) {
      return formatTimestamp(value);
    }
    return value;
  }
  if (Array.isArray(value))
    return (
      value
        .map((item) => evidenceValue(item, t, formatTimestamp))
        .join(" · ") || "—"
    );
  if (typeof value === "object")
    return (
      Object.entries(value)
        .map(
          ([key, item]) =>
            `${evidenceLabel(key, t)}: ${evidenceValue(item, t, formatTimestamp)}`,
        )
        .join(" · ") || "—"
    );
  return String(value);
}
