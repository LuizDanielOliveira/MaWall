import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const appSource = readFileSync(
  new URL("../app/App.tsx", import.meta.url),
  "utf8",
);
const bootSource = readFileSync(
  new URL("../components/boot/RestaurantBootScreen.tsx", import.meta.url),
  "utf8",
);
const bootStyles = readFileSync(
  new URL("../components/boot/restaurant-boot-screen.css", import.meta.url),
  "utf8",
);
const appShellSource = readFileSync(
  new URL("../components/layout/AppShell.tsx", import.meta.url),
  "utf8",
);
const shellStyles = readFileSync(
  new URL("../features/shell/operations-shell-v2.css", import.meta.url),
  "utf8",
);

function cssBlock(source, selector) {
  const selectorIndex = source.indexOf(`${selector} {`);
  assert.notEqual(selectorIndex, -1, `CSS selector not found: ${selector}`);
  const openBrace = source.indexOf("{", selectorIndex + selector.length);

  let depth = 1;
  for (let index = openBrace + 1; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(openBrace + 1, index);
  }

  assert.fail(`Unclosed CSS block: ${selector}`);
}

test("application boot owns the viewport and no longer mounts the legacy spinner card", () => {
  const bootScreen = cssBlock(bootStyles, ".ros-boot-screen");

  assert.match(appSource, /RestaurantBootScreen/);
  assert.doesNotMatch(
    appSource,
    /boot-card|boot-spinner|Carregando Restaurant OS/,
  );
  assert.match(
    appSource,
    /fallback=\{<RestaurantBootScreen routePath=\{routePath\} \/>\}/,
  );
  assert.match(appSource, /phase="session"/);
  assert.match(appSource, /phase="redirect"/);
  assert.match(bootScreen, /position:\s*fixed/);
  assert.match(bootScreen, /height:\s*100dvh/);
  assert.match(bootScreen, /overflow:\s*hidden/);
  assert.match(bootScreen, /contain:\s*strict/);
  assert.match(bootStyles, /@media \(prefers-reduced-motion:\s*reduce\)/);
});

test("boot copy follows operational routes while preserving one stable geometry", () => {
  assert.match(bootSource, /path\.startsWith\("\/app\/floor"\)/);
  assert.match(bootSource, /path\.startsWith\("\/app\/kitchen"\)/);
  assert.match(bootSource, /path\.startsWith\("\/app\/delivery"\)/);
  assert.match(bootSource, /data-boot-phase=\{phase\}/);
  assert.match(bootSource, /role="status"/);
  assert.match(bootSource, /aria-live="polite"/);
  assert.equal(
    (bootSource.match(/ros-boot-station ros-boot-station-/g) ?? []).length,
    4,
    "the Restaurant OS mark must animate its four coordinated stations",
  );
});

test("collapsed rail keeps the active destination visible and exposes every route through More", () => {
  const collapsedRail = cssBlock(
    shellStyles,
    ".ros-operations-shell.is-sidebar-collapsed .ros-collapsed-nav",
  );
  const collapsedFooter = cssBlock(
    shellStyles,
    ".ros-operations-shell.is-sidebar-collapsed .sidebar-footer",
  );

  assert.match(
    appShellSource,
    /const orderedSections = \[activeItem, \.\.\.preferredSections\]/,
  );
  assert.match(appShellSource, /data-sidebar-more="trigger"/);
  assert.match(appShellSource, /data-sidebar-more="panel"/);
  assert.match(appShellSource, /aria-controls="ros-sidebar-more-panel"/);
  assert.match(
    appShellSource,
    /NAV_GROUPS[\s\S]+groupedSections\[group\.id\][\s\S]+dashboardSectionPath\(section\.id\)/,
  );
  assert.match(collapsedRail, /align-content:\s*center/);
  assert.match(collapsedRail, /overflow:\s*visible/);
  assert.doesNotMatch(collapsedRail, /overflow-y:\s*(?:auto|scroll)/);
  assert.match(collapsedFooter, /padding-top:\s*8px/);
  assert.match(
    shellStyles,
    /max-height:\s*620px[\s\S]+\.user-chip[\s\S]+display:\s*none/,
  );
});

test("More panel owns initial focus and restores it without fighting route navigation", () => {
  assert.match(
    appShellSource,
    /const collapsedMoreCloseButtonRef = useRef<HTMLButtonElement \| null>\(null\)/,
  );
  assert.match(
    appShellSource,
    /collapsedMoreCloseButtonRef\.current\?\.focus\(\{ preventScroll: true \}\)/,
  );
  assert.match(
    appShellSource,
    /collapsedMoreButtonRef\.current\?\.focus\(\{ preventScroll: true \}\)/,
  );
  assert.match(appShellSource, /ref=\{collapsedMoreCloseButtonRef\}/);
  assert.match(
    appShellSource,
    /function selectSection\(section: AppSection\) \{\s*restoreCollapsedMoreFocusRef\.current = false;/,
  );
  assert.match(
    appShellSource,
    /if \(!restoreCollapsedMoreFocusRef\.current\) \{\s*restoreCollapsedMoreFocusRef\.current = true;\s*return;/,
  );
});
