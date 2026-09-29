import assert from "node:assert/strict";
import test from "node:test";
import { requireCount, waitCount } from "../bench-delivery-dock.mjs";

function pageWithCounts(counts) {
  let index = 0;
  return {
    async send(method) {
      assert.equal(method, "Runtime.evaluate");
      return {
        result: { value: counts[Math.min(index++, counts.length - 1)] },
      };
    },
  };
}

test("required portal readiness waits for the actual matching DOM", async () => {
  await requireCount(
    pageWithCounts([0, 1]),
    ".ready",
    (count) => count === 1,
    1000,
  );
});

test("a missing required UI fails instead of producing a successful capture", async () => {
  await assert.rejects(
    requireCount(pageWithCounts([0]), ".ready", (count) => count === 1, 10),
    /REQUIRED_UI_STATE_TIMEOUT: \.ready/,
  );
  // Existing callers may still make an explicitly optional probe.
  assert.equal(
    await waitCount(pageWithCounts([0]), ".optional", (n) => n > 0, 10),
    false,
  );
});

test("browser evaluation failure is not converted into successful readiness", async () => {
  const page = {
    send: async () => ({ exceptionDetails: { text: "page unavailable" } }),
  };
  await assert.rejects(
    requireCount(page, ".ready", (n) => n > 0, 1000),
    /BROWSER_EVALUATION_FAILED/,
  );
});
