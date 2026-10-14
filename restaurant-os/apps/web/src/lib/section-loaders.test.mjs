import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import test from "node:test";
import { DASHBOARD_SECTION_IDS } from "./dashboard-route.js";
import { loadSectionModule, SECTION_ACCESS } from "./section-access.js";
import { SECTION_LOADERS } from "./section-loaders.js";
import * as fixture from "./testing/section-loaders-fixture.mjs";

test("lazy registry covers every authorized route and retains resolvable literal imports", () => {
  assert.deepEqual(Object.keys(SECTION_LOADERS), [...DASHBOARD_SECTION_IDS]);
  assert.deepEqual(Object.keys(SECTION_LOADERS), Object.keys(SECTION_ACCESS));
  assert.ok(Object.isFrozen(SECTION_LOADERS));
  for (const [id, loader] of Object.entries(SECTION_LOADERS)) {
    const path = String(loader).match(/import\(["']([^"']+)["']\)/)?.[1];
    assert.ok(path, `literal route import missing for ${id}`);
    assert.ok(existsSync(new URL(`${path}.tsx`, import.meta.url)), `${id} module exists`);
  }
  const accessSource = readFileSync(new URL("./section-access.js", import.meta.url), "utf8");
  assert.doesNotMatch(accessSource, /\bfrom\s*["']\.\/section-loaders/);
});

test("access rejects before requesting the registry; overrides and original failures are preserved", async () => {
  const fixtureUrl = new URL("./testing/section-loaders-fixture.mjs", import.meta.url).href;
  let registryRequests = 0;
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier === "./section-loaders.js" && context.parentURL?.endsWith("/section-access.js")) {
        registryRequests += 1;
        return { url: fixtureUrl, shortCircuit: true };
      }
      return nextResolve(specifier, context);
    },
  });
  try {
    await assert.rejects(loadSectionModule("overview", { permissions: [] }), /Forbidden dashboard section/);
    for (const id of ["unknown", "__proto__", "constructor"]) {
      await assert.rejects(loadSectionModule(id, { permissions: ["system.access"] }), /Unknown dashboard section/);
    }
    assert.equal(registryRequests, 0, "denial must not even request the lazy registry");
    assert.equal(fixture.state.calls, 0);

    const allowed = { permissions: ["system.access"] };
    const overridden = {};
    assert.equal(await loadSectionModule("overview", allowed, async () => overridden), overridden);
    assert.equal(registryRequests, 0, "override bypasses the default lazy registry");
    const overrideFailure = new Error("override failed");
    await assert.rejects(loadSectionModule("overview", allowed, async () => { throw overrideFailure; }),
      (error) => error === overrideFailure);
    assert.equal(registryRequests, 0);

    assert.equal(await loadSectionModule("overview", allowed), fixture.result);
    assert.equal(registryRequests, 1);
    assert.equal(fixture.state.calls, 1);
    fixture.state.fail = true;
    await assert.rejects(loadSectionModule("overview", allowed), (error) => error === fixture.failure);
    assert.equal(fixture.state.calls, 2, "route failure must remain a rejection, not a fallback success");
  } finally {
    hooks.deregister();
  }
});
