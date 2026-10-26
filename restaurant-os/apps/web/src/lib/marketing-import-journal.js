import { marketingImportCopy as copy } from "../i18n/marketing-import-copy.js";
import { MAX_PUBLIC_ORDER_CENTS } from "@restaurant-os/money-core";
const PREFIX = "mawall:menu-import:v1:";
const RETRY_WINDOW = 20 * 60 * 60 * 1000; // Shorter than the HTTP command's 24h retention.
export const importJournalKey = (scopeKey) =>
  PREFIX + encodeURIComponent(scopeKey);

export function readImportJournal(storage, scopeKey, now = Date.now()) {
  const raw = storage.getItem(importJournalKey(scopeKey));
  if (!raw) return [];
  if (raw.length > 200000) throw new Error(copy("text70"));
  const entries = JSON.parse(raw);
  if (
    !Array.isArray(entries) ||
    entries.length > 100 ||
    new Set(entries.map((entry) => entry?.key)).size !== entries.length ||
    entries.some(
      (entry) =>
        !entry ||
        !/^[0-9a-f-]{36}$/i.test(entry.key) ||
        !Number.isFinite(entry.startedAt) ||
        entry.startedAt <= 0 ||
        entry.startedAt > now ||
        !["created", "uncertain"].includes(entry.status) ||
        typeof entry.payload?.name !== "string" ||
        entry.payload.name.length > 180 ||
        entry.payload.name.trim().length < 2 ||
        (entry.payload.description !== undefined &&
          (typeof entry.payload.description !== "string" ||
            entry.payload.description.length > 1000)) ||
        (entry.payload.categoryId !== undefined &&
          (typeof entry.payload.categoryId !== "string" ||
            !entry.payload.categoryId ||
            entry.payload.categoryId.length > 100)) ||
        Object.keys(entry.payload).some(
          (key) =>
            ![
              "name",
              "priceCents",
              "description",
              "categoryId",
              "type",
              "isActive",
              "isAvailable",
            ].includes(key),
        ) ||
        !Number.isSafeInteger(entry.payload.priceCents) ||
        entry.payload.priceCents <= 0 ||
        entry.payload.priceCents > MAX_PUBLIC_ORDER_CENTS ||
        entry.payload.isActive !== false ||
        entry.payload.isAvailable !== false ||
        entry.payload.type !== "SIMPLE",
    )
  )
    throw new Error(copy("text70"));
  return entries.map((entry) => ({
    key: entry.key,
    startedAt: entry.startedAt,
    status: entry.status,
    payload: Object.freeze({
      name: entry.payload.name,
      priceCents: entry.payload.priceCents,
      ...(entry.payload.description !== undefined
        ? { description: entry.payload.description }
        : {}),
      ...(entry.payload.categoryId !== undefined
        ? { categoryId: entry.payload.categoryId }
        : {}),
      type: "SIMPLE",
      isActive: false,
      isAvailable: false,
    }),
    expired: now - entry.startedAt >= RETRY_WINDOW,
  }));
}

export function writeImportJournal(storage, scopeKey, entries) {
  if (entries.length > 100) throw new Error(copy("text71"));
  storage.setItem(importJournalKey(scopeKey), JSON.stringify(entries));
}

export function canRetryImportAttempt(attempt, now = Date.now()) {
  return (
    attempt.status === "uncertain" &&
    now >= attempt.startedAt &&
    now - attempt.startedAt < RETRY_WINDOW
  );
}
