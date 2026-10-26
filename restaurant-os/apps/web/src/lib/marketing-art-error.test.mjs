import assert from "node:assert/strict";
import test from "node:test";
import { loadComponent } from "./test-support/component-harness.mjs";

const { classifyMarketingArtError } = loadComponent("lib/marketing-art-error.ts");

test("artwork errors expose only known recovery codes, never raw diagnostic text", () => {
  assert.equal(classifyMarketingArtError(new Error("text-overflow")), "overflow");
  assert.equal(classifyMarketingArtError(new Error("fonts")), "fonts");
  for (const value of [new Error("upstream failed at private-endpoint"), new Error("fonts: upstream detail"),
    "fonts", { message: "text-overflow" }, null, undefined, 503]) {
    assert.equal(classifyMarketingArtError(value), "image");
  }
});

test("an unreadable renderer error still yields the generic recovery code", () => {
  const value = new Error();
  Object.defineProperty(value, "message", { get() { throw new Error("unreadable"); } });
  assert.equal(classifyMarketingArtError(value), "image");
});
