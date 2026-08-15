export type CursorPageEnvelope<T> = {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
  /** Snapshot boundary held stable across every page in the cursor chain. */
  asOf: string;
};

export type CursorCompatiblePayload<T> =
  CursorPageEnvelope<T> | T[] | { data: T[] };

export const CURSOR_PAGE_SCHEMA_ID: string;

export class MalformedCursorPageError extends Error {
  readonly kind: "malformed";
  readonly status: 200;
  readonly code: "cursor_shape_mismatch";
  readonly schemaId: string;
  readonly payload: unknown;
  constructor(payload: unknown);
}

export function parseCursorPage<T>(
  payload: CursorCompatiblePayload<T>,
  observedAt?: string,
): CursorPageEnvelope<T>;
