import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const appShellSource = readFileSync(
  new URL("../components/layout/AppShell.tsx", import.meta.url),
  "utf8",
);
const alertsBellSource = readFileSync(
  new URL("../components/alerts/AlertsBell.tsx", import.meta.url),
  "utf8",
);
const stylesSource = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

function cssBlock(source, selector) {
  const selectorIndex = source.indexOf(selector);
  assert.notEqual(selectorIndex, -1, `CSS selector not found: ${selector}`);
  const openBrace = source.indexOf("{", selectorIndex + selector.length);
  assert.notEqual(openBrace, -1, `CSS block not found: ${selector}`);

  let depth = 1;
  for (let index = openBrace + 1; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(openBrace + 1, index);
  }

  assert.fail(`Unclosed CSS block: ${selector}`);
}

test("mobile navigation traps focus and restores it only after main is interactive", () => {
  assert.match(appShellSource, /inert=\{mobileOpen \? true : undefined\}/);
  assert.match(appShellSource, /aria-hidden=\{mobileOpen \? true : undefined\}/);
  assert.match(appShellSource, /if \(event\.key !== 'Tab'/);
  assert.match(appShellSource, /event\.shiftKey[\s\S]+last\.focus\(\)/);
  assert.match(
    appShellSource,
    /active === last \|\| !sidebarRef\.current\.contains\(active\)[\s\S]+first\.focus\(\)/,
  );
  assert.match(appShellSource, /focusAfterMobileCloseRef\.current === 'main'/);
  assert.match(appShellSource, /requestedTarget\?\.focus\(\{ preventScroll: true \}\)/);
  assert.equal(
    appShellSource.match(/inert=\{mobileOpen \? true : undefined\}/g)?.length,
    4,
    "main, skip link, Sinapse FAB and role dock must all become inert",
  );
  assert.equal(
    appShellSource.match(/aria-hidden=\{mobileOpen \? true : undefined\}/g)?.length,
    4,
    "every inert mobile background region must also leave the accessibility tree",
  );
  assert.doesNotMatch(appShellSource, /setAttribute\('inert'/);
});

test("alerts trigger and controlled popup expose the same popup role", () => {
  const triggerRole = alertsBellSource.match(/aria-haspopup="([^"]+)"/)?.[1];
  const popupRole = alertsBellSource.match(
    /className="alr-dropdown"\s+role="([^"]+)"/,
  )?.[1];

  assert.equal(triggerRole, "dialog");
  assert.equal(popupRole, triggerRole);
  assert.match(alertsBellSource, /aria-controls=\{open \? dropdownId : undefined\}/);
  assert.match(alertsBellSource, /aria-labelledby=\{dropdownTitleId\}/);
  assert.match(alertsBellSource, /<strong id=\{dropdownTitleId\}>/);
});

test("compact topbar keeps manual refresh available with an explicit label", () => {
  const labelIndex = stylesSource.indexOf(".topbar-action-label");
  const compactMediaIndex = stylesSource.lastIndexOf(
    "@media (max-width: 760px)",
    labelIndex,
  );
  assert.notEqual(compactMediaIndex, -1);
  const compactMedia = cssBlock(
    stylesSource.slice(compactMediaIndex),
    "@media (max-width: 760px)",
  );
  const labelRule = cssBlock(compactMedia, ".topbar-action-label");

  assert.doesNotMatch(labelRule, /display\s*:\s*none/);
  assert.match(labelRule, /clip-path\s*:\s*inset\(50%\)/);
  assert.doesNotMatch(stylesSource, /\.topbar-refresh[^}]*display\s*:\s*none/s);
  assert.match(appShellSource, /className="topbar-refresh"[\s\S]+aria-label=\{t\('nav\.refresh'\)\}/);
  assert.match(appShellSource, /title=\{t\('nav\.refresh'\)\}/);
});
