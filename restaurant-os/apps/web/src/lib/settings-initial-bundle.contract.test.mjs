import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("General's automatic lazy import is charged to Settings startup, including its shared dependencies", () => {
  const center = read("../components/settings/SettingsCenter.tsx");
  const budget = read("../../../../scripts/check-web-bundle-budget.mjs");
  // Moving the default tab behind import() must never make its bytes vanish
  // from the route budget. The real default component and the built chunk
  // prefix must agree; missing chunks fail through graph.byPrefix.
  const imported = center.match(/import\(["']\.\/general\/([^"']+)["']\)/)?.[1];
  assert.ok(imported, "default General import exists");
  assert.ok(
    center.includes(`<${imported}`),
    "General renders on initial Settings entry",
  );
  assert.match(
    budget,
    new RegExp(`settings:\\s*\\[\\s*["']${imported}-["']\\s*\\]`),
  );
  const additions = budget.indexOf("AUTOMATIC_SECTION_MODULES[id]");
  const closure = budget.indexOf(
    "graph.staticClosure(engine ? [...roots, engine] : roots)",
    additions,
  );
  assert.ok(
    additions > 0 && closure > additions,
    "automatic chunks are included before static closure and transfer calculation",
  );
  assert.match(
    budget.slice(additions, closure),
    /roots\.push\(graph\.byPrefix\(prefix\)\)/,
  );
});
