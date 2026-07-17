import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const shellStyles = readFileSync(
  new URL("../features/shell/operations-shell-v2.css", import.meta.url),
  "utf8",
);
const appShellSource = readFileSync(
  new URL("../components/layout/AppShell.tsx", import.meta.url),
  "utf8",
);
const dialogLifecycleSource = readFileSync(
  new URL("../ui/dialog-lifecycle.ts", import.meta.url),
  "utf8",
);
const loginStyles = readFileSync(
  new URL("../login.css", import.meta.url),
  "utf8",
);
const loginSource = readFileSync(
  new URL("../auth/LoginPage.tsx", import.meta.url),
  "utf8",
);
const bellStyles = readFileSync(
  new URL("../components/alerts/alerts-bell.css", import.meta.url),
  "utf8",
);
const bellSource = readFileSync(
  new URL("../components/alerts/AlertsBell.tsx", import.meta.url),
  "utf8",
);

function cssBlock(source, selector) {
  const selectorIndex = source.indexOf(`${selector} {`);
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

test("collapsed navigation uses a bounded rail without a scrollbar beside icons", () => {
  const shell = cssBlock(
    shellStyles,
    '[data-ui-version="2"].ros-operations-shell',
  );
  const collapsedNav = cssBlock(
    shellStyles,
    ".ros-operations-shell.is-sidebar-collapsed .app-nav",
  );
  const collapsedRail = cssBlock(
    shellStyles,
    ".ros-operations-shell.is-sidebar-collapsed .ros-collapsed-nav",
  );

  assert.match(shell, /--ros-sidebar-collapsed:\s*104px/);
  assert.match(collapsedNav, /display:\s*none/);
  assert.match(collapsedRail, /display:\s*grid/);
  assert.match(collapsedRail, /overflow:\s*visible/);
  assert.doesNotMatch(collapsedRail, /overflow-y:\s*(?:auto|scroll)/);
  assert.match(
    shellStyles,
    /@media \(max-height:\s*820px\) and \(min-width:\s*981px\)/,
  );
  assert.match(
    shellStyles,
    /@media \(max-height:\s*620px\) and \(min-width:\s*981px\)/,
  );
  assert.match(appShellSource, /title=\{sidebarCollapsed \?/);
  assert.match(appShellSource, /data-sidebar-more="trigger"/);
  assert.match(appShellSource, /data-sidebar-more="panel"/);
});

test("command palette and mobile navigation share an exact, composable body lock", () => {
  assert.match(
    appShellSource,
    /import \{ acquireBodyScrollLock \} from "\.\.\/\.\.\/ui\/dialog-lifecycle";/,
  );
  assert.match(
    appShellSource,
    /if \(!navSearchOpen\) return;\s*return acquireBodyScrollLock\(\);/,
  );
  assert.match(
    appShellSource,
    /const releaseBodyScrollLock = acquireBodyScrollLock\(\);/,
  );
  assert.doesNotMatch(
    appShellSource,
    /document\.body\.style\.(?:overflow|overscrollBehavior)\s*=/,
    "AppShell must not bypass the shared lock registry",
  );

  assert.match(
    dialogLifecycleSource,
    /export function acquireBodyScrollLock\(\)/,
  );
  assert.match(dialogLifecycleSource, /let bodyScrollLocks = 0/);
  assert.match(
    dialogLifecycleSource,
    /bodyOverscrollBeforeLock = document\.body\.style\.overscrollBehavior/,
  );
  assert.match(dialogLifecycleSource, /let released = false/);
  assert.match(
    dialogLifecycleSource,
    /if \(bodyScrollLocks === 0\) \{[\s\S]*?document\.body\.style\.overflow = bodyOverflowBeforeLock;[\s\S]*?document\.body\.style\.overscrollBehavior = bodyOverscrollBeforeLock;/,
  );
});

test("alert badge stays inside an allocated wrapper and respects reduced motion", () => {
  const wrapper = cssBlock(bellStyles, '[data-ui-version="2"] .alr-bell');
  const badge = cssBlock(bellStyles, '[data-ui-version="2"] .alr-bell-badge');

  assert.match(wrapper, /inline-size:\s*3\.35rem/);
  assert.match(wrapper, /overflow:\s*visible/);
  assert.match(badge, /inset-block-start:\s*0/);
  assert.match(badge, /inset-inline-end:\s*0/);
  assert.doesNotMatch(badge, /inset-[^:]+:\s*-/);
  assert.match(bellStyles, /@media \(prefers-reduced-motion:\s*reduce\)/);
  assert.match(bellSource, /aria-hidden="true"/);
  assert.match(
    bellSource,
    /<\/button>\s*\{total > 0 && \(\s*<span[\s\S]+alr-bell-badge/,
    "badge must be positioned by the allocated wrapper instead of the button box",
  );
});

test("realtime labels reserve stable topbar geometry across connection states", () => {
  const realtime = cssBlock(
    shellStyles,
    ".ros-operations-shell .app-topbar-actions .ds-realtime",
  );
  const compact = cssBlock(shellStyles, "@media (max-width: 640px)");
  const compactRealtime = cssBlock(
    compact,
    ".ros-operations-shell .app-topbar-actions .ds-realtime",
  );

  assert.match(realtime, /inline-size:\s*140px/);
  assert.match(realtime, /min-inline-size:\s*140px/);
  assert.match(realtime, /justify-content:\s*center/);
  assert.match(compactRealtime, /inline-size:\s*44px/);
  assert.match(compactRealtime, /min-inline-size:\s*44px/);
});

test("desktop login and MFA own one viewport without page-level scrolling", () => {
  const shell = cssBlock(loginStyles, ".login-shell");
  const frame = cssBlock(loginStyles, ".login-frame");
  const access = cssBlock(loginStyles, ".login-access");
  const inner = cssBlock(loginStyles, ".login-access-inner");

  assert.match(shell, /height:\s*100dvh/);
  assert.match(shell, /overflow:\s*hidden/);
  assert.match(frame, /height:\s*100dvh/);
  assert.match(access, /height:\s*100dvh/);
  assert.match(access, /overflow:\s*hidden/);
  assert.match(inner, /overflow-y:\s*auto/);
  assert.match(
    loginStyles,
    /@media \(max-height:\s*820px\) and \(min-width:\s*821px\)/,
  );
  assert.match(
    loginSource,
    /data-auth-stage=\{challenge \? "mfa" : "credentials"\}/,
  );
});

test("mobile login and MFA keep page scroll locked while the access panel scrolls", () => {
  const compact = cssBlock(loginStyles, "@media (max-width: 820px)");
  const compactShell = cssBlock(compact, ".login-shell");
  const compactFrame = cssBlock(compact, ".login-frame");
  const compactAccess = cssBlock(compact, ".login-access");
  const compactInner = cssBlock(compact, ".login-access-inner");
  const narrow = cssBlock(loginStyles, "@media (max-width: 640px)");
  const landscape = cssBlock(
    loginStyles,
    "@media (max-width: 820px) and (max-height: 540px) and (orientation: landscape)",
  );
  const input = cssBlock(
    loginStyles,
    ".login-shell .login-field-control input:focus-visible",
  );
  const checkbox = cssBlock(loginStyles, ".login-check input");

  assert.match(compactShell, /height:\s*100dvh/);
  assert.match(compactShell, /overflow:\s*hidden/);
  assert.match(compactFrame, /grid-template-rows:\s*310px minmax\(0, 1fr\)/);
  assert.match(compactFrame, /height:\s*100dvh/);
  assert.match(compactFrame, /overflow:\s*hidden/);
  assert.match(compactAccess, /height:\s*auto/);
  assert.match(compactAccess, /min-height:\s*0/);
  assert.match(compactAccess, /overflow:\s*hidden/);
  assert.match(compactInner, /max-height:\s*100%/);
  assert.match(narrow, /grid-template-rows:\s*230px minmax\(0, 1fr\)/);
  assert.match(landscape, /grid-template-rows:\s*minmax\(0, 1fr\)/);
  assert.match(input, /min-height:\s*24px/);
  assert.match(checkbox, /width:\s*24px/);
  assert.match(checkbox, /height:\s*24px/);
});
