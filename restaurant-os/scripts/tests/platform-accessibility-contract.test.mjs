import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { PLATFORM_ACCESSIBILITY_FILES, platformAccessibilityContracts } from "../lib/platform-accessibility-contract.mjs";
import { PLATFORM_BROWSER_PAGES, platformBrowserFixtures } from "../lib/platform-browser-fixture.mjs";

const root = new URL("../../", import.meta.url);
const sources = Object.fromEntries(Object.entries(PLATFORM_ACCESSIBILITY_FILES).map(([key, file]) => [key, readFileSync(new URL(file, root), "utf8")]));
const evidence = { pages: PLATFORM_BROWSER_PAGES, fixtures: platformBrowserFixtures() };

test("new platform pages, extracted dialogs and compiled browser harness satisfy accessibility contracts", () => {
  for (const [passed, name] of platformAccessibilityContracts(sources, evidence)) assert.ok(passed, name);
});

const removals = [
  ["skip destination", "page", 'href="#pa-main"', 'href="#missing-main"', 0],
  ["heading focus after route transition", "page", /heading\.current\?\.focus\(\{\s*preventScroll:\s*true\s*\}\)/, "undefined", 1],
  ["extracted people confirmation", "people", /<ConfirmDialog\b/g, "<UnverifiedDialog", 2],
  ["shared modal state", "modal", 'aria-modal="true"', 'aria-modal="false"', 2],
  ["modal forward keyboard containment", "dialogLifecycle", /first\.focus\(\{ preventScroll: true \}\)/g, "undefined", 2],
  ["modal backward keyboard containment", "dialogLifecycle", "last.focus({ preventScroll: true })", "undefined", 2],
  ["current destination announcement", "page", 'aria-current={route.tab === tab ? "page" : undefined}', "", 3],
  ["native modified-link behavior", "shared", "event.ctrlKey", "false", 3],
  ["visible link focus outline", "css", /outline:\s*[23]px solid var\(--ros-focus-color\)/g, "outline: none", 4],
  ["active chip foreground", "tenantCss", /color: var\(--ros-success-strong\)/g, "color: var(--ros-success-soft)", 5],
  ["dark active chip foreground", "tokens", "--ros-success-strong: #7ce0b1", "--ros-success-strong: #000000", 5],
  ["actual browser route registration", "browser", "...PLATFORM_BROWSER_PAGES", "", 6],
  ["compiled browser focus assertion", "browser", "platform local navigation did not preserve route and heading focus", "missing assertion", 6],
];
for (const [name, key, before, after, contract] of removals) {
  test(`rejects loss of ${name}`, () => {
    const changed = sources[key].replace(before, after);
    assert.notEqual(changed, sources[key], "mutation must reach actual source");
    const checks = platformAccessibilityContracts({ ...sources, [key]: changed }, evidence);
    assert.equal(checks[contract][0], false, checks[contract][1]);
  });
}

test("browser coverage cannot omit a tenant destination or its live commercial fixture", () => {
  for (const tab of ["plan", "billing", "people", "account"]) {
    const pages = evidence.pages.filter((page) => page.path !== `/platform/tenants/quality-tenant/${tab}`);
    assert.notEqual(pages.length, evidence.pages.length);
    assert.equal(platformAccessibilityContracts(sources, { ...evidence, pages })[6][0], false, tab);
  }
  const fixtures = { ...evidence.fixtures };
  delete fixtures["/api/platform/tenants/quality-tenant/commercial/subscription"];
  assert.equal(platformAccessibilityContracts(sources, { ...evidence, fixtures })[6][0], false);
});
