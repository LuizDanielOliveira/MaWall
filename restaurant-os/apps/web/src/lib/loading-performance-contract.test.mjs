import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (relativePath) =>
  readFile(new URL(relativePath, import.meta.url), "utf8");

const [
  indexHtml,
  themeBoot,
  bootStyles,
  loadingPanel,
  styles,
  theme,
  themeTransition,
  loginStyles,
  dashboard,
  shell,
  floorSection,
  brainCenter,
  vite,
] = await Promise.all([
  read("../../index.html"),
  read("../../public/theme-boot.js"),
  read("../components/boot/restaurant-boot-screen.css"),
  read("../pages/LoadingPanel.tsx"),
  read("../styles.css"),
  read("../design-system/v2/theme.ts"),
  read("../design-system/v2/theme-transition.css"),
  read("../login.css"),
  read("../pages/OperationalDashboard.tsx"),
  read("../components/layout/AppShell.tsx"),
  read("../features/floor/FloorSection.tsx"),
  read("../components/brain/BrainCenter.tsx"),
  read("../../vite.config.ts"),
]);

test("theme and a visible shell exist before the application module starts", () => {
  const themeScript = indexHtml.indexOf('src="/theme-boot.js"');
  const applicationModule = indexHtml.indexOf('src="/src/main.tsx"');

  assert.ok(themeScript >= 0 && applicationModule > themeScript);
  assert.match(indexHtml, /class="app-bootstrap"/);
  assert.match(indexHtml, /prefers-color-scheme:\s*dark/);
  assert.match(themeBoot, /localStorage\.getItem\(storageKey\)/);
  assert.match(themeBoot, /root\.dataset\.theme = resolved/);
  assert.match(themeBoot, /meta\[name="theme-color"\]/);
});

