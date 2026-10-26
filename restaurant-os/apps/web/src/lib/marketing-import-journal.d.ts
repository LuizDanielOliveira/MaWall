import type { ImportPayload } from "./marketing-import.js";
export type ImportAttempt = {
  key: string;
  startedAt: number;
  status: "uncertain" | "created";
  payload: ImportPayload;
  expired?: boolean;
};
export function importJournalKey(scopeKey: string): string;
export function readImportJournal(
  storage: Pick<Storage, "getItem">,
  scopeKey: string,
  now?: number,
): ImportAttempt[];
export function writeImportJournal(
  storage: Pick<Storage, "setItem">,
  scopeKey: string,
  entries: ImportAttempt[],
): void;
export function canRetryImportAttempt(
  attempt: ImportAttempt,
  now?: number,
): boolean;
