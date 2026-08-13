import assert from "node:assert/strict";
import test from "node:test";

import { resolveConfiguredUrl } from "./configured-url.js";

test("empty and whitespace build values select the first-party fallback", () => {
  assert.equal(
    resolveConfiguredUrl(
      "https://restaurant.example/api/",
      undefined,
      "",
      "  \t ",
    ),
    "https://restaurant.example/api",
  );
});

test("the first configured absolute URL wins and is preserved", () => {
  assert.equal(
    resolveConfiguredUrl(
      "https://restaurant.example/api",
      "  https://api.example.test/v1/  ",
      "https://ignored.example.test",
    ),
    "https://api.example.test/v1",
  );
});

test("a blank primary realtime URL falls through to the legacy socket URL", () => {
  assert.equal(
    resolveConfiguredUrl(
      "https://restaurant.example/realtime",
      " ",
      "wss://socket.example.test/realtime/",
    ),
    "wss://socket.example.test/realtime",
  );
});