test("boot and route loading never inherit the legacy light panel", () => {
  assert.match(bootStyles, /\[data-theme="dark"\] \.ros-boot-screen/);
  assert.match(bootStyles, /background:\s*var\(--ros-boot-canvas\)/);
  assert.doesNotMatch(loadingPanel, /className="panel loading-panel"/);
  assert.match(loadingPanel, /className="route-loading"/);
  assert.match(loadingPanel, /role="status"/);
  assert.match(styles, /\.route-loading\s*\{[\s\S]*?color-mix/);
  assert.match(
    themeTransition,
    /html\[data-theme="dark"\] body,[\s\S]*html\[data-theme="dark"\] #root/,
  );
});

test("auth and theme view transitions own separate root snapshots", () => {
  assert.match(theme, /ros-theme-transition/);
  assert.match(
    themeTransition,
    /html\.ros-theme-transition::view-transition-old\(root\)/,
  );
  assert.match(
    themeTransition,
    /html\.ros-theme-transition::view-transition-new\(root\)/,
  );
  assert.match(
    loginStyles,
    /html\.ros-auth-transition::view-transition-old\(root\)/,
  );
  assert.match(
    loginStyles,
    /html\.ros-auth-transition::view-transition-new\(root\)/,
  );
  assert.doesNotMatch(themeTransition, /(?:^|\n)::view-transition-old\(root\)/);
  assert.doesNotMatch(loginStyles, /(?:^|\n)::view-transition-old\(root\)/);
});

test("navigation warms likely chunks and unrelated routes do not wait for tables", () => {
  assert.match(dashboard, /const sectionModuleLoaders/);
  assert.match(dashboard, /warmSectionModule\(section\)/);
  assert.match(dashboard, /requestIdleCallback/);
  assert.match(dashboard, /onSectionIntent=\{handleSectionIntent\}/);
  assert.match(
    dashboard,
    /activeSection === "floor" \|\| activeSection === "tables"/,
  );
  assert.match(shell, /scheduleSectionIntent\(section\.id\)/);
  assert.match(shell, /onPointerLeave=\{cancelSectionIntent\}/);
  assert.match(shell, /\}, 140\)/);
  assert.match(shell, /const CommandPalette = lazy\(loadCommandPalette\)/);
  assert.match(shell, /loadCommandPalette\(\)\.then\(/);
  assert.match(shell, /\{paletteOpen && \(/);
  assert.doesNotMatch(shell, /<Suspense fallback=\{null\}>/);
  assert.match(shell, /className="ros-command-palette-loading"/);
  assert.match(shell, /paletteLoadState === "error" \? "alert" : "status"/);
  assert.match(shell, /setPaletteLoadState\("loading"\)/);
  assert.match(shell, /setPaletteLoadState\("error"\)/);
  assert.match(shell, /const cancelPendingPaletteLoad = useCallback/);
  assert.match(shell, /paletteLoadRequestRef\.current \+= 1/);
  assert.match(
    shell,
    /document\.addEventListener\("pointerdown", onPointer, true\)/,
  );
  assert.match(shell, /pendingPaletteQueryRef\.current \+= event\.key/);
  assert.match(shell, /document\.addEventListener\("paste", onPaste, true\)/);
  assert.match(shell, /useLayoutEffect\(\(\) => \{[\s\S]*paletteBufferRef/);
  assert.match(shell, /className="ros-command-palette-buffer"/);
  assert.match(shell, /event\.stopPropagation\(\)/);
  assert.match(shell, /if \(paletteBufferComposingRef\.current\)/);
  assert.match(shell, /onCompositionEnd=\{\(\) => \{/);
  assert.match(shell, /data-command-palette="trigger"/);
  assert.match(shell, /onClose=\{closePalette\}/);
  assert.match(shell, /initialTerm=\{pendingPaletteQueryRef\.current\}/);
  assert.match(shell, /suppressPaletteFocusRestoreRef\.current = true/);
  assert.match(
    shell,
    /cancelPendingPaletteLoad\(\);\s*modulesOpenerRef\.current = event\.currentTarget/,
  );
  assert.match(vite, /theme-boot\\\.js/);
  assert.match(vite, /assets\\\/pt-BR-/);
});

test("entering the floor editor keeps the operational map visible while its chunk loads", () => {
  assert.match(floorSection, /const loadFloorMapCanvas/);
  assert.match(floorSection, /void loadFloorMapCanvas\(\)\.catch/);
  assert.match(floorSection, /const \[editorPending, startEditorTransition\]/);
  assert.match(
    floorSection,
    /startEditorTransition\(\(\) => setEditingMap\(true\)\)/,
  );
  assert.match(floorSection, /aria-busy=\{editorPending\}/);
});

test("opening the Sinapse graph keeps the command center visible while its chunk loads", () => {
  assert.match(brainCenter, /function loadImmersiveModule\(\)/);
  assert.match(brainCenter, /await loadImmersiveModule\(\)/);
  assert.match(
    brainCenter,
    /startImmersiveTransition\(\(\) => setImmersiveOpen\(true\)\)/,
  );
  assert.match(brainCenter, /immersiveLoading=\{immersiveLoading\}/);
  assert.match(
    styles,
    /\.bi-loading\s*\{[\s\S]*?background:\s*var\(--ros-surface\)/,
  );
  assert.match(
    styles,
    /@media \(prefers-reduced-motion:\s*reduce\)[\s\S]*?\.bi-loading-orb\s*\{[\s\S]*?animation:\s*none/,
  );
});

test("Sinapse defers secondary contracts until their tab or deep graph needs them", () => {
  assert.match(brainCenter, /const \[activeTab, setActiveTab\]/);
  assert.match(
    brainCenter,
    /const deepDataRequested = immersiveOpen \|\| immersiveLoading/,
  );
  assert.match(brainCenter, /activeTab === "forecast"/);
  assert.match(brainCenter, /activeTab === "memory"/);
  assert.match(brainCenter, /activeTab === "autonomy"/);
  assert.match(brainCenter, /activeTab === "health"/);
  assert.match(brainCenter, /activeTab === "audit"/);
  assert.match(brainCenter, /onActiveTabChange=\{setActiveTab\}/);
});
