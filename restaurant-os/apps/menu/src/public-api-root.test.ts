import assert from "node:assert/strict";
import test from "node:test";
import { publicApiRoot } from "./public-api-root.ts";

test("empty hermetic configuration keeps public requests behind /api", () => {
  for (const value of [undefined, "", "  ", "/", "///"])
    assert.equal(`${publicApiRoot(value)}/public/v1/run/synthetic`, "/api/public/v1/run/synthetic");
});

test("configured API origin and path survive normalization", () => {
  assert.equal(publicApiRoot("https://api.example.test/api///"), "https://api.example.test/api");
  assert.equal(publicApiRoot(" /api/ "), "/api");
  assert.equal(publicApiRoot("/custom-api"), "/custom-api");
});
