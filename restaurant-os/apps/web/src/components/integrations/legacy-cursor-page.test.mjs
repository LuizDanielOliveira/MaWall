import assert from "node:assert/strict";
import test from "node:test";

import { normalizeLegacyCursorPage } from "./legacy-cursor-page.js";

test("wraps the historical array response without inventing pagination", () => {
  const items = [{ id: "run-1" }];

  assert.deepEqual(
    normalizeLegacyCursorPage(items, "2026-08-10T05:00:00.000Z"),
    {
      items,
      nextCursor: null,
      hasMore: false,
      asOf: "2026-08-10T05:00:00.000Z",
    },
  );
});

test("accepts and preserves the cursor envelope during a rolling deploy", () => {
  const page = {
    items: [{ id: "run-1" }],
    nextCursor: "next-page",
    hasMore: true,
    asOf: "2026-08-10T05:00:00.000Z",
  };

  assert.equal(normalizeLegacyCursorPage(page), page);
});

test("fails closed for an unknown response shape", () => {
  assert.throws(
    () => normalizeLegacyCursorPage({ data: [{ id: "run-1" }] }),
    /expected an array or cursor-page envelope/,
  );
});
