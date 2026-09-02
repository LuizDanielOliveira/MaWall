import assert from "node:assert/strict";
import { test } from "node:test";

import { parseStrictJson } from "../lib/strict-json.mjs";

test("strict JSON accepts canonical nested values", () => {
  assert.deepEqual(
    parseStrictJson(
      '{"array":[true,false,null,-1.5e2],"nested":{"escaped":"\\u0061"}}',
    ),
    {
      array: [true, false, null, -150],
      nested: { escaped: "a" },
    },
  );
});

test("strict JSON rejects direct, nested and escaped duplicate keys", () => {
  for (const value of [
    '{"status":"PASS","status":"BLOCKED"}',
    '{"outer":{"token":"safe","token":"APP_USR-hidden-secret"}}',
    '{"actor":"trusted","\\u0061ctor":"mallory"}',
  ]) {
    assert.throws(() => parseStrictJson(value), /STRICT_JSON_DUPLICATE_KEY/u);
  }
});

test("strict JSON rejects invalid syntax, trailing values and excessive depth", () => {
  for (const value of [
    '{"missing":}',
    '{"trailing":true} false',
    `{"deep":${"[".repeat(129)}null${"]".repeat(129)}}`,
  ]) {
    assert.throws(() => parseStrictJson(value), /STRICT_JSON_INVALID/u);
  }
});
