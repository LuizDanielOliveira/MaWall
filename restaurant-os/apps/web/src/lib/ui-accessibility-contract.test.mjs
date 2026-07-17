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
const stylesSource = readFileSync(
  new URL("../styles.css", import.meta.url),
  "utf8",
);
const salonViewSource = readFileSync(
  new URL("../components/floor-map/SalonView.tsx", import.meta.url),
  "utf8",
);
const salonLiveSceneSource = readFileSync(
  new URL("../components/floor-map/SalonLiveScene.tsx", import.meta.url),
  "utf8",
);
const floorSceneStateSource = readFileSync(
  new URL("../components/floor-map/floor-scene-state.ts", import.meta.url),
  "utf8",
);
const floorV2StylesSource = readFileSync(
  new URL("../features/floor/floor-v2.css", import.meta.url),
  "utf8",
);
const shellStylesSource = readFileSync(
  new URL("../features/shell/operations-shell-v2.css", import.meta.url),
  "utf8",
);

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
  assert.match(appShellSource, /window\.matchMedia\("\(max-width: 980px\)"\)/);
  assert.match(
    appShellSource,
    /const mobileMenuActive = isCompactNavigation && mobileOpen/,
  );
  assert.match(
    appShellSource,
    /const sidebarUnavailable =[\s\S]+isCompactNavigation && !mobileMenuActive/,
  );
  assert.match(
    appShellSource,
    /inert=\{sidebarUnavailable \? true : undefined\}/,
  );
  assert.doesNotMatch(
    appShellSource,
    /aria-hidden=\{sidebarUnavailable \? true : undefined\}/,
  );
  assert.match(
    shellStylesSource,
    /\.ros-operations-shell \.ros-sidebar \{[\s\S]+visibility:\s*hidden/,
  );
  assert.match(
    shellStylesSource,
    /\.ros-operations-shell \.ros-sidebar\.is-open \{[\s\S]+visibility:\s*visible/,
  );
  assert.match(appShellSource, /if \(event\.key !== "Tab"/);
  assert.match(appShellSource, /event\.shiftKey[\s\S]+last\.focus\(\)/);
  assert.match(
    appShellSource,
    /active === last \|\| !sidebarRef\.current\.contains\(active\)[\s\S]+first\.focus\(\)/,
  );
  assert.match(appShellSource, /focusAfterMobileCloseRef\.current === "main"/);
  assert.match(
    appShellSource,
    /requestedTarget\?\.focus\(\{ preventScroll: true \}\)/,
  );
  assert.equal(
    appShellSource.match(
      /inert=\{mobileBackgroundUnavailable \? true : undefined\}/g,
    )?.length,
    4,
    "main, skip link, Sinapse FAB and role dock must all become inert",
  );
  assert.equal(
    appShellSource.match(
      /aria-hidden=\{mobileBackgroundUnavailable \? true : undefined\}/g,
    )?.length,
    4,
    "every inert mobile background region must also leave the accessibility tree",
  );
  assert.match(appShellSource, /import \{ acquireBodyScrollLock \}/);
  assert.equal(
    appShellSource.match(/acquireBodyScrollLock\(\)/g)?.length,
    2,
    "command palette and mobile navigation must share the composable lock",
  );
  assert.match(appShellSource, /releaseBodyScrollLock\(\)/);
  assert.match(
    appShellSource,
    /role=\{mobileMenuActive \? "dialog" : undefined\}/,
  );
  assert.doesNotMatch(appShellSource, /setAttribute\("inert"/);
});

test("global command palette traps focus and supports keyboard result navigation", () => {
  assert.match(appShellSource, /aria-modal="true"/);
  assert.match(appShellSource, /aria-controls="ros-command-palette"/);
  assert.match(appShellSource, /if \(event\.key !== "Tab"/);
  assert.match(appShellSource, /event\.key === "ArrowDown"/);
  assert.match(appShellSource, /event\.key === "Home"/);
  assert.match(appShellSource, /event\.key === "End"/);
  assert.match(appShellSource, /focusAfterCommandCloseRef\.current === "main"/);
  assert.match(appShellSource, /inert=\{navSearchOpen \? true : undefined\}/);
  assert.match(
    appShellSource,
    /aria-hidden=\{navSearchOpen \? true : undefined\}/,
  );
  assert.match(
    appShellSource,
    /if \(!navSearchOpen\) return;[\s\S]+return acquireBodyScrollLock\(\)/,
  );
});

test("salon map exposes bounded zoom, fit and keyboard-safe navigation", () => {
  assert.match(floorSceneStateSource, /FLOOR_CAMERA_MIN_ZOOM = 0\.72/);
  assert.match(floorSceneStateSource, /FLOOR_CAMERA_MAX_ZOOM = 2\.4/);
  assert.match(
    floorSceneStateSource,
    /case "select":[\s\S]+camera: state\.camera/,
  );
  assert.match(
    salonLiveSceneSource,
    /aria-label=\{t\("floor\.scene\.cameraAria"\)\}/,
  );
  assert.match(
    salonLiveSceneSource,
    /aria-label=\{t\("floor\.scene\.zoomAria",/,
  );
  assert.match(salonLiveSceneSource, /\{t\("floor\.scene\.fit"\)\}/);
  assert.match(
    salonLiveSceneSource,
    /aria-label=\{t\("floor\.scene\.viewportAria"\)\}/,
  );
  assert.match(salonLiveSceneSource, /tabIndex=\{0\}/);
  assert.match(salonLiveSceneSource, /!event\.ctrlKey && !event\.metaKey/);
  assert.match(
    salonLiveSceneSource,
    /event\.key === "\+" \|\| event\.key === "="/,
  );
  assert.match(salonLiveSceneSource, /event\.key === "-"/);
  assert.match(
    salonLiveSceneSource,
    /event\.key === "0" \|\| event\.key === "Home"/,
  );
  assert.match(
    salonLiveSceneSource,
    /target\.closest\("\[data-floor-table-id\], button, a"\)/,
  );
  assert.doesNotMatch(salonLiveSceneSource, /new ResizeObserver/);
  assert.match(salonLiveSceneSource, /focus\(\{ preventScroll: true \}\)/);
  assert.match(salonLiveSceneSource, /data-floor-inspector-close/);
  assert.match(floorV2StylesSource, /\.salon-live-viewport:focus-visible/);
  assert.doesNotMatch(salonViewSource, /selectTableWithoutMovingMap/);
});

test("alerts trigger and controlled popup expose the same popup role", () => {
  const triggerRole = alertsBellSource.match(/aria-haspopup="([^"]+)"/)?.[1];
  const popupRole = alertsBellSource.match(
    /className="alr-dropdown"\s+role="([^"]+)"/,
  )?.[1];

  assert.equal(triggerRole, "dialog");
  assert.equal(popupRole, triggerRole);
  assert.match(
    alertsBellSource,
    /aria-controls=\{open \? dropdownId : undefined\}/,
  );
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
  assert.match(
    appShellSource,
    /className="topbar-refresh"[\s\S]+aria-label=\{t\("nav\.refresh"\)\}/,
  );
  assert.match(appShellSource, /title=\{t\("nav\.refresh"\)\}/);
});
