import type { CursorPage } from "../../lib/api";

export function normalizeLegacyCursorPage<T>(
  value: T[] | CursorPage<T>,
  observedAt?: string,
): CursorPage<T>;
